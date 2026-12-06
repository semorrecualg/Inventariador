/**
 * AVALIAÇÃO DA ORIGEM NO `_history` — SÓ LEITURA
 * ============================================================================
 * Antes de decidir um backfill do carimbo `_origemConferencia`, é preciso
 * saber quanto está provado. A prova só existe no `_history` de cada ativo
 * (não é coluna da nuvem): entradas com `origin` (200/400/600/800) e/ou
 * «via <ECRÃ>» no `details`, que é o texto do `commitAssetUpdate`.
 *
 * Regras (implementadas também em `scripts/avaliar-origem-historico.mjs`, que
 * o Node não consegue importar daqui; `avaliarOrigemHistorico.test.ts` compara
 * as duas sobre o mesmo fixture, para não divergirem):
 *  - só se avaliam os CONFERIDOS (`isConferido`);
 *  - quem já tem `_origemConferencia` não precisa de backfill;
 *  - um código só → «prova única»; dois ou mais → «ambíguo» (escolher um seria
 *    inventar); nenhum → «sem prova»;
 *  - `_history` presente mas não interpretável fica em balde próprio.
 *
 * Nada aqui escreve: a função recebe a lista e devolve contagens.
 */
import { isConferido } from './conferencia';

export const CODIGOS_DE_ORIGEM = ['200', '400', '600', '800'] as const;
export type CodigoDeOrigem = (typeof CODIGOS_DE_ORIGEM)[number];

const ECRA_PARA_CODIGO: Record<string, CodigoDeOrigem> = {
  INVENTORY: '200',
  LABELING: '400',
  ACCOUNT_RECONCILIATION: '600',
  IMPAIRMENT_AUTOMATION: '800'
};

const MAX_EXEMPLOS = 5;

type EntradaDeHistorico = { origin?: unknown; details?: unknown };
type AtivoDoHistorico = {
  id?: unknown;
  primarykey?: unknown;
  etiqueta?: unknown;
  _conferido?: unknown;
  AUDITOR_STATUS_CONFERENCIA?: unknown;
  _origemConferencia?: unknown;
  _origemTransacao?: unknown;
  _history?: unknown;
};

export type RelatorioOrigemHistorico = {
  ativos: number;
  idsRepetidos: number;
  conferidos: number;
  carimbados: number;
  candidatos: number;
  provaUnica: Record<CodigoDeOrigem, number>;
  ambiguos: number;
  semProva: number;
  historicoIlegivel: number;
  naoConferidos: number;
  contradicoes: number;
  exemplos: {
    provaUnica: Partial<Record<CodigoDeOrigem, string[]>>;
    ambiguos: string[];
    semProva: string[];
    contradicoes: string[];
  };
};

const idDoAtivo = (ativo: AtivoDoHistorico): string =>
  String(ativo.primarykey || ativo.id || ativo.etiqueta || '(sem id)');

/** `null` quando o campo existe mas não é uma lista (histórico ilegível). */
const historicoDoAtivo = (ativo: AtivoDoHistorico): EntradaDeHistorico[] | null => {
  const bruto = ativo._history;
  if (Array.isArray(bruto)) return bruto as EntradaDeHistorico[];
  if (typeof bruto === 'string') {
    const texto = bruto.trim();
    if (!texto) return [];
    if (!texto.startsWith('[')) return null;
    try {
      const lido: unknown = JSON.parse(texto);
      return Array.isArray(lido) ? (lido as EntradaDeHistorico[]) : [];
    } catch {
      return [];
    }
  }
  return [];
};

/** Códigos de ecrã que o histórico de um ativo prova. */
const codigosDoHistorico = (entradas: EntradaDeHistorico[]): Set<CodigoDeOrigem> => {
  const codigos = new Set<CodigoDeOrigem>();
  for (const entrada of entradas) {
    if (!entrada || typeof entrada !== 'object') continue;
    const origin = String(entrada.origin ?? '').trim();
    if ((CODIGOS_DE_ORIGEM as readonly string[]).includes(origin)) {
      codigos.add(origin as CodigoDeOrigem);
    }
    const via = String(entrada.details ?? '').match(/via\s+([A-Z_]+)/i);
    const codigoDoEcra = via ? ECRA_PARA_CODIGO[via[1].toUpperCase()] : undefined;
    if (codigoDoEcra) codigos.add(codigoDoEcra);
  }
  return codigos;
};

