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
 *   saída cedo do consumidor) — também é «lido, não gravado», mas não houve
 *   resposta da base, por isso não entra no tempo de gravação.
 *
 * A regra vive aqui, e não no componente, para o leitor nativo e o leitor web
 * (etapa 7) dizerem o mesmo e para os três casos serem testáveis sem câmara.
 */
export type ReadingOutcome = 'saved' | 'refused' | 'unsaved';

export const classifyReadingOutcome = (desfecho: boolean | void): ReadingOutcome =>
  desfecho === true ? 'saved' : desfecho === false ? 'refused' : 'unsaved';

/** Só a gravação tem sinal de sucesso; os outros dois têm o sinal da recusa. */
export const feedbackForOutcome = (outcome: ReadingOutcome): ScanFeedbackKind =>
  outcome === 'saved' ? 'read' : 'refused';

/** O tempo de gravação mede respostas da base: gravadas e recusadas. */
export const outcomeCountsSaveTime = (outcome: ReadingOutcome): boolean =>
  outcome !== 'unsaved';
