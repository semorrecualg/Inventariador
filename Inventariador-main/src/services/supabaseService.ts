
import { createClient } from '@supabase/supabase-js';
import { Capacitor } from '@capacitor/core';
import { Asset, InventoryState, User, UserRole, InventoryCampaign, CampaignStatus, UnitConfig, AuditLogEntry, CampaignSnapshot, DatabaseMode } from '../types';
import { getAppBaseUrl } from '../utils/urlUtils';
import { urlDeRecuperacao } from '../utils/recoveryLink';
import { sanitizeForSupabase } from './utils';
import { localDb, toReactAsset } from './localDbService';
import { sqliteService, db } from './sqliteService';
import { compressImage } from '../utils/imageUtils';
import { logger } from '../utils/logger';
import { registarRecusaDeEnvio } from '../utils/diarioDeBordo';
import { textoDoDetails } from '../utils/auditDetails';
import { descreverErroNuvem } from '../utils/erroNuvem';
import { recordPerf, recordPerfSample, startPerf } from '../utils/perfMetrics';
import { resolveTenantId, readLocalTenantId, readSessionTenantId } from '../utils/tenantUtils';
import { hasRealAnchor } from '../utils/gpsAnchors';
import { lerAncorasPendentes, registarAncoraPendente, removerAncoraPendente } from '../utils/ancoraPendente';
import { isRevokedAnchor } from '../utils/revokedAnchors';
import { isConferido } from '../utils/conferencia';
import { valorDeAquisicao } from '../utils/valorAquisicao';
import { comContaContabilNormalizada } from '../utils/contaContabil';
import { assetGpsPair, assetGpsColumns, camposGpsDaNuvem } from '../utils/assetGps';
import { areaDaNuvem, assetAreaColumns, assetLocalColumns, localMasterDaNuvem } from '../utils/assetAddress';
import { avisarColunaEmFalta } from '../utils/avisoAreaNaNuvem';
import { resolveCanonicalUnitAnchor } from '../utils/unitAnchorPriority';
import { buildUnitConfigRowPayload } from '../utils/unitConfigPayload';
import { buildUnitFlags, mergeUnitFlags } from '../utils/unitConfigFlags';
import { isAdminEmail } from '../utils/authUtils';
import { clearPersistedSession } from '../utils/sessionPersistence';
import { pullDedupKey } from '../utils/syncDedup';
import { comTecto, TempoEsgotadoError } from '../utils/comTecto';
import { classificarSessao, flagsDeAuthDoCliente, MENSAGEM_SESSAO_AUSENTE, mensagemDeRecusa42501, type EstadoSessaoNuvem } from '../utils/sessaoNuvem';
import { classificarAparelho, type AparelhoInscrito, type EstadoAparelho } from '../utils/aparelhoSincronismo';
import { matchUnitKeys, normalizeKey } from '../utils/schema';
import { advanceSyncCheckpoint, computeMaxUpdatedAt } from '../utils/syncCheckpoint';
import { assetUuid } from './uuidV5';
import { sanitizeAssetKey } from '../utils/assetKey';
import { normalizeFlag } from '../utils/normalize';
import { normalizeUnitNames } from '../utils/unitContextUtils';
import { photoStoragePath } from '../utils/photoStoragePath';
import {
  BaseGenerationBlockedError,
  avaliarGeracaoBase,
  gravarSeloBase,
  lerSeloBase,
  mensagemGeracaoAntiga,
  normalizarGeracao,
  type BaseGeneration,
  type BaseGenerationVerdict
} from '../utils/baseGeneration';
import {
  checkCloudPushGuard,
  findIdentityConflicts,
  formatCloudPushIdentityConflicts,
  formatIdentityCopiesNotice,
  CloudPushBlockedError
} from '../utils/cloudPushGuard';
import type { DedupRow } from '../utils/dedupAssets';
import { assertCampaignHasNoAuditWork, assertNoOpenCampaign, CampaignGovernanceError, requireCampaignFilial } from '../utils/campaignGuard';

export class SupabaseNetworkException extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SupabaseNetworkException';
  }
}

export class SupabaseBatteryException extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SupabaseBatteryException';
  }
}

export class SupabaseAuthException extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SupabaseAuthException';
  }
}

/**
 * O envio foi recusado porque este aparelho não tem sessão do Supabase. Sem
 * token, o pedido chegaria como `anon` e o RLS responderia `42501 permission
 * denied for table assets` — um erro que parecia falta de GRANT.
 */
export class SessaoNuvemAusenteError extends Error {
  constructor(message: string = MENSAGEM_SESSAO_AUSENTE) {
    super(message);
    this.name = 'SessaoNuvemAusenteError';
  }
}

/**
 * O `PostgrestError` do supabase-js NÃO é uma instância de `Error`, portanto
 * `String(err)` devolvia `[object Object]` e escondia a causa real (código,
 * detalhe e dica do Postgres).
 */
const describeSupabaseError = (err: unknown): string => {
  if (!err) return 'erro desconhecido';
  if (err instanceof Error) return err.message;
  const e = err as { code?: string; message?: string; details?: string; hint?: string };
  const parts = [
    e.code ? `[${e.code}]` : '',
    e.message || '',
    e.details ? `detalhe: ${e.details}` : '',
    e.hint ? `dica: ${e.hint}` : ''
  ].filter(Boolean);
  if (parts.length > 0) return parts.join(' · ');
  try {
    return JSON.stringify(err);
  } catch {
    return 'erro sem detalhe legível';
  }
};

export interface ProvisionResult {
  user?: unknown;
  success?: boolean;
  existing?: boolean;
}

// ALERTA: Se os Secrets (VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY) estiverem presentes na build do GitHub,
// o modo de nuvem com Supabase Auth deve assumir a soberania do fluxo imediatamente.
// As credenciais são lidas do ambiente (API Keys). Se ausentes, caem para placeholders inofensivos.
// Normalização defensiva: valores vindos de secrets/env podem trazer espaços,
// aspas acidentais ou vir sem o esquema ("projeto.supabase.co"). Sem isto, um
// valor inválido chega ao createClient, que lança "Invalid supabaseUrl" no load
// do módulo e derruba a aplicação inteira (error boundary "OPS! ALGO DEU ERRADO").
const sanitizeCredential = (value: unknown): string =>
  typeof value === 'string' ? value.trim().replace(/^["']|["']$/g, '').trim() : '';

const normalizeSupabaseUrl = (value: string): string => {
  if (!value) return '';
  const candidate = /^https?:\/\//i.test(value) ? value : `https://${value}`;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    if (!parsed.hostname.includes('.')) return '';
    // Secrets às vezes chegam com o caminho da API (`.../rest/v1`). O supabase-js
    // já acrescenta `/rest/v1` a cada chamada, logo esse caminho produzia
    // `.../rest/v1/rest/v1/assets` (PGRST125) e TODAS as chamadas à nuvem
    // falhavam — o app caía para base local vazia e mostrava "Primeira Carga".
    const cleanPath = parsed.pathname.replace(/\/+$/, '').replace(/\/rest\/v1$/i, '').replace(/\/+$/, '');
    return `${parsed.origin}${cleanPath}`;
  } catch {
    return '';
  }
};

const rawSupabaseUrl = normalizeSupabaseUrl(sanitizeCredential(import.meta.env.VITE_SUPABASE_URL));
const rawSupabaseAnonKey = sanitizeCredential(import.meta.env.VITE_SUPABASE_ANON_KEY);
// SUPABASE_PLUS ativa automaticamente quando as credenciais estão presentes
// (VITE_SUPABASE_URL + VITE_SUPABASE_ANON_KEY via API Keys). Sem chaves → INTERNAL
// (offline-first preservado). `SUPABASE_PLUS` habilita a nuvem com o schema
// multi-tenant padronizado (`tenantid` + `filial`) — ver docs/ARCHITECTURE.md §10/§14.
// Credenciais NUNCA hard-codadas no código-fonte: lidas de VITE_SUPABASE_URL /
// VITE_SUPABASE_ANON_KEY (API Keys / env). Um valor presente mas inutilizável
// (URL não http/https) conta como ausente: o build cai para INTERNAL em vez de
// rebentar no arranque do APK.
export const isInternalMode = !(rawSupabaseUrl && rawSupabaseAnonKey);

const supabaseUrl = rawSupabaseUrl || 'https://placeholder-project.supabase.co';
const supabaseAnonKey = rawSupabaseAnonKey || 'placeholder-anon-key';

// Limpeza robusta do schema para evitar caracteres como [ ] vindos de logs ou envs
const supabaseSchema = (import.meta.env.VITE_SUPABASE_SCHEMA || 'public').replace(/[[]\]/g, '').trim();

// Initialize client only if credentials exist to prevent crash
// Blindagem Dinâmica: O modo é verificado em tempo real para evitar chamadas fantasmas
export const getDatabaseMode = () => {
  if (isInternalMode) return 'INTERNAL';
  return localStorage.getItem('app_database_mode') || 'SUPABASE';
};

/**
 * Sessão com nuvem? `INTERNAL` e `INTERNAL_PLUS` são base local; `SUPABASE` e
 * `SUPABASE_PLUS` falam com o Supabase. Uma comparação a `'SUPABASE'` exacto
 * tratava `SUPABASE_PLUS` como offline.
 */
export const isOnlineDatabaseMode = (mode?: string | null): boolean =>
  !String(mode ?? getDatabaseMode()).startsWith('INTERNAL');

/**
 * Modo inicial do app (App e uiStore). Regra única:
 * - `INTERNAL` quando o build não tem credenciais ou o modo INTERNAL está gravado;
 * - `SUPABASE_PLUS` em memória quando há credenciais (é o valor que o App já usava
 *   e que `databaseMode.startsWith('SUPABASE')` aceita).
 */
export const getInitialDatabaseMode = (): DatabaseMode =>
  (getDatabaseMode() === 'INTERNAL' ? DatabaseMode.INTERNAL : DatabaseMode.SUPABASE_PLUS);

// Teste de conexão expandido (REST e AUTH) - Removido auto-run para evitar loops em modo offline
export const testSupabaseConnection = async () => {
  if (getDatabaseMode() === 'INTERNAL') return false;
  if (!rawSupabaseUrl || !rawSupabaseAnonKey) return false;
  
  try {
    const restTest = await fetch(`${supabaseUrl}/rest/v1/`, { headers: { 'apikey': supabaseAnonKey } });
    logger.info(`%c[Supabase] Conectividade REST: ${restTest.status === 200 ? 'OK' : 'ERRO ' + restTest.status}`, restTest.status === 200 ? "color: #3ecf8e;" : "color: #ef4444;");
    
    const authTest = await fetch(`${supabaseUrl}/auth/v1/health`, { headers: { 'apikey': supabaseAnonKey } });
    logger.info(`%c[Supabase] Conectividade AUTH: ${authTest.status === 200 ? 'OK' : 'ERRO ' + authTest.status}`, authTest.status === 200 ? "color: #3ecf8e;" : "color: #ef4444;");
    return true;
  } catch (err) {
    logger.error('[Supabase] Falha crítica de conectividade:', err);
    return false;
  }
};

if (rawSupabaseUrl && rawSupabaseAnonKey) {
  const currentMode = getDatabaseMode();
  if (currentMode !== 'INTERNAL') {
    logger.info(`%c[Supabase] Conectado ao Ambiente: ${import.meta.env.VITE_ENVIRONMENT || 'development'}`, "color: #3ecf8e; font-weight: bold;");
    logger.info(`%c[Supabase] URL: ${supabaseUrl}`, "color: #3ecf8e;");
    logger.info(`%c[Supabase] Schema: [${supabaseSchema}]`, "color: #3ecf8e;");
  } else {
    logger.info(`%c[Supabase] Modo INTERNO detectado. Conexões com a nuvem suspensas para economia de dados e estabilidade.`, "color: #f59e0b; font-weight: bold;");
  }
}

// O cliente Supabase é inicializado com persistência desativada se estivermos em modo interno no momento do load
// No entanto, as funções individuais fazem a blindagem em tempo real

/* eslint-disable @typescript-eslint/no-explicit-any */

interface InterceptResult {
  valid: boolean;
  reason?: string;
  data?: any;
}

const infrastructureTables = ['tenants', 'filial', 'camposAlterados', 'inventory_config', 'unit_gps_data', 'unit_configs'];

const mapColumnName = (col: string, tableName?: string): string => {
  if (!col || typeof col !== 'string' || col.trim() === '') {
    logger.warn(`[Supabase Interceptor] Aviso: Tentativa de mapear coluna vazia na tabela '${tableName}'. Retornando parâmetro intacto para evitar erro PGRST204.`);
    return col;
  }
  
  if (tableName === 'assets' || tableName === 'assets_analytics') {
    const lowA = col.toLowerCase().trim();
    if (lowA === '_unitid' || lowA === 'unit_id' || lowA === 'unitid') {
      return 'filial';
    }
    return col;
  }

  let lower = col.toLowerCase().trim();
  if (lower.startsWith('"') && lower.endsWith('"')) {
    lower = lower.substring(1, lower.length - 1);
  }
  
  if (tableName === 'user_permissions') {
    if (lower === 'tenantid' || lower === 'tenantid' || lower === 'tenantid') {
      return 'tenantid';
    }
    // Migração scripts/migrate-unitid-supabase.sql: user_permissions agora usa 'filial'
    // (coluna legada _unitid foi removida do banco).
    if (lower === 'unitid' || lower === 'unit_id' || lower === '_unitid' || lower === 'filial') {
      return 'filial';
    }
    return col;
  }

  if (tableName === 'inventory_config') {
    if (lower === 'tenantid' || lower === 'tenantid' || lower === 'tenantid') {
      return 'tenantid';
    }
    if (lower === 'unitid' || lower === 'unit_id' || lower === '_unitid' || lower === 'filial') {
      return 'filial';
    }
    return col;
  }

  if (lower === 'tenantid' || lower === 'tenantid' || lower === 'tenantid') {
    return 'tenantid';
  }
  if (lower === '_unitid' || lower === 'unit_id' || lower === 'unitid') {
    return 'filial';
  }
  if (lower === '_camposalterados' || lower === 'camposalterados') {
    return 'camposAlterados';
  }
  return col;
};

const mapPayloadKeysAndValidate = (payload: any, tableName: string): InterceptResult => {
  if (payload === undefined || payload === null) {
    return { valid: true, data: payload };
  }

  if (tableName === 'user_permissions' || tableName === 'assets_analytics') {
    return { valid: true, data: payload };
  }

  if (tableName === 'inventory_config') {
    const isArray = Array.isArray(payload);
    const items = isArray ? [...payload] : [payload];
    const mapped = items.map(item => {
      if (typeof item !== 'object' || item === null) return item;
      const copy = { ...item };
      for (const key of Object.keys(copy)) {
        if (copy[key] === undefined) {
          delete copy[key];
        }
      }
      return copy;
    });
    return { valid: true, data: isArray ? mapped : mapped[0] };
  }

  const isArray = Array.isArray(payload);
  const items = isArray ? [...payload] : [payload];

  for (const item of items) {
    if (typeof item !== 'object' || item === null) continue;
    
    const itemKeys = Object.keys(item);
    for (const key of itemKeys) {
      if (item[key] === undefined) {
        delete item[key];
        continue;
      }
      const val = item[key];
      // IF infrastructure table, ANY null or undefined is blocked
      if (val === undefined || val === null) {
        if (infrastructureTables.includes(tableName)) {
          return {
            valid: false,
            reason: `Campo '${key}' contém valor inválido (null ou undefined) para envio à nuvem na tabela de infraestrutura '${tableName}'`
          };
        }
      }
    }
  }

  const mapped = items.map(item => {
    if (typeof item !== 'object' || item === null) return item;
    const copy = { ...item };
    
    // Map tenant keys to the canonical 'tenantid'
    const tenantKeys = ['tenantid', 'tenant_id', '_tenantid', 'tenantId'];
    for (const k of tenantKeys) {
      if (k in copy) {
        if (copy.tenantid === undefined) {
          copy.tenantid = copy[k];
        }
        if (k !== 'tenantid') {
          delete copy[k];
        }
      }
    }

    // Map unit/filial keys to filial
    const unitKeys = ['_unitid', 'unit_id', 'unitid'];
    for (const k of unitKeys) {
      if (k in copy) {
        if (copy.filial === undefined) {
          copy.filial = copy[k];
        }
        delete copy[k];
      }
    }

    // Map camposAlterados
    const caKeys = ['_camposAlterados', 'campos_alterados', 'camposalterados'];
    for (const k of caKeys) {
      if (k in copy) {
        if (copy.camposAlterados === undefined) {
          copy.camposAlterados = copy[k];
        }
        delete copy[k];
      }
    }

    // Remove any undefined fields for any table
    for (const key of Object.keys(copy)) {
      if (copy[key] === undefined) {
        delete copy[key];
      }
    }

    return copy;
  });

  return {
    valid: true,
    data: isArray ? mapped : mapped[0]
  };
};

function createSupabaseInterceptor(originalClient: any) {
  if (!originalClient) return originalClient;

  const createBuilderProxy = (builderPromise: any, tableName: string): any => {
    return new Proxy(builderPromise, {
      get(target, prop, receiver) {
        const val = Reflect.get(target, prop, receiver);

        if (typeof val === 'function') {
          return function (...args: any[]) {
            // 1. Intercept Mutation Methods
            if (prop === 'insert' || prop === 'update' || prop === 'upsert') {
              const payload = args[0];
              const check = mapPayloadKeysAndValidate(payload, tableName);
              
              if (!check.valid) {
                logger.error(`>>> [Supabase Interceptor] Bloqueado preventivamente na tabela '${tableName}':`, check.reason);
                return Promise.resolve({
                  data: null,
                  error: {
                    message: `Requisição abortada preventivamente: ${check.reason}`,
                    code: 'PREVENTED_ABORT_400',
                    details: 'Blindagem do v2.6 impediu o envio de campos nulos ou indefinidos de infraestrutura.'
                  }
                });
              }
              // Replace payload with sanitized/mapped payload
              args[0] = check.data;
            }

            // 2. Intercept Filter Methods
            if (prop === 'eq' || prop === 'neq' || prop === 'like' || prop === 'ilike' || prop === 'gt' || prop === 'lt' || prop === 'gte' || prop === 'lte') {
              if (args[0] && typeof args[0] === 'string') {
                args[0] = mapColumnName(args[0], tableName);
              }
              if (args[1] === undefined || args[1] === null) {
                logger.error(`>>> [Supabase Interceptor] Bloqueado filtro eq/in com nulo para a coluna '${args[0]}' na tabela '${tableName}'.`);
                return Promise.resolve({
                  data: null,
                  error: {
                    message: `Filtro inválido para coluna '${args[0]}': valor é nulo ou indefinido`,
                    code: 'INVALID_FILTER_400',
                    details: 'O filtro de busca não pode conter valores nulos ou indefinidos.'
                  }
                });
              }
            }

            if (prop === 'in' || prop === 'containedBy') {
              if (args[0] && typeof args[0] === 'string') {
                args[0] = mapColumnName(args[0], tableName);
              }
              if (!args[1] || !Array.isArray(args[1]) || args[1].some(v => v === undefined || v === null)) {
                logger.error(`>>> [Supabase Interceptor] Bloqueado filtro 'in' inválido para a coluna '${args[0]}' na tabela '${tableName}'.`);
                return Promise.resolve({
                  data: null,
                  error: {
                    message: `Filtro IN inválido para coluna '${args[0]}'`,
                    code: 'INVALID_FILTER_400',
                    details: 'O array de filtro de busca está vazio ou contém valores nulos/indefinidos.'
                  }
                });
              }
            }

            const result = val.apply(target, args);
            if (result && typeof result === 'object' && (typeof result.then === 'function' || result.from)) {
              return createBuilderProxy(result, tableName);
            }
            return result;
          };
        }
        return val;
      }
    });
  };

  const interceptor = new Proxy(originalClient, {
    get(target, prop, receiver) {
      if (prop === 'from') {
        return function (tableName: string) {
          let targetTable = tableName;
          if (tableName === 'unit_gps_data') {
            targetTable = 'inventory_config';
          }
          const originalBuilder = originalClient.from(targetTable);
          return createBuilderProxy(originalBuilder, targetTable);
        };
      }
      return Reflect.get(target, prop, receiver);
    }
  });

  return interceptor;
}

// Blindagem de Instância (Failsafe Guard): Nunca exportamos nulo para evitar Cannot read properties of null (reading 'auth')
//
// As flags de autenticação NÃO dependem do modo de base: um cliente criado com
// `persistSession: false` (o que acontecia ao arrancar em BASE LOCAL) guardava o
// token da nuvem só em memória e o arranque/atualização seguinte ficava sem
// sessão — os pedidos chegavam como `anon` (42501). Ver utils/sessaoNuvem.
const authFlagsDoCliente = flagsDeAuthDoCliente({ temCredenciaisDoBuild: !isInternalMode });

const rawSupabase = createClient(supabaseUrl, supabaseAnonKey, {
  db: {
    schema: supabaseSchema
  },
  auth: authFlagsDoCliente
});

export const supabase = createSupabaseInterceptor(rawSupabase);

/* eslint-enable @typescript-eslint/no-explicit-any */

/**
 * SESSÃO DA NUVEM — há um token do Supabase neste aparelho?
 * ============================================================================
 * O app aceita sessões sem token (login pelo Dexie/Barreira Local, biometria e
 * os «fail-safe» de arranque que mantêm o utilizador na app quando a nuvem não
 * responde). Nesse estado o supabase-js envia só a `apikey`, o PostgREST trata
 * o pedido como `anon` e, com o RLS endurecido, `assets` responde
 * `42501 permission denied` — que era lido como falta de GRANT.
 *
 * A leitura é local (o `getSession` lê o storage) e tem tecto: a fila chama
 * isto uma vez por ciclo, no primeiro 42501, e nunca deixa a mensagem do cartão
 * depender de uma resposta pendurada. Falha para `indeterminado`, nunca para
 * uma excepção.
 */
/**
 * SESSÃO ABERTA SÓ PARA O ENVIO EM MASSA (BASE LOCAL)
 * ============================================================================
 * O envio em massa do Gestor de Base abre a sessão no cliente partilhado
 * (`estabelecerSessaoNuvem`). O supabase-js notifica todos os listeners com
 * `SIGNED_IN` — inclusive o `onAuthStateChange` do App, que pode reprocessar o
 * login, mudar o modo de base e disparar um pull.
 *
 * Enquanto esta marca estiver ativa, o App ignora os eventos de auth da nuvem.
 * O Gestor liga-a antes de abrir a sessão e desliga-a depois de a encerrar.
 */
let sessaoDeEnvioEmMassaAtiva = false;

export const marcarSessaoDeEnvioEmMassa = (ativa: boolean): void => {
  sessaoDeEnvioEmMassaAtiva = ativa;
};

export const isSessaoDeEnvioEmMassa = (): boolean => sessaoDeEnvioEmMassaAtiva;

/**
 * Encerra a sessão aberta só para o envio em massa e limpa a marca sempre —
 * mesmo se a saída da nuvem falhar ou ficar pendurada (tecto de 5 s).
 */
export const encerrarSessaoDeEnvioEmMassa = async (): Promise<void> => {
  try {
    const cliente = supabase as unknown as {
      auth?: { signOut?: () => Promise<unknown> };
    };
    if (typeof cliente?.auth?.signOut === 'function') {
      await comTecto(cliente.auth.signOut.call(cliente.auth), 5_000, 'saída da sessão do envio em massa');
    }
  } catch (err) {
    logger.warn('>>> [Supabase] Não foi possível encerrar a sessão do envio em massa:', err);
  } finally {
    marcarSessaoDeEnvioEmMassa(false);
  }
};

const SESSION_PROBE_TIMEOUT_MS = 2_000;

export const estadoDaSessaoNuvem = async (): Promise<EstadoSessaoNuvem> => {
  try {
    const cliente = supabase as unknown as {
      auth?: { getSession?: () => Promise<{ data?: { session?: { access_token?: string | null } | null } }> };
    };
    const getSession = cliente?.auth?.getSession;
    if (typeof getSession !== 'function') return 'indeterminado';
    const resultado = await comTecto(
      getSession.call(cliente.auth),
      SESSION_PROBE_TIMEOUT_MS,
      'sessão da nuvem'
    );
    return classificarSessao(resultado?.data?.session);
    // Nota: com as flags de `utils/sessaoNuvem.flagsDeAuthDoCliente` a sessão é
    // persistida mesmo em BASE LOCAL, por isso este resultado sobrevive ao
    // reinício da app e ao `getSession()` do arranque.
  } catch {
    return 'indeterminado';
  }
};

/**
 * ABRIR A SESSÃO DA NUVEM NO LOGIN LOCAL (Base Oficial, com rede)
 * ============================================================================
 * O login por credencial local (Dexie, «Barreira Local») autenticava sem token:
 * todos os pedidos seguintes chegavam ao PostgREST como `anon`. Em Base Oficial
 * com rede, a mesma credencial tem de abrir também a sessão do Supabase.
 *
 * Devolve `true` quando há sessão para o e-mail pedido no fim (já existente ou
 * acabada de criar). Falha para `false` sem lançar: o login local continua a
 * entrar (offline-first) e é o envio que recusa, com a ação certa
 * (`garantirSessaoNuvemParaEnvio`).
 */
const LOGIN_SESSION_TIMEOUT_MS = 15_000;

export const estabelecerSessaoNuvem = async (
  email: string,
  password?: string
): Promise<boolean> => {
  if (isInternalMode || !supabase) return false;
  if (typeof navigator !== 'undefined' && !navigator.onLine) return false;
  const alvo = String(email || '').trim().toLowerCase();
  if (!alvo) return false;

  const cliente = supabase as unknown as {
    auth?: {
      getSession?: () => Promise<{ data?: { session?: { access_token?: string | null; user?: { email?: string | null } | null } | null } }>;
      signInWithPassword?: (credenciais: { email: string; password: string }) => Promise<{
        data?: { session?: { access_token?: string | null } | null };
        error?: { message?: string } | null;
      }>;
    };
  };

  const authClient = cliente?.auth;
  const getSession = authClient?.getSession;
  const signInWithPassword = authClient?.signInWithPassword;
  if (!authClient || typeof getSession !== 'function') return false;

  try {
    // Já há sessão deste utilizador? Não vale a pena pedir outra ao GoTrue (e
    // um login repetido invalida refresh tokens de outro separador).
    const atual = await comTecto(
      getSession.call(authClient),
      3_000,
      'sessão actual'
    );
    const sessaoAtual = atual?.data?.session;
    if (
      sessaoAtual?.access_token &&
      String(sessaoAtual.user?.email || '').trim().toLowerCase() === alvo
    ) {
      return true;
    }

    if (!password || typeof signInWithPassword !== 'function') return false;
    const entrada = await comTecto(
      signInWithPassword.call(authClient, { email: alvo, password }),
      LOGIN_SESSION_TIMEOUT_MS,
      'entrada na nuvem'
    );
    if (entrada?.error) {
      logger.warn(
        `>>> [Supabase] Login local sem sessão da nuvem para ${alvo}: ${entrada.error.message || 'credencial recusada'}`
      );
      return false;
    }
    return Boolean(entrada?.data?.session?.access_token);
  } catch (err) {
    logger.warn('>>> [Supabase] Não foi possível abrir a sessão da nuvem no login local:', err);
    return false;
  }
};

/** Aviso único por episódio de sessão ausente (o ciclo tenta a cada 60 s). */
let lastSessaoAusenteNotice: string | null = null;

/**
 * PORTÃO DE SESSÃO DO ENVIO
 * ============================================================================
 * Recusa o envio quando o pedido iria chegar como `anon`, com o texto que diz o
 * que fazer. `indeterminado` (cliente stub, leitura sem resposta) deixa passar:
 * o portão não pode bloquear o envio por não conseguir perguntar.
 *
 * Sem isto, cada ativo do ciclo recebia um 42501 e o operador lia «permission
 * denied» como falta de permissão na nuvem (foi assim que o #236 abriu `assets`
 * a `anon`).
 */
const announceSessaoAusenteOnce = (): void => {
  if (lastSessaoAusenteNotice === MENSAGEM_SESSAO_AUSENTE) return;
  lastSessaoAusenteNotice = MENSAGEM_SESSAO_AUSENTE;
  logger.warn(`>>> [Supabase] ${MENSAGEM_SESSAO_AUSENTE}`);
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('gbr_cloud_push_blocked', {
      detail: { message: MENSAGEM_SESSAO_AUSENTE }
    }));
  }
};

export const garantirSessaoNuvemParaEnvio = async (): Promise<void> => {
  if (await estadoDaSessaoNuvem() !== 'ausente') return;
  announceSessaoAusenteOnce();
  throw new SessaoNuvemAusenteError();
};

/**
 * SESSÃO DO APARELHO — O SYNC NÃO PEDE SENHA
 * ============================================================================
 * O aparelho abre uma sessão anónima do Supabase (`signInAnonymously`) e fica
 * inscrito num contrato por um código de uso único. A partir daí o envio
 * automático usa esta sessão: o operador nunca escreve credenciais de nuvem.
 *
 * O RLS não é reaberto: a sessão é `authenticated` e só alcança o contrato da
 * inscrição (`get_tenantid()` → `sync_devices`, ver
 * `scripts/sync-aparelho-inscricao.sql`).
 *
 * Só corre em Base Oficial e com rede. Em Base Local a nuvem continua
 * hermética: não se cria identidade nenhuma.
 */
const DEVICE_SESSION_TIMEOUT_MS = 20_000;

