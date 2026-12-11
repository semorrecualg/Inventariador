/**
 * RELATÓRIO «VALOR DE AQUISIÇÃO A ZERO»
 * ============================================================================
 * A ficha mostra `R$ 0,00` quando a coluna numérica (`vlraquisic`) está vazia.
 * Esse zero pode ter duas origens muito diferentes:
 *
 *   - `FICHEIRO_SEM_VALOR`  — a célula da planilha estava vazia ou sem número;
 *     não há nada a recuperar na leitura;
 *   - `LEITURA_PERDEU_O_VALOR` — a planilha trazia um valor (`_sourceRow`),
 *     mas a coluna numérica ficou a zero.
 *
 * Este módulo é a regra pura (sem Dexie): recebe os ativos e devolve só os que
 * valem zero, com o texto literal da planilha e a causa. O serviço lê a base;
 * o ecrã do Gestor descarrega o CSV. Nada é alterado.
 */
import { parseValorAquisicao, valorDeAquisicao } from './valorAquisicao';

export type CausaValorZero = 'FICHEIRO_SEM_VALOR' | 'LEITURA_PERDEU_O_VALOR';

export interface LinhaValorZero {
  primarykey: string;
  filial: string;
  etiqueta: string;
  descricao: string;
  /** Valor da coluna numérica do registo, como texto. */
  coluna: string;
  /** Texto literal da célula na planilha (`_sourceRow.vlraquisic`). */
  textoPlanilha: string;
  /** O que a app mostra hoje (a regra única já recupera o texto da planilha). */
  valorExibido: number;
  causa: CausaValorZero;
}

const texto = (valor: unknown): string => String(valor ?? '').trim();

const textoDaPlanilha = (registo: Record<string, unknown>): string => {
  const linha = registo._sourceRow;
  if (!linha || typeof linha !== 'object') return '';
  const origem = linha as Record<string, unknown>;
  return texto(origem.vlraquisic ?? origem.VLRAQUISIC ?? origem.VLR_AQUISIC ?? origem.VALOR);
};

/**
 * Uma linha do relatório; `null` quando a coluna numérica tem valor.
 *
 * A lista parte da COLUNA que está a zero, não do valor já resolvido: um ativo
 * com o valor só no texto da planilha continua a ser um caso a reportar (a
 * app mostra-o, mas a coluna ficou a zero na carga).
 */
export const linhaDeValorZero = (asset: unknown): LinhaValorZero | null => {
  if (!asset || typeof asset !== 'object') return null;

  const registo = asset as Record<string, unknown>;
  const valorDaColuna = parseValorAquisicao(registo.vlraquisic ?? registo.VLRAQUISIC);
  if (valorDaColuna !== null && valorDaColuna > 0) return null;
  const textoPlanilha = textoDaPlanilha(registo);
  const valorDaPlanilha = parseValorAquisicao(textoPlanilha);

  return {
    primarykey: texto(registo.primarykey ?? registo.id),
    filial: texto(registo.filial ?? registo._unitid),
    etiqueta: texto(registo.etiqueta),
    descricao: texto(registo.descricaodoativo),
    coluna: texto(registo.vlraquisic ?? registo.VLRAQUISIC),
    textoPlanilha,
    valorExibido: valorDeAquisicao(asset),
    causa: valorDaPlanilha !== null && valorDaPlanilha > 0
      ? 'LEITURA_PERDEU_O_VALOR'
      : 'FICHEIRO_SEM_VALOR'
  };
};

/** Ordena as linhas por filial e chave (no lugar, devolve a mesma lista). */
export const ordenarLinhasValorZero = (linhas: LinhaValorZero[]): LinhaValorZero[] =>
  linhas.sort((a, b) => a.filial.localeCompare(b.filial) || a.primarykey.localeCompare(b.primarykey));

/** Todas as linhas de valor zero, ordenadas por filial e chave. */
export const linhasDeValorZero = (assets: readonly unknown[]): LinhaValorZero[] =>
  ordenarLinhasValorZero(
    assets
      .map(linhaDeValorZero)
      .filter((linha): linha is LinhaValorZero => linha !== null)
  );

export const VALOR_ZERO_CSV_COLUMNS = [
  'primarykey',
  'filial',
  'etiqueta',
  'descricao',
  'coluna',
  'texto_planilha',
  'valor_exibido',
  'causa'
] as const;

const csvCell = (valor: string): string => {
  const escapado = valor.replace(/"/g, '""');
  return /[";\r\n]/.test(valor) ? `"${escapado}"` : escapado;
};

/** CSV do relatório (separador `;`, BOM para o Excel pt-BR). */
export const valorZeroParaCsv = (linhas: readonly LinhaValorZero[]): string => {
  const out: string[] = [VALOR_ZERO_CSV_COLUMNS.join(';')];
  for (const linha of linhas) {
    const valores: Record<(typeof VALOR_ZERO_CSV_COLUMNS)[number], string> = {
      primarykey: linha.primarykey,
      filial: linha.filial,
      etiqueta: linha.etiqueta,
      descricao: linha.descricao,
      coluna: linha.coluna,
      texto_planilha: linha.textoPlanilha,
      valor_exibido: String(linha.valorExibido),
      causa: linha.causa
    };
    out.push(VALOR_ZERO_CSV_COLUMNS.map((coluna) => csvCell(valores[coluna])).join(';'));
  }
  return `\uFEFF${out.join('\r\n')}\r\n`;
};

export const valorZeroCsvFileName = (data: Date = new Date()): string =>
  `VALOR_AQUISICAO_ZERO_${data.toISOString().slice(0, 10).replace(/-/g, '')}.csv`;

/** Baixa o CSV (no teste, sem `document`, devolve só o nome). */
export const baixarCsvValorZero = (linhas: readonly LinhaValorZero[]): string => {
  const fileName = valorZeroCsvFileName();
  if (typeof document === 'undefined') return fileName;

  const blob = new Blob([valorZeroParaCsv(linhas)], { type: 'text/csv;charset=utf-8;' });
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
