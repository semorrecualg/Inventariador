// @vitest-environment jsdom
// ============================================================================
// migracaoFilaContaFiscal.test.ts — reparação única da fila da conta 131105001.
//
// A regra fiscal antiga punha `_is_synced = 1` sem enviar. Depois de o envio
// deixar de ter a exceção, esses registos continuavam fora da fila para
// sempre. A v12 repõe-nos como pendentes nos dois espelhos, uma só vez, sem
// tocar em ativos de outras contas, em pendentes nem em apagados.
//
// O teste NÃO reimplementa a migração: declara a v11 e chama
// `registarReparacaoDaFilaContaFiscal`, a mesma função que o construtor de
// `InventoryDexieDatabase` usa.
// ============================================================================
import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  registarReparacaoDaFilaContaFiscal,
  repararFilaDaContaFiscal
} from '../services/migrationFilaContaFiscal';

const NOME = 'InventoryLocalStore_v12_prova';

const linha = (primarykey: string, over: Record<string, unknown> = {}) =>
  ({
    tenantid: 'CICOPAL',
    primarykey,
    id: primarykey,
    filial: '010101 CICOPAL GO',
    etiqueta: `TAG-${primarykey}`,
    contacontabil: '131105001',
    _is_synced: 1,
    _is_deleted: 0,
    ...over
  }) as Record<string, unknown>;

const STORES_V11 = {
  local_assets: '[tenantid+primarykey], primarykey, filial, _is_synced, [tenantid+filial]',
  ativos: '[tenantid+primarykey], primarykey, filial, _is_synced, [tenantid+filial]',
  sync_outbox: 'key, primarykey, tenantid, status, next_attempt_at'
};

/** Envelope de recusa tal como `marcarFalhasOutbox` o grava. */
const recuo = (primarykey: string, over: Record<string, unknown> = {}) => ({
  key: `CICOPAL|${primarykey}`,
  primarykey,
  tenantid: 'CICOPAL',
  op: 'UPSERT',
  status: 'FALHA',
  attempts: 3,
  next_attempt_at: Date.now() + 30 * 60_000,
  created_at: '2026-11-20T09:00:00.000Z',
  updated_at: '2026-11-20T09:00:00.000Z',
  last_error: 'new row violates row-level security policy',
  ...over
});

/** Base na versão anterior, como um aparelho que acabou de receber a app nova. */
const abrirV11 = () => {
  const d = new Dexie(NOME);
  d.version(11).stores(STORES_V11);
  return d;
};

/** A MESMA declaração da v12 da produção. */
const criarV12 = () => {
  const d = new Dexie(NOME);
  d.version(11).stores(STORES_V11);
  registarReparacaoDaFilaContaFiscal(d);
  return d;
};

