/**
 * Leitura da base local para a Consulta, quando o array recebido por prop vem
 * vazio (arranque, unidade acabada de escolher).
 *
 * Passa pelo ponto único de leitura (`toReactAsset`): antes esta consulta
 * devolvia a linha crua do Dexie e os valores derivados — como a lista de
 * contas a escolher no filtro — ficavam vazios com o canónico `contacontabil`
 * preenchido na base.
 */
import { db } from './sqliteService';
import { toReactAsset } from './localDbService';
import type { Asset } from '../types';

export const carregarAtivosDaBaseLocal = async (
  tenantid: string,
  filial: string
): Promise<Asset[]> => {
  const rows = await db.ativos.where('[tenantid+filial]').equals([tenantid, filial]).toArray();
  return rows.map(row => toReactAsset(row));
};
