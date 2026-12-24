// ============================================================================
// exclusaoLocal.test.ts — a exclusão definitiva apaga também o disco
//
// A Nuvem aceitava o `delete` e o ativo saía do ecrã, mas as cópias Dexie
// (`local_assets`/`ativos`) ficavam. Ao reiniciar, o ativo voltava — e ainda com
// `_is_synced = 0` e uma entrada em `sync_outbox`, a pedir subida outra vez.
// Aqui prova-se a remoção local, por `primarykey` e por contrato, sem tocar nos
// ativos das outras unidades.
// ============================================================================
import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach } from 'vitest';

import { db, sqliteService } from '../services/sqliteService';

const TENANT = 'CICOPAL';
const PK = 'PK-1';

const linha = (over: Record<string, unknown> = {}) =>
  ({
    id: PK,
    tenantid: TENANT,
    primarykey: PK,
    filial: 'UNIT1',
    _is_synced: 0,
    _is_deleted: 0,
    ...over
  }) as never;

const outbox = (over: Record<string, unknown> = {}) =>
  ({
    key: `${TENANT}|${PK}`,
    primarykey: PK,
    tenantid: TENANT,
    status: 'PENDENTE',
    next_attempt_at: 0,
    attempts: 0,
    ...over
  }) as never;

beforeEach(async () => {
  await db.ativos.clear();
  await db.local_assets.clear();
  await db.sync_outbox.clear();
});

const restam = async (): Promise<number> =>
  (await db.ativos.where('primarykey').equals(PK).count()) +
  (await db.local_assets.where('primarykey').equals(PK).count());

describe('deleteLocalAssetByPrimaryKey — a exclusão definitiva sai do disco', () => {
  it('remove o ativo das duas tabelas espelhadas e a pendência da outbox', async () => {
    await db.ativos.put(linha());
    await db.local_assets.put(linha());
    await db.sync_outbox.put(outbox());

    const removidos = await sqliteService.deleteLocalAssetByPrimaryKey(PK, TENANT);

    expect(removidos).toBe(1);
    expect(await restam()).toBe(0);
    expect(await db.sync_outbox.count()).toBe(0);
  });

  it('não toca no mesmo ativo de outro contrato', async () => {
    await db.local_assets.put(linha());
    await db.local_assets.put(linha({ tenantid: 'OUTRO', filial: 'UNIT1' }));
    await db.sync_outbox.put(outbox({ key: 'OUTRO|PK-1', tenantid: 'OUTRO' }));

    await sqliteService.deleteLocalAssetByPrimaryKey(PK, TENANT);

    expect(await db.local_assets.where('primarykey').equals(PK).count()).toBe(1);
    expect((await db.local_assets.toArray())[0].tenantid).toBe('OUTRO');
    expect(await db.sync_outbox.count()).toBe(1);
  });

  it('não toca nos outros ativos da mesma unidade', async () => {
    await db.ativos.put(linha());
    await db.ativos.put(linha({ id: 'PK-2', primarykey: 'PK-2' }));

    await sqliteService.deleteLocalAssetByPrimaryKey(PK, TENANT);

    expect(await db.ativos.count()).toBe(1);
    expect(await db.ativos.where('primarykey').equals('PK-2').count()).toBe(1);
  });

  it('sem chave não faz nada e não estoura', async () => {
    await db.ativos.put(linha());

    await expect(sqliteService.deleteLocalAssetByPrimaryKey('   ', TENANT)).resolves.toBe(0);
    expect(await db.ativos.count()).toBe(1);
  });

  it('a segunda chamada é um no-op (idempotente)', async () => {
    await db.ativos.put(linha());

    await expect(sqliteService.deleteLocalAssetByPrimaryKey(PK, TENANT)).resolves.toBe(1);
    await expect(sqliteService.deleteLocalAssetByPrimaryKey(PK, TENANT)).resolves.toBe(0);
  });
});