export const garantirSessaoDoAparelho = async (): Promise<boolean> => {
  if (isInternalMode || !supabase) return false;
  if (!isOnlineDatabaseMode(getDatabaseMode())) return false;
  if (typeof navigator !== 'undefined' && !navigator.onLine) return false;
  if ((await estadoDaSessaoNuvem()) !== 'ausente') return true;

  const cliente = supabase as unknown as {
    auth?: {
      signInAnonymously?: () => Promise<{
        data?: { session?: { access_token?: string | null } | null };
        error?: { message?: string } | null;
      }>;
    };
  };
  const entrar = cliente?.auth?.signInAnonymously;
  if (typeof entrar !== 'function') return false;

  try {
    const resultado = await comTecto(
      entrar.call(cliente.auth as object),
      DEVICE_SESSION_TIMEOUT_MS,
      'sessão do aparelho'
    );
    if (resultado?.error) {
      logger.warn(
        `>>> [Supabase] Sessão do aparelho indisponível: ${resultado.error.message || 'sessões anónimas desligadas no projeto'}`
      );
      return false;
    }
    const aberta = Boolean(resultado?.data?.session?.access_token);
    if (aberta) {
      logger.info('>>> [Supabase] Sessão do aparelho aberta: o envio automático não pede senha.');
    }
    return aberta;
  } catch (err) {
    logger.warn('>>> [Supabase] Não foi possível abrir a sessão do aparelho:', err);
    return false;
  }
};

/** Linha do aparelho inscrito neste contrato (só leitura). */
export const lerAparelhoInscrito = async (): Promise<AparelhoInscrito | null> => {
  if (isInternalMode || !supabase) return null;
  const { data } = await supabase.auth.getSession();
  const user_id = data?.session?.user?.id;
  if (!user_id) return null;
  const { data: linha, error: erroLinha } = await supabase
    .from('sync_devices')
    .select('user_id, tenantid, filial, label, revoked, enrolled_at, last_seen_at')
    .eq('user_id', user_id)
    .maybeSingle();
  if (erroLinha) throw new Error(erroLinha.message);
  return (linha as AparelhoInscrito | null) ?? null;
};

/** Inscreve este aparelho no contrato do código. Uma vez por aparelho. */
export const inscreverAparelho = async (
  codigo: string,
  etiqueta?: string
): Promise<AparelhoInscrito> => {
  if (isInternalMode || !supabase) {
    throw new Error('Nuvem não configurada neste ambiente.');
  }
  const { data, error } = await supabase.rpc('claim_sync_device', {
    p_code: codigo,
    p_label: etiqueta ?? null
  });
  if (error) throw new Error(error.message);
  const linha = Array.isArray(data) ? data[0] : data;
  if (!linha) throw new Error('A inscrição não devolveu o aparelho.');
  return linha as AparelhoInscrito;
};

/** Estado do cartão de inscrição do Gestor de Base. */
export const estadoDoAparelho = async (): Promise<{
  estado: EstadoAparelho;
  aparelho: AparelhoInscrito | null;
  mensagem?: string;
}> => {
  if (isInternalMode || !supabase) {
    return { estado: 'indisponivel', aparelho: null };
  }
  if ((await estadoDaSessaoNuvem()) === 'ausente') {
    return { estado: 'sem-sessao', aparelho: null };
  }
  try {
    const aparelho = await lerAparelhoInscrito();
    return { estado: classificarAparelho(aparelho), aparelho };
  } catch (err) {
    const mensagem = err instanceof Error ? err.message : String(err);
    if (/42P01|PGRST20[25]|does not exist|schema cache/i.test(mensagem)) {
      return { estado: 'sem-tabela', aparelho: null, mensagem };
    }
    return { estado: 'indisponivel', aparelho: null, mensagem };
  }
};

/**
 * Realiza o logout completo do sistema, limpando sessões locais e da nuvem
 */
export const signOut = async () => {
  // O próximo arranque tem de pedir credenciais: apaga também a cópia com
  // prazo que mantém a sessão entre separadores.
  clearPersistedSession();

  if (supabase) {
    try {
      await supabase.auth.signOut();
    } catch (err) {
      logger.error('[Supabase] Erro ao deslogar da nuvem:', err);
    }
  }
  
  // Limpa o sessionStorage independente do sucesso do Supabase
  sessionStorage.removeItem('app_current_user');
  sessionStorage.clear();
  
// Recarrega para limpar o estado do React
  window.location.href = '/';
};

// Delegate pattern to resolve circular reference with syncService
let campaignSyncQueueDelegate: ((campaignId: string, action: 'DELETE' | 'UPDATE_STATUS', status?: unknown, closedBy?: string) => Promise<string>) | null = null;

export const registerCampaignSyncQueueDelegate = (
  delegate: (campaignId: string, action: 'DELETE' | 'UPDATE_STATUS', status?: unknown, closedBy?: string) => Promise<string>
) => {
  campaignSyncQueueDelegate = delegate;
};

// Função para gerar UUID v4 simples para uso local/offline
export const generateUUID = () => {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function(c) {
    const r = Math.random() * 16 | 0, v = c === 'x' ? r : (r & 0x3 | 0x8);
    return v.toString(16);
  });
};

/**
 * Registra um evento de auditoria manualmente
 */
export const logAuditEvent = async (entry: {
  user_email: string;
  action: string;
  table_name?: string;
  record_id?: string;
  old_data?: unknown;
  new_data?: unknown;
  details?: string;
  tenantid?: string;
  origin?: string;
}) => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  if (typeof window !== 'undefined' && (window as any).__isImportingBatch) {
    // Ignora silenciosamente durante a carga em lote para isolar o SQLite local
    return;
  }
  // A trilha local é o destino durável (F2): o evento é gravado SEMPRE no
  // Dexie — em Base Local e em Base Oficial — e sobe pela fila de
  // `services/auditoriaNuvem`, em lotes idempotentes (`client_event_id`).
  //
  // Antes, em Base Oficial, tentava-se um `insert` direto com timeout de 2 s:
  // uma falha de rede perdia o evento (só ficava no log técnico) e não havia
  // retry nem rasto de qual evento faltava.
  try {
    await localDb.auditLogs.add({
      ...entry,
      user: entry.user_email,
      timestamp: new Date().toISOString()
    } as AuditLogEntry);
    logger.info('>>> [Persistence] Log de auditoria salvo localmente (Dexie).');
  } catch (dexieErr) {
    logger.warn('>>> [Persistence] Falha ao salvar log no Dexie:', dexieErr);
  }
};

/**
 * Registra uma alteração específica de um ativo na tabela asset_logs
 */
export const logAssetChange = async (entry: {
  asset_id: string;
  user_email: string;
  action: 'CREATE' | 'UPDATE' | 'DELETE' | 'IMPAIRMENT_TEST';
  old_data?: unknown;
  new_data?: unknown;
  tenantid?: string;
}) => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  if (typeof window !== 'undefined' && (window as any).__isImportingBatch) {
    // Ignora silenciosamente durante a carga em lote para isolar o SQLite local
    return;
  }
  const isInternal = getDatabaseMode() === 'INTERNAL';

  // Se for modo interno, salva no Dexie
  if (isInternal) {
    try {
      await localDb.auditLogs.add({
        ...entry,
        user: entry.user_email,
        record_id: entry.asset_id,
        table_name: 'assets',
        timestamp: new Date().toISOString()
      } as AuditLogEntry);
      logger.info('>>> [Persistence] Log de ativo salvo localmente (Dexie).');
    } catch (dexieErr) {
      logger.warn('>>> [Persistence] Falha ao salvar log de ativo no Dexie:', dexieErr);
    }
    return;
  }

  if (!supabase) return;

  try {
    // Sanitiza dados para evitar erros de estrutura circular
    const sanitizedEntry = {
      ...entry,
      old_data: entry.old_data ? sanitizeForSupabase(entry.old_data) : undefined,
      new_data: entry.new_data ? sanitizeForSupabase(entry.new_data) : undefined,
      timestamp: new Date().toISOString()
    };

    const { error } = await supabase
      .from('asset_logs')
      .insert([sanitizedEntry]);

    if (error) {
      logger.warn('Erro ao registrar log de ativo:', error);
    }
  } catch (err) {
    logger.warn('Erro inesperado ao registrar log de ativo:', err);
  }
};

/**
 * Busca todas as localidades (legendas/metadados) do tenant
 */
export const getLocations = async (tenantid: string) => {
  if (getDatabaseMode() === 'INTERNAL') return [];
  if (!supabase) return [];
  
  try {
    const { data, error } = await supabase
      .from('locations')
      .select('*')
      .eq('tenantid', tenantid);
      
    if (error) {
      logger.error('Erro ao buscar localidades:', error);
      return [];
    }
    return data;
  } catch (err) {
    logger.error('Erro inesperado ao buscar localidades:', err);
    return [];
  }
};

/**
 * Salva ou atualiza uma localidade
 */
export const saveLocation = async (location: {
  name: string;
  description?: string;
  latitude?: number;
  longitude?: number;
  tenantid: string;
}) => {
  if (getDatabaseMode() === 'INTERNAL') return null;
  if (!supabase) return null;
  
  try {
    const { data, error } = await supabase
      .from('locations')
      .upsert([location], { onConflict: 'name, tenantid' })
      .select()
      .single();
      
    if (error) {
      logger.error('Erro ao salvar localidade:', error);
      throw error;
    }
    return data;
  } catch (err) {
    logger.error('Erro inesperado ao salvar localidade:', err);
    throw err;
  }
};

export const signUp = async (email: string, password: string, username: string, tenantid: string, role: string = 'ADMIN', name?: string, unitid?: string, units?: string[]) => {
  if (getDatabaseMode() === 'INTERNAL') throw new Error("Modo INTERNO não permite cadastro na nuvem.");
  if (!supabase) throw new Error("Supabase não configurado.");
  
  // 1. Cria o usuário no Supabase Auth
  logger.info(`[Supabase] Cadastrando usuário ${email} com tenant ${tenantid}...`);
  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: {
      data: {
        username,
        name: name || username,
        role,
        tenantid: tenantid,
        filial: unitid || '',
        units: units || (unitid ? [unitid] : []),
      },
    },
  });
  
  if (error) {
    logger.error('[Supabase] Erro no signUp:', error);
    if (error.message.includes('already registered')) {
      throw new Error('Este e-mail já está cadastrado. Tente fazer login ou recupere sua senha.');
    }
    if (error.message.includes('Database error saving new user')) {
      // Erro de backend: trigger de provisionamento em auth.users quebrado.
      // Diagnóstico/correção: docs/supabase_signup_500_diagnostico.sql
      throw new Error('O Supabase rejeitou o cadastro (500: trigger de provisionamento em auth.users). Execute docs/supabase_signup_500_diagnostico.sql no SQL Editor do Supabase para corrigir.');
    }
    throw error;
  }
  
  logger.info(`[Supabase] Usuário cadastrado com sucesso no Auth:`, data.user?.email);

  // 2. Cria o perfil na tabela user_permissions para garantir sincronia
  if (data.user) {
    logger.info(`[Supabase] Sincronizando perfil na tabela user_permissions para ${email}...`);
    const { error: permError } = await supabase
      .from('user_permissions')
      .upsert([{
        id: data.user.id, // Sincroniza com o ID do Auth
        email: email.toLowerCase(),
        username,
        name: name || username,
        role,
        is_admin: role === 'ADMIN' || role === 'MASTER',
        tenantid: tenantid,
        filial: unitid || '',
        units: units || (unitid ? [unitid] : []),
      }], { onConflict: 'email' });
      
    if (permError) {
      logger.error('[Supabase] Erro ao sincronizar perfil:', permError);
      logger.warn("Erro ao criar permissões, mas usuário foi criado no Auth:", permError);
    } else {
      logger.info(`[Supabase] Perfil sincronizado com sucesso para ${email}.`);
    }

    // 3. Log de Auditoria
    await logAuditEvent({
      user_email: email,
      action: 'SIGN_UP',
      table_name: 'user_permissions',
      record_id: data.user.id,
      details: `Novo usuário cadastrado: ${username} (${role})`,
      tenantid: tenantid
    });
  }

  return data;
};

/**
 * Garante que o usuário tenha um perfil na tabela user_permissions.
 * Se não existir, cria um perfil padrão.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const ensureUserProfile = async (email: string, metadata?: Record<string, any>, userId?: string): Promise<any> => {
  // Só o build SEM credenciais é local. Um `app_database_mode: INTERNAL` herdado
  // de sessão offline anterior NÃO pode descartar o perfil real de
  // user_permissions: o pseudo-perfil local sai com `tenantid` vazio e o login
  // morria em "Perfil de usuário sem vínculo de empresa ativo", apesar de o
  // contrato (CICOPAL) estar gravado na nuvem.
  if (isInternalMode) {
    const lowerEmail = email.toLowerCase();
    const is_admin_new = isAdminEmail(lowerEmail);
    return {
      email: lowerEmail,
      username: lowerEmail.split('@')[0],
      role: is_admin_new ? 'ADMIN' : 'AUDITOR',
      is_admin: is_admin_new,
      isAdmin: is_admin_new,
      tenantid: (metadata?.tenantid || '').trim(),
      filial: (metadata?.filial || metadata?._unitid || '').trim(),
      units: [],
      };
  }
  if (!supabase) throw new Error("Supabase não configurado.");
  
  const lowerEmail = email.toLowerCase();
  
  // 1. Busca perfil existente com timeout estrito
  logger.info(`[Supabase] Buscando perfil para ${lowerEmail}...`);
  
  const fetchPromise = supabase
    .from('user_permissions')
    .select('*')
    .eq('email', lowerEmail)
    .single();

  const result = await Promise.race([
    fetchPromise,
    new Promise<null>((_, reject) => setTimeout(() => reject(new Error("DB_TIMEOUT")), 3000))
  ]).catch(err => {
    logger.warn('[Supabase] Timeout ou erro na busca de perfil:', err.message);
    return { data: null, error: { message: err.message } };
  }) as any; // eslint-disable-line @typescript-eslint/no-explicit-any
  
  const profile = result.data;
    
  if (profile) {
    logger.info(`[Supabase] Perfil encontrado para ${lowerEmail}:`, profile);
    
    // Sincronização de ID em background (não aguarda)
    if (userId && profile.id !== userId) {
      supabase.from('user_permissions').update({ id: userId }).eq('email', lowerEmail).then();
    }

    const is_admin = (profile.is_admin === true || profile.isadmin === true || 
                     (profile.role && profile.role.trim().toUpperCase() === 'ADMIN') || 
                     (profile.role && profile.role.trim().toUpperCase() === 'MASTER') ||
                     isAdminEmail(lowerEmail));
    
    const finalRole = (profile.role || 'AUDITOR').trim().toUpperCase();
    
    const parseArray = (val: unknown) => {
      if (Array.isArray(val)) return val;
      if (typeof val === 'string') {
        const trimmed = val.trim();
        if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
          try {
            return JSON.parse(trimmed);
          } catch {
            // Se falhar o parse, tenta limpar aspas extras
            const cleaned = trimmed.replace(/^\["|"\]$/g, '').split('","');
            return cleaned.filter(v => v !== '');
          }
        }
        if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
          // Formato nativo Postgres {}
          return trimmed.substring(1, trimmed.length - 1).split(',').map(v => v.replace(/"/g, ''));
        }
        return trimmed ? [trimmed] : [];
      }
      return val ? [val] : [];
    };

    const finalProfile = {
      id: profile.id,
      email: profile.email,
      username: profile.username || lowerEmail.split('@')[0],
      name: profile.name || profile.username || lowerEmail.split('@')[0],
      role: finalRole,
      is_admin: is_admin,
      isAdmin: is_admin,
      tenantid: (profile.tenantid || profile.tenantid || profile.tenantid || profile.tenantid || '').trim(),
      filial: (profile.filial || profile._unitid || profile.unitid || profile.unitId || '').trim(),
      units: parseArray(profile.units || profile.unitid || profile._unitid || profile.filial)
    };

    logger.info(`[Supabase] Perfil final processado para ${lowerEmail}:`, finalProfile);
    return finalProfile;
  }

  // 2. Se não encontrou ou deu timeout, tenta criar/atualizar (Upsert) com timeout
  logger.info('[Supabase] Perfil não encontrado ou lento, tentando upsert...');
  
  const defaultTenant = (metadata?.tenantid || readLocalTenantId() || readSessionTenantId() || '').trim();
  const is_admin_new = isAdminEmail(lowerEmail);
  const fallbackTenant = defaultTenant;
  
  const insertData = {
    email: lowerEmail,
    username: (metadata?.username || lowerEmail.split('@')[0]).trim(),
    name: (metadata?.name || metadata?.username || lowerEmail.split('@')[0]).trim(),
    role: is_admin_new ? 'ADMIN' : 'AUDITOR',
    is_admin: is_admin_new,
    tenantid: fallbackTenant,
    filial: (metadata?.filial || metadata?._unitid || metadata?.unitId || metadata?.unitid || localStorage.getItem('filial') || sessionStorage.getItem('filial') || '').trim(),
    ...(userId ? { id: userId } : {})
  };

  // PROTEÇÃO SRE: ignoreDuplicates evita que este caminho de FALLBACK sobrescreva
  // uma linha existente com tenantid vazio (o perfil real já foi resolvido no
  // caminho 'found' acima; aqui apenas CRIAMOS quando não existe). Sem isso, um
  // timeout no fetch + fallbackTenant vazio apagaria a atribuição usuário×contrato.
  const upsertPromise = supabase
    .from('user_permissions')
    .upsert([insertData], { onConflict: 'email', ignoreDuplicates: true })
    .select()
    .single();

  const upsertResult = await Promise.race([
    upsertPromise,
    new Promise<null>((_, reject) => setTimeout(() => reject(new Error("DB_TIMEOUT")), 5000))
  ]).catch(() => null) as any; // eslint-disable-line @typescript-eslint/no-explicit-any

  if (upsertResult && !upsertResult.error && upsertResult.data) {
    const d = upsertResult.data;
    return {
      ...d,
      isAdmin: d.is_admin,
      tenantid: d.tenantid || d.tenantid || fallbackTenant,
      filial: d.filial || d._unitid || ''
    };
  }

  // 3. Fallback Final: Retorna dados locais para não travar o login
  logger.warn('[Supabase] Usando perfil local (Fallback Total)');
  return {
    email: lowerEmail,
    username: lowerEmail.split('@')[0],
    role: is_admin_new ? 'ADMIN' : 'AUDITOR',
    is_admin: is_admin_new,
    isAdmin: is_admin_new,
    tenantid: fallbackTenant,
    filial: '',
    units: [],
  };
};

export const signIn = async (email: string, password: string) => {
  if (getDatabaseMode() === 'INTERNAL') throw new Error("Modo INTERNO não permite login na nuvem.");
  if (!supabase) throw new Error("Supabase não configurado.");
  const { data, error } = await supabase.auth.signInWithPassword({
    email,
    password,
  });
  
  if (data?.user) {
    logger.info(`[Supabase] Login realizado para ${email}. Metadados:`, data.user.user_metadata);
  }
  
  if (error) throw error;
  return data;
};

export const signInWithMagicLink = async (email: string) => {
  if (getDatabaseMode() === 'INTERNAL') throw new Error("Modo INTERNO não permite login na nuvem.");
  if (!supabase) throw new Error("Supabase não configurado.");
  
  const redirectTo = getAppBaseUrl();
  logger.info('[Supabase] Solicitando Magic Link para:', email, 'Redirect:', redirectTo);

  const { data, error } = await Promise.race([
    supabase.auth.signInWithOtp({
      email,
      options: {
        emailRedirectTo: redirectTo,
      },
    }),
    new Promise<null>((_, reject) => setTimeout(() => reject(new Error("AUTH_TIMEOUT")), 10000))
  ]).catch(err => ({ data: null, error: err })) as any; // eslint-disable-line @typescript-eslint/no-explicit-any
  
  if (error) {
    logger.error('[Supabase] Erro ou Timeout no signInWithOtp:', error);
    throw new Error(error.message === "AUTH_TIMEOUT" ? "O servidor de autenticação não respondeu a tempo. Tente novamente." : error.message);
  }
  return data;
};

/**
 * Formato de `id` que o schema remoto aceita. Aprendido uma vez por sessão:
 * sem isso, cada chamada (fila de nuvem a cada 1,2 s) repetiria o lote falhado
 * só para descobrir que `assets.id` é uuid.
 */
let assetsIdMode: 'key' | 'uuid' = 'key';

/**
 * Assinatura do último aviso de envio bloqueado. A fila da nuvem volta a tentar
 * com recuo; sem isto, cada tentativa repetia as mesmas quatro linhas de aviso.
 * Só volta a avisar quando os números mudam ou quando um envio é aceito.
 */
let lastCloudPushBlockedNoticeKey: string | null = null;

/** Ultimo aviso informativo de identidade repetida / ja existente na nuvem. */
let lastIdentityNoticeKey: string | null = null;

/** Rearranque do aviso (fim de episodio, testes). */
export const resetCloudPushBlockedNotice = (): void => {
  lastCloudPushBlockedNoticeKey = null;
  lastIdentityNoticeKey = null;
  lastBaseGenerationNoticeKey = null;
  resetBaseGenerationCache();
};

// ============================================================================
// SELO DE GERAÇÃO DA BASE — portão de envio
// ----------------------------------------------------------------------------
// A nuvem guarda a geração corrente em `public.base_generation` (uma linha).
// O aparelho espelha-a em `localStorage` (utils/baseGeneration). Se a nuvem foi
// reiniciada e este aparelho ainda tem a base antiga, o envio é bloqueado antes
// de qualquer upsert: sem isto, o primeiro sync repovoava a nuvem com as chaves
// que o reset acabou de apagar.
//
// A leitura é cacheada por um minuto (a fila da nuvem tenta de novo a cada
// 1,2 s) e FALHA ABERTA: sem tabela, sem rede ou com resposta inválida o envio
// segue sem portão — compatibilidade com projetos que ainda não correram o
// bootstrap novo.
// ============================================================================

const BASE_GENERATION_TTL_MS = 60_000;
// Sem tecto, um pedido pendurado ao selo travava a fila inteira (a leitura é
// awaited antes do primeiro upsert). Esgotar o tempo é falha aberta.
const BASE_GENERATION_READ_TIMEOUT_MS = 4_000;

let baseGenerationCache: { at: number; value: BaseGeneration | null } | null = null;
let lastBaseGenerationReadWarn = '';
let lastBaseGenerationNoticeKey: string | null = null;

/** Rearranque do cache/aviso do selo (testes e fim de episódio). */
export const resetBaseGenerationCache = (): void => {
  baseGenerationCache = null;
  lastBaseGenerationReadWarn = '';
};

/** Geração corrente da nuvem; `null` quando não há como saber (falha aberta). */
export const lerGeracaoNuvem = async (): Promise<BaseGeneration | null> => {
  const now = Date.now();
  if (baseGenerationCache && now - baseGenerationCache.at < BASE_GENERATION_TTL_MS) {
    return baseGenerationCache.value;
  }

  let value: BaseGeneration | null = null;
  try {
    const { data, error } = await comTecto<{ data: unknown; error: { message?: string } | null }>(
      supabase
        .from('base_generation')
        .select('generation, seq')
        .eq('id', 1)
        .maybeSingle() as unknown as PromiseLike<{ data: unknown; error: { message?: string } | null }>,
      BASE_GENERATION_READ_TIMEOUT_MS,
      'leitura do selo de geração'
    );
    if (error) throw new Error(descreverErroNuvem(error));
    value = normalizarGeracao(data);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (message !== lastBaseGenerationReadWarn) {
      lastBaseGenerationReadWarn = message;
      logger.warn(
        `>>> [Supabase] Selo de geração indisponível (${message}); o envio segue sem portão. ` +
        'Corra docs/supabase_bootstrap.sql para ativar o selo.'
      );
    }
    value = null;
  }

  baseGenerationCache = { at: Date.now(), value };
  return value;
};

/** Avisa UMA vez por episódio que o envio foi bloqueado pelo selo. */
const announceBaseGenerationOnce = (message: string): void => {
  if (message === lastBaseGenerationNoticeKey) return;
  lastBaseGenerationNoticeKey = message;
  logger.warn(`>>> [Supabase] ${message}`);
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('gbr_base_generation_blocked', {
      detail: { message }
    }));
  }
};

/** `true` enquanto houver inventário local (as duas tabelas espelho). */
const baseLocalTemInventario = async (): Promise<boolean> => {
  try {
    const counts = await sqliteService.countAssetMirrors();
    return counts.local_assets + counts.ativos > 0;
  } catch {
    // Na dúvida nunca se adota: adotar é o caminho que permite enviar.
    return true;
  }
};

/**
 * Compara a geração da nuvem com a do aparelho e adota-a quando é seguro
 * (base local vazia ou primeira geração).
 */
const verificarGeracaoBase = async (): Promise<{
  verdict: BaseGenerationVerdict;
  remoto: BaseGeneration | null;
  local: BaseGeneration | null;
}> => {
  const remoto = await lerGeracaoNuvem();
  const local = lerSeloBase();
  if (!remoto) return { verdict: 'unknown', remoto: null, local };

  // Caminho quente: gerações iguais não custam leitura do Dexie.
  if (local && local.generation === remoto.generation) {
    return { verdict: 'ok', remoto, local };
  }

  const decisao = avaliarGeracaoBase({
    local,
    remoto,
    baseLocalVazia: !(await baseLocalTemInventario())
  });

  if (decisao.verdict === 'adopt') {
    const gravou = gravarSeloBase(remoto);
    logger.info(
      `>>> [Supabase] Selo de geração ${remoto.seq} adotado` +
      `${gravou ? '' : ' (storage indisponível: o aviso repete na próxima sessão)'} — ${decisao.reason}`
    );
  }

  return { verdict: decisao.verdict, remoto, local };
};

/**
 * Portão único do envio de ativos: recusa a base de uma geração anterior,
 * avisa uma vez e lança. Chamado por `syncAssetsToCloud` e pela fila
 * (`processDataSyncQueue`) — os dois caminhos que escrevem em `assets`.
 */
export const exigirGeracaoBaseCorrente = async (): Promise<void> => {
  const { verdict, remoto, local } = await verificarGeracaoBase();
  if (verdict !== 'blocked' || !remoto) return;
  const message = mensagemGeracaoAntiga(remoto, local);
  announceBaseGenerationOnce(message);
  throw new BaseGenerationBlockedError(remoto, local);
};

/**
 * Adoção EXPLÍCITA da geração atual, sem limpar a base local.
 *
 * Existe para o restauro de um pacote que pertence à geração corrente da nuvem:
 * o pacote não leva selo, por isso o portão o bloquearia para sempre. Só é
 * chamada por um botão do Gestor de Base, com confirmação — nunca sozinha.
 */
export const adotarGeracaoAtualDaNuvem = async (): Promise<
  { adopted: true; generation: BaseGeneration } | { adopted: false; reason: string }
> => {
  // Leitura fresca: o operador acabou de ver o bloqueio e pode ter corrido o
  // reset entretanto.
  resetBaseGenerationCache();
  const remoto = await lerGeracaoNuvem();
  if (!remoto) {
    return {
      adopted: false,
      reason: 'A nuvem não devolveu um selo legível (sem rede ou sem bootstrap). Sem selo, o envio já não está bloqueado.'
    };
  }
  if (!gravarSeloBase(remoto)) {
    return { adopted: false, reason: 'Não foi possível gravar o selo neste aparelho (storage indisponível).' };
  }

  lastBaseGenerationNoticeKey = null;
  logger.info(
    `>>> [Supabase] Geração ${remoto.seq} adotada explicitamente no Gestor de Base ` +
    '(base local mantida, sem enviar nada).'
  );
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('gbr_base_generation_adopted', {
      detail: { seq: remoto.seq }
    }));
  }
  return { adopted: true, generation: remoto };
};

/**
 * Aviso INFORMATIVO, uma vez por episodio: linhas distintas da planilha com a
 * mesma etiqueta seguem para a nuvem e o terminal diz que foram vistas.
 */
const announceIdentityOnce = (lines: string[]): void => {
  if (lines.length === 0 || lines[0] === lastIdentityNoticeKey) return;
  lines.forEach((line) => logger.warn(`>>> [Supabase] ${line}`));
  lastIdentityNoticeKey = lines[0];
};


/**
 * Avisa UMA vez por episódio de bloqueio. A fila da nuvem volta a tentar com
 * recuo; sem isto, cada tentativa repetia as mesmas linhas no terminal.
 */
const announceBlockedOnce = (lines: string[]): void => {
  if (lines.length === 0) return;
  if (lines[0] === lastCloudPushBlockedNoticeKey) return;
  lines.forEach((line) => logger.warn(`>>> [Supabase] ${line}`));
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('gbr_cloud_push_blocked', {
      detail: { message: lines[0] }
    }));
  }
  lastCloudPushBlockedNoticeKey = lines[0];
};

type CloudIdentityRow = {
  tenantid?: string | null;
  filial?: string | null;
  etiqueta?: string | null;
  primarykey?: string | null;
};

/**
 * Identidades do lote que já existem na nuvem. A consulta é LIMITADA às
 * etiquetas do lote (índice por etiqueta): o push delta paga um SELECT pequeno e
 * nunca um download da tabela inteira — é essa a diferença entre comparar e
 * penalizar o delta.
 */
const fetchCloudIdentities = async (rows: Record<string, unknown>[]): Promise<CloudIdentityRow[]> => {
  if (!supabase) return [];
  const etiquetas = [...new Set(rows.map((row) => String(row.etiqueta ?? '').trim()).filter(Boolean))];
  if (etiquetas.length === 0) return []; // sem etiqueta não há identidade
  const tenants = [
    ...new Set(rows.map((row) => String(row.tenantid ?? '').trim().toUpperCase()).filter(Boolean))
  ];
  // Lotes pequenos de etiquetas: o URL do PostgREST não pode crescer sem limite
  // num lote de 500 linhas. Para o delta (1 etiqueta) continua a ser um SELECT.
  const IDENTITY_LOOKUP_CHUNK = 200;
  const slices: string[][] = [];
  for (let i = 0; i < etiquetas.length; i += IDENTITY_LOOKUP_CHUNK) {
    slices.push(etiquetas.slice(i, i + IDENTITY_LOOKUP_CHUNK));
  }

  const responses = await Promise.all(
    slices.map((slice) =>
      supabase
        .from('assets')
        .select('tenantid,filial,etiqueta,primarykey')
        .in('tenantid', tenants)
        .in('etiqueta', slice)
    )
  );

  const found: CloudIdentityRow[] = [];
  for (const { data, error } of responses) {
    if (error) {
      // Falha de leitura não bloqueia o envio: o upsert por (tenantid, id) decide.
      logger.warn(
        `>>> [Supabase] Verificação de identidade indisponível no lote: ${describeSupabaseError(error)}`
      );
      return [];
    }
    found.push(...((data || []) as CloudIdentityRow[]));
  }
  return found;
};

