// ============================================================================
// aceitesDoEnvio.ts — a conta única das chaves que a Nuvem aceitou.
//
// O botão «Enviar» e o ciclo de fundo de 60 s enviavam por caminhos diferentes
// e só o botão escrevia o número que prova o aceite. O envio automático podia
// aceitar linhas e o cartão ficava com a caixa neutra. Agora os dois passam por
// aqui e escrevem na mesma loja (`syncStore.aceitesNoUltimoEnvio`).
// ============================================================================
import { useSyncStore } from '../stores/syncStore';

/** O que um passo do envio devolve: chaves aceites ou o erro da fila. */
export interface ResultadoDoEnvio {
  processedCount?: number | null;
  error?: string | null;
}

/**
 * Chaves que a Nuvem aceitou neste passo. Erro, valor vazio ou número inválido
 * dão 0: sem aceite não há prova nenhuma.
 */
export const contarAceitesDoEnvio = (
  resultado: ResultadoDoEnvio | null | undefined
): number => {
  if (!resultado || resultado.error) return 0;
  const bruto = Number(resultado.processedCount);
  return Number.isFinite(bruto) && bruto > 0 ? Math.floor(bruto) : 0;
};

/** O envio começa sempre do zero: o número anterior não é prova deste. */
export const zerarAceitesDoEnvio = (): void => {
  useSyncStore.getState().setAceitesNoUltimoEnvio(0);
};

/**
 * Soma as chaves do push às da fila, publica o total na loja e devolve-o.
 * `aceitesNoPush` entra como resultado próprio: se a fila falhar, o que o push
 * já aceitou continua a contar.
 */
export const registarAceitesDoEnvio = (
  aceitesNoPush: number,
  resultadoDaFila?: ResultadoDoEnvio | null
): number => {
  const total =
    contarAceitesDoEnvio({ processedCount: aceitesNoPush }) +
    contarAceitesDoEnvio(resultadoDaFila);
  useSyncStore.getState().setAceitesNoUltimoEnvio(total);
  return total;
};
