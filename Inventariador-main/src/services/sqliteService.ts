import Dexie from 'dexie';
import { Capacitor } from '@capacitor/core';
import { AnchorSource, DatabaseStatus } from '../types';
import { logger } from '../utils/logger';
import { registarGuardasDexie } from '../utils/bootArranque';
import { getCurrentTenantid } from '../utils/tenantAtual';
import { NORMALIZE_ON_UPGRADE } from '../utils/normalize';
import { marcarAlteracaoLocal } from '../utils/pendencia';
import { carimbarFalhaEnvio } from '../utils/syncFalha';
import { isConferido, normalizarMarcaConferencia, type MarcaDeConferencia } from '../utils/conferencia';
import { preservarValorDeAquisicaoNoLote, valorDeAquisicao } from '../utils/valorAquisicao';
import { assetGpsPair, reporPontoMaisRecente } from '../utils/assetGps';
import { pickAssetAddress } from '../utils/assetAddress';
import { unitContextKey, splitUnitContextKey, filterPhantomConfigKeys } from '../utils/unitContextUtils';
import { uniqueAssetsForDisplay } from '../utils/dedupAssets';
import { linhasDoContrato, type TabelaPorContrato } from './leituraDoContrato';
import { serializarHistorico } from '../utils/historicoDoAtivo';
import { listasDoEstado } from '../utils/estadoInventario';
import { runMigrationV5DryRun as runMigrationV5DryRunOn, runV5Upgrade, type V5DryRunReport, type V5Source } from './migrationV5';
import { registarResgateEExtincaoDoEspelho } from './migrationEspelhoAssets';
import { registarReparacaoDaFilaContaFiscal } from './migrationFilaContaFiscal';
import { registarIndiceEstadoSyncDaTrilha, registarIndiceLoteDaTrilha } from './migrationTrilhaSync';
import {
  registarIndiceDoPainel,
  registarHooksDoPainel,
  contarPainelPorIndice,
  type TabelaDeAtivos
} from './painelAtivosPorIndice';
import { registarIndiceDaUnidade, registarHooksDaUnidade } from './indiceDaUnidade';
import { registarSessaoDeSync, type DexieSessaoDeSync } from './syncSessionSchema';
import { registarDiario, type EntradaDoDiario } from './diarioDeBordoSchema';

// Strict Type Declarations for the 21 accounting indices and metadata
export interface DexieAsset {
  id: string; // matches primarykey
  tenantid: string;
  filial: string; // Canônico (Índice 1) — substitui a coluna legada _unitid
  // Texto exato da coluna 'filial' vindo da planilha (sem trim/uppercase), usado
  // na exibição da Unidade Operacional. `filial` continua normalizada porque é a
  // chave indexada das consultas [tenantid+filial].
  filial_raw?: string | null;
  // @deprecated Legado (somente leitura): registros locais antigos podem conter
  // _unitid; a coluna canônica é 'filial' (a coluna _unitid foi removida no
  // Supabase pela migração scripts/migrate-unitid-supabase.sql).
  _unitid?: string;
  status: string;
  etiqueta: string;
  tag: string;
  qt: number;
  descricaodoativo: string;
  serial: string | null;
  dataaqusic: string | null;
  cnpj: string | null;
  nomefornecedor: string | null;
  notafiscal: string | null;
  endereco: string | null;
  registro: string | null;
  subreg: string | null;
  databaixa: string | null;
  contacontabil: string | null;
  primarykey: string;
  centrodecusto: string | null;
  vlraquisic: number;
  sn1_recno: number | null;
  sn3_recno: number | null;
  // REGISTRO ADOTADO: rótulo `rad_NNNNNN` do registo criado copiando os dados
  // de outra unidade. O registo novo fica com `sn1_recno` nulo, sem duplicar a
  // chave, e o vínculo vive aqui (`rad_` = REGISTRO ADOTADO + sequência).
  rad_recno?: string | null;
  // Proveniência do ponto do Mapa de Calor (docs/GPS_ANCORA_E_MAPA_DE_CALOR.md
  // §3.3): o sensor declara `sensor`; `synthetic` nunca entra no mapa.
  _gps_accuracy?: number | null;
  _gps_source?: 'sensor' | 'synthetic' | string | null;
  _gps_at?: string | null;
  _is_synced: number; // 0 or 1
  _is_deleted: number; // 0 or 1
  // 0/1 nas linhas do SQLite; as escritas do Dexie gravam o booleano da
  // decisão (`utils/conferencia.ts`). O tipo admite todas as grafias que a
  // regra aceita (`MarcaDeConferencia`): linhas antigas guardaram `'1'`/
  // `'true'` e o JSON importado também.
  _conferido: MarcaDeConferencia;
  // LOCAL ONDE FOI ENCONTRADO (local auditado). A coluna vive no Dexie e na
  // nuvem (`local_master`, ponte em `utils/assetAddress`). Sem ela aqui, o
  // mapeamento do lote (`mapAssetToDexie`) NÃO a gravava e o `bulkPut` de
  // qualquer carga (`bulkInsertAssets`/pull/restauro) apagava-a do aparelho:
  // 2.648 ativos conferidos e nenhum local encontrado.
  _localMaster?: string | null;
  /**
   * DATA DO REENVIO CONFIRMADO do local encontrado. Sem ela, `_is_synced = 1`
   * não distingue «local já subiu» de «local que nunca subiu» e o botão
   * «Reenviar Locais Encontrados» reenviava os mesmos ativos a cada toque.
   */
  _localReenviadoEm?: string | null;
  /**
   * ÁREA DO INVENTÁRIO: o `endereco` escolhido antes da leitura. Viaja na nuvem
   * como `area_id` (ponte em `utils/assetAddress`). Sem estes dois campos no
   * mapeamento do lote, o `bulkPut` da carga/pull substituía o registo inteiro
   * e a área desaparecia do aparelho no primeiro pull.
   */
  areaId?: string | null;
  areaName?: string | null;
  /** Localização legada (coluna `LOCALIZACAO`): endereço alternativo. */
  LOCALIZACAO?: string | null;
  /** Centro de custo legado (coluna `CENTRO_CUSTO`): último fallback. */
  CENTRO_CUSTO?: string | null;
  _plaquetado: number; // 0 or 1
  _aprovado: number; // 0 or 1
  _isNew: number; // 0 or 1
  _is_unitized: number; // 0 or 1
  _is_divergent_baixa: number; // 0 or 1
  _history: string | null;
  /**
   * Cópia LITERAL da linha da planilha (21 colunas do contrato), do jeito que
   * está escrita: sem trim, sem mudança de caixa, sem expurgo e sem colapso de
   * espaços. É o que garante o retorno 1:1 ao ERP, inclusive para datas e
   * valores que a app guarda também em formato tipado (`dataaqusic`,
   * `databaixa`, `vlraquisic`).
   */
  _sourceRow?: Record<string, string> | null;
  /**
   * Fase 2 — a coluna `primarykey` da planilha, exatamente como escrita. É a
   * ORIGEM do registo; a identidade do ativo é interna (`primarykey`/`id`), para
   * duas linhas com a mesma chave de origem não se substituírem na carga.
   */
  source_primarykey?: string | null;
  /** Linha da planilha que originou o registo (1 = primeira linha de dados). */
  source_row?: number | null;
  /** Carga (`CARGA-…`) que gravou o registo — rastreio de reimportações. */
  import_batch?: string | null;
  DE_PARA: string | null;
  _photoUrl: string | null;
  gps_lat: number | null;
  gps_lng: number | null;
  /**
   * Grafia canônica do app para o ponto do ativo; a nuvem guarda o mesmo par em
   * `gps_lat`/`gps_lng`. Sem estes campos a carga da base descartava a
   * coordenada e a ficha/mapa de calor abriam vazios.
   */
  latitude?: number | null;
  longitude?: number | null;
  currentCampaignId?: string | null;
  // Conferência que desceu da nuvem (assets.auditor / assets.data_leitura):
  // sem estes campos a carga da base descartava quem conferiu e quando.
  _auditor?: string | null;
  _dataLeitura?: string | null;
  /**
   * Última transação que gravou o ativo (200/400/600/800) e a tela que o
   * CONFERIU. Sem estas linhas no mapeamento, o `bulkPut` de qualquer carga
   * (autosave, pull, restauro) apagava os dois — e o filtro de origem do mapa
   * ficava sem dados mesmo para itens conferidos neste aparelho.
   */
  _origemTransacao?: string | null;
  _origemConferencia?: string | null;
  /** Última recusa da nuvem neste registo (ver `utils/syncFalha`). */
  _syncFailAt?: string | null;
  _syncFailReason?: string | null;
  tag_atual?: string;
  status_auditoria?: string;
  descricao?: string;
  codigo_barra_coletado?: string;
}

export interface DexieAuditLog {
  id: string;
  usuario: string;
  acao: string;
  tabela: string;
  registro_id: string;
  details: string;
  delta: string | null;
  updated_at: string;
  /** Contrato em que o evento ACONTECEU (carimbado no nascimento, F2). */
  tenantid?: string;
  /** Estado depois/dantes, em JSON próprio (`old_data` não se perde, F2). */
  new_data?: string | null;
  old_data?: string | null;
  /**
   * Fila da trilha para a nuvem (F2): `1` = confirmada pelo Supabase.
   * Ausente/`0` = por subir. Não é índice — a fila lê por `filter`, para
   * apanhar também as linhas antigas, escritas antes de este campo existir.
   */
  _synced?: number;
  /** Tentativas de envio já feitas (carimbo de recusa em `_syncError`). */
  _syncAttempts?: number;
  /** Motivo da última recusa da nuvem; `null` depois de confirmada. */
  _syncError?: string | null;
  /**
   * Próxima tentativa permitida (ISO), carimbada com espera crescente em
   * `auditoriaNuvem`. Ausente = pode tentar já (linha nova ou legada).
   */
  _syncNextAt?: string | null;
  /**
   * `1` = evento posto de lado: passou o máximo de tentativas e já não entra
   * na fila activa. Fica no aparelho com o motivo em `_syncError`.
   */
  _syncPaused?: number;
}

export interface EntradaAuditoriaLocal {
  /** Id local estável (o `client_event_id` da nuvem). Gerado quando ausente. */
  id?: string;
  usuario: string;
  acao: string;
  tabela?: string;
  registro_id?: string;
  details?: string;
  /** Estado novo em JSON — espelhado em `new_data` quando não há campos próprios. */
  delta?: string | null;
  new_data?: string | null;
  old_data?: string | null;
  updated_at?: string;
  /** Contrato do evento; ausente → o contrato efectivo do momento. */
  tenantid?: string;
  _synced?: number;
}

const ehJsonObjeto = (valor: string | null): boolean => {
  if (!valor) return false;
  try {
    const parsed = JSON.parse(valor);
    return !!parsed && typeof parsed === 'object';
  } catch {
    return false;
  }
};

/**
 * PONTO ÚNICO de escrita da trilha de auditoria.
 *
 * Antes cada serviço chamava `db.audit_logs.put` à mão e decidia por si o
 * `tenantid`, o `_synced` e o que fazer com o estado. Isso deixava eventos sem
 * contrato carimbado (a fila de F2 acabava por lhes colar o contrato activo no
 * envio) e sem `new_data`. Passam todos por aqui:
 *
 * - `tenantid` nasce com o evento (parâmetro explícito ou contrato efectivo);
 * - `new_data` é guardado no campo próprio — quem só traz `delta` (JSON) passa
 *   a ter o estado novo gravado, em vez de viver só no espelho legado;
 * - `_synced: 0` põe o evento na fila da nuvem, salvo indicação em contrário.
 */
/**
 * Data do evento em texto, ou a hora de agora quando o valor não é uma data.
 *
 * Um carimbo inválido (`"nao-e-data"`) entrava na fila como qualquer outro e só
 * era recusado pela nuvem: `22007`, `invalid input syntax for type timestamp
 * with time zone`. Gastava tentativa em cada ciclo e, ao fim de
 * `MAXIMO_TENTATIVAS_AUDITORIA`, o evento ficava de lado sem nunca subir — a
 * trilha perdia-o. A data é acertada quando o evento nasce; o evento fica.
 */
export const dataDoEvento = (valor?: string | null, agora: number = Date.now()): string => {
  const texto = typeof valor === 'string' ? valor.trim() : '';
  if (texto && Number.isFinite(Date.parse(texto))) return texto;
  const agoraIso = new Date(agora).toISOString();
  if (texto) {
    logger.warn(
      `>>> [Auditoria] data inválida no evento ("${texto}") — gravada com a hora local (${agoraIso}).`
    );
  }
  return agoraIso;
};

export const construirAuditoria = (entrada: EntradaAuditoriaLocal): DexieAuditLog => {
  const delta = entrada.delta ?? null;
  const temEstadoProprio = entrada.new_data != null || entrada.old_data != null;
  return {
    id: entrada.id || `LOG_${Date.now()}_${Math.random().toString(36).substring(2, 9).toUpperCase()}`,
    usuario: entrada.usuario || 'unknown',
    acao: entrada.acao || 'UNKNOWN',
    tabela: entrada.tabela || 'ativos',
    registro_id: entrada.registro_id || '',
    details: entrada.details || '',
    delta,
    new_data: entrada.new_data ?? (temEstadoProprio || !ehJsonObjeto(delta) ? null : delta),
    old_data: entrada.old_data ?? null,
    updated_at: dataDoEvento(entrada.updated_at),
    tenantid: String(entrada.tenantid || getCurrentTenantid() || ''),
    _synced: entrada._synced ?? 0,
  };
};

