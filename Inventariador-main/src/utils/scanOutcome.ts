// src/utils/scanOutcome.ts
// O que a base respondeu a uma leitura, em três casos e num só sítio.
//
// O leitor recebe da base um de três desfechos e cada um pede uma coisa
// diferente:
import type { ScanFeedbackKind } from './scanFeedback';

/**
 * - `saved`: gravou (`true`) — sinal de sucesso e «Lido!».
 * - `refused`: recusou (`false`) — sinal grave, cartão e texto retido.
 * - `unsaved`: resolveu sem dizer que gravou (`void`: consulta, rotulagem,
 *   saída cedo do consumidor) — também é «lido, não gravado», com sinal
 *   neutro e sem flash de falha (nada falhou), e não entra no tempo de
 *   gravação, porque não houve resposta da base — quem mede salta este caso
 *   pela comparação `outcome !== 'unsaved'`.
 *
 * A regra vive aqui, e não no componente, para o leitor nativo e o leitor web
 * (etapa 7) dizerem o mesmo e para os três casos serem testáveis sem câmara.
 *
 * Há um quarto caso, e não é uma recusa: `panel`. A leitura não gravou porque
 * abriu uma superfície que explica o que aconteceu — a ficha do item já
 * conferido, o lote da mesma plaqueta, o pedido do bem não localizado. O
 * cartão âmbar «não gravado» diria o contrário do que essa superfície diz, por
 * isso não aparece. Quem devolve `panel` é o inventário; ver `LEITURA_ABRIU_PAINEL`.
 */
export type ReadingOutcome = 'saved' | 'refused' | 'unsaved' | 'panel';

/** O que o inventário devolve quando a leitura abre um painel que se explica. */
export const LEITURA_ABRIU_PAINEL = 'painel' as const;

export const classifyReadingOutcome = (
  desfecho: boolean | void | typeof LEITURA_ABRIU_PAINEL
): ReadingOutcome =>
  desfecho === true
    ? 'saved'
    : desfecho === LEITURA_ABRIU_PAINEL
      ? 'panel'
      : desfecho === false
        ? 'refused'
        : 'unsaved';

/**
 * Sinal de cada desfecho. Só a gravação tem sinal de sucesso; a recusa tem o
 * sinal grave; a leitura sem gravação tem um sinal **neutro** — ali nada
 * falhou, a base só não gravou.
 */
export const feedbackForOutcome = (outcome: ReadingOutcome): ScanFeedbackKind =>
  outcome === 'saved'
    ? 'read'
    : outcome === 'refused'
      ? 'refused'
      : 'unsaved';
