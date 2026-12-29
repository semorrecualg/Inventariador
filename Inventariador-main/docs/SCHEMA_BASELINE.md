# GBR KARDEK – Inventariador · Baseline de Schema (Fase 0)

> **Status:** CONGELADO ✅ · **Data:** 2026-08-06 (v4) · **v5:** 2026-08-07 (Fase C4) · **v7:** 2026-08-12 (Muro multi-tenant) · **v8:** 2026-11-22 (backup da limpeza de cópias exatas) · **v9:** 2026-11-25 (fila de subida durável) · **v10:** 2026-11-25 (resgate do terceiro espelho) · **v11:** 2026-11-25 (remoção do terceiro espelho) · **v12:** 2026-11-29 (reparação única da fila da conta 131105001) · **v13:** 2026-12-02 (índices da etiqueta para a leitura do scanner) · **v14:** 2026-12-13 (índice do estado de lado da trilha) · **v15:** 2026-12-13 (índice do estado de sincronização da trilha) · **v16:** 2026-12-13 (índice do lote da fila da trilha) · **v17:** 2026-12-14 (índices da contagem do painel) · **v18:** 2026-12-14 (índices da unidade) · **v19:** 2026-12-15 (recibo da sessão de sincronização) · **v20:** 2026-12-29 (diário de bordo local)
> **Banco:** `InventoryLocalStore` (`class InventoryDexieDatabase`) · **Versão atual:** **20**
> **Fase:** 0 do plano `docs/MIGRACAO_HIBRIDA.md` (baseline estável) + Fase C4
> (`docs/PLANO_FASE_C_HIGIENIZACAO.md` §6 — v5 = v4 **sem mudança estrutural**, apenas etapa de dados)
> + Muro multi-tenant (v6→v7 — chave composta `[tenantid+primarykey]`, ver §1).
>
> Este documento é o **snapshot canônico e congelado** do schema local (12 tabelas Dexie +
> `src/constants/schema.ts`). A conformidade é garantida por contrato automatizado:
> `src/__tests__/schemaBaseline.test.ts` — qualquer mudança não intencional no schema
> **quebra o teste** e exige decisão explícita (documentar aqui + nova `version(n)`).
> O regresso **textual** (acesso directo à store removida, contagem com três entradas
> e apresentação dela como tabela local) é travado por `npm run verify:assets-removida`
> no CI, que isenta os docs históricos.

---

## 1. Banco e histórico de versões