/** Grava um evento pelo ponto único e devolve o id local (= `client_event_id`). */
export const gravarAuditoria = async (entrada: EntradaAuditoriaLocal): Promise<string> => {
  const linha = construirAuditoria(entrada);
  await db.audit_logs.put(linha);
  return linha.id;
};

export interface DexieCampaign {
  id: string;
  name: string;
  status: string;
  tenantid: string;
  created_at: string;
}

export interface DexieSystemContext {
  key: string;
  value: string;
  updated_at: string;
}

export interface DexieUnitConfig {
  id: string;
  filial: string;
  nome: string;
  hasGps: number;
  requireNf: number;
  requireSeriado: number;
  allowNewAssets: number;
  allowWriteOffs: number;
  requirePlaqueta: number;
  /** Contrato da unidade — sem ele a linha vira unidade "SEM CONTRATO". */
  tenantid?: string;
  lat?: number;
  lng?: number;
  radius_meters?: number;
  is_active?: number;
  updated_at?: string;
  /** Proveniência da âncora: `manual` = pino no mapa, não é leitura de sensor. */
  source?: AnchorSource | null;
  /** Precisão declarada do sensor no momento da âncora (m). */
  accuracy?: number;
}

export interface DexieCampaignSnapshot {
  id: string;
  campaign_id: string;
  assets_data: string;
  metadata: string;
  closed_at: string;
  closed_by: string;
  tenantid: string;
}

export interface DexieAssetCleanupBackup {
  seq?: number;
  /** Limpeza a que o registo pertence («DESFAZER» restaura por este id). */
  cleanup_id: string;
  /** `meta` = resumo; `rows` = bloco de linhas removidas (JSON). */
  kind: 'meta' | 'rows';
  table: string;
  chunk: number;
  rows: string;
  created_at: string;
}

export interface DexieAddress {
  id?: number;
  tenantid: string;
  filial: string;
  codigo_endereco: string;
  setor: string;
  bloco: string;
  _is_synced: number;
}

/**
 * Fila de subida durável (schema v9).
 *
 * Uma linha por ativo pendente, na MESMA base Dexie para poder ser gravada na
 * mesma transacção do ativo. `attempts`/`next_attempt_at` dão recuo ao envio e
 * `op` diz se o que sobe é um upsert ou uma exclusão. A chave primária é
 * `key` (`tenantid|primarykey`), por isso reenfileirar o mesmo ativo é
 * idempotente.
 */
export interface DexieSyncOutbox {
  /** `tenantid|primarykey` — contrato em caixa alta (mesma regra do muro). */
  key: string;
  primarykey: string;
  tenantid: string;
  op: 'UPSERT' | 'DELETE';
  status: 'PENDENTE' | 'FALHA';
  attempts: number;
  /** Epoch ms: antes disto a entrada está em recuo. 0 = tentar já. */
  next_attempt_at: number;
  created_at: string;
  updated_at: string;
  last_error?: string | null;
}

class InventoryDexieDatabase extends Dexie {
  // v6: chave primária composta [tenantid+primarykey] — o tenantid é o muro que
  // separa os mundos de cada cliente (mesma regra da nuvem com PK (tenantid, id)).
  // Dois contratos podem ter a MESMA chave de origem (e filial homônima) sem colidir.
  local_assets!: Dexie.Table<DexieAsset, [string, string]>;
  ativos!: Dexie.Table<DexieAsset, [string, string]>;
  audit_logs!: Dexie.Table<DexieAuditLog, string>;
  campaigns!: Dexie.Table<DexieCampaign, string>;
  SYSTEM_CONTEXT!: Dexie.Table<DexieSystemContext, string>;
  unit_configs!: Dexie.Table<DexieUnitConfig, string>;
  campaign_snapshots!: Dexie.Table<DexieCampaignSnapshot, string>;
  addresses!: Dexie.Table<DexieAddress, number>;
  /**
   * Cópia de segurança das cópias exatas removidas pela limpeza do Gestor de
   * Base (`services/assetMirrorCleanupService`). Vive na MESMA base para o
   * «DESFAZER» funcionar sem rede e sem ficheiro externo.
   */
  asset_cleanup_backups!: Dexie.Table<DexieAssetCleanupBackup, number>;
  /**
   * Fila de subida durável (v9): envelope do envio, escrito na transacção do
   * próprio ativo (`services/syncOutbox`).
   */
  sync_outbox!: Dexie.Table<DexieSyncOutbox, string>;
  /**
   * Recibo da sessão de sincronização (v19, F2): contagens, lotes e rejeições.
   * Tabela nova; nenhuma tabela existente muda.
   */
  sync_sessions!: Dexie.Table<DexieSessaoDeSync, string>;
  /**
   * Diário de Bordo (v20, agenda item 1): as falhas do campo numa tabela local
   * própria, com tecto de linhas. Tabela nova; nenhuma tabela existente muda.
   */
  diario!: Dexie.Table<EntradaDoDiario, number>;

  constructor() {
    super('InventoryLocalStore');
    this.version(1).stores({
      local_assets: 'primarykey, filial, _is_synced',
      ativos: 'primarykey, filial, _is_synced',
      assets: 'primarykey, filial, _is_synced',
      audit_logs: 'id, updated_at',
      campaigns: 'id, tenantId',
      SYSTEM_CONTEXT: 'key',
      unit_configs: 'id, filial'
    });
    this.version(2).stores({
      local_assets: 'primarykey, filial, _is_synced, [tenantId+filial]',
      ativos: 'primarykey, filial, _is_synced, [tenantId+filial]',
      assets: 'primarykey, filial, _is_synced, [tenantId+filial]',
      audit_logs: 'id, updated_at',
      campaigns: 'id, tenantId',
      SYSTEM_CONTEXT: 'key',
      unit_configs: 'id, filial',
      campaign_snapshots: 'id, campaign_id'
    });
    this.version(3).stores({
      local_assets: 'primarykey, filial, _is_synced, [tenantId+filial]',
      ativos: 'primarykey, filial, _is_synced, [tenantId+filial]',
      assets: 'primarykey, filial, _is_synced, [tenantId+filial]',
      audit_logs: 'id, updated_at',
      campaigns: 'id, tenantId',
      SYSTEM_CONTEXT: 'key',
      unit_configs: 'id, filial',
      campaign_snapshots: 'id, campaign_id',
      addresses: '++id, [tenantId+filial], codigo_endereco, setor, bloco, _is_synced'
    });
    // v4 — termo canônico único `tenantid` (antes: tenantId/_tenantid/tenant_id).
    // Migração idempotente e segura: copia as chaves legadas para `tenantid` e
    // remove as antigas, preservando todos os registros existentes.
    this.version(4).stores({
      local_assets: 'primarykey, filial, _is_synced, [tenantid+filial]',
      ativos: 'primarykey, filial, _is_synced, [tenantid+filial]',
      assets: 'primarykey, filial, _is_synced, [tenantid+filial]',
      audit_logs: 'id, updated_at',
      campaigns: 'id, tenantid',
      SYSTEM_CONTEXT: 'key',
      unit_configs: 'id, filial',
      campaign_snapshots: 'id, campaign_id',
      addresses: '++id, [tenantid+filial], codigo_endereco, setor, bloco, _is_synced'
    }).upgrade(tx => {
      const tenantTables = ['local_assets', 'ativos', 'assets', 'campaigns', 'addresses'] as const;
      return Promise.all(tenantTables.map(tableName =>
        tx.table(tableName).toCollection().modify((rec) => {
          const r = rec as Record<string, unknown>;
          const legacy = r.tenantId ?? r._tenantid ?? r.tenant_id;
          if (legacy != null && legacy !== '') {
            r.tenantid = legacy;
          }
          delete r.tenantId;
          delete r._tenantid;
        })
      ));
    });
    // v5 — Fase C4 (docs/PLANO_FASE_C_HIGIENIZACAO.md §6): MESMAS assinaturas do
    // v4 (sem mudança estrutural — garantia de zero perda). A etapa de dados
    // normaliza chaves UPPER → canônico e valores por classe (K/T/N/D/F) nas 3
    // tabelas de ativos + reconcile aditivo de `addresses`. Idempotente
    // (`modify` só grava o que muda — 2ª execução → 0 alterações). Pula os dados
    // quando `NORMALIZE_ON_UPGRADE === false` (flag de rollback — decisão §9.2).
    this.version(5).stores({
      local_assets: 'primarykey, filial, _is_synced, [tenantid+filial]',
      ativos: 'primarykey, filial, _is_synced, [tenantid+filial]',
      assets: 'primarykey, filial, _is_synced, [tenantid+filial]',
      audit_logs: 'id, updated_at',
      campaigns: 'id, tenantid',
      SYSTEM_CONTEXT: 'key',
      unit_configs: 'id, filial',
      campaign_snapshots: 'id, campaign_id',
      addresses: '++id, [tenantid+filial], codigo_endereco, setor, bloco, _is_synced'
    }).upgrade(tx => {
      if (!NORMALIZE_ON_UPGRADE) {
        logger.warn('[MigrationV5] NORMALIZE_ON_UPGRADE=false — migração version(5) sem etapa de dados (rollback instantâneo).');
        return Promise.resolve();
      }
      return runV5Upgrade(tx);
    });
    // v6 — FASE 1 (docs/SPEC.md §Isolamento): chave primária composta
    // `[tenantid+primarykey]` nas 3 tabelas de ativos. O muro entre clientes é o
    // tenantid; antes, a chave era `primarykey` sozinha e dois contratos com a
    // mesma chave de origem colidiam (sobrescrita silenciosa — bug sanitizado na
    // nuvem e no local).
    //
    // O Dexie NÃO suporta trocar a chave primária num upgrade direto
    // ("Not yet support for changing primary key") — a receita oficial é
    // REMOVER a tabela numa versão e RECRIÁ-LA na versão seguinte. A migração
    // em 2 passos preserva 100% dos registros:
    //   v6: DROP das 3 tabelas + cópia integral para tabelas de backup;
    //   v7: RECREATE com a chave composta + restauração a partir do backup.
    this.version(6).stores({
      local_assets: null,
      ativos: null,
      assets: null,
      _v6_bkp_local: 'primarykey',
      _v6_bkp_ativos: 'primarykey',
      _v6_bkp_assets: 'primarykey',
      audit_logs: 'id, updated_at',
      campaigns: 'id, tenantid',
      SYSTEM_CONTEXT: 'key',
      unit_configs: 'id, filial',
      campaign_snapshots: 'id, campaign_id',
      addresses: '++id, [tenantid+filial], codigo_endereco, setor, bloco, _is_synced'
    }).upgrade(async (tx) => {
      const pairs: Array<[string, string]> = [
        ['local_assets', '_v6_bkp_local'],
        ['ativos', '_v6_bkp_ativos'],
        ['assets', '_v6_bkp_assets'],
      ];
      for (const [src, dst] of pairs) {
        const rows = (await tx.table(src).toArray()) as Record<string, unknown>[];
        await tx.table(dst).bulkAdd(rows as never[]);
        logger.info(`[MigrationV6] Backup ${src} → ${dst}: ${rows.length} registros copiados.`);
      }
    });
    // v7 — RECREATE com chave composta [tenantid+primarykey] e restauração.
    // `primarykey` vira ÍNDICE; o tenantid é normalizado para UPPER (canônico)
    // para chaves compostas consistentes. As tabelas de backup são descartadas.
    this.version(7).stores({
      local_assets: '[tenantid+primarykey], primarykey, filial, _is_synced, [tenantid+filial]',
      ativos: '[tenantid+primarykey], primarykey, filial, _is_synced, [tenantid+filial]',
      assets: '[tenantid+primarykey], primarykey, filial, _is_synced, [tenantid+filial]',
      _v6_bkp_local: null,
      _v6_bkp_ativos: null,
      _v6_bkp_assets: null,
      audit_logs: 'id, updated_at',
      campaigns: 'id, tenantid',
      SYSTEM_CONTEXT: 'key',
      unit_configs: 'id, filial',
      campaign_snapshots: 'id, campaign_id',
      addresses: '++id, [tenantid+filial], codigo_endereco, setor, bloco, _is_synced'
    }).upgrade(async (tx) => {
      const pairs: Array<[string, string]> = [
        ['_v6_bkp_local', 'local_assets'],
        ['_v6_bkp_ativos', 'ativos'],
        ['_v6_bkp_assets', 'assets'],
      ];
      for (const [src, dst] of pairs) {
        const rows = (await tx.table(src).toArray()) as Record<string, unknown>[];
        const normalized = rows.map((row) => ({
          ...row,
          tenantid: String(row.tenantid || '').trim().toUpperCase(),
          id: String(row.primarykey || row.id || ''),
        }));
        await tx.table(dst).bulkAdd(normalized as never[]);
        logger.info(`[MigrationV7] ${dst}: ${rows.length} registros restaurados com chave composta [tenantid+primarykey].`);
      }
    });
    // v8 — backup da limpeza de cópias EXATAS (mesma `primarykey` e conteúdo
    // idêntico). Tabela nova, sem tocar nas existentes: o «DESFAZER» lê daqui.
    this.version(8).stores({
      asset_cleanup_backups: '++seq, cleanup_id, kind'
    });
    // v9 — fila de subida durável. Tabela NOVA (`sync_outbox`): nenhuma tabela
    // existente muda de chave ou de índices. A fila `_is_synced = 0` continua a
    // ser a fonte da drenagem nesta fase; a outbox é o envelope com tentativas,
    // recuo e ordem, semeado a partir dela.
    this.version(9).stores({
      sync_outbox: 'key, primarykey, tenantid, status, next_attempt_at'
    });
    // v10 e v11 — A.3a.4: resgate do que só existe em `assets` e, depois,
    // remoção da store. O par vive em `migrationEspelhoAssets` para o teste
    // exercitar a MESMA função que este upgrade corre.
    registarResgateEExtincaoDoEspelho(this);
    // v12 — reparação ÚNICA da fila da conta 131105001: os ativos que a antiga
    // regra fiscal carimbou como sincronizados sem envio voltam a pendentes,
    // para subirem no ciclo seguinte sem nova carga da base.
    registarReparacaoDaFilaContaFiscal(this);
    // v13 — índice da ETIQUETA nas 2 tabelas de ativos. A leitura do scanner
    // comparava a etiqueta em memória sobre `db.ativos.toArray()` (a tabela
    // inteira, repetida 2 a 4 vezes por etiqueta). Com `etiqueta`,
    // `[etiqueta+filial]` e `[etiqueta+_unitid]` a leitura passa a ser uma
    // consulta de chave. Nenhuma chave primária muda e nenhum dado é
    // reescrito: só entram índices novos (a etapa de dados é nenhuma).
    this.version(13).stores({
      local_assets: '[tenantid+primarykey], primarykey, filial, _is_synced, [tenantid+filial], etiqueta, [etiqueta+filial], [etiqueta+_unitid]',
      ativos: '[tenantid+primarykey], primarykey, filial, _is_synced, [tenantid+filial], etiqueta, [etiqueta+filial], [etiqueta+_unitid]'
    });
    // v14 — índice do ESTADO DE LADO na trilha. `contarAuditoriaDeLado` usava
    // `filter(...)`, que abre a tabela inteira: o cartão global de pendentes
    // repete essa contagem a cada 5 s, em todos os ecrãs, sobre uma tabela que
    // cresce com cada ação de campo. Com o índice `_syncPaused`, a consulta lê
    // só os eventos postos de lado. Nenhuma chave primária muda e nenhum dado é
    // reescrito: só entra um índice novo.
    this.version(14).stores({
      audit_logs: 'id, updated_at, _syncPaused'
    });
    // v15 — índice do ESTADO DE SINCRONIZAÇÃO na trilha, para a contagem da fila
    // não abrir a tabela. A etapa de dados carimba os eventos antigos sem
    // `_synced`; está em `migrationTrilhaSync` para o teste correr a MESMA migração.
    registarIndiceEstadoSyncDaTrilha(this);
    // v16 — índice composto `[_synced+updated_at]`: o lote da fila passa a ler os
    // pendentes já por idade, sem `filter` sobre a tabela. Só um índice novo.
    registarIndiceLoteDaTrilha(this);
    // v17 — índices da CONTAGEM DO PAINEL (`[_pVivo+_pConf+_pDiv]` e
    // `[_pFilial+_pVivo+_pConf+_pDiv]`). A contagem deixa de ler `ativos` com
    // `toArray()`: passa a ser `count()` sobre chaves de índice. A etapa de dados
    // carimba os quatro derivados nas linhas antigas (ver painelAtivosPorIndice).
    registarIndiceDoPainel(this);
    // v18 — índices da UNIDADE (`_pUnid` e `_pCod`) nas duas tabelas de ativos.
    // A tela da unidade deixa de ler as linhas do contrato (ou a tabela) e
    // filtrar em memória: desce só a unidade, pela regra canónica. A etapa de
    // dados carimba as linhas antigas (ver indiceDaUnidade).
    registarIndiceDaUnidade(this);
    // v19 — RECIBO DA SESSÃO DE SINCRONIZAÇÃO (F2): tabela nova `sync_sessions`.
    // Guarda os seis passos, as contagens, os lotes e as rejeições com motivo.
    registarSessaoDeSync(this);
    // v20 — DIÁRIO DE BORDO: tabela nova `diario`. Guarda as falhas do campo
    // (hora, ação, ativo, mensagem, versão) para exportar num toque.
    registarDiario(this);
  }
}

