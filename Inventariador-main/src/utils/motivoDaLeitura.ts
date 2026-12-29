// src/utils/motivoDaLeitura.ts
// Porque é que a última leitura não entrou na base, em palavras simples.
//
// Só os descartes que mostram o cartão âmbar (`false`) precisam de motivo.
// Quem recusa (o inventário) escreve-o; quem mostra o cartão (os dois
// leitores) lê-o. Um só sítio, para os dois leitores dizerem o mesmo.

/** Um painel do inventário está aberto por cima do leitor. */
export const MOTIVO_PAINEL_ABERTO =
  'Há um painel aberto sobre o leitor. Feche-o e repita a gravação.';

/** A mesma etiqueta foi lida há menos de dois segundos. */
export const MOTIVO_LEITURA_REPETIDA =
  'A mesma etiqueta foi lida há instantes. Aguarde dois segundos e repita.';

/** A ficha de confirmação abriu e espera o toque do operador. */
export const MOTIVO_FICHA_ABERTA =
  'A ficha de confirmação está aberta. Confirme nela.';

/**
 * A câmara parou sozinha por calor (48 °C). Ela volta sozinha abaixo dos 45 °C:
 * o operador não a abre, espera. O texto repete a palavra do aviso vermelho que
 * está no ecrã («Resfriamento Necessário») para não haver duas explicações.
 */
export const MOTIVO_LEITOR_PARADO =
  'A câmara parou por calor. Aguarde o aviso «Resfriamento Necessário» sair e repita.';

/** A base recusou e não disse porquê: o cartão diz o que fazer a seguir. */
export const MOTIVO_RECUSA =
  'A base não gravou esta leitura. Repita a leitura ou toque em «Repetir gravação».';

/** A base devolveu a leitura sem gravar nada (saída cedo do consumidor). */
export const MOTIVO_SEM_GRAVACAO =
  'Código lido sem gravação. Toque em «Repetir gravação» ou aponte de novo.';

/** Nada foi dito sobre a recusa: o texto antigo, sem prometer o que não se sabe. */
export const MOTIVO_TEXTO_FIXO =
  'A gravação não chegou a ser tentada. Aponte de novo para reler.';

let ultimoMotivo: string | null = null;

/** O inventário diz porque não gravou. */
export const registarMotivoDaLeitura = (motivo: string) => {
  ultimoMotivo = motivo;
};

/** O leitor lê o motivo da última recusa, ou `null` se não houver nenhum. */
export const motivoDaUltimaLeitura = () => ultimoMotivo;

/**
 * Texto do cartão para uma leitura sem gravação: o motivo escrito por quem
 * recusou (ou o genérico da base) numa recusa, o texto de leitura sem gravação
 * quando nada foi dito.
 */
export const motivoDaNaoGravacao = (desfecho: 'refused' | 'unsaved'): string =>
  desfecho === 'refused' ? (ultimoMotivo ?? MOTIVO_RECUSA) : MOTIVO_SEM_GRAVACAO;

/**
 * Um teste ou uma sessão nova não herdam o motivo da leitura anterior. O
 * `handleScan` do inventário também a chama no princípio de cada leitura: o
 * cartão nunca mostra a razão de uma leitura que já passou.
 */
export const limparMotivoDaLeitura = () => {
  ultimoMotivo = null;
};
