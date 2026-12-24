/**
 * FILA DA TRILHA DE AUDITORIA PARA A NUVEM (F2)
 * ============================================================================
 * Em Base Oficial, `logAuditEvent` escrevia direto no Supabase com um timeout
 * de 2 s e, se a rede falhasse, só deixava uma linha no log técnico: o evento
 * de auditoria perdia-se. A trilha local (`audit_logs` do Dexie) passa a ser o
 * destino durável — todo o evento é gravado no aparelho e sobe depois por esta
 * fila, em lotes, com retry.
 *
 * IDEMPOTÊNCIA: cada evento leva `client_event_id` = `id` local (estável). O
 * envio é um `upsert` por essa coluna, por isso reenviar o mesmo lote não
 * duplica linhas na nuvem. A coluna e o índice único estão em
 * `docs/supabase_bootstrap.sql`; sem a migração aplicada o envio falha, a
 * linha fica na fila com o erro carimbado e o contador do Gestor mostra o
 * atraso — nada é apagado nem dado como enviado.
 */
import { supabase, estadoDaSessaoNuvem } from './supabaseService';
import { mensagemDeRecusa42501 } from '../utils/sessaoNuvem';
import { canPushToCloud } from './pushGate';
import { db, dataDoEvento, type DexieAuditLog } from './sqliteService';
import { getCurrentTenantid } from '../utils/tenantAtual';
import { descreverErroNuvem } from '../utils/erroNuvem';
import { logger } from '../utils/logger';

/** Eventos por lote — o mesmo porte das cargas (`DatabaseLoaderService`). */
export const LOTE_AUDITORIA = 200;
/**
 * Tempo máximo de um lote antes de a tentativa ser dada por falhada.
 *
 * Eram 8 s — menos do que o envio dos ativos (`UPSERT_TIMEOUT_MS`, 15 s). Num
 * link de campo lento o lote da trilha era cortado a meio, ficava carimbado
 * como falhado e nunca subia, mesmo com o esquema em ordem. Passa a 20 s: um
 * lote de 200 eventos com TLS aberto não cabe em 8 s a 0,2 KB/s.
 */
export const TEMPO_LIMITE_ENVIO_MS = 20000;
/**
 * Tempo máximo da contagem da trilha na nuvem (só leitura).
 *
 * Contar exige uma varredura do contrato na nuvem — com a rede do aparelho
 * lenta, 8 s davam sempre «tempo esgotado» e o cartão dizia «nuvem
 * indisponível» sem que nada estivesse errado.
 */
export const TEMPO_LIMITE_CONTAGEM_MS = 20000;
/**
 * Quantas correções de esquema um lote aceita antes de desistir: uma por
 * coluna em falta, mais a troca de `upsert` para `insert`.
 */
const MAXIMO_AJUSTES_DE_ESQUEMA = 12;
/** Linhas por página na leitura dos `client_event_id` (teto de resposta do PostgREST). */
export const IDS_POR_PAGINA = 1000;
/**
 * Teto de páginas da leitura dos `client_event_id`.
 *
 * Sem teto, um contrato grande faria a fila ler a nuvem sem fechar; com o
 * teto, a leitura que não termina em `IDS_POR_PAGINA * MAXIMO_PAGINAS_IDS`
 * ids devolve falha e o lote não é inserido.
 */
export const MAXIMO_PAGINAS_IDS = 20;
/**
 * Quantas tentativas um evento aceita antes de ser posto de lado.
 *
 * Sem este tecto, uma linha que a nuvem recusa sempre (por exemplo, um
 * `tenantid` que viola uma política) ficava na fila para sempre.
 */
export const MAXIMO_TENTATIVAS_AUDITORIA = 5;
/** Primeira espera depois de uma falha (o ciclo de fundo corre a cada 60 s). */
export const ESPERA_BASE_RETENTATIVA_MS = 60_000;
/** Tecto da espera crescente: 30 min entre tentativas do mesmo evento. */
export const ESPERA_MAXIMA_RETENTATIVA_MS = 30 * 60_000;
/**
 * Quantas chamadas à nuvem a procura do evento que bloqueia pode gastar.
 *
 * O lote que falha é dividido ao meio até ficar um evento só: um lote de 200
 * com um evento mau custa cerca de 17 chamadas. O tecto protege a rede do
 * aparelho quando há muitos eventos maus — o que não for provado fica à
 * espera, sem gastar tentativa.
 */
export const MAXIMO_PEDIDOS_ISOLAMENTO = 30;
/**
 * Tempo total da procura do evento que bloqueia, por ciclo.
 *
 * O tecto de chamadas não chega: 30 chamadas de 20 s seriam 10 minutos e o
 * ciclo de sincronização de 60 s ficava preso. A procura fecha ao fim de 40 s:
 * nenhum envio começa se não couber no prazo, por isso o ciclo não passa dos
 * 40 s. O que não foi provado fica à espera, sem gastar tentativa.
 */
export const TEMPO_LIMITE_ISOLAMENTO_MS = 40_000;
/**
 * Tempo total que a fila da trilha pode gastar num ciclo de sincronização.
 *
 * O ciclo de fundo corre a cada 60 s e ainda envia ativos, fotos e faz a
 * reconciliação, por isso a fila para aos 40 s e deixa 20 s de folga. Fica
 * também muito longe da trava de 2 min do ciclo (`isSyncLockStuck`).
 *
 * Sem este tecto, repetir lotes sem fim prendia o ciclo e adiava as outras
 * filas (ativos e fotos).
 */
export const TEMPO_LIMITE_CICLO_AUDITORIA_MS = 40_000;
/**
 * Quantos lotes a fila pode subir num ciclo.
 *
 * Repetir lotes é o que esvazia a fila de um aparelho que ficou dias offline,
 * mas a passagem tem de acabar. Com 200 eventos por lote, 25 lotes são 5000
 * eventos por ciclo — qualquer fila real esvazia em poucos minutos.
 */