/**
 * Relatório de dry-run da migração `version(5)` — somente leitura: aplica a
 * normalização em memória sobre o banco real e reporta contagens/checksum sem
 * gravar nada (docs/PLANO_FASE_C_HIGIENIZACAO.md §6.1).
 */
export const runMigrationV5DryRun = (): Promise<V5DryRunReport> =>
  runMigrationV5DryRunOn(db as unknown as V5Source);

export const db = new InventoryDexieDatabase();

// Cada escrita de `ativos` deriva os campos que a contagem do painel indexa.
// Antes da primeira leitura, para nenhuma escrita ficar sem os derivados.
registarHooksDoPainel(db.ativos as unknown as TabelaDeAtivos);
// E cada escrita das duas tabelas deriva os campos da unidade (v18): uma linha
// gravada sem eles não teria chave no índice e desaparecia da tela.
registarHooksDaUnidade(db.ativos);
registarHooksDaUnidade(db.local_assets);

// Uma base com 8 versões e sem estes guardas fica à espera para sempre quando
// outra aba segura a versão antiga (`blocked`) ou quando a versão muda noutra
// aba (`versionchange`) — era o F5 que só passava num separador novo. Fechar a
// ligação liberta a migração; o vigia do arranque liberta a tela.
export const estadoBloqueioDexie: { motivo: 'blocked' | 'versionchange' | null; mensagem: string | null } = {
  motivo: null,
  mensagem: null,
};

registarGuardasDexie(db, {
  fechar: () => db.close(),
  avisar: (motivo, mensagem) => {
    estadoBloqueioDexie.motivo = motivo;
    estadoBloqueioDexie.mensagem = mensagem;
  },
});

/** Marcador da migração única de `tenantid` para UPPER (ver migrateLegacyTenantids). */
export const TENANT_CASE_MARKER = 'f0_tenant_case_canonical_v1';

/** Marcador da migração única das grafias de `_conferido` (ver migrateLegacyConferencia). */
export const CONFERIDO_MARKER = 'f0_conferido_canonical_v1';

/**
 * Restore/importação podem trazer `tenantid` fora do UPPER: o marcador deixa de
 * valer e a contagem volta à varredura até a próxima migração. Chamar antes de
 * escrever os ativos (o pior caso é uma varredura, nunca uma contagem errada).
 */
export const invalidateTenantCaseMarker = async (): Promise<void> => {
  try {
    await db.SYSTEM_CONTEXT.delete(TENANT_CASE_MARKER);
  } catch (err) {
    logger.warn('[SRE] Não foi possível invalidar o marcador de casing; a contagem usa varredura.', err);
  }
};

export class SQLitePersistenceException extends Error {
  constructor(message: string) {
    super(`[SQLitePersistenceException] ${message}`);
    this.name = "SQLitePersistenceException";
  }
}

export class SqliteService {
  private static instance: SqliteService | null = null;
  private isInitialized = false;
  private dbStatus = DatabaseStatus.EMPTY;
  public isImportingBatch = false;

  private bufferedFieldChanges: {
    asset: Record<string, unknown>;
    field: string;
    oldValue: string | null;
    newValue: string | null;
    userEmail: string;
    timestamp: number;
  }[] = [];

  /** Janela do auto-flush por tempo: sem isto, uma edição isolada (ex.: a
   *  plaqueta digitada na ficha) ficava só na memória até juntar 5/50
   *  alterações — telas que leem o banco (ETIQUETAGEM) viam o valor antigo. */
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private static readonly FLUSH_DELAY_MS = 600;

  private constructor() {}

  public static getInstance(): SqliteService {
    if (!SqliteService.instance) {
      SqliteService.instance = new SqliteService();
    }
    return SqliteService.instance;
  }

  public setImportingMode(active: boolean): void {
    this.isImportingBatch = active;
    logger.info(`>>> [SqliteService SRE] Modo de importação alterado para: ${active}`);
  }

  public async init(isRecovery: boolean = false): Promise<boolean> {
    if (this.isInitialized) return true;
    try {
      logger.info(`>>> [Dexie SRE reboot] Inicializando armazenamento Dexie.js (isRecovery=${isRecovery})...`);
      await db.open();
      this.isInitialized = true;
      this.dbStatus = DatabaseStatus.ACTIVE;
      logger.info(">>> [Dexie SRE reboot] Banco Dexie.js inicializado com sucesso.");
      return true;
    } catch (error) {
      logger.error(">>> [Dexie SRE reboot] Erro fatal inicializando Dexie:", error);
      this.isInitialized = false;
      this.dbStatus = DatabaseStatus.ERROR;
      return false;
    }
  }

  public async closeConnection(): Promise<void> {
    db.close();
    this.isInitialized = false;
    this.dbStatus = DatabaseStatus.EMPTY;
  }

  public async deleteDatabase(): Promise<void> {
    await db.delete();
    this.isInitialized = false;
    this.dbStatus = DatabaseStatus.EMPTY;
  }

  private async runDDLScripts(): Promise<void> {
    return Promise.resolve();
  }

  public async checkTableSchema(tableName: string): Promise<{ isValid: boolean; columns: string[] }> {
    logger.info(">>> [SqliteService] checkTableSchema requested for:", tableName);
    const cols = [
      'id', 'tenantid', 'filial', 'status', 'etiqueta', 'tag', 'qt',
      'descricaodoativo', 'serial', 'dataaqusic', 'cnpj', 'nomefornecedor', 'notafiscal',
      'endereco', 'registro', 'subreg', 'databaixa', 'contacontabil', 'primarykey',
      'centrodecusto', 'vlraquisic', 'sn1_recno', 'sn3_recno', '_is_synced', '_is_deleted',
      '_conferido', '_plaquetado', '_aprovado', '_isNew', '_is_unitized', '_is_divergent_baixa',
      '_history', 'DE_PARA', '_photoUrl', 'gps_lat', 'gps_lng', 'currentCampaignId'
    ];
    return { isValid: true, columns: cols };
  }

  public async getContextValue(key: string): Promise<string | null> {
    try {
      const match = await db.SYSTEM_CONTEXT.get(key);
      return match ? match.value : null;
    } catch {
      return null;
    }
  }

  public async setContextValue(key: string, value: string): Promise<void> {
    await db.SYSTEM_CONTEXT.put({
      key,
      value,
      updated_at: new Date().toISOString()
    });
  }

  public async getActiveCampaign(): Promise<string | null> {
    return await this.getContextValue('active_campaign');
  }

  public async getSelectedUnit(): Promise<string | null> {
    return await this.getContextValue('selected_unit');
  }

  public async getUnitConfigs(tenantid: string): Promise<Record<string, unknown>[]> {
    try {
      if (tenantid) {
        logger.info(">>> [SqliteService] getUnitConfigs requested for tenant:", tenantid);
      }
      const configs = await db.unit_configs.toArray();
      return configs as unknown as Record<string, unknown>[];
    } catch {
      return [];
    }
  }

  public async getUnitConfigsFromSql(): Promise<Record<string, unknown>[]> {
    return this.getUnitConfigs('');
  }

  public async saveUnitConfigs(configs: Record<string, unknown>[]): Promise<void> {
    const mapped: DexieUnitConfig[] = configs.map(cfg => ({
      id: String(cfg.id || cfg.filial || ''),
      tenantid: String(cfg.tenantid || ''),
      filial: String(cfg.filial || ''),
      nome: String(cfg.nome || cfg.filial || ''),
      hasGps: cfg.hasGps ? 1 : 0,
      requireNf: cfg.requireNf ? 1 : 0,
      requireSeriado: cfg.requireSeriado ? 1 : 0,
      allowNewAssets: cfg.allowNewAssets !== false ? 1 : 0,
      allowWriteOffs: cfg.allowWriteOffs !== false ? 1 : 0,
      requirePlaqueta: cfg.requirePlaqueta ? 1 : 0,
      // v25.70: ancora GPS persistida no disco fisico (Soberania de Dados)
      lat: cfg.lat !== undefined && cfg.lat !== null ? Number(cfg.lat) : undefined,
      lng: cfg.lng !== undefined && cfg.lng !== null ? Number(cfg.lng) : undefined,
      radius_meters: cfg.radius_meters !== undefined && cfg.radius_meters !== null ? Number(cfg.radius_meters) : undefined,
      is_active: cfg.is_active !== false ? 1 : 0,
      // Proveniência da âncora (sensor | manual) preservada no espelho físico.
      source: cfg.source === 'sensor' ? 'sensor' : cfg.source === 'manual' ? 'manual' : undefined,
      // Precisão do sensor preservada no espelho físico (só quando válida).
      accuracy: Number.isFinite(Number(cfg.accuracy)) && Number(cfg.accuracy) > 0 ? Number(cfg.accuracy) : undefined,
      updated_at: String(cfg.updated_at || '')
    }));
    await db.unit_configs.bulkPut(mapped);
  }

