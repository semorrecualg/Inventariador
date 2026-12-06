// @vitest-environment jsdom
// ============================================================================
// diagnosticoPendentes.test.ts — a sessão e as filiais dos pendentes
//
// O contador dizia «0» sem dizer por quê: grafia da filial (`010101` vs
// `010101 CICOPAL GO`) ou registos já `_is_synced = 1` (nada por enviar). O
// diagnóstico tem de mostrar a filial da sessão e a de cada pendente, para se
// saber de qual dos dois vem o zero.
// ============================================================================
import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';

import { db } from '../services/sqliteService';
import { diagnosticarFiliaisPendentes } from '../services/syncService';

const linha = (over: Record<string, unknown> = {}) => ({
  id: 'PK-1',
  primarykey: 'PK-1',
  tenantid: 'CICOPAL',
  filial: '010101',
  etiqueta: '004229',
  status: 'CONFERIDO',
  _is_synced: 0,
  _is_deleted: 0,
  ...over,
});

const sessao = (filial: string) => {
  localStorage.setItem(
    'gbr_user_session',
    JSON.stringify({ id: 'u-1', email: 'a@b.c', tenantid: 'CICOPAL' })
  );
  sessionStorage.setItem('filial', filial);
  localStorage.setItem('filial', filial);
};

describe('diagnosticarFiliaisPendentes — a sessão e as filiais dos pendentes', () => {
  beforeEach(async () => {
    await db.local_assets.clear();
    localStorage.clear();
    sessionStorage.clear();
  });

  afterEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  it('mostra a sessão por extenso e a filial curta como «casa»', async () => {
    sessao('010101 CICOPAL GO');
    await db.local_assets.put(linha() as never);

    const diagnostico = await diagnosticarFiliaisPendentes();

    expect(diagnostico.sessao).toEqual({ tenantid: 'CICOPAL', filial: '010101 CICOPAL GO' });
    expect(diagnostico.pendentes).toBe(1);
    expect(diagnostico.casamComSessao).toBe(1);
    expect(diagnostico.foraDaSessao).toBe(0);
    expect(diagnostico.filiais).toEqual([
      { tenantid: 'CICOPAL', filial: '010101', total: 1, casaTenant: true, casaFilial: true }
    ]);
  });

  it('separa a filial de outro código e o activo de outro contrato', async () => {
    sessao('010101');
    await db.local_assets.bulkPut([
      linha({ id: 'OUTRA-FILIAL', primarykey: 'OUTRA-FILIAL', filial: '010105 CICOPAL PA' }) as never,
      linha({ id: 'OUTRO-CONTRATO', primarykey: 'OUTRO-CONTRATO', tenantid: 'GRUPOCISCO' }) as never,
    ]);

    const diagnostico = await diagnosticarFiliaisPendentes();

    expect(diagnostico.pendentes).toBe(2);
    expect(diagnostico.casamComSessao).toBe(0);
    expect(diagnostico.foraDaSessao).toBe(2);
    expect(diagnostico.filiais).toHaveLength(2);
    // A filial de `010105` não casa; o activo de outro contrato até tem a
    // mesma filial, por isso é o contrato que o deixa de fora.
    expect(diagnostico.filiais.every((item) => !(item.casaTenant && item.casaFilial))).toBe(true);
  });

  it('o zero com tudo já enviado aparece como «já sincronizados»', async () => {
    sessao('010101 CICOPAL GO');
    await db.local_assets.put(linha({ _is_synced: 1 }) as never);

    const diagnostico = await diagnosticarFiliaisPendentes();

    expect(diagnostico.pendentes).toBe(0);
    expect(diagnostico.casamComSessao).toBe(0);
    expect(diagnostico.jaSincronizados).toBe(1);
    expect(diagnostico.filiais).toEqual([]);
  });

  it('sem sessão explica que o contador conta tudo o que está pendente', async () => {
    await db.local_assets.put(linha({ filial: 'U1' }) as never);

    const diagnostico = await diagnosticarFiliaisPendentes();

    expect(diagnostico.sessao).toBeNull();
    expect(diagnostico.pendentes).toBe(1);
    expect(diagnostico.erro).toMatch(/sem contrato\/filial/i);
  });
});
