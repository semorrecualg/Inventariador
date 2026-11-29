/**
 * RELATÓRIO DOS PENDENTES — a lista nominal dos `_is_synced = 0`
 * ============================================================================
 * O cartão «N ativos para a Base Oficial» e o diagnóstico `[SRE_FILA]` dizem
 * quantos e por que grupo, mas não QUAIS. Sem a chave de cada registo não se
 * consegue cruzar com o Supabase nem decidir o que destravar, o que reenviar e
 * o que só precisa do selo local.
 *
 * Este módulo é a regra pura (sem Dexie, sem rede, sem escrita): recebe os
 * pendentes, a outbox e a sessão e devolve as linhas com o motivo, as
 * tentativas, o recuo e o espaço para o serviço preencher «já existe na
 * nuvem». O serviço (`syncService.relatorioPendentes`) lê a base e a nuvem; o
 * ecrã do Gestor só descarrega o CSV.
 *
 * A sessão usa a MESMA regra da fila (`tenantid` em caixa alta +
 * `matchUnitKeys`), e não a igualdade estrita do contador do cartão: o CSV tem
 * de descrever exatamente o conjunto que o envio vai tentar.
 */
import { sanitizeAssetKey } from './assetKey';
import { matchUnitKeys } from './schema';

/** Registo de `local_assets` que o relatório precisa de ler. */
export interface PendenteParaRelatorio {
  primarykey?: unknown;
  id?: unknown;
  tenantId?: unknown;
  _tenantid?: unknown;
  tenantid?: unknown;
  filial?: unknown;
  _unitid?: unknown;
  etiqueta?: unknown;
  descricaodoativo?: unknown;
  _syncFailAt?: unknown;
  _syncFailReason?: unknown;
}

/** Entrada de `sync_outbox` (tentativas, recuo e último erro). */
export interface EnvelopeParaRelatorio {
  primarykey?: unknown;
  tenantid?: unknown;
  attempts?: unknown;
  next_attempt_at?: unknown;
  last_error?: unknown;
}

export interface SessaoParaRelatorio {
  tenantid: string;
  filial: string;
}

/** Uma linha do CSV: um ativo pendente, com o que o prende e onde ele está. */
export interface LinhaPendenteRelatorio {
  primarykey: string;
  filial: string;
  etiqueta: string;
  descricao: string;
  /** Última recusa (carimbo local) ou último erro da outbox; '' se nenhum. */
  motivo: string;
  tentativas: number;
  /** ISO de quando o recuo termina; `null` quando não está em recuo. */
  recuoAte: string | null;
  /** ISO da última tentativa recusada; `null` quando nunca falhou. */
  ultimaFalha: string | null;
  /** Preenchido pelo serviço depois de consultar a nuvem; `null` = não comparado. */
  naNuvem: boolean | null;
}

export interface PendentesClassificados {
  linhas: LinhaPendenteRelatorio[];
  /** Total de `_is_synced = 0` lidos no aparelho (sem filtro). */
  total: number;
  naSessao: number;
  foraDaSessao: number;
  semChave: number;
  recusados: number;
  emRecuo: number;
  /** Sem contrato/filial resolvidos: a lista inclui tudo o que está pendente. */
  semSessao: boolean;
}

const TEXTO_MAX_MOTIVO = 240;

const texto = (valor: unknown): string => String(valor ?? '').trim();

const chaveDoPendente = (registo: PendenteParaRelatorio): string =>
  sanitizeAssetKey(String(registo.primarykey ?? registo.id ?? ''));

const tenantDoPendente = (registo: PendenteParaRelatorio): string =>
  texto(registo.tenantId ?? registo._tenantid ?? registo.tenantid).toUpperCase();

const filialDoPendente = (registo: PendenteParaRelatorio): string =>
  texto(registo.filial ?? registo._unitid);

const normalizarMotivo = (valor: unknown): string =>
  texto(valor).replace(/\s+/g, ' ').slice(0, TEXTO_MAX_MOTIVO);

const iso = (valor: unknown): string | null => {
  const bruto = texto(valor);
  if (!bruto) return null;
  const instante = Date.parse(bruto);
  return Number.isFinite(instante) ? new Date(instante).toISOString() : null;
};

/**
 * Classifica os pendentes para o CSV. Leitura pura: nenhum registo é alterado.
 *
 * O conjunto devolvido em `linhas` é o da sessão (a mesma regra da fila), que
 * é o que o botão «Enviar» vai tentar. Registos sem chave ou de outro
 * contrato/filial entram só nos contadores — sem chave não há upsert possível,
 * e outro contrato nunca é enviado por esta sessão.
 */