/**
 * Reporta (sem recusar) as linhas cuja identidade ja esta na nuvem com outro
 * `primarykey`. Duas linhas legitimas da planilha para a mesma etiqueta caem
 * aqui sempre que a primeira ja subiu; recusar a segunda seria perder registo.
 * A nuvem guarda uma linha por `(tenantid, primarykey)`, portanto convivem.
 */
const warnIdentityConflicts = async (rows: Record<string, unknown>[]): Promise<void> => {
  const cloudRows = await fetchCloudIdentities(rows);
  if (cloudRows.length === 0) return;
  const conflicts = findIdentityConflicts(
    rows as unknown as DedupRow[],
    cloudRows as unknown as DedupRow[]
  );
  if (conflicts.length === 0) return;
  announceIdentityOnce(formatCloudPushIdentityConflicts(conflicts));
};

/** Chave canónica (tenantid|primarykey) usada pelas guardas de exclusão. */
/**
 * Chave de uma linha da nuvem no vocabulário do muro multi-tenant
 * (`CONTRATO|primarykey`). É a mesma forma usada pela guarda de exclusão e
 * pelo conflito por campo — o envio procura as duas leituras pela mesma chave.
 */
export const chaveDaNuvem = (tenantid: unknown, primarykey: unknown): string =>
  `${String(tenantid || '').trim().toUpperCase()}|${String(primarykey || '').trim()}`;

/**
 * EXCLUSÃO VENCE A SUBIDA — leitura do estado remoto antes da escrita
 * ============================================================================
 * O upsert não lê o estado remoto: um aparelho que ficou offline com a cópia
 * ativa de um ativo apagado noutro lado reenviava-a e reactivava a linha em
 * todos os aparelhos. Antes de escrever, o envio pergunta à nuvem quais destas
 * chaves estão apagadas e não manda essas linhas.
 *
 * Uma única consulta por lote/ciclo (nunca por registo), com o `in` limitado às
 * chaves que vão subir. Sem a coluna na nuvem (schema antigo) a consulta falha
 * e a guarda fica inerte — é o comportamento anterior, nunca um bloqueio do
 * envio.
 *
 * O restauro é a excepção explícita (`allowUndelete` em `syncAssetsToCloud`): é
 * a única operação que pode dizer «vivo» sobre uma linha apagada.
 */
export const fetchCloudDeletedKeys = async (
  tenantids: Array<string | null | undefined>,
  primarykeys: Array<string | null | undefined>
): Promise<Set<string>> => {
  const vazia = new Set<string>();
  if (!supabase) return vazia;
  const tenants = Array.from(new Set(tenantids.map(t => String(t || '').trim().toUpperCase()).filter(Boolean)));
  const keys = Array.from(new Set(primarykeys.map(k => String(k || '').trim()).filter(Boolean)));
  if (tenants.length === 0 || keys.length === 0) return vazia;
  try {
    const { data, error } = await supabase
      .from('assets')
      .select('tenantid, primarykey, is_deleted')
      .in('tenantid', tenants)
      .in('primarykey', keys);
    if (error || !Array.isArray(data)) return vazia;
    const apagadas = new Set<string>();
    for (const row of data as Record<string, unknown>[]) {
      // `normalizeFlag` aceita `true`, `1` e `'1'` (grafias que a base já tem).
      if (normalizeFlag(row.is_deleted)) apagadas.add(chaveDaNuvem(row.tenantid, row.primarykey));
    }
    return apagadas;
  } catch (err) {
    logger.warn('>>> [Supabase] Não foi possível verificar exclusões na nuvem; a subida segue sem essa guarda:', err);
    return vazia;
  }
};

/**
 * ESTADO REMOTO PARA O CONFLITO POR CAMPO — uma leitura por ciclo
 * ============================================================================
 * A subida inteira é um `ON CONFLICT DO UPDATE`: cada coluna do payload
 * sobrescreve a da nuvem. Enquanto o envio não souber o que a nuvem já tem,
 * um aparelho com a fila parada apaga a conferência (ou o ponto de GPS) que
 * outro auditor gravou depois — a leitura mais ANTIGA fica na nuvem.
 *
 * Aqui vai-se buscar, numa consulta só por ciclo (nunca por registo), o que é
 * preciso para decidir por tempo: quem conferiu, quando, e o ponto. A decisão
 * em si é pura e vive em `utils/conflitoSubida`; esta função só lê.
 *
 * Falha para o lado seguro: sem resposta (schema antigo, rede, RLS) devolve
 * mapa vazio e o envio segue como antes — nenhum ativo fica preso por causa
 * desta leitura.
 */
export const fetchCloudConflictRows = async (
  tenantids: Array<string | null | undefined>,
  primarykeys: Array<string | null | undefined>
): Promise<Map<string, Record<string, unknown>>> => {
  const vazio = new Map<string, Record<string, unknown>>();
  if (!supabase) return vazio;
  const tenants = Array.from(new Set(tenantids.map(t => String(t || '').trim().toUpperCase()).filter(Boolean)));
  const keys = Array.from(new Set(primarykeys.map(k => String(k || '').trim()).filter(Boolean)));
  if (tenants.length === 0 || keys.length === 0) return vazio;
  try {
    const { data, error } = await supabase
      .from('assets')
      .select('tenantid, primarykey, conferido, auditor, data_leitura, status, gps_lat, gps_lng, gps_accuracy, gps_source, gps_at')
      .in('tenantid', tenants)
      .in('primarykey', keys);
    if (error || !Array.isArray(data)) return vazio;
    const linhas = new Map<string, Record<string, unknown>>();
    for (const row of data as Record<string, unknown>[]) {
      linhas.set(chaveDaNuvem(row.tenantid, row.primarykey), row);
    }
    return linhas;
  } catch (err) {
    logger.warn('>>> [Supabase] Estado remoto indisponível para o conflito por campo; o envio segue sem ele:', err);
    return vazio;
  }
};

/**
 * RECONCILIAÇÃO DO TEMPO REAL — o que mudou desde o checkpoint
 * ============================================================================
 * Um evento emitido enquanto o canal estava em baixo (rede perdida, app
 * suspenso, reconexão do WebSocket) não volta a ser entregue: sem esta
 * releitura, a alteração só chegava no pull seguinte — que pode ser horas
 * depois. Ao reconectar, `App.tsx` pede aqui as linhas com
 * `updated_at > checkpoint` e aplica-as com o mesmo merge do delta.
 *
 * Lê a linha inteira (`select('*')`) porque o merge precisa do registo, não só
 * da conferência: a linha da nuvem substitui a cópia local que não está
 * pendente. Paginado a 1.000 (limite do PostgREST), como o pull.
 *
 * Devolve `null` quando não conseguiu ler — o chamador NÃO avança o checkpoint,
 * para a próxima reconexão voltar a tentar a mesma janela. Uma lista vazia é
 * uma resposta válida: nada mudou.
 */
export const fetchAssetsChangedSince = async (
  tenantid: string | string[] | undefined,
  since: string
): Promise<Asset[] | null> => {
  if (!supabase) return null;
  const desde = String(since || '').trim();
  if (!desde) return null;
  const tenants = Array.from(
    new Set(
      (Array.isArray(tenantid) ? tenantid : [tenantid])
        .map(t => String(t || '').trim())
        .filter(Boolean)
    )
  );
  if (tenants.length === 0) return null;

  const PAGE_SIZE = 1000;
  const encontrados: Asset[] = [];
  let from = 0;

  try {
    for (;;) {
      const { data, error } = await supabase
        .from('assets')
        .select('*')
        .in('tenantid', tenants)
        .gt('updated_at', desde)
        .order('updated_at', { ascending: true })
        .range(from, from + PAGE_SIZE - 1);

      if (error) throw error;
      const pagina = Array.isArray(data) ? (data as Record<string, unknown>[]) : [];
      encontrados.push(...pagina.map(row => mapCloudAssetRow(row)));
      if (pagina.length < PAGE_SIZE) break;
      from += PAGE_SIZE;
    }
    return encontrados;
  } catch (err) {
    logger.warn('>>> [Supabase] Reconciliação do tempo real indisponível; o próximo pull cobre a janela:', err);
    return null;
  }
};

export const syncAssetsToCloud = async (
  assets: Asset[],
  tenantid?: string | string[],
  onProgress?: (processed: number, total: number) => void,
  options?: { allowUndelete?: boolean }
): Promise<string[]> => {
  if (!assets || assets.length === 0) {
    logger.error('>>> [Supabase] Fluxo Bloqueado: Ação explícita de sincronia abortada. Array de ativos nulo ou vazio detectado.');
    throw new SupabaseNetworkException('Ação Bloqueada: Não há ativos gravados no disco local para espelhamento Delta.');
  }

  // GUARDA DE ENVIO — ponto único por onde passam TODOS os caminhos de envio:
  // a carga em massa do Gestor, o autosave de fundo (`saveInventory`), o push
  // delta de boot (`pushLocalChanges`), a fila da nuvem (`flushCloudQueue`) e
  // os envios de uma linha (conferência, unitização, restauro, exclusão).
  //
  // A tabela `assets` guarda uma linha por (tenantid, primarykey). Duas linhas da
  // planilha com a mesma etiqueta tem `primarykey` diferentes e sao registos
  // distintos: sobem as duas. O que o envio recusa e o MESMO registo repetido no
  // payload - o upsert por (tenantid, id) aborta o lote com "ON CONFLICT DO
  // UPDATE command cannot affect row a second time". Nada e enviado e os ativos
  // ficam por sincronizar ate o payload vir sem a chave repetida.
  const cloudPushGuard = checkCloudPushGuard(assets as unknown as DedupRow[]);
  if (cloudPushGuard.blocked) {
    announceBlockedOnce(cloudPushGuard.message);
    // Erro de politica: os chamadores fazem recuo em vez de nova tentativa.
    throw new CloudPushBlockedError(cloudPushGuard.duplicates);
  }
  // Etiquetas repetidas na planilha: informativo, o envio segue.
  announceIdentityOnce(formatIdentityCopiesNotice(cloudPushGuard.audit));

  if (!supabase || !navigator.onLine) {
    logger.warn('>>> [Supabase] Sincronização ignorada: Sem conexão ou Supabase não configurado.');
    return [];
  }

  // SESSÃO DA NUVEM: sem token o pedido chega como `anon` e o RLS responde
  // 42501 (ver utils/sessaoNuvem). O aparelho inscrito tenta primeiro a sua
  // própria sessão (nada de senha); sem ela, recusa aqui com a ação certa, em
  // vez de deixar o upsert falhar ativo a ativo com um erro que parecia GRANT.
  if ((await estadoDaSessaoNuvem()) === 'ausente') await garantirSessaoDoAparelho();
  await garantirSessaoNuvemParaEnvio();

  // SELO DE GERAÇÃO: sem isto, um aparelho com a base antiga repovoava a nuvem
  // reiniciada no primeiro sync. Falha aberta quando a nuvem não tem selo.
  await exigirGeracaoBaseCorrente();

  const isBatteryCritical = await sqliteService.isBatteryCritical?.() ?? false;
  if (isBatteryCritical) {
    throw new SupabaseBatteryException("Nível de bateria crítico (< 5%). Sincronização em massa abortada para proteção de hardware do Supabase.");
  }

  const forcedTenantid = Array.isArray(tenantid) ? tenantid[0] : tenantid;
  logger.info(`>>> [Supabase] Iniciando sincronização de ${assets.length} ativos em lotes para o tenant: ${forcedTenantid || 'Global'}`);
  
  // VOLUME: 50/requisição + 40ms de espera obrigatória davam 140 idas à rede por
  // carga de 7.000. Cada requisição custa RTT + commit no Postgres, então o tempo
  // crescia linearmente com o número de lotes. 500 por requisição usa o limite de
  // corpo do PostgREST com folga (≈0,5 MB) e reduz a 14 idas à rede.
  const CHUNK_SIZE = 500;
  // Coroutines controladas: 4 lotes em voo movem 2.000 registros por rodada sem
  // saturar o pool de conexões do Supabase (o gargalo passa a ser o Postgres, não
  // a latência de cada ida e volta).
  const MAX_PARALLEL_BATCHES = 4;
  const total = assets.length;
  const successfullySyncedIds: string[] = [];
  const failedRows: string[] = []; // Isolamento de registros rejeitados (diagnóstico por id)
  let processedRows = 0;
  const startedAt = Date.now();
  // Formato de `id` aceito pelo schema remoto ('key' = chave de origem;
  // 'uuid' = UUID derivado) e colunas que o schema remoto não tem.
  let idMode: 'key' | 'uuid' = assetsIdMode;
  const omittedColumns = new Set<string>();

  /** Tira do envio as linhas que a nuvem já tem como apagadas (ver `fetchCloudDeletedKeys`). */
  const permiteRessuscitar = Boolean(options?.allowUndelete);
  const descartarApagadasNaNuvem = async (
    rows: Record<string, unknown>[],
    keys: string[]
  ): Promise<{ rows: Record<string, unknown>[]; keys: string[] }> => {
    if (permiteRessuscitar || rows.length === 0) return { rows, keys };
    const apagadas = await fetchCloudDeletedKeys(
      rows.map(r => String(r.tenantid || '')),
      rows.map(r => String(r.primarykey || ''))
    );
    if (apagadas.size === 0) return { rows, keys };
    // As chaves locais viajam aos pares com as linhas: filtrar só um lado
    // marcaria como sincronizado o ativo errado.
    const mantidos = rows
      .map((row, i) => ({ row, key: keys[i] }))
      .filter(({ row }) => !apagadas.has(chaveDaNuvem(row.tenantid, row.primarykey)));
    const descartadas = rows.length - mantidos.length;
    if (descartadas > 0) {
      logger.warn(`>>> [Supabase] Exclusão prevalece: ${descartadas} ativo(s) apagados na nuvem não foram reenviados.`);
      // A exclusão é aplicada já ao registo local: sem isto ele continuava
      // pendente e a fila voltava a tentá-lo a cada ciclo até um pull chegar.
      try {
        await sqliteService.markAssetsDeleted(
          rows
            .filter(row => apagadas.has(chaveDaNuvem(row.tenantid, row.primarykey)))
            .map(row => String(row.primarykey || ''))
        );
      } catch (markErr) {
        logger.warn('>>> [Supabase] Falha ao aplicar a exclusão da nuvem ao registo local:', markErr);
      }
    }
    return { rows: mantidos.map(m => m.row), keys: mantidos.map(m => m.key) };
  };

  const buildPayload = (chunk: Asset[]): { rows: Record<string, unknown>[]; keys: string[] } => {
    // Dedupe por (tenantid, primarykey): a mesma chave repetida no lote faz o
    // Postgres abortar com "ON CONFLICT DO UPDATE command cannot affect row a
    // second time" e derrubaria as 500 linhas do lote.
    const byKey = new Map<string, { row: Record<string, unknown>; key: string }>();
    // Preparação de dados (Sanitização rígida anti-PGRST204)
    chunk.forEach(a => {
      const cleanAsset = { ...a };
      if (cleanAsset._photoUrl && cleanAsset._photoUrl.startsWith('blob:')) {
        delete cleanAsset._photoUrl;
      }
      
      const assetGrupo = (cleanAsset.tenantid || cleanAsset.GRUPO_EMPRESARIAL || '').trim().toUpperCase();
      let finalTenantid = '';
      if (tenantid) {
        if (Array.isArray(tenantid)) {
          const match = tenantid.find(t => t.toUpperCase().trim() === assetGrupo);
          finalTenantid = match || tenantid[0] || '';
        } else {
          finalTenantid = tenantid;
        }
      } else {
        finalTenantid = assetGrupo || (readLocalTenantId() || readSessionTenantId() || '').trim();
      }

      const finalFilial = (cleanAsset.filial || cleanAsset._unitid || localStorage.getItem('filial') || sessionStorage.getItem('filial') || 'GERAL').trim().toUpperCase();

      if (!finalTenantid || finalTenantid === 'undefined' || finalTenantid === 'null') {
        logger.warn(">>> [Session] Falha crítica de isolamento em syncAssetsToCloud: Contrato ausente.");
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('gbr_session_expired', {
            detail: { message: "Sua sessão expirou ou o identificador de Contrato foi perdido. Sincronização de ativos abortada." }
          }));
        }
        throw new Error("Sessão Expirada: Contrato ausente para sincronização.");
      }

      // Chave canônica única (utils/assetKey): a carga, o pull e o envio usam a
      // MESMA grafia — sem isso o upsert criava uma linha por variante da chave.
      const assetPrimaryKey = sanitizeAssetKey(cleanAsset.primarykey) || sanitizeAssetKey(cleanAsset.id);

      // Projeção estrita de colunas GBR v2.6 sem campos fantasmas, usando tenantid e _unitid direto, preenchendo id com a propriedade primarykey
      const row: Record<string, unknown> = {
        id: assetPrimaryKey,
        tenantid: finalTenantid,
        filial: finalFilial,
        status: (cleanAsset.status || 'PENDENTE').trim().toUpperCase(),
        etiqueta: (cleanAsset.etiqueta || '').trim(),
        qt: (() => {
          const rawQt = cleanAsset.qt !== undefined ? cleanAsset.qt : 1;
          const parsed = Number(rawQt);
          return isNaN(parsed) ? 1 : parsed;
        })(),
        descricaodoativo: (cleanAsset.descricaodoativo || '').trim(),
        serial: (cleanAsset.serial || '').trim(),
        dataaqusic: (cleanAsset.dataaqusic || '').trim(),
        cnpj: (cleanAsset.cnpj || '').trim(),
        nomefornecedor: (cleanAsset.nomefornecedor || '').trim(),
        notafiscal: (cleanAsset.notafiscal || '').trim(),
        endereco: (cleanAsset.endereco || '').trim(),
        registro: (cleanAsset.registro || '').trim(),
        subreg: (cleanAsset.subreg || '').trim(),
        databaixa: (cleanAsset.databaixa || '').trim(),
        contacontabil: (cleanAsset.contacontabil || cleanAsset.conta_contabil || '').trim(),
        primarykey: assetPrimaryKey,
        centrodecusto: (cleanAsset.centrodecusto || '').trim(),
        vlraquisic: valorDeAquisicao(cleanAsset),
        sn1_recno: (() => {
          const val = cleanAsset.sn1_recno;
          if (val === undefined || val === null) return null;
          const num = Number(val);
          return isNaN(num) ? null : num;
        })(),
        sn3_recno: (() => {
          const val = cleanAsset.sn3_recno;
          if (val === undefined || val === null) return null;
          const num = Number(val);
          return isNaN(num) ? null : num;
        })(),
        // PONTE GPS: a conferência grava `latitude`/`longitude` e a nuvem só tem
        // `gps_lat`/`gps_lng`. Sem esta conversão o ponto ficava no aparelho e a
        // linha subia sem coordenada. Sem leitura local as colunas ficam FORA
        // do payload: um ativo sem GPS não apaga o ponto que já está na nuvem.
        ...assetGpsColumns(cleanAsset),
        // LOCAL ONDE FOI ENCONTRADO (`_localMaster` → `local_master`): sem esta
        // coluna o local do «de → para» ficava só no aparelho e o pull/restauro
        // devolvia o ativo com o campo vazio, enquanto a ficha repetia o
        // endereço da base como «novo local».
        ...assetLocalColumns(cleanAsset),
        // ÁREA DO INVENTÁRIO: sai como `area_id` (ponte em
        // `utils/assetAddress`). Sem a coluna no schema, o laço de PGRST204
        // tira-a do lote — o ativo sobe na mesma.
        ...assetAreaColumns(cleanAsset),
        // CONFERÊNCIA (quem e quando): viaja no schema quando as colunas existem
        // (scripts/assets-conferencia.sql). Se ainda não existirem, o sendBatch
        // remove a coluna e reenvia o lote — nunca derruba a sincronização.
        // A decisão é a do predicado único; só o `status` textual com CONFERIDO
        // (marcador legado) é que continua a valer aqui além dele.
        conferido:
          isConferido(cleanAsset) ||
          String(cleanAsset.status || '').toUpperCase().includes('CONFERIDO'),
        auditor: (cleanAsset._auditor !== undefined && cleanAsset._auditor !== null
          ? String(cleanAsset._auditor).trim()
          : '') || null,
        data_leitura: (cleanAsset._dataLeitura !== undefined && cleanAsset._dataLeitura !== null
          ? String(cleanAsset._dataLeitura)
          : null),
        // ORIGEM DO INVENTÁRIO: a tela que conferiu (200/400/600/800). Sem
        // valor local a coluna fica fora do payload — um aparelho antigo não
        // apaga a origem que outro já subiu. Sem a coluna no schema, o laço de
        // PGRST204 ignora-a e o lote segue.
        ...(cleanAsset._origemConferencia
          ? { origem_conferencia: String(cleanAsset._origemConferencia).trim() }
          : {}),
        // EXCLUSÃO (soft delete): a linha da nuvem é a única cópia que os outros
        // aparelhos vêem. Sem esta coluna a exclusão não saía do aparelho — o
        // pull devolvia a linha intacta e o ativo «ressuscitava» no ciclo
        // seguinte, aqui ao reiniciar e em qualquer outro telemóvel.
        // `normalizeFlag` aceita as três grafias locais (`true`, `1`, `'1'`).
        is_deleted: normalizeFlag(cleanAsset._is_deleted),
        // RESTAURO EXPLÍCITO (trava do servidor): o trigger
        // `assets_bloquear_ressurreicao` só aceita `is_deleted = false` com um
        // `restored_at` novo. Sem esta marca, o upsert de um APK que não conhece
        // a regra falha — a exclusão fica de pé em vez de ressuscitar o ativo.
        // Só o caminho de restauro pede `allowUndelete`, por isso só ele a envia.
        ...(permiteRessuscitar ? { restored_at: new Date().toISOString() } : {})
      };

      byKey.set(`${row.tenantid}|${row.primarykey}`, {
        row,
        // A marcação local usa o id do asset, não o UUID derivado do schema.
        key: String(a.id ?? assetPrimaryKey)
      });
    });

    const entries = Array.from(byKey.values());
    return { rows: entries.map((entry) => entry.row), keys: entries.map((entry) => entry.key) };
  };

  // Envio de um lote. O alvo do ON CONFLICT é (tenantid, id) — escopo por
  // contrato, para a carga de um contrato nunca sobrescrever outra base com a
  // mesma chave de origem. O payload é adaptado ao schema remoto (tipo de `id`
  // e colunas existentes) sem degradar para 500 requisições individuais.
  const sendBatch = async (
    rows: Record<string, unknown>[],
    conflictTarget: 'tenantid, id' | 'tenantid, primarykey' = 'tenantid, id'
  ) => {
    if (!supabase) throw new Error('Instância do Supabase indisponível.');

    // O schema remoto decide o formato de `id` e o conjunto de colunas:
    // - `id` uuid (bootstrap): a chave de origem não é um UUID -> 22P02 em 100%
    //   das linhas. Nesse caso passa a enviar um UUID derivado de
    //   (tenantid, primarykey), estável entre execuções (upsert idempotente).
    // - coluna ausente (PGRST204): retira a coluna e reaproveita o lote.
    for (let attempt = 0; attempt < 30; attempt++) {
      const projected = omittedColumns.size > 0 ? rows.map(r => { const copy = { ...r }; omittedColumns.forEach(c => delete copy[c]); return copy; }) : rows;
      const payload = idMode === 'uuid'
        ? projected.map(r => ({ ...r, id: assetUuid(String(r.tenantid), String(r.primarykey ?? r.id ?? '')) }))
        : projected;

      const result = await supabase.from('assets').upsert(payload, { onConflict: conflictTarget });
      if (!result.error) return;

      const err = result.error as { code?: string; message?: string; details?: string; hint?: string };
      const code = err.code || '';
      const message = `${err.message || ''} ${err.details || ''}`;

      if (code === '22P02' && /uuid/i.test(message) && idMode === 'key') {
        idMode = 'uuid';
        assetsIdMode = 'uuid';
        logger.warn('>>> [Supabase] assets.id é uuid no schema remoto: a enviar UUID derivado de (tenantid, primarykey).');
        continue;
      }

      const missingColumn = /'([a-zA-Z0-9_]+)' column/.exec(message)?.[1] || /column "([a-zA-Z0-9_]+)"/.exec(message)?.[1];
      if ((code === 'PGRST204' || /schema cache/i.test(message)) && missingColumn && !omittedColumns.has(missingColumn)) {
        omittedColumns.add(missingColumn);
        logger.warn(`>>> [Supabase] Coluna '${missingColumn}' não existe em assets: ignorada no payload do espelhamento.`);
        // Mesmo aviso do envio da fila: o ativo sobe sem a coluna retirada.
        avisarColunaEmFalta(missingColumn);
        continue;
      }

      // Schema legado cujo alvo de conflito não é (tenantid, id).
      if (code === '42P10' && idMode === 'key') {
        const retry = await supabase.from('assets').upsert(payload, { onConflict: 'tenantid, primarykey' });
        if (!retry.error) return;
        throw retry.error;
      }

      throw result.error;
    }
    throw new Error('Espelhamento não convergiu com o schema remoto de assets.');
  };

  const processBatch = async (batchIndex: number) => {
    const start = batchIndex * CHUNK_SIZE;
    const chunk = assets.slice(start, start + CHUNK_SIZE);
    const { rows: todasAsRows, keys: todasAsKeys } = buildPayload(chunk);
    // Identidade na nuvem: um `primarykey` novo para uma identidade existente é
    // uma cópia — o upsert por (tenantid, id) não a impede. A consulta é
    // limitada às etiquetas deste lote e corre antes de qualquer escrita.
    await warnIdentityConflicts(todasAsRows);
    // EXCLUSÃO VENCE A SUBIDA: consulta a nuvem antes da escrita, para um
    // aparelho offline não reactivar um ativo que outro apagou.
    const { rows, keys } = await descartarApagadasNaNuvem(todasAsRows, todasAsKeys);
    const lote = batchIndex + 1;

    if (rows.length === 0) {
      // Lote inteiro apagado na nuvem: nada a enviar, nada a marcar como
      // sincronizado (o pull seguinte aplica a exclusão ao registo local).
      processedRows += chunk.length;
      if (onProgress) onProgress(Math.min(processedRows, total), total);
      return;
    }

    try {
      await sendBatch(rows);
      successfullySyncedIds.push(...keys);
    } catch (err: unknown) {
      // ISOLAMENTO POR ATIVO: se o lote falhar (ex.: schema incompatível em uma coluna),
      // tenta cada linha individualmente para sincronizar o que é válido e identificar
      // exatamente os registros rejeitados (id + motivo) — sem derrubar a esteira inteira.
      // O fallback só corre para um lote que falhou: 8 linhas em voo em vez de
      // 500 idas sequenciais (o caminho normal nunca paga este custo).
      const ROW_PARALLEL = 8;
      // Recusas por linha deste lote. O contrato e a filial vão junto para o
      // Diário de Bordo dizer de onde veio a recusa.
      const falhasDesteLote: Array<{
        primarykey: string;
        motivo: string;
        tenantid?: string;
        filial?: string;
      }> = [];
      for (let r = 0; r < rows.length; r += ROW_PARALLEL) {
        const rowSlice = rows.slice(r, r + ROW_PARALLEL);
        await Promise.all(rowSlice.map(async (row, i) => {
          const localKey = keys[r + i];
          try {
            await sendBatch([row]);
            successfullySyncedIds.push(localKey);
          } catch (rowErr: unknown) {
            // 23505 em `assets_tenant_primarykey_key`: a chave de origem já
            // existe na nuvem com outro `id`. Antes isto contava como
            // «sincronizado» e o payload era deitado fora — o aparelho dizia
            // que sim e a nuvem ficava por actualizar (a conferência perdia-se
            // em silêncio). Repetir o upsert pelo alvo (tenantid, primarykey)
            // actualiza a linha certa; só se essa repetição também falhar é
            // que o ativo conta como recusado.
            if ((rowErr as { code?: string }).code === '23505') {
              try {
                await sendBatch([row], 'tenantid, primarykey');
                successfullySyncedIds.push(localKey);
              } catch (retryErr: unknown) {
                const motivo = `${describeSupabaseError(retryErr)} (a chave de origem já existe com outro id e a repetição por primarykey falhou)`;
                failedRows.push(`${row.primarykey ?? localKey}: ${motivo}`);
                falhasDesteLote.push({
                  primarykey: String(row.primarykey ?? localKey),
                  motivo,
                  tenantid: String(row.tenantid ?? ''),
                  filial: String(row.filial ?? '')
                });
              }
              return;
            }
            const motivo = describeSupabaseError(rowErr);
            failedRows.push(`${row.primarykey ?? localKey}: ${motivo}`);
            // A recusa fica no próprio ativo (selo vermelho do cartão).
            falhasDesteLote.push({
              primarykey: String(row.primarykey ?? localKey),
              motivo,
              tenantid: String(row.tenantid ?? ''),
              filial: String(row.filial ?? '')
            });
          }
        }));
      }
      // Uma chamada por recusa: o carimbo volta 0 quando não é novo, e só a
      // recusa nova entra no Diário de Bordo (a mesma volta a cada ciclo).
      for (const falha of falhasDesteLote) {
        try {
          const carimbados = await sqliteService.markAssetsFailed([falha]);
          if (carimbados > 0) registarRecusaDeEnvio(falha.motivo, falha.primarykey, falha);
        } catch (stampErr) {
          logger.warn('>>> [Supabase] Falha ao carimbar as recusas no registo local:', stampErr);
        }
      }
      logger.error(
        `>>> [Supabase] Lote ${lote} falhou; ${rows.length} linha(s) reenviadas em isolamento. Causa: ${describeSupabaseError(err)}`,
        err
      );
    }

    // Progresso monotónico: conta linhas de lotes concluídos, nunca de lotes
    // apenas iniciados (o utilizador vê o que já está no Postgres).
    processedRows += chunk.length;
    if (onProgress) {
      onProgress(Math.min(processedRows, total), total);
    }
  };

  // Pool de coroutines controladas: mantém no máximo MAX_PARALLEL_BATCHES em voo.
  const totalBatches = Math.ceil(total / CHUNK_SIZE);
  let nextBatch = 0;
  await Promise.all(
    Array.from({ length: Math.min(MAX_PARALLEL_BATCHES, totalBatches) }, async () => {
      while (nextBatch < totalBatches) {
        const current = nextBatch++;
        await processBatch(current);
      }
    })
  );

  const elapsedMs = Date.now() - startedAt;
  // F0: push — duração total e volume aceito (base para p50/p95 no Gestor).
  recordPerfSample('push', elapsedMs, {
    count: successfullySyncedIds.length,
    meta: { total, batches: totalBatches, rejected: failedRows.length }
  });
  logger.info(
    `>>> [Supabase] Espelhamento: ${successfullySyncedIds.length}/${total} ativos em ` +
    `${totalBatches} lote(s) de ${CHUNK_SIZE} · ${Math.round(elapsedMs / 100) / 10}s ` +
    `(${total > 0 ? Math.round(total / Math.max(elapsedMs, 1) * 1000) : 0} ativos/s)`
  );

  if (failedRows.length > 0) {
    logger.error(`>>> [Supabase] Espelhamento concluído com ${failedRows.length} registro(s) rejeitado(s) por esquema/dados.`);
    throw new SupabaseNetworkException(
      `Espelhamento parcial: ${successfullySyncedIds.length} ativos sincronizados, ${failedRows.length} rejeitados (ex.: ${failedRows.slice(0, 3).join(' | ')})`
    );
  }

  // Envio aceito: o episódio de bloqueio fecha e o próximo volta a avisar.
  lastCloudPushBlockedNoticeKey = null;
  lastSessaoAusenteNotice = null;
  return successfullySyncedIds;
};

