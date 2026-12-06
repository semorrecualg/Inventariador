// @vitest-environment jsdom
// origemConferenciaPersistida.test.ts — a origem sobrevive ao lote e à nuvem
//
// O mapeamento do lote (`mapAssetToDexie`) não gravava `_origemConferencia` e o
// `bulkPut` substitui o registo inteiro: o carimbo desaparecia no primeiro
// save/pull e o filtro do mapa contava todos os inventariados como INVENTÁRIO.
// Estas provas fixam as três pontes:
//  1. a linha que chega COM origem grava-a no aparelho;
//  2. a linha que chega SEM origem (pull de base antiga) não apaga a gravada;
//  3. `origem_conferencia` da nuvem chega a `_origemConferencia` pela linha.
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { mapCloudAssetRow } from '../services/supabaseService';
import { db, sqliteService } from '../services/sqliteService';

const KEY = '001288';
const TENANT = 'CICOPAL';

const baseRow = (extra: Record<string, unknown> = {}) => ({
  id: KEY,
  primarykey: KEY,
  tenantid: TENANT,
  filial: '010101 CICOPAL GO',
  status: 'CONFERIDO',
  etiqueta: 'ETQ-1',
  qt: 1,
  descricaodoativo: 'ATIVO',
  endereco: 'ALMOX CENTRAL',
  _conferido: 1,
  ...extra
});

describe('origem da conferência — persistência', () => {
  beforeEach(async () => {
    await db.local_assets.clear();
    await db.ativos.clear();
  });

  it('grava a origem que chegou no lote (nos dois espelhos)', async () => {
    await sqliteService.bulkInsertAssetsOfflineFirst([
      baseRow({ _origemConferencia: '600', _origemTransacao: '600' })
    ]);

    const row = await db.local_assets.get([TENANT, KEY]);
    expect(row?._origemConferencia).toBe('600');
    expect(row?._origemTransacao).toBe('600');
    const espelho = await db.ativos.get([TENANT, KEY]);
    expect(espelho?._origemConferencia).toBe('600');
  });

  it('o pull de uma base sem a coluna não apaga a origem do aparelho', async () => {
    await sqliteService.bulkInsertAssetsOfflineFirst([
      baseRow({ _origemConferencia: '600' })
    ]);
    await sqliteService.bulkInsertAssetsOfflineFirst([baseRow()]);

    const row = await db.local_assets.get([TENANT, KEY]);
    expect(row?._origemConferencia).toBe('600');
  });

  it('`origem_conferencia` da nuvem chega a `_origemConferencia`', async () => {
    const asset = mapCloudAssetRow({
      id: KEY,
      primarykey: KEY,
      tenantid: TENANT,
      filial: '010101 CICOPAL GO',
      conferido: true,
      origem_conferencia: '400'
    });

    expect(asset._origemConferencia).toBe('400');
    await sqliteService.bulkInsertAssetsOfflineFirst(
      [asset as unknown as Record<string, unknown>],
      undefined,
      { markSynced: true }
    );
    const row = await db.local_assets.get([TENANT, KEY]);
    expect(row?._origemConferencia).toBe('400');
  });
});
