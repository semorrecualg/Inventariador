/** @vitest-environment jsdom */
// ============================================================================
// auditoriaNuvem.service.ts — trilha de auditoria com deduplicação por
// client_event_id e fallback de insert só quando o upsert falha com 42P10.
// ============================================================================

import { supabase, estadoDaSessaoNuvem } from './supabaseService';
import { mensagemDeRecusa42501 } from '../utils/sessaoNuvem';
import { canPushToCloud } from './pushGate';
import { db, type DexieAuditLog } from './sqliteService';
import { getCurrentTenantid } from '../utils/tenantAtual';
import { descreverErroNuvem } from '../utils/erroNuvem';
import { logger } from '../utils/logger';

export const LOTE_AUDITORIA = 200;

export const TEMPO_LIMITE_ENVIO_MS = 20000;

export const TEMPO_LIMITE_CONTAGEM_MS = 20000;

const MAXIMO_AJUSTES_DE_ESQUEMA = 12;

export interface ResultadoFilaAuditoria {
  success: boolean;
  enviados: number;
  falhados: number;
  pendentes: number;
  error?: string;
}

const lerJson = (valor: string | null | undefined): unknown => {
  if (!valor) return undefined;
  try {
    const parsed = JSON.parse(valor);
    return parsed && typeof parsed === 'object' ? parsed : undefined;
  } catch {
    return undefined;
  }
};

export const buscarClientEventIdsJaNaNuvem = async (
  tenantid: string | null
): Promise<string[]> => {
  if (!supabase || !canPushToCloud()) return [];

  const tenant = String(tenantid ?? '').trim().toUpperCase();
  if (!tenant) return [];

  try {
    const resultado = await Promise.race([
      supabase
        .from('audit_logs')
        .select('client_event_id')
        .eq('tenantid', tenant),
      new Promise<never>((_, reject) =>
        setTimeout(
          () =>
            reject(
              new Error(
                `tempo esgotado ao ler os client_event_id (${Math.round(TEMPO_LIMITE_CONTAGEM_MS / 1000)}s)`
              )
            ),
          TEMPO_LIMITE_CONTAGEM_MS
        )
      )
    ]);

    const erro = (resultado as { error?: { message?: string; code?: string } | null }).error;
    if (erro) {
      logger.warn(`>>> [Auditoria] Falha ao ler os client_event_id: ${erro.code ? `[${erro.code}]` : ''} ${erro.message || ''}`);
      return [];
    }

    if (!supabase) return [];

    const dados = (resultado as { data?: Array<{ client_event_id?: string }> }).data ?? [];
    return dados
      .map((l) => String((l as { client_event_id?: unknown }).client_event_id ?? ''))
      .filter((id) => id);
  } catch (err) {
    logger.warn(`>>> [Auditoria] Falha ao ler os client_event_id: ${descreverErroNuvem(err)}`);
    return [];
  }
};

export const mapearLogParaNuvem = (
  log: DexieAuditLog,
  tenantFallback: string | null
) => {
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
    created_at: log.updated_at,
    ...(newData !== undefined ? { new_data: newData } : {}),
    ...(oldData !== undefined ? { old_data: oldData } : {}),
  };
};

export const contarAuditoriaPendente = async (): Promise<number> =>
  db.audit_logs.filter((log) => log._synced !== 1).count();

export const motivoDoBloqueioDaFila = async (): Promise<string | null> => {
  const comErro = await db.audit_logs
    .filter((log) => log._synced !== 1 && !!log._syncError)
    .limit(1)
    .toArray();
  const motivo = comErro[0]?._syncError;
  return motivo ? String(motivo) : null;
};

export interface ContagemAuditoriaNuvem {
  estado: 'off' | 'ok' | 'erro';
  tenantid: string | null;
  total: number | null;
  message?: string;
}

