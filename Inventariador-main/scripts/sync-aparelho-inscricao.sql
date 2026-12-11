-- ============================================================================
-- SINCRONISMO AUTOMÁTICO — INSCRIÇÃO DO APARELHO (Fase 1)
-- ============================================================================
-- Objetivo: o envio de dados deixa de depender da senha do operador. O aparelho
-- recebe uma sessão anónima do Supabase e é inscrito no contrato com um código
-- de uso único. O RLS continua fechado a `anon`; a sessão do aparelho é
-- `authenticated` e alcança apenas o contrato da inscrição.
--
-- Desenho completo: docs/SINCRONISMO_AUTOMATICO.md
--
-- COMO CORRER (Supabase → SQL Editor), por esta ordem:
--   1. Authentication → Providers → Anonymous sign-ins → ativar.
--   2. Correr este ficheiro inteiro.
--   3. Gerar um código (exemplo no fim do ficheiro) e escrevê-lo no aparelho.
--
-- Nada aqui reabre tabela a `anon`. Só `authenticated` usa as políticas.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. CÓDIGOS DE INSCRIÇÃO (uso único, com prazo)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sync_enrollment_codes (
  code        text PRIMARY KEY,
  tenantid    text NOT NULL,
  filial      text NOT NULL DEFAULT 'GERAL',
  label       text,
  expires_at  timestamptz NOT NULL,
  used_by     uuid,
  used_at     timestamptz,
  created_by  text,
  created_at  timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.sync_enrollment_codes ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.sync_enrollment_codes FROM anon;
GRANT SELECT, INSERT ON TABLE public.sync_enrollment_codes TO authenticated;

DROP POLICY IF EXISTS p_sync_codes_select ON public.sync_enrollment_codes;
CREATE POLICY p_sync_codes_select ON public.sync_enrollment_codes
  FOR SELECT TO authenticated
  USING (public.is_master() OR public.is_tenant_admin());

DROP POLICY IF EXISTS p_sync_codes_insert ON public.sync_enrollment_codes;
CREATE POLICY p_sync_codes_insert ON public.sync_enrollment_codes
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_master()
    OR (public.is_tenant_admin() AND public.tenant_visible(tenantid))
  );

-- ---------------------------------------------------------------------------
-- 2. APARELHOS INSCRITOS (uma linha por sessão anónima)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sync_devices (
  user_id       uuid PRIMARY KEY,
  tenantid      text NOT NULL,
  filial        text NOT NULL DEFAULT 'GERAL',
  label         text,
  enrolled_at   timestamptz NOT NULL DEFAULT now(),
  last_seen_at  timestamptz,
  revoked       boolean NOT NULL DEFAULT false
);

CREATE INDEX IF NOT EXISTS idx_sync_devices_tenant
  ON public.sync_devices (tenantid) WHERE NOT revoked;

ALTER TABLE public.sync_devices ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.sync_devices FROM anon;
-- O aparelho lê a própria linha; só o administrador escreve (revogar).
GRANT SELECT ON TABLE public.sync_devices TO authenticated;
GRANT UPDATE (revoked, last_seen_at, label) ON TABLE public.sync_devices TO authenticated;

DROP POLICY IF EXISTS p_sync_devices_select_own ON public.sync_devices;
CREATE POLICY p_sync_devices_select_own ON public.sync_devices
  FOR SELECT TO authenticated
  USING (user_id = auth.uid());

DROP POLICY IF EXISTS p_sync_devices_select_admin ON public.sync_devices;
CREATE POLICY p_sync_devices_select_admin ON public.sync_devices
  FOR SELECT TO authenticated
  USING (public.is_master() OR (public.is_tenant_admin() AND public.tenant_visible(tenantid)));

DROP POLICY IF EXISTS p_sync_devices_admin_update ON public.sync_devices;
CREATE POLICY p_sync_devices_admin_update ON public.sync_devices
  FOR UPDATE TO authenticated
  USING (public.is_master() OR (public.is_tenant_admin() AND public.tenant_visible(tenantid)))
  WITH CHECK (public.is_master() OR (public.is_tenant_admin() AND public.tenant_visible(tenantid)));

-- O aparelho atualiza só o seu «visto por último» (sem mexer em contrato/filial).
DROP POLICY IF EXISTS p_sync_devices_self_touch ON public.sync_devices;
CREATE POLICY p_sync_devices_self_touch ON public.sync_devices
  FOR UPDATE TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

