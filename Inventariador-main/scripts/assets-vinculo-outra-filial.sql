-- ============================================================================
-- assets.filial_contrato_inventariado / codigo_atribuido_destino
-- VÍNCULO DE OUTRA FILIAL — DURÁVEL NA ORIGEM
-- ============================================================================
-- Quando a plaqueta não aparece na filial de contrato, o auditor pesquisa as
-- outras filiais e, ao confirmar, o bem é COPIADO para a filial de contrato
-- (etiqueta `CMD_R_<FILIAL DE ORIGEM>_*`, registro adotado `rad_…`) e o
-- registo de origem fica marcado como já inventariado em outra filial.
--
-- Esse vínculo vivia só no aparelho (`_filialContratoInventariado`,
-- `_codigoAtribuidoDestino` e a entrada no `_history`). O upsert do app envia
-- apenas colunas do schema remoto e o pull remonta a linha a partir da nuvem:
-- ao reinstalar o app ou trocar de telemóvel, a origem voltava sem saber onde
-- foi inventariada nem com que código.
--
-- Estas duas colunas fecham o buraco:
--
--   * `filial_contrato_inventariado` — filial de contrato onde a cópia entrou;
--   * `codigo_atribuido_destino`     — etiqueta atribuída à cópia no destino.
--
-- O app envia-as sempre que existem; se ainda não existirem, ele remove a
-- coluna do lote e reenvia (PGRST204), e o download da base pede a coluna só se
-- ela existir — por isso a ordem de aplicação não derruba a sincronização.
-- A presença da filial de contrato é o que faz a tag ADOTADO DE OUTRA FILIAL
-- voltar no pull (a tag não é coluna; a etiqueta e estas colunas são).
--
-- Idempotente: pode ser executado mais de uma vez.
-- ============================================================================

ALTER TABLE public.assets
  ADD COLUMN IF NOT EXISTS filial_contrato_inventariado text,
  ADD COLUMN IF NOT EXISTS codigo_atribuido_destino text;

-- Consulta de apoio: o que já tem vínculo registado (somente leitura).
CREATE INDEX IF NOT EXISTS assets_tenant_filial_contrato_idx
  ON public.assets (tenantid, filial_contrato_inventariado);

-- Conferência depois de aplicar: por contrato, quantos registos têm vínculo e
-- por qual filial de contrato — separa «nada migrado» de «nada inventariado».
SELECT tenantid,
       COALESCE(NULLIF(trim(filial_contrato_inventariado), ''), '(sem vínculo)') AS filial_contrato,
       count(*)                                                                 AS registos
  FROM public.assets
 GROUP BY tenantid, filial_contrato
 ORDER BY registos DESC
 LIMIT 20;
