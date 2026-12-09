import { numeroLegivel } from './reenvioArea';

/**
 * MARCAR O APARELHO EM LOTES PEQUENOS, COM PROGRESSO
 * ============================================================================
 * O reenvio da área toca em milhares de ativos de uma vez (12 mil numa base
 * real). Um único `bulkPut` com tudo isso segura a transacção do IndexedDB, não
 * deixa o ecrã pintar e, se falhar, não se sabe onde parou.
 *
 * Aqui ficam as peças puras: o tamanho do lote, a divisão e o texto do
 * progresso. Quem escreve é o serviço, lote a lote, entregando o ecrã entre um
 * e o outro.
 */

/** Linhas gravadas em cada lote. Pequeno de propósito: o ecrã respira. */
export const LOTE_DE_MARCACAO = 500;

/** O que o operador vê enquanto a marcação corre. */
export type ProgressoDaMarcacao = {
  /** Linhas já gravadas como pendentes. */
  gravados: number;
  /** Linhas a gravar ao todo. */
  total: number;
};

/**
 * Divide a lista em lotes de `tamanho`. Devolve `[]` sem itens.
 * Um tamanho inválido (0, negativo, NaN) cai no lote por omissão: um lote de
 * uma linha faria 12 mil escritas, que é precisamente o que se quer evitar.
 */
export const dividirEmLotes = <T>(
  itens: readonly T[],
  tamanho: number = LOTE_DE_MARCACAO
): T[][] => {
  const pedido = Math.trunc(Number(tamanho));
  const porLote = Number.isFinite(pedido) && pedido > 0 ? pedido : LOTE_DE_MARCACAO;
  const lotes: T[][] = [];
  for (let inicio = 0; inicio < itens.length; inicio += porLote) {
    lotes.push(itens.slice(inicio, inicio + porLote));
  }
  return lotes;
};

/** A percentagem do progresso, entre 0 e 100 (0 sem total). */
export const percentagemDaMarcacao = (progresso: ProgressoDaMarcacao): number => {
  const total = Math.trunc(progresso?.total ?? 0) || 0;
  const gravados = Math.trunc(progresso?.gravados ?? 0) || 0;
  if (total <= 0) return 0;
  return Math.min(100, Math.max(0, Math.round((gravados / total) * 100)));
};

/** «A marcar 3 000 de 12 088…» — o número grande à vista. */
export const textoDaMarcacao = (progresso: ProgressoDaMarcacao): string =>
  `A marcar ${numeroLegivel(progresso?.gravados)} de ${numeroLegivel(progresso?.total)}…`;
