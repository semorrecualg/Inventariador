-- ============================================================================
-- assets.local_master — LOCAL ONDE FOI ENCONTRADO NA NUVEM
-- ============================================================================
-- Antes: o local onde o auditor encontrou o bem vivia só no SQLite/Dexie do
-- aparelho (`_localMaster`). O upsert do app envia apenas colunas do schema
-- remoto, e a tabela `assets` não tinha onde guardar isso: ao reinstalar o app
-- ou trocar de telemóvel, o item voltava sem o local encontrado — a ficha
-- abria com «LOCAL ONDE FOI ENCONTRADO» vazio e o bloco de adoção repetia o
-- endereço da base como «novo local», como se o bem tivesse sido inventariado
-- no LOCAL DE ORIGEM.
--
-- A ponte no app vive em `src/utils/assetAddress.ts` (`assetLocalColumns` no
-- envio de `src/services/syncService.ts` e de `src/services/supabaseService.ts`,
-- `localMasterDaNuvem` no pull/mapCloudAssetRow). O app envia a coluna sempre
-- que existe; se ainda não existir, ele remove a coluna do lote e reenvia
-- (PGRST204), por isso a ordem de aplicação não derruba a sincronização.
--
-- `local_master` é text, não uma FK para os endereços: o local é a grafia
-- legível que veio da planilha/ERP (ex.: «151840 PRODUCAO - PV1 REFRESCO -
-- ENVASE 1 / 2 CDC 70110»), igual à que o app já grava em `endereco`.
--
-- Idempotente: pode ser executado mais de uma vez.
-- ============================================================================

ALTER TABLE public.assets
  ADD COLUMN IF NOT EXISTS local_master text;

-- ----------------------------------------------------------------------------
-- BACKFILL: NÃO SE INVENTA O LOCAL ENCONTRADO
-- ----------------------------------------------------------------------------
-- A coluna nasce vazia de propósito. Preenchê-la com `endereco` devolveria
-- exatamente a mentira que esta coluna vem corrigir (o LOCAL DE ORIGEM como
-- «onde foi encontrado») — um ativo que ninguém tocou passaria a parecer
-- inventariado no próprio endereço da base. O valor volta no próximo envio do
-- aparelho que tem a leitura; até lá, a ficha mostra «---» em vez de inventar.
-- ----------------------------------------------------------------------------

-- Consulta por local encontrado é o recorte do «de → para» na nuvem.
CREATE INDEX IF NOT EXISTS assets_tenant_local_master_idx
  ON public.assets (tenantid, local_master);

-- Local encontrado por contrato (somente leitura)
SELECT tenantid,
       count(*) FILTER (
         WHERE local_master IS NOT NULL AND btrim(local_master) <> ''
       ) AS com_local_encontrado,
       count(*) AS total
  FROM public.assets
 GROUP BY tenantid
 ORDER BY total DESC
 LIMIT 10;