/**
 * Espelha para a nuvem e devolve o estado local ao o que já está no Postgres:
 * os ids aceites são marcados `_is_synced = 1` numa única transação. É o único
 * ponto que apaga a etiqueta “PENDENTE NUVEM” sem esperar um novo download.
 */
export const syncAssetsToCloudAndMark = async (
  assets: Asset[],
  tenantid?: string | string[],
  onProgress?: (processed: number, total: number) => void
): Promise<string[]> => {
  const synced = await syncAssetsToCloud(assets, tenantid, onProgress);
  if (synced.length > 0) {
    // `syncAssetsToCloud` devolve ids locais, mas o índice `primarykey` é a chave
    // de origem — nos ativos em que `id !== primarykey`, marcar pelo id não
    // encontrava a linha e a etiqueta continuava amber mesmo com o dado aceite.
    const byId = new Map(assets.map(a => [String(a.id), a]));
    const keys = synced.map(id => {
      const asset = byId.get(String(id));
      return String(asset?.primarykey || asset?.id || id);
    });
    try {
      await sqliteService.markAssetsSynced(keys);
    } catch (markErr) {
      logger.warn('>>> [Supabase] Ativos enviados mas falhou a marcação local de sincronizado:', markErr);
    }
  }
  return synced;
};

/**
 * Placar do SRE: quantos registos existem HOJE na Nuvem (Supabase) para o
 * contrato ativo. É só leitura (`head: true`, `count: exact`) — não envia, não
 * altera e não apaga nada. Sem contrato, conta a tabela inteira (dono global).
 */
export const countCloudAssets = async (tenantid?: string | null): Promise<number> => {
  if (isInternalMode) {
    throw new SupabaseNetworkException('Supabase não configurado neste ambiente.');
  }
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    throw new SupabaseNetworkException('Sem conexão para consultar a Nuvem.');
  }
  const tenant = String(tenantid ?? '').trim().toUpperCase();
  let query = supabase.from('assets').select('id', { count: 'exact', head: true });
  if (tenant) query = query.eq('tenantid', tenant);
  const { count, error } = await query;
  if (error) {
    let detalhe = descreverErroNuvem(error);
    // O formatador nunca devolve vazio: a sonda só faz sentido quando o HEAD
    // veio sem nenhum campo útil (o `{ message: '', code: '' }` do corpo vazio).
    const semCamposNoHead = ![error.message, error.code, error.details, error.hint].some(
      (campo) => String(campo ?? '').trim()
    );
    if (semCamposNoHead) {
      // Sem mensagem no HEAD, a mesma leitura por GET devolve o texto do erro
      // (é a diferença entre «Erro de esquema.» e a causa real no log).
      const sonda = tenant
        ? await supabase.from('assets').select('id').eq('tenantid', tenant).limit(1)
        : await supabase.from('assets').select('id').limit(1);
      detalhe = descreverErroNuvem(sonda.error as typeof error);
    }
    // 42501 com o pedido a chegar como `anon` NÃO é falta de GRANT na nuvem: é
    // este aparelho que não tem token (login local, biometria, Base Local). A
    // leitura não acontece — mas a acção é entrar, nunca reabrir `assets` a
    // `anon` (foi o erro do #236). Com sessão, o 42501 volta a ser uma recusa
    // de privilégio da nuvem, e aí a dica do GRANT é a correcta.
    const recusaDePrivilegio =
      error.code === '42501' || /permission denied|row-level security/i.test(detalhe);
    if (recusaDePrivilegio) {
      const estado = await estadoDaSessaoNuvem();
      if (estado === 'ausente') {
        throw new SessaoNuvemAusenteError(
          'Sem sessão da nuvem neste aparelho — o pedido chegou como anon. Entre com e-mail e senha para ler a Nuvem.'
        );
      }
      throw new SupabaseNetworkException(
        `Falha ao contar a base da Nuvem: ${mensagemDeRecusa42501(estado, detalhe)}`
      );
    }
    throw new SupabaseNetworkException(
      `Falha ao contar a base da Nuvem: ${detalhe || 'a nuvem recusou a leitura sem mensagem (verifique sessão, RLS da tabela assets e se o projeto Supabase está ativo).'}`
    );
  }
  return count || 0;
};

/**
 * RECIBO F2 — o que a nuvem tem para receber, em contagem.
 *
 * Leitura só (`head: true`, `count: exact`) das linhas do contrato com
 * `updated_at > since` (o checkpoint do último pull). Sem `since`, conta o
 * contrato inteiro. Devolve `null` quando não há cliente, contrato ou quando a
 * leitura falha — o recibo marca «nuvem não lida» em vez de inventar zero.
 */
export const countCloudAssetsSince = async (
  tenantid: string,
  since?: string
): Promise<number | null> => {
  if (!supabase) return null;
  const tenant = String(tenantid || '').trim().toUpperCase();
  if (!tenant) return null;
  try {
    let query = supabase
      .from('assets')
      .select('id', { count: 'exact', head: true })
      .eq('tenantid', tenant);
    const desde = String(since ?? '').trim();
    if (desde) query = query.gt('updated_at', desde);
    const { count, error } = await query;
    if (error || typeof count !== 'number') return null;
    return count;
  } catch (err) {
    logger.warn('>>> [Supabase] Contagem do recibo indisponível (nuvem não lida):', err);
    return null;
  }
};

/**
 * REGRA DE OURO (inventariador mobile): baixa a base do tenant da Nuvem para o
 * banco local do dispositivo — paginado (1000/lote), opcionalmente filtrado
 * pelas filiais/unidades operacionais atribuídas ao usuário.
 * Tenant 100% da base: nada fixo, tudo vem da conta autenticada.
 */
export const downloadBaseToLocal = async (
  tenantid: string,
  filiais?: string[],
  onProgress?: (processed: number, total: number) => void,
): Promise<number> => {
  if (!supabase || !navigator.onLine) {
    throw new SupabaseNetworkException('Sem conexão ou Supabase não configurado para baixar a base.');
  }

  const tenant = String(tenantid || '').trim().toUpperCase();
  if (!tenant) {
    throw new Error('Tenant não identificado para download da base.');
  }

  const PAGE = 1000;
  // `conferido`, `auditor` e `data_leitura` (scripts/assets-conferencia.sql) são
  // pedidas quando existem. Se o script ainda não correu, a coluna que falta sai
  // da lista e a carga repete — em vez de falhar com PGRST204 e deixar o
  // operador sem base nenhuma.
  const cols: string[] = [
    'id', 'tenantid', 'filial', 'status', 'etiqueta', 'qt', 'descricaodoativo',
    'serial', 'dataaqusic', 'cnpj', 'nomefornecedor', 'notafiscal', 'endereco',
    'registro', 'subreg', 'databaixa', 'contacontabil', 'primarykey',
    'centrodecusto', 'vlraquisic', 'sn1_recno', 'sn3_recno', 'gps_lat', 'gps_lng',
    'gps_accuracy', 'gps_source', 'gps_at',
    'conferido', 'auditor', 'data_leitura', 'origem_conferencia', 'area_id'
  ];

  const dropMissingColumn = (message: string): boolean => {
    const missing = /'([a-zA-Z0-9_]+)' column/.exec(message)?.[1]
      || /column "([a-zA-Z0-9_]+)"/.exec(message)?.[1];
    if (!missing) return false;
    const index = cols.indexOf(missing);
    if (index === -1) return false;
    cols.splice(index, 1);
    logger.warn(`>>> [Supabase] Coluna '${missing}' não existe em assets: base descarregada sem ela (script pendente).`);
    return true;
  };

  const filiaisNorm = filiais && filiais.length > 0
    ? filiais.map(f => String(f).trim().toUpperCase()).filter(Boolean)
    : undefined;

  logger.info(`>>> [Supabase] Iniciando download da base do tenant ${tenant}${filiaisNorm && filiaisNorm.length ? ` (filiais: ${filiaisNorm.join(' | ')})` : ' (todas as filiais)'}...`);

  // 1. Contagem exata para o progresso
  let total = 0;
  for (;;) {
    let countQuery = supabase.from('assets').select(cols.join(','), { count: 'exact' }).eq('tenantid', tenant);
    if (filiaisNorm && filiaisNorm.length > 0) {
      countQuery = countQuery.in('filial', filiaisNorm);
    }
    const { count, error: countErr } = await countQuery;
    if (!countErr) {
      total = count || 0;
      break;
    }
    if (dropMissingColumn(countErr.message || '')) continue;
    throw new SupabaseNetworkException(`Falha ao consultar a base do tenant: ${descreverErroNuvem(countErr)}`);
  }
  if (total === 0) {
    logger.warn(`>>> [Supabase] Base do tenant ${tenant} vazia na Nuvem.`);
    return 0;
  }

  // 2. Baixa paginado (PostgREST limita a 1000 linhas por requisição)
  const all: Record<string, unknown>[] = [];
  for (let start = 0; start < total; start += PAGE) {
    for (;;) {
      let q = supabase.from('assets').select(cols.join(',')).eq('tenantid', tenant).order('id', { ascending: true }).range(start, start + PAGE - 1);
      if (filiaisNorm && filiaisNorm.length > 0) {
        q = q.in('filial', filiaisNorm);
      }
      const { data, error } = await q;
      if (error) {
        if (dropMissingColumn(error.message || '')) continue;
        throw new SupabaseNetworkException(`Falha ao baixar lote ${start}-${start + PAGE - 1}: ${descreverErroNuvem(error)}`);
      }
      // A linha crua do Postgres não tem `_conferido`/`_auditor`/`_dataLeitura`:
      // a conversão comum (a mesma do pull) traz quem conferiu e quando.
      all.push(...(data || []).map((row: Record<string, unknown>) => mapCloudAssetRow(row) as unknown as Record<string, unknown>));
      break;
    }
    if (onProgress) onProgress(Math.min(start + PAGE, total), total);
  }

  // 3. Grava no banco local (markSynced: o que vem da nuvem já está sincronizado)
  await sqliteService.bulkInsertAssetsOfflineFirst(all, (processed, t) => onProgress?.(processed, t), { markSynced: true });
  logger.info(`>>> [Supabase] Base do tenant ${tenant} baixada: ${all.length} ativos no dispositivo.`);
  return all.length;
};

/**
 * Monta a linha de `inventory_config` que representa a configuração do tenant
 * (`id = config_<TENANT>`).
 *
 * A identidade da linha (id/tenantid) vem SEMPRE do tenant resolvido, nunca do
 * objeto `config`. A configuração que desce da nuvem traz o `id`/`tenantid` da
 * LINHA de origem (`global_config` / `default`); ao subir de volta, esses campos
 * faziam o app gravar nessa mesma linha — era por isso que `config_<TENANT>`
 * nunca nascia e a leitura caía sempre no `global_config`.
 */
export const buildConfigCloudPayload = (
  config: Omit<InventoryState, 'assets'> | Record<string, unknown>,
  tenantid?: string | string[]
): { configId: string; tenantid: string; payload: Record<string, unknown> } | null => {
  // Filtra apenas os campos que sabemos que existem na tabela para evitar erros de coluna inexistente
  // IMPORTANTE: battery_saver é omitido para garantir compatibilidade estrita até que o backend processe a nova estrutura
  const allowedKeys = [
    'id',
    'companies',
    'last_updated',
    'status',
    'editable_fields',
    'qr_code_fields',
    'scanner_mode',
    'scan_feedback_mode',
    'inventory_search_mode',
    'immersive_mode',
    'dark_mode',
    'protheus_integration_enabled',
    'protheus_api_url',
    'mandatory_photo_on_divergence',
    'mandatory_photo_on_new_item',
    'database_mode',
    'tenantid'
  ];

  // Mapeamento de camelCase para snake_case
  const mapping: Record<string, string> = {
    'lastUpdated': 'last_updated',
    'editableFields': 'editable_fields',
    'qrCodeFields': 'qr_code_fields',
    'scannerMode': 'scanner_mode',
    'scanFeedbackMode': 'scan_feedback_mode',
    'inventorySearchMode': 'inventory_search_mode',
    'immersiveMode': 'immersive_mode',
    'darkMode': 'dark_mode',
    'protheusIntegrationEnabled': 'protheus_integration_enabled',
    'protheusApiUrl': 'protheus_api_url',
    'mandatoryPhotoOnDivergence': 'mandatory_photo_on_divergence',
    'mandatoryPhotoOnNewItem': 'mandatory_photo_on_new_item',
    'databaseMode': 'database_mode'
  };

  const source = config as unknown as Record<string, unknown>;

  // `default` é o tenant da linha global (sentinela), não um contrato: gravar
  // com ele criava uma linha `config_default` que ninguém reivindica.
  const INVALID_TENANTS = new Set(['', 'undefined', 'null', 'default']);
  const isInvalidTenant = (value: unknown) => {
    const raw = value === undefined || value === null ? '' : String(value).trim();
    return INVALID_TENANTS.has(raw.toLowerCase());
  };

  // Ordem de resolução: tenant explícito do chamador → tenant válido dentro da
  // própria config → tenant desta sessão (localStorage/sessionStorage), que só
  // serve de último recurso: um contrato antigo guardado no aparelho não pode
  // receber a configuração de outro contrato.
  // Um candidato inválido é saltado: o próximo válido assume o destino.
  const cleanTenantidRaw = [
    Array.isArray(tenantid) ? tenantid[0] : tenantid,
    source.tenantid,
    readLocalTenantId(),
    readSessionTenantId()
  ]
    .map(candidate => (candidate === undefined || candidate === null ? '' : String(candidate).trim()))
    .find(candidate => !isInvalidTenant(candidate)) || '';

  if (!cleanTenantidRaw) return null;

  const cleanTenant = encodeURIComponent(cleanTenantidRaw.replace(/[%_\s]+/g, ''));
  if (!cleanTenant || isInvalidTenant(cleanTenant)) return null;

  const configId = `config_${cleanTenant}`;
  const payload: Record<string, unknown> = {
    id: configId,
    tenantid: cleanTenant
  };

  Object.keys(source).forEach(key => {
    const dbKey = mapping[key] || key;
    // Omitimos explicitamente o batterySaver ou battery_saver para garantir a blindagem do payload
    if (key === 'batterySaver' || key === 'battery_saver' || dbKey === 'battery_saver') {
      return;
    }
    // Identidade nunca vem do objeto (ver comentário da função).
    if (dbKey === 'id' || dbKey === 'tenantid') return;
    if (!allowedKeys.includes(dbKey)) return;
    const val = source[key];
    // Impedimos o envio de campos nulos ou indefinidos de infraestrutura para evitar a quebra do interceptor do v2.6
    if (val !== undefined && val !== null) {
      payload[dbKey] = val;
    }
  });

  return { configId, tenantid: cleanTenant, payload };
};

/**
 * LISTA DE FILIAIS DO CONTRATO — sem baixar ativos.
 *
 * O Boot Loader deixou de baixar o contrato inteiro quando o perfil não fixa
 * filial: ele abre a seleção. Mas num aparelho novo a lista vinha dos dados
 * locais (vazios), e o usuário ficava preso. Esta consulta puxa SÓ a coluna
 * `filial` (paginada) para montar a lista de unidades do contrato.
 *
 * Muro SRE: sem tenantid não consulta nada — jamais lista filiais de outro
 * contrato.
 */
/**
 * UM pedido ao servidor: `unit_names(p_tenantid)` devolve os nomes DISTINTOS do
 * contrato (5 linhas, neste caso) em vez de 13 páginas de 1000 linhas do
 * `assets?select=filial` — que existia só para extrair 5 nomes.
 *
 * Devolve `null` quando a função ainda não existe no projeto (migração por
 * aplicar) ou quando o pedido falha: o chamador cai na paginação antiga, para
 * uma base sem a migração continuar a funcionar em vez de ficar sem filiais.
 * `[]` é resposta legítima (o contrato não tem filiais) e NÃO cai na paginação.
 */
const fetchUnitNamesViaRpc = async (tenant: string): Promise<string[] | null> => {
  const client = supabase as unknown as {
    rpc?: (fn: string, args: Record<string, unknown>) => PromiseLike<{
      data: unknown;
      error: { message?: string; code?: string } | null;
    }>;
  } | null;
  if (!client || typeof client.rpc !== 'function') return null;

  try {
    const { data, error } = await client.rpc('unit_names', { p_tenantid: tenant });
    if (error) {
      logger.warn('>>> [Unidades] Função unit_names indisponível:', error.message || error.code || 'sem detalhe');
      return null;
    }
    const linhas = Array.isArray(data) ? (data as Array<string | { filial?: string | null }>) : [];
    return normalizeUnitNames(linhas);
  } catch (err) {
    logger.warn('>>> [Unidades] Erro na função unit_names:', err);
    return null;
  }
};

/**
 * Reserva: paginação de `assets?select=filial` (uma página de 1000 por pedido).
 * Fica para as bases onde a função `unit_names` ainda não foi criada.
 */
const fetchUnitNamesPaged = async (tenant: string): Promise<string[]> => {
  const PAGE = 1000;
  const nomes = new Set<string>();

  try {
    for (let start = 0; start < 50000; start += PAGE) {
      const { data, error } = await supabase
        .from('assets')
        .select('filial')
        .eq('tenantid', tenant)
        .order('filial', { ascending: true })
        .range(start, start + PAGE - 1);

      if (error) {
        logger.warn('>>> [Unidades] Falha ao listar filiais do contrato:', error.message);
        break;
      }

      const linhas = (data || []) as Array<{ filial?: string | null }>;
      linhas.forEach(linha => nomes.add(String(linha.filial || '')));
      if (linhas.length < PAGE) break;
    }
  } catch (err) {
    logger.warn('>>> [Unidades] Erro ao listar filiais do contrato:', err);
  }

  return normalizeUnitNames(Array.from(nomes));
};

export const fetchUnitNamesFromCloud = async (tenantid?: string | null): Promise<string[]> => {
  if (!supabase || !navigator.onLine) return [];

  const tenant = String(tenantid || '').trim().toUpperCase();
  if (!tenant) {
    logger.warn('>>> [SRE ISOLAMENTO] Lista de filiais sem contrato resolvido: abortando (não lista unidades de outros contratos).');
    return [];
  }

  const viaRpc = await fetchUnitNamesViaRpc(tenant);
  if (viaRpc) {
    logger.info(`>>> [Unidades] ${viaRpc.length} filial(is) do contrato ${tenant} numa única consulta (unit_names).`);
    return viaRpc;
  }

  const filiais = await fetchUnitNamesPaged(tenant);
  logger.info(`>>> [Unidades] ${filiais.length} filial(is) listada(s) do contrato ${tenant} (sem baixar ativos).`);
  return filiais;
};

export const syncConfigToCloud = async (config: Omit<InventoryState, 'assets'>, tenantid?: string | string[]) => {
  if (getDatabaseMode() === 'INTERNAL') return;
  if (!supabase || !navigator.onLine) return;

  const built = buildConfigCloudPayload(config, tenantid);
  if (!built) {
    // Autosave em segundo plano sem contrato resolvido (logout, dono global
    // antes de escolher o contrato, base ainda vazia): NÃO é perda de sessão.
    // Antes este caminho disparava `gbr_session_expired`, que encerrava a
    // sessão e mostrava "SESSÃO EXPIRADA · o envio das configurações foi
    // bloqueado" a quem só estava a navegar. A expiração real continua a ser
    // tratada pelo listener de auth do Supabase; aqui só se ignora o envio.
    logger.warn('>>> [Session] syncConfigToCloud ignorado: sem contrato (tenantid) para isolar a configuração — sessão preservada.');
    return; // Interrompe a operação de sync
  }

  const { configId, tenantid: tenant, payload } = built;

  const { error } = await supabase
    .from('inventory_config')
    .upsert(payload, { onConflict: 'id' });

  if (error) {
    logger.error('Error syncing config to Supabase:', error);
    // Diagnóstico durável: antes, uma falha aqui só existia na consola do
    // aparelho e `config_<TENANT>` ficava a faltar sem rasto nenhum.
    void logAuditEvent({
      user_email: 'system',
      action: 'CONFIG_SYNC_FAIL',
      table_name: 'inventory_config',
      record_id: configId,
      details: `Falha ao gravar ${configId} (Code: ${error.code || 'sem código'}): ${error.message}`,
      tenantid: tenant,
      origin: 'SYNC'
    }).catch(() => { /* auditoria é diagnóstico: nunca derruba o fluxo */ });
    throw error;
  }
};

/**
 * Fetches user permissions/profile from Supabase database
 * This is used after Protheus authentication
 */
export const getUserPermissions = async (email: string) => {
  if (getDatabaseMode() === 'INTERNAL') return { isAdmin: false };
  if (!supabase) return { isAdmin: false };

  try {
    const { data, error } = await supabase
      .from('user_permissions')
      .select('*')
      .eq('email', email.toLowerCase())
      .single();

    if (error) {
      if (error.code === 'PGRST116') { // Record not found
        return { isAdmin: false };
      }
      logger.error('Error fetching permissions:', error);
      return { isAdmin: false };
    }

    return data;
  } catch (err) {
    logger.error('Unexpected error fetching permissions:', err);
    return { isAdmin: false };
  }
};

/**
 * Busca o e-mail de um usuário pelo username na tabela user_permissions
 */
export const getEmailByUsername = async (username: string): Promise<string | null> => {
  if (getDatabaseMode() === 'INTERNAL') return null;
  if (!supabase) return null;

  try {
    // O login por username acontece ANTES do signIn: `anon` já não lê a tabela
    // user_permissions. A RPC devolve só o e-mail, por igualdade exata.
    const viaRpc = await supabase.rpc('email_by_username', { p_username: username.trim() });
    if (!viaRpc.error) {
      return typeof viaRpc.data === 'string' && viaRpc.data ? viaRpc.data : null;
    }

    // Fallback para bases onde a função ainda não foi criada: a tabela só é
    // legível com sessão, por isso sem ela o resultado é null (não rebenta).
    const fetchPromise = supabase
      .from('user_permissions')
      .select('email')
      .ilike('username', username.trim())
      .maybeSingle();

    const result = await Promise.race([
      fetchPromise,
      new Promise<null>((_, reject) => setTimeout(() => reject(new Error("DB_TIMEOUT")), 3000))
    ]).catch(err => {
      logger.warn('[Supabase] Timeout ao buscar e-mail por username:', err.message);
      return { data: null, error: { message: err.message } };
    }) as any; // eslint-disable-line @typescript-eslint/no-explicit-any

    if (result.error) {
      logger.error('Erro ao buscar e-mail por username:', result.error);
      return null;
    }

    return result.data?.email || null;
  } catch (err) {
    logger.error('Erro inesperado ao buscar e-mail por username:', err);
    return null;
  }
};

/**
 * Provisiona um usuário no Supabase Auth (Cria o login oficial)
 * Nota: Como é um SPA, usamos signUp. Para evitar deslogar o admin,
 * criamos uma instância temporária do cliente.
 */
export const provisionUserInAuth = async (email: string, password?: string, username?: string, role?: string, tenantid?: string, name?: string, unitid?: string, units?: string[]): Promise<ProvisionResult> => {
  if (getDatabaseMode() === 'INTERNAL') throw new Error("Modo INTERNO não permite provisionamento na nuvem.");
  logger.info(`[Supabase] Provisionando usuário ${email}:`, { role, tenantid, unitid, units });
  if (!supabaseUrl || !supabaseAnonKey || !email || !password) {
    throw new Error('Dados insuficientes para provisionamento (E-mail ou Senha ausentes).');
  }

  try {
    // Criamos um cliente temporário para não afetar a sessão do Admin logado
    logger.info(`[Supabase] Criando cliente temporário para signUp de ${email}...`);
    const tempClient = createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        persistSession: false, // Importante: não salvar esta sessão no localStorage
        autoRefreshToken: false,
        detectSessionInUrl: false
      }
    });

    const { data, error } = await tempClient.auth.signUp({
      email: email.toLowerCase().trim(),
      password: password,
      options: {
        data: {
          username: username || email.split('@')[0],
          name: name || username || email.split('@')[0],
          role: role || 'AUDITOR',
          tenantid: tenantid || '',
          filial: unitid || '',
          units: units || (unitid ? [unitid] : []),
          provisioned_by: 'admin_dashboard'
        }
      }
    });
    
    if (error) {
      logger.warn(`[Supabase] Erro no signUp de provisionamento para ${email}:`, error);
      // Se o usuário já existe, não falhamos o processo inteiro, 
      // tentamos apenas atualizar as permissões na tabela
      if (error.message.includes('already registered') || error.status === 422) {
        logger.info(`[Supabase] Usuário já registrado no Auth. Tentando atualizar permissões para ${email}...`);
        
        if (supabase) {
          const { error: permError } = await supabase
            .from('user_permissions')
            .upsert([{
              email: email.toLowerCase().trim(),
              username: username || email.split('@')[0],
              name: name || username || email.split('@')[0],
              role: role || 'AUDITOR',
              is_admin: role === 'ADMIN' || role === 'MASTER',
              tenantid: tenantid || '',
              filial: unitid || '',
              units: units || (unitid ? [unitid] : []),
            }], { onConflict: 'email' });
            
          if (permError) {
            logger.error('[Supabase] Falha ao sincronizar permissões para usuário existente:', permError);
            throw permError;
          }
          return { user: { email }, existing: true };
        }
      }
      
      logger.error('[Supabase] Erro definitivo no signUp do Supabase:', error);
      if (error.message.includes('Database error saving new user')) {
        // Erro de backend: trigger de provisionamento em auth.users quebrado.
        // Diagnóstico/correção: docs/supabase_signup_500_diagnostico.sql
        throw new Error('O Supabase rejeitou o cadastro (500: trigger de provisionamento em auth.users). Execute docs/supabase_signup_500_diagnostico.sql no SQL Editor do Supabase para corrigir.');
      }
      throw error;
    }

    logger.info(`[Supabase] Usuário provisionado com sucesso no Auth:`, data.user?.email);

    // 2. Garante que o perfil exista na tabela user_permissions
    // Importante: Usamos o cliente principal (supabase) aqui, pois ele tem as permissões de escrita (se o RLS permitir)
    if (supabase && data.user) {
      logger.info(`[Supabase] Criando perfil na tabela user_permissions para o novo usuário ${email}...`);
      const normalizeValue = (val: string) => {
        if (!val) return '';
        const upper = val.toUpperCase();
        return (upper === 'DEFAULT' || upper === 'NULL' || upper === '0' || upper === 'default') ? '' : val;
      };
      const normalizeArray = (arr: unknown) => {
        if (!arr) return [];
        const array = Array.isArray(arr) ? arr : [arr];
        return array.map(v => String(v)).filter(v => normalizeValue(v) !== '');
      };
      const is_admin = role === 'ADMIN' || role === 'MASTER' || isAdminEmail(email);
      const normTenantid = normalizeValue(tenantid || '');
      const normUnitId = normalizeValue(unitid || '');

      const currentPayload = {
        id: data.user.id, // Sincroniza ID
        email: email.toLowerCase().trim(),
        username: username || email.split('@')[0],
        name: name || username || email.split('@')[0],
        role: role || 'AUDITOR',
        is_admin,
        tenantid: normTenantid,
        filial: normUnitId,
        units: normalizeArray(units || (normUnitId ? [normUnitId] : [])),
      };

      const { error: permError } = await supabase
        .from('user_permissions')
        .upsert([currentPayload], { onConflict: 'email' });
        
      if (permError) {
        logger.warn("⚠️ Usuário criado no Auth, mas erro ao criar permissões:", permError);
      } else {
        logger.info("✅ Perfil de permissões criado/atualizado na nuvem.");
      }
    }

    return data;
  } catch (err) {
    logger.error('Erro inesperado no provisionamento:', err);
    throw err;
  }
};

/**
 * Sincroniza a lista de usuários locais com a tabela de permissões no Supabase
 */