export const MAXIMO_LOTES_POR_CICLO = 25;

/**
 * Espera antes da tentativa seguinte, a dobrar a cada falha.
 *
 * 1 → 1 min, 2 → 2 min, 3 → 4 min, 4 → 8 min, 5 → 16 min (tecto 30 min).
 * `_syncAttempts` já era incrementado e nunca lido: o evento era reenviado em
 * todos os ciclos, sempre com o mesmo erro.
 */
export const esperaDaTentativa = (tentativas: number): number => {
  const n = Math.max(1, Math.floor(tentativas));
  return Math.min(ESPERA_BASE_RETENTATIVA_MS * 2 ** (n - 1), ESPERA_MAXIMA_RETENTATIVA_MS);
};

/** Este evento pode entrar no lote agora? (fora de lado ou à espera → não) */
const podeTentarAgora = (log: DexieAuditLog, agora: number): boolean => {
  if (log._syncPaused === 1) return false;
  const proxima = log._syncNextAt ? Date.parse(log._syncNextAt) : NaN;
  return !Number.isFinite(proxima) || proxima <= agora;
};

export interface ResultadoFilaAuditoria {
  success: boolean;
  /** Eventos confirmados pela nuvem nesta passagem. */
  enviados: number;
  /** Eventos que ficaram na fila nesta passagem. */
  falhados: number;
  /** Eventos ainda por subir depois da passagem (só conta). */
  pendentes?: number;
  /** Quantos lotes subiram nesta passagem (1 por ciclo, antes desta correção). */
  lotes?: number;
  error?: string;
}

/** Lê um campo JSON local sem rebentar com texto livre. */
const lerJson = (valor: string | null | undefined): unknown => {
  if (!valor) return undefined;
  try {
    const parsed = JSON.parse(valor);
    return parsed && typeof parsed === 'object' ? parsed : undefined;
  } catch {
    return undefined;
  }
};

/**
 * Mapeamento local → nuvem, fixado pelo plano de F2:
 * `usuario → user_email`, `acao → action`, `tabela → table_name`,
 * `registro_id → record_id`, `new_data`/`old_data` → as mesmas colunas e
 * `updated_at → created_at`.
 *
 * O `tenantid` do evento vem do **nascimento** (carimbado em `sqliteService` e
 * em `localDb.auditLogs.add`): subir com o contrato activo no momento do envio
 * arquivava em B um evento que aconteceu em A. O `tenantFallback` só serve as
 * linhas antigas, escritas antes deste carimbo existir.
 *
 * `delta` continua a alimentar `new_data` quando a linha é legada — e só nesse
 * caso, porque o `delta` antigo guardava UM estado e perdia o outro.
 */
/**
 * Resultado da leitura dos `client_event_id` do contrato na nuvem.
 *
 * `ok: false` significa «não sei o que a nuvem já tem»: lista vazia não é
 * resposta equivalente a nuvem vazia. Quem chama tem de deixar o lote na fila.
 */
export type LeituraIdsNuvem =
  | { ok: true; ids: string[] }
  | { ok: false; motivo: string };

/**
 * Lê os `client_event_id` que o contrato já tem na nuvem, em páginas.
 *
 * Serve só o caminho sem o índice único (`42P10`): a nuvem recusa o
 * `ON CONFLICT`, e um `insert` simples voltava a arquivar o que já lá estava.
 * Com esta lista, a fila envia apenas os ids que faltam.
 *
 * FALHA FECHADA: qualquer dúvida — sem instância, sem contrato, erro da nuvem,
 * tempo esgotado, resposta sem lista ou leitura que passa do teto de páginas —
 * devolve `ok: false` com o motivo. Um `[]` era lido como «a nuvem está vazia»
 * e o lote inteiro seguia por `insert`, que duplica eventos. A fila carimba o
 * motivo e tenta outra vez; nunca arquiva às cegas.
 */
export const buscarClientEventIdsJaNaNuvem = async (
  tenantid: string | null,
  /** Tecto de tempo desta leitura; o chamador pode encurtá-lo. */
  tempoLimiteMs: number = TEMPO_LIMITE_CONTAGEM_MS
): Promise<LeituraIdsNuvem> => {
  if (!supabase) return { ok: false, motivo: 'a instância do Supabase não está disponível' };
  if (!canPushToCloud()) {
    return { ok: false, motivo: 'o envio para a nuvem está bloqueado neste ambiente' };
  }

  const tenant = String(tenantid ?? '').trim().toUpperCase();
  if (!tenant) {
    return {
      ok: false,
      motivo: 'o contrato (tenantid) está vazio, por isso a leitura não consegue filtrar a nuvem',
    };
  }

  const segundos = Math.round(tempoLimiteMs / 1000);
  const prazo = Date.now() + tempoLimiteMs;
  const ids: string[] = [];

  for (let pagina = 0; pagina < MAXIMO_PAGINAS_IDS; pagina++) {
    const de = pagina * IDS_POR_PAGINA;
    const restante = prazo - Date.now();
    if (restante <= 0) {
      return { ok: false, motivo: `tempo esgotado ao ler os client_event_id (${segundos} s)` };
    }

    let resultado: {
      data?: Array<{ client_event_id?: unknown }> | null;
      error?: { message?: string; code?: string } | null;
    };
    try {
      resultado = await Promise.race([
        supabase
          .from('audit_logs')
          .select('client_event_id')
          .eq('tenantid', tenant)
          .order('client_event_id')
          .range(de, de + IDS_POR_PAGINA - 1),
        new Promise<never>((_, reject) =>
          setTimeout(
            () => reject(new Error(`tempo esgotado ao ler os client_event_id (${segundos} s)`)),
            restante
          )
        ),
      ]);
    } catch (err) {
      const motivo = descreverErroNuvem(err);
      logger.warn(`>>> [Auditoria] Falha ao ler os client_event_id: ${motivo}`);
      return { ok: false, motivo };
    }

    const erro = resultado?.error;
    if (erro) {
      const motivo = `${erro.code ? `[${erro.code}] ` : ''}${erro.message || ''}`.trim();
      logger.warn(`>>> [Auditoria] Falha ao ler os client_event_id: ${motivo}`);
      return { ok: false, motivo: motivo || 'a nuvem recusou a leitura dos client_event_id' };
    }

    const dados = resultado?.data;
    if (!Array.isArray(dados)) {
      logger.warn('>>> [Auditoria] A resposta não trouxe a lista de client_event_id: o lote não é inserido.');
      return { ok: false, motivo: 'a resposta da nuvem não trouxe a lista de client_event_id' };
    }

    for (const linha of dados) {
      const id = String(linha?.client_event_id ?? '');
      if (id) ids.push(id);
    }

    // Página incompleta = última página.
    if (dados.length < IDS_POR_PAGINA) return { ok: true, ids };
  }

  return {
    ok: false,
    motivo: `a leitura passou de ${MAXIMO_PAGINAS_IDS * IDS_POR_PAGINA} client_event_id sem terminar`,
  };
};