describe('v12 — ativos da conta 131105001 voltam à fila de envio', () => {
  beforeEach(async () => {
    await Dexie.delete(NOME);
  });

  afterEach(async () => {
    await Dexie.delete(NOME);
  });

  it('carimbo «sincronizado sem envio» passa a pendente nos dois espelhos, sem recusa nem recuo', async () => {
    const v11 = abrirV11();
    await v11.open();
    const recusado = {
      _lastUpdated: '2026-11-20T09:00:00.000Z',
      _syncFailAt: '2026-11-21T10:00:00.000Z',
      _syncFailReason: 'new row violates row-level security policy'
    };
    await v11.table('local_assets').put(linha('PK-FISCAL', recusado));
    await v11.table('ativos').put(linha('PK-FISCAL', recusado));
    await v11.table('sync_outbox').put(recuo('PK-FISCAL'));
    v11.close();

    const db = criarV12();
    await db.open();

    expect(db.verno).toBe(12);
    for (const tabela of ['local_assets', 'ativos']) {
      const local = await db.table(tabela).get(['CICOPAL', 'PK-FISCAL']);
      expect(local).toMatchObject({
        _is_synced: 0,
        // A data da última alteração que o registo já tinha não se reinicia.
        _lastUpdated: '2026-11-20T09:00:00.000Z'
      });
      expect(local?._syncFailAt).toBeUndefined();
      expect(local?._syncFailReason).toBeUndefined();
    }
    // O envelope em FALHA saiu: nada empurra a tentativa para daqui a 30 min
    // nem o diagnóstico lê `last_error` como recusa.
    expect(await db.table('sync_outbox').get('CICOPAL|PK-FISCAL')).toBeUndefined();
    db.close();
  });

  it('a variante `conta_contabil` também é reconhecida e sem data ganha uma', async () => {
    const v11 = abrirV11();
    await v11.open();
    await v11.table('local_assets').put(
      linha('PK-ALIAS', { contacontabil: undefined, conta_contabil: '131105001' })
    );
    v11.close();

    const db = criarV12();
    await db.open();

    const local = await db.table('local_assets').get(['CICOPAL', 'PK-ALIAS']);
    expect(local).toMatchObject({ _is_synced: 0 });
    expect(String(local?._lastUpdated)).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    db.close();
  });

  it('outra conta, ativo já pendente, ativo apagado e recuos alheios ficam como estão', async () => {
    const v11 = abrirV11();
    await v11.open();
    await v11.table('local_assets').bulkPut([
      linha('PK-OUTRA-CONTA', { contacontabil: '1.2.3.4' }),
      linha('PK-PENDENTE', { _is_synced: 0, _lastUpdated: '2026-11-10T08:00:00.000Z' }),
      linha('PK-APAGADO', { _is_deleted: 1 })
    ]);
    await v11.table('sync_outbox').bulkPut([
      recuo('PK-OUTRA-CONTA'),
      recuo('PK-PENDENTE'),
      recuo('PK-APAGADO')
    ]);
    v11.close();

    const db = criarV12();
    await db.open();

    expect(await db.table('local_assets').get(['CICOPAL', 'PK-OUTRA-CONTA'])).toMatchObject({ _is_synced: 1 });
    expect(await db.table('local_assets').get(['CICOPAL', 'PK-PENDENTE'])).toMatchObject({
      _is_synced: 0,
      _lastUpdated: '2026-11-10T08:00:00.000Z'
    });
    expect(await db.table('local_assets').get(['CICOPAL', 'PK-APAGADO'])).toMatchObject({ _is_synced: 1 });
    // Nenhum destes voltou à fila, por isso o recuo deles não é mexido.
    expect(await db.table('sync_outbox').count()).toBe(3);
    db.close();
  });

  it('conta as linhas repostas, não as visitadas', async () => {
    const rows = [
      linha('PK-FISCAL'),
      linha('PK-OUTRA-CONTA', { contacontabil: '1.2.3.4' }),
      linha('PK-PENDENTE', { _is_synced: 0 })
    ];
    // O `modify` do Dexie devolve o total visitado: a reparação tem de contar
    // só o que mudou, senão o log mente no caso «nada a repor».
    const tx = {
      table: () => ({
        toCollection: () => ({
          modify: async (fn: (l: Record<string, unknown>) => boolean | void) => {
            for (const row of rows) fn(row);
            return rows.length;
          }
        }),
        where: () => ({ anyOf: () => ({ delete: async () => 0 }) })
      })
    };

    await expect(repararFilaDaContaFiscal(tx)).resolves.toBe(1);
  });

  it('corre uma só vez: reabrir na v12 não volta a mexer no registo', async () => {
    const v11 = abrirV11();
    await v11.open();
    await v11.table('local_assets').put(linha('PK-FISCAL', { _lastUpdated: '2026-11-20T09:00:00.000Z' }));
    v11.close();

    const primeiro = criarV12();
    await primeiro.open();
    await primeiro.table('local_assets').put(linha('PK-FISCAL', { _is_synced: 1, _lastUpdated: '2026-11-25T12:00:00.000Z' }));
    primeiro.close();

    const reaberta = criarV12();
    await reaberta.open();

    expect(reaberta.verno).toBe(12);
    expect(await reaberta.table('local_assets').get(['CICOPAL', 'PK-FISCAL'])).toMatchObject({
      _is_synced: 1,
      _lastUpdated: '2026-11-25T12:00:00.000Z'
    });
    reaberta.close();
  });
});
