import localforage from 'localforage';
import { SyncQueueItem } from '../types';
import { isQuotaExceededError, supabase, registerCampaignSyncQueueDelegate, getDatabaseMode, fetchCloudDeletedKeys, fetchCloudConflictRows, chaveDaNuvem, exigirGeracaoBaseCorrente, estadoDaSessaoNuvem, garantirSessaoNuvemParaEnvio, SessaoNuvemAusenteError } from './supabaseService';
import { MENSAGEM_SESSAO_AUSENTE, mensagemDeRecusa42501, type EstadoSessaoNuvem } from '../utils/sessaoNuvem';
import { BaseGenerationBlockedError } from '../utils/baseGeneration';
import { canPushToCloud } from './pushGate';
import { exigirSessaoParaUpload } from './sessionGate';
import { enviarFilaAuditoria } from './auditoriaNuvem';
import { sqliteService, db } from './sqliteService';
import { logger } from '../utils/logger';
import { sanitizeAssetKey } from '../utils/assetKey';
import { resolveTenantId } from '../utils/tenantUtils';
import { matchUnitKeys } from '../utils/schema';
import { UPSERT_TIMEOUT_MS, withUpsertTimeout, isSyncTimeoutError } from './syncQueueGuards';
import { isConferido } from '../utils/conferencia';
import { valorDeAquisicao } from '../utils/valorAquisicao';
import { purgarAuditoriaAntiga } from './auditoriaRetencao';
import { assetGpsColumns } from '../utils/assetGps';
import { assetAreaColumns, assetLocalColumns } from '../utils/assetAddress';
import { avisarColunaEmFalta } from '../utils/avisoAreaNaNuvem';
import { registarRecusaDeEnvio } from '../utils/diarioDeBordo';
import { marcarPendenteLocal } from '../utils/pendencia';
import {
  chaveDaLinha,
  cicloTentouEnviar,
  classificarReenvioLocal,
  deveReenviarLocal,
  listarForaDoReenvio,
  localJaReenviado,
  MARCA_LOCAL_REENVIADO,
  LIMITE_ATIVOS_FORA,
  type AtivoForaDoReenvio,
  type LinhaDeReenvio,
  type ResultadoReenvioLocais,
  type ResumoDoReenvio,
  type SessaoDeReenvio
} from '../utils/reenvioLocais';
import {
  classificarReenvioArea,
  deveReenviarArea,
  type LinhaDeReenvioArea,
  type ResultadoReenvioArea,
  type ResumoDoReenvioArea
} from '../utils/reenvioArea';
import {
  dividirEmLotes,
  type ProgressoDaMarcacao
} from '../utils/marcacaoEmLotes';
import { assinaturaDeFalha, inicioDoDiaDaFalha, syncFailureInfo } from '../utils/syncFalha';
import { normalizeFlag } from '../utils/normalize';
import { resolverConflitoDeSubida } from '../utils/conflitoSubida';
import { isSystemLocked } from '../utils/systemLock';
import {
  semearOutboxDePendentes,
  marcarEnviadosOutbox,
  marcarFalhasOutbox,
  chavesEmRecuo,
  type RegistoParaOutbox
} from './syncOutbox';
import {
  diagnosticarPendentes,
  formatarDiagnosticoFila,
  type DiagnosticoFilaFormatado,
  type EntradaDaOutbox,
  type PendenteDaFila
} from '../utils/filaEnvioDiagnostico';
import {
  locaisDoHistorico,
  planearRecuperacaoDeLocais,
  type LinhaDeAuditoria
} from '../utils/recuperarLocalEncontrado';
import {
  classificarFotos,
  classificarPendentes,
  type LinhaPendenteRelatorio,
  type PendentesClassificados
} from '../utils/pendentesRelatorio';
import { ativoJaNaNuvem } from '../utils/ativoJaNaNuvem';

/**
 * Marca UM registo como sincronizado nos três stores locais, logo depois de o
 * upsert dele ser confirmado pela nuvem.
 *
 * Antes a marcação era um lote único no fim do ciclo: se o ciclo quebrasse a
 * meio (rede, app em segundo plano, pedido pendurado) o que já tinha subido
 * continuava `_is_synced = 0` e a etiqueta PENDENTE NUVEM ficava para sempre.
 * Em 2026-11-12 isso deixou 15 de 45 ativos na nuvem e 45 pendentes no aparelho.
 */
/**
 * Marca um registo como sincronizado — a escrita é a mesma do envio em massa
 * (`sqliteService.markAssetsSynced`), que também apaga o carimbo de recusa.
 */
const markRecordSynced = async (
  primaryKey: string,
  /** Campos que o sucesso traz da nuvem (conferência/ponto mais recentes). */
  extra?: Record<string, unknown>
): Promise<void> => {
  await sqliteService.markAssetsSynced([primaryKey], extra);
  // Fila durável (v9): o envio aceite sai do envelope. Best-effort — a outbox
  // não pode fazer falhar um envio que a nuvem já confirmou.
  try {
    await marcarEnviadosOutbox([primaryKey]);
  } catch (err) {
    logger.warn(`>>> [Outbox] Envio aceite mas entrada não removida (${primaryKey}):`, err);
  }
};

export interface UserSessionData {
  id: string;
  email: string;
  tenantid: string;
  role: string;
}

export interface SyncResult {
  success: boolean;
  processedCount: number;
  failedCount?: number;
  error?: string;
  /** Já havia um ciclo de envio em curso: este pedido não enviou nada. */
  emCurso?: boolean;
}

/** Filtro opcional da fila de dados: sem lista, corre todos os pendentes da sessão. */
export interface OpcoesFilaDeDados {
  /** Só estes registos (chave normalizada). Usado pelo «enviar agora» de um ativo. */
  apenasChaves?: readonly string[];
}

/**
 * Portão do envio para a nuvem.
 *
 * A BASE LOCAL é hermética (decisão F1 do plano): além de ser preciso estar no
 * aparelho, o modo de base tem de ser online. Antes bastava
 * `Capacitor.isNativePlatform()`: o ciclo de fundo (`runSyncLoopCycle`) chamava
 * `processDataSyncQueue`/`photoSyncManager`/`processCampaignSyncQueue` sem
 * consultar o modo e, com sessão e filial activas, ativos conferidos em BASE
 * LOCAL podiam subir para o Supabase.
 *
 * A regra vive em `services/pushGate.ts` para a fila da trilha de auditoria (F2)
 * a reutilizar sem fechar um ciclo de imports (`auditoriaNuvem` ↔ `syncService`).
 * Reexportada daqui para não mudar os consumidores existentes.
 */
export { canPushToCloud };

const SYNC_DISCARD_AUDIT = 'SYNC_PENDING_DISCARDED';
/** Janela em que o mesmo descarte não volta a ser registrado (o ciclo roda a cada 60 s). */
const SYNC_DISCARD_WINDOW_MS = 10 * 60 * 1000;

/**
 * A filial do registo e a da sessão podem estar escritas de formas diferentes:
 * `010101`, `010101 CICOPAL GO`, `010101-CICOPAL-GO`. Comparar as strings cruas
 * descartava pendentes legítimos — o ativo conferido nunca subia.
 */
const filialMatchesSession = (recordFilial: unknown, sessionFilial: string): boolean =>
  matchUnitKeys(String(recordFilial ?? ''), sessionFilial);

/**
 * Registra em `audit_logs` quando o filtro de contrato/filial descarta TODOS os
 * pendentes do aparelho. Sem isto o ciclo devolvia sucesso com 0 registros e o
 * operador via a base pendente sem nenhuma explicação.
 */
const auditDiscardedPending = async (
  userId: string,
  pending: ReadonlyArray<Record<string, unknown>>,
  target: { tenantid: string; filial: string },
): Promise<void> => {
  try {
    const tenants = Array.from(new Set(pending.map((record) => readLegacyRecordTenant(record).trim().toUpperCase() || '(vazio)'))).sort();
    const filiais = Array.from(new Set(pending.map((record) => String(record.filial ?? record._unitid ?? '').trim().toUpperCase() || '(vazio)'))).sort();
    const registroId = `${target.tenantid}|${target.filial}`;
    const signature = `${pending.length}|${tenants.join(',')}|${filiais.join(',')}`;

    // JANELA DO ÍNDICE `updated_at`: o descarte só conta se a linha for dos
    // últimos `SYNC_DISCARD_WINDOW_MS`, por isso a leitura desce só por essa
    // janela. O `filter` anterior abria a `audit_logs` inteira — a tabela que
    // cresce com cada ação de campo — a cada ciclo de 60 s em que nada casa.
    //
    // SEM PERDER LINHAS ANTIGAS: uma linha fora da janela era descartada logo
    // pelo teste de 10 min (o `return false` abaixo), por isso não bloqueia nem
    // antes nem agora. Uma linha gravada SEM `updated_at` não entra no índice,
    // mas o teste lia `new Date('0')` (ano 2000) e também a descartava. Só as
    // linhas que já contavam como recentes continuam a ser lidas.
    const janelaIso = new Date(Date.now() - SYNC_DISCARD_WINDOW_MS).toISOString();
    const recentes = await db.audit_logs
      .where('updated_at')
      .aboveOrEqual(janelaIso)
      .and((log) => log.acao === SYNC_DISCARD_AUDIT && log.registro_id === registroId)
      .toArray();
    const jaRegistado = recentes.some((log) => {
      if (Date.now() - new Date(String(log.updated_at || 0)).getTime() > SYNC_DISCARD_WINDOW_MS) return false;
      try {
        return JSON.parse(String(log.delta || '{}')).signature === signature;
      } catch {
        return false;
      }
    });
    if (jaRegistado) return;

    const details = `Todos os ${pending.length} ativo(s) pendente(s) foram descartados pelo filtro de contrato/filial. `
      + `Sessão: contrato ${target.tenantid} · filial ${target.filial}. `
      + `Pendentes: contrato(s) ${tenants.join(', ')} · filial(is) ${filiais.join(', ')}. `
      + `Nada foi apagado: os registos continuam pendentes no aparelho.`;

    await sqliteService.logAuditEvent(
      userId,
      SYNC_DISCARD_AUDIT,
      'local_assets',
      registroId,
      details,
      JSON.stringify({ signature, session: target, pending: { count: pending.length, tenants, filiais } })
    );
    logger.warn(`>>> [Sync Guard] ${details}`);
  } catch (err) {
    logger.warn('>>> [Sync Guard] Falha ao registrar o descarte de pendentes:', err);
  }
};

/**
 * Alvo do upsert da fila: a chave de origem, escopada ao contrato.
 *
 * A fila não envia `id`, e o `upsert` sem `onConflict` usa a chave primária da
 * tabela `(tenantid, id)` — o `INSERT` caía sempre no índice único
 * `(tenantid, primarykey)` e um ativo já existente na nuvem ficava em `23505
 * duplicate key` para sempre (ecrãs ATIVOS/CONFERIDOS de 2026-11-19). Com o
 * alvo certo o Postgres actualiza a linha existente, sem tocar no `id`.
 * Fonte única: o teste da fila compara com esta constante.
 */
export const ASSETS_CONFLICT_TARGET = 'tenantid, primarykey';

const SYNC_RECORD_FAIL_AUDIT = 'SYNC_RECORD_FAIL';
const SYNC_RECORD_EXCEPTION_AUDIT = 'SYNC_RECORD_EXCEPTION';
/**
 * Conflito por campo resolvido na subida. É a mesma acção que a descida já
 * regista (`SYNC_CONFLICT`, no merge do pull), para o painel e a trilha lerem
 * uma só ideia: «dois auditores no mesmo ativo, decidido por tempo».
 */
const SYNC_CONFLICT_AUDIT = 'SYNC_CONFLICT';
/** Janela em que a mesma falha (primarykey + erro) não volta a ser registada. */
const SYNC_FAILURE_AUDIT_WINDOW_MS = 10 * 60 * 1000;
/**
 * As recusas de envio são PRESERVADAS pelo expurgo, por isso a janela delas é o
 * dia e não os 10 min das outras ações: a mesma assinatura escreve no máximo uma
 * linha por dia (`inicioDoDiaDaFalha`), em vez de 144 num ativo preso.
 */

/**
 * Uma linha de auditoria por registo falhado, por janela — e não a cada ciclo.
 *
 * O ciclo de sincronização corre a cada 60 s (`App.tsx`). Sem janela, um ativo
 * recusado por RLS escrevia `SYNC_RECORD_FAIL` ~1.440 vezes por dia, e um lote
 * de 200 escrevia muito mais. A mesma janela cobre os dois desfechos do
 * upsert: a recusa devolvida pela nuvem (`SYNC_RECORD_FAIL`) e a excepção
 * lançada no envio (`SYNC_RECORD_EXCEPTION`), que também escrevia uma linha por
 * registo em cada ciclo. `audit_logs` é a ferramenta com que se diagnosticou o
 * «PENDENTE NUVEM» do #95: inundada, o diagnóstico seguinte fica mais lento
 * exactamente quando é preciso. A assinatura `primarykey|erro` fica no `delta`
 * e é comparada com o que já foi registado na janela.
 *
 * O erro é normalizado antes de assinar (`assinaturaDeFalha`): a mensagem crua
 * pode trazer id de pedido, UUID, data/hora ou ficheiro:linha da pilha, e cada
 * variante reabria a janela — a mesma recusa voltava a ser registada.
 */
const loadRecentSyncAuditSignatures = async (
  acao: string,
  agora: number = Date.now()
): Promise<Set<string>> => {
  // Dia (UTC) corrente: a linha de hoje é a que impede a repetição de hoje.
  const cutoffIso = inicioDoDiaDaFalha(agora);
  const recentes = await db.audit_logs.where('updated_at').above(cutoffIso).toArray();
  const signatures = new Set<string>();
  for (const log of recentes) {
    if (log.acao !== acao) continue;
    try {
      const signature = JSON.parse(String(log.delta || '{}')).signature;
      if (typeof signature !== 'string' || !signature) continue;
      // Linhas gravadas antes da normalização tinham o detalhe cru: normaliza
      // também do lado da leitura, senão a mesma falha contava como nova.
      const corte = signature.indexOf('|');
      signatures.add(
        corte === -1
          ? signature
          : assinaturaDeFalha(signature.slice(0, corte), signature.slice(corte + 1))
      );
    } catch {
      // Linha antiga sem delta legível não conta como falha já registada.
    }
  }
  return signatures;
};

/**
 * A exclusão que venceu a subida — uma linha de trilha por registo e por janela.
 *
 * Mesmo com o registo já aplicado (`markAssetsDeleted`), uma gravação de estado
 * atrasada pode voltar a pô-lo pendente. A janela de 10 min garante que, nesse
 * caso, a trilha não ganha uma linha `SYNC_DELETE_WINS` a cada ciclo de 60 s.
 */
const auditDeleteWins = async (
  userId: string,
  primaryKey: string,
  details: string
): Promise<void> => {
  try {
    const cutoffIso = new Date(Date.now() - SYNC_FAILURE_AUDIT_WINDOW_MS).toISOString();
    const recentes = await db.audit_logs
      .where('updated_at')
      .above(cutoffIso)
      .filter((log) => log.acao === 'SYNC_DELETE_WINS' && String(log.registro_id || '') === primaryKey)
      .toArray();
    if (recentes.length > 0) return;
    await sqliteService.logAuditEvent(userId, 'SYNC_DELETE_WINS', 'local_assets', primaryKey, details);
  } catch (err) {
    logger.warn('>>> [Sync] Falha ao registar a exclusão que prevaleceu na trilha:', err);
  }
};

const auditSyncRecordFailure = async (
  userId: string,
  acao: string,
  primaryKey: string,
  details: string,
  jaAuditadas: Set<string>,
  agora: number = Date.now(),
): Promise<void> => {
  const signature = assinaturaDeFalha(primaryKey, details);
  if (jaAuditadas.has(signature)) return;
  await sqliteService.logAuditEvent(
    userId,
    acao,
    'local_assets',
    primaryKey,
    details,
    JSON.stringify({ signature }),
    new Date(agora).toISOString()
  );
  jaAuditadas.add(signature);
};

/**
 * A TRILHA DE RECUSAS, PARA O CICLO E PARA OS TESTES
 * ============================================================================
 * As assinaturas já registadas HOJE (a janela é o dia — ver `inicioDoDiaDaFalha`)
 * e o registo de uma recusa passam a ter nome próprio e exportado: é o mesmo
 * caminho que o ciclo usa, sem duplicar a regra no teste.
 */
export const assinaturasDeFalhaDeHoje = (
  acao: string,
  agora: number = Date.now()
): Promise<Set<string>> => loadRecentSyncAuditSignatures(acao, agora);

export const registarRecusaNaTrilha = (
  userId: string,
  acao: string,
  primaryKey: string,
  details: string,
  jaAuditadas: Set<string>,
  agora: number = Date.now()
): Promise<void> => auditSyncRecordFailure(userId, acao, primaryKey, details, jaAuditadas, agora);

