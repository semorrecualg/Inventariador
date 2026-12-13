// @vitest-environment jsdom
// migracaoTrilhaSync.test.ts — v15: o índice `_synced` conta a fila da trilha.
//
// O teste abre uma base v14 (sem o índice `_synced`) com eventos das três
// espécies e deixa a MESMA migração de produção (migrationTrilhaSync) abrir a
// v15. Prova que:
//  - os eventos antigos SEM `_synced` entram no índice como pendentes, por isso
//    a contagem não os perde (não há subcontagem);
//  - o evento confirmado (`_synced = 1`) não volta à fila;
//  - a migração é idempotente.
import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  normalizarEstadoSyncDaTrilha,
  registarIndiceEstadoSyncDaTrilha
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
});
