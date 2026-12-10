-- ============================================================================
-- assets.area_id — ÁREA DO INVENTÁRIO NA NUVEM
-- ============================================================================
-- Antes: a área escolhida antes da leitura vivia só no aparelho (`areaId` /
-- `areaName`). O upsert envia as 21 colunas do contrato e as pontes conhecidas
-- (`local_master`, `gps_lat`/`gps_lng`, `conferido`/`auditor`/`data_leitura`),
-- e nenhuma delas é a área. Ao reinstalar o app ou trocar de telemóvel, o ativo
-- conferido voltava sem a área em que foi lido.
--
-- A ponte no app vive em `src/utils/assetAddress.ts`:
--   * `assetAreaColumns` no envio de `src/services/syncService.ts` e de
--     `src/services/supabaseService.ts`;
--   * `areaDaNuvem` no pull/realtime (`mapCloudAssetRow`) e `area_id` na lista
--     de colunas de `downloadBaseToLocal`.
--
-- O app envia a coluna quando o ativo tem área. Sem área não envia nada, para
-- o `ON CONFLICT DO UPDATE` não apagar a área que outro aparelho subiu. Se esta
-- coluna ainda não existir, o envio e o pull removem-na do lote e repetem
-- (PGRST204): a sincronização não depende da ordem de aplicação.
--
-- `area_id` é text, não uma FK para os endereços: a área é a grafia legível do
-- `endereco` escolhido no inventário (o mesmo texto que o cartão de áreas
-- mostra), não um identificador interno.
--
-- Idempotente: pode ser executado mais de uma vez.
-- ============================================================================

ALTER TABLE public.assets
  ADD COLUMN IF NOT EXISTS area_id text;

-- ----------------------------------------------------------------------------
-- BACKFILL: NÃO SE INVENTA A ÁREA
-- ----------------------------------------------------------------------------
-- A coluna nasce vazia de propósito. Preenchê-la com `endereco` diria que o
-- bem foi inventariado no endereço da base, mesmo quando o operador o leu noutra
-- área — o mesmo erro que o `local_master` veio corrigir. O valor volta no
-- próximo envio do aparelho que fez a leitura.
-- ----------------------------------------------------------------------------

-- Recorte por área na nuvem (o cartão de áreas e o laudo por área).
CREATE INDEX IF NOT EXISTS assets_tenant_area_id_idx
  ON public.assets (tenantid, area_id);

-- Área por contrato (somente leitura)
SELECT tenantid,
       count(*) FILTER (
         WHERE area_id IS NOT NULL AND btrim(area_id) <> ''
       ) AS com_area,
       count(*) AS total
  FROM public.assets
 GROUP BY tenantid
 ORDER BY total DESC
 LIMIT 10;