/**
 * CARIMBO DA RECUSA NO PRÓPRIO REGISTO
 * ============================================================================
 * A recusa já ia para `audit_logs`, mas o cartão só lia `_is_synced`: «na fila»
 * e «recusado pela nuvem» ficavam iguais para o operador. Aqui a mesma recusa
 * fica no registo local (`_syncFailAt`/`_syncFailReason`), que é o que o selo
 * vermelho do cartão e o contador do botão global lêem.
 *
 * O carimbo é reescrito no máximo uma vez por `SYNC_FAILURE_STAMP_WINDOW_MS`
 * com o mesmo motivo (o ciclo de fundo roda a cada 60 s) e apagado no sucesso.
 * Usa o registo que já está em memória no laço — não faz uma leitura extra.
 */
const marcarFalhaNoRegisto = async (
  primaryKey: string,
  motivo: string,
  emMemoria?: Record<string, unknown>,
): Promise<void> => {
  try {
    const carimbados = await sqliteService.markAssetsFailed([{ primarykey: primaryKey, motivo, registo: emMemoria }]);
    // Diário de Bordo: só a recusa com carimbo novo entra. A mesma recusa volta
    // a cada ciclo e não pode encher o diário com cópias.
    if (carimbados > 0) {
      registarRecusaDeEnvio(motivo, primaryKey, {
        tenantid: emMemoria?.tenantid as string | undefined,
        filial: emMemoria?.filial as string | undefined
      });
    }
  } catch (err) {
    logger.warn('>>> [Sync Alert] Falha ao carimbar a recusa no registo local:', err);
  }
};

const PHOTO_QUEUE_STORE = 'gbr_photo_sync_queue';
const CAMPAIGN_QUEUE_STORE = 'gbr_campaign_sync_queue';

// Fronteira de leitura legada: registros persistidos por versões antigas podem
// conter as chaves tenantId/_tenantid. Todo ponto de ESCRITA usa `tenantid`.
const readLegacyRecordTenant = (r: unknown): string => {
  const rec = r as Record<string, unknown>;
  return String(rec.tenantId ?? rec._tenantid ?? rec.tenantid ?? '');
};

// Configura o store local
const queueStore = localforage.createInstance({
  name: 'GBR_Audit_v24',
  storeName: PHOTO_QUEUE_STORE
});

const campaignQueueStore = localforage.createInstance({
  name: 'GBR_Audit_v24',
  storeName: CAMPAIGN_QUEUE_STORE
});

const photoQueueStore = queueStore;

const generateUUID = (): string => {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
};

// PREVENÇÃO ABSOLUTA DE TDZ (HOISTING ESTRITO) - Variáveis de Controle no Topo
let isSyncingLoopActive = false;
/**
 * GUARDA ÚNICA DA FILA DE DADOS (um ciclo de cada vez)
 * ============================================================================
 * O loop interno (30 s) e o ciclo de fundo (60 s, o evento «online» e o
 * regresso ao primeiro plano) chamam `processDataSyncQueue` em separado. Sem
 * uma trava comum, os dois liam os mesmos pendentes ao mesmo tempo e enviavam
 * as mesmas linhas duas vezes (medição: 5 envios para 3 ativos).
 *
 * `cicloDeEnvioEmCurso` é a promessa que o ciclo em curso resolve no fim. Um
 * ciclo completo novo sai sem enviar (o que está em curso já leva os mesmos
 * pendentes). Um pedido dirigido a um ativo espera que o ciclo em curso acabe
 * e só depois corre.
 */
let cicloDeEnvioEmCurso: Promise<void> | null = null;
let consecutiveFailures = 0;
const MAX_CONSECUTIVE_FAILURES = 5;

const isStringInvalid = (val: unknown): boolean => {
  if (val === null || val === undefined) return true;
  const s = String(val).trim().toUpperCase();
  return s === '' || s === 'UNDEFINED' || s === 'NULL' || s === 'NULO';
};

/**
 * Filial de trabalho activa, com a mesma cascata que a UI usa (App.tsx).
 *
 * O Android esvazia o `sessionStorage` quando mata a WebView em segundo plano,
 * e todas as guardas de envio liam a filial SÓ dali. Depois de um reinício do
 * processo o ciclo de sincronização voltava em silêncio sem enviar nada: os
 * ativos conferidos continuavam `_is_synced = 0` e a etiqueta «PENDENTE NUVEM»
 * ficava para sempre, mesmo com a unidade visível no ecrã (a UI já caía para o
 * `localStorage`/sessão). Por isso aqui a leitura segue a mesma ordem.
 */
const readActiveFilial = (): string | null => {
  const candidates = [
    sessionStorage.getItem('filial'),
    sessionStorage.getItem('selectedUnit'),
    localStorage.getItem('filial'),
    localStorage.getItem('app_selected_unit'),
  ];
  for (const candidate of candidates) {
    if (!isStringInvalid(candidate)) return candidate;
  }
  return null;
};

/**
 * Verifica condições de segurança física de hardware (trava preventiva de bateria baixa < 5%)
 */
export const checkHardwareSafety = async (): Promise<boolean> => {
  try {
    if (typeof navigator !== 'undefined' && 'getBattery' in navigator) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const battery: any = await (navigator as any).getBattery();
      if (battery && battery.level <= 0.05 && !battery.charging) {
        logger.warn(`>>> [Hardware Safety Check] BLOQUEIO DE BATERIA ATIVO: Carga atual de ${Math.round(battery.level * 100)}% sem fonte externa conectada. Sincronização e gravações físicas suspensas.`);
        return false;
      }
    }
  } catch (err) {
    logger.error(">>> [Hardware Safety Check] Erro de verificação do subsistema de energia:", err);
  }
  return true;
};

const getUserFromLocalStorage = (): UserSessionData | null => {
  try {
    const data = localStorage.getItem('gbr_user_session') || sessionStorage.getItem('app_current_user');
    if (!data) {
      return null;
    }
    const parsed = JSON.parse(data);
    
    if (!parsed || typeof parsed !== 'object' || !parsed.id) {
      return null;
    }

    const tId = parsed.tenantId || 
                parsed._tenantid || 
                parsed.tenantid || 
                parsed.tenant_id || 
                localStorage.getItem('tenantId') || 
                sessionStorage.getItem('tenantId') || 
                localStorage.getItem('_tenantid') || 
                sessionStorage.getItem('_tenantid') ||
                '';

    if (isStringInvalid(tId)) {
      logger.error(">>> [Sync Guard] Vazamento multidomínio detectado! tenantid é inválido ou ausente.");
      return null;
    }
    
    logger.info(">>> [Sync Guard] Identificador de contrato (tenantid) resolvido com sucesso:", tId);
    
    return {
      id: String(parsed.id),
      email: String(parsed.email || ''),
      tenantid: String(tId),
      role: String(parsed.role || 'AUDITOR')
    };
  } catch (e: unknown) {
    const errorMsg = e instanceof Error ? e.message : String(e);
    logger.error(">>> [Sync Guard] Falha catastrófica ao decodificar sessão do operador no LocalStorage:", errorMsg);
    
    sqliteService.logAuditEvent(
      'SYSTEM',
      'LOCAL_STORAGE_DECODE_FAIL',
      'localStorage',
      'gbr_user_session',
      `Erro de decode de sessao: ${errorMsg}`
    ).catch(err => {
      logger.error(">>> [Sync Telemetry] Erro ao gravar log de falha de decodificação no SQLite:", err);
    });
    
    return null;
  }
};

// REQUISITO 1: 'query(sql, params)' já retorna Record<string, unknown>[] bruto.
const fallbackStore = localforage.createInstance({
  name: 'gbr_sqlite_fallback',
  storeName: 'assets_fallback'
});



export interface CampaignSyncItem {
  id: string;
  campaignId: string;
  action: 'DELETE' | 'UPDATE_STATUS';
  status?: unknown;
  closedBy?: string;
  timestamp: number;
}

export const addCampaignToSyncQueue = async (
  campaignId: string, 
  action: 'DELETE' | 'UPDATE_STATUS', 
  status?: unknown, 
  closedBy?: string
): Promise<string> => {
  const id = generateUUID();
  const item: CampaignSyncItem = {
    id,
    campaignId,
    action,
    status,
    closedBy,
    timestamp: Date.now()
  };
  await campaignQueueStore.setItem(id, item);
  logger.info(`>>> [Sync Campaign] Campanha ${campaignId} empilhada na fila delta (${action}).`);
  
  if (navigator.onLine) {
    processCampaignSyncQueue().catch(console.error);
  }
  return id;
};

registerCampaignSyncQueueDelegate(addCampaignToSyncQueue);

export const getPendingCampaignSyncItems = async (): Promise<CampaignSyncItem[]> => {
  const items: CampaignSyncItem[] = [];
  await campaignQueueStore.iterate((value: CampaignSyncItem) => {
    items.push(value);
  });
  return items.sort((a, b) => a.timestamp - b.timestamp);
};

export const processCampaignSyncQueue = async (): Promise<{ success: boolean; processedCount: number }> => {
  if (!canPushToCloud()) {
    return { success: true, processedCount: 0 };
  }
  // SESSÃO DA NUVEM: sem token o DELETE/UPDATE ia como `anon`, era recusado e
  // ficava só no log. A fila para aqui, antes de tocar na nuvem, e o aviso
  // «sem sessão · entrar» sobe pelo portão.
  try {
    await exigirSessaoParaUpload();
  } catch (err) {
    if (err instanceof SessaoNuvemAusenteError) {
      return { success: false, processedCount: 0 };
    }
    throw err;
  }
  const user = getUserFromLocalStorage();
  const rawTenant = user ? resolveTenantId(user) : null;
  const rawFilial = readActiveFilial();

  if (!user || isStringInvalid(rawTenant) || isStringInvalid(rawFilial)) {
    if (user && (isStringInvalid(rawTenant) || isStringInvalid(rawFilial))) {
      logger.warn(">>> [Sync Fail-Safe] Identificador de Contrato ou Filial inválido ou ausente na fila de campanhas. Suspendendo processamento.");
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('gbr_sync_warning', {
          detail: { message: "Parâmetros voláteis de rede (Tenant ou Filial) ausentes. Sincronização de campanhas postergada." }
        }));
      }
    }
    return { success: false, processedCount: 0 };
  }
  // `getDatabaseMode()` devolve INTERNAL apenas quando não há credenciais: um
  // INTERNAL herdado no localStorage não pode congelar o DELETE/UPDATE remoto.
  if (getDatabaseMode() === 'INTERNAL') {
    return { success: false, processedCount: 0 };
  }
  if (!navigator.onLine) return { success: false, processedCount: 0 };

  try {
    const items = await getPendingCampaignSyncItems();
    if (items.length === 0) return { success: true, processedCount: 0 };

    // SESSÃO DA NUVEM — antes do primeiro pedido. Sem token o DELETE/UPDATE
    // chega ao PostgREST como `anon` e é recusado (42501); o item ficava na
    // fila a repetir o erro a cada ciclo. O item NÃO sai da fila: fica à
    // espera da entrada com e-mail e senha.
    try {
      await garantirSessaoNuvemParaEnvio();
    } catch (err) {
      if (err instanceof SessaoNuvemAusenteError) {
        logger.warn(`>>> [Sync Campaign] Envio suspenso: ${err.message}`);
        return { success: false, processedCount: 0 };
      }
      throw err;
    }

    logger.info(`>>> [Sync Campaign] Processando ${items.length} campanhas pendentes...`);
    let processedCount = 0;

    for (const item of items) {
      try {
        if (!supabase) continue;
        
        if (item.action === 'DELETE') {
          const { error } = await supabase.from('campaigns').delete().eq('id', item.campaignId);
          if (error) throw error;
        } else if (item.action === 'UPDATE_STATUS') {
          const updateData: Record<string, unknown> = { 
            status: item.status, 
            end_date: item.status === 'CLOSED' ? new Date().toISOString() : undefined 
          };
          if (item.status === 'CLOSED' && item.closedBy) {
            updateData.closure_details = {
              closed_by: item.closedBy,
              closed_at: new Date().toISOString(),
              snapshot_status: 'PENDING'
            };
          }
          const { error } = await supabase
            .from('campaigns')
            .update(updateData)
            .eq('id', item.campaignId);
          if (error) throw error;
        }
        
        await campaignQueueStore.removeItem(item.id);
        processedCount++;
        logger.info(`>>> [Sync Campaign Success] Campanha ${item.campaignId} sincronizada com nuvem.`);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        logger.error(`>>> [Sync Campaign Fail] Erro ao sincronizar campanha ${item.campaignId}:`, err);
        // Diário de Bordo: o erro de sincronização de campanha fica em prova.
        registarRecusaDeEnvio(msg, `campanha ${item.campaignId}`);
        if (!navigator.onLine) break;
      }
    }

    return { success: true, processedCount };
  } catch (err) {
    logger.error(">>> [Sync Campaign Fatal] Falha ao varrer fila de campanhas:", err);
    return { success: false, processedCount: 0 };
  }
};

export const photoSyncManager = {
  processPhotoSyncQueue: async (): Promise<{ success: boolean; uploadCount: number; failedCount: number }> => {
    if (!canPushToCloud()) {
      return { success: true, uploadCount: 0, failedCount: 0 };
    }
    // SESSÃO DA NUVEM: sem token cada upload ia como `anon`, o Storage recusava
    // com 42501, a tentativa contava e à terceira o item era expurgado (foto
    // perdida). A fila para aqui, antes de incrementar tentativas.
    try {
      await exigirSessaoParaUpload();
    } catch (err) {
      if (err instanceof SessaoNuvemAusenteError) {
        return { success: false, uploadCount: 0, failedCount: 0 };
      }
      throw err;
    }
    const user = getUserFromLocalStorage();
    const rawTenant = user ? resolveTenantId(user) : null;
    const rawFilial = readActiveFilial();

    if (!user || isStringInvalid(rawTenant) || isStringInvalid(rawFilial)) {
      if (user && (isStringInvalid(rawTenant) || isStringInvalid(rawFilial))) {
        logger.warn(">>> [Sync Fail-Safe] Identificador de Contrato ou Filial inválido ou ausente na fila de fotos. Suspendendo processamento.");
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('gbr_sync_warning', {
            detail: { message: "Parâmetros voláteis de rede (Tenant ou Filial) ausentes. Sincronização de fotos postergada." }
          }));
        }
      }
      return { success: false, uploadCount: 0, failedCount: 0 };
    }
    if (sqliteService.isImportingBatch) {
      logger.info('[Sync Photo] Sincronização suspensa: Importação em lote ativa.');
      return { success: false, uploadCount: 0, failedCount: 0 };
    }
    if (!navigator.onLine) return { success: false, uploadCount: 0, failedCount: 0 };

    // `getDatabaseMode()` em vez do valor cru do localStorage: sem a chave gravada
    // a fila de fotos ficava parada enquanto o resto do app usava a nuvem.
    if (getDatabaseMode() === 'INTERNAL') {
      logger.info('[Sync Photo] Sincronização suspensa: Modo OFFLINE/INTERNO ativo.');
      return { success: false, uploadCount: 0, failedCount: 0 };
    }

    let uploadCount = 0;
    let failedCount = 0;
    try {
      const keys = await photoQueueStore.keys();
      if (keys.length === 0) return { success: true, uploadCount: 0, failedCount: 0 };

      // SESSÃO DA NUVEM — antes do primeiro upload. Sem token o Storage recusa
      // cada foto, `attempts` subia a cada ciclo e ao chegar a 3 o item era
      // expurgado: a foto perdia-se sem nunca ter sido tentada com sessão.
      // Aqui a fila para intacta (nem tentativas nem expurgação) e pede entrada.
      try {
        await garantirSessaoNuvemParaEnvio();
      } catch (err) {
        if (err instanceof SessaoNuvemAusenteError) {
          logger.warn(`>>> [Sync Photo] Envio suspenso: ${err.message}`);
          return { success: false, uploadCount: 0, failedCount: 0 };
        }
        throw err;
      }

      for (const key of keys) {
        const item = await photoQueueStore.getItem<SyncQueueItem>(key);
        if (!item) continue;

        if (item.attempts >= 3) {
          logger.warn(`>>> [Sync Photo] Item ${item.id} atingiu o limite de tentativas. Expurgação telemetria.`);
          failedCount++;
          
          await sqliteService.logAuditEvent(
            user.id,
            'PHOTO_SYNC_ABORTED_MAX_ATTEMPTS',
            'assets_counting',
            item.assetId,
            `Upload abortado após 3 tentativas. ID: ${item.id}. Último erro: ${item.error || 'Nenhum'}`
          ).catch(console.error);

          await photoQueueStore.removeItem(key);
          continue;
        }

        item.attempts += 1;
        item.lastAttempt = Date.now();

        try {
          const fileExt = 'jpg';
          const tenantidClean = String(rawTenant).trim();
          // A política do bucket privado só aceita `photos/{tenantid}/...`:
          // o caminho antigo (`{tenantid}/...`, sem o prefixo) é recusado.
          const filePath = `photos/${tenantidClean}/${item.assetId}/${item.id}.${fileExt}`;

          const { error: uploadError } = await supabase.storage
            .from('asset-photos')
            .upload(filePath, item.photoBlob, {
              contentType: 'image/jpeg',
              upsert: true
            });

          if (uploadError) throw uploadError;

          // O bucket é privado: guarda-se o CAMINHO. A URL assinada é gerada
          // quando a foto é mostrada (`getSignedPhotoUrl`), não aqui.
          //
          // Atualização nas tabelas oficiais via Dexie (IndexedDB) sem usar SQL puro.
          // Chave composta [tenantid+primarykey] (v6): flags são aplicadas por
          // primarykey via índice (todas as linhas da chave, qualquer contrato).
          // O sucesso passa pelo ponto único (`markAssetsSynced`): além de
          // `_is_synced = 1` e do `_photoUrl`, apaga o carimbo de recusa — um
          // registo igual à nuvem não pode ficar com selo vermelho agarrado.
          const assetKey = String(item.assetId).trim();
          await sqliteService.markAssetsSynced([assetKey], { _photoUrl: filePath });

          await photoQueueStore.removeItem(key);
          uploadCount++;
          
          logger.info(`>>> [Sync Photo Success] Imagem do ativo ${item.assetId} enviada para o Supabase e limpa localmente.`);
        } catch (uploadFail) {
          const uploadFailMsg = uploadFail instanceof Error ? uploadFail.message : String(uploadFail);
          item.error = uploadFailMsg || "Erro desconhecido no Storage";
          await photoQueueStore.setItem(key, item);
          logger.error(`>>> [Sync Photo Fail] Tentativa ${item.attempts} falhou para o item ${item.id}:`, uploadFail);
          failedCount++;
          
          if (isQuotaExceededError(uploadFail)) {
            const errorMsg = 'LIMITE DE ARMAZENAMENTO ATINGIDO (Supabase Quota). Sincronização de fotos suspensa para evitar perda de dados. Contate o administrador.';
            logger.error(`[Sync Photo] ${errorMsg}`);
            window.dispatchEvent(new CustomEvent('gbr_sync_quota_error', { 
              detail: { message: errorMsg } 
            }));
            break;
          }
        }
      }
      
      return { success: failedCount === 0, uploadCount, failedCount };
    } catch (globalError) {
      logger.error(">>> [Sync Photo Fatal] Falha crítica ao processar fila de imagens:", globalError);
      return { success: false, uploadCount, failedCount: failedCount + 1 };
    }
  }
};