export const mapearLogParaNuvem = (log: DexieAuditLog, tenantFallback: string | null) => {
  const newData = lerJson(log.new_data) ?? lerJson(log.delta);
  const oldData = lerJson(log.old_data);
  return {
    client_event_id: log.id,
    user_email: log.usuario || '',
    action: log.acao || 'UNKNOWN',
    table_name: log.tabela || '',
    record_id: log.registro_id || '',
    details: log.details || '',
    origin: 'APP',
    tenantid: log.tenantid || tenantFallback,
    // A hora do evento, não a do envio: a trilha tem de dizer QUANDO aconteceu.
    // A data é validada outra vez aqui: um evento gravado antes da validação
    // na nascença pode trazer `"nao-e-data"` e a nuvem recusava o lote todo.
    created_at: dataDoEvento(log.updated_at),
    ...(newData !== undefined ? { new_data: newData } : {}),
    ...(oldData !== undefined ? { old_data: oldData } : {}),
  };
};

/**
 * Quantos eventos ainda estão na fila activa (por subir, à espera ou a tentar).
 *
 * Os eventos postos de lado depois de `MAXIMO_TENTATIVAS_AUDITORIA` não contam
 * aqui: contam em `contarAuditoriaDeLado`, para o operador ver os dois números.
 *
 * Lê pelo índice `_synced` (v15), não pela tabela inteira: a `audit_logs`
 * cresce com cada ação de campo e o cartão global repete esta contagem em todos
 * os ecrãs. O `.and()` só filtra as linhas que o índice já devolveu. Eventos
 * antigos sem `_synced` entram no índice como pendentes na migração da v15.
 */
export const contarAuditoriaPendente = async (): Promise<number> =>
  db.audit_logs.where('_synced').equals(0).and((log) => log._syncPaused !== 1).count();

/**
 * Quantos eventos foram postos de lado (não voltam a ser tentados sós).
 *
 * Lê pelo índice `_syncPaused` (v14), não pela tabela inteira: o cartão global
 * de pendentes repete esta contagem a cada 5 s, em todos os ecrãs, e a
 * `audit_logs` cresce com cada ação de campo. O `.and()` só filtra as linhas
 * que o índice já devolveu.
 */
export const contarAuditoriaDeLado = async (): Promise<number> =>
  db.audit_logs.where('_syncPaused').equals(1).and((log) => log._synced !== 1).count();

/**
 * Devolve à fila todos os eventos postos de lado (tentativas a zero).
 *
 * Serve depois de corrigir a causa (migração aplicada, sessão aberta): sem
 * isto, um evento posto de lado ficava parado no aparelho para sempre.
 */
export const devolverEventosDeLado = async (): Promise<number> =>
  db.audit_logs
    .where('_syncPaused')
    .equals(1)
    .and((log) => log._synced !== 1)
    .modify({ _syncPaused: 0, _syncAttempts: 0, _syncNextAt: null });

/**
 * Motivo carimbado na fila da trilha (o mais recente que houver).
 *
 * Sem isto, um evento preso só dizia «N por subir»: o operador não tinha como
 * dizer o que a nuvem recusou, e o erro ficava só no log técnico do aparelho.
 * Devolve `null` quando não há erro carimbado (fila limpa ou só à espera).
 */
export const motivoDoBloqueioDaFila = async (): Promise<string | null> => {
  // Primeiro um evento posto de lado: é o que precisa de decisão do operador.
  const deLado = await db.audit_logs
    .where('_syncPaused')
    .equals(1)
    .and((log) => log._synced !== 1 && !!log._syncError)
    .limit(1)
    .toArray();
  if (deLado[0]?._syncError) return String(deLado[0]._syncError);

  // Depois um evento ainda na fila: lê pelo índice `_synced` (v15), por isso a
  // história já confirmada não é aberta para achar o erro carimbado.
  const comErro = await db.audit_logs
    .where('_synced')
    .equals(0)
    .and((log) => !!log._syncError)
    .limit(1)
    .toArray();
  const motivo = comErro[0]?._syncError;
  return motivo ? String(motivo) : null;
};

/**
 * Retrato do contador remoto da trilha.
 *
 * `off` = a nuvem não foi consultada (BASE LOCAL ou aparelho offline) — não é
 * erro. `ok` = total lido para o contrato. `erro` = a nuvem recusou, o pedido
 * passou do tempo limite, ou não há contrato resolvido (nunca se conta a
 * tabela inteira: a trilha é multi-tenant, e uma contagem global expunha
 * eventos de outro contrato).
 */
