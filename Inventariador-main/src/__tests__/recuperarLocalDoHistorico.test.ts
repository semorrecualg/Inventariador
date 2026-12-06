// @vitest-environment jsdom
// recuperarLocalDoHistorico.test.ts — o local encontrado sai da trilha
//
// A carga da base reescreveu os ativos sem `_localMaster`, mas a conferência
// deixou o estado na trilha de auditoria local (`audit_logs.new_data`). Esta
// prova fixa a leitura da trilha (última prova vence, vazio não afirma nada) e
// a escrita no Dexie (só quem ficou sem local, sem tocar no selo do envio).
import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';

import { db } from '../services/sqliteService';
import { recuperarLocaisEncontradosDoHistorico } from '../services/syncService';
import { locaisDoHistorico, planearRecuperacaoDeLocais } from '../utils/recuperarLocalEncontrado';

const sessao = () => {
  localStorage.setItem(
    'gbr_user_session',
    JSON.stringify({ id: 'u-1', email: 'a@b.c', tenantid: 'CICOPAL' })
  );
  sessionStorage.setItem('filial', '010101');
  localStorage.setItem('filial', '010101');
};

const ativo = (over: Record<string, unknown> = {}) => ({
  id: 'PK-1',
  primarykey: 'PK-1',
  tenantid: 'CICOPAL',
  filial: '010101',
  etiqueta: 'ETQ-1',
  status: 'CONFERIDO',
  _conferido: 1,
  _is_synced: 1,
  _is_deleted: 0,
  ...over
});

const trilha = (over: Record<string, unknown> = {}) => ({
  id: 'LOG-1',
  usuario: 'auditor',
  acao: 'UPDATE',
  tabela: 'ativos',
  registro_id: 'PK-1',
  details: 'Atualização de ativo',
  delta: null,
  updated_at: '2026-12-01T10:00:00.000Z',
  tenantid: 'CICOPAL',
  new_data: JSON.stringify({ _localMaster: 'CORREDOR B' }),
  ...over
});

describe('locaisDoHistorico — a última prova vence, vazio não afirma nada', () => {
  it('lê o local de `new_data` em texto JSON', () => {
    expect(locaisDoHistorico([trilha()])).toEqual([
      { tenantid: 'CICOPAL', primarykey: 'PK-1', local: 'CORREDOR B', quando: '2026-12-01T10:00:00.000Z' }
    ]);
  });

  it('fica com a prova mais recente e ignora as vazias', () => {
    const locais = locaisDoHistorico([
      trilha({ updated_at: '2026-12-01T10:00:00.000Z', new_data: JSON.stringify({ _localMaster: 'CORREDOR A' }) }),
      trilha({ id: 'LOG-2', updated_at: '2026-12-02T10:00:00.000Z', new_data: JSON.stringify({ _localMaster: 'CORREDOR C' }) }),
      trilha({ id: 'LOG-3', updated_at: '2026-12-03T10:00:00.000Z', new_data: JSON.stringify({ _localMaster: '   ' }) })
    ]);
    expect(locais).toHaveLength(1);
    expect(locais[0].local).toBe('CORREDOR C');
  });

  it('lê o `delta` legado e o `old_data`, e ignora texto livre', () => {
    const locais = locaisDoHistorico([
      trilha({ new_data: null, old_data: null, delta: JSON.stringify({ _localMaster: 'GALPAO 3' }) }),
      trilha({ id: 'LOG-2', registro_id: 'PK-2', new_data: null, delta: 'estado ilegível' })
    ]);
    expect(locais).toEqual([
      { tenantid: 'CICOPAL', primarykey: 'PK-1', local: 'GALPAO 3', quando: '2026-12-01T10:00:00.000Z' }
    ]);
  });
});

describe('planearRecuperacaoDeLocais — só quem ficou sem local', () => {
  it('separa quem já tem local, quem tem prova e quem não tem', () => {
    const plano = planearRecuperacaoDeLocais(
      [{ tenantid: 'CICOPAL', primarykey: 'PK-1', local: 'CORREDOR B', quando: '' }],
      [
        ativo(),
        ativo({ id: 'PK-2', primarykey: 'PK-2', _localMaster: 'GALPAO 3' }),
        ativo({ id: 'PK-3', primarykey: 'PK-3' }),
        ativo({ id: 'PK-4', primarykey: 'PK-4', _is_deleted: 1 })
      ]
    );
    expect(plano.atualizacoes).toHaveLength(1);
    expect(plano.atualizacoes[0].local).toBe('CORREDOR B');
    expect(plano.comLocal).toBe(1);
    expect(plano.semProva).toBe(1);
  });
});

describe('recuperarLocaisEncontradosDoHistorico — grava no aparelho sem mexer no selo', () => {
  beforeEach(async () => {
    await db.local_assets.clear();
    await db.ativos.clear();
    await db.audit_logs.clear();
    localStorage.clear();
    sessionStorage.clear();
  });

  afterEach(async () => {
    await db.local_assets.clear();
    await db.ativos.clear();
    await db.audit_logs.clear();
    localStorage.clear();
    sessionStorage.clear();
  });

  it('devolve o local da trilha e mantém `_is_synced` e `_conferido`', async () => {
    sessao();
    await db.local_assets.put(ativo() as never);
    await db.audit_logs.put(trilha() as never);

    const resultado = await recuperarLocaisEncontradosDoHistorico();

    expect(resultado.recuperados).toBe(1);
    expect(resultado.erro).toBeUndefined();
    const linha = await db.local_assets.get(['CICOPAL', 'PK-1']);
    expect(linha?._localMaster).toBe('CORREDOR B');
    expect(linha?._is_synced).toBe(1);
    expect(linha?._conferido).toBe(1);
  });

  it('não toca em quem já tem local nem em ativo de outro contrato', async () => {
    sessao();
    await db.local_assets.bulkPut([
      ativo({ id: 'PK-2', primarykey: 'PK-2', _localMaster: 'GALPAO 3' }),
      ativo({ id: 'PK-1', primarykey: 'PK-1', tenantid: 'OUTRO', _localMaster: '' })
    ] as never);
    await db.audit_logs.bulkPut([
      trilha({ id: 'LOG-2', registro_id: 'PK-2', new_data: JSON.stringify({ _localMaster: 'OUTRO LOCAL' }) }),
      trilha({ id: 'LOG-1', tenantid: 'OUTRO', registro_id: 'PK-1' })
    ] as never);

    const resultado = await recuperarLocaisEncontradosDoHistorico();

    expect(resultado.recuperados).toBe(0);
    expect(resultado.comLocal).toBe(1);
    const ficou = await db.local_assets.get(['CICOPAL', 'PK-2']);
    expect(ficou?._localMaster).toBe('GALPAO 3');
    const outroContrato = await db.local_assets.get(['OUTRO', 'PK-1']);
    expect(outroContrato?._localMaster).toBe('');
  });

  it('sem sessão não mexe em nada e diz por quê', async () => {
    await db.local_assets.put(ativo() as never);
    await db.audit_logs.put(trilha() as never);

    const resultado = await recuperarLocaisEncontradosDoHistorico();

    expect(resultado.recuperados).toBe(0);
    expect(resultado.erro).toContain('Sessão sem contrato');
    const linha = await db.local_assets.get(['CICOPAL', 'PK-1']);
    expect(linha?._localMaster).toBeUndefined();
  });
});