-- ---------------------------------------------------------------------------
-- 3. INSCRIÇÃO — a única porta de escrita para o aparelho
-- ---------------------------------------------------------------------------
-- SECURITY DEFINER: valida o código e grava a linha. O cliente nunca escreve
-- tenantid, filial nem `revoked` por conta própria.
CREATE OR REPLACE FUNCTION public.claim_sync_device(p_code text, p_label text DEFAULT NULL)
RETURNS public.sync_devices
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_code text := upper(btrim(coalesce(p_code, '')));
  v_row  public.sync_enrollment_codes;
  v_dev  public.sync_devices;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'SEM_SESSAO: abra a sessão do aparelho antes de inscrever.'
      USING ERRCODE = '42501';
  END IF;

  IF v_code = '' THEN
    RAISE EXCEPTION 'CODIGO_INVALIDO: escreva o código de inscrição.'
      USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_row
    FROM public.sync_enrollment_codes c
   WHERE c.code = v_code
   FOR UPDATE;

  IF NOT FOUND OR v_row.used_by IS NOT NULL OR v_row.expires_at < now() THEN
    RAISE EXCEPTION 'CODIGO_INVALIDO: código usado, expirado ou inexistente.'
      USING ERRCODE = '22023';
  END IF;

  UPDATE public.sync_enrollment_codes
     SET used_by = auth.uid(), used_at = now()
   WHERE code = v_code;

  INSERT INTO public.sync_devices (user_id, tenantid, filial, label, revoked)
  VALUES (
    auth.uid(),
    upper(btrim(v_row.tenantid)),
    btrim(v_row.filial),
    left(coalesce(p_label, v_row.label, ''), 120),
    false
  )
  ON CONFLICT (user_id) DO UPDATE
     SET tenantid = excluded.tenantid,
         filial   = excluded.filial,
         label    = coalesce(excluded.label, public.sync_devices.label),
         revoked  = false;

  SELECT * INTO v_dev FROM public.sync_devices WHERE user_id = auth.uid();
  RETURN v_dev;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_sync_device(text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.claim_sync_device(text, text) FROM anon;
GRANT EXECUTE ON FUNCTION public.claim_sync_device(text, text) TO authenticated;

-- ---------------------------------------------------------------------------
-- 4. CONTRATO DO APARELHO NO RLS
-- ---------------------------------------------------------------------------
-- get_tenantid() passa a aceitar a inscrição do aparelho quando a sessão NÃO
-- tem perfil de utilizador. Tudo o que já usa `tenant_visible()` e
-- `get_tenantid()` (assets, config, campanhas, fotos) passa a aceitar o
-- aparelho sem uma política nova por tabela. Uma sessão com perfil continua a
-- mandar: o aparelho nunca alarga o contrato de um utilizador.
SET LOCAL check_function_bodies = off;

CREATE OR REPLACE FUNCTION public.get_tenantid()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT coalesce(
    (
      SELECT up.tenantid
        FROM public.user_permissions up
       WHERE public.is_self_row(up.id, up.email)
       ORDER BY (up.id = auth.uid()) DESC
       LIMIT 1
    ),
    (
      SELECT d.tenantid
        FROM public.sync_devices d
       WHERE d.user_id = auth.uid()
         AND NOT d.revoked
       LIMIT 1
    )
  )
$$;

SET LOCAL check_function_bodies = on;

-- ---------------------------------------------------------------------------
-- 5. VERIFICAÇÃO RÁPIDA (só leitura)
-- ---------------------------------------------------------------------------
-- Gera um código para o contrato CICOPAL, válido 24 h (exemplo):
--
--   INSERT INTO public.sync_enrollment_codes (code, tenantid, filial, expires_at, created_by)
--   VALUES (
--     upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6)),
--     'CICOPAL',
--     '010101 CICOPAL GO',
--     now() + interval '24 hours',
--     'admin'
--   )
--   RETURNING code;
--
-- Um código só serve uma vez. Para revogar um aparelho:
--
--   UPDATE public.sync_devices SET revoked = true WHERE user_id = '<uuid>';
--
-- Lista de aparelhos do contrato:
--
--   SELECT user_id, tenantid, filial, label, enrolled_at, last_seen_at, revoked
--     FROM public.sync_devices ORDER BY enrolled_at DESC;