export const classificarPendentes = (input: {
  pendentes: readonly PendenteParaRelatorio[];
  outbox: readonly EnvelopeParaRelatorio[];
  sessao: SessaoParaRelatorio;
  agora?: number;
}): PendentesClassificados => {
  const agora = input.agora ?? Date.now();
  const tenantDaSessao = texto(input.sessao.tenantid).toUpperCase();
  const filialDaSessao = texto(input.sessao.filial);
  const semSessao = !tenantDaSessao || !filialDaSessao;

  const envelopePorChave = new Map<string, EnvelopeParaRelatorio>();
  for (const envelope of input.outbox) {
    const chave = sanitizeAssetKey(String(envelope.primarykey ?? ''));
    if (!chave) continue;
    envelopePorChave.set(`${texto(envelope.tenantid).toUpperCase()}|${chave}`, envelope);
  }

  const linhas: LinhaPendenteRelatorio[] = [];
  let foraDaSessao = 0;
  let semChave = 0;
  let recusados = 0;
  let emRecuo = 0;

  for (const registo of input.pendentes) {
    const chave = chaveDoPendente(registo);
    if (!chave) {
      semChave += 1;
      continue;
    }

    const tenant = tenantDoPendente(registo);
    const filial = filialDoPendente(registo);
    if (!semSessao && (tenant !== tenantDaSessao || !matchUnitKeys(filial, filialDaSessao))) {
      foraDaSessao += 1;
      continue;
    }

    const envelope = envelopePorChave.get(`${tenant}|${chave}`);
    const motivo = normalizarMotivo(registo._syncFailReason) || normalizarMotivo(envelope?.last_error);
    const tentativas = Number(envelope?.attempts ?? 0);
    const proxima = Number(envelope?.next_attempt_at ?? 0);
    const recuoAte = Number.isFinite(proxima) && proxima > agora
      ? new Date(proxima).toISOString()
      : null;

    if (motivo) recusados += 1;
    if (recuoAte) emRecuo += 1;

    linhas.push({
      primarykey: chave,
      filial,
      etiqueta: texto(registo.etiqueta),
      descricao: texto(registo.descricaodoativo),
      motivo,
      tentativas: Number.isFinite(tentativas) ? tentativas : 0,
      recuoAte,
      ultimaFalha: iso(registo._syncFailAt),
      naNuvem: null
    });
  }

  linhas.sort((a, b) => a.filial.localeCompare(b.filial) || a.primarykey.localeCompare(b.primarykey));

  return {
    linhas,
    total: input.pendentes.length,
    naSessao: linhas.length,
    foraDaSessao,
    semChave,
    recusados,
    emRecuo,
    semSessao
  };
};

/** Colunas do CSV — uma linha por ativo pendente da sessão. */
export const PENDENTES_CSV_COLUMNS = [
  'primarykey',
  'filial',
  'etiqueta',
  'descricao',
  'motivo',
  'tentativas',
  'recuo_ate',
  'ultima_falha',
  'na_nuvem'
] as const;

const csvCell = (valor: string): string => {
  const escapado = valor.replace(/"/g, '""');
  return /[";\r\n]/.test(valor) ? `"${escapado}"` : escapado;
};

const celulaNaNuvem = (naNuvem: boolean | null): string =>
  naNuvem === null ? '?' : naNuvem ? 'SIM' : 'NAO';

/** CSV do relatório (separador `;`, BOM para o Excel pt-BR abrir acentos). */
export const pendentesParaCsv = (linhas: readonly LinhaPendenteRelatorio[]): string => {
  const out: string[] = [PENDENTES_CSV_COLUMNS.join(';')];

  for (const linha of linhas) {
    const valores: Record<(typeof PENDENTES_CSV_COLUMNS)[number], string> = {
      primarykey: linha.primarykey,
      filial: linha.filial,
      etiqueta: linha.etiqueta,
      descricao: linha.descricao,
      motivo: linha.motivo,
      tentativas: String(linha.tentativas),
      recuo_ate: linha.recuoAte ?? '',
      ultima_falha: linha.ultimaFalha ?? '',
      na_nuvem: celulaNaNuvem(linha.naNuvem)
    };
    out.push(PENDENTES_CSV_COLUMNS.map((coluna) => csvCell(valores[coluna])).join(';'));
  }

  return `\uFEFF${out.join('\r\n')}\r\n`;
};

/** Nome do ficheiro exportado (um por dia, fácil de reconhecer no telemóvel). */
export const pendentesCsvFileName = (data: Date = new Date()): string =>
  `PENDENTES_NUVEM_${data.toISOString().slice(0, 10).replace(/-/g, '')}.csv`;

/**
 * Baixa o CSV no navegador/telemóvel. Devolve o nome do ficheiro para o log
 * (no teste, sem `document`, o nome sai igual e nada é descarregado).
 */
export const baixarCsvPendentes = (linhas: readonly LinhaPendenteRelatorio[]): string => {
  const fileName = pendentesCsvFileName();
  const csv = pendentesParaCsv(linhas);
  if (typeof document === 'undefined') return fileName;

  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
  return fileName;
};