const _syncService = {
  isStringInvalid,

  processDataSyncQueue: async (opcoes?: OpcoesFilaDeDados): Promise<SyncResult> => {
    const dirigido = Boolean(opcoes?.apenasChaves && opcoes.apenasChaves.length > 0);
    while (cicloDeEnvioEmCurso) {
      if (!dirigido) {
        logger.info('>>> [Sync] Já existe um ciclo de envio em curso: este pedido sai sem enviar.');
        return { success: true, processedCount: 0, emCurso: true };
      }
      try {
        await cicloDeEnvioEmCurso;
      } catch {
        // O erro pertence ao ciclo anterior; este pedido corre agora.
      }
    }
    let soltar!: () => void;
    const trava = new Promise<void>((resolve) => {
      soltar = resolve;
    });
    cicloDeEnvioEmCurso = trava;
    try {
      return await _syncService.processarFilaDeDados(opcoes);
    } finally {
      cicloDeEnvioEmCurso = null;
      soltar();
    }
  },

  processarFilaDeDados: async (opcoes?: OpcoesFilaDeDados): Promise<SyncResult> => {
    if (!canPushToCloud()) {
      // A blindagem tem ciclo próprio de saída: quando o Administrador liga o
      // «Pronto para Campo» com o app aberto, o portão fecha no ciclo seguinte
      // (antes só fechava num arranque novo, que forçava o modo a INTERNAL).
      // O motivo vai no resultado: sem ele o botão «Sincronizar Agora» dizia
      // «feito» e a fila ficava igual — o operador não tinha como saber porquê.
      if (isSystemLocked()) {
        logger.info('>>> [Sync] Envio suspenso: sistema blindado (Pronto para Campo).');
        return { success: true, processedCount: 0, error: 'Sistema blindado (Pronto para Campo): o envio está suspenso neste aparelho.' };
      }
      return { success: true, processedCount: 0, error: 'Base Local ativa: o envio para a Base Oficial está suspenso até o modo ser trocado.' };
    }
    const user = getUserFromLocalStorage();
    const rawTenant = user ? resolveTenantId(user) : null;
    const rawFilial = readActiveFilial();

    if (!user || isStringInvalid(rawTenant) || isStringInvalid(rawFilial)) {
      return { success: false, processedCount: 0, error: "Sincronização abortada: Usuário ou filial indisponíveis." };
    }

    if (sqliteService.isImportingBatch) {
      logger.warn(">>> [Sync Fail-Safe] Bloqueio imperativo: Operação suspensa por atividade na Carga Expert.");
      return { success: false, processedCount: 0, error: "Sincronização suspensa: Importação em lote activa." };
    }

    if (!navigator.onLine) {
      return { success: false, processedCount: 0, error: "Dispositivo em modo Offline" };
    }

    // SELO DE GERAÇÃO: esta fila é o caminho normal de envio e escreve em
    // `assets` directamente, sem passar por `syncAssetsToCloud`. Sem esta
    // chamada o portão não valia para o fluxo real: um aparelho com a base
    // antiga repovoava a nuvem reiniciada no primeiro ciclo.
    try {
      await exigirGeracaoBaseCorrente();
    } catch (err) {
      if (err instanceof BaseGenerationBlockedError) {
        return { success: false, processedCount: 0, error: err.message };
      }
      throw err;
    }

    // SESSÃO DA NUVEM: a fila só envia com token do Supabase. Sem sessão o
    // pedido chegaria como `anon` e cada ativo do ciclo recebia 42501 — o
    // operador lê «permission denied» e conclui que falta permissão na nuvem.
    // Aqui o ciclo para de uma vez e diz o que fazer (entrar de novo).
    try {
      await garantirSessaoNuvemParaEnvio();
    } catch (err) {
      if (err instanceof SessaoNuvemAusenteError) {
        return { success: false, processedCount: 0, error: err.message };
      }
      throw err;
    }

    const tenantidClean = String(rawTenant).trim();
    const filialClean = String(rawFilial).trim();
    // Pedido dirigido a um ativo: só esse registo é lido, tentado e marcado.
    const alvo = opcoes?.apenasChaves
      ? new Set(opcoes.apenasChaves.map((chave) => sanitizeAssetKey(chave)))
      : null;

    try {
      // FASE 1 — envelope durável: a outbox nasce semeada do que a fila legada
      // já tinha pendente (`_is_synced = 0`). Uma vez por sessão e sem poder
      // bloquear o envio: se a semeadura falhar, a drenagem segue como antes.
      // Num pedido dirigido não corre: semeava envelopes de outros ativos.
      if (!alvo) {
        try {
          await semearOutboxDePendentes();
        } catch (seedErr) {
          logger.warn('>>> [Outbox] Semeadura da fila durável falhou (o envio continua):', seedErr);
        }
      }

      // 1. ANTI-DUPLICATION FILTER: Ler única e exclusivamente a tabela 'local_assets' buscando registros onde '_is_synced = 0' via Dexie API
      const pendingRecords = await db.local_assets.where('_is_synced').equals(0).toArray();

      // Filtro de Multi-Tenancy e Unidade com custo documentado para campos não indexados (apenas filial e _is_synced são indexados no store da v1)
      const records = (pendingRecords || []).filter(record => {
        const isTenantMatch = readLegacyRecordTenant(record).trim().toUpperCase() === tenantidClean.toUpperCase();
        const isFilialMatch = filialMatchesSession(record.filial || record._unitid, filialClean);
        const isAlvoMatch = !alvo || alvo.has(sanitizeAssetKey(String(record.primarykey || record.id || '')));
        return isTenantMatch && isFilialMatch && isAlvoMatch;
      });

      if (records.length === 0) {
        if (alvo) {
          return {
            success: true,
            processedCount: 0,
            failedCount: 0,
            error: 'Nada subiu: o ativo escolhido não está pendente nesta filial.'
          };
        }
        // Nada casou: pode ser só um pendente de outra unidade do mesmo
        // contrato, mas o operador tem de saber que NADA subiu e por quê.
        await auditDiscardedPending(
          user.id,
          pendingRecords as unknown as ReadonlyArray<Record<string, unknown>>,
          { tenantid: tenantidClean, filial: filialClean }
        );
        return {
          success: true,
          processedCount: 0,
          failedCount: 0,
          error: pendingRecords.length > 0
            ? `Nada subiu: os ${pendingRecords.length} pendente(s) do aparelho são de outro contrato ou filial (a sessão está em ${tenantidClean} / ${filialClean}).`
            : 'Nada subiu: não há ativos pendentes nesta filial.'
        };
      }

      // RECUO (v9): a outbox diz quando cada ativo pode voltar a ser tentado.
      // Sem esta leitura o `next_attempt_at` era um campo que ninguém lia e uma
      // recusa era repetida a cada ciclo de 60 s — a rede e a trilha pagavam
      // por isso. Um registo ainda sem envelope é tentado (primeira tentativa,
      // é o certo); se falhar, o caminho de falha cria a entrada e a partir daí
      // o recuo vale para ele também. No pedido dirigido o operador mandou
      // tentar agora: o recuo não trava o ativo escolhido.
      const recuo = await chavesEmRecuo(tenantidClean);
      const tentaveis = alvo || recuo.size === 0
        ? records
        : records.filter((record) => !recuo.has(sanitizeAssetKey(String(record.primarykey || record.id || ''))));
      if (tentaveis.length === 0) {
        logger.info(
          `>>> [Sync] ${records.length} pendente(s) em recuo — nova tentativa quando o prazo passar.`
        );
        return {
          success: true,
          processedCount: 0,
          failedCount: 0,
          error: `${records.length} pendente(s) em recuo: a nuvem recusou o último envio e o ciclo volta a tentar no prazo.`
        };
      }

      // EXCLUSÃO VENCE A SUBIDA: o upsert não lê o estado remoto, por isso um
      // aparelho offline reenviava a cópia ativa de um ativo apagado noutro
      // lado e reactivava-o em todos. A nuvem é consultada UMA vez por ciclo
      // (nunca por registo) e os apagados ficam fora do envio.
      const apagadasNaNuvem = await fetchCloudDeletedKeys(
        [tenantidClean],
        tentaveis.map(record => String(record.primarykey || record.id || ''))
      );

      // CONFLITO POR CAMPO NA SUBIDA (H1 · Fase 2): o upsert sobrescreve as
      // colunas que leva. Sem saber o que a nuvem já tem, um aparelho com a
      // fila parada apagava a conferência (ou o ponto de GPS) que outro
      // auditor gravou depois — a leitura mais antiga ficava na nuvem. A
      // mesma leitura em lote que serve a exclusão serve aqui; falha para o
      // lado seguro (mapa vazio = envio como antes).
      let estadoNaNuvem = new Map<string, Record<string, unknown>>();
      try {
        estadoNaNuvem = await fetchCloudConflictRows(
          [tenantidClean],
          tentaveis.map(record => String(record.primarykey || record.id || ''))
        );
      } catch (conflitoErr) {
        logger.warn('>>> [Sync] Estado remoto do conflito por campo indisponível (o envio segue):', conflitoErr);
      }

      const syncedPrimaryKeys: string[] = [];
      const failedPrimaryKeys: string[] = [];
      // Os registos que falharam, e não só as chaves: a outbox precisa do
      // contrato e da operação para criar o envelope de quem ainda não tinha.
      const failedRecords: RegistoParaOutbox[] = [];
      // Assinaturas das recusas já auditadas na janela. Carregadas no primeiro
      // erro do ciclo (não em todos os ciclos) e actualizadas a cada registo.
      let failureSignatures: Set<string> | null = null;
      let exceptionSignatures: Set<string> | null = null;
      let conflictSignatures: Set<string> | null = null;
      // Uma leitura da sessão por ciclo: todos os registos do ciclo recebem o
      // mesmo 42501, e perguntar ao cliente por cada um não muda a resposta.
      let estadoSessaoCiclo: EstadoSessaoNuvem | null = null;
      // Sessão perdida a meio do ciclo: o que sobrou fica «à espera de sessão».
      let sessaoAusenteNoCiclo = false;

      // ENVIO EM LOTES: cada chamada ao Supabase leva até LOTE_MAX linhas, em
      // vez de uma por ativo (50 ativos = 50 pedidos passavam a 1). A
      // preparação de cada registo (filtros, conflito por campo, payload)
      // continua registo a registo. Se a nuvem recusar o lote, cada registo
      // desse lote é reenviado sozinho: um registo mau não condena os outros e
      // cada um recebe o seu tratamento de erro de sempre.
      const LOTE_MAX = 50;
      type ErroSupabase = { message?: string; status?: string | number; code?: string | number };
      type ItemPreparado = {
        record: (typeof tentaveis)[number];
        pKey: string;
        payload: Record<string, unknown>;
        conflito: ReturnType<typeof resolverConflitoDeSubida>;
      };
      type ResultadoDoEnvio = { item: ItemPreparado; erro?: ErroSupabase | null; excecao?: unknown };
      const preparados: ItemPreparado[] = [];

      for (const record of tentaveis) {
        // GUARDA DE CONECTIVIDADE EM TEMPO REAL: Evita enchentes de erros caso o sinal caia no meio do laço
        if (!navigator.onLine) {
          logger.warn(">>> [Sync Guard] Conectividade perdida no meio do laço de processamento. Abortando ciclo.");
          break;
        }

        // Chave canônica única: o que sobe para a nuvem é o mesmo `primarykey` local.
        const pKey = sanitizeAssetKey(record.primarykey || record.id);
        if (isStringInvalid(pKey)) {
          failedPrimaryKeys.push(String(pKey));
          continue;
        }

        if (apagadasNaNuvem.has(`${tenantidClean.trim().toUpperCase()}|${String(pKey).trim()}`)) {
          // O registo está apagado na nuvem: nada sobe daqui. NÃO se marca como
          // sincronizado — a cópia local ainda está desactualizada e o pull
          // seguinte aplica a exclusão (`mesclarComExclusao`). A trilha diz o
          // que aconteceu, para o «Pendente Nuvem» não ficar sem explicação.
          logger.warn(`>>> [Sync] Ativo ${pKey} apagado na nuvem: a exclusão prevalece e nada foi enviado.`);
          // Aplica já a exclusão ao registo local: sem isto ele continuava
          // pendente e a fila voltava a tentá-lo (e a regravar a decisão) a
          // cada ciclo de 60 s até um pull chegar.
          try {
            await sqliteService.markAssetsDeleted([String(pKey)]);
          } catch (markErr) {
            logger.warn('>>> [Sync] Falha ao aplicar a exclusão da nuvem ao registo local:', markErr);
          }
          await auditDeleteWins(
            user.email || 'system',
            String(pKey),
            'Exclusão na nuvem prevalece sobre a cópia local pendente: nada foi enviado e o registo local fica apagado (restauro explícito para voltar).'
          );
          continue;
        }

        // Decisão por grupo (conferência/GPS) antes de montar o payload: a
        // nuvem só vence com uma leitura mais recente e os campos dela saem do
        // envio, ficando a coluna da nuvem como está.
        const remoto = estadoNaNuvem.size > 0
          ? estadoNaNuvem.get(chaveDaNuvem(tenantidClean, pKey))
          : undefined;
        const conflito = resolverConflitoDeSubida(
          record as unknown as Record<string, unknown>,
          remoto
        );

        // 3. ISOLAMENTO EM CASO DE FALHA DE REDE OU RLS (401/403) COM TRATAMENTO RESILIENTE
          
          // 2. VETO A PAYLOADS POLUÍDOS E TRANCA tenantid: Enviar apenas colunas oficiais exigidas e trancas ocultas (21 índices contábeis)
          const payload: Record<string, unknown> = {
            tenantid: tenantidClean,
            filial: filialClean,
            status: record.status !== undefined && record.status !== null ? String(record.status).trim() : 'ATIVO',
            etiqueta: record.etiqueta !== undefined && record.etiqueta !== null ? String(record.etiqueta).trim() : '',
            qt: record.qt !== undefined && record.qt !== null ? Number(record.qt) : 1,
            descricaodoativo: record.descricaodoativo !== undefined && record.descricaodoativo !== null ? String(record.descricaodoativo).trim() : '',
            serial: record.serial !== undefined && record.serial !== null ? String(record.serial).trim() : null,
            dataaqusic: record.dataaqusic !== undefined && record.dataaqusic !== null ? String(record.dataaqusic).trim() : null,
            cnpj: record.cnpj !== undefined && record.cnpj !== null ? String(record.cnpj).trim() : null,
            nomefornecedor: record.nomefornecedor !== undefined && record.nomefornecedor !== null ? String(record.nomefornecedor).trim() : null,
            notafiscal: record.notafiscal !== undefined && record.notafiscal !== null ? String(record.notafiscal).trim() : null,
            endereco: record.endereco !== undefined && record.endereco !== null ? String(record.endereco).trim() : null,
            registro: record.registro !== undefined && record.registro !== null ? String(record.registro).trim() : null,
            subreg: record.subreg !== undefined && record.subreg !== null ? String(record.subreg).trim() : null,
            databaixa: record.databaixa !== undefined && record.databaixa !== null ? String(record.databaixa).trim() : null,
            contacontabil: record.contacontabil !== undefined && record.contacontabil !== null ? String(record.contacontabil).trim() : null,
            primarykey: pKey,
            centrodecusto: record.centrodecusto !== undefined && record.centrodecusto !== null ? String(record.centrodecusto).trim() : null,
            vlraquisic: valorDeAquisicao(record),
            sn1_recno: record.sn1_recno !== undefined && record.sn1_recno !== null ? Number(record.sn1_recno) : null,
            sn3_recno: record.sn3_recno !== undefined && record.sn3_recno !== null ? Number(record.sn3_recno) : null,
            // REGISTRO ADOTADO: rótulo `rad_NNNNNN` do item criado copiando os
            // dados de outra unidade. O registo novo sobe com `sn1_recno` nulo
            // (não duplica a chave de ninguém) e o vínculo com a origem fica em
            // `rad_recno`. Se a coluna ainda não existir na nuvem, o laço de
            // PGRST204 reenvia sem ela — o ativo não se perde.
            rad_recno: record.rad_recno !== undefined && record.rad_recno !== null ? String(record.rad_recno).trim() : null,
            DE_PARA: record.DE_PARA !== undefined && record.DE_PARA !== null ? String(record.DE_PARA).trim() : null,
            // PONTE GPS: a conferência grava `latitude`/`longitude`; a nuvem só
            // tem `gps_lat`/`gps_lng`. Ler só a coluna legada subia o ativo sem
            // a coordenada que o operador acabou de capturar. Sem leitura local
            // as colunas ficam fora do payload e não apagam a da nuvem.
            ...assetGpsColumns(record),
            // LOCAL ONDE FOI ENCONTRADO: sobe como `local_master` — a coluna
            // ausente do payload não apaga a da nuvem (regra do GPS acima).
            ...assetLocalColumns(record),
            // ÁREA DO INVENTÁRIO: sobe como `area_id` (ponte em
            // `utils/assetAddress`). Sem esta coluna a área ficava só no
            // aparelho e o pull devolvia o ativo sem ela.
            ...assetAreaColumns(record),
            currentCampaignId: record.currentCampaignId !== undefined && record.currentCampaignId !== null ? String(record.currentCampaignId).trim() : null,
            // CONFERÊNCIA (quem e quando): sem estas três colunas o ativo subia,
            // mas a nuvem nunca sabia que ele tinha sido conferido no aparelho.
            // A flag local sobe pela MESMA regra das leituras (`isConferido`),
            // que aceita booleano, 1/0, `'1'`/`'true'` e a coluna da base
            // (`AUDITOR_STATUS_CONFERENCIA = 'SIM'`). Antes só valia
            // `Number(_conferido) === 1`: conferido no aparelho como `true` (ou
            // conferido pela planilha) subia PENDENTE e a nuvem ficava sem a
            // conferência. O `status` textual continua a valer pelo mesmo
            // motivo de sempre: é o marcador legado que a planilha/ERP traz e
            // que a nuvem lê (`status = 'CONFERIDO'`).
            conferido:
              isConferido(record) ||
              String(record.status || '').toUpperCase().includes('CONFERIDO'),
            auditor: record._auditor !== undefined && record._auditor !== null ? String(record._auditor).trim() || null : null,
            data_leitura: record._dataLeitura !== undefined && record._dataLeitura !== null ? String(record._dataLeitura) : null,
            // ORIGEM DO INVENTÁRIO (200 inventário · 400 etiquetar · 600
            // conciliação · 800 impairment): fora do payload quando o registo
            // não a tem, para não apagar a que outro aparelho já subiu. Se a
            // coluna ainda não existir, o laço de PGRST204 reenvia sem ela.
            ...(record._origemConferencia
              ? { origem_conferencia: String(record._origemConferencia).trim() }
              : {}),
            // EXCLUSÃO: o registo apagado neste aparelho sobe com a flag. Sem
            // ela a nuvem mantinha a linha viva e o ativo voltava a aparecer em
            // todos os aparelhos (e neste, ao reiniciar).
            is_deleted: normalizeFlag(record._is_deleted)
          };

          // CONFLITO POR CAMPO: o grupo que a nuvem ganhou sai do payload. O
          // `ON CONFLICT DO UPDATE` só toca nas colunas enviadas, por isso a
          // conferência (ou o ponto) da nuvem fica intacta.
          if (!conflito.conferencia.enviar) {
            // O `status` viaja com a conferência: mandar um «PENDENTE» local
            // ao lado do `conferido = true` da nuvem era a divergência do
            // bloco B.1 do diagnóstico.
            delete payload.conferido;
            delete payload.auditor;
            delete payload.data_leitura;
            delete payload.status;
          }
          if (!conflito.gps.enviar) {
            delete payload.gps_lat;
            delete payload.gps_lng;
            delete payload.gps_accuracy;
            delete payload.gps_source;
            delete payload.gps_at;
          }

        preparados.push({ record, pKey: String(pKey), payload, conflito });
      }

      // SESSÃO/QUEDA DE REDE: o ciclo pode parar a meio dos lotes (timeout,
      // sessão perdida, sem rede). Estes dois sinalizadores valem para todos
      // os lotes seguintes, como valiam para o laço registo a registo.
      let pararCiclo = false;

      // ENVIO DE UM LOTE SEM DESDOBRAR: até LOTE_MAX linhas numa só chamada.
      // Com um só item o corpo é o objecto de sempre (não um array de um). A
      // coluna em falta (PGRST204) sai de TODOS os payloads do lote e o upsert
      // repete. Uma exceção fica presa a cada item do lote (o ciclo decide o
      // que fazer depois). Nunca lança.
      const enviarLoteSemDesdobrar = async (itens: ItemPreparado[]): Promise<ResultadoDoEnvio[]> => {
        if (itens.length === 0) return [];
        const lista = itens;
        let ultimoErro: ErroSupabase | null = null;
        for (let attempt = 0; attempt < 4; attempt += 1) {
          const corpo = lista.length === 1 ? lista[0].payload : lista.map((item) => item.payload);
          try {
            const pedido = supabase.from('assets').upsert(corpo, {
              onConflict: ASSETS_CONFLICT_TARGET
            });
            const { error } = await withUpsertTimeout<Awaited<typeof pedido>>(
              pedido,
              UPSERT_TIMEOUT_MS
            );
            if (!error) {
              return lista.map((item) => ({ item }));
            }
            ultimoErro = error as ErroSupabase;
            const message = String(error.message || '');
            const missingColumn = /'([a-zA-Z0-9_]+)' column/.exec(message)?.[1]
              || /column "([a-zA-Z0-9_]+)"/.exec(message)?.[1];
            if (missingColumn && lista.some((item) => missingColumn in item.payload)) {
              logger.warn(`>>> [Sync] Coluna "${missingColumn}" não existe na nuvem — reenviando sem ela.`);
              avisarColunaEmFalta(missingColumn);
              lista.forEach((item) => { delete item.payload[missingColumn]; });
              continue;
            }
          } catch (excecao) {
            return lista.map((item) => ({ item, excecao }));
          }
          return lista.map((item) => ({ item, erro: ultimoErro }));
        }
        return lista.map((item) => ({ item, erro: ultimoErro ?? { code: 'SYNC_FAIL' } }));
      };

      const registrarSucesso = async (item: ItemPreparado): Promise<void> => {
        const { pKey, conflito } = item;
        syncedPrimaryKeys.push(pKey);
        // Progresso gravado no instante do sucesso: sobrevive a qualquer
        // interrupção dos registos seguintes. O que a nuvem ganhou por
        // tempo vem no mesmo passo (`extra`), para o registo local não
        // ficar a mostrar uma conferência que a nuvem já substituiu.
        const adotar = { ...conflito.conferencia.adotar, ...conflito.gps.adotar };
        await markRecordSynced(
          pKey,
          Object.keys(adotar).length > 0 ? adotar : undefined
        );
        if (conflito.conflitos.length > 0) {
          // Rótulos legíveis: o operador lê a trilha, não o token do tipo.
          const grupos = conflito.conflitos
            .map((grupo) => (grupo === 'conferencia' ? 'conferência' : 'ponto de GPS'))
            .join(' + ');
          const detalhe = conflito.conferencia.enviar && conflito.gps.enviar
            ? `Conflito de sincronização (${grupos}): a leitura deste aparelho é a mais recente e subiu.`
            : `Conflito de sincronização (${grupos}): a leitura da nuvem é a mais recente e ficou; o registo local adotou-a e o resto do ativo subiu deste aparelho.`;
          try {
            conflictSignatures ??= await loadRecentSyncAuditSignatures(SYNC_CONFLICT_AUDIT);
            await auditSyncRecordFailure(
              user.id,
              SYNC_CONFLICT_AUDIT,
              pKey,
              detalhe,
              conflictSignatures
            );
          } catch (auditErr) {
            logger.warn('>>> [Sync Audit] Falha ao registrar o conflito por campo:', auditErr);
          }
        }
      };

      // Devolve false quando o ciclo deve parar (sessão ausente), true se pode seguir.
      const registrarRecusa = async (item: ItemPreparado, supabaseErr: ErroSupabase): Promise<boolean> => {
        const { record, pKey } = item;
        const errObj = supabaseErr as { status?: string | number; code?: string | number; message?: string };
        const statusStr = errObj.status || errObj.code || 'SYNC_FAIL';
        const codigo = String(errObj.code ?? statusStr);
        const baseDetails = `Erro Supabase: [${statusStr}] ${supabaseErr.message || JSON.stringify(supabaseErr)}`;

        // 42501 NÃO significa sempre «falta de GRANT na nuvem»: é o mesmo
        // código para o pedido que chega como `anon` (sem sessão do
        // Supabase neste aparelho) e para a política de RLS a recusar a
        // linha. Sem esta separação, a mensagem do cartão mandava abrir a
        // tabela a `anon` — o que desfaz o endurecimento de RLS.
        if (codigo === '42501') {
          estadoSessaoCiclo ??= await estadoDaSessaoNuvem();
        }

        // SESSÃO AUSENTE ≠ RECUSA DO REGISTO. Um 42501 com o pedido a
        // chegar como `anon` não diz que os dados estão mal: diz que este
        // aparelho ainda não tem sessão. Carimbar `_syncFailAt` pintava o
        // cartão de «Falha de envio»; o registo fica pendente, «à espera de
        // sessão», e o ciclo para (os restantes teriam o mesmo 42501).
        if (codigo === '42501' && estadoSessaoCiclo === 'ausente') {
          logger.warn(
            `>>> [Sync] ${pKey}: 42501 sem sessão da nuvem — fica à espera de sessão, sem carimbo de recusa.`
          );
          sessaoAusenteNoCiclo = true;
          return false;
        }

        failedPrimaryKeys.push(pKey);
        failedRecords.push(record as unknown as RegistoParaOutbox);

        // 42P10: a nuvem não tem índice único em (tenantid, primarykey) e o
        // ON CONFLICT não encontra alvo. Repetir o ciclo não resolve — o
        // operador precisa de criar o índice (docs/supabase_bootstrap.sql).
        // A acção vem primeiro: o motivo do selo é cortado aos 90 caracteres
        // e é essa frase que o operador precisa de ler.
        const detailsStr = codigo === '42501'
          ? mensagemDeRecusa42501(estadoSessaoCiclo ?? 'indeterminado', supabaseErr.message)
          : codigo === '42P10'
            ? `Erro Supabase: [42P10] falta o índice único (tenantid, primarykey) na nuvem — ${supabaseErr.message || 'ON CONFLICT sem alvo'}`
            : baseDetails;

        logger.warn(`>>> [Sync Isolator] Erro Supabase detectado silenciosamente para chave ${pKey}:`, detailsStr);
        await marcarFalhaNoRegisto(String(pKey), detailsStr, record as unknown as Record<string, unknown>);

        try {
          failureSignatures ??= await loadRecentSyncAuditSignatures(SYNC_RECORD_FAIL_AUDIT);
          await auditSyncRecordFailure(user.id, SYNC_RECORD_FAIL_AUDIT, String(pKey), detailsStr, failureSignatures);
        } catch (auditErr) {
          logger.warn('>>> [Sync Audit] Falha ao registrar a recusa do registo:', auditErr);
        }
        return true;
      };

      // Devolve false quando o ciclo deve parar, true se pode seguir.
      const registrarExcecao = async (item: ItemPreparado, err: unknown): Promise<boolean> => {
        const { record, pKey } = item;
        // O portão de sessão lança aqui quando o token desaparece a meio do
        // ciclo (logout noutro separador, refresh recusado). Não é recusa do
        // registo: nada é carimbado e o ciclo espera nova entrada.
        if (err instanceof SessaoNuvemAusenteError) {
          logger.warn(
            `>>> [Sync Isolator] Sessão da nuvem ausente ao enviar ${pKey}: o ciclo espera nova entrada, sem carimbo de recusa.`
          );
          sessaoAusenteNoCiclo = true;
          return false;
        }

        failedPrimaryKeys.push(pKey);
        failedRecords.push(record as unknown as RegistoParaOutbox);
        const errMsg = err instanceof Error ? err.message : String(err);

        // TIMEOUT ≠ RECUSA. O servidor pode só não ter respondido em 15 s
        // (4G a mudar de célula, ecrã bloqueado, lock de linha). Carimbar
        // aqui `_syncFailAt` pintava o cartão de «Falha de envio» e o
        // operador lia «Tempo esgotado» 14 min depois como recusa de dados
        // (ecrãs de 2026-11-19). O registo fica «Pendente Nuvem» — que é o
        // que ele é — e a tentativa fica na trilha, sem selo vermelho.
        if (isSyncTimeoutError(err)) {
          logger.warn(
            `>>> [Sync Isolator] Servidor não respondeu para ${pKey} (${errMsg}) — nova tentativa automática, sem carimbo de recusa.`
          );
          // Sem a mensagem do erro dentro do motivo: ela muda com o limite e
          // o motivo do selo é curto; o que o operador precisa de saber é
          // que houve nova tentativa e que o registo não foi recusado.
          const timeoutDetails = `Servidor não respondeu ao envio em ${Math.round(UPSERT_TIMEOUT_MS / 1000)} s — nova tentativa automática`;
          try {
            exceptionSignatures ??= await loadRecentSyncAuditSignatures(SYNC_RECORD_EXCEPTION_AUDIT);
            await auditSyncRecordFailure(
              user.id,
              SYNC_RECORD_EXCEPTION_AUDIT,
              String(pKey),
              timeoutDetails,
              exceptionSignatures
            );
          } catch (auditErr) {
            logger.warn('>>> [Sync Audit] Falha ao registrar o timeout do registo:', auditErr);
          }
          // Não insiste nos lotes seguintes: 200 ativos × 15 s seriam 50
          // minutos de ciclo preso com o servidor mudo. O ciclo de 60 s
          // volta a tentar e o botão manual continua disponível.
          pararCiclo = true;
          return false;
        }

        logger.warn(`>>> [Sync Isolator] Exceção capturada silenciosamente para chave ${pKey}:`, errMsg);

        const exceptionDetails = `Exceção ao sincronizar registro: ${errMsg}`;
        await marcarFalhaNoRegisto(String(pKey), exceptionDetails, record as unknown as Record<string, unknown>);
        try {
          exceptionSignatures ??= await loadRecentSyncAuditSignatures(SYNC_RECORD_EXCEPTION_AUDIT);
          await auditSyncRecordFailure(
            user.id,
            SYNC_RECORD_EXCEPTION_AUDIT,
            String(pKey),
            exceptionDetails,
            exceptionSignatures
          );
        } catch (auditErr) {
          logger.warn('>>> [Sync Audit] Falha ao registrar a excepção do registo:', auditErr);
        }

        return navigator.onLine; // Queda de rede física: força a saída dos lotes seguintes
      };

      const tratarResultado = async (resultado: ResultadoDoEnvio): Promise<boolean> => {
        if (resultado.excecao !== undefined) {
          return registrarExcecao(resultado.item, resultado.excecao);
        }
        if (resultado.erro) {
          return registrarRecusa(resultado.item, resultado.erro);
        }
        await registrarSucesso(resultado.item);
        return true;
      };

      // CICLO DE ENVIO EM LOTES: cada lote leva até LOTE_MAX registos preparados.
      for (let inicio = 0; inicio < preparados.length && !sessaoAusenteNoCiclo && !pararCiclo; inicio += LOTE_MAX) {
        if (!navigator.onLine) {
          logger.warn(">>> [Sync Guard] Conectividade perdida no meio do laço de processamento. Abortando ciclo.");
          break;
        }
        const lote = preparados.slice(inicio, inicio + LOTE_MAX);
        const emLote = await enviarLoteSemDesdobrar(lote);
        const recusadoEmConjunto = lote.length > 1
          && emLote.every((resultado) =>
            Boolean(resultado.erro) && resultado.excecao === undefined
            && String(resultado.erro?.code ?? resultado.erro?.status ?? '') !== '42501'
          );
        if (!recusadoEmConjunto) {
          for (const resultado of emLote) {
            const seguir = await tratarResultado(resultado);
            if (!seguir) break;
          }
        } else {
          // Lote recusado por um erro que não é de sessão (42501): reenviar
          // cada registo sozinho. Um registo mau não condena os outros, e cada
          // sucesso fica marcado antes de o próximo ser tentado.
          for (const item of lote) {
            if (!navigator.onLine) break;
            const sozinho = await enviarLoteSemDesdobrar([item]);
            for (const resultado of sozinho) {
              const seguir = await tratarResultado(resultado);
              if (!seguir) break;
            }
            if (sessaoAusenteNoCiclo || pararCiclo || !navigator.onLine) break;
          }
        }
        if (!navigator.onLine || sessaoAusenteNoCiclo || pararCiclo) break;
      }

      // Sem sessão o ciclo termina aqui: os registos continuam pendentes (nada
      // foi carimbado como recusa) e a barra pede a reentrada.
      if (sessaoAusenteNoCiclo) {
        logger.warn(
          '>>> [Sync] Ciclo interrompido sem sessão da nuvem — os pendentes ficam à espera de sessão.'
        );
        return {
          success: false,
          processedCount: syncedPrimaryKeys.length,
          error: MENSAGEM_SESSAO_AUSENTE
        };
      }

      if (failedRecords.length > 0) {
        // Recuo na outbox: a próxima tentativa deste registo não tem de esperar
        // o ciclo de 60 s — e quem ainda não tinha envelope ganha-o aqui, senão
        // continuaria a ser tentado a cada ciclo. Best-effort: nunca altera o
        // resultado do ciclo.
        try {
          await marcarFalhasOutbox(failedRecords, 'envio recusado ou interrompido no ciclo');
        } catch (outboxErr) {
          logger.warn('>>> [Outbox] Falha ao registar o recuo dos envios falhados:', outboxErr);
        }
      }

      // A marcação `_is_synced = 1` já aconteceu registro a registro, no ponto
      // em que cada upsert foi confirmado (ver `markRecordSynced`). Antes o
      // lote era aplicado só aqui, no fim: uma quebra a meio perdia o progresso.
      if (syncedPrimaryKeys.length > 0) {
        logger.info(`>>> [Sync ACID Engine] ${syncedPrimaryKeys.length} registro(s) marcados como sincronizados no aparelho.`);
      }

      // 4. EXPURGAMENTO DE LOGS (DISK SATURATION GUARD): Limpar histórico antigo via Dexie API para evitar entupimento de disco.
      //    As recusas de envio ficam: são a prova de por que o ativo não subiu
      //    (`services/auditoriaRetencao.ts`).
      if (!alvo) {
        try {
          logger.info(">>> [Disk Saturation Guard] Executando expurgo de logs antigos via Dexie...");
          const expurgo = await purgarAuditoriaAntiga();
          logger.info(
            `>>> [Disk Saturation Guard] Expurgo concluído: ${expurgo.apagadas} linha(s) anteriores a ${expurgo.limite}; ` +
            `${expurgo.preservadas} sem confirmação da nuvem preservadas até ${expurgo.limiteSeguranca}; falhas de envio preservadas.`
          );
        } catch (logErr) {
          logger.warn(">>> [Disk Saturation Guard] Erro silencioso ao expurgar logs:", logErr);
        }
      }

      return {
        success: failedPrimaryKeys.length === 0,
        processedCount: syncedPrimaryKeys.length,
        failedCount: failedPrimaryKeys.length
      };

    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      logger.error(">>> [Sync Service Engine] Falha catastrófica na fila de dados:", msg);
      // Diário de Bordo: a falha de envio fica em prova, não só na consola.
      registarRecusaDeEnvio(msg || 'falha na fila de dados');
      return { success: false, processedCount: 0, error: msg };
    }
  },

  backupContingencyLocal: async (): Promise<boolean> => {
    const user = getUserFromLocalStorage();
    const rawTenant = user ? resolveTenantId(user) : null;
    const rawFilial = readActiveFilial();

    if (!user || isStringInvalid(rawTenant) || isStringInvalid(rawFilial)) {
      return false;
    }

    const tenantidClean = String(rawTenant).trim();
    const filialClean = String(rawFilial).trim();

    try {
      // Busca local_assets onde filial é igual a filialClean, e filtra por tenantid em memória (apenas filial é indexado)
      const list = await db.local_assets.where('filial').equals(filialClean).toArray();
      const filtered = list.filter(item => 
        readLegacyRecordTenant(item).trim().toUpperCase() === tenantidClean.toUpperCase()
      );
      
      const backupKey = `gbr_backup_${tenantidClean.toUpperCase()}_${filialClean.toUpperCase()}`;
      localStorage.setItem(backupKey, JSON.stringify(filtered));
      return true;
    } catch (e) {
      logger.error(">>> [Contingency Guard] Erro ao consolidar rascunho físico em localStorage via Dexie:", e);
      return false;
    }
  }
};

