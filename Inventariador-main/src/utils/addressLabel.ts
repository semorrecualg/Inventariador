/**
 * RÓTULO DO ENDEREÇO FÍSICO EM PARTES
 * ============================================================================
 * O endereço que vem do Excel é uma hierarquia inteira numa só string:
 *
 *   `151100 PRODUCAO - PV1 MILHO - ENVASAMENTO`
 *   `151100 PRODUCAO - PV1 MILHO - PREPARACAO DE SEMENTES`
 *   `151180 PRODUCAO - PV1 MILHO - ENVASAMENTO DE GRAOS`
 *
 * No cartão do ecrã a string era cortada no fim (`truncate`), ou seja perdia-se
 * exactamente o nível que DISTINGUE as localidades — e ficavam todas a ler
 * «151100 PRODUCAO - PV1 MILHO - ENVAS…». O auditor tinha de abrir às cegas e
 * voltar atrás para descobrir qual era a dele.
 *
 * A leitura operacional é ao contrário: o código serve para ordenar/identificar,
 * o último nível é o que se procura a pé, e a hierarquia do meio é contexto. Por
 * isso a divisão é feita aqui, num só sítio, e não com `substring` na UI.
 */

export type AddressLabelParts = {
  /** Prefixo numérico do endereço (`151100`), quando existe. */
  code: string | null;
  /** Níveis do meio, na ordem do endereço e sem o código (`['PRODUCAO', 'PV1 MILHO']`). */
  path: string[];
  /** Último nível — o que distingue duas localidades da mesma hierarquia. */
  leaf: string;
};

/**
 * Separador de níveis: hífen/travessão **com espaços dos dois lados**. Sem essa
 * exigência, um nome com hífen colado (`ALMOXARIFADO CENTRAL-2`,
 * `RE-ADOTADO`) era partido a meio e o nível final saía truncado.
 */
const SEPARADOR_DE_NIVEL = /\s+[-–—]\s+/;

/** O código é o prefixo numérico do endereço, com pelo menos dois dígitos. */
const CODIGO_NO_INICIO = /^(\d{2,})\s+(.+)$/;

/**
 * Divide o `displayName` de uma localidade em código + hierarquia + nível final.
 * Nunca devolve `leaf` vazio para um rótulo não vazio: um endereço que seja só
 * o código continua legível.
 */
export const separarRotuloDeEndereco = (displayName: unknown): AddressLabelParts => {
  const bruto = String(displayName ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!bruto) return { code: null, path: [], leaf: '' };

  const comCodigo = bruto.match(CODIGO_NO_INICIO);
  const code = comCodigo ? comCodigo[1] : null;
  const resto = comCodigo ? comCodigo[2].trim() : bruto;

  const niveis = resto
    .split(SEPARADOR_DE_NIVEL)
    .map((nivel) => nivel.trim())
    .filter(Boolean);

  if (niveis.length <= 1) {
    return { code, path: [], leaf: niveis[0] || bruto };
  }

  return {
    code,
    path: niveis.slice(0, -1),
    leaf: niveis[niveis.length - 1]
  };
};
