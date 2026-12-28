// src/utils/scanOutcome.ts
// O que a base respondeu a uma leitura, em quatro casos e num só sítio.
//
// O leitor recebe da base um destes desfechos e cada um pede uma coisa
// diferente:
import type { ScanFeedbackKind } from './scanFeedback';

/**
 * - `saved`: gravou (`true`) — sinal de sucesso e «Lido!».
 * - `refused`: recusou (`false`) — sinal grave, cartão e texto retido.
 * - `unsaved`: resolveu sem dizer que gravou (`void`: saída cedo do
 *   consumidor) — também é «lido, não gravado», com sinal neutro e sem flash
 *   de falha (nada falhou), e não entra no tempo de gravação, porque não houve
 *   resposta da base — quem mede salta este caso pela comparação
 *   `outcome !== 'unsaved'`.
 * - `panel`: a leitura não gravou porque abriu uma superfície que explica o
 *   que aconteceu — a ficha do item já conferido, o lote da mesma plaqueta, o
 *   pedido do bem não localizado, a etiqueta repetida dentro de 2 s. O cartão âmbar «não gravado» diria o
 *   contrário do que essa superfície diz, por isso não aparece. Quem devolve
 *   `panel` é o inventário; ver `LEITURA_ABRIU_PAINEL`.
 * - `field`: a leitura só preencheu um campo do ecrã e fechou o leitor — o
 *   filtro da consulta, a descrição do rótulo. Nada havia para gravar, logo
 *   não há gravação a confirmar nem falha a anunciar: sem cartão âmbar, com o
 *   sinal da leitura e fora do tempo de gravação. Ver
 *   `LEITURA_PREENCHEU_CAMPO`.
 *
 * A regra vive aqui, e não no componente, para o leitor nativo e o leitor web
 * (etapa 7) dizerem o mesmo e para os casos serem testáveis sem câmara.
 */
export type ReadingOutcome = 'saved' | 'refused' | 'unsaved' | 'panel' | 'field';

/** O que o inventário devolve quando a leitura abre um painel que se explica. */
export const LEITURA_ABRIU_PAINEL = 'painel' as const;

/** O que a consulta e a rotulagem devolvem: a leitura só preencheu um campo. */
export const LEITURA_PREENCHEU_CAMPO = 'campo' as const;

export const classifyReadingOutcome = (
  desfecho: boolean | void | typeof LEITURA_ABRIU_PAINEL | typeof LEITURA_PREENCHEU_CAMPO
): ReadingOutcome =>
  desfecho === true
    ? 'saved'
    : desfecho === LEITURA_ABRIU_PAINEL
      ? 'panel'
      : desfecho === LEITURA_PREENCHEU_CAMPO
        ? 'field'
        : desfecho === false
          ? 'refused'
          : 'unsaved';

/**
 * Sinal de cada desfecho. Só a gravação tem sinal de sucesso; a recusa tem o
 * sinal grave; a leitura sem gravação tem um sinal **neutro** — ali nada
 * falhou, a base só não gravou. O campo preenchido é uma leitura normal: o
 * sinal é o de leitura. Nenhum sinal acompanha o painel: só há uma resposta,
 * a que o painel dá.
 */
export const feedbackForOutcome = (outcome: ReadingOutcome): ScanFeedbackKind =>
  outcome === 'refused'
    ? 'refused'
    : outcome === 'unsaved'
      ? 'unsaved'
      : outcome === 'panel'
        ? 'unsaved'
        : 'read';