/**
 * Processa a sincronização de dados (registros de ativos) entre SQLite e Supabase
 */
export const processDataSyncQueue = async (opcoes?: OpcoesFilaDeDados): Promise<SyncResult> => {
  return await syncService.processDataSyncQueue(opcoes);
};

/** O que dizer ao operador depois de tentar enviar um ativo. */
export interface ResultadoEnvioDoAtivo {
  /** O registo ficou igual à Base Oficial (enviado agora ou já estava). */
  sincronizado: boolean;
  /** Uma frase para o cartão: o que aconteceu ou porque não subiu. */
  mensagem: string;
}

/**
 * TENTAR ENVIAR UM ATIVO AGORA
 * ============================================================================
 * O selo do cartão diz «Pendente Nuvem» e o motivo, mas o operador não tinha
 * como agir sobre aquele ativo em concreto: só o envio global do aparelho.
 *
 * Esta função corre a fila normal (`processDataSyncQueue`) — o mesmo payload,
 * o mesmo portão, o mesmo recuo e o mesmo carimbo de recusa — e responde pelo
 * registo pedido: subiu, já estava na nuvem, ou não subiu e porquê.
 *
 * Não força nada: um ativo já igual à nuvem não é reenviado; um pendente em
 * recuo, sem sessão, sem rede ou em Base Local continua como estava e a
 * mensagem diz o motivo que a fila devolveu.
 */
