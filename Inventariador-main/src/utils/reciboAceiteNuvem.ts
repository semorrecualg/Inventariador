/**
 * RECIBO DO ÚLTIMO ENVIO ACEITE PELA NUVEM
 * ============================================================================
 * O cartão «N ativos para a Base Oficial» pintava a caixa verde «Tudo na Base
 * Oficial · Os ativos deste aparelho estão no Supabase» sempre que a contagem
 * local ficava a zero. Zero local não é prova de nada: a contagem pode ficar a
 * zero porque as linhas foram marcadas por outro caminho, porque a filial
 * mudou, ou porque o envio nem chegou a sair.
 *
 * Este recibo é escrito no ÚNICO ponto que já sabe a verdade: o envio que o
 * Postgres aceitou (`syncAssetsToCloudAndMark`). O cartão só pinta a caixa
 * verde quando o recibo é mais recente do que o início do envio. Sem recibo
 * novo, o cartão diz que o envio terminou sem confirmação — não inventa
 * sucesso.
 *
 * É memória do processo (não vai para o disco): um reinício apaga o recibo e
 * volta a exigir um envio aceite antes de afirmar que está tudo na Base
 * Oficial.
 */
export type ReciboDeAceite = {
  /** Chaves aceites pela nuvem no último envio que subiu alguma coisa. */
  aceitos: number;
  /** Instante (ms) em que a nuvem aceitou. */
  em: number;
};

const semRecibo: ReciboDeAceite = { aceitos: 0, em: 0 };

let ultimo: ReciboDeAceite = semRecibo;

/** Regista a aceitação de chaves. Zero aceites não vale como recibo. */
export const registrarAceiteNaNuvem = (aceitos: number): void => {
  if (!Number.isFinite(aceitos) || aceitos <= 0) return;
  ultimo = { aceitos, em: Date.now() };
};

/** Lê o último recibo (cópia: o chamador não altera o estado do módulo). */
export const lerUltimoAceiteNaNuvem = (): ReciboDeAceite => ({ ...ultimo });

/** Só para testes: esquece o recibo entre cenários. */
export const reiniciarReciboDeAceite = (): void => {
  ultimo = semRecibo;
};