  /**
   * Unidades operacionais com pelo menos uma linha viva em `local_assets`.
   *
   * A leitura desce pelo índice `filial` só para as chaves distintas
   * (`uniqueKeys`) e confirma cada chave com uma leitura pequena pelo mesmo
   * índice. O `toArray()` anterior trazia a tabela inteira para a memória.
   *
   * SEM PERDER LINHAS ANTIGAS: a unidade continua a nascer das linhas vivas
   * (`_is_deleted === 0`), como antes. Uma linha sem `filial` não tem chave no
   * índice e deixava de aparecer como a unidade de texto «undefined»; nunca foi
   * uma unidade real — `getOperationalUnitsWithStats` já a excluía.
   */
  public async getOperationalUnits(): Promise<string[]> {
    try {
      const chaves = await db.local_assets.orderBy('filial').uniqueKeys();
      const filiais: string[] = [];
      for (const chave of chaves) {
        const f = String(chave ?? '');
        if (!f.trim()) continue;
        const viva = await db.local_assets
          .where('filial')
          .equals(chave)
          .filter(a => a._is_deleted === 0)
          .first();
        if (viva) filiais.push(f);
      }
      return filiais.sort();
    } catch {
      return [];
    }
  }

  public async getDynamicUnitsFromQuery(): Promise<{ values: Record<string, unknown>[] }> {
    try {
      const filiais = await this.getOperationalUnits();
      return { values: filiais.map(f => ({ filial: f, FILIAL: f })) };
    } catch {
      return { values: [] };
    }
  }

  public async getOperationalUnitsWithStats(tenantid?: string): Promise<Array<{ filial: string; displayName: string; total: number; checked: number; tenantid: string }>> {
    try {
      if (tenantid) {
        logger.info(">>> [SqliteService] getOperationalUnitsWithStats requested for tenant:", tenantid);
      }
      const tenantScope = String(tenantid || '').trim().toUpperCase();
      // Só descem as linhas do contrato (+ a carga antiga sem contrato). Antes
      // vinha a tabela `local_assets` inteira, com os outros contratos, e o
      // filtro de contrato corria em memória.
      const list = tenantScope
        ? await linhasDoContrato(
            db.local_assets as unknown as TabelaPorContrato<DexieAsset>,
            tenantScope
          )
        : await db.local_assets.toArray();
      // SRE ISOLAMENTO + CÓPIA POR CONTRATO: a MESMA linha pode existir com o
      // contrato do perfil e com `tenantid` vazio (carga antiga). As duas cópias
      // convivem na chave composta e a contagem somava as duas no cartão da
      // filial (12.636 viravam 25.272). Linhas de OUTRO contrato não entram; a
      // linha sem contrato fica (uma base sem tenantid não pode sumir) e a
      // `primarykey` decide a cópia que permanece na contagem.
      const scoped = list
        .filter(a => a._is_deleted === 0)
        .filter(a => !tenantScope || !String(a.tenantid || '').trim() || String(a.tenantid || '').trim().toUpperCase() === tenantScope);
      const nonDeleted = tenantScope ? uniqueAssetsForDisplay(scoped, tenantScope) : scoped;

      // Muro multi-tenant: unidade identificada pela chave composta [tenantid+filial].
      // Filiais homônimas de contratos diferentes viram entradas DISTINTAS.
      const filiaisAssets = Array.from(new Set(
        nonDeleted
          .map(a => unitContextKey(String(a.tenantid || ''), String(a.filial || '')))
          .filter(k => splitUnitContextKey(k).filial !== '')
      ));

      // Busca unidades configuradas
      const configList = await db.unit_configs.toArray();
      const filiaisConfigs = configList
        .map(c => unitContextKey(String((c as { tenantid?: string }).tenantid || ''), String(c.filial || c.nome || '')))
        .filter(k => splitUnitContextKey(k).filial !== '');

      // Config sem contrato que duplica uma filial já identificada pelos ativos
      // não vira unidade própria (era o cartão "SEM CONTRATO" e a contagem dobrada).
      const allKeys = Array.from(new Set([
        ...filiaisAssets,
        ...filterPhantomConfigKeys(filiaisAssets, filiaisConfigs)
      ]));

      const stats = allKeys.map(k => {
        const { tenantid: t, filial: f } = splitUnitContextKey(k);
        const filialAssets = nonDeleted.filter(a =>
          String(a.filial || '').toUpperCase().trim() === f &&
          String(a.tenantid || '').toUpperCase().trim() === t
        );
        const checkedAssets = filialAssets.filter(a => isConferido(a));
        // O rótulo espelha a coluna 'filial' da planilha (filial_raw), sem uppercase
        // nem reformatação. A chave (f) segue normalizada — é identidade, não texto.
        const rotulo = filialAssets.find(a => String(a.filial || '').trim() !== '');
        const displayName = rotulo
          ? String((rotulo as { filial_raw?: string }).filial_raw || rotulo.filial)
          : f;
        return {
          filial: displayName,
          displayName,
          tenantid: t,
          total: filialAssets.length,
          checked: checkedAssets.length
        };
      });
      return stats;
    } catch {
      return [];
    }
  }

  public async getOperationalStats(filial?: string): Promise<{
    totalAssets: number;
    checkedAssets: number;
    pendingAssets: number;
    discrepancyCount: number;
    recentLogs: Record<string, unknown>[];
  }> {
    try {
      // CONTAGEM POR ÍNDICE (v17): quatro `count()` sobre os índices derivados.
      //
      // O histórico desta leitura está no comentário do módulo
      // `painelAtivosPorIndice`: o `toArray()` gastava ~579 ms em 50 000 linhas
      // (medido em `bench/leituraBarata.bench.ts`) porque descia a tabela
      // inteira; o cursor com `filter()` era pior. Aqui o motor percorre só as
      // CHAVES de `[_pVivo+_pConf+_pDiv]` (ou do índice por filial) e nenhum
      // registo é deserializado.
      //
      // Os números são os mesmos de antes: a decisão de cada linha é a mesma
      // (`_is_deleted === 0`, `isConferido`, `_is_divergent_baixa === 1`, filial
      // em UPPER), tomada uma vez na escrita e carimbada nas linhas antigas pela
      // migração v17.
      const { totalAssets, checkedAssets, discrepancyCount } = await contarPainelPorIndice(
        db.ativos as unknown as TabelaDeAtivos,
        filial
      );
      const pendingAssets = totalAssets - checkedAssets;

      // Os 5 eventos mais recentes mantêm a ORDEM DE ANTES: `localeCompare`
      // descendente no `id`. A ordem do índice `id` é a dos code points, e as
      // duas não coincidem — em `localeCompare`, `LOG2` vem depois de
      // `LOG_1700...`; no índice vem antes. Uma leitura pelo índice trocava a
      // ordem do painel.
      //
      // O que fica barato é a leitura: descem só as CHAVES pelo índice `id`
      // (sem os registos), a ordenação é feita nessas strings e só os 5 ids
      // escolhidos são lidos. Antes vinha a `audit_logs` inteira para a
      // memória.
      const ids = (await db.audit_logs.orderBy('id').primaryKeys()) as string[];
      const escolhidos = [...ids].sort((a, b) => b.localeCompare(a)).slice(0, 5);
      const recentLogs = (
        (await db.audit_logs.bulkGet(escolhidos)).filter(Boolean)
      ) as unknown as Record<string, unknown>[];

      return {
        totalAssets,
        checkedAssets,
        pendingAssets,
        discrepancyCount,
        recentLogs
      };
    } catch {
      return { totalAssets: 0, checkedAssets: 0, pendingAssets: 0, discrepancyCount: 0, recentLogs: [] };
    }
  }

  public async getTotalAssetsCount(): Promise<number> {
    try {
      return await db.ativos.count();
    } catch {
      return 0;
    }
  }

  /**
   * Localidades/endereços disponíveis no aparelho para a busca da âncora.
   *
   * Lê as duas tabelas de trabalho (`ativos` viva + `local_assets` baseline) e
   * o índice `addresses`, usa o endereço efetivo (`pickAssetAddress`: local
   * auditado, `endereco`, `LOCALIZACAO`, `CENTRO_CUSTO`) e junta o GPS de
   * qualquer linha da mesma localidade. Antes lia só `db.ativos` e só a coluna
   * `endereco`, e guardava o GPS da primeira linha — uma localidade sem GPS na
   * primeira linha perdia a coordenada que outra linha já tinha, e um endereço
   * que só existia em `local_assets` ou no índice não era encontrado offline.
   */
  public async getAddressesFromAssetsCounting(tenantid?: string): Promise<{ endereco: string; filial: string; lat?: number; lng?: number }[]> {
    try {
      const scope = String(tenantid || '').trim().toUpperCase();
      const pertencemAoContrato = (valor: unknown): boolean => {
        if (!scope) return true;
        const val = String(valor || '').trim().toUpperCase();
        if (!val) return true; // linha legada sem contrato continua visível
        return val === scope || val.includes(scope) || scope.includes(val);
      };
      const results: { endereco: string; filial: string; lat?: number; lng?: number }[] = [];
      const indexByKey = new Map<string, number>();
      const registar = (filialBruta: unknown, enderecoBruto: unknown, gps: { lat: number; lng: number } | null) => {
        const filial = String(filialBruta || '').trim();
        const endereco = String(enderecoBruto || '').trim();
        if (!endereco) return;
        const key = `${filial.toUpperCase()}|${endereco.toUpperCase()}`;
        const idx = indexByKey.get(key);
        if (idx === undefined) {
          indexByKey.set(key, results.length);
          results.push({ endereco, filial, ...(gps ? { lat: gps.lat, lng: gps.lng } : {}) });
          return;
        }
        const atual = results[idx];
        if ((atual.lat === undefined || atual.lng === undefined) && gps) {
          atual.lat = gps.lat;
          atual.lng = gps.lng;
        }
      };

      for (const tabela of [db.ativos, db.local_assets]) {
        const list = await tabela.toArray();
        for (const a of list) {
          if (a._is_deleted === 1) continue;
          if (!pertencemAoContrato(a.tenantid)) continue;
          registar(a.filial, pickAssetAddress(a), assetGpsPair(a));
        }
      }

      try {
        const enderecos = await db.addresses.toArray();
        for (const row of enderecos) {
          if (!pertencemAoContrato(row.tenantid)) continue;
          registar(row.filial, row.codigo_endereco, null);
        }
      } catch { /* índice opcional */ }

      return results;
    } catch {
      return [];
    }
  }

  public async logAuditEvent(
    usuario: string,
    acao: string,
    tabela: string,
    registro_id: string,
    details: string,
    delta?: string,
    /** Instante da linha (ISO). Só os testes o fixam; o runtime usa «agora». */
    atualizadoEm?: string
  ): Promise<void> {
    // Ponto único: carimba o contrato do momento, guarda o estado novo em
    // `new_data` e põe o evento na fila da nuvem.
    await gravarAuditoria({
      usuario,
      acao,
      tabela,
      registro_id,
      details,
      delta: delta ?? null,
      updated_at: atualizadoEm
    });
  }

  public async query(sql: string, params: unknown[] = []): Promise<Record<string, unknown>[]> {
    throw new Error(`[SRE] Motor SQL legado purgado. Use APIs Dexie diretamente. Query: ${sql}, Params: ${params.length}`);
  }

  public async execute(sql: string, params: unknown[] = []): Promise<void> {
    throw new Error(`[SRE] Motor SQL legado purgado. Use APIs Dexie diretamente. Query: ${sql}, Params: ${params.length}`);
  }

  public async executeRaw(sql: string): Promise<void> {
    throw new Error(`[SRE] Motor SQL legado purgado. Use APIs Dexie diretamente. Query: ${sql}`);
  }

  public async executeBatch(set: { statement: string; values: unknown[] }[]): Promise<void> {
    throw new Error(`[SRE] Motor SQL legado purgado. Use APIs Dexie diretamente. Batch size: ${set.length}`);
  }

  public async saveDatabase(): Promise<void> {
    return Promise.resolve();
  }

  public async getFirstValidFilial(): Promise<string> {
    const first = await db.local_assets.limit(1).first();
    return first ? first.filial : 'GERAL';
  }

  public async getReactiveFilial(): Promise<string> {
    const first = await db.local_assets.limit(1).first();
    if (first && first.filial) {
      return first.filial;
    }
    const firstConfig = await db.unit_configs.limit(1).first();
    if (firstConfig && firstConfig.filial) {
      return firstConfig.filial;
    }
    return 'GERAL';
  }

