// @vitest-environment jsdom
// ============================================================================
// localDbPendencia.test.ts — as edições locais nascem pendentes de nuvem.
//
//   · `put` no buffer marca `_is_synced: 0` logo no `put` e mantém a data que
//     o chamador trouxe em `_lastUpdated` (sem data, usa agora);
//   · `update` marca a mesma pendência nas duas tabelas vivas, com a mesma
//     regra de data.
// ============================================================================
import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach } from 'vitest';
import { db } from '../services/sqliteService';
import type { DexieAsset } from '../services/sqliteService';
import { localDb } from '../services/localDbService';
import type { Asset } from '../types';

const TENANT = 'CICOPAL';
const PK = 'PK-1';
const DATA_CHAMADOR = '2026-01-01T00:00:00.000Z';

const base = (over: Record<string, unknown> = {}) =>
  ({
    id: PK,
    tenantid: TENANT,
    filial: 'UNIT1',
    primarykey: PK,
    etiqueta: 'ETQ-1',
    status: 'Em uso',
    descricaodoativo: 'NIVELADOR DOCA',
    vlraquisic: 6542.64,
    _is_synced: 1,
    _is_deleted: 0,
    ...over
  }) as unknown as Asset;

const limparBase = async (): Promise<void> => {
  await db.local_assets.clear();
  await db.ativos.clear();
  await db.audit_logs.clear();
};

const semear = async (): Promise<void> => {
  const row = base() as never;
  await db.ativos.put(row);
  await db.local_assets.put(row);
};

const guardado = async (): Promise<DexieAsset> =>
  (await db.ativos.where('primarykey').equals(PK).first()) as DexieAsset;

const ultimaAlteracao = (row: DexieAsset): unknown =>
  (row as unknown as Record<string, unknown>)._lastUpdated;

describe('localDbService — edições locais marcadas como pendentes', () => {
  beforeEach(limparBase);

  it('o put no buffer guarda a data do chamador e marca pendência', async () => {
    await semear();

    await localDb.assets.put(
      base({ descricaodoativo: 'EDITADO', _is_synced: 1, _lastUpdated: DATA_CHAMADOR })
    );

    const emBuffer = localDb.assets._mutationBuffer[localDb.assets._mutationBuffer.length - 1]
      ?.asset as unknown as Record<string, unknown>;
    expect(Number(emBuffer._is_synced)).toBe(0);
    expect(emBuffer._lastUpdated).toBe(DATA_CHAMADOR);

    await localDb.assets.flush();
    const linha = await guardado();
    expect(linha.descricaodoativo).toBe('EDITADO');
    expect(Number(linha._is_synced)).toBe(0);
    expect(ultimaAlteracao(linha)).toBe(DATA_CHAMADOR);
  });

  it('o put sem data do chamador usa agora', async () => {
    await semear();

    const antes = Date.now();
    await localDb.assets.put(base({ descricaodoativo: 'SEM DATA', _is_synced: 1 }));
    const depois = Date.now();

    const emBuffer = localDb.assets._mutationBuffer[localDb.assets._mutationBuffer.length - 1]
      ?.asset as unknown as Record<string, unknown>;
    const data = Date.parse(String(emBuffer._lastUpdated));
    expect(Number(emBuffer._is_synced)).toBe(0);
    expect(data).toBeGreaterThanOrEqual(antes);
    expect(data).toBeLessThanOrEqual(depois);

    await localDb.assets.flush();
  });

  it('o update marca pendência de nuvem nas duas tabelas', async () => {
    await semear();

    const antes = Date.now();
    await localDb.assets.update(PK, { tenantid: TENANT, status: 'CONFERIDO' });
    const depois = Date.now();

    const linha = await guardado();
    expect(linha.status).toBe('CONFERIDO');
    expect(Number(linha._is_synced)).toBe(0);
    const data = Date.parse(String(ultimaAlteracao(linha)));
    expect(data).toBeGreaterThanOrEqual(antes);
    expect(data).toBeLessThanOrEqual(depois);

    const espelho = (await db.local_assets.where('primarykey').equals(PK).first()) as DexieAsset;
    expect(Number(espelho._is_synced)).toBe(0);
    expect(ultimaAlteracao(espelho)).toBe(ultimaAlteracao(linha));
  });

  it('o update mantém a data que o chamador trouxe em _lastUpdated', async () => {
    await semear();

    await localDb.assets.update(PK, {
      tenantid: TENANT,
      status: 'CONFERIDO',
      _is_synced: 1,
      _lastUpdated: DATA_CHAMADOR
    });

    const linha = await guardado();
    expect(linha.status).toBe('CONFERIDO');
    expect(Number(linha._is_synced)).toBe(0);
    expect(ultimaAlteracao(linha)).toBe(DATA_CHAMADOR);
  });
});