export interface ContagemAuditoriaNuvem {
  estado: 'off' | 'ok' | 'erro';
  /** Contrato consultado (normalizado em maiúsculas); `null` sem contrato. */
  tenantid: string | null;
  /** Linhas da trilha na nuvem para o contrato (só quando `estado === 'ok'`). */
  total: number | null;
  message?: string;
}

/**
 * Quantos eventos da trilha do contrato já estão na nuvem.
 *
 * É só leitura (`head: true`, `count: exact`): nenhuma linha é transferida,
 * enviada ou alterada. Serve de contra-prova ao contador «N por subir» — um
 * erro de esquema (por exemplo, a migração `client_event_id` por aplicar)
 * aparece carimbado aqui, em vez de deixar o operador sem saber se subiu.
 */
export const contarAuditoriaNuvem = async (
  tenantid?: string | null
): Promise<ContagemAuditoriaNuvem> => {
  const tenant = String(tenantid ?? getCurrentTenantid() ?? '').trim().toUpperCase();

  if (!canPushToCloud() || !supabase) {
    return {
      estado: 'off',
      tenantid: tenant || null,
      total: null,
      message: 'BASE LOCAL — a nuvem não é consultada.'
    };
  }
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return { estado: 'off', tenantid: tenant || null, total: null, message: 'Aparelho sem conexão.' };
  }
  if (!tenant) {
    return {
      estado: 'erro',
      tenantid: null,
      total: null,
      message: 'Sem contrato resolvido — a contagem não é global.'
    };
  }

  try {
    const resposta = await Promise.race([
      supabase
        .from('audit_logs')
        .select('id', { count: 'exact', head: true })
        .eq('tenantid', tenant),
      new Promise<never>((_, reject) =>
        setTimeout(
          () => reject(new Error(`tempo esgotado ao contar a trilha (${Math.round(TEMPO_LIMITE_CONTAGEM_MS / 1000)} s)`)),
          TEMPO_LIMITE_CONTAGEM_MS
        )
      ),
    ]);

    const erro = (resposta as {
      error?: { message?: string; code?: string; details?: string; hint?: string } | null;
    }).error;
    if (erro) {
      // Sem o código, um HEAD recusado sem corpo virava «Falha ao contar a
      // trilha na nuvem.» e não se sabia o que corrigir.
      const detalhe = [erro.message, erro.code ? `código ${erro.code}` : '', erro.details]
        .filter(Boolean)
        .join(' · ');
      // Um 42501 sem token é o pedido a chegar como `anon`, não falta de GRANT:
      // a acção é entrar com a credencial da nuvem (os eventos nunca saem da fila).
      if (erro.code === '42501' || /permission denied|row-level security/i.test(detalhe)) {
        const estado = await estadoDaSessaoNuvem();
        return {
          estado: 'erro',
          tenantid: tenant,
          total: null,
          message: estado === 'ausente'
            ? 'Sem sessão da nuvem neste aparelho — a trilha fica na fila até entrar com e-mail e senha.'
            : mensagemDeRecusa42501(estado, erro.message)
        };
      }
      return {
        estado: 'erro',
        tenantid: tenant,
        total: null,
        message: descreverErroNuvem(erro) || detalhe || 'Falha ao contar a trilha na nuvem.'
      };
    }
    const total = (resposta as { count?: number | null }).count ?? 0;
    return { estado: 'ok', tenantid: tenant, total };
  } catch (err) {
    return {
      estado: 'erro',
      tenantid: tenant,
      total: null,
      message: descreverErroNuvem(err)
    };
  }
};

const marcarEnviados = async (ids: string[]): Promise<void> => {
  await db.transaction('rw', db.audit_logs, async () => {
    for (const id of ids) {
      await db.audit_logs.update(id, { _synced: 1, _syncError: null, _syncNextAt: null });
    }
  });
};

/**
 * Carimba a falha e decide o que acontece à linha.
 *
 * - abaixo de `MAXIMO_TENTATIVAS_AUDITORIA`: espera crescente (`_syncNextAt`),
 *   para o evento não ser reenviado em todos os ciclos com o mesmo erro;
 * - no tecto: `_syncPaused = 1` e o motivo diz que ficou de lado, para o Gestor
 *   de Base o mostrar. O evento continua no aparelho, nada é apagado.
 */
const marcarFalha = async (logs: DexieAuditLog[], mensagem: string): Promise<void> => {
  const erro = mensagem.slice(0, 300);
  const agora = Date.now();
  await db.transaction('rw', db.audit_logs, async () => {
    for (const log of logs) {
      const tentativas = (log._syncAttempts ?? 0) + 1;
      if (tentativas >= MAXIMO_TENTATIVAS_AUDITORIA) {
        await db.audit_logs.update(log.id, {
          _syncError: `${erro} · posto de lado após ${tentativas} tentativas`,
          _syncAttempts: tentativas,
          _syncNextAt: null,
          _syncPaused: 1,
        });
        continue;
      }
      await db.audit_logs.update(log.id, {
        _syncError: erro,
        _syncAttempts: tentativas,
        _syncNextAt: new Date(agora + esperaDaTentativa(tentativas)).toISOString(),
      });
    }
  });
};

/**
 * Marca espera sem gastar tentativa.
 *
 * Serve a falha que atinge o lote inteiro (rede em baixo, sessão expirada):
 * nenhum evento provou ser o culpado, por isso nenhum chega ao tecto. A espera
 * cresce com as tentativas já gastas e o evento volta a tentar sozinho.
 */
