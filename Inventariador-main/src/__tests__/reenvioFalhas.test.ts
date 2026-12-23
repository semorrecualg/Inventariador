// @vitest-environment jsdom
// ============================================================================
// reenvioFalhas.test.ts — tentar de novo só os ativos que falharam.
//
// O cartão dizia quantos pendentes havia, mas não separava quem já falhou de
// quem só espera. `chavesComFalhaDeEnvio` lê os pendentes com carimbo de recusa
// (`_syncFailAt`) no contrato e na filial da sessão; o «Tentar de novo» envia
// essa lista por `processDataSyncQueue({ apenasChaves })`, que não espera o
// recuo da outbox.
// ============================================================================
import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { db } from '../services/sqliteService';
import { chavesComFalhaDeEnvio, lerFilaDoCartao } from '../services/syncService';

const linha = (over: Record<string, unknown> = {}) => ({
  id: 'PK-1',
  primarykey: 'PK-1',
  tenantid: 'CICOPAL',
  filial: '010101',
  _is_synced: 0,
  _is_deleted: 0,
  ...over
});

const sessao = (filial = '010101') => {
  localStorage.setItem(
    'gbr_user_session',
    JSON.stringify({ id: 'u-1', email: 'a@b.c', tenantid: 'CICOPAL' })
  );
  sessionStorage.setItem('filial', filial);
  localStorage.setItem('filial', filial);
};

describe('chavesComFalhaDeEnvio — só os que já falharam', () => {
  beforeEach(async () => {
    await db.local_assets.clear();
    await db.ativos.clear();
    localStorage.clear();
    sessionStorage.clear();
  });

  afterEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    vi.restoreAllMocks();
  });

  it('devolve só as chaves com carimbo de recusa da sessão', async () => {
    sessao();
    await db.local_assets.bulkPut([
      linha({ id: 'OK-1', primarykey: 'OK-1', _syncFailAt: '2026-12-23T10:00:00.000Z' }),
      linha({ id: 'OK-2', primarykey: 'OK-2' }),
      linha({ id: 'SYN-1', primarykey: 'SYN-1', _is_synced: 1, _syncFailAt: '2026-12-23T10:00:00.000Z' })
    ] as never);

    await expect(chavesComFalhaDeEnvio()).resolves.toEqual(['OK-1']);
  });

  it('não traz falhas de outra filial nem de outro contrato', async () => {
    sessao();
    await db.local_assets.bulkPut([
      linha({ id: 'A', primarykey: 'A', _syncFailAt: '2026-12-23T10:00:00.000Z' }),
      linha({ id: 'B', primarykey: 'B', filial: '020202', _syncFailAt: '2026-12-23T10:00:00.000Z' }),
      linha({ id: 'C', primarykey: 'C', tenantid: 'OUTRO', _syncFailAt: '2026-12-23T10:00:00.000Z' })
    ] as never);

    await expect(chavesComFalhaDeEnvio()).resolves.toEqual(['A']);
  });

  it('sem falhas devolve lista vazia', async () => {
    sessao();
    await db.local_assets.bulkPut([linha()] as never);

    await expect(chavesComFalhaDeEnvio()).resolves.toEqual([]);
  });
});

describe('lerFilaDoCartao — o motivo da última recusa', () => {
  beforeEach(async () => {
    await db.local_assets.clear();
    await db.ativos.clear();
    localStorage.clear();
    sessionStorage.clear();
  });

  afterEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    vi.restoreAllMocks();
  });

  it('devolve pendentes, falhas e o motivo da recusa mais recente', async () => {
    sessao();
    await db.local_assets.bulkPut([
      linha({
        id: 'ANTIGA',
        primarykey: 'ANTIGA',
        _syncFailAt: '2026-12-23T08:00:00.000Z',
        _syncFailReason: 'sem rede'
      }),
      linha({
        id: 'NOVA',
        primarykey: 'NOVA',
        _syncFailAt: '2026-12-23T10:00:00.000Z',
        _syncFailReason: 'RLS: a filial não pertence ao contrato'
      }),
      linha({ id: 'OK', primarykey: 'OK' })
    ] as never);

    await expect(lerFilaDoCartao()).resolves.toEqual({
      pendentes: 3,
      falhas: 2,
      motivoDaUltimaRecusa: 'RLS: a filial não pertence ao contrato'
    });
  });

  it('sem motivo guardado devolve `null` em vez de inventar um', async () => {
    sessao();
    await db.local_assets.bulkPut([
      linha({ id: 'SEM-MOTIVO', primarykey: 'SEM-MOTIVO', _syncFailAt: '2026-12-23T10:00:00.000Z' })
    ] as never);

    await expect(lerFilaDoCartao()).resolves.toEqual({
      pendentes: 1,
      falhas: 1,
      motivoDaUltimaRecusa: null
    });
  });
});

describe('ligação real — o cartão pede o reenvio dirigido', () => {
  it('o `App` envia só as chaves com falha, por pedido dirigido', () => {
    const app = readFileSync(join(process.cwd(), 'src', 'App.tsx'), 'utf8');

    expect(app).toContain('const chaves = await chavesComFalhaDeEnvio();');
    expect(app).toContain('processDataSyncQueue({ apenasChaves: chaves })');
    expect(app).toContain('onRetryFailed=');
  });

  it('as duas leituras usam uma só passagem pela tabela', () => {
    const servico = readFileSync(join(process.cwd(), 'src', 'services', 'syncService.ts'), 'utf8');
    const inicio = servico.indexOf('const lerFilaDeAtivosPorSubir = async (');

    expect(inicio).toBeGreaterThan(-1);
    const leitura = servico.slice(inicio, inicio + 2200);
    // Uma travessia só: pendentes, falhas e chaves saem do mesmo `.each`.
    expect(leitura).toContain("where('_is_synced')");
    expect(leitura).toContain('pendentes += 1;');
    expect(leitura).toContain('falhas += 1;');
    expect(leitura).toContain('chavesComFalha.push(chave);');
    // Os dois atalhos leem por ela, sem repetir a travessia.
    expect(servico).toContain('const { pendentes, falhas } = await lerFilaDeAtivosPorSubir();');
    expect(servico).toContain('(await lerFilaDeAtivosPorSubir(true)).chavesComFalha;');
  });

  it('o cartão mostra o número de falhas e oferece o botão', () => {
    const cartao = readFileSync(
      join(process.cwd(), 'src', 'components', 'NuvemPendentesCard.tsx'),
      'utf8'
    );

    expect(cartao).toContain('lerFilaDoCartao()');
    expect(cartao).toContain('nuvem-reenviar-falhas-btn');
    expect(cartao).toContain('motivoDaUltimaRecusa');
    expect(cartao).toContain('Tentar de novo');
  });
});
