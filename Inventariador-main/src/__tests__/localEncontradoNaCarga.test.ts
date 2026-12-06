// @vitest-environment jsdom
// localEncontradoNaCarga.test.ts — «LOCAL ONDE FOI ENCONTRADO» (`_localMaster`)
//
// O mapeamento do lote (`mapAssetToDexie`) não gravava `_localMaster`, e o
// `bulkPut` de qualquer carga (pull, restauro, saveInventory, lote) substitui
// o registo inteiro: todos os ativos conferidos ficavam sem local, com o GPS e a
// conferência intactos. Estas provas fixam as três regras:
//  1. a linha que chega COM local grava-o no aparelho;
//  2. a linha que chega SEM local não apaga o local já gravado;
//  3. o lote (`localDoLote`) nunca troca o local gravado pelo endereço da base.
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { localDoLote } from '../utils/assetAddress';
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
  ...extra
});

describe('localDoLote — o lote não apaga o local encontrado', () => {
  it('o local do inventário aberto manda', () => {
    expect(
      localDoLote({ _localMaster: 'CORREDOR A', endereco: 'ALMOX' }, 'CORREDOR B')
    ).toBe('CORREDOR B');
  });

  it('sem inventário vale o local enviado pelo chamador', () => {
    expect(
      localDoLote({ _localMaster: 'CORREDOR A', endereco: 'ALMOX' }, '', 'CORREDOR C')
    ).toBe('CORREDOR C');
  });

  it('sem inventário nem atribuído mantém o local já gravado (não usa o endereço da base)', () => {
    expect(
      localDoLote({ _localMaster: 'CORREDOR A', endereco: 'ALMOX CENTRAL' }, '', '')
    ).toBe('CORREDOR A');
    expect(
      localDoLote({ _localMaster: 'CORREDOR A', endereco: 'ALMOX CENTRAL' }, undefined, undefined)
    ).toBe('CORREDOR A');
  });

  it('só sem local nenhum vale o endereço da base', () => {
    expect(localDoLote({ endereco: 'ALMOX CENTRAL' })).toBe('ALMOX CENTRAL');
    expect(localDoLote({ _localMaster: '   ', endereco: 'ALMOX CENTRAL' }, '  ')).toBe('ALMOX CENTRAL');
    expect(localDoLote({})).toBe('');
  });
});

describe('carga da base — o local encontrado fica no aparelho', () => {
  beforeEach(async () => {
    await db.local_assets.clear();
    await db.ativos.clear();
  });

  it('grava o `_localMaster` que veio na linha da carga', async () => {
    await sqliteService.bulkInsertAssetsOfflineFirst([
      baseRow({ _localMaster: '  CORREDOR B  ' })
    ]);

    const row = await db.local_assets.get([TENANT, KEY]);
    expect(row?._localMaster).toBe('CORREDOR B');
    const espelho = await db.ativos.get([TENANT, KEY]);
    expect(espelho?._localMaster).toBe('CORREDOR B');
  });

  it('o pull (`markSynced`) traz `local_master` da nuvem para `_localMaster`', async () => {
    const asset = mapCloudAssetRow(baseRow({ local_master: 'GALPAO 3' }));
    await sqliteService.bulkInsertAssetsOfflineFirst(
      [asset as unknown as Record<string, unknown>],
      undefined,
      { markSynced: true }
    );

    const row = await db.local_assets.get([TENANT, KEY]);
    expect(row?._localMaster).toBe('GALPAO 3');
    expect(row?._is_synced).toBe(1);
  });

  it('a linha que chega SEM local não apaga o local já gravado', async () => {
    await sqliteService.bulkInsertAssetsOfflineFirst([baseRow({ _localMaster: 'CORREDOR B' })]);
    await sqliteService.bulkInsertAssetsOfflineFirst([baseRow()]);

    const row = await db.local_assets.get([TENANT, KEY]);
    expect(row?._localMaster).toBe('CORREDOR B');
    expect(row?.endereco).toBe('ALMOX CENTRAL');
  });

  it('a linha que chega com local novo substitui o anterior', async () => {
    await sqliteService.bulkInsertAssetsOfflineFirst([baseRow({ _localMaster: 'CORREDOR B' })]);
    await sqliteService.bulkInsertAssetsOfflineFirst([baseRow({ _localMaster: 'CORREDOR C' })]);

    const row = await db.local_assets.get([TENANT, KEY]);
    expect(row?._localMaster).toBe('CORREDOR C');
  });
});