| Versão | Mudança |
|---|---|
| **v1** | Criação inicial — 7 tabelas (sem `campaign_snapshots`, sem `addresses`) |
| **v2** | Adiciona `campaign_snapshots`; índice composto `[tenantId+filial]` nas 3 tabelas de ativos |
| **v3** | Adiciona `addresses` (`++id` auto-incremento) com índices `codigo_endereco`, `setor`, `bloco` |
| **v4** | **Canônico `tenantid`** (minúsculo) — migração **idempotente** via `upgrade(tx)`: copia `tenantId`/`_tenantid`/`tenant_id` → `tenantid` e remove as legadas nas tabelas `local_assets`, `ativos`, `assets`, `campaigns`, `addresses`; índices compostos passam a `[tenantid+filial]` |
| **v5** | **Fase C4** — MESMAS assinaturas do v4 (sem mudança estrutural). Etapa de DADOS no `upgrade(tx)`: reescreve chaves UPPER → canônico minúsculo e normaliza valores por classe (K/T/N/D/F) nas 3 tabelas de ativos + reconcile **aditivo** de `addresses` (nunca apaga linhas). Idempotente (`modify` retorna `false` quando nada muda — 2ª execução → 0 escritas); PK (`primarykey`/`id`) imutável; chaves de runtime (`TAG_INVENTARIO`, `DE_PARA`, …) preservadas; pulável via `NORMALIZE_ON_UPGRADE=false` (rollback instantâneo). Módulo: `src/services/migrationV5.ts` |
| **v6** | **Muro multi-tenant (passo 1/2)** — o Dexie **não suporta trocar a chave primária num upgrade direto** ("Not yet support for changing primary key"); a receita oficial é REMOVER numa versão e RECRIAR na seguinte. v6: DROP das 3 tabelas de ativos (`local_assets`, `ativos`, `assets`) + cópia **integral** para backups `_v6_bkp_local/_v6_bkp_ativos/_v6_bkp_assets` |
| **v7** | **Muro multi-tenant (passo 2/2)** — RECREATE com **chave primária composta `[tenantid+primarykey]`** nas 3 tabelas (o `tenantid` normalizado para UPPER canônico garante chaves consistentes; `primarykey` vira **índice**) + restauração a partir dos backups + descarte dos backups. Dois contratos com a mesma chave de origem **coexistem sem colidir** (mesma regra da nuvem: PK composta `(tenantid, id)`). Guard `filterCrossTenantWrites` (`sqliteService`) permanece como invariante de segurança p/ escritas legadas |
| **v8** | **Backup da limpeza de cópias exatas** — tabela nova `asset_cleanup_backups` (`++seq`, índices `cleanup_id`, `kind`) guarda as linhas removidas pela limpeza do Gestor de Base, na MESMA transação das remoções. Nenhuma tabela existente muda de chave/índices; o «DESFAZER LIMPEZA» restaura por `cleanup_id` |
| **v9** | **Fila de subida durável** — tabela nova `sync_outbox` (chave `key` = `tenantid|primarykey`; índices `primarykey`, `tenantid`, `status`, `next_attempt_at`). `key` como chave primária torna o reenfileiramento idempotente; `attempts`/`next_attempt_at` dão recuo ao envio e `op` distingue upsert de exclusão. A entrada é escrita na MESMA transação do ativo (`saveCollectedAssetAtomic`) e removida quando a nuvem aceita. Nenhuma tabela existente muda de chave/índices. Módulo: `src/services/syncOutbox.ts` |
| **v10** | **Resgate do terceiro espelho** — antes de o remover, compara `assets` com `local_assets`/`ativos` por `[tenantid+primarykey]` e **acerta os dois espelhos**: quando a chave já existe numa delas, copia essa linha viva para a que falta (a versão atrasada de `assets` não ganha, para os espelhos não ficarem divergentes); a linha de `assets` só entra quando a chave não existe em nenhuma das duas. A leitura tem de acontecer numa versão anterior à remoção: o Dexie não expõe uma store no upgrade que a apaga (dexie#275/#276). Nenhuma tabela muda de chave/índices; nada é apagado. Prova: `src/__tests__/migracaoV10.test.ts` |
| **v11** | **Remoção do terceiro espelho** — `assets: null` apaga a store no upgrade. Desde a A.3a.3 ninguém lhe escrevia e desde a A.3a.1 ninguém a lia; o que tinha de único foi resgatado na v10 |
| **v14** | **Índice do estado de lado da trilha** — `_syncPaused` passa a índice em `audit_logs`. `contarAuditoriaDeLado` e `devolverEventosDeLado` usavam `filter(...)` sobre a tabela inteira e o cartão global de pendentes repete a contagem a cada 5 s, em todos os ecrãs. Com o índice, a consulta lê só os eventos postos de lado. Nenhuma chave/coluna muda e nenhum dado é reescrito (só um índice novo). Módulo: `src/services/auditoriaNuvem.ts` · Prova: `src/__tests__/auditoriaNuvem.test.ts` |
| **v15** | **Índice do estado de sincronização da trilha** — `_synced` passa a índice em `audit_logs`, e a etapa de dados carimba `_synced = 0` nos eventos antigos sem o campo. `contarAuditoriaPendente` usava `filter(...)` sobre a tabela inteira e o cartão global de pendentes repete a contagem em todos os ecrãs; com o índice lê só a fila activa. O carimbo é o estado que a fila já dava a essas linhas (`_synced !== 1` = pendente), por isso a contagem não as perde. Nenhuma chave muda. O restauro de um pacote antigo carimba as mesmas linhas. Módulo: `src/services/migrationTrilhaSync.ts` · Prova: `src/__tests__/migracaoTrilhaSync.test.ts` |
| **v16** | **Índice do lote da fila da trilha** — `[_synced+updated_at]` passa a índice composto em `audit_logs`. `enviarFilaAuditoria` escolhia o lote com `orderBy('updated_at').filter(...)` (a tabela inteira, a cada ciclo) e `motivoDoBloqueioDaFila` tinha um segundo `filter(...)` sobre a tabela. Com o índice, a escolha do lote lê os pendentes já por idade e o motivo só abre a fila. A v15 já carimbou `_synced` em todas as linhas, por isso nenhum evento antigo fica fora. Nenhuma chave/coluna muda e nenhum dado é reescrito (só um índice novo). Módulo: `src/services/migrationTrilhaSync.ts` · Prova: `src/__tests__/migracaoTrilhaSync.test.ts`, `src/__tests__/auditoriaNuvem.test.ts` |
| **v17** | **Índices da contagem do painel** — `ativos` guarda quatro campos derivados (`_pVivo`, `_pConf`, `_pDiv`, `_pFilial`) e dois índices compostos: `[_pVivo+_pConf+_pDiv]` (contagem global) e `[_pFilial+_pVivo+_pConf+_pDiv]` (contagem da unidade). `getOperationalStats` lia `db.ativos.toArray()` (a tabela inteira, com `_sourceRow`, histórico e fotos) e contava em memória; agora faz quatro `count()` de intervalos de índice e não deserializa nenhum registo. Os derivados guardam a DECISÃO já tomada (`_is_deleted === 0`, `isConferido`, `_is_divergent_baixa === 1`, `filial` em UPPER), porque os campos crus têm várias grafias (`1`/`true`/em falta) e um índice sobre eles responderia só a uma. A etapa de dados carimba as linhas antigas (sem elas o índice não as via — subcontagem) e os hooks `creating`/`updating` derivam em cada escrita, inclusive num `put` que traga a linha sem os campos. Só `ativos` muda; `local_assets` e a trilha ficam como estavam. Módulo: `src/services/painelAtivosPorIndice.ts` · Prova: `src/__tests__/contagemPainelPorIndice.test.ts`, `src/__tests__/leituraDoContrato.test.ts` e `bench/leituraBarata.bench.ts` |
| **v19** | **Recibo da sessão de sincronização (F2)** — tabela nova `sync_sessions` (`id`, índices `tenantid` e `abertaEm`). Guarda o contrato de seis passos, as contagens do recibo (enviados, aceitos, rejeitados, recebidos, faltantes), os lotes com chave de idempotência e as rejeições com motivo. O envio existente não muda: `comReciboDeSync` chama `processDataSyncQueue` pela porta real do contrato (`src/services/syncSessionPort.ts`) e grava o recibo do que ela devolveu, incluindo o motivo de rejeição por ativo e os recebidos da nuvem (só contagem). Retenção de 90 dias. Nenhuma tabela existente muda de chave/índices. Módulo: `src/services/syncSessionService.ts` · Prova: `src/__tests__/syncSessionService.test.ts` |
| **v20** | **Diário de Bordo local (agenda, item 1)** — tabela nova `diario` (`++id`, índice `hora`) com hora, ação, ativo, mensagem e versão do app. Tecto de 500 linhas: a mais antiga sai quando o diário passa disso. Alimentada pelas falhas de leitura (os dois leitores) e pela falha da fila de envio; o painel de diagnóstico exporta o texto num toque. Nenhuma tabela existente muda de chave/índices. Módulos: `src/services/diarioDeBordoSchema.ts`, `src/utils/diarioDeBordo.ts` · Prova: `src/__tests__/diarioDeBordo.test.ts` |
| **v18** | **Índices da unidade** — as duas tabelas de ativos guardam dois campos derivados (`_pUnid`, a chave canónica da unidade — a mesma de `pertenceAUnidade`; `_pCod`, os dígitos iniciais dessa chave) e um índice em cada. A tela da unidade deixou de ler as linhas do contrato (ou a tabela) e de filtrar em memória com `includes`/`_unitid`: a leitura é uma igualdade pelo código (ou pela chave, sem código) e descem só as linhas da unidade. A regra é a canónica: filial exata (maiúsculas, sem acentos, `_`/`-` como espaço, espaços colapsados) ou o mesmo código. A etapa de dados carimba as linhas antigas das duas tabelas e os hooks `creating`/`updating` derivam em cada escrita. Módulo: `src/services/indiceDaUnidade.ts` · Prova: `src/__tests__/indiceDaUnidade.test.ts` e `bench/leituraBarata.bench.ts` |
| **v13** | **Índices da etiqueta (leitura do scanner)** — `etiqueta`, `[etiqueta+filial]` e `[etiqueta+_unitid]` passam a índices nas 2 tabelas de ativos. O `scanAsset` lia `db.ativos.toArray()` (a tabela inteira) e o fallback do `handleScan` repetia a varredura 2 a 4 vezes por etiqueta; com estes índices a leitura é uma consulta de chave. Nenhuma chave primária muda, nenhuma coluna é reescrita e a etapa de dados é nenhuma (só índices novos). Módulo: `src/services/localDbService.ts` · Prova: `src/__tests__/scanAsset.index.test.ts` |
| **v12** | **Reparação única da fila da conta 131105001** — a regra fiscal antiga marcava estes ativos `_is_synced = 1` sem os enviar. A etapa de dados (sem mudança de chave/índices) repõe como pendentes os registos **vivos** dessa conta nos dois espelhos (`local_assets`, `ativos`), preservando `_lastUpdated`, limpa o carimbo de recusa (`_syncFailAt`/`_syncFailReason`) e remove o envelope de recuo da `sync_outbox` desses ativos (a primeira tentativa volta a criá-lo se falhar). Outra conta, pendentes, apagados e recuos alheios ficam intactos. Idempotente (`modify` só escreve o que muda). Módulo: `src/services/migrationFilaContaFiscal.ts` · Prova: `src/__tests__/migracaoFilaContaFiscal.test.ts` |

**Regra de evolução:** alterar o schema local = **nova `version(n)`** no
`InventoryDexieDatabase` (`src/services/sqliteService.ts`) com `upgrade` idempotente,
atualização **deste** documento e do teste de contrato. Proibido editar `version(4)`/`version(5)`/`version(6)` retroativo.

---

## 2. Tabelas — snapshot canônico v20 (12 tabelas + 3 backups transitórios descartados em v6)

| Tabela | Chave primária | Índices | Tipo (fonte) |
|---|---|---|---|
| `diario` | `++id` (auto) | `hora` | `EntradaDoDiario` |
| `local_assets` | **`[tenantid+primarykey]`** (composta) | `primarykey`, `filial`, `_is_synced`, `[tenantid+filial]`, `etiqueta`, `[etiqueta+filial]`, `[etiqueta+_unitid]`, `_pUnid`, `_pCod` | `DexieAsset` |
| `ativos` | **`[tenantid+primarykey]`** (composta) | `primarykey`, `filial`, `_is_synced`, `[tenantid+filial]`, `etiqueta`, `[etiqueta+filial]`, `[etiqueta+_unitid]`, `[_pVivo+_pConf+_pDiv]`, `[_pFilial+_pVivo+_pConf+_pDiv]`, `_pUnid`, `_pCod` | `DexieAsset` |
| `audit_logs` | `id` | `updated_at`, `_syncPaused`, `_synced`, `[_synced+updated_at]` | `DexieAuditLog` |
| `campaigns` | `id` | `tenantid` | `DexieCampaign` |
| `SYSTEM_CONTEXT` | `key` | — | `DexieSystemContext` |
| `unit_configs` | `id` | `filial` | `DexieUnitConfig` |
| `campaign_snapshots` | `id` | `campaign_id` | `DexieCampaignSnapshot` |
| `addresses` | `++id` (auto) | `[tenantid+filial]`, `codigo_endereco`, `setor`, `bloco`, `_is_synced` | `DexieAddress` |
| `asset_cleanup_backups` | `++seq` (auto) | `cleanup_id`, `kind` | `DexieAssetCleanupBackup` |
| `sync_outbox` | `key` (`tenantid\|primarykey`) | `primarykey`, `tenantid`, `status`, `next_attempt_at` | `DexieSyncOutbox` |
| `sync_sessions` | `id` | `tenantid`, `abertaEm` | `DexieSessaoDeSync` |

Fonte das definições: `src/services/sqliteService.ts` (interfaces exportadas;
classe `InventoryDexieDatabase`). Declaração das tabelas no Dexie:
`version(9).stores({ sync_outbox: 'key, primarykey, tenantid, status, next_attempt_at' })` (ver §1) — a leitura por chave em código usa o par
composto `[tenantid, primarykey]` (`persistenceService`, `InventoryCard`, `App`).

---

## 3. Colunas por tabela (tipos canônicos)

### 3.1 `local_assets` / `ativos` → `DexieAsset`
Duas tabelas espelho (mesmo tipo/shape). `assets` saiu na v11 (resgate na v10). Isolamento multi-tenant obrigatório por
`tenantid` + `filial`.

| Campo | Tipo | Observação |
|---|---|---|
| `id` | `string` | Espelha `primarykey` |
| `tenantid` | `string` | Canônico (minúsculo) |
| `filial` | `string` | Canônico (Índice 1 da planilha) — substitui `_unitid` |
| `_unitid?` | `string` | ⚠️ Legado — somente leitura (coluna removida no Supabase) |
| `status` | `string` | `PENDENTE`/`CONFERIDO`/… |
| `etiqueta`, `tag` | `string` | Plaqueta patrimonial |
| `qt` | `number` | Quantidade |
| `descricaodoativo` | `string` | Descrição |
| `serial`, `dataaqusic`, `cnpj`, `nomefornecedor`, `notafiscal`, `endereco`, `registro`, `subreg`, `databaixa`, `contacontabil`, `centrodecusto` | `string \| null` | 21 índices contábeis |
| `primarykey` | `string` | Chave primária Dexie |
| `vlraquisic` | `number` | Valor de aquisição |
| `sn1_recno`, `sn3_recno` | `number \| null` | Recnos Protheus |
| `_is_synced`, `_is_deleted`, `_conferido`, `_plaquetado`, `_aprovado`, `_isNew`, `_is_unitized`, `_is_divergent_baixa` | `number` | Flags `0\|1` |
| `_pVivo`, `_pConf`, `_pDiv`, `_pFilial` | `number` / `string` | v17 — derivados da contagem do painel (`0\|1` e a filial em UPPER). Escritos pelos hooks de `ativos` e carimbados pela migração v17. Não são colunas do contrato nem viajam para a nuvem |
| `_pUnid`, `_pCod` | `string` | v18 — derivados da unidade (chave canónica e os dígitos iniciais). Escritos pelos hooks das duas tabelas de ativos e carimbados pela migração v18. Não são colunas do contrato nem viajam para a nuvem |
| `_history`, `DE_PARA`, `_photoUrl` | `string \| null` | Histórico, de-para, foto |
| `gps_lat`, `gps_lng` | `number \| null` | Geolocalização |
| `currentCampaignId?`, `tag_atual?`, `status_auditoria?`, `descricao?`, `codigo_barra_coletado?` | opcionais | Metadados de auditoria |

### 3.2 `audit_logs` → `DexieAuditLog`
`id` (pk), `usuario`, `acao`, `tabela`, `registro_id`, `details`, `delta` (`string|null`), `updated_at`,
`tenantid?`, `new_data?` (`string|null`), `old_data?` (`string|null`),
`_synced?` (`0|1`), `_syncAttempts?`, `_syncError?` (`string|null`).

- `tenantid` é o **contrato do momento do evento**, carimbado no nascimento
  (`localDb.auditLogs.add` e `sqliteService.logAuditEvent`). Antes, a fila de F2
  resolvia-o no envio — um evento de A subia carimbado como B se o operador
tivesse trocado de contrato entretanto.
- `new_data`/`old_data` são os dois estados, em JSON próprio. O `delta` legado
  guardava UM deles (`new_data ? … : old_data`) e perdia o anterior; continua a
  ser preenchido como espelho do estado novo porque a deduplicação de falhas lê
  `delta.signature`.

`_synced`, `_syncAttempts` e `_syncError` são o estado da fila para a nuvem (F2):
ausente/`0` = por subir, `1` = confirmado pelo Supabase. **Nenhum destes campos é
índice** e não mudam `version()` — a fila lê por `filter`, para apanhar também as
linhas escritas antes deste campo existir (que continuam a contar como por subir).

### 3.2.1 Nuvem — `public.audit_logs` (Supabase)

O bootstrap declara a tabela como a produção a tem de facto, verificada em
23/11/2026 contra o projeto real:

| Item | Produção / bootstrap |
|---|---|
| `id` | `uuid PRIMARY KEY DEFAULT gen_random_uuid()` |
| `user_email` | `text NOT NULL` |
| `tenantid`, `action`, `table_name`, `record_id`, `origin` | `text` |
| `details`, `new_data`, `old_data` | `jsonb` — confirmado na `information_schema` em 23/11/2026 |
| `created_at` | `timestamptz DEFAULT now()` |
| `client_event_id` | `text`, índice único `audit_logs_client_event_id_key` |

Divergências que já custaram erros em produção:

- `CREATE TABLE IF NOT EXISTS` **não** altera uma tabela existente: esta secção
  documenta o alvo, não migra a base.
- `details` era `text` no bootstrap antigo; na produção é `jsonb`. O app envia o
  payload como documento JSON (uma string vira `"…"`), por isso o `upsert` da
  fila funciona; um `insert` manual em SQL tem de usar `to_jsonb('…'::text)`.
- `user_email` é `NOT NULL`: o app envia `''`, nunca `null`.
- `id` em produção é `uuid` com default (o app nunca o envia); o bootstrap antigo
  declarava `bigint GENERATED ALWAYS AS IDENTITY`.

Verificado em 23/11/2026: `details`, `new_data` e `old_data` são `jsonb`;
`user_email` e `action` são `NOT NULL` sem default; as restantes colunas são
nuláveis. A migração `client_event_id` está aplicada (coluna `text`, índice
único `audit_logs_client_event_id_key` válido e sem duplicados). Para
reconfirmar tipos e nulabilidades:

```sql
select column_name, data_type, is_nullable, column_default
from information_schema.columns
where table_schema = 'public' and table_name = 'audit_logs'
order by ordinal_position;
```

Guia operacional: `docs/MIGRACAO_AUDITORIA_CLIENT_EVENT_ID.md`.

### 3.3 `campaigns` → `DexieCampaign`
`id` (pk), `name`, `status`, `tenantid` (canônico), `created_at`.

### 3.4 `SYSTEM_CONTEXT` → `DexieSystemContext`
`key` (pk), `value`, `updated_at`.

### 3.5 `unit_configs` → `DexieUnitConfig`
`id` (pk), `filial`, `nome`, `hasGps`, `requireNf`, `requireSeriado`, `allowNewAssets`,
`allowWriteOffs`, `requirePlaqueta` (últimos 7 numéricos `0|1`).

### 3.6 `campaign_snapshots` → `DexieCampaignSnapshot`
`id` (pk), `campaign_id`, `assets_data` (JSON string), `metadata` (string), `closed_at`, `closed_by`, `tenantid`.

### 3.7 `addresses` → `DexieAddress`
`id` (`number`, auto-incremento `++id`), `tenantid`, `filial`, `codigo_endereco`, `setor`, `bloco`, `_is_synced`.
Indexação composta `[tenantid+filial]` → queries sub-12ms no `AddressSelector`.

### 3.8 `asset_cleanup_backups` → `DexieAssetCleanupBackup`
`seq` (`number`, auto-incremento `++seq`), `cleanup_id`, `kind` (`meta` | `rows`),
`table`, `chunk`, `rows` (JSON), `created_at`. Um `meta` por limpeza e blocos de
1.000 linhas removidas (`kind: 'rows'`). É o que o «DESFAZER LIMPEZA» do Gestor
de Base lê (`services/assetMirrorCleanupService`); ver `docs/LIMPEZA_COPIAS_EXATAS.md`.

---

## 4. Baseline `src/constants/schema.ts`

| Export | Conteúdo | Uso |
|---|---|---|
| `DB_ASSET_COLUMNS` | Dicionário central (~56 colunas: variações maiúsculas do Excel + canônicas minúsculas) | Mapeamento de importação (planilha → Dexie) |
| `SCHEMA_PRIORITY` | 12 grupos semânticos de sinônimos de cabeçalho (`UNIT`, `DESCRIPTION`, `TAG`, `COST_CENTER`, `ACCOUNT`, `DATE`, `VALUE`, `INVOICE`, `VENDOR`, `SERIAL`, `ADDRESS`, `GROUP`) | Resolução de cabeçalho no loader |
| `TYPE_LABELS` | Rótulo legível por grupo | UI de configuração de colunas |

**Contrato de carga (21 colunas fixas, nome E ordem):** `tenantid;filial;status;etiqueta;qt;`
`descricaodoativo;serial;dataaqusic;cnpj;nomefornecedor;notafiscal;endereco;registro;subreg;`
`databaixa;contacontabil;primarykey;centrodecusto;vlraquisic;sn1_recno;sn3_recno` —
`tenantid` obrigatoriamente na posição 0. Todos os 21 canônicos existem em `DB_ASSET_COLUMNS`
(assertado pelo teste de contrato).

---

## 5. Garantias do congelamento

1. **Contrato automatizado:**    `src/__tests__/schemaBaseline.test.ts` (node) asserta
   `db.verno === 18`, o conjunto exato das tabelas, a assinatura de chave/índices de cada
   tabela e a presença dos 21 canônicos em `DB_ASSET_COLUMNS`. Drift → teste vermelho.
2. **Fingerprint de drift:** a assinatura canônica congelada das 10 tabelas é:
   `local_assets: [tenantid+primarykey],primarykey,filial,_is_synced,[tenantid+filial],etiqueta,[etiqueta+filial],[etiqueta+_unitid],_pUnid,_pCod` ·
   `ativos: idem + [_pVivo+_pConf+_pDiv],[_pFilial+_pVivo+_pConf+_pDiv]` · `audit_logs: id,updated_at,_syncPaused,_synced,[_synced+updated_at]` · `campaigns: id,tenantid` ·
   `SYSTEM_CONTEXT: key` · `unit_configs: id,filial` ·
   `campaign_snapshots: id,campaign_id` · `addresses: ++id,[tenantid+filial],codigo_endereco,setor,bloco,_is_synced` ·
   `asset_cleanup_backups: ++seq,cleanup_id,kind` ·
   `sync_outbox: key,primarykey,tenantid,status,next_attempt_at`.
3. **Proibição:** editar `version(4)`/`version(5)`/`version(6)` retroativo; escrever colunas legadas (`_unitid`,
   `tenantId`, `tenant_id`, `_tenantid`); SQL raw (proibido pelo contrato SRE — só API Dexie).
4. **Muro multi-tenant:** a chave composta `[tenantid+primarykey]` torna a colisão entre
   contratos **estruturalmente impossível**; o guard `filterCrossTenantWrites` bloqueia
   sobrescritas de escritas legadas que ignorem o par composto.

---

## 6. Referências

- Definições: `src/services/sqliteService.ts` (interfaces + classe `InventoryDexieDatabase`)
- Dicionário: `src/constants/schema.ts`
- Contrato: `src/__tests__/schemaBaseline.test.ts`
- Plano: `docs/MIGRACAO_HIBRIDA.md` (Fase 0) · Arquitetura: `docs/ARCHITECTURE.md` §7
- Padronização `tenantid`: `docs/ARCHITECTURE.md` §7.6 / §12.4
- Muro multi-tenant (chave composta): `docs/ARCHITECTURE.md` §7.1 · `CHANGELOG.md [Unreleased]`