export const syncUsersToCloud = async (users: User[]) => {
  if (getDatabaseMode() === 'INTERNAL') return;
  if (!supabase || !users || users.length === 0) return;

  try {
    // SRE: nunca sincronizar usuários sem e-mail — upsert com e-mail vazio cria
    // linhas fantasmas em user_permissions (sem id de auth, impossíveis de logar
    // e imunes ao trigger on_auth_user_created). Também deduplica por e-mail.
    const seen = new Set<string>();
    const usersToSync = users.filter(u => u && u.email && String(u.email).trim() !== '').map(u => {
      const emailKey = String(u.email).trim().toLowerCase();
      if (seen.has(emailKey)) return null;
      seen.add(emailKey);
      const normalizeValue = (val: string) => {
        if (!val) return '';
        const upper = val.toUpperCase();
        return (upper === 'DEFAULT' || upper === 'NULL' || upper === '0' || upper === 'default') ? '' : val;
      };
      const normalizeArray = (arr: unknown) => {
        if (!arr) return [];
        const array = Array.isArray(arr) ? arr : [arr];
        return array.map(v => String(v)).filter(v => normalizeValue(v) !== '');
      };
      const is_admin = u.is_admin || u.isAdmin || u.role === 'ADMIN' || u.role === 'MASTER' || isAdminEmail(u.email);
      const tenantVal = normalizeValue(u.tenantid || u.tenantid || u.tenantid || '');
      const filialVal = normalizeValue(u.filial || u._unitid || u.unitid || '');
      return {
        email: emailKey,
        username: u.username,
        name: u.name || u.username,
        role: u.role,
        is_admin,
        tenantid: tenantVal,
        filial: filialVal,
        units: normalizeArray(u.units || (filialVal ? [filialVal] : []))
      };
    }).filter((x): x is NonNullable<typeof x> => x !== null);

    if (usersToSync.length === 0) {
      logger.warn('[Supabase] syncUsersToCloud: nenhum usuário válido (com e-mail) para sincronizar.');
      return;
    }

    // PROTEÇÃO SRE (não-destrutiva): um usuário local com tenantid VAZIO nunca
    // sobrescreve a atribuição usuário×contrato existente na NUVEM. A nuvem é a
    // fonte da verdade da atribuição; o dispositivo pode ter um cache antigo
    // (app_users) sem o contrato recém-atribuído — o upsert cego apagaria o
    // tenantid da nuvem (bug real: semorr@gmail.com perdeu o CICOPAL).
    const emptyTenantUsers = usersToSync.filter(u => !String(u.tenantid || '').trim());
    if (emptyTenantUsers.length > 0) {
      try {
        const { data: existing } = await supabase
          .from('user_permissions')
          .select('email, tenantid')
          .in('email', emptyTenantUsers.map(u => u.email));
        const cloudRows = (existing || []) as Array<{ email?: string | null; tenantid?: string | null }>;
        const cloudByEmail = new Map<string, { email?: string | null; tenantid?: string | null }>(
          cloudRows.map(r => [String(r.email || '').trim().toLowerCase(), r])
        );
        usersToSync.forEach(u => {
          if (String(u.tenantid || '').trim()) return;
          const cloud = cloudByEmail.get(String(u.email || '').trim().toLowerCase());
          if (cloud && String(cloud.tenantid || '').trim()) {
            u.tenantid = String(cloud.tenantid).trim();
          }
        });
      } catch (err) {
        // Falha ao consultar a nuvem → preserva o que veio do local (nada é
        // pior que um sync que trava o login); a proteção segue nos demais runs.
        logger.warn('[Supabase] syncUsersToCloud: falha ao preservar tenant da nuvem:', err);
      }
    }

    const { error } = await supabase
      .from('user_permissions')
      .upsert(usersToSync, { onConflict: 'email' });

    if (error) {
      logger.error('Erro ao sincronizar usuários com Supabase:', error);
      throw error;
    }
    
    logger.info(`[Supabase] Sincronização de ${usersToSync.length} usuários concluída.`);
  } catch (err) {
    logger.error('Erro inesperado na sincronização de usuários:', err);
    throw err;
  }
};

/**
 * Remove um usuário da tabela de permissões na nuvem
 */
export const deleteUserFromCloud = async (email: string) => {
  if (getDatabaseMode() === 'INTERNAL') return;
  if (!supabase) return;
  
  try {
    const { error } = await supabase
      .from('user_permissions')
      .delete()
      .eq('email', email.toLowerCase().trim());
      
    if (error) {
      logger.error('Erro ao deletar usuário do Supabase:', error);
      throw error;
    }
  } catch (err) {
    logger.error('Erro inesperado ao deletar usuário:', err);
    throw err;
  }
};

/**
 * Busca todos os usuários da tabela de permissões (apenas para admins)
 */
export const fetchUsersFromCloud = async (tenantid?: string): Promise<User[]> => {
  if (getDatabaseMode() === 'INTERNAL') return [];
  if (!supabase) return [];

  try {
    logger.info(`[Supabase] Buscando usuários da nuvem (Tenant: ${tenantid || 'todos'})...`);
    let query = supabase.from('user_permissions').select('*');
    
    if (tenantid && tenantid !== '') {
      query = query.eq('tenantid', tenantid);
    }

    const { data, error } = await query;

    if (error) {
      logger.error('Erro ao buscar usuários do Supabase:', error);
      return [];
    }

    logger.info(`[Supabase] ${data?.length || 0} usuários encontrados na nuvem.`);
    
    if (data && data.length > 0) {
      const felipe = data.find((u: Record<string, unknown>) => String(u.email).toLowerCase() === 'felipe.messias@gmail.com');
      if (felipe) {
        logger.info('>>> [Supabase] Felipe found in cloud:', {
          email: felipe.email,
          tenantid: felipe.tenantid ?? felipe.tenantid ?? felipe.tenantid,
          filial: felipe.filial ?? felipe._unitid,
          units: felipe.units
        });
      }
    }

    return (data || []).map((u: Record<string, unknown>) => {
      const normalizeValue = (val: string) => {
        if (!val) return '';
        const upper = val.toUpperCase();
        return (upper === 'DEFAULT' || upper === 'NULL' || upper === '0' || upper === 'default') ? '' : val;
      };
      const normalizeArray = (arr: unknown) => {
        if (!arr) return [];
        const array = Array.isArray(arr) ? arr : [arr];
        return array.map(v => String(v)).filter(v => normalizeValue(v) !== '');
      };
      const uEmail = String(u.email || '');
      const is_admin = !!(u.is_admin || u.isAdmin || u.role === 'ADMIN' || u.role === 'MASTER' || isAdminEmail(uEmail));
      const tenantVal = normalizeValue(String(u.tenantid || ''));
      const filialVal = normalizeValue(String(u.filial || u._unitid || u.unitid || ''));
      return {
        username: String(u.username || uEmail.split('@')[0]),
        name: String(u.name || u.username || uEmail.split('@')[0]),
        email: uEmail,
        password: '', // Senhas não são expostas
        role: u.role as UserRole,
        is_admin,
        isAdmin: is_admin,
        mustChangePassword: false,
        tenantid: tenantVal,
        filial: filialVal,
        units: normalizeArray(u.units || (filialVal ? [filialVal] : []))
      };
    });
  } catch (err) {
    logger.error('Erro inesperado ao buscar usuários:', err);
    return [];
  }
};

/**
 * Busca um ativo específico pela etiqueta no Supabase (para consulta pública via QR Code)
 */
export const getAssetByTag = async (tag: string, tenantid?: string): Promise<Asset | null> => {
  if (!supabase) return null;

  try {
    let query = supabase
      .from('assets')
      .select('*')
      .eq('etiqueta', tag.toUpperCase().trim());
    
    // Tenta filtrar por _is_deleted se a coluna existir (soft delete)
    // Se falhar, o Supabase retornará erro 42703 (undefined_column)
    query = query.or('_is_deleted.is.null,_is_deleted.eq.false');
    
    if (tenantid) {
      query = query.eq('tenantid', tenantid);
    }

    const { data, error } = await query.single();

    if (error) {
      // Se o erro for coluna inexistente, tentamos sem o filtro de soft delete
      if (error.code === '42703' && error.message?.includes('_is_deleted')) {
        let retryQuery = supabase
          .from('assets')
          .select('*')
          .eq('etiqueta', tag.toUpperCase().trim());
        
        if (tenantid) {
          retryQuery = retryQuery.eq('tenantid', tenantid);
        }
        
        const { data: retryData, error: retryError } = await retryQuery.single();
        if (retryError && retryError.code !== 'PGRST116') {
          logger.error('Erro ao buscar ativo por etiqueta (retry):', retryError);
          return null;
        }
        return retryData ? mapCloudAssetRow(retryData as Record<string, unknown>) : null;
      }

      if (error.code !== 'PGRST116') {
        logger.error('Erro ao buscar ativo por etiqueta:', error);
      }
      return null;
    }

    // A linha do Postgres chega com `conferido`/`auditor`/`data_leitura`, nomes
    // que o app não lê: sem a conversão, um ativo conferido na nuvem abria por
    // QR Code como «pendente» e sem autor/data.
    return mapCloudAssetRow(data as Record<string, unknown>);
  } catch (err) {
    logger.error('Erro inesperado ao buscar ativo:', err);
    return null;
  }
};

export interface FetchInventoryOptions {
  /**
   * Permite a busca SEM filtro de tenantid (todos os contratos). Uso EXCLUSIVO
   * de ações explícitas do dono (ex.: download de backup completo da nuvem).
   * Nunca habilitar no boot/sync automático — vazaria dados de outros contratos.
   */
  allowUnscoped?: boolean;
  /**
   * Etapa 5b (FLUXO_ACESSO_INICIAL) — delta sync: quando fornecido (ISO de um
   * checkpoint), baixa APENAS os ativos com updated_at MAIOR que este valor.
   * Ausente = pull completo (comportamento padrão).
   */
  since?: string;
  /**
   * Etapa 5b — grava/avança o checkpoint de [tenant|filial] com o updated_at
   * máximo do pull ao final, para o próximo sync virar delta (monotônico).
   */
  trackCheckpoint?: boolean;
}

/**
 * Pulls em andamento por chave [tenantid|unidade] — deduplicação de request
 * (Etapa 1 do FLUXO_ACESSO_INICIAL). Quando o Boot Loader, o sync do auto-login
 * e o boot effect disparam fetchFullInventory ao mesmo tempo para o MESMO
 * contrato, TODOS compartilham uma única paginação de rede em vez de baixar
 * o contrato inteiro 2-3× em paralelo.
 */
const pendingPulls = new Map<string, Promise<{ assets: Asset[]; config: Partial<InventoryState> } | null>>();

/**
 * Tecto de um pull completo/delta de [contrato|filial].
 *
 * A paginação fala com a nuvem sem limite de tempo. Um pedido pendurado prendia
 * quem o espera (o ecrã «SINCRONIZANDO BASE» ficava a rodar sem fim) e, pior,
 * ficava no mapa de dedup: todos os pulls seguintes para o mesmo
 * [contrato|filial] herdavam a mesma promessa morta. Com o tecto a promessa
 * rejeita e sai do mapa — o chamador avisa o operador e pode tentar de novo.
 * Um pull de 12.636 linhas a 1.000/página são 13 idas à rede; 2 minutos é
 * folgado para uma filial e curto que baste para não parecer travado.
 */
const PULL_TOTAL_TIMEOUT_MS = 120_000;

/**
 * Tecto de UMA página do pull — e, ao contrário do tecto total, com abort REAL.
 *
 * O tecto do pull inteiro liberta quem espera, mas deixa o `fetch` da página
 * pendurado no WebView: o socket fica aberto e o pedido seguinte herda a mesma
 * ligação morta. Aqui o `AbortController` mata o pedido — a página que não
 * responde em 25 s é abandonada, o pull rejeita com `TempoEsgotadoError` e o
 * ecrã devolve o controlo ao operador.
 */
const PULL_PAGE_TIMEOUT_MS = 25_000;

/**
 * Tecto de páginas de um pull (200 × 1.000 = 200.000 linhas).
 *
 * Existe para o caso em que o servidor devolve sempre a mesma página (proxy ou
 * pooler que ignora o `Range`, `max-rows` diferente do esperado): aí
 * `pageData.length === PAGE_SIZE` para sempre e o `while` nunca terminava —
 * o ecrã ficava a «baixar dados da nuvem» indefinidamente e a memória crescia
 * sem fim.
 */
const PULL_MAX_PAGES = 200;

export const fetchFullInventory = async (
  tenantid?: string | string[], 
  unitid?: string,
  onProgress?: (processed: number, total: number) => void,
  onComplete?: (config: Partial<InventoryState>) => void,
  options?: FetchInventoryOptions
): Promise<{ assets: Asset[], config: Partial<InventoryState> } | null> => {
  if (!supabase || !navigator.onLine) return null;

  let resolvedTenantid: string | string[] | undefined = tenantid;

  // Se resolvedTenantid for undefined, null, string "undefined" ou vazio, resolvemos via estado da sessão/perfil
  if (!resolvedTenantid || resolvedTenantid === 'undefined' || (Array.isArray(resolvedTenantid) && resolvedTenantid.length === 0)) {
    logger.info(">>> [Supabase Param check] tenantid recebido como indefinido ou vazio. Resolvendo via Sessão Suprema do Usuário...");
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (session?.user?.email) {
        // Resolver o perfil é uma ida à rede ANTES do tecto do pull: sem
        // limite, uma sessão pendurada prendia o ecrã antes de começar.
        const profile = await comTecto(
          ensureUserProfile(session.user.email, undefined, session.user.id),
          15_000,
          'perfil do usuário (resolução do contrato)'
        );
        if (profile) {
          resolvedTenantid = profile.tenantid || undefined;
          logger.info(`>>> [Supabase Param resolved] tenantid sanitizado de undefined para perfil real: ${JSON.stringify(resolvedTenantid)}`);
        }
      }
    } catch (authErr) {
      logger.warn(">>> [Supabase Param err] Falha ao resolver tenantid via Auth Check:", authErr);
    }
  }

  // SRE ISOLAMENTO: nunca baixar sem contrato. Se o tenantid não foi resolvido
  // (nem explícito nem via perfil), aborta — JAMAIS busca todos os contratos e
  // mistura os mundos dos clientes (ex.: CICOPAL + CLIENTETESTE na mesma base).
  if (!resolvedTenantid && !options?.allowUnscoped) {
    logger.error('>>> [SRE ISOLAMENTO] fetchFullInventory sem tenantid resolvido. Abortando para não vazar dados de outros contratos.');
    return null;
  }

  // Deduplicação de request: se já existe um pull EM ANDAMENTO para o mesmo
  // [tenantid|unidade], compartilha a mesma promise — uma única paginação.
  const firstTenant = Array.isArray(resolvedTenantid) ? resolvedTenantid[0] : resolvedTenantid;
  const pullKey = `${pullDedupKey(firstTenant, unitid)}${options?.allowUnscoped ? '|U' : '|S'}`;
  const inFlight = pendingPulls.get(pullKey);
  if (inFlight) {
    logger.info(`>>> [Sync] Pull em andamento para ${pullKey}. Deduplicando chamadas concorrentes (Etapa 1).`);
    return inFlight;
  }

  const promise = comTecto(
    fetchFullInventoryImpl(resolvedTenantid, unitid, onProgress, onComplete, options),
    PULL_TOTAL_TIMEOUT_MS,
    'pull do contrato'
  );
  pendingPulls.set(pullKey, promise);
  void promise
    .finally(() => {
      if (pendingPulls.get(pullKey) === promise) pendingPulls.delete(pullKey);
    })
    .catch(() => { /* rejeição já tratada pelo chamador original */ });
  return promise;
};

/**
 * Implementação real da paginação. Nunca chamar diretamente fora do wrapper
 * fetchFullInventory (que resolve o tenantid e deduplica requisições).
 */
/**
 * A conferência de UMA linha da nuvem, numa só regra.
 *
 * A coluna `conferido` (scripts/assets-conferencia.sql) manda; `status` com
 * CONFERIDO é o marcador legado e continua a valer quando o script ainda não
 * correu. A flag e a coluna de auditoria leem-se pelo predicado — o mesmo dos
 * ecrãs —, para o `conferido` da nuvem (`true`, 1, '1', 'true') não valer menos
 * lá do que no aparelho. Nenhuma leitura da nuvem repete esta derivação.
 */
const conferidoDaNuvem = (row: Record<string, unknown>): boolean =>
  isConferido({
    _conferido: row.conferido,
    AUDITOR_STATUS_CONFERENCIA: row.AUDITOR_STATUS_CONFERENCIA
  }) || String(row.status || '').toUpperCase().includes('CONFERIDO');

/**
 * Os campos de conferência de uma linha da nuvem, no vocabulário do app.
 *
 * É o único sítio que traduz `conferido`/`auditor`/`data_leitura` para
 * `_conferido`/`_auditor`/`_dataLeitura` — tanto o runtime (`mapCloudAssetRow`)
 * como o laudo da campanha (`comConferenciaLocal`) passam por aqui.
 */
const camposDeConferencia = (row: Record<string, unknown>): Record<string, unknown> => {
  const auditor = row.auditor !== undefined && row.auditor !== null ? String(row.auditor).trim() : '';
  const dataLeitura = row.data_leitura !== undefined && row.data_leitura !== null ? String(row.data_leitura) : '';

  return {
    _conferido: conferidoDaNuvem(row),
    ...(auditor ? { _auditor: auditor } : {}),
    ...(dataLeitura ? { _dataLeitura: dataLeitura } : {}),
  };
};

/**
 * Acrescenta à linha CRUA a conferência no vocabulário do app, sem mexer em
 * mais nada.
 *
 * É o que o laudo da campanha arquiva e conta. Ali a linha é artefacto fiscal:
 * `tenantid`/`filial` ficam exatamente como estavam no Postgres e não entra o
 * `unitid` legado — por isso NÃO se usa `mapCloudAssetRow`, que normaliza a
 * identidade para o runtime.
 */
export const comConferenciaLocal = (row: Record<string, unknown>): Record<string, unknown> => ({
  ...row,
  ...camposDeConferencia(row),
});

/**
 * Converte uma linha do Postgres em `Asset`, preservando a CONFERÊNCIA.
 *
 * O upsert só envia colunas do schema remoto, e a conferência (quem conferiu e
 * quando) não tinha coluna: reinstalar o app devolvia a base sem autor nem data.
 * Com `scripts/assets-conferencia.sql` aplicado, as colunas `conferido`,
 * `auditor` e `data_leitura` vêm na linha. Sem elas, `status = 'CONFERIDO'`
 * continua a bastar para o item voltar marcado como conferido (só perde
 * autor/data, que a nuvem nunca guardou).
 */
export const mapCloudAssetRow = (row: Record<string, unknown>): Asset => {
  const tId = String(row.tenantid || '').trim().toUpperCase();
  const uId = String(row.filial || row.unit_id || row.unitid || '').trim().toUpperCase();
  // PONTE GPS: a nuvem devolve o ponto em `gps_lat`/`gps_lng`, mas a ficha
  // (`AssetDetail`) e o mapa de calor leem `latitude`/`longitude`. Sem esta
  // conversão a base descia com o GPS na linha crua e a ficha abria vazia.
  const gps = assetGpsPair(row);

  return {
    ...(row as unknown as Asset),
    id: row.id as string | number,
    tenantid: tId,
    filial: uId,
    unitid: uId, // Legado
    ...(gps ? { latitude: gps.lat, longitude: gps.lng, gps_lat: gps.lat, gps_lng: gps.lng } : {}),
    // QUALIDADE DO PONTO: `gps_accuracy`/`gps_source`/`gps_at` da nuvem →
    // trio local. Sem esta ponte o ponto fraco de outro aparelho parecia bom.
    ...camposGpsDaNuvem(row),
    ...camposDeConferencia(row),
    // LOCAL ONDE FOI ENCONTRADO: `local_master` da nuvem → `_localMaster`.
    // Sem esta ponte o pull/restauro descia o ativo sem o local auditado.
    ...localMasterDaNuvem(row),
    // ÁREA DO INVENTÁRIO: `area_id` da nuvem → `areaId`/`areaName`. Sem esta
    // ponte o pull/restauro devolvia o ativo conferido sem a área escolhida.
    ...areaDaNuvem(row),
    // ORIGEM DO INVENTÁRIO: `origem_conferencia` → `_origemConferencia`. Sem
    // esta ponte o pull devolvia o ativo conferido sem a tela que o conferiu e
    // o filtro do mapa contava todos como inventário.
    ...(String(row.origem_conferencia ?? '').trim()
      ? { _origemConferencia: String(row.origem_conferencia).trim() }
      : {}),
    // EXCLUSÃO: `is_deleted` da nuvem volta ao vocabulário local para que as
    // listas escondam o registo como escondem um apagado neste aparelho. A
    // linha continua a descer e a ficar gravada: o restauro e a auditoria
    // precisam do registo, não de um buraco na base.
    _is_deleted: normalizeFlag(row.is_deleted) ? 1 : 0,
  };
};

/**
 * Converte a linha de `inventory_config` na parte de configuração do estado.
 *
 * Os campos de IDENTIDADE da linha ficam de fora: `id`, `tenantid`, `filial`,
 * `data`, `metadata`, `created_at` e `updated_at`. Não são política do contrato:
 * dentro do estado, qualquer gravador que fizesse spread os copiava de volta
 * para o payload — foi assim que a configuração voltava sempre para a linha de
 * origem (`global_config`, tenant `default`) em vez de `config_<TENANT>`.
 */
const CONFIG_REVERSE_MAPPING: Record<string, string> = {
  'last_updated': 'lastUpdated',
  'editable_fields': 'editableFields',
  'qr_code_fields': 'qrCodeFields',
  'scanner_mode': 'scannerMode',
  'scan_feedback_mode': 'scanFeedbackMode',
  'inventory_search_mode': 'inventorySearchMode',
  'immersive_mode': 'immersiveMode',
  'dark_mode': 'darkMode',
  'battery_saver': 'batterySaver',
  'protheus_integration_enabled': 'protheusIntegrationEnabled',
  'protheus_api_url': 'protheusApiUrl',
  'mandatory_photo_on_divergence': 'mandatoryPhotoOnDivergence',
  'mandatory_photo_on_new_item': 'mandatoryPhotoOnNewItem',
  'database_mode': 'databaseMode'
};

const CONFIG_IDENTITY_KEYS = new Set([
  'id',
  'tenantid',
  'tenantId',
  'filial',
  'data',
  'metadata',
  'created_at',
  'createdAt',
  'updated_at',
  'updatedAt'
]);

export const mapCloudConfigRow = (
  row: Record<string, unknown> | null | undefined
): Partial<InventoryState> => {
  const mapped: Record<string, unknown> = {};
  if (!row) return mapped as Partial<InventoryState>;

  Object.keys(row).forEach(key => {
    if (CONFIG_IDENTITY_KEYS.has(key)) return;
    const camelKey = CONFIG_REVERSE_MAPPING[key] || key;
    // LISTAS DO ESTADO: a coluna `companies` de `inventory_config` pode estar
    // nula (nunca houve carga de filiais) e era copiada tal e qual para o
    // estado — `companies: null` rebentava o `.map` do painel. Só entra quem é
    // mesmo array; a regra única (`listasDoEstado`) reconstrói o resto.
    if (camelKey === 'companies' || camelKey === 'assets') {
      if (!Array.isArray(row[key])) return;
    }
    mapped[camelKey] = row[key];
  });

  return mapped as Partial<InventoryState>;
};

const fetchFullInventoryImpl = async (
  resolvedTenantid: string | string[] | undefined,
  unitid?: string,
  onProgress?: (processed: number, total: number) => void,
  onComplete?: (config: Partial<InventoryState>) => void,
  options?: FetchInventoryOptions
): Promise<{ assets: Asset[], config: Partial<InventoryState> } | null> => {
  if (!supabase) return null;
  // F0: pull completo × delta — nome da métrica pela opção `since`.
  const pullStartedAt = startPerf();

  logger.info(`>>> [Supabase] fetchFullInventory para tenantid: ${JSON.stringify(resolvedTenantid)}, unitid: ${unitid || 'GERAL'}`);

  try {
    // 1. Busca todos os ativos filtrados por tenantid e opcionalmente unitid (PAGINADO)
    let assets: Asset[] = [];
    // 1.000/página (limite do PostgREST por requisição): 7 idas à rede para
    // 7.000 registos, em vez das 35 que a paginação de 200 exigia.
    const PAGE_SIZE = 1000;
    let from = 0;
    let hasMore = true;
    let paginas = 0;
    let primeiroIdAnterior: string | null = null;

    logger.info(`>>> [Supabase] Iniciando busca paginada de ativos...`);

    while (hasMore) {
      let q = supabase
        .from('assets')
        .select('*')
        .range(from, from + PAGE_SIZE - 1);
      
      if (resolvedTenantid) {
        if (Array.isArray(resolvedTenantid)) q = q.in('tenantid', resolvedTenantid);
        else q = q.eq('tenantid', resolvedTenantid);
      }
      
      if (unitid && unitid !== '' && unitid.toUpperCase() !== 'TODAS') {
        const cleanUnitId = unitid.toUpperCase().replace(/_/g, ' ').trim();
        q = q.eq('filial', cleanUnitId);
      }

      // ETAPA 5b (FLUXO_ACESSO_INICIAL): delta sync — quando `since` é
      // fornecido (checkpoint do último pull), baixa apenas os ativos
      // atualizados depois dele (updated_at > checkpoint).
      if (options?.since) {
        q = q.gt('updated_at', options.since);
      }

      // UMA PÁGINA COM TECTO E ABORT: página que não responde em
      // `PULL_PAGE_TIMEOUT_MS` é abortada (o socket morre) e o pull rejeita —
      // não fica nenhum pedido pendurado a segurar o ecrã.
      const controladorPagina = new AbortController();
      const timerPagina = setTimeout(() => controladorPagina.abort(), PULL_PAGE_TIMEOUT_MS);
      let pageData: Record<string, unknown>[] | null = null;
      let assetsError: { code?: string; message?: string } | null = null;
      try {
        const resposta = await q.abortSignal(controladorPagina.signal);
        pageData = (resposta.data as Record<string, unknown>[] | null) ?? null;
        assetsError = (resposta.error as { code?: string; message?: string } | null) ?? null;
      } catch (erroPagina) {
        if (controladorPagina.signal.aborted) {
          throw new TempoEsgotadoError(`pull do contrato (página ${paginas + 1})`, PULL_PAGE_TIMEOUT_MS);
        }
        throw erroPagina;
      } finally {
        clearTimeout(timerPagina);
      }
      
      if (assetsError) {
        logger.error(`[Supabase] Erro em fetchFullInventory (Paginação ${from}): ${assetsError.code} - ${assetsError.message}`, assetsError);
        // SESSÃO EXPIRADA NA DESCIDA: o 42501 pode ser o pedido a chegar como
        // `anon` porque o token do Supabase expirou (ou nunca existiu). Isso não
        // é falta de GRANT nem falha de canal: é reentrada. Sobe como
        // `SessaoNuvemAusenteError` para o App parar a descida e abrir o
        // formulário de e-mail e senha — antes, o operador ficava com o ecrã em
        // «SINCRONIZANDO BASE» e um «permission denied» que não dizia o que
        // fazer.
        const recusaDePrivilegio =
          assetsError.code === '42501' ||
          /permission denied|row-level security/i.test(String(assetsError.message ?? ''));
        if (recusaDePrivilegio && (await estadoDaSessaoNuvem()) === 'ausente') {
          throw new SessaoNuvemAusenteError(
            'Sessão da Nuvem expirada — o pedido chegou como anon. Entre com e-mail e senha para baixar a base.'
          );
        }
        // O erro do PostgREST NÃO é uma instância de `Error`: lançá-lo cru fazia
        // o chamador cair no ramo genérico («erro de tráfego»). Sobe já legível,
        // com código, detalhe e dica.
        throw new SupabaseNetworkException(
          `Falha ao baixar a base da Nuvem (lote ${from}–${from + PAGE_SIZE - 1}): ${descreverErroNuvem(assetsError)}`
        );
      }

      if (pageData && pageData.length > 0) {
        paginas += 1;
        const primeiroId = String((pageData[0] as Record<string, unknown>).id ?? '');
        // GUARDA DE PAGINAÇÃO: a mesma página duas vezes seguidas significa que
        // o servidor ignorou o `Range` — sem esta paragem o `while` repetia a
        // mesma descida para sempre.
        if (primeiroId !== '' && primeiroId === primeiroIdAnterior) {
          logger.error(`>>> [Supabase] Página repetida no pull (primeiro id ${primeiroId}). A encerrar a paginação para não repetir a mesma descida sem fim.`);
          hasMore = false;
        } else if (paginas >= PULL_MAX_PAGES) {
          logger.error(`>>> [Supabase] Pull atingiu o tecto de ${PULL_MAX_PAGES} páginas (${assets.length} ativos). A encerrar a paginação; o que desceu fica gravado.`);
          hasMore = false;
        }
        primeiroIdAnterior = primeiroId || primeiroIdAnterior;
        const mappedPage = pageData.map((a: Record<string, unknown>) => mapCloudAssetRow(a));
        
        assets = [...assets, ...mappedPage];
        logger.info(`>>> [Supabase] Carregados ${assets.length} ativos...`);

        if (onProgress) {
          onProgress(assets.length, 12636);
        }
        
        if (pageData.length < PAGE_SIZE) {
          hasMore = false;
        } else {
          from += PAGE_SIZE;
          // Yield to main thread to keep UI responsive
          await new Promise(resolve => setTimeout(resolve, 0));
        }
  } else {
    hasMore = false;
  }
}    logger.info(`>>> [Supabase] Busca concluída. Total: ${assets.length} ativos.`);


    // 2. Busca a configuração
    const rawTenantid = resolvedTenantid 
      ? (Array.isArray(resolvedTenantid) ? resolvedTenantid[0] : resolvedTenantid)
      : '';
    // Sanitização rigorosa: envolve em encodeURIComponent, remove espaços em branco extras e símbolos % espúrios
    const cleanTenant = encodeURIComponent(String(rawTenantid).trim().replace(/[%_\s]+/g, ''));
    const configId = cleanTenant ? `config_${cleanTenant}` : 'global_config';
    
    logger.info(`>>> [Supabase] Buscando config para ID: ${configId}`);
    
    let config: Record<string, unknown> = {};
    try {
      const { data: configData, error: configError } = await supabase
        .from('inventory_config')
        .select('*')
        .eq('id', configId)
        .maybeSingle();

      if (configError) {
        throw configError;
      } else if (configData) {
        logger.info('>>> [Supabase] Config encontrada para o tenant.');
        config = configData;
      } else {
        logger.info('>>> [Supabase] Config não encontrada para o tenant. Tentando global_config...');
        const { data: globalConfigData, error: globalError } = await supabase
          .from('inventory_config')
          .select('*')
          .eq('id', 'global_config')
          .maybeSingle();
          
        if (globalError) {
          throw globalError;
        } else if (globalConfigData) {
          logger.info('>>> [Supabase] global_config encontrada.');
          config = globalConfigData;
        } else {
          logger.warn('>>> [Supabase] Nenhuma configuração encontrada (nem tenant nem global). Disparando erro simulado PGRST204.');
          throw new Error('PGRST204');
        }
      }
    } catch (err: unknown) {
      const errMsg = err instanceof Error ? err.message : String(err);
      logger.warn(`>>> [SRE Fail-Safe] Interceptando falha ao ler configs da nuvem (Error: ${errMsg}). Injetando config Fallback...`);
      config = { 
        id: configId, 
        tenantid: cleanTenant, 
        status_operacao: "ATIVO", 
        sincronia_automatica: false, 
        geocerca_ativa: false 
      };
    }

    // Sem id/tenantid: a identidade da linha não entra no estado (ver mapCloudConfigRow).
    const mappedConfig = mapCloudConfigRow(config as Record<string, unknown>);

    if (onComplete) {
      logger.info(`>>> [Supabase] Invocando onComplete() de forma atômica no final da paginação.`);
      await onComplete(mappedConfig);
    }

    // ETAPA 5b: grava/avança o checkpoint de [tenant|filial] com o updated_at
    // máximo do pull — o próximo sync passa a baixar só o delta. Apenas avança
    // (monotônico) e usa a MESMA chave de dedup ([tenant|unidade] em UPPER).
    if (options?.trackCheckpoint && assets.length > 0) {
      const firstTenant = Array.isArray(resolvedTenantid) ? resolvedTenantid[0] : resolvedTenantid;
      advanceSyncCheckpoint(pullDedupKey(firstTenant, unitid), computeMaxUpdatedAt(assets));
      logger.info(`>>> [Supabase] Checkpoint ${pullDedupKey(firstTenant, unitid)} avançado (delta ativo para a próxima sincronização).`);
    }

    recordPerf(options?.since ? 'pull.delta' : 'pull.full', pullStartedAt, {
      count: assets.length,
      meta: {
        tenantid: Array.isArray(resolvedTenantid) ? resolvedTenantid.join(',') : String(resolvedTenantid || ''),
        unitid: String(unitid || '')
      }
    });

    return {
      assets: assets,
      config: mappedConfig
    };
  } catch (err) {
    // A recusa da nuvem não pode virar `null`: `null` significa «não há base» e
    // o chamador anunciava «nenhum dado encontrado» quando o PostgREST tinha
    // respondido 42501/tabela ausente/RLS. O motivo sobe para quem chamou.
    logger.error(`Erro ao buscar o inventário na nuvem: ${descreverErroNuvem(err)}`, err);
    throw err;
  }
};