export const enviarAtivoAgora = async (chave: string): Promise<ResultadoEnvioDoAtivo> => {
  const primaryKey = sanitizeAssetKey(chave);
  if (!primaryKey) {
    return { sincronizado: false, mensagem: 'Ativo sem chave: não há nada a enviar.' };
  }

  const ler = async (): Promise<Record<string, unknown> | undefined> =>
    (await db.local_assets.where('primarykey').equals(primaryKey).first()) as unknown as
      | Record<string, unknown>
      | undefined;

  const linha = await ler();
  if (!linha) {
    return { sincronizado: false, mensagem: 'Este ativo não está guardado no aparelho: não há nada a enviar.' };
  }
  if (Number(linha._is_synced) === 1) {
    return { sincronizado: true, mensagem: 'Este ativo já está igual à Base Oficial.' };
  }

  // Só ESTE registo: a fila recebe a chave e ignora os outros pendentes.
  const resultado = await processDataSyncQueue({ apenasChaves: [primaryKey] });

  const depois = await ler();
  if (Number(depois?._is_synced) === 1) {
    return { sincronizado: true, mensagem: 'Enviado agora para a Base Oficial.' };
  }

  const recusa = syncFailureInfo(depois)?.motivo;
  return {
    sincronizado: false,
    mensagem: recusa
      ? `A nuvem recusou: ${recusa}`
      : resultado.error || 'O envio não chegou à nuvem. Confirme a rede e a sessão e tente de novo.'
  };
};

/**
 * DIAGNÓSTICO DA FILA DE ENVIO — o que está a prender cada pendente
 * ============================================================================
 * O selo mostra «N por enviar», mas um registo de outro contrato/filial, um em
 * recuo, um recusado pela nuvem e um nunca tentado contam todos igual. Este
 * diagnóstico lê a fila inteira (sem filtro), a outbox e a sessão, e classifica
 * os pendentes — a regra pura vive em `utils/filaEnvioDiagnostico`.
 *
 * Além da classificação local, compara as chaves da sessão com a nuvem: é a
 * resposta ao caso em que o placar mostra LOCAL e SUPABASE com o mesmo total e
 * o selo continua a dizer «N por enviar». Se todas as chaves já lá estiverem,
 * não há dados em falta — falta o selo local, e reenviar só reescreve o mesmo.
 *
 * Só corre sob pedido (botão do Gestor de Base). Falha de rede/sessão devolve
 * `naNuvem: null` e a classificação local continua a ser mostrada.
 */
const CHAVES_POR_LOTE_DIAGNOSTICO = 150;

/**
 * Chaves da sessão que já têm linha na nuvem, em lotes de 150 (o `.in` do
 * PostgREST não gosta de listas longas). `null` = não comparado (sem sessão,
 * sem cliente ou leitura falhou) — quem chama não pode concluir «ausente».
 *
 * Devolve o CONJUNTO e não só a contagem porque o relatório dos pendentes
 * precisa de responder registo a registo («este já lá está?»), enquanto o
 * diagnóstico `[SRE_FILA]` só precisa do número.
 */
const chavesPresentesNaNuvem = async (
  tenantid: string,
  chaves: readonly string[]
): Promise<Set<string> | null> => {
  if (!supabase) return null;
  try {
    const encontradas = new Set<string>();
    for (let inicio = 0; inicio < chaves.length; inicio += CHAVES_POR_LOTE_DIAGNOSTICO) {
      const lote = chaves.slice(inicio, inicio + CHAVES_POR_LOTE_DIAGNOSTICO);
      const { data, error } = await supabase
        .from('assets')
        .select('primarykey')
        .eq('tenantid', tenantid)
        .in('primarykey', lote);
      if (error || !Array.isArray(data)) return null;
      for (const linha of data as Array<{ primarykey?: unknown }>) {
        encontradas.add(sanitizeAssetKey(linha.primarykey));
      }
    }
    return encontradas;
  } catch (err) {
    logger.warn('>>> [SRE_FILA] Comparação com a nuvem indisponível (classificação local mantida):', err);
    return null;
  }
};

const contarChavesNaNuvem = async (
  tenantid: string,
  chaves: readonly string[]
): Promise<number | null> => {
  if (chaves.length === 0) return 0;
  const presentes = await chavesPresentesNaNuvem(tenantid, chaves);
  return presentes ? presentes.size : null;
};

/** Chaves comparadas por pedido ao PostgREST na reconciliação automática. */
export const CHAVES_POR_LOTE_RECONCILIACAO = 200;
/**
 * Teto de registos por ciclo. O ciclo de fundo repete a cada 60 s e não pode
 * ficar minutos a ler a nuvem: o que sobra entra no ciclo seguinte.
 */
export const LIMITE_RECONCILIACAO_POR_CICLO = 1000;

export type ResultadoReconciliacao = {
  /** Pendentes lidos neste ciclo (limitados pelo teto). */
  comparados: number;
  /** Quantos já estavam iguais na nuvem e ficaram `_is_synced = 1`. */
  marcados: number;
  /** Pendentes da sessão que ficaram para os próximos ciclos. */
  restantes: number;
  erro?: string;
};

/**
 * O PENDENTE QUE JÁ ESTÁ NA NUVEM FICA SINCRONIZADO SEM CLIQUE
 * ============================================================================
 * O cartão «N ativos para a Base Oficial» lê `_is_synced = 0`. Quando o ativo já
 * tem linha igual na tabela `assets` (subiu por outro caminho, por outro
 * aparelho, ou a nuvem aceitou e o aparelho não carimbou), não há nada a enviar
 * — falta só o selo. Antes isso só se resolvia com o operador a carregar em
 * «ENVIAR» ou a espelhar a base inteira.
 *
 * Corre no ciclo de fundo (60 s, ao voltar a rede e ao voltar ao primeiro
 * plano), só com a Base Oficial ativa, rede e sessão da nuvem. Antes de marcar,
 * compara campo a campo com a linha da nuvem (`utils/ativoJaNaNuvem`): um
 * registo com trabalho local mais recente continua pendente para o envio
 * normal, para nenhuma conferência se perder.
 *
 * É só leitura na nuvem e escrita do selo local. Não envia, não apaga e não
 * altera nenhum campo do ativo.
 */
export const reconciliarPendentesNaNuvem = async (): Promise<ResultadoReconciliacao> => {
  const vazio: ResultadoReconciliacao = { comparados: 0, marcados: 0, restantes: 0 };
  if (!supabase) return vazio;
  if (!canPushToCloud()) return vazio;
  if (typeof navigator !== 'undefined' && !navigator.onLine) return vazio;

  const user = getUserFromLocalStorage();
  const rawTenant = user ? resolveTenantId(user) : null;
  const rawFilial = readActiveFilial();
  if (!user || isStringInvalid(rawTenant) || isStringInvalid(rawFilial)) return vazio;
  if (sqliteService.isImportingBatch) return vazio;

  const tenantidClean = String(rawTenant).trim().toUpperCase();
  const filialClean = String(rawFilial).trim();

  // Sem token o pedido chega como `anon` e a leitura é recusada: não se gasta
  // uma ida à nuvem para receber 42501 a cada ciclo.
  if ((await estadoDaSessaoNuvem()) === 'ausente') {
    return { ...vazio, erro: MENSAGEM_SESSAO_AUSENTE };
  }

  let pendentes: Array<Record<string, unknown>>;
  try {
    pendentes = (await db.local_assets.where('_is_synced').equals(0).toArray()) as unknown as Array<
      Record<string, unknown>
    >;
  } catch (err) {
    logger.warn('>>> [SRE_CLOUD] Reconciliação sem leitura da fila local:', err);
    return { ...vazio, erro: 'Fila local indisponível para a reconciliação.' };
  }

  // A MESMA comparação do contador e do envio: o selo que o cartão mostra é o
  // que esta passagem pode apagar.
  const daSessao = pendentes.filter((registo) => {
    const isTenantMatch = readLegacyRecordTenant(registo).trim().toUpperCase() === tenantidClean;
    const isFilialMatch = filialMatchesSession(registo.filial || registo._unitid, filialClean);
    return isTenantMatch && isFilialMatch;
  });

  if (daSessao.length === 0) return vazio;

  const aComparar = daSessao.slice(0, LIMITE_RECONCILIACAO_POR_CICLO);
  const marcadas = new Set<string>();
  let erro: string | undefined;

  for (let inicio = 0; inicio < aComparar.length; inicio += CHAVES_POR_LOTE_RECONCILIACAO) {
    const lote = aComparar.slice(inicio, inicio + CHAVES_POR_LOTE_RECONCILIACAO);
    const chaves = Array.from(
      new Set(
        lote
          .map((registo) => sanitizeAssetKey(String(registo.primarykey || registo.id || '')))
          .filter(Boolean)
      )
    );
    if (chaves.length === 0) continue;

    let linhas: Array<Record<string, unknown>>;
    try {
      const { data, error } = await supabase
        .from('assets')
        .select('*')
        .eq('tenantid', tenantidClean)
        .in('primarykey', chaves);
      if (error || !Array.isArray(data)) {
        erro = `Reconciliação interrompida: ${descreverErroDeLeitura(error)}`;
        break;
      }
      linhas = data as Array<Record<string, unknown>>;
    } catch (err) {
      logger.warn('>>> [SRE_CLOUD] Reconciliação sem resposta da nuvem:', err);
      erro = 'Reconciliação interrompida: a nuvem não respondeu à leitura.';
      break;
    }

    const porChave = new Map<string, Record<string, unknown>>();
    for (const linha of linhas) {
      porChave.set(sanitizeAssetKey(String(linha.primarykey || linha.id || '')), linha);
    }

    for (const registo of lote) {
      const chave = sanitizeAssetKey(String(registo.primarykey || registo.id || ''));
      if (!chave) continue;
      if (ativoJaNaNuvem(registo, porChave.get(chave))) marcadas.add(chave);
    }
  }

  if (marcadas.size > 0) {
    const chaves = Array.from(marcadas);
    try {
      await sqliteService.markAssetsSynced(chaves);
      // O registo está igual à nuvem: o envelope da outbox também já cumpriu.
      // Best-effort — a marcação local não pode falhar por causa dele.
      await marcarEnviadosOutbox(chaves).catch((outboxErr) =>
        logger.warn('>>> [SRE_CLOUD] Marcação feita mas a outbox não foi limpa:', outboxErr)
      );
      logger.info(
        `>>> [SRE_CLOUD] Reconciliação automática: ${chaves.length} pendente(s) já estavam iguais na tabela assets e ficaram sincronizados neste aparelho (sem clique).`
      );
    } catch (err) {
      logger.warn('>>> [SRE_CLOUD] Falha ao marcar os pendentes já presentes na nuvem:', err);
      erro = 'A nuvem leu os pendentes, mas a marcação local falhou.';
    }
  }

  return {
    comparados: aComparar.length,
    marcados: marcadas.size,
    restantes: Math.max(0, daSessao.length - marcadas.size),
    erro
  };
};

/** Texto curto do erro de leitura da nuvem (o cartão mostra, o log guarda). */
const descreverErroDeLeitura = (error: unknown): string => {
  if (!error) return 'a nuvem recusou a leitura sem mensagem.';
  const detalhe = error as { message?: string; code?: string };
  return String(detalhe.message || detalhe.code || 'falha de leitura');
};

