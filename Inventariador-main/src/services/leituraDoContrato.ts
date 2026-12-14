/**
 * LEITURA DAS LINHAS DE UM CONTRATO PELA CHAVE PRIMÁRIA `[tenantid+primarykey]`.
 *
 * As pantalhas liam `db.ativos.toArray()` / `db.local_assets.toArray()` e
 * escolhiam a unidade em memória. Aqui a leitura desce ao disco: só descem as
 * linhas do contrato — e as linhas SEM contrato (`tenantid` vazio), que são a
 * carga antiga e continuam a aparecer. Nenhuma chave muda e nada é reescrito.
 *
 * PORQUE NÃO `[tenantid+filial]`: uma linha gravada sem `filial` (carga antiga,
 * ou um JSON com a coluna em falta) não entra nesse índice — a chave do índice
 * fica incompleta e a Dexie salta a linha. A leitura por filial escondia-a; o
 * `toArray()` anterior mostrava-a. A chave primária não tem esse furo: o
 * contrato e a chave são os dois lados da PK, por isso toda a linha gravada
 * entra na faixa, com ou sem filial.
 *
 * A faixa usa `Dexie.minKey`/`Dexie.maxKey`, que cobrem qualquer chave de
 * `primarykey` (texto, número, data). Assim a `primarykey` numérica não fica de
 * fora, como ficaria numa faixa de `''` a `'\uffff'`. A chave do mapa é
 * `[tenantid+primarykey]`, por isso a mesma linha em duas grafias conta uma vez.
 */
import Dexie from 'dexie';

export interface TabelaPorContrato<T> {
  where: (index: string) => {
    between: (limiteInferior: unknown, limiteSuperior: unknown) => { toArray: () => Promise<T[]> };
  };
}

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
      .where('[tenantid+primarykey]')
      .between([faixa, Dexie.minKey], [faixa, Dexie.maxKey])
      .toArray();
    for (const linha of linhas) {
      const chave = chaveDoContrato(linha);
      if (!porChave.has(chave)) porChave.set(chave, linha);
    }
  }
  return Array.from(porChave.values());
}