  /**
   * SRE ISOLAMENTO (local): filtra registros cuja chave (primarykey) já existe
   * localmente sob OUTRO tenantid. O upsert local é por primarykey; sem essa
   * proteção, um sync/restore de outro contrato sobrescreveria (e re-etiquetaria)
   * os ativos deste contrato — mesmo bug sanitizado na nuvem. Registros de outro
   * contrato são preservados intactos (a carga é ignorada apenas nessas chaves).
   */
  public async filterCrossTenantWrites(mappedChunk: DexieAsset[]): Promise<DexieAsset[]> {
    // Campos que vivem no aparelho e nunca se apagam só porque a linha de fora
    // os omite (ver o bloco que os aplica mais abaixo).
    const CAMPOS_DO_APARELHO: Array<keyof DexieAsset> = [
      '_localMaster',
      // O carimbo do reenvio é uma decisão deste aparelho: o pull seguinte vem
      // sem ele e o `bulkPut` apagava-o, fazendo o botão reenviar tudo de novo.
      '_localReenviadoEm',
      // A ÁREA DO INVENTÁRIO: a coluna `area_id` nasceu depois dos ativos já
      // estarem na nuvem, e o primeiro pull devolve essas linhas sem área. Sem
      // esta lista o `bulkPut` substituía o registo inteiro e apagava no
      // aparelho a única cópia da área (a nuvem ainda não tem nenhuma). O
      // valor da nuvem só ganha quando chega preenchido.
      'areaId',
      'areaName',
      // A ORIGEM DO INVENTÁRIO só existe no aparelho enquanto a coluna
      // `origem_conferencia` não estiver aplicada na nuvem. Sem esta lista, o
      // pull seguinte apagava-a (o `bulkPut` substitui o registo inteiro) e o
      // filtro do mapa voltava a «sem origem» depois de cada sincronização.
      '_origemConferencia',
      '_origemTransacao',
      '_sourceRow',
      'source_primarykey',
      'source_row',
      'import_batch',
      'rad_recno'
    ];
    // O carimbo da última recusa NÃO está na lista: o pull que a nuvem
    // confirma (`markSynced`) tem de o apagar, e a fila volta a carimbá-lo na
    // falha seguinte (docs de `utils/syncFalha`).
    const estaVazio = (valor: unknown): boolean =>
      valor === undefined || valor === null || valor === '' ||
      (typeof valor === 'object' && !Array.isArray(valor) && Object.keys(valor as object).length === 0);

    // Normaliza o tenantid para UPPER (canônico) — garante chaves compostas
    // consistentes [tenantid+primarykey] independentemente do case da fonte.
    const normalizedChunk = mappedChunk.map(m => ({
      ...m,
      tenantid: String(m.tenantid || '').trim().toUpperCase(),
    }));
    const existingRows = await db.local_assets.bulkGet(
      normalizedChunk.map(m => [String(m.tenantid || '').trim().toUpperCase(), String(m.primarykey || '')] as [string, string])
    );
    const safeChunk: DexieAsset[] = [];
    let skipped = 0;
    for (let k = 0; k < normalizedChunk.length; k++) {
      const incoming = normalizedChunk[k];
      const existing = existingRows[k];
      // Com a chave composta [tenantid+primarykey] a colisão entre contratos é
      // estruturalmente impossível; este guard permanece como invariante de
      // segurança para escritas legadas que ignorem o par composto.
      if (existing && String(existing.tenantid || '').trim().toUpperCase() !== String(incoming.tenantid || '').trim().toUpperCase()) {
        skipped++;
        logger.warn(
          `[SRE ISOLAMENTO] Bloqueada sobrescrita entre contratos na chave ${incoming.primarykey}: ` +
          `local=${String(existing.tenantid || '(vazio)')} × carga=${String(incoming.tenantid || '(vazio)')}. Registro local preservado.`
        );
        continue;
      }
      // CAMPOS DO APARELHO: a linha que chega sem o campo (pull de uma base
      // cuja coluna ainda não existe, backup antigo, restauro) NÃO apaga o que
      // este aparelho já afirmou — o `bulkPut` substitui o registo inteiro. O
      // campo só muda quando chega preenchido.
      if (existing) {
        const origem = existing as unknown as Record<string, unknown>;
        const destino = incoming as unknown as Record<string, unknown>;
        for (const campo of CAMPOS_DO_APARELHO) {
          if (estaVazio(destino[campo])) destino[campo] = origem[campo];
        }
      }
      safeChunk.push(incoming);
    }
    if (skipped > 0) {
      logger.warn(`[SRE ISOLAMENTO] ${skipped} registro(s) de outro contrato preservado(s) neste lote (chaves coincidentes).`);
    }
    return safeChunk;
  }

  /**
   * A LINHA DA NUVEM → A LINHA DOS ESPELHOS, UMA VEZ
   * ============================================================================
   * Esta conversão grava a coordenada nas duas grafias, a proveniência do ponto,
   * a conferência e o selo. Estava dentro do laço do lote; o pull passou a
   * reaproveitá-la para gravar só as linhas que carregam decisão local, e duas
   * cópias do mapeamento seriam a forma garantida de as duas divergirem.
   */
  private mapAssetToDexie(asset: Record<string, unknown>, markSynced: boolean): DexieAsset {
    const primaryKeyVal = String(asset.primarykey || asset.id || '');
    if (!primaryKeyVal) {
      throw new Error("[FATAL_IMPORT_CRASH] Chave primária vazia detectada no lote.");
    }
    const gps = assetGpsPair(asset);

    const mapped: DexieAsset = {
      id: primaryKeyVal,
      primarykey: primaryKeyVal,
      // UPPER canônico — chave composta [tenantid+primarykey] consistente.
      tenantid: String(asset.tenantid || '').trim().toUpperCase(),
      filial: String(asset.filial || asset._unitid || asset.unitid || asset.unitId || ''),
      status: String(asset.status || 'P'),
      etiqueta: String(asset.etiqueta || ''),
      tag: String(asset.tag || asset.etiqueta || ''),
      qt: Number(asset.qt ?? 1),
      descricaodoativo: String(asset.descricaodoativo || ''),
      serial: asset.serial !== undefined && asset.serial !== null ? String(asset.serial) : null,
      dataaqusic: asset.dataaqusic !== undefined && asset.dataaqusic !== null ? String(asset.dataaqusic) : null,
      cnpj: asset.cnpj !== undefined && asset.cnpj !== null ? String(asset.cnpj) : null,
      nomefornecedor: asset.nomefornecedor !== undefined && asset.nomefornecedor !== null ? String(asset.nomefornecedor) : null,
      notafiscal: asset.notafiscal !== undefined && asset.notafiscal !== null ? String(asset.notafiscal) : null,
      endereco: asset.endereco !== undefined && asset.endereco !== null ? String(asset.endereco) : null,
      registro: asset.registro !== undefined && asset.registro !== null ? String(asset.registro) : null,
      subreg: asset.subreg !== undefined && asset.subreg !== null ? String(asset.subreg) : null,
      databaixa: asset.databaixa !== undefined && asset.databaixa !== null ? String(asset.databaixa) : null,
      contacontabil: asset.contacontabil !== undefined && asset.contacontabil !== null ? String(asset.contacontabil) : null,
      centrodecusto: asset.centrodecusto !== undefined && asset.centrodecusto !== null ? String(asset.centrodecusto) : null,
      vlraquisic: valorDeAquisicao(asset),
      sn1_recno: asset.sn1_recno !== undefined && asset.sn1_recno !== null ? Number(asset.sn1_recno) : null,
      sn3_recno: asset.sn3_recno !== undefined && asset.sn3_recno !== null ? Number(asset.sn3_recno) : null,
      _is_synced: markSynced ? 1 : (Number(asset._is_synced) === 1 ? 1 : 0),
      _is_deleted: asset._is_deleted ? 1 : 0,
      _conferido: isConferido(asset) ? 1 : 0,
      // LOCAL ONDE FOI ENCONTRADO: o pull já o traz em `_localMaster`
      // (`localMasterDaNuvem`). Sem esta linha o bulkPut do lote gravava a
      // linha SEM o campo — o pior apagamento era o da própria carga da base.
      _localMaster: asset._localMaster !== undefined && asset._localMaster !== null
        ? String(asset._localMaster).trim() || null
        : null,
      // ÁREA DO INVENTÁRIO: o pull já a traz em `areaId` (`areaDaNuvem`). Sem
      // esta linha o `bulkPut` da carga gravava a linha SEM a área.
      areaId: asset.areaId !== undefined && asset.areaId !== null
        ? String(asset.areaId).trim() || null
        : null,
      areaName: asset.areaName !== undefined && asset.areaName !== null
        ? String(asset.areaName).trim() || null
        : null,
      _auditor: asset._auditor !== undefined && asset._auditor !== null ? String(asset._auditor) : null,
      _dataLeitura: asset._dataLeitura !== undefined && asset._dataLeitura !== null ? String(asset._dataLeitura) : null,
      // ORIGEM DO INVENTÁRIO: o lote gravava a conferência mas não a tela que a
      // fez — o mapa contava todos os conferidos como «sem origem» depois de
      // qualquer gravação em lote.
      _origemTransacao: asset._origemTransacao !== undefined && asset._origemTransacao !== null
        ? String(asset._origemTransacao).trim() || null
        : null,
      _origemConferencia: asset._origemConferencia !== undefined && asset._origemConferencia !== null
        ? String(asset._origemConferencia).trim() || null
        : null,
      _plaquetado: asset._plaquetado ? 1 : 0,
      _aprovado: asset._aprovado ? 1 : 0,
      _isNew: asset._isNew ? 1 : 0,
      _is_unitized: asset._is_unitized ? 1 : 0,
      _is_divergent_baixa: asset._is_divergent_baixa ? 1 : 0,
      // `_history` é TEXT: um array gravado com `String(...)` virava
      // `[object Object]` e a ficha abria com o histórico rebentado.
      _history: serializarHistorico(asset._history),
      DE_PARA: asset.DE_PARA !== undefined && asset.DE_PARA !== null ? String(asset.DE_PARA) : null,
      _photoUrl: asset._photoUrl !== undefined && asset._photoUrl !== null ? String(asset._photoUrl) : null,
      // PONTE GPS: a linha que desce da nuvem traz `gps_lat`/`gps_lng` e
      // a conferência grava `latitude`/`longitude`. As duas grafias são
      // gravadas para que ficha, mapa e envio leiam o mesmo ponto.
      // CAMPOS DO APARELHO que o lote não gravava: a carga/pull substitui o
      // registo inteiro (`bulkPut`) e estes campos desapareciam no primeiro
      // pull — o «de → para» da planilha (1:1), a etiquetagem, o registo
      // adotado e o carimbo da última recusa.
      filial_raw: asset.filial_raw !== undefined && asset.filial_raw !== null ? String(asset.filial_raw) : null,
      _unitid: asset._unitid !== undefined && asset._unitid !== null ? String(asset._unitid) : undefined,
      rad_recno: asset.rad_recno !== undefined && asset.rad_recno !== null ? String(asset.rad_recno) : null,
      _sourceRow: (asset._sourceRow as Record<string, string> | null | undefined) ?? null,
      source_primarykey: asset.source_primarykey !== undefined && asset.source_primarykey !== null ? String(asset.source_primarykey) : null,
      source_row: asset.source_row !== undefined && asset.source_row !== null ? Number(asset.source_row) : null,
      import_batch: asset.import_batch !== undefined && asset.import_batch !== null ? String(asset.import_batch) : null,
      // CARIMBO DA ÚLTIMA RECUSA: o pull confirmado pela nuvem (`markSynced`)
      // deixa o registo igual à nuvem, sem carimbo nenhum — a próxima falha
      // volta a carimbá-lo (`utils/syncFalha`).
      _syncFailAt: markSynced ? null : (asset._syncFailAt !== undefined && asset._syncFailAt !== null ? String(asset._syncFailAt) : null),
      _syncFailReason: markSynced ? null : (asset._syncFailReason !== undefined && asset._syncFailReason !== null ? String(asset._syncFailReason) : null),
      tag_atual: asset.tag_atual !== undefined && asset.tag_atual !== null ? String(asset.tag_atual) : undefined,
      status_auditoria: asset.status_auditoria !== undefined && asset.status_auditoria !== null ? String(asset.status_auditoria) : undefined,
      descricao: asset.descricao !== undefined && asset.descricao !== null ? String(asset.descricao) : undefined,
      codigo_barra_coletado: asset.codigo_barra_coletado !== undefined && asset.codigo_barra_coletado !== null ? String(asset.codigo_barra_coletado) : undefined,
      LOCALIZACAO: asset.LOCALIZACAO !== undefined && asset.LOCALIZACAO !== null ? String(asset.LOCALIZACAO) : null,
      CENTRO_CUSTO: asset.CENTRO_CUSTO !== undefined && asset.CENTRO_CUSTO !== null ? String(asset.CENTRO_CUSTO) : null,
      gps_lat: gps?.lat ?? null,
      gps_lng: gps?.lng ?? null,
      latitude: gps?.lat ?? null,
      longitude: gps?.lng ?? null,
      // Proveniência do ponto: sem estas três colunas no mapeamento, o
      // lote (autosave/pull/carga) gravava a coordenada sem saber se era
      // do sensor — e o mapa de calor não tinha como descartar sintético
      // nem ruído (ver utils/assetGps.hasMapCoords).
      _gps_accuracy: asset._gps_accuracy !== undefined && asset._gps_accuracy !== null ? Number(asset._gps_accuracy) : null,
      _gps_source: asset._gps_source !== undefined && asset._gps_source !== null ? String(asset._gps_source) : null,
      _gps_at: asset._gps_at !== undefined && asset._gps_at !== null ? String(asset._gps_at) : null,
      currentCampaignId: asset.currentCampaignId !== undefined && asset.currentCampaignId !== null ? String(asset.currentCampaignId) : null
    };

    return mapped;
  }

  /**
   * O PULL NÃO APAGA A PROVA DA PLANILHA NEM O VALOR DO APARELHO.
   *
   * A nuvem não guarda `_sourceRow` e pode ainda ter `vlraquisic = 0`. Antes do
   * `bulkPut`, a linha existente do mesmo contrato devolve, pela regra única
   * (`preservarValorDeAquisicaoLocal`), a prova literal e o valor que a linha
   * que desceu não traz.
   */
  private preservarDadosDaLinhaLocal(mapped: DexieAsset[]): Promise<DexieAsset[]> {
    return preservarValorDeAquisicaoNoLote(mapped, (chaves) =>
      db.ativos.where('primarykey').anyOf(chaves).toArray()
    );
  }