const marcarEsperaSemTentativa = async (
  logs: DexieAuditLog[],
  mensagem: string
): Promise<void> => {
  const erro = mensagem.slice(0, 300);
  const agora = Date.now();
  await db.transaction('rw', db.audit_logs, async () => {
    for (const log of logs) {
      const tentativas = Math.max(1, log._syncAttempts ?? 0);
      await db.audit_logs.update(log.id, {
        _syncError: erro,
        _syncNextAt: new Date(agora + esperaDaTentativa(tentativas)).toISOString(),
      });
    }
  });
};

/**
 * Nome da coluna que o PostgREST disse não existir.
 *
 * `PGRST204` responde «Could not find the 'origin' column of 'audit_logs' in
 * the schema cache»; `42703` responde «column "origin" does not exist».
 */
export const colunaAusenteNaNuvem = (erro: {
  message?: string;
  details?: string;
  hint?: string;
}): string | null => {
  const texto = `${erro.message || ''} ${erro.details || ''} ${erro.hint || ''}`;
  return (
    /'([A-Za-z0-9_]+)' column/.exec(texto)?.[1] ||
    /column "?([A-Za-z0-9_]+)"?/.exec(texto)?.[1] ||
    null
  );
};

type ErroDeEnvio = { code?: string; message?: string; details?: string; hint?: string };

/**
 * Envia um lote e adapta-o ao esquema real da nuvem.
 *
 * **A CAUSA DOS EVENTOS PRESOS:** o envio era uma tentativa única. Se o
 * `audit_logs` da nuvem não tivesse uma das colunas do payload (`PGRST204`) ou
 * o índice único de `client_event_id` (`42P10`), o mesmo erro repetia-se em cada
 * ciclo de 60 s e os eventos nunca saíam da fila. O envio dos ativos já se
 * corrigia sozinho (`syncService`); a trilha não.
 *
 * Agora:
 * - coluna em falta → sai do lote e o evento sobe com o resto;
 * - índice único em falta → o lote segue por `insert` (a trilha é append-only:
 *   não há nada a reescrever, só eventos novos);
 * - qualquer outro erro (rede, 42501) volta ao chamador e fica carimbado.
 */
type ResultadoLote = {
  error?: unknown;
  colunasRetiradas: string[];
  /** `client_event_id` confirmados na nuvem (arquivados agora ou já presentes). */
  enviados: string[];
};

const enviarLoteComAjuste = async (
  payload: Record<string, unknown>[],
  /** Instante-limite (ms epoch) de todo o envio, ajustes de esquema incluídos. */
  limite: number = Date.now() + TEMPO_LIMITE_ENVIO_MS
): Promise<ResultadoLote> => {
  const retiradas = new Set<string>();
  let modo: 'upsert' | 'insert' = 'upsert';
  const tenantFallback = getCurrentTenantid() || null;
  // Eventos que a leitura dos ids provou já estarem na nuvem. Sem esta lista
  // eles ficavam `_synced = 0` para sempre: o `insert` só arquiva os que
  // faltam e nada os voltava a carimbar.
  const jaConfirmados: string[] = [];

  for (let tentativa = 0; tentativa < MAXIMO_AJUSTES_DE_ESQUEMA; tentativa++) {
    // Cada pedido é cortado pelo tempo que resta: um ajuste de esquema que
    // começasse perto do prazo não o passava.
    const resta = limite - Date.now();
    if (resta <= 0) {
      return {
        error: new Error('AUDIT_PUSH_TIMEOUT'),
        colunasRetiradas: [...retiradas],
        enviados: [],
      };
    }
    if (!supabase) {
      return {
        error: new Error('Instância do Supabase indisponível.'),
        colunasRetiradas: [...retiradas],
        enviados: [],
      };
    }
    const lote =
      retiradas.size === 0
        ? payload
        : payload.map((linha) => {
            const copia = { ...linha };
            retiradas.forEach((coluna) => delete copia[coluna]);
            return copia;
          });

    // `ignoreDuplicates` = ON CONFLICT DO NOTHING: a trilha na nuvem é
    // append-only (as políticas de `audit_logs` só têm SELECT/INSERT), pelo que
    // um reenvio com `client_event_id` já arquivado é ignorado em vez de exigir
    // UPDATE — nada é reescrito e o evento continua confirmado.
    const resposta = await Promise.race([
      modo === 'upsert'
        ? supabase.from('audit_logs').upsert(lote, { onConflict: 'client_event_id', ignoreDuplicates: true })
        : supabase.from('audit_logs').insert(lote),
      new Promise<{ error: unknown }>((_, reject) =>
        setTimeout(() => reject(new Error('AUDIT_PUSH_TIMEOUT')), Math.min(resta, TEMPO_LIMITE_ENVIO_MS))
      ),
    ]).catch((err: unknown) => ({ error: err }));

    const erro = (resposta as { error?: unknown }).error as ErroDeEnvio | undefined;
    if (!erro) {
      return {
        colunasRetiradas: [...retiradas],
        enviados: [...jaConfirmados, ...payload.map((l) => String(l.client_event_id))],
      };
    }

    const texto = `${erro.message || ''} ${erro.details || ''}`;

    // Sem o índice único de `client_event_id`, o ON CONFLICT é recusado (42P10).
    // A fila lê o que o contrato já tem e arquiva aqui dentro só o que falta:
    // um `insert` com o lote inteiro voltava a gravar os eventos repetidos.
    if ((erro.code === '42P10' || /no unique or exclusion constraint/i.test(texto)) && modo === 'upsert') {
      const leitura = await buscarClientEventIdsJaNaNuvem(
        tenantFallback,
        Math.min(TEMPO_LIMITE_CONTAGEM_MS, Math.max(1, limite - Date.now()))
      );

      // Sem saber o que a nuvem já tem, `insert` arquivaria o lote às cegas e
      // duplicaria eventos. Falha fechada: o lote fica na fila com o motivo.
      if (!leitura.ok) {
        return {
          error: new Error(
            `a nuvem não confirmou quais client_event_id já existem (${leitura.motivo}); o lote não foi inserido`
          ),
          colunasRetiradas: [...retiradas],
          enviados: [],
        };
      }

      const idsNuvem = leitura.ids;
      if (idsNuvem.length === 0) {
        modo = 'insert';
        logger.warn('>>> [Auditoria] A nuvem não tem o índice único de client_event_id: o lote segue por insert.');
        continue;
      }

      const jaNaNuvem = new Set(idsNuvem);
      // A leitura é a prova de que o evento está na nuvem: fica confirmado.
      // Antes, um lote inteiro já arquivado voltava como «nada enviado» e as
      // linhas ficavam `_synced = 0` em todos os ciclos seguintes.
      for (const linha of payload) {
        const id = String(linha.client_event_id);
        if (jaNaNuvem.has(id)) jaConfirmados.push(id);
      }

      const idsFaltantes = payload.filter((l) => !jaNaNuvem.has(String(l.client_event_id)));

      if (idsFaltantes.length === 0) {
        logger.warn(
          `>>> [Auditoria] Sem o índice único: os ${jaConfirmados.length} evento(s) do lote já estão na nuvem — o lote fica confirmado.`
        );
        return { colunasRetiradas: [...retiradas], enviados: [...jaConfirmados] };
      }

      payload = idsFaltantes;
      modo = 'insert';
      logger.warn(
        `>>> [Auditoria] Sem o índice único: só ${payload.length} evento(s) do lote faltam na nuvem — o resto fica fora do insert.`
      );
      continue;
    }

    const coluna = colunaAusenteNaNuvem(erro);
    if ((erro.code === 'PGRST204' || /schema cache/i.test(texto)) && coluna && !retiradas.has(coluna)) {
      retiradas.add(coluna);
      logger.warn(`>>> [Auditoria] Coluna '${coluna}' não existe em audit_logs: sai do lote e o evento sobe sem ela.`);
      continue;
    }

    return { error: resposta.error, colunasRetiradas: [...retiradas], enviados: [] };
  }

  return {
    error: new Error('o envio da trilha não convergiu com o esquema remoto de audit_logs'),
    colunasRetiradas: [...retiradas],
    enviados: [],
  };
};

