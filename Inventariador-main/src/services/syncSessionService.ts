/**
 * F2 — SESSÃO DE SINCRONIZAÇÃO COM RECIBO.
 *
 * CONTRATO DE SEIS PASSOS:
 *
 *   1. abrir    — `abrirSessao` cria (ou retoma) a sessão no contrato;
 *   2. enviar   — `enviarDaSessao` manda os lotes ainda não enviados;
 *   3. confirmar— `confirmarDaSessao` fecha as contagens do envio;
 *   4. puxar    — `puxarDaSessao` lê a nuvem;
 *   5. aplicar  — `aplicarDaSessao` grava no estado local (só depois de confirmar);
 *   6. recibo   — `fecharReciboDaSessao` persiste o recibo com hash.
 *
 * REGRAS:
 *  · nenhum passo altera o estado local dos ativos antes de «confirmar»;
 *  · idempotência: o lote com a mesma chave não volta a ser enviado;
 *  · retomada: uma sessão ABERTA continua do lote seguinte;
 *  · recibo: `enviados = aceitos + rejeitados` e `faltantes = 0` ao fechar;
 *  · rejeição leva motivo legível;
 *  · retenção de 90 dias (`SYNC_SESSION_RETENTION_MS`) ao abrir sessão.
 *
 * LIGAÇÃO AO CICLO AUTOMÁTICO: `comReciboDeSync` chama a função de envio que
 * o app já usa (`processDataSyncQueue`) SEM a alterar, pela PORTA REAL do
 * contrato (`criarPortaDeSyncDoCiclo`). A porta devolve o motivo de rejeição
 * por ativo e lê da nuvem (só contagem) os recebidos. O envio existente fica
 * com o mesmo comportamento.
 */
import { db } from './sqliteService';
import { logger } from '../utils/logger';
import { criarPortaDeSyncDoCiclo, type PortaDeSyncDoCiclo } from './syncSessionPort';
import type {
  DexieSessaoDeSync,
  LoteDaSessao,
  PassoDaSessao,
  RejeicaoDaSessao,
} from './syncSessionSchema';

export type { DexieSessaoDeSync, RejeicaoDaSessao } from './syncSessionSchema';

/** Retenção das sessões de sync: 90 dias (decisão do dono do produto, § 10.3). */
export const SYNC_SESSION_RETENTION_MS = 90 * 24 * 60 * 60 * 1000;

/** Tamanho do lote por omissão (o mesmo ritmo do envio atual). */
export const TAMANHO_DO_LOTE = 200;

export interface RespostaDoEnvio {
  confirmado: boolean;
  aceitos: number;
  rejeitados: number;
  rejeicoes?: RejeicaoDaSessao[];
}

export interface RespostaDaLeitura {
  recebidas: number;
  linhas?: unknown[];
  /** `false` quando o ciclo não conseguiu ler a nuvem (BASE LOCAL, sem rede ou sem sessão). */
  lida?: boolean;
}

/** Funções de rede e de gravação injetadas (produção ou teste). */
export interface PortaDeSync {
  /** Passo 2: envia um lote. Não altera o estado local. */
  enviar(chaves: string[]): Promise<RespostaDoEnvio>;
  /** Passo 4: lê o que a nuvem tem. */
  puxar(): Promise<RespostaDaLeitura>;
  /** Passo 5: aplica no estado local as chaves aceites e as linhas lidas. */
  aplicar(aceitas: string[], lidas: unknown[]): Promise<void>;
}

export interface OpcoesDaSessao {
  agora?: number;
  tamanhoDoLote?: number;
}

/** Resultado mínimo do envio existente (`SyncResult` do `syncService`). */
export interface ResultadoDoEnvioDoCiclo {
  success: boolean;
  processedCount: number;
  failedCount?: number;
  error?: string;
}