export const diagnosticarFilaEnvio = async (): Promise<DiagnosticoFilaFormatado> => {
  const user = getUserFromLocalStorage();
  const rawTenant = user ? resolveTenantId(user) : null;
  const rawFilial = readActiveFilial();
  const sessao = {
    tenantid: String(rawTenant ?? '').trim().toUpperCase(),
    filial: String(rawFilial ?? '').trim()
  };

  const pendentes = (await db.local_assets
    .where('_is_synced')
    .equals(0)
    .toArray()) as unknown as PendenteDaFila[];
  const outbox = (await db.sync_outbox.toArray()) as unknown as EntradaDaOutbox[];

  const diagnostico = diagnosticarPendentes({ pendentes, outbox, sessao });

  let naNuvem: number | null = null;
  if (sessao.tenantid && diagnostico.chavesDaSessao.length > 0) {
    // Sem sessão a consulta chegaria como `anon` e voltaria vazia (42501) — o
    // diagnóstico diria «ausentes» sem ser verdade. Nesse caso não compara.
    const estado = await estadoDaSessaoNuvem().catch(() => 'indeterminado' as const);
    if (estado !== 'ausente') {
      naNuvem = await contarChavesNaNuvem(sessao.tenantid, diagnostico.chavesDaSessao);
    }
  }

  return formatarDiagnosticoFila({
    ...diagnostico,
    naNuvem,
    ausentesNaNuvem: naNuvem === null
      ? null
      : Math.max(0, diagnostico.chavesDaSessao.length - naNuvem)
  });
};

/**
 * Retorna o número de ativos aguardando sincronização com a nuvem via Dexie API
 */
/**
 * RELATÓRIO DOS PENDENTES (CSV) — a lista nominal que o selo não dá
 * ============================================================================
 * O cartão conta, o `[SRE_FILA]` agrupa, mas nenhum dos dois diz QUAIS são os
 * registos. Este relatório lê a fila inteira (sem filtro), classifica-a com a
 * mesma regra da fila e, quando há sessão, pergunta à nuvem quais das chaves já
 * têm linha — é isso que separa «falta enviar» de «falta o selo local».
 *
 * SÓ LÊ: não envia, não apaga, não marca `_is_synced` e não mexe na outbox.
 * O CSV é escrito pelo ecrã (`utils/pendentesRelatorio.baixarCsvPendentes`),
 * para o serviço continuar testável sem `document`.
 */
export interface RelatorioPendentesResultado extends PendentesClassificados {
  // (fotos abaixo)
  /**
   * Uma linha por foto na fila do Storage (`gbr_photo_sync_queue`).
   *
   * O selo do cabeçalho soma ativos **e** fotos. O relatório só lia ativos: com
   * 0 ativos e 76 fotos presas dizia «nada para exportar» e o operador ficava
   * sem saber quais eram. Estas linhas entram no mesmo CSV com `tipo = FOTO`.
   */
  fotos: LinhaPendenteRelatorio[];
  fotosNaSessao: number;
  fotosForaDaSessao: number;
  fotosComErro: number;
  /** Quantas linhas da sessão já têm linha na nuvem; `null` = não comparado. */
  naNuvem: number | null;
  /** Linhas da sessão ausentes da nuvem; `null` = não comparado. */
  ausentesNaNuvem: number | null;
  /** Linhas prontas para o log do Gestor de Base. */
  linhasDeLog: string[];
}