/** Desfecho de um grupo de eventos: quem subiu, quem foi recusado e quem espera. */
type DesfechoEnvio = {
  enviados: string[];
  /** id → motivo, para o evento que a nuvem recusa sozinho. */
  recusados: Map<string, string>;
  /** id → motivo, para eventos que esperam sem gastar tentativa. */
  adiados: Map<string, string>;
  colunasRetiradas: string[];
};

const idsDoLote = (lote: Record<string, unknown>[]): string[] =>
  lote.map((linha) => String(linha.client_event_id));

/** Todos os eventos de um grupo ficam à espera, sem gastar tentativa. */
const todosAdiados = (
  lote: Record<string, unknown>[],
  mensagem: string,
  colunasRetiradas: string[] = []
): DesfechoEnvio => ({
  enviados: [],
  recusados: new Map(),
  adiados: new Map(idsDoLote(lote).map((id) => [id, mensagem])),
  colunasRetiradas,
});

/**
 * Envia um lote e, se a nuvem o recusar, procura o evento que bloqueia.
 *
 * **A CAUSA DOS BONS EVENTOS POSTOS DE LADO:** uma falha do lote carimbava
 * tentativa em todos os 200 eventos. Um evento mau levava os bons ao tecto de
 * 5 tentativas e os bons eram postos de lado ao mesmo tempo. Agora, quando o
 * lote falha, ele é dividido ao meio:
 *
 * - um lado passa → esses eventos são confirmados e o outro lado é dividido
 *   de novo, até sobrar o evento mau. Só ele gasta tentativa e só ele chega ao
 *   tecto;
 * - os dois lados falham → a causa não é um evento só (rede, sessão): todos
 *   esperam sem gastar tentativa. Nenhum evento bom fica de lado;
 * - sem orçamento de chamadas → o resto espera sem gastar tentativa.
 */
/** Orçamento da procura: chamadas que restam e instante-limite (ms epoch). */
type OrcamentoIsolamento = { restante: number; limite: number };

/** Motivo carimbado quando a procura fecha por tempo ou por chamadas. */
const MOTIVO_PROCURA_FECHADA = `a procura do evento que bloqueia fechou por tempo (${Math.round(
  TEMPO_LIMITE_ISOLAMENTO_MS / 1000
)} s); o evento volta a tentar`;

/**
 * Ainda dá para dividir o lote sem passar o prazo?
 *
 * Os dois lados correm em paralelo e cada um tem no máximo
 * `TEMPO_LIMITE_ENVIO_MS`. O par só começa se couber no prazo: um envio que
 * começasse perto do fim acabaria depois dele.
 */
const podeDividirLote = (orcamento: OrcamentoIsolamento): boolean =>
  orcamento.restante >= 2 && Date.now() + TEMPO_LIMITE_ENVIO_MS <= orcamento.limite;

