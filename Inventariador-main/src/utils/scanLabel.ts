// src/utils/scanLabel.ts
// Etapa 7 da agenda do leitor — a etiqueta normalizada é o que compara duas
// leituras entre si.
//
// O guarda de repetição comparava o texto cru: o mesmo código lido com um
// espaço a mais, ou com o QR a alternar maiúsculas, passava como leitura nova e
// apitava outra vez. A comparação passa a ser sobre a etiqueta normalizada. O
// texto entregue ao `onScan` fica como veio: normalizar é só para comparar.

/** Etiqueta de comparação: sem espaços nas pontas, um só espaço dentro, maiúsculas. */
export const normalizeScanLabel = (texto: string): string =>
  texto.trim().replace(/\s+/g, ' ').toUpperCase();

/** Duas leituras são a mesma etiqueta quando coincidem depois de normalizadas. */
export const isSameScanLabel = (a: string, b: string): boolean =>
  normalizeScanLabel(a) === normalizeScanLabel(b);