const guardarExemplo = (lista: string[], id: string): void => {
  if (lista.length < MAX_EXEMPLOS) lista.push(id);
};

export const avaliarOrigemNoHistorico = (ativos: unknown[]): RelatorioOrigemHistorico => {
  const relatorio: RelatorioOrigemHistorico = {
    ativos: ativos.length,
    idsRepetidos: 0,
    conferidos: 0,
    carimbados: 0,
    candidatos: 0,
    provaUnica: { '200': 0, '400': 0, '600': 0, '800': 0 },
    ambiguos: 0,
    semProva: 0,
    historicoIlegivel: 0,
    naoConferidos: 0,
    contradicoes: 0,
    exemplos: { provaUnica: {}, ambiguos: [], semProva: [], contradicoes: [] }
  };

  const ids = new Set<string>();

  for (const bruto of ativos) {
    if (!bruto || typeof bruto !== 'object') continue;
    const ativo = bruto as AtivoDoHistorico;

    const id = idDoAtivo(ativo);
    if (ids.has(id)) relatorio.idsRepetidos++;
    ids.add(id);

    if (!isConferido(ativo)) {
      relatorio.naoConferidos++;
      continue;
    }
    relatorio.conferidos++;

    if (String(ativo._origemConferencia ?? '').trim()) {
      relatorio.carimbados++;
      continue;
    }
    relatorio.candidatos++;

    const entradas = historicoDoAtivo(ativo);
    if (entradas === null) {
      relatorio.historicoIlegivel++;
      continue;
    }

    const codigos = codigosDoHistorico(entradas);
    if (codigos.size === 0) {
      relatorio.semProva++;
      guardarExemplo(relatorio.exemplos.semProva, id);
      continue;
    }
    if (codigos.size > 1) {
      relatorio.ambiguos++;
      guardarExemplo(relatorio.exemplos.ambiguos, `${id}[${[...codigos].sort().join('/')}]`);
      continue;
    }

    const [codigo] = [...codigos];
    relatorio.provaUnica[codigo]++;
    (relatorio.exemplos.provaUnica[codigo] ||= []).push(id);

    const transacao = String(ativo._origemTransacao ?? '').trim();
    if (transacao && transacao !== codigo) {
      relatorio.contradicoes++;
      guardarExemplo(relatorio.exemplos.contradicoes, `${id}[${codigo}≠${transacao}]`);
    }
  }

  return relatorio;
};

/** Texto curto para o painel de diagnóstico (sem escrever nada). */
export const formatarRelatorioOrigem = (relatorio: RelatorioOrigemHistorico): string[] => {
  const exemplos = (lista: string[] | undefined) =>
    lista && lista.length ? ` (ex.: ${lista.join(', ')})` : '';

  return [
    `Ativos no aparelho: ${relatorio.ativos}${relatorio.idsRepetidos ? ` · ${relatorio.idsRepetidos} id(s) repetido(s)` : ''}`,
    `Conferidos: ${relatorio.conferidos} · sem conferência: ${relatorio.naoConferidos}`,
    `Já com carimbo de ecrã: ${relatorio.carimbados}`,
    `Candidatos a backfill: ${relatorio.candidatos}`,
    `Prova única 200 (inventário): ${relatorio.provaUnica['200']}${exemplos(relatorio.exemplos.provaUnica['200'])}`,
    `Prova única 600 (conciliação): ${relatorio.provaUnica['600']}${exemplos(relatorio.exemplos.provaUnica['600'])}`,
    `Prova única 400 (etiquetar): ${relatorio.provaUnica['400']}`,
    `Prova única 800 (impairment): ${relatorio.provaUnica['800']}`,
    `Ambíguo (dois ecrãs ou mais): ${relatorio.ambiguos}${exemplos(relatorio.exemplos.ambiguos)}`,
    `Sem prova nenhuma no histórico: ${relatorio.semProva}${exemplos(relatorio.exemplos.semProva)}`,
    ...(relatorio.historicoIlegivel ? [`Histórico presente mas ilegível: ${relatorio.historicoIlegivel}`] : []),
    `Prova a contradizer a última transação: ${relatorio.contradicoes}${exemplos(relatorio.exemplos.contradicoes)}`
  ];
};