const isolarEventoQueBloqueia = async (
  lote: Record<string, unknown>[],
  orcamento: OrcamentoIsolamento,
  /** Erro real da nuvem que abriu a procura; vai para o carimbo. */
  motivoAnterior?: string
): Promise<DesfechoEnvio> => {
  // Prazo esgotado: um envio começado agora acabaria depois do prazo, por isso
  // este lado volta à fila sem gastar tentativa. O erro real da nuvem mantém-se
  // no carimbo, seguido do motivo do fecho.
  if (Date.now() + TEMPO_LIMITE_ENVIO_MS > orcamento.limite) {
    return todosAdiados(
      lote,
      motivoAnterior ? `${motivoAnterior} · ${MOTIVO_PROCURA_FECHADA}` : MOTIVO_PROCURA_FECHADA
    );
  }

  const resultado = await enviarLoteComAjuste(lote, orcamento.limite);

  if (!resultado.error) {
    return {
      enviados: resultado.enviados,
      recusados: new Map(),
      adiados: new Map(),
      colunasRetiradas: resultado.colunasRetiradas,
    };
  }

  const mensagem = descreverErroNuvem(resultado.error);
  const ids = idsDoLote(lote);

  // Um só evento: não há bom evento a proteger deste lado — a recusa é dele.
  if (lote.length === 1) {
    return {
      enviados: [],
      recusados: new Map([[ids[0], mensagem]]),
      adiados: new Map(),
      colunasRetiradas: resultado.colunasRetiradas,
    };
  }

  if (!podeDividirLote(orcamento)) {
    return todosAdiados(
      lote,
      orcamento.restante < 2 ? mensagem : `${mensagem} · ${MOTIVO_PROCURA_FECHADA}`,
      resultado.colunasRetiradas
    );
  }

  const meio = Math.ceil(lote.length / 2);
  const esquerda = lote.slice(0, meio);
  const direita = lote.slice(meio);
  orcamento.restante -= 2;

  // As duas metades em paralelo: em série, duas chamadas de 20 s dobravam o
  // pior caso do ciclo (40 s passavam a 60 s).
  const [rEsquerda, rDireita] = await Promise.all([
    enviarLoteComAjuste(esquerda, orcamento.limite),
    enviarLoteComAjuste(direita, orcamento.limite),
  ]);

  const erroEsquerda = rEsquerda.error ? descreverErroNuvem(rEsquerda.error) : null;
  const erroDireita = rDireita.error ? descreverErroNuvem(rDireita.error) : null;
  const colunasRetiradas = [
    ...new Set([
      ...resultado.colunasRetiradas,
      ...rEsquerda.colunasRetiradas,
      ...rDireita.colunasRetiradas,
    ]),
  ];

  // Os dois lados falham: a causa não é um evento só. Espera sem gastar
  // tentativa, para uma rede em baixo não pôr os bons eventos de lado.
  if (erroEsquerda && erroDireita) {
    return todosAdiados(lote, erroEsquerda, colunasRetiradas);
  }

  if (!erroEsquerda && !erroDireita) {
    return {
      enviados: [...rEsquerda.enviados, ...rDireita.enviados],
      recusados: new Map(),
      adiados: new Map(),
      colunasRetiradas,
    };
  }

  // Um lado passou: o suspeito está no lado que falhou. Continua a dividir.
  const bom = erroEsquerda ? rDireita : rEsquerda;
  const suspeito = erroEsquerda ? esquerda : direita;
  const resto = await isolarEventoQueBloqueia(
    suspeito,
    orcamento,
    erroEsquerda ?? erroDireita ?? mensagem
  );

  return {
    enviados: [...bom.enviados, ...resto.enviados],
    recusados: resto.recusados,
    adiados: resto.adiados,
    colunasRetiradas: [...new Set([...colunasRetiradas, ...resto.colunasRetiradas])],
  };
};

/** Junta pares id → motivo por motivo, para carimbar cada grupo uma vez. */
const agruparPorMensagem = (pares: Array<[string, string]>): Map<string, string[]> => {
  const grupos = new Map<string, string[]>();
  for (const [id, mensagem] of pares) {
    const lista = grupos.get(mensagem);
    if (lista) lista.push(id);
    else grupos.set(mensagem, [id]);
  }
  return grupos;
};

/** Desfecho de um lote dentro do ciclo. */
type DesfechoDeLote = {
  /** Havia eventos por tentar? `false` = fila vazia (ou tudo em espera). */
  tentou: boolean;
  enviados: number;
  falhados: number;
  error?: string;
};

/**
 * Envia o lote mais antigo da fila (até `LOTE_AUDITORIA` eventos).
 *
 * `tentados` guarda os ids já tentados neste ciclo: um evento que a nuvem
 * recusa sem carimbar espera não pode voltar a entrar no lote seguinte do
 * mesmo ciclo — isso repetiria o mesmo pedido sem progresso.
 */
