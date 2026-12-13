// @vitest-environment jsdom
// migracaoTrilhaSync.test.ts — v15 e v16: índices da fila da trilha.
//
// O teste abre uma base v14 (sem o índice `_synced`) com eventos das três
// espécies e deixa a MESMA migração de produção (migrationTrilhaSync) abrir a
// v15 e, depois, a v16. Prova que:
//  - os eventos antigos SEM `_synced` entram no índice como pendentes, por isso
//    a contagem não os perde (não há subcontagem);
//  - o evento confirmado (`_synced = 1`) não volta à fila;
//  - a migração é idempotente;
//  - o índice composto da v16 devolve o lote por idade, com as linhas todas.
import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  normalizarEstadoSyncDaTrilha,
  registarIndiceEstadoSyncDaTrilha,
  registarIndiceLoteDaTrilha
} from '../services/migrationTrilhaSync';

const NOME = 'InventoryLocalStore_v15_prova';

const STORES_V14 = {
  audit_logs: 'id, updated_at, _syncPaused'
};

const evento = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  usuario: 'auditor@gbr.com.br',
  acao: 'CONFERENCIA',
  tabela: 'local_assets',
  registro_id: 'PK-1',
  details: 'ativo conferido',
  updated_at: '2026-12-13T10:00:00.000Z',
  ...over
});

const abrirV14 = async () => {
  const d = new Dexie(NOME);
  d.version(14).stores(STORES_V14);
  await d.open();
  return d;
};

const abrirV15 = async () => {
  const d = new Dexie(NOME);
  d.version(14).stores(STORES_V14);
  registarIndiceEstadoSyncDaTrilha(d);
  await d.open();
  return d;
};

const abrirV16 = async () => {
  const d = new Dexie(NOME);
  d.version(14).stores(STORES_V14);
  registarIndiceEstadoSyncDaTrilha(d);
  registarIndiceLoteDaTrilha(d);
  await d.open();
  return d;
};

describe('v15 — índice do estado de sincronização da trilha', () => {
  beforeEach(async () => {
    await Dexie.delete(NOME);
  });

  afterEach(async () => {
    await Dexie.delete(NOME);
  });

  it('evento antigo sem `_synced` entra no índice como pendente (não é subcontado)', async () => {
    const v14 = await abrirV14();
    await v14.table('audit_logs').bulkPut([
      evento('ANTIGO', { tenantid: 'CICOPAL' }),
      evento('PENDENTE', { _synced: 0 }),
      evento('FEITO', { _synced: 1 }),
      evento('LADO', { _syncPaused: 1, _syncAttempts: 5 })
    ]);
    v14.close();

    const v15 = await abrirV15();

    expect(v15.verno).toBe(15);
    // O antigo passa a ter carimbo; o confirmado fica confirmado.
    expect((await v15.table('audit_logs').get('ANTIGO'))?._synced).toBe(0);
    expect((await v15.table('audit_logs').get('FEITO'))?._synced).toBe(1);

    // A contagem da fila activa: antigo + pendente (o de lado e o confirmado não).
    const pendentes = await v15
      .table('audit_logs')
      .where('_synced')
      .equals(0)
      .and((log: { _syncPaused?: number }) => log._syncPaused !== 1)
      .count();
    expect(pendentes).toBe(2);

    v15.close();
  });

  it('repetir a etapa de dados não reescreve nada (idempotente)', async () => {
    const v14 = await abrirV14();
    await v14.table('audit_logs').bulkPut([evento('ANTIGO'), evento('FEITO', { _synced: 1 })]);
    v14.close();

    const v15 = await abrirV15();
    const antes = await v15.table('audit_logs').toArray();
    // A MESMA função que o upgrade corre: repetir não muda nenhuma linha.
    await v15.transaction('rw', v15.table('audit_logs'), async (tx) => {
      await normalizarEstadoSyncDaTrilha(tx);
    });

    expect(await v15.table('audit_logs').toArray()).toEqual(antes);
    expect(await v15.table('audit_logs').where('_synced').equals(0).count()).toBe(1);
    v15.close();
  });

  it('v16 — o lote lê pelo índice composto, por idade, sem perder o evento antigo', async () => {
    // base antiga (v14): um evento sem `_synced` e um já confirmado
    const v14 = await abrirV14();
    await v14.table('audit_logs').bulkPut([
      evento('ANTIGO', { updated_at: '2026-12-13T09:00:00.000Z' }),
      evento('PENDENTE', { _synced: 0, updated_at: '2026-12-13T11:00:00.000Z' }),
      evento('FEITO', { _synced: 1, updated_at: '2026-12-13T08:00:00.000Z' })
    ]);
    v14.close();

    const v16 = await abrirV16();

    expect(v16.verno).toBe(16);
    // A v16 só acrescenta um índice: nenhuma linha se perde.
    expect(await v16.table('audit_logs').count()).toBe(3);

    // A leitura do lote: pendentes, do mais antigo para o mais novo.
    const fila = await v16
      .table('audit_logs')
      .where('[_synced+updated_at]')
      .between([0], [1], true, false)
      .toArray();
    expect(fila.map((linha) => linha.id)).toEqual(['ANTIGO', 'PENDENTE']);

    v16.close();
  });

  it('v16 — linha sem `updated_at` não entra no lote (limite que o `orderBy` já tinha)', async () => {
    const v14 = await abrirV14();
    await v14.table('audit_logs').bulkPut([evento('SEM_DATA', { updated_at: undefined })]);
    v14.close();

    const v16 = await abrirV16();
    const tabela = v16.table('audit_logs');

    // A contagem da fila vê-a (índice `_synced`), mas o índice composto não: o
    // IndexedDB não guarda chaves com `updated_at` inválido. É o mesmo limite
    // da leitura anterior (`orderBy('updated_at')`), não um novo.
    expect(await tabela.where('_synced').equals(0).count()).toBe(1);
    expect(
      await tabela.where('[_synced+updated_at]').between([0], [1], true, false).count()
    ).toBe(0);

    v16.close();
  });
});