export const contarAuditoriaNuvem = async (
  tenantid?: string | null
): Promise<ContagemAuditoriaNuvem> => {
  const tenant = String(tenantid ?? getCurrentTenantid() ?? '').trim().toUpperCase();

  if (!canPushToCloud() || !supabase) {
    return {
      estado: 'off',
      tenantid: tenant || null,
      total: null,
      message: 'BASE LOCAL — a nuvem não é consultada.',
    };
  }
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return {
      estado: 'off',
      tenantid: tenant || null,
      total: null,
      message: 'Aparelho sem conexão.',
    };
  }
  if (!tenant) {
    return {
      estado: 'erro',
      tenantid: null,
      total: null,
      message: 'Sem contrato resolvido — a contagem não é global.',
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
          () =>
            reject(
              new Error(
                `tempo esgotado ao contar a trilha (${Math.round(TEMPO_LIMITE_CONTAGEM_MS / 1000)}s)`
              )
            ),
          TEMPO_LIMITE_CONTAGEM_MS
        )
      )
    ]);

    const erro = (resposta as {
      error?: {
        message?: string;
        code?: string;
        details?: string;
        hint?: string;
      } | null;
    }).error;
    if (erro) {
      const detalhe = [
        erro.message,
        erro.code ? `código ${erro.code}` : '',
        erro.details,
      ]
        .filter(Boolean)
        .join(' · ');
      if (erro.code === '42501' || /permission denied|row-level security/i.test(detalhe)) {
        const estado = await estadoDaSessaoNuvem();
        return {
          estado: 'erro',
          tenantid: tenant,
          total: null,
          message:
            estado === 'ausente'
              ? 'Sem sessão da nuvem neste aparelho — a trilha fica na fila até entrar com e-mail e senha.'
              : mensagemDeRecusa42501(estado, erro.message),
        };
      }
      return {
        estado: 'erro',
        tenantid: tenant,
        total: null,
        message: descreverErroNuvem(erro) || detalhe || 'Falha ao contar a trilha na nuvem.',
      };
    }
    const total = (resposta as { count?: number | null }).count ?? 0;
    return { estado: 'ok', tenantid: tenant, total };
  } catch (err) {
    return {
      estado: 'erro',
      tenantid: tenant,
      total: null,
      message: descreverErroNuvem(err),
    };
  }
};

const marcarEnviados = async (ids: string[]): Promise<void> => {
  await db.transaction('rw', db.audit_logs, async () => {
    for (const id of ids) {
      await db.audit_logs.update(id, { _synced: 1, _syncError: null });
    }
  });
};

const marcarFalha = async (logs: DexieAuditLog[], mensagem: string): Promise<void> => {
  const erro = mensagem.slice(0, 300);
  await db.transaction('rw', db.audit_logs, async () => {
    for (const log of logs) {
      await db.audit_logs.update(log.id, {
        _syncError: erro,
        _syncAttempts: (log._syncAttempts ?? 0) + 1,
      });
    }
  });
};

export const colunaAusenteNaNuvem = (
  erro: { message?: string; details?: string; hint?: string }
): string | null => {
  const texto = `${erro.message || ''} ${erro.details || ''} ${erro.hint || ''}`;
  return (
    /'([A-Za-z0-9_]+)' column/.exec(texto)?.[1] ||
    /column "([A-Za-z0-9_]+)"/.exec(texto)?.[1] ||
    null
  );
};

type ErroDeEnvio = {
  code?: string;
  message?: string;
  details?: string;
  hint?: string;
};