const enviarLoteDaFila = async (
  prazoCiclo: number,
  tenantFallback: string | null,
  tentados: Set<string>
): Promise<DesfechoDeLote> => {
  // ORDEM POR IDADE: os 200 pendentes mais antigos. Antes o lote era o que o
  // Dexie devolvesse, sem ordem — um bloco de linhas más ocupava o lote e os
  // eventos novos nunca chegavam a ser tentados. Quem está em espera crescente
  // (`_syncNextAt`) ou de lado (`_syncPaused`) não entra.
  //
  // Lê pelo índice composto `[_synced+updated_at]` (v16): a fila já vem por
  // idade e `[0]`..`[1)` cobre todos os `_synced = 0`.
  const agora = Date.now();
  const pendentes = await db.audit_logs
    .where('[_synced+updated_at]')
    .between([0], [1], true, false)
    .and((log) => podeTentarAgora(log, agora) && !tentados.has(log.id))
    .limit(LOTE_AUDITORIA)
    .toArray();

  if (pendentes.length === 0) {
    return { tentou: false, enviados: 0, falhados: 0 };
  }
  for (const log of pendentes) tentados.add(log.id);

  const payload = pendentes.map((log) => mapearLogParaNuvem(log, tenantFallback));

  // O erro é guardado inteiro: o PostgREST responde `{ code, message,
  // details, hint }` e resumir a `message` perdia o código real (42501,
  // PGRST205) no carimbo da fila e no log.
  //
  // FALHA DO LOTE NÃO É FALHA DE TODOS: quando o lote é recusado, a procura
  // do evento que bloqueia separa os bons (confirmados) do mau (tentativa
  // gasta). Só o mau chega ao tecto e é posto de lado.
  const porId = new Map(pendentes.map((log) => [log.id, log]));
  const desfecho = await isolarEventoQueBloqueia(payload, {
    restante: MAXIMO_PEDIDOS_ISOLAMENTO,
    // O prazo conta do envio, não da leitura da fila, e nunca passa o prazo
    // do ciclo: um lote que começasse no fim só adiava os eventos bons.
    limite: Math.min(Date.now() + TEMPO_LIMITE_ISOLAMENTO_MS, prazoCiclo),
  });

  if (desfecho.enviados.length > 0) {
    await marcarEnviados(desfecho.enviados);
    logger.info(
      `>>> [Auditoria] ${desfecho.enviados.length} evento(s) da trilha confirmados na nuvem.`
    );
  }
  if (desfecho.colunasRetiradas.length > 0) {
    logger.warn(
      `>>> [Auditoria] ${desfecho.enviados.length} evento(s) subiram sem as colunas que a nuvem não tem: ${desfecho.colunasRetiradas.join(', ')}.`
    );
  }

  const recusados = [...desfecho.recusados];
  const adiados = [...desfecho.adiados];
  const logsDe = (ids: string[]): DexieAuditLog[] =>
    ids.map((id) => porId.get(id)).filter((log): log is DexieAuditLog => Boolean(log));

  for (const [mensagem, ids] of agruparPorMensagem(recusados)) {
    await marcarFalha(logsDe(ids), mensagem);
  }
  for (const [mensagem, ids] of agruparPorMensagem(adiados)) {
    await marcarEsperaSemTentativa(logsDe(ids), mensagem);
  }

  const falhados = recusados.length + adiados.length;
  if (falhados > 0) {
    const mensagem =
      recusados[0]?.[1] ?? adiados[0]?.[1] ?? 'a nuvem recusou o lote da trilha';
    logger.warn(`>>> [Auditoria] ${falhados} evento(s) ficaram na fila:`, mensagem);
    return {
      tentou: true,
      enviados: desfecho.enviados.length,
      falhados,
      error: mensagem,
    };
  }

  return { tentou: true, enviados: desfecho.enviados.length, falhados: 0 };
};

/**
 * Envia a trilha local para a nuvem (append-only: reenvio ignorado).
 *
 * Repete lotes enquanto houver pendentes e o prazo do ciclo chegar: um aparelho
 * que ficou um dia offline tem milhares de eventos e, com um lote de 200 por
 * ciclo de 60 s, levava horas a esvaziar. A passagem acaba quando:
 *
 * - a fila fica vazia (ou só tem eventos em espera);
 * - um lote não confirma nada (a nuvem recusou ou o prazo da procura fechou) —
 *   esses eventos ficam com `_syncNextAt` e o ciclo seguinte volta a tentar;
 * - o prazo do ciclo (`TEMPO_LIMITE_CICLO_AUDITORIA_MS`) não deixa começar um
 *   envio completo. O que falta fica intacto, sem gastar tentativa;
 * - o tecto de `MAXIMO_LOTES_POR_CICLO` lotes é atingido.
 *
 * Devolve sempre um resultado (nunca lança): o ciclo de fundo não pode morrer
 * por causa da trilha, e uma falha tem de deixar a linha na fila com o motivo.
 */
export const enviarFilaAuditoria = async (): Promise<ResultadoFilaAuditoria> => {
  if (!canPushToCloud() || !supabase) {
    return { success: true, enviados: 0, falhados: 0, lotes: 0 };
  }
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return { success: false, enviados: 0, falhados: 0, error: 'Dispositivo em modo Offline' };
  }

  // Fallback só para linhas legadas, sem contrato carimbado no nascimento.
  const tenantFallback = getCurrentTenantid() || null;
  const prazoCiclo = Date.now() + TEMPO_LIMITE_CICLO_AUDITORIA_MS;
  const tentados = new Set<string>();
  let enviados = 0;
  let falhados = 0;
  let lotes = 0;
  let primeiroErro: string | undefined;

  try {
    while (lotes < MAXIMO_LOTES_POR_CICLO) {
      // Um lote só começa se ainda couber um envio completo no prazo: um envio
      // começado no fim do ciclo só adiava eventos bons sem os tentar, e o
      // evento ficava 1 min à espera sem culpa.
      if (Date.now() + TEMPO_LIMITE_ENVIO_MS > prazoCiclo) break;

      const lote = await enviarLoteDaFila(prazoCiclo, tenantFallback, tentados);
      if (!lote.tentou) break;

      lotes += 1;
      enviados += lote.enviados;
      falhados += lote.falhados;
      if (lote.error) primeiroErro ??= lote.error;

      // Sem progresso: o resto do lote já tem `_syncNextAt` e tentar outro lote
      // no mesmo ciclo só gastaria a rede do aparelho.
      if (lote.enviados === 0) break;
    }

    const pendentes = await contarAuditoriaPendente();
    if (lotes > 1) {
      logger.info(
        `>>> [Auditoria] Ciclo terminou: ${enviados} evento(s) em ${lotes} lote(s), ${pendentes} por subir.`
      );
    }

    return {
      success: !primeiroErro,
      enviados,
      falhados,
      pendentes,
      lotes,
      ...(primeiroErro ? { error: primeiroErro } : {}),
    };
  } catch (err) {
    const msg = descreverErroNuvem(err);
    logger.warn('>>> [Auditoria] Falha inesperada na fila da trilha:', msg);
    return { success: false, enviados, falhados, lotes, error: msg };
  }
};
