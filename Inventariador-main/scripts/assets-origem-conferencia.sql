-- ============================================================================
-- assets.origem_conferencia — A ORIGEM DO ITEM INVENTARIADO NA NUVEM
-- ============================================================================
-- Antes: a tela que conferiu o ativo (INVENTÁRIO · 200, ETIQUETAR · 400,
-- CONCILIAÇÃO POR CONTAS · 600, IMPAIRMENT · 800) vivia só no aparelho, em
-- `_origemConferencia`/`_origemTransacao`. O pull remontava a linha a partir
-- das colunas da nuvem e o campo desaparecia: uma base sincronizada mostrava
-- todos os inventariados em «SEM ORIGEM» e o filtro do mapa de calor não
-- conseguia separar quem veio do inventário de quem veio da conciliação.
--
-- `origem_conferencia` é carimbada no momento em que o item passa a conferido
-- e NÃO é reescrita por edições posteriores (ao contrário da última transação).
-- É texto porque guarda o código do ERP como o app o grava ('200', '600', …).
--
-- O app envia a coluna sempre que tem valor; se ainda não existir, ele retira
-- a coluna do lote e reenvia (PGRST204) — a ordem de aplicação não derruba a
-- sincronização. Registos anteriores a este script ficam sem carimbo e o app
-- conta-os como INVENTÁRIO (a conferência sem código é a do inventário).
--
-- Idempotente: pode ser executado mais de uma vez.
--
-- Verificação depois de aplicar:
--   psql "$SUPABASE_DB_URL" -c "select coalesce(origem_conferencia,'(sem carimbo)') as origem, count(*) from public.assets group by 1 order by 2 desc;"
-- ============================================================================

ALTER TABLE public.assets
  ADD COLUMN IF NOT EXISTS origem_conferencia text;

COMMENT ON COLUMN public.assets.origem_conferencia IS
  'Tela que conferiu o ativo: 200 inventário · 400 etiquetar · 600 conciliação · 800 impairment. Vazio nos registos anteriores ao carimbo.';

-- Consulta por origem é o padrão do filtro do mapa de calor.
CREATE INDEX IF NOT EXISTS assets_tenant_origem_conferencia_idx
  ON public.assets (tenantid, origem_conferencia);

-- Distribuição atual (por tenant), só leitura.
SELECT tenantid,
       coalesce(origem_conferencia, '(sem carimbo)') AS origem,
       count(*)                                      AS ativos
  FROM public.assets
 GROUP BY tenantid, coalesce(origem_conferencia, '(sem carimbo)')
 ORDER BY ativos DESC
 LIMIT 20;