  public async bulkInsertAssetsOfflineFirst(
    assets: Record<string, unknown>[],
    onProgress?: (processed: number, total: number) => void,
    options?: { markSynced?: boolean }
  ): Promise<void> {
    const total = assets.length;
    let processed = 0;
    // 1.000 por bulkPut dentro da MESMA transação: 7 ondas de escrita no
    // IndexedDB em vez de 35 para uma carga de 7.000 ativos. O limite de 200
    // existia para o motor SQL legado, que já foi purgado.
    const CHUNK_SIZE = 1000;

    this.isImportingBatch = true;
    logger.info(`>>> [Dexie SRE Batch] Iniciando bulk insert de ${total} ativos...`);

    try {
      await db.transaction('rw', [db.ativos, db.local_assets], async () => {
        for (let i = 0; i < total; i += CHUNK_SIZE) {
          const chunk = assets.slice(i, i + CHUNK_SIZE);
          
          const mappedChunk: DexieAsset[] = await this.preservarDadosDaLinhaLocal(
            chunk.map(asset => this.mapAssetToDexie(asset, !!options?.markSynced))
          );

          // SRE ISOLAMENTO (local): nunca sobrescrever registros de OUTRO contrato
          // (mesma regra aplicada na nuvem com onConflict 'tenantid, id').
          const safeChunk = await this.filterCrossTenantWrites(mappedChunk);
          await db.ativos.bulkPut(safeChunk);
          await db.local_assets.bulkPut(safeChunk);

          processed += chunk.length;
          if (onProgress) {
            onProgress(processed, total);
          }
        }
      });

      const diskCount = await db.local_assets.count();
      logger.info(`>>> [Dexie SRE Batch] Contra-prova: total lido=${total}, gravado em disco=${diskCount}`);
      if (diskCount < total) {
        throw new Error(`[FATAL_IMPORT_CRASH] Contra-prova falhou: total esperado ${total}, mas em disco consta ${diskCount}.`);
      }

      logger.info(`>>> [Dexie SRE Batch] Sincronização concluída com sucesso! ${processed} itens persistidos.`);
    } catch (error) {
      logger.error('[FATAL_IMPORT_CRASH]', error);
      throw error;
    } finally {
      this.isImportingBatch = false;
    }
  }

  public async saveCampaigns(campaigns: Record<string, unknown>[]): Promise<void> {
    const mapped = campaigns.map(c => ({
      id: String(c.id || ''),
      name: String(c.name || ''),
      description: String(c.description || ''),
      status: String(c.status || 'CREATED'),
      tenantid: String(c.tenantid || ''),
      created_at: String(c.created_at || new Date().toISOString()),
      start_date: String(c.start_date || c.created_at || new Date().toISOString()),
      end_date: c.end_date ? String(c.end_date) : null,
      unit_id: String(c.unit_id || c.filial || c._unitid || ''),
      filial: String(c.filial || c.unit_id || c._unitid || ''),
      created_by: String(c.created_by || '')
    }));
    await db.campaigns.bulkPut(mapped);
  }

  public async getCampaigns(tenantid?: string | string[]): Promise<Record<string, unknown>[]> {
    try {
      const camps = await db.campaigns.toArray();
      const tenants = Array.isArray(tenantid)
        ? tenantid.map(t => String(t).trim().toUpperCase())
        : tenantid ? [String(tenantid).trim().toUpperCase()] : [];
      if (tenants.length === 0) return camps as unknown as Record<string, unknown>[];
      return camps.filter(c => tenants.includes(String(c.tenantid || '').trim().toUpperCase())) as unknown as Record<string, unknown>[];
    } catch {
      return [];
    }
  }

  public async saveLocalAsset(
    id: string, vlr: number, filial: string, desc: string, registro: string, qt: number,
    tenant: string, primarykey: string, conferido: number, isNew: number, isSynced: number, endereco: string
  ): Promise<void> {
    const item: DexieAsset = {
      id,
      primarykey,
      tenantid: tenant,
      filial,
      status: conferido ? 'CONFERIDO' : 'P',
      etiqueta: id,
      tag: id,
      qt: Number(qt ?? 1),
      descricaodoativo: desc,
      serial: null,
      dataaqusic: null,
      cnpj: null,
      nomefornecedor: null,
      notafiscal: null,
      endereco,
      registro,
      subreg: null,
      databaixa: null,
      contacontabil: null,
      centrodecusto: null,
      vlraquisic: Number(vlr ?? 0),
      sn1_recno: null,
      sn3_recno: null,
      _is_synced: isSynced,
      _is_deleted: 0,
      _conferido: conferido,
      _plaquetado: 0,
      _aprovado: 0,
      _isNew: isNew,
      _is_unitized: 0,
      _is_divergent_baixa: 0,
      _history: null,
      DE_PARA: null,
      _photoUrl: null,
      gps_lat: null,
      gps_lng: null
    };
    await db.ativos.put(item);
    await db.local_assets.put(item);
  }

  public async getAssetsOffline(): Promise<Record<string, unknown>[]> {
    const assets = await db.ativos.toArray();
    return assets as unknown as Record<string, unknown>[];
  }

  public getIsInitialized(): boolean {
    return this.isInitialized;
  }

  public getNativeDb(): unknown {
    return null;
  }

  public getDbStatus(): string {
    return this.dbStatus;
  }

  public getStorageSource(): string {
    return 'DEXIE_INDEXEDDB';
  }

  public getNativePath(): string {
    return 'IndexedDB://InventoryLocalStore';
  }

  public async setSystemStatus(status: string): Promise<void> {
    this.dbStatus = status as DatabaseStatus;
    await this.setContextValue('system_status', status);
  }

  public setPermissionsGranted(granted: boolean): void {
    logger.info(">>> [SqliteService] setPermissionsGranted called with:", granted);
  }

  public async getFileStatus(): Promise<{ status: string; path: string; fileName?: string }> {
    const isNative = Capacitor.isNativePlatform();
    // Mobile (Capacitor Native): sempre 'linked' — o sistema de arquivos fisico
    // (showDirectoryPicker / C:\GBR_Inventario) NAO se aplica ao ambiente nativo.
    // O gerenciamento de arquivos mobile usa GBR_KARDEK_DATA/local_assets_secure.dat
    if (isNative) {
      return {
        status: 'linked',
        path: 'GBR_KARDEK_DATA/local_assets_secure.dat',
        fileName: 'local_assets_secure'
      };
    }
    // Desktop/Web: retorna linked apenas se o SQLite ja foi inicializado
    return {
      status: this.isInitialized ? 'linked' : 'permission_denied',
      path: this.getNativePath() || 'IndexedDB',
      fileName: 'InventoryLocalStore'
    };
  }

  public async requestFilePermission(): Promise<boolean> {
    logger.info(">>> [SqliteService] requestFilePermission called (Web/Dexie Simulation)");
    try {
      await this.init(true);
      return true;
    } catch (err) {
      logger.error(">>> [SqliteService] Error in requestFilePermission:", err);
      return false;
    }
  }

  public async obterContextoAtivo(): Promise<{ selectedUnit: string; currentCampaignId: string }> {
    const selectedUnit = await this.getSelectedUnit() || '';
    const currentCampaignId = await this.getActiveCampaign() || '';
    return { selectedUnit, currentCampaignId };
  }

  public async loadStateCompleto(): Promise<Record<string, unknown>> {
    const assets = await this.getAllAssets();
    const selectedUnit = await this.getSelectedUnit() || '';
    const currentCampaignId = await this.getActiveCampaign() || '';
    // `companies` sai daqui já como array: quem consome este estado (o
    // arranque em contingência) percorre a lista com `.map`.
    return {
      ...listasDoEstado({ assets }),
      selectedUnit,
      currentCampaignId,
      status: assets.length > 0 ? DatabaseStatus.LOADED : DatabaseStatus.EMPTY,
      lastUpdated: new Date().toISOString()
    };
  }

  public async getAllAssets(): Promise<Record<string, unknown>[]> {
    try {
      const list = await db.ativos.toArray();
      return list.filter(a => a._is_deleted === 0) as unknown as Record<string, unknown>[];
    } catch (err) {
      logger.error(">>> [SqliteService] Erro ao buscar todos os ativos:", err);
      return [];
    }
  }

  public async getAssetCount(): Promise<number> {
    try {
      const localCount = await db.local_assets.count();
      const ativosCount = await db.ativos.count();
      return Math.max(localCount, ativosCount);
    } catch {
      return 0;
    }
  }

  public async countAtivos(): Promise<number> {
    return await this.getAssetCount();
  }

  /**
   * Contagem de ativos escopada por tenantid (SRE: isolamento entre contratos).
   * Sem tenant, delega à contagem global. Usado no roteamento pós-login para
   * decidir se o usuário deve ser direcionado à primeira carga de dados.
   */
  public async countAtivosByTenant(tenantid?: string | null): Promise<number> {
    const t = String(tenantid || '').trim().toUpperCase();
    if (!t) return await this.getAssetCount();
    try {
      // A contagem desce pela chave primária `[tenantid+primarykey]` e só soma
      // — o `toArray()` anterior trazia os dois espelhos inteiros para contar
      // por filtro em memória.
      //
      // SEM PERDER LINHAS ANTIGAS: até a migração de casing correr, uma linha
      // pode ter `tenantid` em minúsculas e ficaria fora da faixa exacta; nesse
      // caso (sem marcador) a contagem percorre a tabela com o mesmo cursor e a
      // mesma comparação de antes. Quando o marcador existe, a migração já
      // normalizou todas as linhas para UPPER e a faixa vê-as a todas.
      const canonicalized = await db.SYSTEM_CONTEXT.get(TENANT_CASE_MARKER)
        .then(Boolean)
        .catch(() => false);
      const contar = async (tabela: 'local_assets' | 'ativos'): Promise<number> => {
        if (canonicalized) {
          return await db[tabela]
            .where('[tenantid+primarykey]')
            .between([t, Dexie.minKey], [t, Dexie.maxKey])
            .count();
        }
        let total = 0;
        await db[tabela].each(a => {
          if (String(a.tenantid || '').trim().toUpperCase() === t) total += 1;
        });
        return total;
      };
      const [localAssets, ativos] = await Promise.all([contar('local_assets'), contar('ativos')]);
      return Math.max(localAssets, ativos);
    } catch {
      return 0;
    }
  }

  /**
   * F0: resíduos anteriores à v7 podem ter `tenantid` fora do UPPER canónico e,
   * como o índice `[tenantid+primarykey]` é sensível a maiúsculas, ficariam
   * fora da contagem pelo índice. Esta normalização é uma migração explícita:
   * roda em transação única, uma vez por base (marcador em SYSTEM_CONTEXT), e
   * NUNCA dentro de `countAssetMirrors`.
   *
   * Colisão com a linha canónica: a canónica é preservada intacta e a variante
   * legada fica onde está (não é apagada nem sobrescreve). Como as duas têm a
   * mesma `primarykey`, contam como um único ativo.
   */
  public async migrateLegacyTenantids(): Promise<{ repaired: number; skipped: number }> {
    try {
      if (await db.SYSTEM_CONTEXT.get(TENANT_CASE_MARKER)) return { repaired: 0, skipped: 0 };
    } catch {
      return { repaired: 0, skipped: 0 };
    }
    let repaired = 0;
    let skipped = 0;
    await db.transaction('rw', db.local_assets, db.ativos, db.SYSTEM_CONTEXT, async () => {
      const tables: Array<'local_assets' | 'ativos'> = ['local_assets', 'ativos'];
      for (const table of tables) {
        const rows = (await db[table].toArray()) as Array<{ tenantid?: unknown; primarykey?: unknown; id?: unknown }>;
        for (const row of rows) {
          const raw = String(row.tenantid ?? '');
          const canonical = raw.trim().toUpperCase();
          if (canonical === '' || raw === canonical) continue;
          const primarykey = String(row.primarykey ?? row.id ?? '');
          const target: [string, string] = [canonical, primarykey];
          if (await db[table].get(target)) {
            skipped++;
            continue;
          }
          await db[table].delete([raw, primarykey]);
          await db[table].put({ ...row, tenantid: canonical } as DexieAsset);
          repaired++;
        }
      }
      await db.SYSTEM_CONTEXT.put({
        key: TENANT_CASE_MARKER,
        value: '1',
        updated_at: new Date().toISOString()
      });
    });
    if (repaired > 0 || skipped > 0) {
      logger.warn(`[SRE] tenantid legado: ${repaired} normalizada(s) em transação; ${skipped} ignorada(s) por já existir a linha canónica.`);
    }
    return { repaired, skipped };
  }

  /**
   * Contra-prova por espelho físico: conta `local_assets`, `ativos` e `assets`
   * separadamente e devolve o total canónico (maior espelho) — a MESMA regra de
   * `getAssetCount`/`countAtivosByTenant`. O Gestor de Base contava só
   * `local_assets`: com dados vivos noutro espelho (versões anteriores do app
   * escreviam apenas um), anunciava 0 ativos enquanto a Unidade Operacional
   * mostrava milhares. Devolver cada espelho permite explicar a diferença em
   * vez de escondê-la.
   *
   * Leitura pura: usa o índice `[tenantid+primarykey]` quando a migração de
   * casing já correu; até lá — e sem nunca escrever — cai na varredura para não
   * perder resíduo legado.
   */
  public async countAssetMirrors(
    tenantid?: string | null
  ): Promise<{ local_assets: number; ativos: number; total: number }> {
    const t = String(tenantid || '').trim().toUpperCase();
    // Uma leitura só para as três tabelas; falha no marcador = varredura segura.
    const canonicalized = await db.SYSTEM_CONTEXT.get(TENANT_CASE_MARKER)
      .then(Boolean)
      .catch(() => false);
    const countTable = async (table: 'local_assets' | 'ativos'): Promise<number> => {
      try {
        if (!t) return await db[table].count();
        if (canonicalized) {
          return await db[table]
            .where('[tenantid+primarykey]')
            .between([t, Dexie.minKey], [t, Dexie.maxKey])
            .count();
        }
        const rows = (await db[table].toArray()) as { tenantid?: unknown }[];
        return rows.filter(a => String(a.tenantid || '').trim().toUpperCase() === t).length;
      } catch {
        return 0;
      }
    };
    const [local_assets, ativos] = await Promise.all([
      countTable('local_assets'),
      countTable('ativos')
    ]);
    return { local_assets, ativos, total: Math.max(local_assets, ativos) };
  }

