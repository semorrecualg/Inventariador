/**
 * F2 — PORTA REAL DO CONTRATO (`PortaDeSync`) PARA O CICLO DE ENVIO.
 *
 * Liga o recibo da sessão ao envio que o app já usa (`processDataSyncQueue`)
 * SEM lhe mudar o comportamento:
 *
 *  · `enviar` chama o envio existente uma única vez e devolve as contagens que
 *    ele devolveu. Depois lê os carimbos de recusa que o próprio envio deixou
 *    nos ativos (`_syncFailAt`/`_syncFailReason`) e monta UMA rejeição por
 *    ativo, com o motivo. Nada é escrito nos ativos por esta leitura.
 *  · `puxar` lê da nuvem, só por contagem (`head: true`), quantas linhas do
 *    contrato existem desde o checkpoint do último pull (ou o total do
 *    contrato quando ainda não há checkpoint). Em BASE LOCAL, sem rede, sem
 *    sessão da nuvem ou com blindagem, não lê: devolve `lida: false` e o
 *    recibo continua a dizer «nuvem lida: não correu neste ciclo».
 *  · `aplicar` não altera o estado local: o envio existente já aplicou as suas
 *    marcas; a leitura do recibo é só contagem.
 *
 * O envio existente nunca é alterado por este módulo. Falha a ler os carimbos
 * ou a nuvem: o recibo fica como estava (motivo genérico / nuvem não lida) e o
 * resultado do envio segue igual.
 */
import { db } from './sqliteService';
import { logger } from '../utils/logger';
import {
  countCloudAssetsSince,
  estadoDaSessaoNuvem,
  getDatabaseMode,
  isInternalMode,
  isOnlineDatabaseMode
} from './supabaseService';
import { isSystemLocked } from '../utils/systemLock';
import { readCheckpointForDelta } from '../utils/syncCheckpoint';
import type { RejeicaoDaSessao } from './syncSessionSchema';
import type {
  PortaDeSync,
  RespostaDaLeitura,
  RespostaDoEnvio,
  ResultadoDoEnvioDoCiclo
} from './syncSessionService';

export interface DependenciasDaPorta {
  /** Envio existente. Chamado exatamente uma vez por `enviar`. */
  enviar: () => Promise<ResultadoDoEnvioDoCiclo>;
  /** Contrato resolvido (maiúsculo). */
  tenantid: string;
  /** Leitura da nuvem injetável (testes). Devolve o nº de linhas ou `null`. */
  lerNuvem?: (tenantid: string, since?: string) => Promise<number | null>;
  /** `true` quando o aparelho pode ler a nuvem (injetável nos testes). */
  podeLerNuvem?: () => Promise<boolean>;
}

export interface PortaDeSyncDoCiclo extends PortaDeSync {
  /** Resultado exato devolvido pelo envio existente (para o chamador). */
  readonly resultado: ResultadoDoEnvioDoCiclo | null;
}

/** Filial ativa com a mesma cascata do envio (`syncService.readActiveFilial`). */
const filialAtual = (): string | undefined => {
  try {
    const candidatos = [
      sessionStorage.getItem('filial'),
      sessionStorage.getItem('selectedUnit'),
      localStorage.getItem('filial'),
      localStorage.getItem('app_selected_unit')
    ];
    for (const valor of candidatos) {
      const texto = String(valor ?? '').trim();
      if (texto && !/^(undefined|null|nulo)$/i.test(texto)) return texto;
    }
  } catch {
    /* storage indisponível */
  }
  return undefined;
};

/** Condições para ler a nuvem sem mudar nada: BASE OFICIAL, rede, sessão. */
const podeLerNuvemPadrao = async (): Promise<boolean> => {
  if (isInternalMode) return false;
  if (!isOnlineDatabaseMode(getDatabaseMode())) return false;
  if (isSystemLocked()) return false;
  if (typeof navigator !== 'undefined' && !navigator.onLine) return false;
  try {
    return (await estadoDaSessaoNuvem()) !== 'ausente';
  } catch {
    return false;
  }
};

/** Carimbo de recusa dos ativos pendentes do contrato: chave -> assinatura. */
const lerCarimbosPendentes = async (tenantid: string): Promise<Map<string, string>> => {
  const mapa = new Map<string, string>();
  const contrato = tenantid.trim().toUpperCase();
  if (!contrato) return mapa;
  try {
    const pendentes = await db.local_assets.where('_is_synced').equals(0).toArray();
    for (const linha of pendentes) {
      const dados = linha as unknown as Record<string, unknown>;
      const tenant = String(dados.tenantId ?? dados._tenantid ?? dados.tenantid ?? '')
        .trim()
        .toUpperCase();
      if (tenant !== contrato) continue;
      const chave = String(dados.primarykey ?? dados.id ?? '').trim();
      const carimbo = String(dados._syncFailAt ?? '').trim();
      if (!chave || !carimbo) continue;
      mapa.set(chave, `${carimbo}|${String(dados._syncFailReason ?? '').trim()}`);
    }
  } catch (err) {
    logger.warn('>>> [Sync Session] Carimbos de recusa indisponíveis para o recibo:', err);
  }
  return mapa;
};