const enviarLoteComAjuste = async (
  payload: Record<string, unknown>[]
): Promise<{ error?: unknown; colunasRetiradas: string[]; enviados: string[] }> => {
  const retiradas = new Set<string>();
  let modo: 'upsert' | 'insert' = 'upsert';
  const tenantFallback = getCurrentTenantid() || null;

  for (let tentativa = 0; tentativa < MAXIMO_AJUSTES_DE_ESQUEMA; tentativa++) {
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

    const resposta = await Promise.race([
      modo === 'upsert'
        ? supabase
            .from('audit_logs')
            .upsert(lote, { onConflict: 'client_event_id', ignoreDuplicates: true })
        : supabase.from('audit_logs').insert(lote),
      new Promise<{ error: unknown }>((_, reject) =>
        setTimeout(() => reject(new Error('AUDIT_PUSH_TIMEOUT')), TEMPO_LIMITE_ENVIO_MS)
      )
    ]).catch((err: unknown) => ({ error: err }));

    const erro = (resposta as { error?: unknown }).error as ErroDeEnvio | undefined;
    if (!erro) {
      return {
        colunasRetiradas: [...retiradas],
        enviados: payload.map((l) => String(l.client_event_id)),
      };
    }

    const texto = `${erro.message || ''} ${erro.details || ''}`;

    if (
      ((erro.code === '42P10' || /no unique or exclusion constraint/i.test(texto)) &&
        modo === 'upsert')
    ) {
      const idsNuvem = await buscarClientEventIdsJaNaNuvem(tenantFallback);

      if (idsNuvem.length === 0) {
        // Sem ids na nuvem, o insert leva o lote todo.
        modo = 'insert';
        continue;
      }

      const idsFaltantes = payload.filter(
        (l) => !idsNuvem.includes(String(l.client_event_id))
      );

      if (idsFaltantes.length === 0) {
        logger.warn('>>> [Auditoria] Sem o índice único mas tudo o que faltava já está na nuvem — nada para enviar.');
        return { colunasRetiradas: [...retiradas], enviados: [] };
      }

      // A fila filtra e insere com o payload filtrado dentro de si mesma,
      // retornando só o resultado desse insert — sem payloadFiltrado, sem
      // retry externo.
      payload = idsFaltantes;
      modo = 'insert';
      continue;
    }

    const coluna = colunaAusenteNaNuvem(erro);
    if (
      ((erro.code === 'PGRST204' || /schema cache/i.test(texto)) &&
        coluna &&
        !retiradas.has(coluna))
    ) {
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

export const enviarFilaAuditoria = async (): Promise<ResultadoFilaAuditoria> => {
  if (!canPushToCloud() || !supabase) {
    return { success: true, enviados: 0, falhados: 0, pendentes: 0 };
  }
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return {
      success: false,
      enviados: 0,
      falhados: 0,
      pendentes: 0,
      error: 'Dispositivo em modo Offline',
    };
  }

  try {
    const pendentes = await db.audit_logs
      .filter((log) => log._synced !== 1)
      .limit(LOTE_AUDITORIA)
      .toArray();

    if (pendentes.length === 0) {
      return { success: true, enviados: 0, falhados: 0, pendentes: 0 };
    }

    const tenantFallback = getCurrentTenantid() || null;
    const payload = pendentes.map((log) => mapearLogParaNuvem(log, tenantFallback));

    const { error: erro, colunasRetiradas, enviados: idsEnviados } = await enviarLoteComAjuste(payload);

    if (erro) {
      const mensagem = descreverErroNuvem(erro);
      await marcarFalha(pendentes, mensagem);
      logger.warn(`>>> [Auditoria] ${pendentes.length} evento(s) ficaram na fila:`, mensagem);
      return {
        success: false,
        enviados: 0,
        falhados: pendentes.length,
        pendentes: await contarAuditoriaPendente(),
        error: mensagem,
      };
    }
    if (colunasRetiradas.length > 0) {
      logger.warn(
        `>>> [Auditoria] ${payload.length} evento(s) subiram sem as colunas que a nuvem não tem: ${colunasRetiradas.join(', ')}.`
      );
    }

    await marcarEnviados(idsEnviados);
    logger.info(`>>> [Auditoria] ${idsEnviados.length} evento(s) da trilha confirmados na nuvem.`);
    return {
      success: true,
      enviados: idsEnviados.length,
      falhados: 0,
      pendentes: await contarAuditoriaPendente(),
    };
  } catch (err) {
    const msg = descreverErroNuvem(err);
    logger.warn('>>> [Auditoria] Falha inesperada na fila da trilha:', msg);
    return { success: false, enviados: 0, falhados: 0, pendentes: 0, error: msg };
  }
};