/**
 * Id da linha de configuração do contrato: `config_<TENANT>`.
 *
 * A configuração do contrato vive nessa linha (não em `global_config`). O tenant
 * é resolvido pela mesma ordem do resto do serviço; `default`/vazio são
 * sentinelas (linha global), não contratos → `null`.
 */
export const configSubscriptionId = (tenantid?: string | string[]): string | null => {
  const invalid = new Set(['', 'undefined', 'null', 'default']);
  const raw = [
    Array.isArray(tenantid) ? tenantid[0] : tenantid,
    readLocalTenantId(),
    readSessionTenantId()
  ]
    .map(t => (t === undefined || t === null ? '' : String(t).trim()))
    .find(t => !invalid.has(t.toLowerCase()));

  if (!raw) return null;

  const cleanTenant = encodeURIComponent(raw.replace(/[%_\s]+/g, ''));
  if (!cleanTenant || invalid.has(cleanTenant.toLowerCase())) return null;

  return `config_${cleanTenant}`;
};

/**
 * Assina mudanças em tempo real na configuração do contrato.
 *
 * O contrato vive em `config_<TENANT>`; `global_config` continua subscrito como
 * reserva (linha legada ou instalação sem contrato). Antes o filtro era fixo em
 * `id=eq.global_config`, por isso uma atualização de `config_<TENANT>` nunca era
 * detetada.
 *
 * O payload do realtime é a linha crua: entregamos o mesmo mapeamento do pull
 * (`mapCloudConfigRow`), em camelCase e sem a identidade da linha.
 */
export const subscribeToInventoryChanges = (
  onUpdate: (payload: Partial<InventoryState>) => void,
  tenantid?: string | string[]
) => {
  if (!supabase) return null;

  const contractId = configSubscriptionId(tenantid);
  const ids = contractId ? [contractId, 'global_config'] : ['global_config'];

  const deliver = (row: Record<string, unknown>) => {
    const mapped = mapCloudConfigRow(row);
    if (Object.keys(mapped).length > 0) onUpdate(mapped);
  };

  const channels = ids.map(id =>
    supabase
      .channel(`inventory_config_changes_${id}`)
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'inventory_config',
          filter: `id=eq.${id}`
        },
        (payload: { new: Record<string, unknown>; old: Record<string, unknown>; eventType: string }) => {
          deliver(payload.new || {});
        }
      )
      .subscribe()
  );

  return {
    unsubscribe: () => {
      channels.forEach(channel => { void channel.unsubscribe(); });
    }
  };
};

/**
 * Assina mudanças em tempo real na tabela de ativos
 *
 * `onStatus` recebe o estado do canal (`SUBSCRIBED`, `CHANNEL_ERROR`,
 * `TIMED_OUT`…). Quem assina usa-o para reconciliar o que passou enquanto o
 * canal esteve em baixo: os eventos perdidos não voltam a ser emitidos.
 */
export const subscribeToAssetChanges = (tenantid: string | string[], onUpdate: (payload: { new: Record<string, unknown>; old: Record<string, unknown>; eventType: string }) => void, onStatus?: (status: string) => void) => {
  if (!supabase) return null;

  const channel = supabase
    .channel('asset_changes')
    .on(
      'postgres_changes',
      {
        event: '*', // Listen for INSERT, UPDATE, DELETE
        schema: 'public',
        table: 'assets'
      },
      (payload: { new: Record<string, unknown>; old: Record<string, unknown>; eventType: string }) => {
        // Filtra por tenantid no lado do cliente se necessário, 
        // embora o ideal seja o RLS do Supabase já filtrar se o usuário estiver logado.
        // No entanto, para canais de broadcast/realtime, às vezes precisamos de filtros extras.
        const newAsset = payload.new as Asset;
        const oldAsset = payload.old as Asset;
        const targetAsset = newAsset || oldAsset;

        if (targetAsset && tenantid) {
          const assetTenant = targetAsset.tenantid || targetAsset.tenantid;
          const isAllowed = Array.isArray(tenantid) 
            ? tenantid.includes(assetTenant || '')
            : (assetTenant || '') === tenantid;
          
          if (isAllowed) {
            onUpdate(payload);
          }
        }
      }
    )
    .subscribe((status: unknown) => {
      onStatus?.(String(status));
    });

  return channel;
};

/**
 * Limpa todos os ativos e configurações do Supabase (ou apenas de uma empresa específica)
 */
export const clearCloudInventory = async (companyToClear?: string | string[], tenantid?: string): Promise<void> => {
  if (!supabase) return;

  if (!tenantid) {
    logger.warn(">>> [Security Guard] Abortando clearCloudInventory: tenantid nulo ou indefinido para evitar 'DELETE requires a WHERE clause'");
    return;
  }

  const isBatteryCritical = await sqliteService.isBatteryCritical?.() ?? false;
  if (isBatteryCritical) {
    throw new SupabaseBatteryException("Nível de bateria crítico (< 5%). Exclusão em massa abortada para proteção de hardware.");
  }

  try {
    logger.info(`[Supabase] Iniciando limpeza na nuvem. Empresa: ${companyToClear || 'TODAS'}, Tenant: ${tenantid}`);
    
    const executeDelete = async (colName: string) => {
      if (companyToClear) {
        if (Array.isArray(companyToClear)) {
          const normalizedCompanies = companyToClear.map(c => c.toUpperCase().trim());
          if (normalizedCompanies.length > 50) {
            logger.warn(`[Supabase] Array de unidades muito grande (${normalizedCompanies.length}). Dividindo em lotes...`);
            for (let i = 0; i < normalizedCompanies.length; i += 50) {
              const chunk = normalizedCompanies.slice(i, i + 50);
              const chunkQuery = supabase.from('assets').delete({ count: 'exact' }).eq('tenantid', tenantid).in(colName, chunk);
              const { error: chunkError } = await chunkQuery;
              if (chunkError) throw chunkError;
            }
            return { error: null, count: null };
          } else {
            return await supabase.from('assets').delete({ count: 'exact' }).eq('tenantid', tenantid).in(colName, normalizedCompanies);
          }
        } else {
          const normalized = companyToClear.toUpperCase().trim();
          return await supabase.from('assets').delete({ count: 'exact' }).eq('tenantid', tenantid).eq(colName, normalized);
        }
      } else {
         return await supabase.from('assets').delete({ count: 'exact' }).eq('tenantid', tenantid);
      }
    };

    let assetsError, count;
    try {
       const res = await executeDelete('filial');
       assetsError = res.error;
       count = res.count;
    } catch (e: unknown) {
       assetsError = e as Error;
    }

    if (assetsError) {
      // A coluna '_unitid' foi removida do banco (migração scripts/migrate-unitid-supabase.sql).
      // Em erro de coluna inexistente, parte direto para o delete radical (sem filtros de coluna).
      if (assetsError.code === '42703' || assetsError.code === 'PGRST204') {
        logger.warn('[Supabase] Coluna não encontrada na limpeza. Tentando delete radical...');
        const { error: finalError, count: finalCount } = await supabase.from('assets').delete({ count: 'exact' }).eq('tenantid', tenantid).filter('id', 'not.is', null);
        
        if (finalError) throw finalError;
        logger.info(`[Supabase] Limpeza radical concluída. Afetados: ${finalCount}`);
        return;
      }
      
      // Se o erro for de tipo (22P02), tentamos um filtro genérico
      if (assetsError.code === '22P02') {
        logger.warn('[Supabase] Erro de tipo detectado (bigint vs uuid). Tentando filtro genérico...');
        const { error: numError, count: numCount } = await supabase.from('assets').delete({ count: 'exact' }).eq('tenantid', tenantid).filter('id', 'not.is', null);
        if (numError) throw numError;
        logger.info(`[Supabase] Limpeza concluída via filtro genérico. Afetados: ${numCount}`);
        return;
      }

      logger.error('Erro ao limpar ativos na nuvem:', assetsError);
      throw assetsError;
    }
    
    logger.info(`[Supabase] Limpeza de ativos concluída. Registros afetados: ${count || 'desconhecido'}`);

    // 2. Limpa a configuração (apenas se estiver limpando TUDO)
    if (!companyToClear) {
      const rawTenantid = tenantid ? (Array.isArray(tenantid) ? tenantid[0] : tenantid) : '';
      const cleanTenant = encodeURIComponent(String(rawTenantid).trim().replace(/[%_\s]+/g, ''));
      const configId = cleanTenant ? `config_${cleanTenant}` : 'global_config';
      
      // Para o delete, tentamos ser o mais simples possível.
      // Se falhar por causa do cache do schema, ignoramos o erro de configuração
      // pois o objetivo principal (limpar ativos) já foi tentado.
      const { error: configError } = await supabase
        .from('inventory_config')
        .delete()
        .eq('id', configId);

      if (configError) {
        const isCacheError = configError.message?.includes('schema cache');
        if (isCacheError) {
          logger.warn('[Supabase] Erro de cache de schema ao deletar config. Ignorando para permitir conclusão da limpeza.');
        } else {
          logger.warn('Erro ao limpar configuração na nuvem (pode não existir):', configError);
        }
      }
    }
  } catch (err) {
    logger.error('Erro inesperado ao limpar nuvem:', err);
    throw err;
  }
};

/**
 * Verifica se um erro é relacionado ao limite de cota do Supabase (Storage/DB)
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const isQuotaExceededError = (err: any): boolean => {
  if (!err) return false;
  const msg = (err.message || '').toLowerCase();
  const code = String(err.code || '');
  return (
    msg.includes('quota exceeded') || 
    msg.includes('storage quota') || 
    msg.includes('payload too large') ||
    msg.includes('insufficient storage') ||
    err.status === 413 ||
    err.status === 507 ||
    code === '507' ||
    code === '413'
  );
};

/**
 * Faz upload de uma foto do ativo para o Supabase Storage com compressão client-side.
 * Devolve o CAMINHO no bucket (não um URL): o bucket é privado e a URL assinada
 * é gerada na altura de mostrar (`getSignedPhotoUrl`).
 */
export const uploadAssetPhoto = async (assetId: string, file: File | Blob, tenantid: string): Promise<string | null> => {
  if (!supabase) return null;

  try {
    // 1. Compressão de Imagem (Escalabilidade de Storage)
    let fileToUpload = file;
    
    // Só comprime se for uma imagem e tiver tamanho considerável
    if (file instanceof File || file instanceof Blob) {
      try {
        logger.info(`[Storage] Aplicando Perfil WhatsApp (${(file.size / 1024 / 1024).toFixed(2)}MB)...`);
        fileToUpload = await compressImage(file);
        logger.info(`[Storage] Imagem otimizada para ${(fileToUpload.size / 1024).toFixed(2)}KB`);
      } catch (compressionError) {
        logger.warn('Erro na compressão, enviando original:', compressionError);
        fileToUpload = file;
      }
    }

    const fileExt = 'jpg'; // Forçamos jpg para consistência
    const fileName = `${tenantid}/${assetId}/${Date.now()}.${fileExt}`;
    const filePath = `photos/${fileName}`;

    // Verificação de Bucket
    const { data: buckets, error: bucketsError } = await supabase.storage.listBuckets();
    
    if (bucketsError) {
      logger.warn('[Storage] Não foi possível verificar buckets:', bucketsError.message);
    } else {
      const bucketExists = buckets?.some((b: { name: string }) => b.name === 'asset-photos');
      if (!bucketExists) {
        const msg = 'Bucket "asset-photos" não encontrado. O administrador deve criá-lo no painel do Supabase via SQL Editor.';
        logger.error(`[Storage] ${msg}`);
        throw new Error(msg);
      }
    }

    const { error: uploadError } = await supabase.storage
      .from('asset-photos')
      .upload(filePath, fileToUpload, {
        cacheControl: '3600',
        upsert: true
      });

    if (uploadError) {
      logger.error('Erro ao fazer upload da foto:', uploadError);
      throw uploadError;
    }

    return filePath;
  } catch (err) {
    logger.error('Erro no processo de upload:', err);
    throw err; // Propaga o erro para que o SyncService registre a falha real
  }
};

/**
 * Remove uma foto do Supabase Storage
 */
export const deleteAssetPhoto = async (photoUrlOrPath: string): Promise<boolean> => {
  // Aceita o caminho guardado (`photos/tenant/id/123.jpg`) e os URLs antigos
  // (público ou assinado, com `?token=`); o bucket é privado desde a migração.
  const filePath = photoStoragePath(photoUrlOrPath);
  if (!supabase || !filePath) return false;

  try {
    const { error } = await supabase.storage
      .from('asset-photos')
      .remove([filePath]);

    if (error) {
      logger.error('Erro ao deletar foto do storage:', error);
      return false;
    }

    return true;
  } catch (err) {
    logger.error('Erro inesperado ao deletar foto:', err);
    return false;
  }
};

/**
 * Solicita redefinição de senha por e-mail
 */
export const resetPassword = async (email: string) => {
  if (!supabase) return;
  // No APK o origin é `https://localhost`: um link para lá não abre em browser
  // nenhum. No nativo o e-mail manda para o deep link da própria app.
  const redirectTo = urlDeRecuperacao(Capacitor.isNativePlatform());
  logger.info('[Supabase] Recuperação de senha — destino do link:', redirectTo);
  const { error } = await supabase.auth.resetPasswordForEmail(email, {
    redirectTo,
  });
  if (error) throw error;
};

/**
 * Normaliza `details` de uma linha lida da nuvem.
 *
 * A coluna de produção é `json` (o bootstrap declara `text`), por isso o
 * PostgREST devolve objeto/array. Converter aqui, no único ponto em que a
 * trilha e o histórico são lidos, evita que `details.toLowerCase()`,
 * `details.match()` ou um nó React recebam um objeto.
 */
const normalizarDetalhesDaLinha = (row: Record<string, unknown>): Record<string, unknown> => ({
  ...row,
  details: textoDoDetails(row.details)
});

/**
 * Busca os logs de auditoria do Supabase
 */export const fetchAuditLogs = async (tenantid: string, recordId?: string): Promise<Record<string, unknown>[]> => {
  if (!supabase) return [];

  try {
    let query = supabase
      .from('audit_logs')
      .select('*')
      .eq('tenantid', tenantid)
      .order('timestamp', { ascending: false });

    if (recordId) {
      query = query.eq('record_id', recordId);
    }

    const { data, error } = await query;

    if (error) {
      logger.error('Erro ao buscar logs de auditoria:', error);
      return [];
    }

    return (data || []).map((row: unknown) => normalizarDetalhesDaLinha(row as Record<string, unknown>));
  } catch (err) {
    logger.error('Erro inesperado ao buscar logs:', err);
    return [];
  }
};

/**
 * Busca os logs específicos de ativos (asset_logs) do Supabase
 */
export const fetchAssetLogs = async (tenantid: string, assetId?: string): Promise<Record<string, unknown>[]> => {
  if (!supabase) return [];

  try {
    let query = supabase
      .from('asset_logs')
      .select('*')
      .eq('tenantid', tenantid)
      .order('timestamp', { ascending: false });

    if (assetId) {
      query = query.eq('asset_id', assetId);
    }

    const { data, error } = await query;

    if (error) {
      logger.error('Erro ao buscar logs de ativos:', error);
      return [];
    }

    return (data || []).map((row: unknown) => normalizarDetalhesDaLinha(row as Record<string, unknown>));
  } catch (err) {
    logger.error('Erro inesperado ao buscar logs de ativos:', err);
    return [];
  }
};

/**
 * Busca no `audit_logs` da nuvem os eventos de ATIVO arquivados pela fila da
 * F2. O `client_event_id` liga a linha ao evento local; sem esta leitura, um
 * aparelho reinstalado via só o histórico dos triggers de `asset_logs` e
 * perdia de vista o que a própria fila já tinha arquivado.
 *
 * O filtro pelos três `table_name` é intencional: `assets` é o nome que a carga
 * (IMPORT) e os eventos de ativo usam na nuvem, `local_assets` é a tabela de
 * estado local atual e `ativos` é o espelho legado que ainda assina eventos
 * antigos. Restringir a `local_assets` faria esse histórico desaparecer da tela.
 */
export const fetchAssetAuditLogs = async (tenantid: string, limit = 500): Promise<Record<string, unknown>[]> => {
  if (!supabase) return [];

  try {
    const { data, error } = await supabase
      .from('audit_logs')
      .select('*')
      .eq('tenantid', tenantid)
      .in('table_name', ['assets', 'ativos', 'local_assets'])
      .order('timestamp', { ascending: false })
      .limit(limit);

    if (error) {
      logger.error('Erro ao buscar eventos de ativos arquivados:', error);
      return [];
    }

    return (data || []).map((row: unknown) => normalizarDetalhesDaLinha(row as Record<string, unknown>));
  } catch (err) {
    logger.error('Erro inesperado ao buscar eventos de ativos arquivados:', err);
    return [];
  }
};

/**
 * Busca o histórico de cargas/sincronizações no audit_logs da nuvem
 * (ações IMPORT/SYNC_PULL/SYNC_PUSH/LOAD/CARGA/RESTORE/BACKUP, além de
 * qualquer ação cujo nome contenha LOAD/IMPORT/SYNC).
 *
 * Quando o usuário tem contrato (tenantid), filtra por ele; quando não tem
 * (ex.: dono global), retorna o histórico completo para monitoramento geral.
 */
export const fetchLoadHistory = async (tenantid?: string, limit = 300): Promise<Record<string, unknown>[]> => {
  if (!supabase) return [];

  try {
    let query = supabase
      .from('audit_logs')
      .select('*')
      .or(
        'action.in.(IMPORT,SYNC_PULL,SYNC_PUSH,LOAD,CARGA,RESTORE,BACKUP),' +
        'action.ilike.%LOAD%,action.ilike.%IMPORT%,action.ilike.%SYNC%'
      )
      .order('timestamp', { ascending: false })
      .limit(limit);

    const tid = String(tenantid || '').trim();
    if (tid) {
      query = query.eq('tenantid', tid);
    }

    const { data, error } = await query;

    if (error) {
      logger.error('Erro ao buscar histórico de cargas:', error);
      return [];
    }

    return (data || []).map((row: unknown) => normalizarDetalhesDaLinha(row as Record<string, unknown>));
  } catch (err) {
    logger.error('Erro inesperado ao buscar histórico de cargas:', err);
    return [];
  }
};

/**
 * Busca um ativo globalmente no Supabase (em qualquer unidade/localização)
 */
export const findAssetGlobally = async (etiqueta: string, tenantid: string): Promise<Asset | null> => {
  if (!supabase) return null;
  
  const rawTerm = etiqueta.trim();
  const upperTerm = rawTerm.toUpperCase();
  
  // Tenta variações (original, upper, e com zero-padding se for apenas números)
  const variations = [upperTerm];
  if (/^\d+$/.test(rawTerm) && rawTerm.length < 6) {
    variations.push(rawTerm.padStart(6, '0'));
  }
  
  logger.info(`>>> [Supabase] Busca Global Iniciada: ${variations.join(' | ')} (Tenant: ${tenantid})`);
  
  const { data, error } = await supabase
    .from('assets')
    .select('*')
    .eq('tenantid', tenantid)
    .in('etiqueta', variations)
    .maybeSingle();

  if (error) {
    logger.error('Erro na busca global Supabase:', error);
    return null;
  }

  return data as Asset | null;
};

/**
 * Campanhas locais do contrato — base das regras de filial única (Fase 1).
 * Lidas do SQLite para a guarda valer também offline; sem base inicializada
 * devolve lista vazia (a nuvem não entra aqui de propósito: a criação da
 * campanha não pode depender da rede).
 */
const listLocalCampaigns = async (tenantid: string): Promise<InventoryCampaign[]> => {
  try {
    if (!sqliteService.getIsInitialized()) return [];
    const rows = await sqliteService.getCampaigns(tenantid);
    // O tenantid vai para a guarda COMO ESTÁ na base: preencher aqui o contrato
    // consultado transformava uma campanha legada sem `tenantid` numa campanha
    // de todos os contratos e bloqueava a abertura em filiais homónimas.
    return (rows || []).map((row) => ({
      ...row,
      filial: String(row.filial || row.unit_id || row._unitid || ''),
      tenantid: String(row.tenantid || ''),
      status: (row.status as CampaignStatus) || CampaignStatus.ACTIVE
    })) as unknown as InventoryCampaign[];
  } catch (err) {
    logger.warn('>>> [Governance] Falha ao ler campanhas locais para a guarda de filial:', err);
    return [];
  }
};

/**
 * Ativos com trabalho de auditoria dentro da campanha (`currentCampaignId`).
 * Excluir campanha com leitura feita apagaria o lastro do laudo.
 */
export const campaignAuditWorkCount = async (campaignId: string): Promise<number> => {
  try {
    const rows = await db.local_assets
      .filter((asset) => String((asset as { currentCampaignId?: string | null }).currentCampaignId || '') === String(campaignId))
      .limit(1)
      .toArray();
    return rows.length;
  } catch (err) {
    logger.warn('>>> [Governance] Falha ao contar trabalho de auditoria da campanha:', err);
    return 0;
  }
};

/**
 * Exclui uma campanha
 */
export const deleteCampaign = async (campaignId: string): Promise<boolean> => {
  // Fase 1 — campanha com leitura feita não se exclui: o laudo perderia o lastro.
  assertCampaignHasNoAuditWork(await campaignAuditWorkCount(campaignId));

  // Mesma regra do fetchCampaigns: um `app_database_mode: INTERNAL` herdado de
  // uma sessão anterior não pode transformar a exclusão em local-only — a
  // campanha continuava na nuvem e voltava na leitura seguinte (merge).
  const isInternal = getDatabaseMode() === 'INTERNAL';

  // Always perform local SQLite deletion first (Soberania Offline-First)
  logger.info('>>> [SQLite] Excluindo campanha do banco físico:', campaignId);
  try {
    await sqliteService.deleteCampaignSql(campaignId);
  } catch (err) {
    logger.error(">>> [SQLite] Falha ao excluir campanha localmente:", err);
    return false;
  }

  if (isInternal) {
    return true;
  }

  if (!supabase) {
    if (campaignSyncQueueDelegate) {
      await campaignSyncQueueDelegate(campaignId, 'DELETE').catch(console.error);
    }
    return true;
  }
  
  try {
    const { error } = await supabase
      .from('campaigns')
      .delete()
      .eq('id', campaignId)
      .select('id');
    if (error) {
      logger.warn('>>> [Supabase] Erro ao excluir campanha na nuvem. Empilhando na fila delta:', error);
      if (campaignSyncQueueDelegate) {
        await campaignSyncQueueDelegate(campaignId, 'DELETE').catch(console.error);
      }
    }
  } catch (err) {
    logger.warn('>>> [Supabase] Falha de conexão ao excluir campanha. Empilhando na fila delta:', err);
    if (campaignSyncQueueDelegate) {
      await campaignSyncQueueDelegate(campaignId, 'DELETE').catch(console.error);
    }
  }
  
  return true;
};

/**
 * Atualiza apenas a URL da foto de um ativo na nuvem
 */
export const updateAssetPhotoUrl = async (assetId: string, photoUrl: string, tenantid: string) => {
  if (!supabase) return;
  const { error } = await supabase
    .from('assets')
    .update({ _photoUrl: photoUrl })
    .eq('id', assetId)
    .eq('tenantid', tenantid);
  if (error) throw error;
};

/**
 * Busca todas as campanhas de um tenant/unidade na tabela única oficial
 */
export const fetchCampaigns = async (tenantid: string, unitid?: string | null): Promise<InventoryCampaign[]> => {
  // Modo explícito persistido tem prioridade; sem valor salvo, decide pela config do env
  // (isInternalMode = sem credenciais Supabase) — evita ignorar a nuvem quando o modo
  // SUPABASE_PLUS está ativo apenas em memória (não persistido no localStorage).
  const mode = localStorage.getItem('app_database_mode');
  const isInternal = mode ? mode === 'INTERNAL' : isInternalMode;
  const cleanTenantid = (tenantid || '').trim();

  // 1. SEMPRE BUSCA NO SQLITE PRIMEIRO (Soberania Local)
  let localCampaigns: InventoryCampaign[] = [];
  try {
    if (sqliteService.getIsInitialized()) {
      const sqlCampaigns = await sqliteService.getCampaigns(cleanTenantid);
      localCampaigns = (sqlCampaigns || []).map(c => ({
        ...c,
        tenantid: c.tenantid || cleanTenantid,
        filial: c.filial || c.unit_id || c._unitid,
        unit_id: c.filial || c.unit_id || c._unitid,
        status: c.status || 'ACTIVE'
      })) as InventoryCampaign[];
    } else {
      logger.warn(">>> [Local-First] SQLite não inicializado ainda. Ignorando consulta de campanhas locais.");
    }
  } catch (err) {
    logger.error(">>> [Local-First] Erro ao ler SQLite:", err);
  }

  // Se for apenas interno, filtramos e retornamos
  if (isInternal) {
    if (unitid) {
      const cleanUnitId = unitid.trim();
      // Comparação tolerante (`010101_CICOPAL_GO` = `010101 CICOPAL GO`): a
      // igualdade exata escondia a campanha já gravada e a tela abria o cadastro
      // em branco, criando uma segunda campanha para a mesma filial.
      return localCampaigns.filter(c => {
        const cUnit = String(c.filial || c.unit_id || c._unitid || '').trim();
        const cUpper = cUnit.toUpperCase();
        return cUpper === '' || cUpper === 'GLOBAL' || matchUnitKeys(cUnit, cleanUnitId);
      });
    }
    return localCampaigns;
  }

  // 2. TENTA BUSCAR NA NUVEM (Enriquecimento)
  if (!supabase || !cleanTenantid) return localCampaigns;

  try {
    // SEM filtro de unidade no PostgREST: a coluna pode gravar
    // `010101_CICOPAL_GO` enquanto o cartão mostra `010101 CICOPAL GO`, e
    // `.or('filial.eq.<rótulo com espaços>')` é sintaxe inválida — o erro
    // devolvia ZERO campanhas e a unidade liberada aparecia «falta campanha».
    // A unidade é filtrada depois do merge, com a mesma chave tolerante do
    // caminho local (`matchUnitKeys`).
    const { data: cloudData, error } = await supabase
      .from('campaigns')
      .select('*')
      .eq('tenantid', cleanTenantid)
      .order('start_date', { ascending: false });

    if (error) {
      logger.warn('>>> [Supabase] Falha ao buscar nuvem (mantendo local):', error);
      return localCampaigns;
    }

    // 3. MERGE INTELIGENTE (Prioridade para os dados mais recentes de IDs únicos)
    const cloudCampaigns = (cloudData || []).map((c: Record<string, unknown>) => ({
      ...c,
      filial: (c.filial || c.unit_id || c._unitid) as string,
      tenantid: c.tenantid as string,
      unit_id: (c.filial || c.unit_id || c._unitid) as string
    })) as InventoryCampaign[];

    // Cria um mapa para evitar duplicatas, priorizando Cloud se houver conflito de ID
    const campaignMap = new Map<string, InventoryCampaign>();
    localCampaigns.forEach(c => campaignMap.set(c.id, c));
    cloudCampaigns.forEach(c => campaignMap.set(c.id, c));

    const merged = Array.from(campaignMap.values());
    logger.info(`>>> [Governance] Merge concluído: ${localCampaigns.length} locais, ${cloudCampaigns.length} nuvem. Total: ${merged.length}`);
    if (!unitid) return merged;

    const cleanUnitId = unitid.trim();
    return merged.filter(c => {
      const cUnit = String(c.filial || c.unit_id || c._unitid || '').trim();
      const cUpper = cUnit.toUpperCase();
      return cUpper === '' || cUpper === 'GLOBAL' || matchUnitKeys(cUnit, cleanUnitId);
    });

  } catch (err) {
    logger.warn('>>> [Supabase] Erro de rede ao buscar campanhas. Retornando apenas locais.', err);
    return localCampaigns;
  }
};