/**
 * Uma rejeição por ativo, com o motivo carimbado pelo envio. Os ativos com
 * carimbo novo (desta volta) vêm primeiro; se mesmo assim faltar motivo, o
 * recibo usa a mensagem do envio (como antes).
 */
const montarRejeicoes = (
  antes: Map<string, string>,
  depois: Map<string, string>,
  limite: number
): RejeicaoDaSessao[] => {
  const novas: RejeicaoDaSessao[] = [];
  const repetidas: RejeicaoDaSessao[] = [];
  for (const [chave, assinatura] of depois) {
    const separador = assinatura.indexOf('|');
    const motivo = separador === -1 ? '' : assinatura.slice(separador + 1).trim();
    const entrada: RejeicaoDaSessao = {
      chave,
      motivo: motivo || 'o envio não confirmou este ativo'
    };
    if (antes.get(chave) !== assinatura) novas.push(entrada);
    else repetidas.push(entrada);
  }
  return [...novas, ...repetidas].slice(0, Math.max(0, limite));
};

/**
 * Cria a porta real do contrato para uma volta do envio.
 *
 * `enviar` recebe as chaves do lote por contrato, mas o envio existente é o
 * dono da fila: a lista de chaves é ignorada de propósito (o ciclo não decide
 * o que sobe; isso continua igual ao envio de sempre).
 */
export const criarPortaDeSyncDoCiclo = (deps: DependenciasDaPorta): PortaDeSyncDoCiclo => {
  const contrato = String(deps.tenantid ?? '').trim().toUpperCase();
  const podeLer = deps.podeLerNuvem ?? podeLerNuvemPadrao;
  const lerNuvem = deps.lerNuvem ?? countCloudAssetsSince;
  let resultadoGuardado: ResultadoDoEnvioDoCiclo | null = null;

  return {
    get resultado() {
      return resultadoGuardado;
    },

    /** Passo 2 — chama o envio existente uma vez e apura as rejeições. */
    enviar: async (): Promise<RespostaDoEnvio> => {
      const antes = await lerCarimbosPendentes(contrato);
      const resultado = await deps.enviar();
      resultadoGuardado = resultado;

      const aceitos = Math.max(0, Number(resultado.processedCount) || 0);
      const rejeitados = Math.max(0, Number(resultado.failedCount) || 0);
      let rejeicoes: RejeicaoDaSessao[] = [];
      if (rejeitados > 0) {
        const depois = await lerCarimbosPendentes(contrato);
        rejeicoes = montarRejeicoes(antes, depois, rejeitados);
      }
      if (rejeicoes.length === 0 && (rejeitados > 0 || resultado.success === false)) {
        rejeicoes = [{
          chave: 'lote',
          motivo: resultado.error || 'o envio não confirmou estes registos'
        }];
      }
      return { confirmado: true, aceitos, rejeitados, rejeicoes };
    },

    /** Passo 4 — lê da nuvem (contagem), sem alterar nada. */
    puxar: async (): Promise<RespostaDaLeitura> => {
      if (!contrato) return { recebidas: 0, linhas: [], lida: false };
      try {
        if (!(await podeLer())) return { recebidas: 0, linhas: [], lida: false };
        const checkpoint = readCheckpointForDelta(contrato, filialAtual());
        const recebidas = await lerNuvem(contrato, checkpoint?.lastUpdatedAt);
        if (recebidas === null || !Number.isFinite(recebidas)) {
          return { recebidas: 0, linhas: [], lida: false };
        }
        logger.info(
          `>>> [Sync Session] Nuvem lida: ${recebidas} linha(s) do contrato ${contrato}` +
            `${checkpoint?.lastUpdatedAt ? ' desde o último pull' : ' (sem checkpoint: total do contrato)'}.`
        );
        return { recebidas: Math.max(0, Number(recebidas)), linhas: [], lida: true };
      } catch (err) {
        logger.warn('>>> [Sync Session] Leitura da nuvem indisponível para o recibo:', err);
        return { recebidas: 0, linhas: [], lida: false };
      }
    },

    /** Passo 5 — nada a aplicar: o envio existente já aplicou as suas marcas. */
    aplicar: async (): Promise<void> => undefined
  };
};