  public async saveInventoryConfig(config: Record<string, unknown>): Promise<void> {
    logger.info(">>> [SqliteService] saveInventoryConfig called with:", config);
    if (config.selectedUnit) {
      await this.setContextValue('selected_unit', String(config.selectedUnit));
    }
    if (config.currentCampaignId) {
      await this.setContextValue('active_campaign', String(config.currentCampaignId));
    }
    if (config.tenantid) {
      await this.setContextValue('tenantid', String(config.tenantid));
    }
    if (config.lastUpdated) {
      await this.setContextValue('last_updated', String(config.lastUpdated));
    }
  }

  public async getInventoryConfig(): Promise<Record<string, unknown> | null> {
    try {
      const selectedUnit = await this.getContextValue('selected_unit');
      const currentCampaignId = await this.getContextValue('active_campaign');
      const tenantid = await this.getContextValue('tenantid');
      const lastUpdated = await this.getContextValue('last_updated');
      
      if (!selectedUnit && !currentCampaignId && !tenantid && !lastUpdated) {
        return null;
      }

      return {
        selectedUnit,
        currentCampaignId,
        tenantid,
        lastUpdated
      };
    } catch {
      return null;
    }
  }

  public async closeCurrentConnection(): Promise<void> {
    logger.info(">>> [SqliteService] closeCurrentConnection called.");
    await this.closeConnection();
  }

  public async deleteCampaignSql(campaignId: string): Promise<void> {
    logger.info(">>> [SqliteService] deleteCampaignSql called for:", campaignId);
    await db.campaigns.delete(campaignId);
  }

  public async saveCampaign(c: Record<string, unknown>): Promise<void> {
    logger.info(">>> [SqliteService] saveCampaign called for:", c.id);
    const mapped = {
      id: String(c.id || ''),
      name: String(c.name || ''),
      description: String(c.description || ''),
      status: String(c.status || 'CREATED'),
      tenantid: String(c.tenantid || ''),
      created_at: String(c.created_at || new Date().toISOString()),
      start_date: String(c.start_date || c.created_at || new Date().toISOString()),
      end_date: c.end_date ? String(c.end_date) : null,
      unit_id: String(c.unit_id || c.filial || c._unitid || ''),
      filial: String(c.filial || c.unit_id || c._unitid || ''),
      created_by: String(c.created_by || '')
    };
    await db.campaigns.put(mapped);
  }

  public async persist(): Promise<void> {
    logger.info(">>> [SqliteService] persist (no-op for IndexedDB).");
    return Promise.resolve();
  }

  public async saveUnitConfigToSql(config: Record<string, unknown>): Promise<void> {
    logger.info(">>> [SqliteService] saveUnitConfigToSql called.");
    await this.saveUnitConfigs([config]);
  }

  public async isBatteryCritical(): Promise<boolean> {
    try {
      if ('getBattery' in navigator) {
        const nav = navigator as unknown as { getBattery: () => Promise<{ level: number; charging: boolean }> };
        const battery = await nav.getBattery();
        return battery.level <= 0.05 && !battery.charging;
      }
    } catch (e) {
      logger.warn(">>> [SqliteService] Battery API error:", e);
    }
    return false;
  }

  /**
   * LIMPEZA DE UNIDADES — O CARIMBO DA FALHA MORRE COM O REGISTO
   * ============================================================================
   * A «Limpeza Total» de uma unidade (MainMenu) filtrava o
   * cache do localforage e o estado React, mas deixava as linhas da unidade nos
   * duas tabelas espelhadas Dexie (`local_assets`/`ativos`) — com o `_syncFailAt`
   * agarrado a elas. O selo contava falhas de ativos que já não existiam no
   * inventário e a fila de fundo voltava a tentar enviá-los a cada ciclo.
   *
   * A remoção é por UNIDADE — a mesma regra que o localforage e o estado já
   * aplicam — e numa só transação: sai a linha inteira e o carimbo sai com ela.
   * Nada mais é tocado; os ativos das outras unidades ficam com o carimbo e a
   * pendência intactos («morre com o registo, nunca antes»).
   *
   * Devolve quantas linhas saíram (a maior das duas contagens, a mesma regra de
   * `getAssetCount`).
   */
  public async deleteLocalAssetsByUnits(units: string[]): Promise<number> {
    const alvos = new Set(
      units.map(u => String(u ?? '').trim().toUpperCase()).filter(Boolean)
    );
    if (alvos.size === 0) return 0;
    const pertence = (rec: unknown): boolean => {
      const registo = rec as Record<string, unknown>;
      const unidade = String(registo.filial ?? registo._unitid ?? '').trim().toUpperCase();
      return alvos.has(unidade);
    };

    let removidos = 0;
    await db.transaction('rw', [db.ativos, db.local_assets], async () => {
      for (const tabela of [db.ativos, db.local_assets]) {
        const chaves = await tabela.filter(pertence).primaryKeys();
        if (chaves.length === 0) continue;
        await tabela.bulkDelete(chaves);
        removidos = Math.max(removidos, chaves.length);
      }
    });
    if (removidos > 0) {
      logger.info(`>>> [SqliteService] Limpeza local: ${removidos} ativo(s) removido(s) dos espelhos (unidades: ${[...alvos].join(', ')}).`);
    }
    return removidos;
  }

  /**
   * EXCLUSÃO DEFINITIVA — o registo local sai com a linha da nuvem.
   *
   * O `delete` da Nuvem apagava a linha remota e o ecrã tirava o ativo da lista,
   * mas as cópias Dexie (`local_assets`/`ativos`) ficavam no disco. Ao reiniciar,
   * o ativo voltava — e ainda com `_is_synced = 0`, a pedir subida outra vez.
   *
   * A remoção é por `primarykey` (índice) e pelo contrato, na mesma transação, e
   * a pendência da `sync_outbox` sai com ela: nada fica a subir um ativo que já
   * não existe. Devolve o número de registos removidos das tabelas de ativos.
   */
  public async deleteLocalAssetByPrimaryKey(
    primarykey: string,
    tenantid?: string | null
  ): Promise<number> {
    const chave = String(primarykey ?? '').trim();
    if (!chave) return 0;
    const contrato = String(tenantid ?? '').trim().toUpperCase();
    const doContrato = (rec: unknown): boolean => {
      if (!contrato) return true;
      const registo = rec as Record<string, unknown>;
      return String(registo.tenantid ?? '').trim().toUpperCase() === contrato;
    };

    let removidos = 0;
    await db.transaction('rw', [db.ativos, db.local_assets, db.sync_outbox], async () => {
      for (const tabela of [db.ativos, db.local_assets]) {
        const chaves = await tabela.where('primarykey').equals(chave).filter(doContrato).primaryKeys();
        if (chaves.length === 0) continue;
        await tabela.bulkDelete(chaves);
        removidos = Math.max(removidos, chaves.length);
      }

      const pendentes = await db.sync_outbox.where('primarykey').equals(chave).toArray();
      const alvos = pendentes.filter(doContrato).map(entrada => entrada.key);
      if (alvos.length > 0) await db.sync_outbox.where('key').anyOf(alvos).delete();
    });

    if (removidos > 0) {
      logger.info(`>>> [SqliteService] Exclusão definitiva: ${removidos} registo(s) local(is) removido(s) (${chave}).`);
    }
    return removidos;
  }

  public async forcePurgeAndConnect(): Promise<void> {
    logger.info(">>> [SqliteService SRE] Iniciando expurgo imperativo do banco local...");
    this.isImportingBatch = true;
    try {
      await db.ativos.clear();
      await db.local_assets.clear();
      await db.audit_logs.clear();
      await db.campaigns.clear();
      await db.SYSTEM_CONTEXT.clear();
      await db.unit_configs.clear();
      logger.info(">>> [SqliteService SRE] Tabelas físicas limpas e compactadas.");
    } catch (err) {
      logger.error(">>> [SqliteService SRE] Falha crítica no forcePurgeAndConnect:", err);
      throw err;
    } finally {
      this.isImportingBatch = false;
    }
  }

  public async bulkInsertAssets(assets: Record<string, unknown>[]): Promise<void> {
    await this.bulkInsertAssetsOfflineFirst(assets);
  }

  /**
   * GRAVA SÓ AS LINHAS QUE CARREGAM DECISÃO LOCAL — num lote só
   * ============================================================================
   * O pull grava a base da nuvem em lotes (`bulkInsertAssetsOfflineFirst`) e
   * depois remonta o estado em memória para pôr a decisão DESTE aparelho por
   * cima (GPS mais recente, conferência/pendência, edição não enviada). O que
   * volta ao disco é só esse subconjunto: reescrever a base inteira outra vez
   * duplicava 12.636 × 3 escritas por pull para corrigir algumas dezenas de
   * linhas.
   *
   * Usa o MESMO mapeamento do lote (`mapAssetToDexie`) e respeita o
   * `_is_synced` de cada linha (não força o selo do download: as linhas
   * pendentes continuam pendentes). Devolve quantas linhas foram gravadas.
   */
  public async persistAssetsBatch(assets: Record<string, unknown>[]): Promise<number> {
    if (assets.length === 0) return 0;
    const mapped = await this.preservarDadosDaLinhaLocal(
      assets.map(asset => this.mapAssetToDexie(asset, false))
    );
    const safe = await this.filterCrossTenantWrites(mapped);
    await db.transaction('rw', [db.ativos, db.local_assets], async () => {
      await db.ativos.bulkPut(safe);
      await db.local_assets.bulkPut(safe);
    });
    return safe.length;
  }

  /**
   * CHAVES QUE O DISCO AINDA TEM POR ENVIAR (`_is_synced = 0`)
   * ============================================================================
   * O pull tem de decidir a pendência pelo disco, não pelo estado em memória:
   * o envio marca `_is_synced = 1` no Dexie antes de o estado acompanhar, e o
   * pull que corresse nesse intervalo regravava a pendência que a nuvem já
   * aceitou (a caixa amarela voltava com os mesmos ativos). Devolve os ids e
   * as `primarykey` da fila — as duas grafias que o estado usa.
   *
   * `null` = a leitura falhou: o chamador mantém o comportamento antigo em vez
   * de tratar tudo como sincronizado e apagar trabalho de campo.
   */
  public async lerChavesPendentes(): Promise<Set<string> | null> {
    try {
      const chaves = new Set<string>();
      await db.local_assets
        .where('_is_synced')
        .equals(0)
        .each(linha => {
          const registo = linha as unknown as Record<string, unknown>;
          if (registo.id !== null && registo.id !== undefined) chaves.add(String(registo.id));
          if (registo.primarykey) chaves.add(String(registo.primarykey));
        });
      return chaves;
    } catch (e) {
      logger.warn('>>> [sqliteService] Não foi possível ler as chaves pendentes do disco; o pull mantém a pendência do estado em memória:', e);
      return null;
    }
  }

  /**
   * Marca em UMA transação os ativos que a nuvem já aceitou (_is_synced = 1).
   * Sem isto a etiqueta "PENDENTE NUVEM" ficava amber para sempre: o upsert na
   * nuvem acontecia, mas o flag local nunca era atualizado (só o download da base
   * o fazia). Uma transação e três `modify` por índice resolvem N ativos, em vez
   * de N transações abertas pelo cartão.
   */
  public async markAssetsSynced(
    primarykeys: string[],
    extra?: Record<string, unknown>
  ): Promise<void> {
    const keys = Array.from(new Set(primarykeys.map(k => String(k || '').trim()).filter(Boolean)));
    if (keys.length === 0) return;
    /**
     * Enviado e aceite: a pendência E o carimbo de recusa desaparecem juntos —
     * é este o único ponto que apaga o carimbo no sucesso (ver
     * `utils/syncFalha.marcarSincronizadoLocal`). `extra` cobre os campos que o
     * sucesso traz consigo (o `_photoUrl` da fila de fotos).
     */
    const marcar = (rec: unknown): void => {
      const registo = rec as Record<string, unknown>;
      registo._is_synced = 1;
      delete registo._syncFailAt;
      delete registo._syncFailReason;
      if (extra) Object.assign(registo, extra);
    };
    await db.transaction('rw', [db.ativos, db.local_assets], async () => {
      await db.ativos.where('primarykey').anyOf(keys).modify(marcar);
      await db.local_assets.where('primarykey').anyOf(keys).modify(marcar);
    });
  }