export const relatorioPendentes = async (): Promise<RelatorioPendentesResultado> => {
  const user = getUserFromLocalStorage();
  const rawTenant = user ? resolveTenantId(user) : null;
  const rawFilial = readActiveFilial();
  const sessao = {
    tenantid: String(rawTenant ?? '').trim().toUpperCase(),
    filial: String(rawFilial ?? '').trim()
  };

  const pendentes = (await db.local_assets
    .where('_is_synced')
    .equals(0)
    .toArray()) as unknown as PendenteDaFila[];
  const outbox = (await db.sync_outbox.toArray()) as unknown as EntradaDaOutbox[];

  const classificado = classificarPendentes({ pendentes, outbox, sessao });
  // O selo conta `local_assets` + fotos. Sem as fotos, «76 pendentes» podia
  // significar 0 ativos e 76 fotos presas — e o relatório respondia «nada».
  const fotosDaFila = await listarFotosDaFila();
  const fotos = classificarFotos({ fotos: fotosDaFila, sessao });

  let naNuvem: number | null = null;
  if (sessao.tenantid && classificado.linhas.length > 0) {
    // Sem sessão a consulta chegaria como `anon` e voltaria vazia (42501): o
    // relatório diria «ausente» sem ser verdade. Nesse caso não compara.
    const estado = await estadoDaSessaoNuvem().catch(() => 'indeterminado' as const);
    if (estado !== 'ausente') {
      const presentes = await chavesPresentesNaNuvem(
        sessao.tenantid,
        classificado.linhas.map((linha) => linha.primarykey)
      );
      if (presentes) {
        for (const linha of classificado.linhas) {
          linha.naNuvem = presentes.has(linha.primarykey);
        }
        naNuvem = classificado.linhas.filter((linha) => linha.naNuvem).length;
      }
    }
  }

  const ausentesNaNuvem = naNuvem === null
    ? null
    : Math.max(0, classificado.naSessao - naNuvem);

  const linhasDeLog: string[] = [];
  linhasDeLog.push(
    `[SRE_REL] ${classificado.total.toLocaleString('pt-BR')} pendente(s) no aparelho · `
    + `${classificado.naSessao.toLocaleString('pt-BR')} nesta sessão · `
    + `${classificado.foraDaSessao.toLocaleString('pt-BR')} de outro contrato/filial`
  );
  if (classificado.semSessao) {
    linhasDeLog.push('[SRE_REL] Sem contrato/filial resolvidos: a lista inclui tudo o que está pendente neste aparelho.');
  }
  if (classificado.semChave > 0) {
    linhasDeLog.push(`[SRE_REL] ${classificado.semChave} sem chave (primarykey) — não podem ser enviados.`);
  }
  linhasDeLog.push(
    `[SRE_REL] Fila de fotos do Storage: ${fotos.total.toLocaleString('pt-BR')} foto(s) · `
    + `${fotos.naSessao.toLocaleString('pt-BR')} nesta sessão · `
    + `${fotos.foraDaSessao.toLocaleString('pt-BR')} de outro contrato · `
    + `${fotos.comErro.toLocaleString('pt-BR')} com erro guardado`
  );
  if (fotos.comErro > 0) {
    // O último erro do item é o que diz por que a foto não sobe (RLS do bucket,
    // quota, caminho). Mostra os 3 erros mais repetidos, com contagem.
    const contagem = new Map<string, number>();
    for (const linha of fotos.linhas) {
      if (!linha.motivo.includes('sem erro guardado')) {
        contagem.set(linha.motivo, (contagem.get(linha.motivo) ?? 0) + 1);
      }
    }
    [...contagem.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .forEach(([motivo, total]) => linhasDeLog.push(`[SRE_REL] Foto presa ×${total}: ${motivo}`));
  }
  if (classificado.outras.length > 0) {
    // O selo do cabeçalho conta todo o aparelho: o CSV tem de o descrever, senão
    // «76 pendentes» ficava sem lista («0 nesta sessão, nada para exportar»).
    linhasDeLog.push(
      `[SRE_REL] O CSV inclui ${classificado.outras.length.toLocaleString('pt-BR')} linha(s) fora desta sessão `
      + `(${classificado.foraDaSessao.toLocaleString('pt-BR')} de outro contrato/filial · ${classificado.semChave.toLocaleString('pt-BR')} sem chave), marcadas com na_sessao = NAO.`
    );
  }
  linhasDeLog.push(
    `[SRE_REL] ${classificado.recusados.toLocaleString('pt-BR')} com recusa carimbada · `
    + `${classificado.emRecuo.toLocaleString('pt-BR')} em recuo na outbox`
  );
  if (naNuvem === null) {
    linhasDeLog.push('[SRE_REL] Nuvem não comparada (sem sessão ou leitura falhou) — a coluna na_nuvem sai como "?".');
  } else {
    linhasDeLog.push(
      `[SRE_REL] Nuvem: ${naNuvem.toLocaleString('pt-BR')} de ${classificado.naSessao.toLocaleString('pt-BR')} já têm linha · `
      + `${(ausentesNaNuvem ?? 0).toLocaleString('pt-BR')} continuam ausentes lá.`
    );
  }
  linhasDeLog.push('[SRE_REL] Nada foi alterado: o relatório é só leitura.');

  return {
    ...classificado,
    fotos: fotos.linhas,
    fotosNaSessao: fotos.naSessao,
    fotosForaDaSessao: fotos.foraDaSessao,
    fotosComErro: fotos.comErro,
    naNuvem,
    ausentesNaNuvem,
    linhasDeLog
  };
};

/**
 * O CONTADOR ÚNICO DOS ATIVOS POR SUBIR.
 *
 * O selo do cabeçalho, o cartão «por enviar» e o Gestor de Sincronização
 * contavam de maneiras diferentes: o selo lia `contarPendentesDoAparelho`
 * (todas as unidades e todos os contratos do aparelho) e os outros dois liam
 * `getUnsyncedAssetsCount` (só o contrato e a filial da sessão). No mesmo ecrã
 * apareciam dois números para a mesma fila.
 *
 * Passa a haver uma só leitura — esta — e os três ecrãs usam-na. A regra é a
 * mesma do envio: `filialMatchesSession` (`matchUnitKeys`) para a filial e a
 * comparação do contrato, sem trazer os registos inteiros para a memória (o
 * selo repete a leitura a cada 5 s).
 *
 * EXCLUSÃO POR SUBIR CONTA: uma linha `_is_deleted = 1` com `_is_synced = 0`
 * ainda tem de chegar à Nuvem (é a exclusão que falta subir). Filtrá-la aqui
 * dava «Sincronizado» no selo com uma exclusão à espera na fila. Depois de a
 * Nuvem aceitar, a linha fica `_is_synced = 1` e sai da contagem.
 *
 * `falhas` são os pendentes com carimbo de recusa: o selo pinta-se de vermelho
 * com eles, mas o número de pendentes é o mesmo para todos.
 */
export interface FilaDeAtivosPorSubir {
  pendentes: number;
  falhas: number;
}

/**
 * A ÚNICA passagem pela tabela: pendentes, falhas e (quando pedido) as chaves
 * dos que falharam. O cartão, o selo, o Gestor e o «Tentar de novo» usam os
 * três dados daqui, para não repetirem a mesma leitura.
 */
const lerFilaDeAtivosPorSubir = async (
  comChavesComFalha = false
): Promise<
  FilaDeAtivosPorSubir & { chavesComFalha: string[]; motivoDaUltimaRecusa: string | null }
> => {
  const user = getUserFromLocalStorage();
  const rawTenant = user ? resolveTenantId(user) : null;
  const rawFilial = readActiveFilial();
  const temSessao = !!user && !isStringInvalid(rawTenant) && !isStringInvalid(rawFilial);
  const tenantidClean = temSessao ? String(rawTenant).trim().toUpperCase() : '';

  let pendentes = 0;
  let falhas = 0;
  const chavesComFalha: string[] = [];
  // Motivo da recusa mais recente: é o que o operador tem de corrigir antes
  // de carregar em «Tentar de novo».
  let motivoDaUltimaRecusa: string | null = null;
  let recusaMaisRecente = -Infinity;
  try {
    await db.local_assets
      .where('_is_synced')
      .equals(0)
      .each((linha) => {
        const record = linha as unknown as Record<string, unknown>;
        if (temSessao) {
          // A MESMA comparação do envio (`filialMatchesSession` → `matchUnitKeys`).
          // Comparar as strings cruas contava 0 pendentes com a fila cheia quando
          // a sessão dizia `010101 CICOPAL GO` e a linha `010101` (ou ao contrário).
          if (readLegacyRecordTenant(record).trim().toUpperCase() !== tenantidClean) return;
          if (!filialMatchesSession(record.filial || record._unitid, String(rawFilial))) return;
        }
        pendentes += 1;
        if (!linha._syncFailAt) return;
        falhas += 1;
        if (comChavesComFalha) {
          const chave = sanitizeAssetKey(String(record.primarykey || record.id || ''));
          if (chave) chavesComFalha.push(chave);
        }
        const motivo = String(record._syncFailReason ?? '').trim();
        if (!motivo) return;
        const quando = Date.parse(String(linha._syncFailAt));
        if (Number.isFinite(quando) && quando >= recusaMaisRecente) {
          recusaMaisRecente = quando;
          motivoDaUltimaRecusa = motivo;
        }
      });
  } catch (e) {
    logger.error(">>> [Sync Guard] Erro ao contar ativos pendentes na tabela local_assets via Dexie, tentando fallbackStore:", e);
    try {
      const assets = await fallbackStore.getItem<Record<string, unknown>[]>('loaded_assets') || [];
      const unsynced = assets.filter(a => a._is_synced === 0 || a._is_synced === false || a.sync_status === 'PENDING');
      return { pendentes: unsynced.length, falhas: 0, chavesComFalha, motivoDaUltimaRecusa };
    } catch {
      return { pendentes: 0, falhas: 0, chavesComFalha, motivoDaUltimaRecusa };
    }
  }
  return { pendentes, falhas, chavesComFalha, motivoDaUltimaRecusa };
};

export const contarAtivosPorSubir = async (): Promise<FilaDeAtivosPorSubir> => {
  const { pendentes, falhas } = await lerFilaDeAtivosPorSubir();
  return { pendentes, falhas };
};

/**
 * O que o cartão precisa: pendentes, falhas e o motivo da recusa mais recente
 * (`_syncFailReason`). Tudo numa passagem só pela tabela.
 */
export const lerFilaDoCartao = async (): Promise<
  FilaDeAtivosPorSubir & { motivoDaUltimaRecusa: string | null }
> => {
  const { pendentes, falhas, motivoDaUltimaRecusa } = await lerFilaDeAtivosPorSubir();
  return { pendentes, falhas, motivoDaUltimaRecusa };
};

/**
 * As chaves dos pendentes com carimbo de recusa (`_syncFailAt`), no contrato e
 * na filial da sessão. `processDataSyncQueue({ apenasChaves })` usa esta lista
 * no «tentar de novo só estes» do cartão: o pedido dirigido não espera o recuo.
 * Lê pela mesma passagem de `contarAtivosPorSubir`.
 */
export const chavesComFalhaDeEnvio = async (): Promise<string[]> =>
  (await lerFilaDeAtivosPorSubir(true)).chavesComFalha;

/** Quantos ativos deste contrato/filial faltam subir. Atalho do contador único. */
export const getUnsyncedAssetsCount = async (): Promise<number> =>
  (await contarAtivosPorSubir()).pendentes;

/**
 * Diagnóstico do «zero»: a filial da sessão e as filiais dos pendentes.
 *
 * O contador diz «0» e não diz por quê. Este diagnóstico mostra a filial da
 * sessão lado a lado com as filiais que estão no aparelho, para se ver se o zero
 * vem da grafia (`010101` vs `010101 CICOPAL GO`) ou de os registos já estarem
 * `_is_synced = 1` (nada por enviar). É só leitura: não marca nem envia nada.
 */
export type DiagnosticoDosPendentes = {
  /** Contrato/filial da sessão, como o contador os lê (`null` = sem sessão). */
  sessao: { tenantid: string; filial: string } | null;
  /** Linhas com `_is_synced = 0` — a fila que o contador lê. */
  pendentes: number;
  /** Dessas, quantas casam com a sessão pela regra do envio. */
  casamComSessao: number;
  /** Dessas, quantas ficam de fora (outra grafia ou outro contrato/filial). */
  foraDaSessao: number;
  /** Filiais encontradas nos pendentes (no máximo 12), com o contrato de cada. */
  filiais: Array<{ tenantid: string; filial: string; total: number; casaTenant: boolean; casaFilial: boolean }>;
  /** Linhas com `_is_synced != 0` no contrato da sessão (já enviadas). */
  jaSincronizados: number;
  erro?: string;
};

const LIMITE_FILIAIS_DO_DIAGNOSTICO = 12;

/** Lê a base do aparelho e devolve a sessão e as filiais dos pendentes. */
export const diagnosticarFiliaisPendentes = async (): Promise<DiagnosticoDosPendentes> => {
  const vazio: DiagnosticoDosPendentes = {
    sessao: null,
    pendentes: 0,
    casamComSessao: 0,
    foraDaSessao: 0,
    filiais: [],
    jaSincronizados: 0
  };

  try {
    const user = getUserFromLocalStorage();
    const rawTenant = user ? resolveTenantId(user) : null;
    const rawFilial = readActiveFilial();
    const temSessao = !!user && !isStringInvalid(rawTenant) && !isStringInvalid(rawFilial);
    const tenantid = temSessao ? String(rawTenant).trim().toUpperCase() : '';
    const filial = temSessao ? String(rawFilial).trim() : '';

    const porFilial = new Map<string, { tenantid: string; filial: string; total: number; casaTenant: boolean; casaFilial: boolean }>();
    let pendentes = 0;
    let casamComSessao = 0;
    let jaSincronizados = 0;

    await db.local_assets.each((linha) => {
      const registo = linha as unknown as Record<string, unknown>;
      const tenantDaLinha = readLegacyRecordTenant(registo).trim().toUpperCase();
      const filialDaLinha = String(registo.filial ?? registo._unitid ?? '').trim();
      const casaTenant = temSessao && tenantDaLinha === tenantid;
      const casaFilial = temSessao && filialMatchesSession(filialDaLinha, filial);

      if (Number(registo._is_synced) === 0) {
        pendentes += 1;
        if (casaTenant && casaFilial) casamComSessao += 1;
        const chave = `${tenantDaLinha}|${filialDaLinha.toUpperCase()}`;
        const entrada = porFilial.get(chave);
        if (entrada) {
          entrada.total += 1;
        } else if (porFilial.size < LIMITE_FILIAIS_DO_DIAGNOSTICO) {
          porFilial.set(chave, {
            tenantid: tenantDaLinha || '(vazio)',
            filial: filialDaLinha || '(vazio)',
            total: 1,
            casaTenant,
            casaFilial
          });
        }
      } else if (casaTenant) {
        jaSincronizados += 1;
      }
    });

    return {
      sessao: temSessao ? { tenantid, filial } : null,
      pendentes,
      casamComSessao,
      foraDaSessao: pendentes - casamComSessao,
      filiais: Array.from(porFilial.values()).sort((a, b) => b.total - a.total),
      jaSincronizados,
      erro: temSessao ? undefined : 'Sessão sem contrato/filial: o contador conta tudo o que está pendente no aparelho.'
    };
  } catch (e) {
    logger.error('>>> [Sync Guard] Erro no diagnóstico dos pendentes via Dexie:', e);
    return {
      ...vazio,
      erro: e instanceof Error ? e.message : String(e)
    };
  }
};

/** Quantos dos ativos deste reenvio continuam pendentes depois do ciclo. */
const contarPendentesDoReenvio = async (chaves: ReadonlySet<string>): Promise<number> => {
  if (chaves.size === 0) return 0;
  let pendentes = 0;
  await db.local_assets
    .where('_is_synced')
    .equals(0)
    .filter((linha) => chaves.has(chaveDaLinha(linha as unknown as LinhaDeReenvio)))
    .each(() => {
      pendentes += 1;
    });
  return pendentes;
};

/**
 * CARIMBA «LOCAL JÁ REENVIADO» EM QUEM FICOU SINCRONIZADO
 * ============================================================================
 * Sem este carimbo o botão não distingue «local que já subiu» de «local que
 * nunca subiu»: os dois estão `_is_synced = 1`. Cada toque voltava a marcar e
 * a reenviar os mesmos ativos.
 *
 * Só as linhas do reenvio que a fila confirmou (`_is_synced = 1`) e ainda sem
 * carimbo são escritas — as que ficaram pendentes não recebem nada e voltam a
 * ser tentadas no toque seguinte.
 */
const marcarReenvioConcluido = async (chaves: ReadonlySet<string>): Promise<number> => {
  if (chaves.size === 0) return 0;
  const agora = new Date().toISOString();
  return db.local_assets
    .where('_is_synced')
    .equals(1)
    .filter((linha) => {
      const registo = linha as unknown as LinhaDeReenvio;
      return chaves.has(chaveDaLinha(registo)) && !localJaReenviado(registo);
    })
    .modify((linha) => {
      (linha as unknown as Record<string, unknown>)[MARCA_LOCAL_REENVIADO] = agora;
    });
};

/** O que uma passagem de leitura deixa pronto para o reenvio escrever. */
export type PreparacaoDoReenvio = {
  /** Contagem por motivo, para o feedback do operador. */
  resumo: ResumoDoReenvio;
  /** Chaves de quem entra no reenvio. */
  alvos: Set<string>;
  /** Quem já ia subir de qualquer forma: o desfazer não lhe toca. */
  jaPendentes: Set<string>;
  /** Quem já subiu numa passagem anterior: não volta a subir. */
  jaEnviados: Set<string>;
  /** Linhas a marcar como pendentes (`_is_synced = 0`), já copiadas. */
  paraMarcar: Array<Record<string, unknown>>;
};

/** O painel «Ativos que ficam de fora»: o que ler e o que dizer. */
export type ListaForaDoReenvio = {
  /** Contrato/filial da sessão (null sem sessão: não há o que classificar). */
  sessao: SessaoDeReenvio | null;
  /** Os primeiros por corrigir (chave + motivo + `_localMaster`). */
  linhas: AtivoForaDoReenvio[];
  /** Quantos ficam de fora ao todo (pode ser mais do que `linhas`). */
  totalFora: number;
  /** Contagem por motivo, incluindo os que entram. */
  resumo: ResumoDoReenvio;
  erro?: string;
};

/**
 * LÊ O `local_assets` E DEVOLVE QUEM FICA DE FORA DO REENVIO
 * ============================================================================
 * O reenvio diz «3 sem GPS gravado e 1 sem status inventariado», mas não diz
 * QUAIS. Sem a chave o operador não sabe que ativo corrigir no campo.
 *
 * É só leitura: não marca, não apaga e não chama a fila — abrir o painel não
 * pode mexer em estado nenhum. A classificação é a do reenvio
 * (`classificarReenvioLocal`), por isso a lista e o botão concordam.
 * Funciona em Base Local (`INTERNAL`): lê o Dexie, não precisa de nuvem.
 */
export const listarAtivosForaDoReenvio = async (): Promise<ListaForaDoReenvio> => {
  const resumoVazio: ResumoDoReenvio = {
    entra: 0,
    semLocal: 0,
    semGps: 0,
    semStatus: 0,
    outro: 0
  };
  const user = getUserFromLocalStorage();
  const rawTenant = user ? resolveTenantId(user) : null;
  const rawFilial = readActiveFilial();

  if (!user || isStringInvalid(rawTenant) || isStringInvalid(rawFilial)) {
    return {
      sessao: null,
      linhas: [],
      totalFora: 0,
      resumo: resumoVazio,
      erro: 'Sessão sem contrato/filial: entre de novo para ver o que fica de fora.'
    };
  }

  const sessao: SessaoDeReenvio = {
    tenantid: String(rawTenant).trim().toUpperCase(),
    filial: String(rawFilial).trim()
  };

  const linhas: LinhaDeReenvio[] = [];
  await db.local_assets.each((linha) => {
    const registo = linha as unknown as Record<string, unknown>;
    // Só o que a classificação lê: não se copiam fotos nem o registo inteiro.
    linhas.push({
      primarykey: registo.primarykey,
      id: registo.id,
      _localMaster: registo._localMaster,
      _is_deleted: registo._is_deleted,
      tenantId: registo.tenantId,
      _tenantid: registo._tenantid,
      tenantid: registo.tenantid,
      filial: registo.filial,
      _unitid: registo._unitid,
      latitude: registo.latitude,
      longitude: registo.longitude,
      status: registo.status
    });
  });

  const fora = listarForaDoReenvio(linhas, sessao);
  const resumo: ResumoDoReenvio = { ...resumoVazio, entra: linhas.length - fora.length };
  for (const item of fora) resumo[item.motivo] += 1;

  return {
    sessao,
    linhas: fora.slice(0, LIMITE_ATIVOS_FORA),
    totalFora: fora.length,
    resumo
  };
};

/**
 * UMA passagem de leitura do reenvio dos locais encontrados.
 *
 * Classifica cada linha, conta os motivos e separa as que precisam de ser
 * marcadas — **sem escrever nada** e sem chamar a fila. A escrita é feita por
 * quem chama (`reenviarLocaisEncontrados`), de forma explícita: dentro de um
 * predicado de `filter` uma contagem seria um efeito escondido, e um predicado
 * que muda estado externo é o tipo de coisa que passa despercebida numa revisão.
 *
 * Lê por `each` (não materializa a tabela toda) e copia só as linhas que vão
 * mudar de estado.
 */
export const prepararMarcacaoDoReenvio = async (
  sessao: SessaoDeReenvio
): Promise<PreparacaoDoReenvio> => {
  const preparacao: PreparacaoDoReenvio = {
    resumo: { entra: 0, semLocal: 0, semGps: 0, semStatus: 0, outro: 0 },
    alvos: new Set<string>(),
    jaPendentes: new Set<string>(),
    jaEnviados: new Set<string>(),
    paraMarcar: []
  };

  await db.local_assets.each((linha) => {
    const registo = linha as unknown as Record<string, unknown>;
    const motivo = classificarReenvioLocal(registo as LinhaDeReenvio, sessao);
    preparacao.resumo[motivo] += 1;
    if (motivo !== 'entra') return;

    const chave = chaveDaLinha(registo as LinhaDeReenvio);
    // Já subiu numa passagem anterior e nada mudou: marcar e enviar outra vez
    // repetia os mesmos 73 ativos a cada toque. O carimbo só conta com
    // `_is_synced = 1`; um ativo editado (`_is_synced = 0`) entra de novo.
    if (localJaReenviado(registo as LinhaDeReenvio)) {
      preparacao.jaEnviados.add(chave);
      return;
    }
    preparacao.alvos.add(chave);
    if (Number(registo._is_synced) === 0) {
      preparacao.jaPendentes.add(chave);
      return;
    }
    preparacao.paraMarcar.push({ ...registo, ...marcarPendenteLocal() });
  });

  return preparacao;
};

/**
 * REENVIO ÚNICO DOS LOCAIS ENCONTRADOS QUE JÁ ESTÃO NO APARELHO
 * ============================================================================
 * `local_master` nasceu vazia e o envio só leva `_is_synced = 0`: os ativos já
 * sincronizados antes da coluna existir nunca voltariam a subir, e a nuvem
 * seguiria a mostrar «---» em tudo o que foi inventariado noutro endereço.
 *
 * A acção marca como pendente só o que tem `_localMaster` no contrato/filial da
 * sessão (`utils/reenvioLocais`), chama a fila normal — é ela que monta o
 * payload, respeita conflito e recuo, e volta a marcar como sincronizado cada
 * registo aceite — e conta o que sobrou. Se a fila não chegar a tentar nada
 * (portão fechado, offline, sem sessão na nuvem, importação a correr, tudo em
 * recuo), desfaz a marcação: um reenvio que não correu não pode deixar 12 mil
 * ativos pintados de «Pendente Nuvem».
 */
export const reenviarLocaisEncontrados = async (
  aoProgresso?: (progresso: ProgressoDaMarcacao) => void
): Promise<ResultadoReenvioLocais> => {
  const user = getUserFromLocalStorage();
  const rawTenant = user ? resolveTenantId(user) : null;
  const rawFilial = readActiveFilial();

  if (!user || isStringInvalid(rawTenant) || isStringInvalid(rawFilial)) {
    return {
      alvos: 0,
      restantes: 0,
      devolvidos: 0,
      erro: 'Sessão sem contrato/filial: entre de novo para reenviar os locais encontrados.'
    };
  }

  const sessao: SessaoDeReenvio = {
    tenantid: String(rawTenant).trim().toUpperCase(),
    filial: String(rawFilial).trim()
  };

  // UMA passagem de leitura que classifica, conta e separa; a escrita vem
  // depois, explícita. Nenhum predicado muda estado fora do Dexie.
  const { resumo: diagnostico, alvos, jaPendentes, jaEnviados, paraMarcar } =
    await prepararMarcacaoDoReenvio(sessao);

  if (alvos.size === 0) {
    return {
      alvos: 0,
      restantes: 0,
      devolvidos: 0,
      jaEnviados: jaEnviados.size,
      semGps: diagnostico.semGps,
      semStatus: diagnostico.semStatus
    };
  }

  /** Devolve a «sincronizado» quem foi marcado e ainda não era pendente. */
  const desfazer = async (chaves: Iterable<string>): Promise<number> => {
    const devolver = new Set(Array.from(chaves).filter((chave) => !jaPendentes.has(chave)));
    if (devolver.size === 0) return 0;
    await db.local_assets
      .filter((linha) => {
        const registo = linha as unknown as LinhaDeReenvio;
        return deveReenviarLocal(registo, sessao) && devolver.has(chaveDaLinha(registo));
      })
      .modify((linha) => {
        (linha as unknown as Record<string, unknown>)._is_synced = 1;
      });
    return devolver.size;
  };

  // A pendência é da COLUNA nova, não de um toque do operador: `_lastUpdated`
  // fica como está para o selo não inventar uma idade que ninguém deu. Só as
  // linhas que mudam de estado são escritas, em lotes pequenos: 12 mil linhas
  // de uma vez pesavam o aparelho e não mostravam nada.
  if (paraMarcar.length > 0) {
    let marcadas: string[] = [];
    try {
      marcadas = await marcarPendentesEmLotes(paraMarcar, aoProgresso);
    } catch (error) {
      // Um lote a meio deixaria o aparelho pintado de «Pendente Nuvem» sem
      // envio nenhum: desfaz-se o que já foi gravado e diz-se o que falhou.
      const devolvidos = await desfazer(marcadas);
      const restantes = await contarPendentesDoReenvio(alvos);
      return {
        alvos: alvos.size,
        restantes,
        devolvidos,
        semGps: diagnostico.semGps,
        semStatus: diagnostico.semStatus,
        erro: `Falha ao marcar o reenvio dos locais: ${
          error instanceof Error ? error.message : String(error)
        }`
      };
    }
  }

  const resultado = await processDataSyncQueue();

  let devolvidos = 0;
  if (!cicloTentouEnviar(resultado)) {
    devolvidos = await desfazer(alvos);
  } else {
    // A nuvem respondeu: quem ficou `_is_synced = 1` já tem o local na Base
    // Oficial. O carimbo faz o próximo toque dizer «já subiu» em vez de
    // reenviar os mesmos ativos outra vez.
    await marcarReenvioConcluido(alvos);
  }

  const restantes = await contarPendentesDoReenvio(alvos);

  return {
    alvos: alvos.size,
    restantes,
    devolvidos,
    jaEnviados: jaEnviados.size,
    semGps: diagnostico.semGps,
    semStatus: diagnostico.semStatus,
    erro: resultado.error
  };
};

/** O que uma passagem de leitura da área deixa pronto para o reenvio escrever. */
export type PreparacaoDoReenvioArea = {
  /** Contagem por motivo, para o feedback do operador. */
  resumo: ResumoDoReenvioArea;
  /** Chaves de quem entra no reenvio. */
  alvos: Set<string>;
  /** Quem já ia subir de qualquer forma: o desfazer não lhe toca. */
  jaPendentes: Set<string>;
  /** Linhas a marcar como pendentes (`_is_synced = 0`), já copiadas. */
  paraMarcar: Array<Record<string, unknown>>;
};

/** O resultado da leitura que o diálogo de confirmação mostra. */
export type ContagemDoReenvioArea = {
  sessao: SessaoDeReenvio | null;
  resumo: ResumoDoReenvioArea;
  erro?: string;
};

/**
 * QUANTOS ATIVOS ENTRAM NO REENVIO DA ÁREA, SEM MEXER EM NADA
 * ============================================================================
 * O botão marca milhares de ativos como pendentes de uma vez. Antes de o fazer
 * tem de dizer o número: esta leitura conta quem entra e quem fica de fora, sem
 * escrever, sem apagar e sem chamar a fila. A regra é a do reenvio
 * (`classificarReenvioArea`), por isso o número do diálogo é o mesmo que a
 * acção vai marcar.
 */
export const contarAreasGravadasNoAparelho = async (): Promise<ContagemDoReenvioArea> => {
  const resumo: ResumoDoReenvioArea = { entra: 0, semArea: 0, outro: 0 };
  const user = getUserFromLocalStorage();
  const rawTenant = user ? resolveTenantId(user) : null;
  const rawFilial = readActiveFilial();

  if (!user || isStringInvalid(rawTenant) || isStringInvalid(rawFilial)) {
    return {
      sessao: null,
      resumo,
      erro: 'Sessão sem contrato/filial: entre de novo para ver quantos ativos entram no reenvio da área.'
    };
  }

  const sessao: SessaoDeReenvio = {
    tenantid: String(rawTenant).trim().toUpperCase(),
    filial: String(rawFilial).trim()
  };

  await db.local_assets.each((linha) => {
    const motivo = classificarReenvioArea(linha as unknown as LinhaDeReenvioArea, sessao);
    resumo[motivo] += 1;
  });

  return { sessao, resumo };
};

/**
 * Devolve o ecrã ao browser entre dois lotes.
 * Sem isto o laço de `bulkPut` corre de seguida e o progresso só aparece no fim.
 */
const cederAoEcra = (): Promise<void> =>
  new Promise<void>((resolve) => {
    if (typeof setTimeout === 'function') setTimeout(resolve, 0);
    else resolve();
  });

/**
 * GRAVA A MARCAÇÃO EM LOTES PEQUENOS, COM PROGRESSO
 * ============================================================================
 * Um só `bulkPut` com 12 mil linhas segura o IndexedDB e não deixa pintar nada.
 * Aqui a lista vai em lotes (`utils/marcacaoEmLotes`), o ecrã é entregue entre
 * eles e cada lote chama `aoProgresso`. Devolve as chaves já marcadas: se um
 * lote falhar a meio, quem chama sabe o que desfazer.
 */
export const marcarPendentesEmLotes = async (
  linhas: Array<Record<string, unknown>>,
  aoProgresso?: (progresso: ProgressoDaMarcacao) => void
): Promise<string[]> => {
  const marcadas: string[] = [];
  const lotes = dividirEmLotes(linhas);

  for (let indice = 0; indice < lotes.length; indice += 1) {
    await db.local_assets.bulkPut(lotes[indice] as never);
    for (const linha of lotes[indice]) {
      marcadas.push(chaveDaLinha(linha as unknown as LinhaDeReenvioArea));
    }
    aoProgresso?.({ gravados: marcadas.length, total: linhas.length });
    // Antes do último lote: o ecrã pinta o progresso e o aparelho respira.
    if (indice < lotes.length - 1) await cederAoEcra();
  }

  return marcadas;
};

/**
 * UMA passagem de leitura do reenvio da área do inventário.
 *
 * Classifica cada linha, conta os motivos e separa as que precisam de ser
 * marcadas — **sem escrever nada** e sem chamar a fila. A escrita é feita por
 * quem chama (`reenviarAreasGravadas`), de forma explícita, como no reenvio dos
 * locais encontrados: a leitura fica provável e o ecrã pode mostrá-la sem
 * mexer no aparelho.
 */
export const prepararMarcacaoDoReenvioArea = async (
  sessao: SessaoDeReenvio
): Promise<PreparacaoDoReenvioArea> => {
  const preparacao: PreparacaoDoReenvioArea = {
    resumo: { entra: 0, semArea: 0, outro: 0 },
    alvos: new Set<string>(),
    jaPendentes: new Set<string>(),
    paraMarcar: []
  };

  await db.local_assets.each((linha) => {
    const registo = linha as unknown as Record<string, unknown>;
    const motivo = classificarReenvioArea(registo as LinhaDeReenvioArea, sessao);
    preparacao.resumo[motivo] += 1;
    if (motivo !== 'entra') return;

    const chave = chaveDaLinha(registo as LinhaDeReenvioArea);
    preparacao.alvos.add(chave);
    if (Number(registo._is_synced) === 0) {
      preparacao.jaPendentes.add(chave);
      return;
    }
    preparacao.paraMarcar.push({ ...registo, ...marcarPendenteLocal() });
  });

  return preparacao;
};

/**
 * REENVIO ÚNICO DA ÁREA GRAVADA NO APARELHO
 * ============================================================================
 * `area_id` nasceu sem backfill e o envio só leva `_is_synced = 0`: os ativos já
 * sincronizados antes da coluna existir nunca voltariam a subir, e a nuvem
 * seguiria a mostrar a área em branco em tudo o que foi inventariado.
 *
 * A acção marca como pendente só o que tem área no contrato/filial da sessão
 * (`utils/reenvioArea`), chama a fila normal — é ela que monta o payload com
 * `area_id`, respeita conflito e recuo, e volta a marcar como sincronizado cada
 * registo aceite — e conta o que sobrou. Se a fila não chegar a tentar nada
 * (portão fechado, offline, sem sessão na nuvem, importação a correr, tudo em
 * recuo), desfaz a marcação: um reenvio que não correu não pode deixar 12 mil
 * ativos pintados de «Pendente Nuvem».
 */
export const reenviarAreasGravadas = async (
  aoProgresso?: (progresso: ProgressoDaMarcacao) => void
): Promise<ResultadoReenvioArea> => {
  const user = getUserFromLocalStorage();
  const rawTenant = user ? resolveTenantId(user) : null;
  const rawFilial = readActiveFilial();

  if (!user || isStringInvalid(rawTenant) || isStringInvalid(rawFilial)) {
    return {
      alvos: 0,
      restantes: 0,
      devolvidos: 0,
      erro: 'Sessão sem contrato/filial: entre de novo para reenviar a área gravada.'
    };
  }

  const sessao: SessaoDeReenvio = {
    tenantid: String(rawTenant).trim().toUpperCase(),
    filial: String(rawFilial).trim()
  };

  const { resumo, alvos, jaPendentes, paraMarcar } =
    await prepararMarcacaoDoReenvioArea(sessao);

  if (alvos.size === 0) {
    return { alvos: 0, restantes: 0, devolvidos: 0, fora: resumo.outro };
  }

  /** Devolve a «sincronizado» quem foi marcado e ainda não era pendente. */
  const desfazer = async (chaves: Iterable<string>): Promise<number> => {
    const devolver = new Set(Array.from(chaves).filter((chave) => !jaPendentes.has(chave)));
    if (devolver.size === 0) return 0;
    await db.local_assets
      .filter((linha) => {
        const registo = linha as unknown as LinhaDeReenvioArea;
        return deveReenviarArea(registo, sessao) && devolver.has(chaveDaLinha(registo));
      })
      .modify((linha) => {
        (linha as unknown as Record<string, unknown>)._is_synced = 1;
      });
    return devolver.size;
  };

  // A pendência é da COLUNA nova, não de um toque do operador: `_lastUpdated`
  // fica como está. Só as linhas que mudam de estado são escritas, em lotes
  // pequenos: 12 mil linhas de uma vez pesavam o aparelho e não mostravam nada.
  if (paraMarcar.length > 0) {
    let marcadas: string[] = [];
    try {
      marcadas = await marcarPendentesEmLotes(paraMarcar, aoProgresso);
    } catch (error) {
      // Um lote a meio deixaria o aparelho pintado de «Pendente Nuvem» sem
      // envio nenhum: desfaz-se o que já foi gravado e diz-se o que falhou.
      const devolvidos = await desfazer(marcadas);
      const restantes = await contarPendentesDoReenvio(alvos);
      return {
        alvos: alvos.size,
        restantes,
        devolvidos,
        fora: resumo.outro,
        erro: `Falha ao marcar o reenvio da área: ${
          error instanceof Error ? error.message : String(error)
        }`
      };
    }
  }

  const resultado = await processDataSyncQueue();

  let devolvidos = 0;
  if (!cicloTentouEnviar(resultado)) {
    devolvidos = await desfazer(alvos);
  }

  const restantes = await contarPendentesDoReenvio(alvos);

  return {
    alvos: alvos.size,
    restantes,
    devolvidos,
    fora: resumo.outro,
    erro: resultado.error
  };
};

/**
 * Adiciona uma foto à fila de sincronização offline
 */
export const addToSyncQueue = async (assetId: string, photoBlob: Blob, tenantid: string): Promise<string> => {
  const id = generateUUID();
  const item: SyncQueueItem = {
    id,
    assetId,
    tenantid,
    photoBlob,
    timestamp: Date.now(),
    attempts: 0
  };

  await photoQueueStore.setItem(id, item);
  
  if (navigator.onLine) {
    processSyncQueue().catch(console.error);
  }

  return id;
};

/**
 * Retorna todos os itens pendentes na fila
 */
export const getPendingSyncItems = async (): Promise<SyncQueueItem[]> => {
  const items: SyncQueueItem[] = [];
  await photoQueueStore.iterate((value: SyncQueueItem) => {
    items.push(value);
  });
  return items.sort((a, b) => a.timestamp - b.timestamp);
};

/**
 * Lista a fila de fotos SEM o blob: o relatório precisa do motivo da recusa
 * (erro, tentativas, última tentativa), não da imagem.
 *
 * Ler com `getPendingSyncItems` traria dezenas de blobs para a memória do
 * telemóvel. Aqui cada item é lido e o blob é descartado logo a seguir.
 */
export interface FotoDaFila {
  id: string;
  assetId: string;
  tenantid: string;
  timestamp: number;
  attempts: number;
  lastAttempt?: number;
  error?: string;
}

export const listarFotosDaFila = async (): Promise<FotoDaFila[]> => {
  // Lê pelas CHAVES, como o selo do cabeçalho (`keys()`). O `iterate` lia cada
  // valor inteiro (com o blob da foto): no telemóvel essa leitura devolvia zero
  // itens sem erro e o relatório dizia «nada para exportar» com «10 pendentes»
  // no selo. Pelas chaves a contagem é sempre a mesma do selo; um item que não
  // abre entra na lista na mesma, com o motivo.
  const chaves = await photoQueueStore.keys();
  const fotos: FotoDaFila[] = [];
  for (const chave of chaves) {
    try {
      const valor = await photoQueueStore.getItem<SyncQueueItem>(chave);
      if (!valor) {
        fotos.push({
          id: chave,
          assetId: '',
          tenantid: '',
          timestamp: 0,
          attempts: 0,
          error: 'item na fila sem conteúdo legível'
        });
        continue;
      }
      fotos.push({
        id: valor.id || chave,
        assetId: valor.assetId,
        tenantid: valor.tenantid,
        timestamp: valor.timestamp,
        attempts: valor.attempts,
        lastAttempt: valor.lastAttempt,
        error: valor.error
      });
    } catch (err) {
      // A foto continua na fila e no selo: o CSV tem de a mostrar.
      fotos.push({
        id: chave,
        assetId: '',
        tenantid: '',
        timestamp: 0,
        attempts: 0,
        error: `item na fila ilegível: ${err instanceof Error ? err.message : String(err)}`
      });
    }
  }
  return fotos.sort((a, b) => a.timestamp - b.timestamp);
};

/**
 * Retorna o número de itens pendentes na fila
 */
export const getSyncQueueLength = async (): Promise<number> => {
  return await photoQueueStore.length();
};

/**
 * Remove um item específico da fila
 */
export const removeItemFromQueue = async (id: string): Promise<void> => {
  await photoQueueStore.removeItem(id);
};

/**
 * Limpa a fila
 */
export const clearSyncQueue = async (): Promise<void> => {
  await photoQueueStore.clear();
};

/**
 * Processa a fila de sincronização de fotos (alias para manter compatibilidade com componentes)
 */
export const processSyncQueue = async (): Promise<void> => {
  if (isSyncingLoopActive) {
    logger.warn(">>> [Sync Alias Guard] Concurrency prevented: a sync loop is already running.");
    return;
  }
  
  const safe = await checkHardwareSafety();
  if (!safe) {
    logger.warn(">>> [Sync Guard] Gravação física abortada preventivamente devido à bateria baixa (< 5%).");
    return;
  }

  isSyncingLoopActive = true;
  try {
    logger.info(">>> [Sync Alias] Starting sequential manual synchronization...");
    await syncService.processDataSyncQueue().catch(console.error);
    await photoSyncManager.processPhotoSyncQueue().catch(console.error);
    // F2: a trilha de auditoria sobe depois do que ela descreve (o registo só
    // pode ser enviado quando o ativo que ele conta já foi aceite).
    await enviarFilaAuditoria().catch(console.error);
  } finally {
    isSyncingLoopActive = false;
  }
};

/**
 * Executa de forma exposta a sincronização resilient de fotos das filas
 */
export const processPhotoSyncQueue = async (): Promise<{ success: boolean; uploadCount: number; failedCount: number }> => {
  if (isSyncingLoopActive) return { success: false, uploadCount: 0, failedCount: 0 };
  
  const safe = await checkHardwareSafety();
  if (!safe) {
    logger.warn(">>> [Sync Guard] Gravação física abortada preventivamente devido à bateria baixa (< 5%).");
    return { success: false, uploadCount: 0, failedCount: 0 };
  }

  isSyncingLoopActive = true;
  try {
    return await photoSyncManager.processPhotoSyncQueue();
  } finally {
    isSyncingLoopActive = false;
  }
};

const scheduleNextCycle = () => {
  let nextDelay = 30000; // 30 segundos padrão
  if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
    nextDelay = 300000; // 5 minutos de resguardo para poupar bateria
    logger.error(`>>> [Sync Loop SRE] Sistema em avaria severa cumulativa. Backoff de segurança (5 minutos) ativado.`);
  }
  setTimeout(runSyncLoopCycle, nextDelay);
};

