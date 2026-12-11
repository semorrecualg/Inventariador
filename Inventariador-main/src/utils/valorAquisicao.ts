/**
 * VALOR DE AQUISIÇÃO — leitura única.
 *
 * O mesmo campo chega de três sítios: a coluna numérica `vlraquisic`, a grafia
 * do contrato (`VLRAQUISIC`) e o texto literal da planilha (`_sourceRow`).
 * Cada ecrã lia uma delas, por isso uma linha importada com a célula em texto
 * (`1.234,56`) aparecia como `R$ 0,00` na ficha e nos relatórios.
 *
 * `parseValorAquisicao` aceita número, `1.234,56`, `R$ 1.234,56`, `1234.56` e
 * `1234,56`. `valorDeAquisicao` procura pela ordem: coluna numérica, grafia
 * canónica, grafia UPPER e, por fim, o texto literal da linha importada.
 */

/** Converte o valor de aquisição em número; `null` quando não há número. */
export const parseValorAquisicao = (raw: unknown): number | null => {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;

  const texto = String(raw).trim();
  if (!texto) return null;

  const limpo = texto.replace(/[R$\s]/gi, '');
  if (!/^[+-]?[\d.,]+$/.test(limpo)) return null;

  const temVirgula = limpo.includes(',');
  const temPonto = limpo.includes('.');
  let normalizado: string;

  if (temVirgula && temPonto) {
    // O separador que aparece por último é o decimal.
    normalizado = limpo.lastIndexOf(',') > limpo.lastIndexOf('.')
      ? limpo.replace(/\./g, '').replace(',', '.')
      : limpo.replace(/,/g, '');
  } else if (temVirgula) {
    normalizado = limpo.replace(',', '.');
  } else if (/^[+-]?\d{1,3}(\.\d{3})+$/.test(limpo)) {
    // `1.234` no padrão da planilha é mil duzentos e trinta e quatro.
    normalizado = limpo.replace(/\./g, '');
  } else {
    normalizado = limpo;
  }

  const valor = Number.parseFloat(normalizado);
  return Number.isFinite(valor) ? valor : null;
};

/**
 * Valor de aquisição efetivo do ativo. A coluna numérica manda; quando ela está
 * ausente ou a zero, o texto literal da planilha responde.
 */
export const valorDeAquisicao = (asset: unknown): number => {
  if (!asset || typeof asset !== 'object') return 0;
  const registo = asset as Record<string, unknown>;

  const candidatos: unknown[] = [registo._valor_aquisicao, registo.vlraquisic, registo.VLRAQUISIC];

  const linha = registo._sourceRow;
  if (linha && typeof linha === 'object') {
    const origem = linha as Record<string, unknown>;
    candidatos.push(origem.vlraquisic, origem.VLRAQUISIC, origem.VLR_AQUISIC, origem.VALOR);
  }

  for (const candidato of candidatos) {
    const valor = parseValorAquisicao(candidato);
    if (valor !== null && valor > 0) return valor;
  }
  return 0;
};