/**
 * Lista TODAS as campanhas (todas as filiais) — uso administrativo (admin global).
 * Quando o tenant não está identificado (ex.: perfil mestre sem tenant fixo),
 * busca direto na nuvem sem filtro, para dar visibilidade de manutenção
 * (validar/excluir/incluir) por filial.
 */
export const fetchAllCampaigns = async (): Promise<InventoryCampaign[]> => {
  // Mesma regra do fetchCampaigns: modo persistido tem prioridade; sem valor,
  // decide pela config do env (isInternalMode).
  const mode = localStorage.getItem('app_database_mode');
  const isInternal = mode ? mode === 'INTERNAL' : isInternalMode;

  // Sempre tenta o local primeiro (Soberania Local)
  let localCampaigns: InventoryCampaign[] = [];
  try {
    localCampaigns = await localDb.campaigns.toArray();
  } catch (err) {
    logger.warn('>>> [Local] Erro ao ler campanhas locais (fetchAllCampaigns):', err);
  }

  if (isInternal || !supabase) return localCampaigns;

  try {
    const { data: cloudData, error } = await supabase
      .from('campaigns')
      .select('*')
      .order('start_date', { ascending: false });

    if (error) {
      logger.warn('>>> [Supabase] Falha ao buscar todas as campanhas (mantendo local):', error);
      return localCampaigns;
    }

    const cloudCampaigns = (cloudData || []).map((c: Record<string, unknown>) => ({
      ...c,
      filial: (c.filial || c.unit_id || c._unitid) as string,
      tenantid: c.tenantid as string,
      unit_id: (c.filial || c.unit_id || c._unitid) as string
    })) as InventoryCampaign[];

    // Merge sem duplicatas (prioridade nuvem em caso de conflito de ID)
    const campaignMap = new Map<string, InventoryCampaign>();
    localCampaigns.forEach(c => campaignMap.set(c.id, c));
    cloudCampaigns.forEach(c => campaignMap.set(c.id, c));

    const merged = Array.from(campaignMap.values());
    logger.info(`>>> [Governance] fetchAllCampaigns: ${localCampaigns.length} locais, ${cloudCampaigns.length} nuvem. Total: ${merged.length}`);
    return merged;
  } catch (err) {
    logger.warn('>>> [Supabase] Erro de rede ao buscar todas as campanhas:', err);
    return localCampaigns;
  }
};

/**
 * Cria uma nova campanha na tabela oficial única
 */
export const createCampaign = async (campaign: Partial<InventoryCampaign>): Promise<InventoryCampaign | null> => {

  const tenantVal = String(campaign.tenantid || '').trim();
  const unitVal = campaign.filial || campaign._unitid || campaign.unit_id || '';

  // Fase 1 — a campanha é a chave de controlo da filial: sem filial é
  // "Negativo!" e, por filial, só pode existir uma campanha aberta (CREATED
  // também reserva a unidade). A guarda corre antes de gravar qualquer coisa.
  const filialObrigatoria = requireCampaignFilial(unitVal);
  assertNoOpenCampaign(await listLocalCampaigns(tenantVal), {
    tenantid: tenantVal,
    filial: filialObrigatoria
  });

  // 1. DADO LOCAL PRIMEIRO (Soberania SQL)
  const newCampaign = {
    ...campaign,
    id: campaign.id || generateUUID(),
    tenantid: tenantVal,
    unit_id: filialObrigatoria,
    filial: filialObrigatoria,
    created_at: new Date().toISOString(),
    status: campaign.status || 'ACTIVE'
  } as InventoryCampaign;

  try {
    logger.info(">>> [Local-First] Persistindo campanha no SQLite antes da nuvem...");
    await sqliteService.saveCampaign(newCampaign as unknown as Record<string, unknown>);
    await sqliteService.persist(); 
  } catch (err) {
    logger.error(">>> [Local-First] Erro ao salvar localmente. Abortando.", err);
    return null;
  }

  // 2. SINCRONIZAÇÃO EM NUVEM (Resiliência Distribuída)
  // v25.70: a nuvem e tentada sempre que o client Supabase estiver configurado,
  // independente do modo — o try-catch isolado mantem o fluxo local-first offline.
  // BASE LOCAL é hermética: a campanha fica gravada no aparelho e não sobe.
  // Antes subia sempre que houvesse client Supabase, mesmo em modo INTERNAL.
  if (supabase && isOnlineDatabaseMode(getDatabaseMode())) {
    logger.info(">>> [Hybrid] Tentando subir campanha para nuvem...");
    const payload = {
      id: newCampaign.id,
      name: newCampaign.name,
      description: newCampaign.description,
      status: newCampaign.status,
      tenantid: tenantVal,
      filial: filialObrigatoria,
      unit_id: filialObrigatoria,
      created_by: campaign.created_by,
      start_date: newCampaign.start_date || new Date().toISOString()
    };

    // Usamos try-catch isolado para que erro de rede não mate o fluxo
    try {
      const { error } = await supabase
        .from('campaigns')
        .insert([payload]);
      
      if (error) {
        logger.warn(">>> [Supabase] Aviso ao inserir campanha na nuvem (será sincronizada depois):", error);
      } else {
        logger.info(">>> [Supabase] Campanha sincronizada com sucesso.");
      }
    } catch (err) {
      logger.warn(">>> [Supabase] Falha de conectividade detectada. O dado permanece seguro no SQLite Local.", err);
    }
  }

  // Retorna o objeto local independente do sucesso da nuvem
  return newCampaign;
};

/**
 * Outlines/Atualiza o status de uma campanha com suporte offline-first hibrido
 */
export const updateCampaignStatus = async (campaignId: string, status: CampaignStatus, closedBy?: string): Promise<boolean> => {
  // Mesma regra do fetchCampaigns/deleteCampaign: um `app_database_mode: INTERNAL`
  // herdado de sessão anterior não pode impedir o UPDATE na nuvem.
  const isInternal = getDatabaseMode() === 'INTERNAL';

  // Always perform local SQLite update first (Soberania Offline-First)
  logger.info('>>> [SQLite] Atualizando status da campanha:', campaignId, 'para', status);
  let localFound = false;
  try {
    const row = await db.campaigns.get(campaignId);
    
    if (row) {
      const rowExtras = row as unknown as Record<string, unknown>;
      const currentCampaign: InventoryCampaign = {
        id: row.id,
        name: row.name,
        status: row.status as CampaignStatus,
        tenantid: row.tenantid || '',
        created_at: row.created_at,
        start_date: String(rowExtras.start_date || ''),
        created_by: String(rowExtras.created_by || ''),
        unit_id: String(rowExtras.filial || rowExtras._unitid || ''),
        filial: String(rowExtras.filial || rowExtras._unitid || '')
      };

      // Fase 1 — ativar a campanha também exige filial e respeita a regra de
      // uma só campanha aberta por filial (a própria campanha não conta).
      if (status === CampaignStatus.ACTIVE) {
        assertNoOpenCampaign(await listLocalCampaigns(currentCampaign.tenantid), {
          tenantid: currentCampaign.tenantid,
          filial: requireCampaignFilial(currentCampaign.filial),
          excludeId: campaignId
        });
      }

      const updated: InventoryCampaign = { 
        ...currentCampaign, 
        status, 
        end_date: status === CampaignStatus.CLOSED ? new Date().toISOString() : (currentCampaign.end_date || undefined)
      };
      
      await sqliteService.saveCampaign(updated as unknown as Record<string, unknown>);
      await sqliteService.persist();

      // Consistência do chip CAMPANHA no cartão da unidade: encerrar/arquivar
      // apaga o cache local que habilita o botão; ativar reescreve-o.
      const unitKey = String(currentCampaign.filial || currentCampaign.unit_id || '').trim();
      if (unitKey) {
        const cacheKey = `kardek_campanha_ativa_${normalizeKey(unitKey)}`;
        if (status === CampaignStatus.ACTIVE) {
          localStorage.setItem(cacheKey, 'true');
        } else {
          localStorage.removeItem(cacheKey);
        }
      }

      localFound = true;
    }
  } catch (err) {
    // Guarda de filial (Fase 1): o bloqueio é regra de negócio e tem de chegar
    // ao ecrã com a mensagem do domínio, não como falha silenciosa do SQLite.
    if (err instanceof CampaignGovernanceError) throw err;
    logger.error(">>> [SQLite] Erro ao atualizar status localmente:", err);
    return false;
  }

  if (isInternal) {
    return localFound;
  }

  if (!supabase) {
    if (campaignSyncQueueDelegate) {
      await campaignSyncQueueDelegate(campaignId, 'UPDATE_STATUS', status, closedBy).catch(console.error);
    }
    return true;
  }

  try {
    const updateData: Partial<InventoryCampaign> = { 
      status, 
      end_date: status === CampaignStatus.CLOSED ? new Date().toISOString() : undefined 
    };

    if (status === CampaignStatus.CLOSED && closedBy) {
        updateData.closure_details = {
            closed_by: closedBy,
            closed_at: new Date().toISOString(),
            snapshot_status: 'PENDING'
        };
    }

    const { error } = await supabase
      .from('campaigns')
      .update(updateData)
      .eq('id', campaignId);
    
    if (error) {
      logger.warn('>>> [Supabase] Erro ao atualizar status da campanha na nuvem. Empilhando na fila delta:', error);
      if (campaignSyncQueueDelegate) {
        await campaignSyncQueueDelegate(campaignId, 'UPDATE_STATUS', status, closedBy).catch(console.error);
      }
    } else {
      // Se estiver fechando, dispara o snapshot histórico (CPC 27)
      if (status === CampaignStatus.CLOSED) {
          logger.info(`>>> [Audit] Iniciando processamento de Snapshot para Campanha: ${campaignId}`);
          createCampaignSnapshot(campaignId, closedBy || 'admin').catch(console.error);
      }
    }
  } catch (err) {
    logger.warn('>>> [Supabase] Falha de conexão ao atualizar status da campanha. Empilhando na fila delta:', err);
    if (campaignSyncQueueDelegate) {
      await campaignSyncQueueDelegate(campaignId, 'UPDATE_STATUS', status, closedBy).catch(console.error);
    }
  }

  return true;
};

/**
 * Grava o laudo no Dexie do aparelho. Existe separado porque a cópia local é
 * obrigatória nos DOIS modos: se a nuvem recusar (RLS/rede), o fecho da campanha
 * não pode ficar sem histórico.
 */
const persistSnapshotLocally = async (snapshot: CampaignSnapshot): Promise<void> => {
  await db.campaign_snapshots.put({
    id: snapshot.id,
    campaign_id: snapshot.campaign_id,
    assets_data: JSON.stringify(snapshot.assets_data),
    metadata: JSON.stringify(snapshot.metadata),
    closed_at: snapshot.snapshot_date,
    closed_by: snapshot.closed_by || '',
    tenantid: snapshot.tenantid
  });
};

/**
 * Lê o laudo mais recente gravado no aparelho (Dexie).
 */
const readLocalSnapshot = async (campaignId: string): Promise<CampaignSnapshot | null> => {
  try {
    const snapshots = await db.campaign_snapshots.where('campaign_id').equals(campaignId).toArray();
    if (snapshots.length === 0) return null;

    // Sort by closed_at descending (latest first)
    snapshots.sort((a, b) => b.closed_at.localeCompare(a.closed_at));

    const row = snapshots[0];
    return {
      id: row.id,
      campaign_id: row.campaign_id,
      assets_data: JSON.parse(row.assets_data),
      metadata: JSON.parse(row.metadata),
      snapshot_date: row.closed_at,
      closed_by: row.closed_by,
      tenantid: row.tenantid || readLocalTenantId() || readSessionTenantId() || ''
    } as CampaignSnapshot;
  } catch (err) {
    logger.error('>>> [SQLite] Erro ao recuperar snapshot:', err);
    return null;
  }
};

/**
 * Cria um Snapshot (Congelamento) de todos os ativos de uma campanha.
 * Isso garante que o Laudo Final seja imutável conforme CPC 27.
 */
export const createCampaignSnapshot = async (campaignId: string, closedBy: string): Promise<boolean> => {
    // Mesma regra do fetchCampaigns/deleteCampaign/updateCampaignStatus: sem a
    // chave gravada o snapshot ia só para o SQLite e a nuvem ficava sem o laudo.
    const isInternal = getDatabaseMode() === 'INTERNAL';

    if (isInternal) {
      logger.info('>>> [SQLite] Criando Snapshot de Campanha (Encerramento)...');
      try {
        // 1. Localiza a campanha no SQLite
        // Buscamos o tenantid preferencial do localStorage ou um fallback
        const tenantid = (localStorage.getItem('app_last_tenant') || readLocalTenantId() || readSessionTenantId() || '').trim();
        if (!tenantid || tenantid === 'undefined' || tenantid === 'null') {
          logger.error('>>> [SQLite] tenantid ausente para o snapshot da campanha.');
          if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent('gbr_session_expired', {
              detail: { message: "Identificador de Contrato ausente para congelamento de laudo. Sessão encerrada." }
            }));
          }
          return false;
        }
        const allCampaigns = await sqliteService.getCampaigns(tenantid);
        const currentCampaign = allCampaigns.find(c => c.id === campaignId) || null;

        if (!currentCampaign) {
          logger.error('>>> [SQLite] Campanha não encontrada para snapshot:', campaignId);
          return false;
        }

        // 2. Busca ativos vinculados da unidade.
        // Pelo caminho ÚNICO de leitura (`toReactAsset`): a linha do Dexie só
        // traz o canónico `contacontabil`, e gravar a linha crua deixava o
        // laudo sem `conta_contabil` — a conta só aparecia porque a impressão
        // a resolvia por fallback. O documento passa a levar os dois campos;
        // `comContaContabilNormalizada` aplica a mesma regra da leitura com o
        // literal `NULL` já tratado como conta ausente.
        const allAssets = (await sqliteService.getAllAssets())
            .map(toReactAsset)
            .map(comContaContabilNormalizada);
        const unitId = String(currentCampaign.filial || currentCampaign._unitid || currentCampaign.unit_id || '');
        const assets = allAssets.filter((a: Record<string, unknown>) => {
            const aUnit = String(a.filial || a._unitid || '').trim().toUpperCase();
            const cUnit = (unitId || '').trim().toUpperCase();
            return cUnit === '' || aUnit === cUnit;
        });

        if (assets.length === 0) {
          logger.warn('>>> [SQLite] Nenhum ativo encontrado para o snapshot.');
        }

        // 3. Stats — a conferência pela coluna da base (`AUDITOR_STATUS_CONFERENCIA
        // = 'SIM'`) não deixa `_conferido` local; a contagem tem de usar a regra
        // única, senão o laudo subconta o que a planilha já conferiu.
        const stats = {
          total: assets.length,
          inventoried: assets.filter(a => isConferido(a as unknown as Asset)).length,
          divergences: assets.filter(a => a.TAG_INVENTARIO === 'DIVERGÊNCIA').length,
          generated_at: new Date().toISOString(),
          cpc_compliance: 'CPC 27 / NBC TG 27 (MODO LOCAL)'
        };

        // 4. Salva no SQLite
        const snapshot: CampaignSnapshot = {
          id: `snap_${campaignId}_${Date.now()}`,
          campaign_id: campaignId,
          assets_data: assets as unknown as Asset[],
          metadata: stats,
          snapshot_date: new Date().toISOString(),
          closed_by: closedBy,
          tenantid: tenantid
        };

        await persistSnapshotLocally(snapshot);

        logger.info('>>> [SQLite] Snapshot criado com sucesso.');
        return true;
      } catch (err) {
        logger.error('>>> [SQLite] Erro ao criar snapshot local:', err);
        return false;
      }
    }

    if (!supabase) return false;

    try {
        // 1. Busca os detalhes da campanha
        const { data: campaign } = await supabase
            .from('campaigns')
            .select('*')
            .eq('id', campaignId)
            .single();

        if (!campaign) return false;

        const tenantid = campaign.tenantid || '';

        // 2. Busca todos os ativos vinculados a esta unidade (Escopo da Campanha)
        const { data: assets, error: assetError } = await supabase
            .from('assets')
            .select('*')
            .eq('tenantid', tenantid)
            .eq('filial', campaign.filial || campaign.unit_id || campaign._unitid);

        if (assetError) throw assetError;

        if (!assets || assets.length === 0) {
            logger.warn('>>> [Snapshot] Nenhum ativo encontrado para snapshot.');
            return false;
        }

        // 3. Calcula metadados/stats para o laudo consolidado.
        // A linha do Postgres chama à conferência `conferido`; o app chama
        // `_conferido`. Contar `a._conferido` na linha crua dava SEMPRE 0 — o
        // laudo dizia que nada foi inventariado e o snapshot arquivado não
        // guardava quem conferiu nem quando.
        //
        // O que se grava: a linha ORIGINAL do Postgres, acrescentada só da
        // conferência no vocabulário do app (`comConferenciaLocal`) e da conta
        // contábil nos DOIS nomes (`comContaContabilNormalizada`). Não é
        // `mapCloudAssetRow` de propósito: dentro de um laudo fechado a
        // identidade tem de ficar como estava (sem `tenantid`/`filial`
        // normalizados, sem `unitid` legado) — o artefacto fiscal não se reescreve;
        // a conta, porém, é normalizada na gravação para o laudo não depender
        // de quem o lê resolver o par canónico/alias.
        const ativosDoLaudo = (assets as Record<string, unknown>[])
            .map(comConferenciaLocal)
            .map(comContaContabilNormalizada);
        const stats = {
            total: ativosDoLaudo.length,
            inventoried: ativosDoLaudo.filter((a) => isConferido(a)).length,
            // TAG_INVENTARIO é runtime local (não existe no public); a
            // divergência canónica deriva-se de status/databaixa — fica para
            // tarefa própria, porque muda números já publicados.
            divergences: assets.filter((a: Record<string, unknown>) => a.TAG_INVENTARIO === 'DIVERGÊNCIA').length,
            generated_at: new Date().toISOString(),
            cpc_compliance: 'CPC 27 / NBC TG 27'
        };

        // 3.1 Cópia local do laudo ANTES da nuvem: se o insert falhar (RLS, quota,
        // rede), o fecho da campanha continua com histórico no aparelho.
        try {
            await persistSnapshotLocally({
                id: `snap_${campaignId}_${Date.now()}`,
                campaign_id: campaignId,
                assets_data: ativosDoLaudo as unknown as Asset[],
                metadata: stats,
                snapshot_date: new Date().toISOString(),
                closed_by: closedBy,
                tenantid,
            } as CampaignSnapshot);
            logger.info('>>> [Snapshot] Cópia local do laudo gravada (fallback offline).');
        } catch (localErr) {
            logger.warn('>>> [Snapshot] Falha ao gravar a cópia local do laudo:', localErr);
        }

        // 4. Salva o Snapshot em JSONB (Alta eficiência de armazenamento v24.50)
        // Isso evita criar 12k linhas extras no banco, preservando o limite free de 500MB
        const { error: snapshotError } = await supabase
            .from('campaign_snapshots')
            .insert([{
                campaign_id: campaignId,
                assets_data: ativosDoLaudo as unknown as Asset[],
                metadata: stats as Record<string, unknown>,
                closed_at: new Date().toISOString(),
                closed_by: closedBy,
                tenantid: tenantid
            }]);

        if (snapshotError) throw snapshotError;

        // 5. Atualiza a campanha com o status do snapshot
        await supabase
            .from('campaigns')
            .update({ 
                closure_details: { 
                    ...(campaign.closure_details || {}), 
                    snapshot_status: 'COMPLETED',
                    snapshot_size: assets.length 
                } 
            })
            .eq('id', campaignId);

        logger.info(`>>> [Audit] Snapshot de ${assets.length} ativos finalizado para campanha ${campaignId}`);
        return true;
    } catch (err) {
        logger.error('Erro ao criar snapshot:', err);
        return false;
    }
};

/**
 * Busca o Snapshot histórico de uma campanha encerrada.
 */
export const getCampaignSnapshot = async (campaignId: string): Promise<CampaignSnapshot | null> => {
    const isInternal = getDatabaseMode() === 'INTERNAL';

    if (isInternal) {
      logger.info('>>> [SQLite] Recuperando Snapshot da campanha:', campaignId);
      return await readLocalSnapshot(campaignId);
    }

    if (!supabase) return await readLocalSnapshot(campaignId);

    try {
        const { data, error } = await supabase
            .from('campaign_snapshots')
            .select('*')
            .eq('campaign_id', campaignId)
            .maybeSingle();

        if (error) throw error;
        if (data) return data as CampaignSnapshot;

        // Campanha encerrada sem rede (ou antes do insert na nuvem): o laudo do
        // aparelho continua a valer em vez de aparecer "sem snapshot".
        const local = await readLocalSnapshot(campaignId);
        if (local) {
          logger.info('>>> [Snapshot] Nuvem sem laudo — usando o snapshot gravado no aparelho.');
          return local;
        }
        return null;
    } catch (err) {
        logger.error('Erro ao buscar snapshot:', err);
        const local = await readLocalSnapshot(campaignId);
        if (local) {
          logger.info('>>> [Snapshot] Nuvem indisponível — usando o snapshot gravado no aparelho.');
          return local;
        }
        return null;
    }
};

/**
 * Busca estatísticas de uma campanha
 */
export const fetchCampaignStats = async (campaignId: string, tenantid: string) => {
  if (!supabase) return null;
  
  try {
    // Total de ativos no tenant
    const { count: totalCount } = await supabase
      .from('assets')
      .select('*', { count: 'exact', head: true })
      .eq('tenantid', tenantid);
      
    // Ativos inventariados — a conferência canónica na nuvem é a coluna
    // `conferido` (scripts/assets-conferencia.sql). Contar por `status`
    // subconta tudo o que foi conferido no aparelho depois da coluna existir,
    // porque conferir não mexe no `status`. Se a coluna ainda não existir
    // (script pendente, 42703) a consulta falha e o contador cai no `status`
    // legado, em vez de devolver zero.
    let inventoriedCount = 0;
    const { count: byConferido, error: byConferidoError } = await supabase
      .from('assets')
      .select('*', { count: 'exact', head: true })
      .eq('tenantid', tenantid)
      .eq('conferido', true);

    if (!byConferidoError) {
      inventoriedCount = byConferido || 0;
    } else {
      logger.warn('>>> [Stats] Contagem por `conferido` indisponível — a usar `status` (script pendente).', byConferidoError);
      const { count: byStatus } = await supabase
        .from('assets')
        .select('*', { count: 'exact', head: true })
        .eq('tenantid', tenantid)
        .eq('status', 'CONFERIDO');
      inventoriedCount = byStatus || 0;
    }

    // Divergências — contrato public.assets: `TAG_INVENTARIO` é runtime LOCAL
    // (coluna inexistente no public → PGRST204; não sincronizada). A divergência
    // canônica do app (determineTag / regra de ouro) é derivável das colunas
    // sincronizadas: status ≠ *BAIXA* E databaixa presente (isGoldenRuleDivergent).
    const { count: divergenceCount } = await supabase
      .from('assets')
      .select('*', { count: 'exact', head: true })
      .eq('tenantid', tenantid)
      .not('status', 'ilike', '%BAIXA%')
      .not('databaixa', 'is', null);

    return {
      total: totalCount || 0,
      inventoried: inventoriedCount || 0,
      divergences: divergenceCount || 0
    };
  } catch (err) {
    logger.error('Erro ao buscar estatísticas da campanha:', err);
    return null;
  }
};

/**
 * Salva ou atualiza a configuração de geofencing de uma unidade
 * Estratégia Local-First: Salva no IndexedDB imediatamente e tenta sincronizar com a nuvem em background
 */
/**
 * Persiste as FLAGS DE POLÍTICA da unidade na tabela `unit_configs` da nuvem —
 * uma linha por (tenantid, filial), com as flags no jsonb `flags`.
 *
 * Antes estas regras (exigir NF/seriado/plaqueta, permitir novo ativo/baixa) só
 * existiam no SQLite/Dexie do aparelho: trocar de dispositivo mostrava a filial
 * "sem regras". A âncora está AQUI (fonte canónica); `inventory_config` passa a
 * ser compatibilidade de leitura para builds antigos.
 *
 * Não-destrutivo: lê o que já está na nuvem e faz merge antes do upsert, para
 * um aparelho que só conhece `hasGps` não apagar a regra configurada noutro.
 * Falha silenciosa (a coluna pode não existir antes do script): o local manda.
 */
export const saveUnitConfigFlags = async (config: UnitConfig): Promise<boolean> => {
  // Modo INTERNAL = zero chamadas de rede (docs/ARCHITECTURE.md §10).
  if (!supabase || getDatabaseMode() === 'INTERNAL') return false;

  const tenantid = (config.tenantid || readLocalTenantId() || readSessionTenantId() || '')
    .toString().trim();
  const filial = (config.filial || config.unit_id || config._unitid || '')
    .toString().trim();
  if (!tenantid || !filial) return false;

  try {
    // 1. Flags já gravadas (outro dispositivo pode saber mais do que este)
    let stored: unknown = {};
    try {
      const { data: rows } = await supabase
        .from('unit_configs')
        .select('flags')
        .eq('tenantid', tenantid)
        .eq('filial', filial)
        .limit(1);
      stored = (rows && rows[0] && (rows[0] as { flags?: unknown }).flags) || {};
    } catch {
      /* leitura opcional: segue só com o que este aparelho conhece */
    }

    // Sem coordenada real a linha não recebe lat/lng: um salvamento só de
    // flags não pode zerar a âncora canónica da filial.
    const payload = buildUnitConfigRowPayload(config, stored, tenantid, filial);

    const { error } = await supabase
      .from('unit_configs')
      .upsert(payload, { onConflict: 'tenantid,filial' });

    if (error) {
      // PGRST204 = coluna `flags` ausente (script não executado). Não é queda:
      // a âncora e as flags locais continuam válidas.
      logger.warn(`>>> [Supabase] Flags da unidade ${filial} não sincronizaram (Code: ${error.code}): ${error.message}`);
      return false;
    }

    logger.info(`>>> [Supabase] Flags da unidade ${filial} sincronizadas com a nuvem.`);
    return true;
  } catch (err) {
    logger.warn('>>> [Supabase] Erro silencioso ao sincronizar flags da unidade:', err);
    return false;
  }
};

/**
 * Payload de `inventory_config.data` — a MESMA forma no cache local
 * (`local_unit_configs`) e na nuvem. Existe uma vez só para os dois caminhos
 * não divergirem (uma cópia local mais rica do que a que sobe é uma âncora que
 * «volta» noutro aparelho sem proveniência ou sem raio).
 */
const buildUnitConfigDataPayload = (config: UnitConfig, tenantid: string, unitId: string) => ({
  filial: unitId,
  tenantid,
  unit_id: unitId, // Legado
  lat: Number(config.lat),
  lng: Number(config.lng),
  radius_meters: Number(config.radius_meters),
  is_active: Boolean(config.is_active),
  // Proveniência da âncora (sensor | manual): viaja no JSONB `inventory_config.data`,
  // sem depender de coluna nova na tabela da nuvem.
  source: config.source,
  // Precisão do sensor quando a âncora veio do aparelho (metros). Também só no
  // JSONB: o aparelho que lê a âncora passa a ver a qualidade do fix.
  ...(Number.isFinite(Number(config.accuracy)) && Number(config.accuracy) > 0
    ? { accuracy: Number(config.accuracy) }
    : {}),
  updated_by: String(config.updated_by || 'system'),
  updated_at: new Date().toISOString(),
  // Flags de política viajam no cache local (e no data do inventory_config):
  // é isso que faz o chip/regras resolverem offline.
  flags: buildUnitFlags(config, hasRealAnchor(config.lat, config.lng))
});

/**
 * Envia a âncora de uma unidade para a nuvem: `inventory_config` (payload
 * completo, compatibilidade com builds antigos) + `unit_configs` (linha
 * canónica, com as flags de política).
 *
 * Devolve `true` só quando as DUAS gravações foram confirmadas — uma âncora que
 * sobe sem as regras da unidade continua a mostrar a filial «sem regras» noutro
 * aparelho, que é metade do problema da F5.
 */
const pushUnitConfigToCloud = async (
  config: UnitConfig,
  tenantid: string,
  unitId: string
): Promise<boolean> => {
  if (!supabase) return false;

  const payload = buildUnitConfigDataPayload(config, tenantid, unitId);

  try {
    // FIX(CRITICO): onConflict 'tenantid, filial' — sem isso, o 1º salvamento
    // insere (201) mas re-salvar a MESMA unidade estoura 23505 (indice unico).
    const { error } = await supabase
      .from('inventory_config')
      .upsert({
        tenantid,
        filial: unitId,
        data: payload,
        updated_at: new Date().toISOString()
      }, { onConflict: 'tenantid, filial' });

    if (error) {
      logger.warn(`>>> [Supabase] Sincronização de config falhou (Code: ${error.code}): ${error.message}`);
      // Se for erro de RLS ou coluna, tentamos um fallback para log_audit para não perder o rastro
      if (error.code === '42501' || error.code === 'PGRST204') {
        await logAuditEvent({
          user_email: payload.updated_by,
          action: 'GPS_CONFIG_SYNC_FAIL',
          details: `Falha ao sincronizar configuração de unidade ${unitId}. Erro: ${error.message}`,
          tenantid
        });
      }
      return false;
    }

    logger.info('>>> [Supabase] Configuração de unidade sincronizada com a nuvem com sucesso!');

    // Política da unidade (flags) na nuvem: mesma unidade, mesma linha.
    return await saveUnitConfigFlags({ ...config, tenantid, filial: unitId, unit_id: unitId });
  } catch (err) {
    logger.warn('>>> [Supabase] Erro silencioso na sincronização:', err);
    return false;
  }
};

