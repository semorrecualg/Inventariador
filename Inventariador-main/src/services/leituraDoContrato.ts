/**
 * LEITURA DAS LINHAS DE UM CONTRATO PELO ÍNDICE `[tenantid+filial]`.
 *
 * As pantalhas liam `db.ativos.toArray()` / `db.local_assets.toArray()` e
 * escolhiam a unidade em memória. Aqui a leitura desce ao disco: só descem as
 * linhas do contrato — e as linhas SEM contrato (`tenantid` vazio), que são a
 * carga antiga e continuam a aparecer. Nenhuma chave muda e nada é reescrito.
 *
 * As duas faixas usam o mesmo truque do `localDbService`: a filial vazia no
 * início e `\uffff` no fim cobrem qualquer filial gravada. A chave do mapa é
 * `[tenantid+primarykey]`, por isso a mesma linha em duas grafias conta uma vez.
 */
export interface TabelaPorContrato<T> {
  where: (index: string) => {
    between: (limiteInferior: unknown, limiteSuperior: unknown) => { toArray: () => Promise<T[]> };
  };
}

/** Teto da faixa de filiais no índice (`\uffff` fica acima de qualquer texto). */
const FIM_DAS_FILIAIS = '\uffff';

/** Chave estável de uma linha: `TENANT|PRIMARYKEY` (UPPER/trim no contrato). */
export const chaveDoContrato = (linha: {
  tenantid?: unknown;
  primarykey?: unknown;
  id?: unknown;
}): string =>
  `${String(linha.tenantid || '').trim().toUpperCase()}|${String(linha.primarykey || linha.id || '')}`;

/**
 * Linhas do contrato + linhas sem contrato (carga antiga), sem repetições.
 *
 * Sem contrato resolvido devolve só as linhas sem contrato: quem chama decide
 * se, nesse caso, quer ler a tabela inteira (`tenantid` desconhecido não é
 * motivo para esconder dados).
 */
export async function linhasDoContrato<T extends { tenantid?: unknown; primarykey?: unknown; id?: unknown }>(
  tabela: TabelaPorContrato<T>,
  tenantid?: string | null
): Promise<T[]> {
  const contrato = String(tenantid || '').trim().toUpperCase();
  const faixas = contrato ? [contrato, ''] : [''];

  const porChave = new Map<string, T>();
  for (const faixa of faixas) {
    const linhas = await tabela
      .where('[tenantid+filial]')
      .between([faixa, ''], [faixa, FIM_DAS_FILIAIS])
      .toArray();
    for (const linha of linhas) {
      const chave = chaveDoContrato(linha);
      if (!porChave.has(chave)) porChave.set(chave, linha);
    }
  }
  return Array.from(porChave.values());
}
