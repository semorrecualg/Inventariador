/**
 * PRAZO DE LEITURA DA BASE LOCAL
 * ============================================================================
 * REGRA DE OURO (trabalhar off-line): as telas que listam a base local não
 * podem ficar em «a carregar» para sempre. Uma leitura que não responde — a
 * base ainda a abrir, uma transacção de importação a segurar a tabela, um
 * cursor preso no aparelho — deixa o operador sem lista, sem aviso e sem saída.
 *
 * `comPrazoDeLeitura` corre a leitura contra um relógio: se o resultado não
 * chegar dentro do prazo, a promessa é rejeitada com um erro legível. O ecrã
 * trata isso como uma falha de leitura (com o botão «Tentar novamente»), e não
 * como uma base vazia.
 *
 * A leitura original NÃO é cancelada (o Dexie não expõe cancelamento): se ela
 * responder mais tarde, o resultado é ignorado. O prazo serve para o operador,
 * não para libertar a transacção.
 */

/** 20 s é folgado para milhares de ativos num telemóvel de campo. */
export const PRAZO_DE_LEITURA_MS = 20_000;

export class LeituraSemRespostaError extends Error {
  readonly descricao: string;
  readonly prazoMs: number;

  constructor(descricao: string, prazoMs: number) {
    super(`A base local não respondeu em ${Math.round(prazoMs / 1000)} s (${descricao}).`);
    this.name = 'LeituraSemRespostaError';
    this.descricao = descricao;
    this.prazoMs = prazoMs;
  }
}

/**
 * Resolve (ou rejeita) com a leitura, mas nunca demora mais do que `prazoMs`.
 * O erro original da leitura é propagado tal como veio.
 */
export function comPrazoDeLeitura<T>(
  leitura: Promise<T>,
  descricao: string,
  prazoMs: number = PRAZO_DE_LEITURA_MS
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const relogio = setTimeout(() => reject(new LeituraSemRespostaError(descricao, prazoMs)), prazoMs);
    leitura.then(
      (valor) => {
        clearTimeout(relogio);
        resolve(valor);
      },
      (erro) => {
        clearTimeout(relogio);
        reject(erro);
      }
    );
  });
}