export const saveUnitConfig = async (config: UnitConfig): Promise<boolean | string> => {
  // Âncora revogada na nuvem (apagada em 2026-11-16) não pode voltar por um
  // formulário que ainda traga o valor do cache do aparelho. Recusa aqui, antes
  // de gravar em SQLite/Dexie/nuvem; uma posição nova passa normalmente.
  const revokedUnit = (config as unknown as Record<string, unknown>).filial
    || config.unit_id
    || (config as unknown as Record<string, unknown>)._unitid;
  if (isRevokedAnchor(revokedUnit, config.lat, config.lng)) {
    const msg = `ÂNCORA REVOGADA: ${String(revokedUnit)} ainda tem a coordenada antiga (${String(config.lat)}, ${String(config.lng)}) em cache. Marque a posição correcta no mapa.`;
    logger.warn(`>>> [GPS] ${msg}`);
    return msg;
  }

  try {
    // A sincronizacao com a nuvem so acontece em modo de nuvem (try-catch
    // interno = offline-first): em INTERNAL nada sai do aparelho.

    // 1. SALVAMENTO SQLITE (Prioritário para Soberania de Dados)
    try {
      const { sqliteService } = await import('./sqliteService');
      await sqliteService.saveUnitConfigToSql(config as unknown as Record<string, unknown>);
      logger.info('>>> [Persistence] GPS persistido no SQLite Físico.');
    } catch (sqlErr) {
      logger.error('>>> [Persistence] Falha ao gravar GPS no SQLite:', sqlErr);
    }

    const tenantidRaw = (config.tenantid || readLocalTenantId() || readSessionTenantId() || '').toString().trim();
    const cleanTenantidRaw = tenantidRaw !== 'undefined' && tenantidRaw !== 'null' ? tenantidRaw : '';
    
    const unitIdRaw = ((config as unknown as Record<string, unknown>).filial || config.unit_id || config._unitid || localStorage.getItem('filial') || sessionStorage.getItem('filial') || '').toString().trim();
    const cleanUnitIdRaw = unitIdRaw !== 'undefined' && unitIdRaw !== 'null' ? unitIdRaw : '';

    if (!cleanTenantidRaw || !cleanUnitIdRaw) {
      logger.warn(">>> [Governance] tenantid/filial ausentes ao salvar configuração de filial. Nenhum valor fixo injetado.");
    }
    
    const tenantid = cleanTenantidRaw || '';
    const unitId = cleanUnitIdRaw || '';
    const unitKey = `${tenantid}_${unitId}`.replace(/\s+/g, '_');

    // Governança (produto comercial): tenant/filial vêm sempre do fluxo de dados.
    // Contexto sem identificador válido => nada é inventado; a âncora permanece
    // apenas no SQLite físico (já salvo acima) e a sincronização em nuvem é pulada.
    if (!tenantid || !unitId) {
      logger.warn('>>> [Governance] tenantid/filial ausentes ao salvar âncora. Sincronização em nuvem ignorada.');
      return true;
    }

    const payload = buildUnitConfigDataPayload(config, tenantid, unitId);

    logger.info('>>> [Persistence] Salvando GPS Local-First (Cache):', unitKey);

    // 2. SALVAMENTO CACHE (LocalStorage + Dexie)
    const localConfigs = JSON.parse(localStorage.getItem('local_unit_configs') || '{}');
    localConfigs[unitKey] = payload;
    localStorage.setItem('local_unit_configs', JSON.stringify(localConfigs));

    try {
      await localDb.unitConfigs.put({
        ...payload,
        unit_id: unitId,
        tenantid: tenantid
      } as UnitConfig);
    } catch (dexieErr) {
      logger.warn('>>> [Persistence] Falha ao espelhar GPS no Dexie:', dexieErr);
    }

    // Sem credenciais no build não há nuvem nenhuma: nada a enviar, nem a enfileirar.
    if (!supabase) return true;

    // A âncora e as flags já ficaram no SQLite/Dexie acima. Só há envio em modo
    // online com rede; um único ponto decide se fica por subir — em BASE LOCAL
    // (zero chamadas de rede, docs/ARCHITECTURE.md §10), sem rede ou com a
    // nuvem a recusar, a âncora entra na fila e sobe depois (portão da F5).
    const modo = getDatabaseMode();
    let confirmada = false;
    if (modo !== 'INTERNAL' && navigator.onLine) {
      confirmada = await pushUnitConfigToCloud(config, tenantid, unitId);
    }
    if (!confirmada) {
      const fila = registarAncoraPendente(localStorage, { ...config, tenantid, filial: unitId, unit_id: unitId });
      const motivo = modo === 'INTERNAL' ? 'BASE LOCAL' : navigator.onLine ? 'nuvem não confirmou' : 'sem rede';
      logger.info(`>>> [GPS] Âncora de ${unitId} fica por subir (${motivo}); fila: ${fila}.`);
    }

    return true;
  } catch (err: unknown) {
    const error = err as Error;
    logger.error('Erro no salvamento Local-First:', error);
    return `Erro Local: ${error.message || 'Falha ao gravar no navegador'}`;
  }
};

/**
 * Reenvia a fila de âncoras que não chegaram à nuvem (`utils/ancoraPendente`).
 *
 * Corre no arranque (dentro do `fetchUnitConfigs`) e quando a rede volta
 * (`App.tsx`). Só actua em modo online com credenciais: em BASE LOCAL a fila
 * espera, sem uma única chamada de rede (F1). Âncora revogada na nuvem sai da
 * fila em vez de ser reposta.
 *
 * Devolve quantas unidades foram confirmadas neste ciclo.
 */
export const flushAncorasPendentes = async (): Promise<number> => {
  if (!supabase || getDatabaseMode() === 'INTERNAL' || !navigator.onLine) return 0;

  let enviadas = 0;
  for (const item of lerAncorasPendentes(localStorage)) {
    if (isRevokedAnchor(item.filial, item.config.lat, item.config.lng)) {
      removerAncoraPendente(localStorage, item.tenantid, item.filial);
      continue;
    }
    const ok = await pushUnitConfigToCloud(item.config, item.tenantid, item.filial);
    if (!ok) continue; // mantém na fila para o próximo ciclo
    removerAncoraPendente(localStorage, item.tenantid, item.filial);
    enviadas++;
  }

  if (enviadas > 0) {
    logger.info(`>>> [GPS] ${enviadas} âncora(s) por subir sincronizada(s) com a nuvem.`);
  }
  return enviadas;
};

/**
 * Converte uma linha de `inventory_config` na config DA FILIAL dela.
 *
 * Devolve `null` quando a linha não é de filial (a linha `config_<tenant>` tem
 * `filial` e `data` nulos) ou quando `data` não traz coordenada utilizável. Era
 * isto que faltava: essas linhas caíam na filial da sessão e sobrescreviam a
 * config com `lat/lng = 0`, deixando a unidade em "FALTA ÂNCORA GPS" mesmo com
 * a âncora gravada no aparelho ou em outro dispositivo.
 */
export const mapInventoryConfigRow = (
  item: Record<string, unknown>,
  fallbackTenantid?: string
): UnitConfig | null => {
  const raw = item.data;
  const itemData = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null;
  if (!itemData || !hasRealAnchor(itemData.lat, itemData.lng)) return null;

  const filial = String(
    item.filial || item.unit_id || item._unitid ||
    itemData.filial || itemData.unit_id || itemData._unitid || ''
  ).trim();
  if (!filial) return null;

  const tenantid = String(
    item.tenantid || resolveTenantId(itemData) || fallbackTenantid || ''
  ).trim();

  return {
    ...(itemData as unknown as UnitConfig),
    filial,
    unit_id: filial,
    ...(tenantid ? { tenantid } : {}),
    lat: Number(itemData.lat),
    lng: Number(itemData.lng),
    radius_meters: Number(itemData.radius_meters ?? 0),
    is_active: itemData.is_active !== false
  } as UnitConfig;
};

/** Prazo das consultas à nuvem no arranque (âncoras/flags). Sem prazo, uma
 * ligação que não responde prendia a tela num estado vazio. */
export const PRAZO_NUVEM_CONFIGS_MS = 6000;

/** Opções da leitura das configs de unidade. */
export interface OpcoesConfigsDeUnidade {
  /** Chamado com as âncoras locais ANTES de qualquer consulta à nuvem. */
  aoCarregarLocais?: (configs: UnitConfig[]) => void;
}

/** O que o app "vê" nunca inclui âncora revogada, venha ela do SQLite, do
 * Dexie, do localStorage ou da nuvem (que pode ainda ter cache de outro
 * aparelho). Sem este filtro o formulário abria pré-preenchido com o valor
 * apagado e o SALVAR recriava a linha. */
const filtrarConfigsVisiveis = (configs: Record<string, UnitConfig>): UnitConfig[] =>
  Object.values(configs).filter(cfg => {
    const unit = cfg?.filial || cfg?.unit_id || (cfg as unknown as Record<string, unknown>)?._unitid;
    return !isRevokedAnchor(unit, cfg?.lat, cfg?.lng);
  });

/**
 * Lê só as âncoras LOCAIS do aparelho (localStorage, Dexie, SQLite,
 * `kardek_gps_ancora_*` e `gps_lat_/gps_lng_`). Não faz chamadas de rede.
 */
const carregarConfigsLocais = async (
  tenantid: string
): Promise<{ configs: Record<string, UnitConfig>; localData: Record<string, unknown> }> => {
    const configs: Record<string, UnitConfig> = {};

    // 1. Carrega do LocalStorage (Sempre disponível)
    const localData = JSON.parse(localStorage.getItem('local_unit_configs') || '{}');
    
    // Se o localStorage estiver vazio, tenta recuperar do Dexie
    if (Object.keys(localData).length === 0) {
      logger.info('>>> [Persistence] LocalStorage de GPS vazio. Tentando Dexie...');
      const dexieConfigs = await localDb.unitConfigs.toArray();
      if (dexieConfigs.length > 0) {
        dexieConfigs.forEach(c => {
          const key = `${c.tenantid}_${c.unit_id}`.replace(/\s+/g, '_');
          localData[key] = c;
        });
        localStorage.setItem('local_unit_configs', JSON.stringify(localData));
      }
    }

    // 1.0 Âncoras revogadas na nuvem saem do cache do aparelho. Sem isto o
    // `local_unit_configs` do telemóvel devolvia a coordenada antiga e o próximo
    // salvamento recriava a linha em `inventory_config`.
    try {
      const revokedKeys = Object.keys(localData).filter(k => {
        const cfg = localData[k] as UnitConfig | undefined;
        const unit = cfg?.filial || cfg?.unit_id || (cfg as unknown as Record<string, unknown>)?._unitid;
        return isRevokedAnchor(unit, cfg?.lat, cfg?.lng);
      });
      if (revokedKeys.length > 0) {
        revokedKeys.forEach(k => delete localData[k]);
        localStorage.setItem('local_unit_configs', JSON.stringify(localData));
        logger.info(`>>> [GPS] ${revokedKeys.length} âncora(s) revogada(s) removidas do cache local.`);
      }
    } catch (err) {
      logger.warn('>>> [GPS] Falha ao limpar âncoras revogadas do cache local:', err);
    }

    // 1.1 Carrega do SQLite Físico (Soberania de Dados)
    // ATENÇÃO: a tabela unit_configs guarda flags de política (hasGps/requireNf...) e o
    // saveUnitConfigs mapeia SEM lat/lng/unit_id. Só consideramos âncora GPS registros com
    // filial/unit_id + coordenadas não-zero, e NUNCA retornamos cedo no INTERNAL antes de
    // mesclar o cache rico local (localStorage/Dexie) — senão o botão GPS fica apagado para
    // todas as unidades, mesmo as que têm âncora gravada.
    try {
      const { sqliteService } = await import('./sqliteService');
      if (sqliteService.getIsInitialized()) {
        const sqlConfigs = await sqliteService.getUnitConfigsFromSql();
        if (sqlConfigs && sqlConfigs.length > 0) {
          sqlConfigs.forEach(c => {
            const rec = c as Record<string, unknown>;
            const unitId = String(rec.filial || rec.unit_id || '');
            if (!unitId) return;
            const hasCoords = rec.lat !== undefined && rec.lng !== undefined &&
              !isNaN(Number(rec.lat)) && !isNaN(Number(rec.lng)) &&
              Number(rec.lat) !== 0 && Number(rec.lng) !== 0;
            if (!hasCoords) return; // registro de política sem âncora GPS → ignora
            configs[unitId] = {
              ...(rec as unknown as UnitConfig),
              filial: unitId,
              unit_id: unitId,
              tenantid: String(rec.tenantid || tenantid)
            };
          });
        }
      } else {
        logger.warn('>>> [Persistence] SQLite não inicializado ainda. Ignorando consulta de UnitConfigs locais neste ciclo.');
      }
    } catch (err) {
      logger.warn('>>> [Persistence] Erro ao recuperar UnitConfigs do SQLite:', err);
    }

    // Cache rico (localStorage local_unit_configs + espelho Dexie) — fonte de verdade da
    // ancora GPS. Vence o SQLite para a mesma unidade (mesma chave unitId).
    // O filtro de tenant tolera o fallback vazio/sentinelas para nunca perder âncoras
    // gravadas sem tenant explícito (legado).
    const tNorm = String(tenantid || '').trim().toUpperCase();
    const tenantIsFallback = !tNorm || tNorm === 'UNDEFINED' || tNorm === 'NULL';
    Object.values(localData).forEach((c: unknown) => {
      const config = c as UnitConfig;
      const cfgTenant = String(config.tenantid || '').trim().toUpperCase();
      if (cfgTenant === tNorm || (tenantIsFallback && !cfgTenant)) {
        configs[config.filial || config.unit_id || ''] = config;
      }
    });

    // FIX(CRITICO): tambem le as ancoras gravadas diretamente pelo UnitConfigurator
    // (localStorage `kardek_gps_ancora_<unidade>` + sessionStorage `gps_lat_/gps_lng_`).
    // Garante que a ancora resolva mesmo se o espelho `local_unit_configs` falhar ou o
    // tenant divergir — o botao GPS nunca mais fica 'SEM ANCORA' depois de salvar.
        // Helper canônico de âncora real — utils/gpsAnchors (coberto por testes).
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key && key.startsWith('kardek_gps_ancora_')) {
          const rec = JSON.parse(localStorage.getItem(key) || 'null') as Record<string, unknown> | null;
          const uId = String(rec?.filial || rec?.unit_id || rec?._unitid || '').trim();
          if (uId && hasRealAnchor(rec?.lat, rec?.lng)) {
            configs[uId] = {
              ...(rec as unknown as UnitConfig),
              filial: uId,
              unit_id: uId,
              tenantid: String(rec?.tenantid || tenantid)
            };
          }
        }
      }
    } catch (err) {
      logger.warn('>>> [Persistence] Falha ao ler ancoras kardek_gps_ancora do localStorage:', err);
    }

    try {
      for (let i = 0; i < sessionStorage.length; i++) {
        const key = sessionStorage.key(i);
        if (key && key.startsWith('gps_lat_')) {
          const unit = key.slice('gps_lat_'.length);
          const lat = Number(sessionStorage.getItem(key));
          const lng = Number(sessionStorage.getItem('gps_lng_' + unit));
          // Nunca sobrescreve uma config mais rica (local/nuvem): era isso que
          // apagava a proveniência `source` da âncora a cada leitura de sessão.
          if (unit && hasRealAnchor(lat, lng) && !configs[unit]) {
            // Proveniência vem do config gravado no salvamento.
            // Se houver rascunho salvo, usa-se a proveniência armazenada;
            // senão, só usa 'manual' para unidades verdadeiramente novas (sem config prévio).
            const savedRaw = sessionStorage.getItem(`unit_gps_config_${unit}`);
            let source: UnitConfig['source'];
            try {
              const saved = savedRaw ? (JSON.parse(savedRaw) as { source?: UnitConfig['source'] }) : null;
              // Sempre que houver chave de config salva, respeita-se a proveniência.
              // Isso evita que trocar de unidade e voltar rebaixe sensor para manual.
              source = saved ? (saved.source || 'manual') : 'manual';
            } catch {
              source = 'manual';
            }
            configs[unit] = {
              filial: unit,
              unit_id: unit,
              tenantid: tenantid || '',
              lat,
              lng,
              radius_meters: Number(sessionStorage.getItem('unit_gps_radius_' + unit)) || 500,
              is_active: true,
              source,
              updated_at: new Date().toISOString()
            } as UnitConfig;
          }
        }
      }
    } catch (err) {
      logger.warn('>>> [Persistence] Falha ao ler ancoras gps_lat do sessionStorage:', err);
    }

    return { configs, localData };
};

/** Só as âncoras locais do aparelho, sem uma única chamada de rede. */
export const readLocalUnitConfigs = async (tenantid: string): Promise<UnitConfig[]> => {
  try {
    const { configs } = await carregarConfigsLocais(tenantid);
    return filtrarConfigsVisiveis(configs);
  } catch (err) {
    logger.error('Erro ao ler as configs locais:', err);
    return [];
  }
};

/**
 * Busca as configurações de geofencing combinando Local e Nuvem.
 *
 * `aoCarregarLocais` recebe as âncoras do aparelho antes de qualquer pedido à
 * nuvem: a tela mostra a posição guardada sem esperar pela rede. As consultas
 * à nuvem têm prazo (`PRAZO_NUVEM_CONFIGS_MS`): se não responderem a tempo,
 * ficam as âncoras locais.
 */
export const fetchUnitConfigs = async (
  tenantid: string,
  opcoes: OpcoesConfigsDeUnidade = {}
): Promise<UnitConfig[]> => {
  // Mesma regra do resto do módulo: sem a chave gravada, decide pelas credenciais
  // do build — antes o GPS ficava só local enquanto o app já usava a nuvem.
  const isInternal = getDatabaseMode() === 'INTERNAL';
  
  try {
    const { configs, localData } = await carregarConfigsLocais(tenantid);
    const visibleConfigs = (): UnitConfig[] => filtrarConfigsVisiveis(configs);

    // 1.9 A tela recebe já as âncoras locais; a nuvem é só complemento.
    const locais = visibleConfigs();
    try {
      opcoes.aoCarregarLocais?.(locais);
    } catch (err) {
      logger.warn('>>> [GPS] Falha ao entregar as âncoras locais:', err);
    }

    // Modo interno ou sem rede: devolve já as âncoras locais, sem esperar pela
    // nuvem. Antes, offline, a tela ficava com a lista vazia enquanto o pedido
    // à nuvem pendia e a busca não achava a âncora da unidade (ex.: pelo código
    // da filial `010102`).
    const semRede = typeof navigator !== 'undefined' && navigator.onLine === false;
    if (isInternal || semRede) {
      logger.info(`>>> [Local] fetchUnitConfigs retornando ${locais.length} configs locais.`);
      return locais;
    }

    if (!supabase) return locais;

    // Âncoras que ficaram por subir (marcadas sem rede ou em BASE LOCAL) sobem
    // antes da leitura: é isto que faz a âncora de um aparelho voltar noutro
    // depois de reconectar, sem obrigar a reabrir a tela de configuração. Com
    // prazo: uma fila presa não pode prender o arranque.
    try {
      await comTecto(flushAncorasPendentes(), 2500, 'envio de âncoras pendentes');
    } catch (err) {
      logger.warn('>>> [GPS] Envio das âncoras pendentes não terminou no prazo:', err);
    }

    // 2. Tenta carregar da Nuvem (inventory_config) para atualizar o local
    try {
      const { data, error } = await comTecto<{
        data: Array<Record<string, unknown>> | null;
        error: { message?: string } | null;
      }>(
        supabase
          .from('inventory_config')
          .select('*')
          .eq('tenantid', tenantid),
        PRAZO_NUVEM_CONFIGS_MS,
        'inventory_config'
      );

      if (data && !error) {
        data.forEach((item: Record<string, unknown>) => {
          const mapped = mapInventoryConfigRow(item, tenantid);
          // Linha sem âncora (ex.: `config_<tenant>`, com `data` nulo) não é
          // configuração de filial: não cria nem substitui config nenhuma.
          if (!mapped) return;
          configs[String(mapped.filial)] = mapped;
        });

        // Atualiza o local com o que veio da nuvem, mas preserva dados locais mais recentes
        const updatedLocal = { ...localData };
        data.forEach((item: Record<string, unknown>) => {
          const mapped = mapInventoryConfigRow(item, tenantid);
          if (!mapped) return; // linha global/sem âncora nunca entra no cache de filial
          const cloudTime = new Date(String(item.updated_at || '') || 0).getTime();
          // Mesma chave do `saveUnitConfig` (tenant_filial) — antes a linha da
          // nuvem era gravada com outra chave e o cache local não a encontrava.
          const itemKey = `${String(mapped.tenantid || tenantid)}_${String(mapped.filial)}`.replace(/\s+/g, '_');
          const localItem = localData[itemKey] as UnitConfig | undefined;
          const localTime = localItem ? new Date(String(localItem.updated_at || '') || 0).getTime() : 0;

          // Só sobrescreve se o dado da nuvem for realmente mais novo
          if (cloudTime >= localTime) {
            updatedLocal[itemKey] = mapped;
          }
        });
        localStorage.setItem('local_unit_configs', JSON.stringify(updatedLocal));
      }

      // 3. Flags de política (unit_configs) — a nuvem é a fonte entre
      // dispositivos. A âncora vem de `inventory_config`; aqui chegam as regras
      // da filial (exigir NF/seriado/plaqueta...), que antes ficavam só no
      // aparelho onde foram configuradas.
      try {
        const { data: flagRows, error: flagErr } = await comTecto<{
          data: unknown[] | null;
          error: unknown;
        }>(
          supabase
            .from('unit_configs')
            .select('filial, unit_id, lat, lng, radius_meters, flags')
            .eq('tenantid', tenantid),
          PRAZO_NUVEM_CONFIGS_MS,
          'unit_configs'
        );

        if (flagRows && !flagErr) {
          flagRows.forEach((raw: unknown) => {
            const row = raw as {
              filial?: string | null; unit_id?: string | null;
              lat?: number | null; lng?: number | null;
              radius_meters?: number | null; flags?: unknown;
            };
            const filial = String(row.filial || row.unit_id || '').trim();
            if (!filial) return;

            const existing = configs[filial];
            // `unit_configs` é a fonte canónica: quando tem âncora real, vence a
            // que veio de `inventory_config`. Sem âncora canónica valem as
            // flags e/ou a âncora antiga (compatibilidade com builds antigos).
            const canonical = resolveCanonicalUnitAnchor(existing, row);
            if (!canonical) {
              if (existing) configs[filial] = mergeUnitFlags(existing, row.flags);
              return;
            }
            configs[filial] = mergeUnitFlags(
              {
                tenantid,
                filial,
                unit_id: filial,
                lat: canonical.lat,
                lng: canonical.lng,
                radius_meters: canonical.radius_meters,
                is_active: existing?.is_active ?? true
              } as UnitConfig,
              row.flags
            );
          });
        }
      } catch (err) {
        logger.warn('>>> [Supabase] Flags de unidade indisponíveis na nuvem (usa local):', err);
      }
    } catch (err) {
      logger.warn('>>> [Supabase] Falha ao buscar configs da nuvem, usando apenas locais.', err);
    }

    return visibleConfigs();
  } catch (err) {
    logger.error('Erro ao buscar configs Local-First:', err);
    return [];
  }
};

// ============================================================================
// fetchTenantFiliais — Filiais atribuídas a um contrato (tenantid) para a
// ETAPA 2/2 do login (seleção de filial na tela de login).
// ----------------------------------------------------------------------------
// Fonte de verdade: NUVEM (assets agrupados por filial + unit_configs).
// Fallback LOCAL (base já baixada / offline): local_assets, unit_configs e
// local_unit_configs (localStorage + espelho Dexie).
// Units do perfil (profileUnits) SEMPRE são mescladas: garantem que as filiais
// autorizadas do usuário apareçam mesmo com a base vazia ou sem network.
// Sentinelas (DEFAULT/NULL/0/UNDEFINED/TODAS) nunca viram opção de filial.
// ============================================================================
export interface TenantFilial {
  /** Nome da filial — UPPER + trim (canônico). */
  filial: string;
  tenantid: string;
  /** Contagem de ativos da filial na nuvem (quando disponível). */
  assetCount?: number;
  source: 'cloud' | 'local' | 'profile';
}

const FILIAL_SENTINELS = new Set(['', 'DEFAULT', 'NULL', '0', 'UNDEFINED', 'TODAS']);

export const fetchTenantFiliais = async (
  tenantid: string,
  opts: { profileUnits?: string[]; includeLocal?: boolean } = {},
): Promise<TenantFilial[]> => {
  const tenant = String(tenantid || '').trim().toUpperCase();
  if (!tenant) return [];

  const map = new Map<string, TenantFilial>();
  const add = (raw: unknown, source: TenantFilial['source'], count?: unknown) => {
    const norm = String(raw ?? '').trim().toUpperCase();
    if (!norm || FILIAL_SENTINELS.has(norm)) return;
    const existing = map.get(norm);
    const parsedCount = Number(count);
    const hasCount = typeof count === 'number' || (typeof count === 'string' && count.trim() !== '' && !isNaN(parsedCount));
    if (!existing) {
      map.set(norm, {
        filial: norm,
        tenantid: tenant,
        source,
        ...(hasCount ? { assetCount: Math.max(0, parsedCount) } : {}),
      });
    } else if (hasCount && existing.assetCount === undefined) {
      existing.assetCount = Math.max(0, parsedCount);
    }
  };

  // 1. Nuvem (só quando online, com credenciais reais e Supabase configurado —
  // modo INTERNAL/local não tenta rede com placeholders)
  let cloudOk = false;
  if (!isInternalMode && supabase && navigator.onLine) {
    try {
      // DISTINCT PAGINADO: PostgREST limita cada request a ~1000 linhas — sem
      // range() um tenant com >1000 ativos mostraria só as filiais das primeiras
      // linhas (bug real: CICOPAL 12.636 ativos / 5 filiais listava apenas 1).
      const PAGE = 1000;
      const filiaisNuvem: string[] = [];
      for (let start = 0; ; start += PAGE) {
        const { data, error } = await supabase
          .from('assets')
          .select('filial')
          .eq('tenantid', tenant)
          .not('filial', 'is', null)
          .range(start, start + PAGE - 1);
        if (error) throw error;
        const rows = data || [];
        rows.forEach((row: { filial?: string | null }) => {
          const v = String(row.filial ?? '').trim();
          if (v) filiaisNuvem.push(v);
        });
        if (rows.length < PAGE) break;
      }

      // Contagem exata por filial (best-effort, em paralelo, com teto para não
      // pesar o login em contratos com dezenas de filiais).
      const uniq = Array.from(new Set(filiaisNuvem));
      const counts = new Map<string, number>();
      if (uniq.length > 0 && uniq.length <= 60) {
        const results = await Promise.all(uniq.map(async (f) => {
          try {
            const r = await supabase
              .from('assets')
              .select('id', { count: 'exact' })
              .eq('tenantid', tenant)
              .eq('filial', f);
            return [f, r.count ?? 0] as const;
          } catch {
            return [f, undefined] as const;
          }
        }));
        results.forEach(([f, c]) => {
          if (typeof c === 'number') counts.set(f, c);
        });
      }
      uniq.forEach((f) => add(f, 'cloud', counts.get(f)));
      cloudOk = map.size > 0;
    } catch (err) {
      logger.warn('[fetchTenantFiliais] Falha ao listar filiais da nuvem:', err);
    }

    // Filiais configuradas (unit_configs) — cobre filiais sem ativos
    try {
      const { data: cfg, error: cfgErr } = await supabase
        .from('unit_configs')
        .select('filial')
        .eq('tenantid', tenant);
      if (!cfgErr) (cfg || []).forEach((row: { filial?: string | null }) => add(row.filial, 'cloud'));
    } catch {
      // silencioso — fallback local cobre
    }
  }

  // 2. Local — quando a nuvem não trouxe nada (offline/base vazia) ou includeLocal
  if (!cloudOk || opts.includeLocal) {
    try {
      const rows = await db.local_assets
        .filter((a) => String(resolveTenantId(a) || '').trim().toUpperCase() === tenant)
        .toArray();
      rows.forEach((a) => add(a.filial, 'local'));
    } catch {
      // silencioso
    }
    try {
      const rows = await db.unit_configs.toArray();
      rows.forEach((c) => {
        const t = String((c as { tenantid?: string }).tenantid || '').trim().toUpperCase();
        if (!t || t === tenant) add((c as { filial?: string; unit_id?: string; _unitid?: string; nome?: string }).filial || (c as { unit_id?: string }).unit_id || (c as { _unitid?: string })._unitid || (c as { nome?: string }).nome, 'local');
      });
    } catch {
      // silencioso
    }
    try {
      const localData = JSON.parse(localStorage.getItem('local_unit_configs') || '{}');
      Object.values(localData).forEach((c) => {
        const rec = (c || {}) as { tenantid?: string; filial?: string; unit_id?: string; _unitid?: string };
        const t = String(rec.tenantid || '').trim().toUpperCase();
        if (!t || t === tenant) add(rec.filial || rec.unit_id || rec._unitid, 'local');
      });
    } catch {
      // silencioso
    }
    try {
      const rows = await localDb.unitConfigs.toArray();
      rows.forEach((c) => {
        const rec = (c || {}) as { tenantid?: string; filial?: string; unit_id?: string; _unitid?: string };
        const t = String(rec.tenantid || '').trim().toUpperCase();
        if (!t || t === tenant) add(rec.filial || rec.unit_id || rec._unitid, 'local');
      });
    } catch {
      // silencioso
    }
  }

  // 3. Perfil — SEMPRE mesclado por último (fonte autoritativa de acesso)
  (opts.profileUnits || []).forEach((u) => add(u, 'profile'));

  return Array.from(map.values()).sort((a, b) => a.filial.localeCompare(b.filial));
};
