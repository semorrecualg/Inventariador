// src/utils/motivoDaLeitura.ts
// Porque é que a última leitura não entrou na base, em palavras simples.
//
// O leitor recebia um `false` sem motivo e o botão «Repetir gravação» dizia
// sempre «A gravação não chegou a ser tentada». O operador tocava e não sabia
// se o painel estava aberto, se a etiqueta tinha sido lida agora mesmo ou se a
// leitura anterior ainda estava a gravar.
//
// Quem recusa (o inventário) escreve aqui o motivo. Quem mostra o cartão (o
// leitor) lê o último motivo. É um só sítio, para os dois leitores — o web e o
// nativo — dizerem o mesmo.

/** Um painel do inventário está aberto por cima do leitor. */
export const MOTIVO_PAINEL_ABERTO =
  'Há um painel aberto sobre o leitor. Feche-o e repita a gravação.';

/** A mesma etiqueta foi lida há menos de dois segundos. */
export const MOTIVO_LEITURA_REPETIDA =
  'A mesma etiqueta foi lida há instantes. Aguarde dois segundos e repita.';

/** A gravação da leitura anterior ainda não terminou. */
export const MOTIVO_GRAVACAO_EM_CURSO =
  'A leitura anterior ainda está a ser gravada. Aguarde e repita.';

/** Sem área escolhida, o inventário não grava. */
export const MOTIVO_SEM_AREA =
  'Escolha a área do inventário. Sem área, nada é gravado.';

/** O leitor está parado (ex.: câmara parada por temperatura alta). */
export const MOTIVO_LEITOR_PARADO = 'O leitor está parado. Abra a câmara e repita.';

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

/** Um teste ou uma sessão nova não herdam o motivo da leitura anterior. */
export const limparMotivoDaLeitura = () => {
  ultimoMotivo = null;
};