const runSyncLoopCycle = async () => {
  if (!canPushToCloud()) {
    scheduleNextCycle();
    return;
  }
  if (isSyncingLoopActive) return;
  
  const safe = await checkHardwareSafety();
  if (!safe) {
    scheduleNextCycle();
    return;
  }

  // Barreira de guarda para evitar loops infinitos de sincronização antes do operador estar logado
  const user = getUserFromLocalStorage();
  const rawFilial = readActiveFilial();
  if (!user || isStringInvalid(rawFilial)) {
    // Retorna silenciosamente e agenda o próximo ciclo sem incrementar falhas
    scheduleNextCycle();
    return;
  }

  isSyncingLoopActive = true;
  
  let hasFailure = false;
  
  try {
    if (navigator.onLine) {
      logger.info(">>> [Sync Loop] Ativando ciclo sequencial de sincronização SRE...");
      
      if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
        logger.warn(`>>> [Sync Loop Guard] Limite de falhas consecutivas atingido (${consecutiveFailures}/${MAX_CONSECUTIVE_FAILURES}). Prorrogando ciclo para poupar bateria.`);
        hasFailure = true;
        return;
      }

      await syncService.processDataSyncQueue().catch(err => {
        logger.error(">>> [Sync Loop] Falha no ciclo de sincronização de dados:", err);
        hasFailure = true;
      });
      await photoSyncManager.processPhotoSyncQueue().catch(err => {
        logger.error(">>> [Sync Loop] Falha no ciclo de sincronização de fotos:", err);
        hasFailure = true;
      });
      await processCampaignSyncQueue().catch(err => {
        logger.error(">>> [Sync Loop] Falha no ciclo de sincronização de campanhas:", err);
        hasFailure = true;
      });
      // F2: a trilha local é durável e sobe em lotes idempotentes. Uma falha
      // daqui NÃO entra no backoff: a trilha não é o dado operacional, e os
      // eventos ficam carimbados na fila para o próximo ciclo.
      await enviarFilaAuditoria().catch(err => {
        logger.error(">>> [Sync Loop] Falha na fila da trilha de auditoria:", err);
      });
    }
  } catch (err) {
    logger.error(">>> [Sync Loop] Erro fatal no ciclo de sincronização geral:", err);
    hasFailure = true;
  } finally {
    isSyncingLoopActive = false;
    
    if (hasFailure) {
      consecutiveFailures++;
    } else {
      consecutiveFailures = 0;
    }

    scheduleNextCycle();
  }
};

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => {
    // Evita loop infinito e executa somente se não estiver ativo no momento
    if (!isSyncingLoopActive) {
      consecutiveFailures = 0;
      runSyncLoopCycle().catch(console.error);
    }
  });

  // Agenda a primeira execução com delay estratégico após inicialização da WebView
  setTimeout(runSyncLoopCycle, 10000);
}

export const syncService = new Proxy(_syncService, {
  get(target, prop, receiver) {
    const value = Reflect.get(target, prop, receiver);
    if (typeof value === 'function') {
      return (value as (...args: unknown[]) => unknown).bind(target);
    }
    return value;
  }
});

/**
 * Resultado da recuperação do local encontrado a partir da trilha.
 *
 * `recuperados` são os ativos que voltaram a ter local; `comLocal` são os que
 * já o tinham (não foram tocados); `semProva` são os que ficaram sem ele e sem
 * prova na trilha — esses só se refazem a contar do zero.
 */
export type ResultadoRecuperacaoDeLocais = {
  recuperados: number;
  comLocal: number;
  semProva: number;
  erro?: string;
};

/**
 * RECUPERA O «LOCAL ONDE FOI ENCONTRADO» A PARTIR DA TRILHA DO APARELHO
 * ============================================================================
 * Uma correção anterior fez a carga da base reescrever os ativos sem
 * `_localMaster` (mapeamento do lote) e o lote/conciliação reescrevê-lo com o
 * endereço da base. O campo saiu do aparelho, mas a conferência que o gravou
 * deixou prova no registo de auditoria local (`db.audit_logs.new_data`, escrito
 * por `localDb.assets.update`) — este é o único lugar onde ela ficou.
 *
 * A recuperação é só deste contrato (o muro multi-tenant da sessão), não toca
 * em quem já tem local, não inventa endereço nenhum e NÃO envia nada: grava no
 * Dexie como o lote grava (`bulkInsertAssetsOfflineFirst`), preservando o
 * `_is_synced` de cada linha. O envio para a nuvem continua a ser decisão de
 * quem toca em «Sincronizar Agora» (e a coluna `local_master` leva o valor).
 */
export const recuperarLocaisEncontradosDoHistorico = async (): Promise<ResultadoRecuperacaoDeLocais> => {
  const user = getUserFromLocalStorage();
  const rawTenant = user ? resolveTenantId(user) : null;
  const tenant = String(rawTenant ?? '').trim().toUpperCase();

  if (!tenant) {
    return {
      recuperados: 0,
      comLocal: 0,
      semProva: 0,
      erro: 'Sessão sem contrato: entre de novo para recuperar o local encontrado.'
    };
  }

  const trilha = (await db.audit_logs.toArray()) as unknown as LinhaDeAuditoria[];
  const locais = locaisDoHistorico(trilha);

  const ativos = (await db.local_assets.toArray()).filter(
    (linha) => String(linha.tenantid || '').trim().toUpperCase() === tenant
  ) as unknown as Array<Record<string, unknown>>;

  const { atualizacoes, comLocal, semProva } = planearRecuperacaoDeLocais(locais, ativos);

  if (atualizacoes.length === 0) {
    return {
      recuperados: 0,
      comLocal,
      semProva,
      erro: locais.length === 0
        ? 'A trilha deste aparelho não tem nenhum local encontrado gravado.'
        : undefined
    };
  }

  // Grava com o MESMO mapeamento do lote (sem forçar o selo): as linhas que
  // já estavam sincronizadas continuam sincronizadas — isto é um restauro da
  // ficha, não uma alteração do operador.
  await sqliteService.bulkInsertAssetsOfflineFirst(
    atualizacoes.map(({ ativo, local }) => ({ ...ativo, _localMaster: local }))
  );

  logger.info(
    `>>> [Recuperação] ${atualizacoes.length} ativo(s) voltaram a ter o local encontrado ` +
    `(trilha: ${locais.length}, já tinham: ${comLocal}, sem prova: ${semProva}).`
  );

  return { recuperados: atualizacoes.length, comLocal, semProva };
};

export default syncService;