  /**
   * EXCLUSÃO QUE VENCEU A SUBIDA — aplica-a ao registo local
   * ============================================================================
   * Quando a guarda de envio encontra a linha já apagada na nuvem, não envia
   * nada. Deixar o registo pendente (`_is_synced = 0`) fazia a fila voltar a
   * tentá-lo — e a gravar a decisão na trilha — a cada ciclo de 60 s, até um
   * pull acontecer. Aplicar aqui a exclusão (`_is_deleted = 1`, já `_is_synced =
   * 1` porque a nuvem é quem manda) fecha o ciclo no instante da descoberta: o
   * registo sai da fila e das listas.
   *
   * O carimbo da recusa morre com ele: não há falha de envio nenhuma, o ativo
   * está apagado na nuvem e assim fica até um restauro explícito.
   */
  public async markAssetsDeleted(primarykeys: string[]): Promise<void> {
    const keys = Array.from(new Set(primarykeys.map(k => String(k || '').trim()).filter(Boolean)));
    if (keys.length === 0) return;
    const marcar = (rec: unknown): void => {
      const registo = rec as Record<string, unknown>;
      registo._is_deleted = 1;
      registo._is_synced = 1;
      delete registo._syncFailAt;
      delete registo._syncFailReason;
    };
    await db.transaction('rw', [db.ativos, db.local_assets], async () => {
      await db.ativos.where('primarykey').anyOf(keys).modify(marcar);
      await db.local_assets.where('primarykey').anyOf(keys).modify(marcar);
    });
  }

  /**
   * CARIMBO DA RECUSA NO PRÓPRIO REGISTO — escrita única dos dois caminhos
   * ============================================================================
   * A recusa da nuvem passou a ficar no ativo (`_syncFailAt`/`_syncFailReason`)
   * para o cartão e o botão global distinguirem «na fila» de «recusado» (ver
   * `utils/syncFalha`). A escrita vive aqui, ao lado de `markAssetsSynced`, para
   * o envio em massa (`syncAssetsToCloud`) e o ciclo de fundo
   * (`processDataSyncQueue`) carimbarem da mesma maneira.
   *
   * `registo` evita a leitura quando o chamador já tem a linha em memória (o
   * ciclo de fundo). A janela de reescrita é decidida em `carimbarFalhaEnvio`.
   * Devolve quantos registos foram carimbados (0 quando todos estão dentro da
   * janela com o mesmo motivo).
   */
  public async markAssetsFailed(
    falhas: Array<{ primarykey: string; motivo: string; registo?: Record<string, unknown> }>
  ): Promise<number> {
    const entradas = falhas
      .map(f => ({
        primarykey: String(f.primarykey || '').trim(),
        motivo: String(f.motivo || ''),
        registo: f.registo
      }))
      .filter(f => f.primarykey);
    if (entradas.length === 0) return 0;

    const semRegisto = Array.from(new Set(entradas.filter(e => !e.registo).map(e => e.primarykey)));
    const lidos = semRegisto.length > 0
      ? await db.local_assets.where('primarykey').anyOf(semRegisto).toArray()
      : [];
    const porChave = new Map<string, Record<string, unknown>>();
    lidos.forEach(r => porChave.set(String(r.primarykey), r as unknown as Record<string, unknown>));

    const carimbos = new Map<string, { _syncFailAt: string; _syncFailReason: string }>();
    for (const entrada of entradas) {
      const carimbo = carimbarFalhaEnvio(entrada.registo ?? porChave.get(entrada.primarykey), entrada.motivo);
      if (carimbo) carimbos.set(entrada.primarykey, carimbo);
    }
    if (carimbos.size === 0) return 0;

    await db.transaction('rw', [db.ativos, db.local_assets], async () => {
      for (const [primarykey, carimbo] of carimbos) {
        for (const tabela of [db.ativos, db.local_assets]) {
          // CORRIDA SUCESSO × FALHA: a tentativa que falhou pode chegar aqui
          // depois de outro caminho (envio em massa, fila, foto, pull) já ter
          // marcado o registo igual à nuvem. Carimbar essa linha deixava-a
          // `_is_synced = 1` com um selo vermelho — e o carimbo antigo voltava
          // a aparecer no toque seguinte. Registo já sincronizado não recebe
          // carimbo: a recusa era de uma cópia que já não é a local.
          await tabela
            .where('primarykey')
            .equals(primarykey)
            .filter(rec => Number((rec as unknown as Record<string, unknown>)._is_synced) !== 1)
            .modify(carimbo);
        }
      }
    });
    return carimbos.size;
  }

  /**
   * Patch pontual de um ativo (ex.: coordenadas GPS que chegaram depois do
   * commit visual) nas duas tabelas espelhadas — uma transação, sem reescrever
   * o registro inteiro da base.
   */
  public async patchAsset(
    tenantid: string,
    primarykey: string,
    changes: Record<string, unknown>
  ): Promise<void> {
    const tenantKey = String(tenantid || '').trim().toUpperCase();
    const key = String(primarykey || '').trim();
    if (!tenantKey || !key) return;
    await db.transaction('rw', [db.ativos, db.local_assets], async () => {
      await db.ativos.update([tenantKey, key], changes);
      await db.local_assets.update([tenantKey, key], changes);
    });
  }

  /**
   * MIGRAÇÃO ÚNICA DAS GRAFIAS DE `_conferido` — idempotente
   * ============================================================================
   * Percorre as duas tabelas espelhadas uma vez por base (marcador em `SYSTEM_CONTEXT`) e
   * deixa a prova de conferência na grafia canônica: `_conferido = 1` + data da
   * leitura quando o registo já tem uma data legível (ver
   * `utils/conferencia.normalizarMarcaConferencia`). Não inventa datas nem
   * desmarca ninguém.
   *
   * Devolve quantos REGISTOS (por `primarykey`, não por linha dos espelhos)
   * foram convertidos e quantas linhas mudaram, para o relatório de arranque.
   * Correr duas vezes dá o mesmo resultado: a segunda passagem encontra o
   * marcador e devolve `jaCorrida: true` com zero conversões.
   */
  public async migrateLegacyConferencia(): Promise<{
    convertidos: number;
    linhas: number;
    jaCorrida: boolean;
  }> {
    try {
      if (await db.SYSTEM_CONTEXT.get(CONFERIDO_MARKER)) {
        return { convertidos: 0, linhas: 0, jaCorrida: true };
      }
    } catch {
      return { convertidos: 0, linhas: 0, jaCorrida: true };
    }

    const convertidos = new Set<string>();
    let linhas = 0;
    await db.transaction('rw', db.local_assets, db.ativos, db.SYSTEM_CONTEXT, async () => {
      const tabelas: Array<'local_assets' | 'ativos'> = ['local_assets', 'ativos'];
      for (const tabela of tabelas) {
        const rows = (await db[tabela].toArray()) as unknown as Array<Record<string, unknown>>;
        for (const row of rows) {
          const { converter, patch } = normalizarMarcaConferencia(row);
          if (!converter) continue;
          const chave: [string, string] = [
            String(row.tenantid ?? ''),
            String(row.primarykey ?? row.id ?? '')
          ];
          await db[tabela].update(chave, patch as Partial<DexieAsset>);
          convertidos.add(String(row.primarykey ?? row.id ?? ''));
          linhas += 1;
        }
      }
      await db.SYSTEM_CONTEXT.put({
        key: CONFERIDO_MARKER,
        value: '1',
        updated_at: new Date().toISOString()
      });
    });

    if (linhas > 0) {
      logger.warn(`[SRE] conferido legado: ${convertidos.size} registo(s) normalizado(s) em ${linhas} linha(s) dos espelhos.`);
    } else {
      logger.info('[SRE] conferido legado: nenhuma grafia antiga a converter.');
    }
    return { convertidos: convertidos.size, linhas, jaCorrida: false };
  }

  public async checkIntegrity(): Promise<boolean> {
    return true;
  }

  public async hardResetDatabase(): Promise<void> {
    await this.forcePurgeAndConnect();
  }

  public async salvarCampanhaAtiva(selectedUnit: string, campaignId: string): Promise<void> {
    await this.setContextValue('selected_unit', selectedUnit);
    await this.setContextValue('active_campaign', campaignId);
  }

  public async forceSync(): Promise<boolean> {
    try {
      await this.flushFieldChanges();
      return true;
    } catch (err) {
      logger.error(">>> [SqliteService] Erro durante o forceSync:", err);
      return false;
    }
  }

  public async getDashboardStats(selectedUnit?: string, currentCampaignId?: string): Promise<{
    totalAtivos: number;
    conferidoAtivos: number;
    baixadosLocalizados: number;
    totalLido: number;
    pendentesAtivos: number;
    avancoPercent: number;
  }> {
    try {
      let assets = await db.ativos.toArray();
      assets = assets.filter(a => a._is_deleted === 0);
      if (selectedUnit) {
        assets = assets.filter(a => String(a.filial).toUpperCase() === String(selectedUnit).toUpperCase());
      }
      if (currentCampaignId) {
        assets = assets.filter(a => String(a.currentCampaignId) === String(currentCampaignId));
      }

      const totalAtivos = assets.length;
      const conferidoAtivos = assets.filter(a => isConferido(a)).length;
      const baixadosLocalizados = assets.filter(a => isConferido(a) && a.status === 'B').length;
      const totalLido = conferidoAtivos;
      const pendentesAtivos = totalAtivos - conferidoAtivos;
      const avancoPercent = totalAtivos > 0 ? Math.round((conferidoAtivos / totalAtivos) * 100) : 0;

      return {
        totalAtivos,
        conferidoAtivos,
        baixadosLocalizados,
        totalLido,
        pendentesAtivos,
        avancoPercent
      };
    } catch (err) {
      logger.error(">>> [sqliteService] Erro calculando getDashboardStats:", err);
      return {
        totalAtivos: 0,
        conferidoAtivos: 0,
        baixadosLocalizados: 0,
        totalLido: 0,
        pendentesAtivos: 0,
        avancoPercent: 0
      };
    }
  }

  public bufferFieldChange(
    asset: Record<string, unknown>,
    field: string,
    oldValue: string | null,
    newValue: string | null,
    userEmail: string
  ): void {
    logger.info(`>>> [sqliteService] bufferFieldChange registrado: Ativo=${asset.id}, Campo=${field}, Novo=${newValue}`);
    this.bufferedFieldChanges.push({
      asset,
      field,
      oldValue,
      newValue,
      userEmail,
      timestamp: Date.now()
    });
    
    if (this.flushTimer) clearTimeout(this.flushTimer);
    if (this.bufferedFieldChanges.length >= 5) {
      this.flushFieldChanges().catch(err => {
        logger.error(">>> [sqliteService] Erro ao disparar flush automático:", err);
      });
      return;
    }

    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      this.flushFieldChanges().catch(err => {
        logger.error(">>> [sqliteService] Erro no auto-flush por tempo:", err);
      });
    }, SqliteService.FLUSH_DELAY_MS);
  }

  public getBufferedChangesCount(): number {
    return this.bufferedFieldChanges.length;
  }

  public async flushFieldChanges(): Promise<void> {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    if (this.bufferedFieldChanges.length === 0) return;
    
    logger.info(`>>> [sqliteService] flushFieldChanges acionado para ${this.bufferedFieldChanges.length} alterações...`);
    const changesToProcess = [...this.bufferedFieldChanges];
    this.bufferedFieldChanges = [];

    for (const change of changesToProcess) {
      const asset = change.asset;
      const primaryKeyVal = String(asset.primarykey || asset.id || '');
      if (primaryKeyVal) {
        const tenantKey = String(asset.tenantid || '').trim().toUpperCase();
        const existing = tenantKey
          ? await db.ativos.get([tenantKey, primaryKeyVal])
          : undefined;
        const updatedItem = {
          ...existing,
          ...asset,
          tenantid: String(asset.tenantid || existing?.tenantid || '').trim().toUpperCase(),
          primarykey: primaryKeyVal,
          id: primaryKeyVal,
          ...marcarAlteracaoLocal()
        } as DexieAsset;

        // O snapshot do campo é anterior ao flush; o GPS (patch directo, logo
        // que o sensor responde) pode ter chegado depois. Escrever o snapshot
        // inteiro apagava a coordenada — o ponto mais recente da linha fica.
        if (existing) {
          Object.assign(updatedItem, reporPontoMaisRecente(existing, asset));
        }

        await db.ativos.put(updatedItem);
        await db.local_assets.put(updatedItem);

        const details = `Alteração do campo ${change.field} de ${change.oldValue || 'NULO'} para ${change.newValue || 'NULO'}`;
        await this.logAuditEvent(
          change.userEmail,
          'FIELD_BUFFERED_UPDATE',
          'ativos',
          primaryKeyVal,
          details,
          JSON.stringify({ field: change.field, oldValue: change.oldValue, newValue: change.newValue })
        );
      }
    }
    logger.info(`>>> [sqliteService] flushFieldChanges concluído com sucesso.`);
  }
}

export const sqliteService = new Proxy({} as SqliteService, {
  get(target, prop, receiver) {
    const inst = SqliteService.getInstance();
    const value = Reflect.get(inst, prop, receiver);
    // Liga os métodos à instância real do singleton. Sem o bind, `this` dentro
    // dos métodos é o proxy, e escritas internas (ex: this.isInitialized = true
    // no init(), this.dbStatus = ...) caem no target vazio do proxy — nunca na
    // instância. Isso mantinha isInitialized sempre false e congelava o
    // Inventory em "RE-INICIALIZANDO SISTEMA GBR" (mesmo padrão do syncService).
    if (typeof value === 'function') {
      return (value as (...args: unknown[]) => unknown).bind(inst);
    }
    return value;
  },
  set(target, prop, value) {
    (SqliteService.getInstance() as unknown as Record<string, unknown>)[prop as string] = value;
    return true;
  }
});