const fnv1a = (texto: string): string => {
  let h = 0x811c9dc5;
  for (let i = 0; i < texto.length; i += 1) {
    h ^= texto.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
};

/** Impressão do recibo: os campos que dizem o que subiu, desceu e ficou em falta. */
export const hashDoRecibo = (sessao: DexieSessaoDeSync): string =>
  fnv1a(
    [
      sessao.tenantid,
      sessao.abertaEm,
      sessao.enviados,
      sessao.aceitos,
      sessao.rejeitados,
      sessao.recebidos,
      sessao.faltantes,
    ].join('|')
  );

/** Chave estável de um lote: o mesmo contrato, índice e chaves dão a mesma chave. */
export const chaveDoLote = (tenantid: string, indice: number, chaves: string[]): string =>
  `lote-${indice}-${fnv1a(`${tenantid}|${indice}|${[...chaves].sort().join(',')}`)}`;

let sequencia = 0;
const idDaSessao = (tenantid: string, agora: number): string => {
  sequencia += 1;
  return `S-${tenantid || 'SEM-CONTRATO'}-${agora}-${sequencia}`;
};

const sessaoEmAberto = (sessao: DexieSessaoDeSync): boolean =>
  sessao.passo !== 'FECHADA' && sessao.passo !== 'FALHOU';

const lerSessao = async (sessaoId: string): Promise<DexieSessaoDeSync> => {
  const sessao = await db.sync_sessions.get(sessaoId);
  if (!sessao) throw new Error(`Sessão de sync não encontrada: ${sessaoId}`);
  return sessao;
};

const gravarSessao = async (sessao: DexieSessaoDeSync): Promise<DexieSessaoDeSync> => {
  const copia: DexieSessaoDeSync = { ...sessao };
  await db.sync_sessions.put(copia);
  return copia;
};

/** Apaga só as sessões com mais de 90 dias. Devolve quantas apagou. */
export const expurgarSessoesAntigas = async (agora: number = Date.now()): Promise<number> => {
  const limite = new Date(agora - SYNC_SESSION_RETENTION_MS).toISOString();
  const velhas = await db.sync_sessions.where('abertaEm').below(limite).primaryKeys();
  if (velhas.length === 0) return 0;
  await db.sync_sessions.bulkDelete(velhas);
  return velhas.length;
};

/** Lista as sessões mais recentes primeiro (para o cartão do Gestor de Base). */
export const listarSessoesDeSync = async (limite = 10): Promise<DexieSessaoDeSync[]> =>
  db.sync_sessions.orderBy('abertaEm').reverse().limit(limite).toArray();

/** Passo 1 — abre uma sessão nova, ou retoma a sessão em aberto do contrato. */
export const abrirSessao = async (
  tenantid: string,
  agora: number = Date.now()
): Promise<DexieSessaoDeSync> => {
  await expurgarSessoesAntigas(agora);
  const doContrato = await db.sync_sessions.where('tenantid').equals(tenantid).sortBy('abertaEm');
  const aberta = [...doContrato].reverse().find(sessaoEmAberto);
  if (aberta) return aberta;

  const sessao: DexieSessaoDeSync = {
    id: idDaSessao(tenantid, agora),
    tenantid,
    abertaEm: new Date(agora).toISOString(),
    fechadaEm: null,
    passo: 'ABERTA',
    enviados: 0,
    aceitos: 0,
    rejeitados: 0,
    recebidos: 0,
    faltantes: 0,
    puxou: false,
    lotes: [],
    rejeicoes: [],
    hash: '',
    erro: null,
  };
  await gravarSessao(sessao);
  logger.info(`>>> [Sync Session] Sessão aberta: ${sessao.id} (${tenantid || 'sem contrato'}).`);
  return sessao;
};

const dividirEmLotes = (chaves: string[], tamanho: number): string[][] => {
  const lotes: string[][] = [];
  const passo = tamanho > 0 ? tamanho : TAMANHO_DO_LOTE;
  for (let i = 0; i < chaves.length; i += passo) lotes.push(chaves.slice(i, i + passo));
  return lotes;
};

/** Passo 2 — envia os lotes que ainda não foram enviados nesta sessão. */
export const enviarDaSessao = async (
  sessaoId: string,
  chaves: string[],
  porta: PortaDeSync,
  opcoes: OpcoesDaSessao = {}
): Promise<DexieSessaoDeSync> => {
  let sessao = await lerSessao(sessaoId);
  if (sessao.passo !== 'ABERTA') {
    throw new Error(`A sessão ${sessaoId} está no passo ${sessao.passo}; não aceita envio.`);
  }
  const lotes = dividirEmLotes(chaves, opcoes.tamanhoDoLote ?? TAMANHO_DO_LOTE);
  for (let indice = 0; indice < lotes.length; indice += 1) {
    const chavesDoLote = lotes[indice];
    const chave = chaveDoLote(sessao.tenantid, indice, chavesDoLote);
    // Idempotência: um lote já enviado nesta sessão não volta à nuvem.
    if (sessao.lotes.some((l) => l.chave === chave)) continue;

    const resposta = await porta.enviar(chavesDoLote);
    if (!resposta.confirmado) throw new Error(`O envio do lote ${chave} não foi confirmado.`);
    const lote: LoteDaSessao = {
      chave,
      chaves: chavesDoLote,
      aceitos: resposta.aceitos,
      rejeitados: resposta.rejeitados,
      rejeicoes: resposta.rejeicoes ?? [],
      estado: 'ENVIADO',
    };
    sessao = await gravarSessao({ ...sessao, lotes: [...sessao.lotes, lote] });
  }
  return sessao;
};

/** Passo 3 — fecha as contagens do envio. Não grava nada no estado dos ativos. */
export const confirmarDaSessao = async (sessaoId: string): Promise<DexieSessaoDeSync> => {
  const sessao = await lerSessao(sessaoId);
  if (sessao.passo !== 'ABERTA' && sessao.passo !== 'CONFIRMADA') {
    throw new Error(`A sessão ${sessaoId} está no passo ${sessao.passo}; não aceita confirmação.`);
  }
  const lotes = sessao.lotes.map((lote) => ({ ...lote, estado: 'CONFIRMADO' as const }));
  const aceitos = lotes.reduce((soma, lote) => soma + lote.aceitos, 0);
  const rejeitados = lotes.reduce((soma, lote) => soma + lote.rejeitados, 0);
  const rejeicoes = lotes.flatMap((lote) => lote.rejeicoes);
  return gravarSessao({
    ...sessao,
    passo: 'CONFIRMADA',
    lotes,
    enviados: aceitos + rejeitados,
    aceitos,
    rejeitados,
    rejeicoes,
  });
};

/** Passo 4 — lê a nuvem. Devolve as linhas para o passo 5. */
export const puxarDaSessao = async (
  sessaoId: string,
  porta: PortaDeSync
): Promise<{ sessao: DexieSessaoDeSync; linhas: unknown[] }> => {
  const sessao = await lerSessao(sessaoId);
  if (sessao.passo !== 'CONFIRMADA' && sessao.passo !== 'PUXADA') {
    throw new Error(`A sessão ${sessaoId} está no passo ${sessao.passo}; não aceita leitura.`);
  }
  const leitura = await porta.puxar();
  if (leitura.lida === false) {
    // Sem nuvem a ler: o recibo não inventa «recebidos» e mantém o passo para
    // o aplicar continuar (o recibo fecha com «nuvem lida: não correu»).
    return { sessao, linhas: [] };
  }
  const atualizada = await gravarSessao({
    ...sessao,
    puxou: true,
    recebidos: leitura.recebidas,
    passo: 'PUXADA' as PassoDaSessao,
  });
  return { sessao: atualizada, linhas: leitura.linhas ?? [] };
};

/** Passo 5 — grava no estado local o que foi confirmado e lido. */
export const aplicarDaSessao = async (
  sessaoId: string,
  porta: PortaDeSync,
  linhas: unknown[] = []
): Promise<DexieSessaoDeSync> => {
  const sessao = await lerSessao(sessaoId);
  if (sessao.passo !== 'CONFIRMADA' && sessao.passo !== 'PUXADA') {
    throw new Error(`A sessão ${sessaoId} só aplica depois de confirmada (passo ${sessao.passo}).`);
  }
  const aceitas: string[] = [];
  for (const lote of sessao.lotes) {
    const rejeitadas = new Set(lote.rejeicoes.map((r) => r.chave));
    for (const chave of lote.chaves) {
      if (!rejeitadas.has(chave)) aceitas.push(chave);
    }
  }
  await porta.aplicar(aceitas, linhas);
  const lotes = sessao.lotes.map((lote) => ({ ...lote, estado: 'APLICADO' as const }));
  return gravarSessao({ ...sessao, lotes, passo: 'APLICADA' });
};

/** Passo 6 — fecha a sessão e persiste o recibo com hash. */
export const fecharReciboDaSessao = async (
  sessaoId: string,
  agora: number = Date.now()
): Promise<DexieSessaoDeSync> => {
  const sessao = await lerSessao(sessaoId);
  if (sessao.passo !== 'APLICADA') {
    throw new Error(`A sessão ${sessaoId} só fecha depois de aplicada (passo ${sessao.passo}).`);
  }
  const faltantes = Math.max(0, sessao.enviados - (sessao.aceitos + sessao.rejeitados));
  const fechada: DexieSessaoDeSync = {
    ...sessao,
    passo: 'FECHADA',
    fechadaEm: new Date(agora).toISOString(),
    faltantes,
    erro: faltantes > 0
      ? `Faltam ${faltantes} itens sem confirmação.`
      : (sessao.erro ?? null),
    hash: '',
  };
  fechada.hash = hashDoRecibo(fechada);
  await gravarSessao(fechada);
  logger.info(
    `>>> [Sync Session] Recibo ${fechada.id}: enviados=${fechada.enviados} aceitos=${fechada.aceitos} ` +
    `rejeitados=${fechada.rejeitados} recebidos=${fechada.recebidos} faltantes=${fechada.faltantes} hash=${fechada.hash}`
  );
  return fechada;
};

/** Fecha a sessão como FALHOU (exceção fora do contrato normal). */
export const fecharSessaoComFalha = async (
  sessaoId: string,
  erro: unknown,
  agora: number = Date.now()
): Promise<DexieSessaoDeSync> => {
  const sessao = await lerSessao(sessaoId);
  const motivo = erro instanceof Error ? erro.message : String(erro);
  const fechada: DexieSessaoDeSync = {
    ...sessao,
    passo: 'FALHOU',
    fechadaEm: new Date(agora).toISOString(),
    erro: motivo,
    faltantes: Math.max(0, sessao.enviados - (sessao.aceitos + sessao.rejeitados)),
    hash: '',
  };
  fechada.hash = hashDoRecibo(fechada);
  await gravarSessao(fechada);
  logger.warn(`>>> [Sync Session] Sessão ${sessaoId} fechou com falha: ${motivo}`);
  return fechada;
};

/**
 * Executa o contrato completo de uma sessão nova (ou retomada).
 * Se a rede cair a meio, a sessão fica ABERTA com os lotes já enviados: a
 * chamada seguinte a `executarSessao` retoma do lote que faltou.
 */
export const executarSessao = async (
  tenantid: string,
  chaves: string[],
  porta: PortaDeSync,
  opcoes: OpcoesDaSessao = {}
): Promise<DexieSessaoDeSync> => {
  let sessao = await abrirSessao(tenantid, opcoes.agora);
  if (sessao.passo === 'ABERTA') {
    await enviarDaSessao(sessao.id, chaves, porta, opcoes);
    sessao = await confirmarDaSessao(sessao.id);
  }
  let linhas: unknown[] = [];
  if (sessao.passo === 'CONFIRMADA') {
    const leitura = await puxarDaSessao(sessao.id, porta);
    sessao = leitura.sessao;
    linhas = leitura.linhas;
  }
  if (sessao.passo !== 'APLICADA') {
    sessao = await aplicarDaSessao(sessao.id, porta, linhas);
  }
  return fecharReciboDaSessao(sessao.id, opcoes.agora);
};

const tenantidDaSessaoAtual = (): string => {
  try {
    const bruto = sessionStorage.getItem('app_current_user') || localStorage.getItem('user');
    if (!bruto) return '';
    return String(JSON.parse(bruto)?.tenantid || '').trim().toUpperCase();
  } catch {
    return '';
  }
};

export interface OpcoesDoReciboDoCiclo {
  /** Porta real do contrato já montada (testes). */
  porta?: PortaDeSyncDoCiclo;
}

/**
 * Grava o recibo de uma volta do envio existente, sem o alterar.
 *
 * Chama o envio exatamente uma vez pela PORTA REAL do contrato
 * (`criarPortaDeSyncDoCiclo`) e devolve o mesmo resultado. As contagens vêm
 * desse resultado; a porta acrescenta uma rejeição por ativo com motivo (dos
 * carimbos que o envio deixou) e lê da nuvem os recebidos. Sem nuvem a ler,
 * `puxou` fica `false` e `recebidos` fica 0.
 * Uma falha ao gravar o recibo nunca parte o envio.
 */
export const comReciboDeSync = async <T extends ResultadoDoEnvioDoCiclo>(
  tenantid: string | null | undefined,
  enviar: () => Promise<T>,
  opcoes: OpcoesDoReciboDoCiclo = {}
): Promise<T> => {
  const contrato = (tenantid ?? '').trim().toUpperCase() || tenantidDaSessaoAtual();
  let sessao: DexieSessaoDeSync | null = null;
  try {
    sessao = await abrirSessao(contrato);
  } catch (erro) {
    logger.warn('>>> [Sync Session] Sem recibo nesta volta (não abriu a sessão):', erro);
  }

  const porta: PortaDeSyncDoCiclo =
    opcoes.porta ?? criarPortaDeSyncDoCiclo({ tenantid: contrato, enviar });

  let resultado: T;
  let resposta: RespostaDoEnvio;
  try {
    resposta = await porta.enviar([]);
    resultado = porta.resultado as T;
  } catch (erro) {
    if (sessao) {
      try {
        await fecharSessaoComFalha(sessao.id, erro);
      } catch {
        // O erro do envio prevalece sobre a gravação do recibo.
      }
    }
    throw erro;
  }
  if (!sessao) return resultado;

  try {
    const lote: LoteDaSessao = {
      chave: `ciclo-${sessao.id}`,
      chaves: [],
      aceitos: resposta.aceitos,
      rejeitados: resposta.rejeitados,
      rejeicoes: resposta.rejeicoes ?? [],
      estado: 'ENVIADO',
    };
    await gravarSessao({
      ...sessao,
      lotes: [lote],
      erro: resultado.success === false ? (resultado.error || 'o envio não confirmou') : null,
    });
    await confirmarDaSessao(sessao.id);
    // Passo 4 — puxar: a porta real lê da nuvem (só contagem). Sem nuvem a ler
    // devolve `lida: false` e o passo fica CONFIRMADA («não correu neste ciclo»).
    const leitura = await puxarDaSessao(sessao.id, porta);
    // Passo 5 — aplicar: a porta real não mexe no estado local (o envio já
    // aplicou as suas marcas).
    await aplicarDaSessao(sessao.id, porta, leitura.linhas);
    await fecharReciboDaSessao(sessao.id);
  } catch (erro) {
    logger.warn('>>> [Sync Session] Recibo não gravado (o envio já correu):', erro);
  }
  return resultado;
};
