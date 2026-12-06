// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { db, sqliteService, TENANT_CASE_MARKER, type DexieAsset } from '../services/sqliteService';
import { verifyAndRestorePhysicalBackup } from '../services/DatabaseLoaderService';

// Backup físico: o conteúdo lido do "dispositivo" é controlado pelo teste.
const physicalBackup = vi.hoisted(() => ({ data: '' }));
vi.mock('@capacitor/filesystem', () => ({
  Filesystem: { readFile: vi.fn(async () => ({ data: physicalBackup.data })) },
  Directory: { Documents: 'DOCUMENTS' },
  Encoding: { UTF8: 'utf8' }
}));
// Sem trilha de diretório: só o caminho de Documentos responde.
vi.mock('../services/directoryTrailService', () => ({
  readFileOnTrail: vi.fn(async () => null)
}));

const row = (primarykey: string): DexieAsset =>
  ({ id: primarykey, primarykey, tenantid: 'CICOPAL', etiqueta: primarykey } as unknown as DexieAsset);

describe('arranque: backup físico vazio não esvazia a base local', () => {
  beforeEach(async () => {
    await db.local_assets.clear();
    await db.ativos.clear();
    await db.SYSTEM_CONTEXT.clear();
    // Base já migrada: o marcador presente prova que o restauro nem chegou a
    // invalidar caches (ou seja, não escreveu nada).
    await sqliteService.migrateLegacyTenantids();
  });

  it('preserva a base local quando o backup é uma lista vazia', async () => {
    await db.local_assets.bulkPut([row('a'), row('b')]);
    physicalBackup.data = '[]';

    await expect(verifyAndRestorePhysicalBackup()).resolves.toBe(false);

    await expect(db.local_assets.count()).resolves.toBe(2);
    await expect(db.SYSTEM_CONTEXT.get(TENANT_CASE_MARKER)).resolves.toBeTruthy();
    await expect(sqliteService.countAssetMirrors('CICOPAL')).resolves.toMatchObject({
      local_assets: 2
    });
  });

  it('preserva a base local quando o backup não é uma lista', async () => {
    await db.local_assets.bulkPut([row('a')]);
    physicalBackup.data = JSON.stringify({ assets: [] });

    await expect(verifyAndRestorePhysicalBackup()).resolves.toBe(false);

    await expect(db.local_assets.count()).resolves.toBe(1);
    await expect(db.SYSTEM_CONTEXT.get(TENANT_CASE_MARKER)).resolves.toBeTruthy();
  });

  it('continua a restaurar um backup com ativos', async () => {
    await db.local_assets.bulkPut([row('a')]);
    physicalBackup.data = JSON.stringify([row('x'), row('y'), row('z')]);

    await expect(verifyAndRestorePhysicalBackup()).resolves.toBe(true);

    await expect(db.local_assets.count()).resolves.toBe(3);
    await expect(db.local_assets.get(['CICOPAL', 'x'])).resolves.toBeDefined();
  });
});
