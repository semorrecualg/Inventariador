// src/utils/gravacaoComPrazo.ts
// Um limite de tempo à gravação de uma leitura.
//
// Problema que resolve (vídeo de campo de 28/12/2026, 13h16): a gravação de uma
// leitura pode ficar pendente — a nuvem não responde, a base local espera. O
// leitor nativo, enquanto isso, fica «ocupado» e deita fora todas as leituras
// seguintes SEM UMA PALAVRA. O operador vê o «A GRAVAR…» preso e continua a
// apontar a etiqueta, sem saber que nada está a entrar.
//
// Este módulo só dá o prazo. Não grava, não mostra nada e não conhece o
// inventário: devolve `ok` com o desfecho, ou `prazo` quando o tempo acabou.
// A promessa original continua a correr; se terminar depois (gravou, afinal),
// o `aoTerminarTarde` avisa quem chamou, para os contadores não ficarem errados.

/** Prazo de uma gravação de leitura. Mais do que isto é «não respondeu». */
export const GRAVACAO_MAX_MS = 8000;

/** O que o operador lê quando a gravação passa do prazo. */
export const TEXTO_GRAVACAO_LENTA =
  'A gravação não respondeu e o leitor voltou a ficar livre. Confirme o item — se não estiver conferido, leia outra vez.';

export type DesfechoComPrazo<T> =
  | { estado: 'ok'; valor: T }
  | { estado: 'prazo' };

/**
 * Corre `promessa` com um limite de tempo.
 *
 * - Termina a tempo: `{ estado: 'ok', valor }`.
 * - Passa do prazo: `{ estado: 'prazo' }`; `aoTerminarTarde` recebe o valor
 *   quando a promessa original terminar bem.
 * - Falha a tempo: o erro sobe, como subiria sem prazo. Uma falha depois do
 *   prazo não sobe (já ninguém espera por ela) e não é contada.
 * - `ms` não positivo desliga o prazo.
 */
export function comPrazo<T>(
  promessa: Promise<T>,
  ms: number = GRAVACAO_MAX_MS,
  aoTerminarTarde?: (valor: T) => void
): Promise<DesfechoComPrazo<T>> {
  if (!(ms > 0)) {
    return promessa.then(valor => ({ estado: 'ok' as const, valor }));
  }
  return new Promise<DesfechoComPrazo<T>>((resolve, reject) => {
    let terminou = false;
    const relogio = setTimeout(() => {
      if (terminou) return;
      terminou = true;
      resolve({ estado: 'prazo' });
    }, ms);
    promessa.then(
      valor => {
        if (terminou) {
          try {
            aoTerminarTarde?.(valor);
          } catch {
            // Um aviso tardio nunca pode rebentar o leitor.
          }
          return;
        }
        terminou = true;
        clearTimeout(relogio);
        resolve({ estado: 'ok', valor });
      },
      erro => {
        if (terminou) return;
        terminou = true;
        clearTimeout(relogio);
        reject(erro);
      }
    );
  });
}
