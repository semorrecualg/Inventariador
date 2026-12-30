// @vitest-environment jsdom
// ============================================================================
// filaUmCicloDeCadaVez.test.ts — a fila envia um ciclo de cada vez.
//
// A medição da fila offline mostrou 5 envios para 3 ativos: o loop interno
// (30 s) e o ciclo de fundo (60 s) liam os mesmos pendentes ao mesmo tempo.
// Estes testes provam que, com dois pedidos em simultâneo, cada ativo sobe uma
// só vez, que o pedido a mais sai sem enviar e que um pedido dirigido espera
// pelo ciclo em curso.
// ============================================================================
import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach, vi } from 'vitest';

vi.hoisted(() => {
  vi.stubEnv('VITE_SUPABASE_URL', 'https://fake.supabase.co');
  vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'fake-anon-key');
});

const upsert = vi.fn();
const { fetchCloudDeletedKeys, fetchCloudConflictRows, exigirGeracao } = vi.hoisted(() => ({
  fetchCloudDeletedKeys: vi.fn(),
  fetchCloudConflictRows: vi.fn(),
  exigirGeracao: vi.fn()
}));

vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: vi.fn(() => true) } }));

vi.mock('../services/supabaseService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/supabaseService')>();
  const auth = actual.supabase.auth as unknown as { getSession: () => Promise<unknown> };
  vi.spyOn(auth, 'getSession').mockResolvedValue({
    data: { session: { access_token: 'jwt-válido', user: { email: 'semorr@gmail.com' } } },
    error: null
  } as never);
  return {
    ...actual,
    supabase: {
      from: () => ({ upsert: (...args: unknown[]) => upsert(...args) })
    },
    fetchCloudDeletedKeys,
    fetchCloudConflictRows,
    registerCampaignSyncQueueDelegate: vi.fn(),
    exigirGeracaoBaseCorrente: exigirGeracao,
    garantirSessaoNuvemParaEnvio: vi.fn(async () => {})
  };
});

import { db } from '../services/sqliteService';
import { processDataSyncQueue } from '../services/syncService';

const asset = (pk: string) =>
  ({
    id: pk,
    primarykey: pk,
    tenantid: 'CICOPAL',
    filial: '010101 CICOPAL GO',
    filial_raw: '010101 CICOPAL GO',
    etiqueta: pk.slice(-6),
    status: 'CONFERIDO',
    qt: 1,
    descricaodoativo: 'ATIVO DE TESTE',
    sn1_recno: 6569,
    vlraquisic: 10,
    _conferido: 1,
    _is_synced: 0,
    _is_deleted: 0,
    _auditor: 'semorr@gmail.com',
    _dataLeitura: '2026-11-12T13:00:00.000Z'
  }) as Record<string, unknown>;

const PK1 = '01010100000007000001';
const PK2 = '01010100000007000002';
const PK3 = '01010100000007000003';

/** Promessas que seguram o upsert até o teste as soltar. */
const criarPortao = () => {
  let abrir!: () => void;
  const portao = new Promise<void>((resolve) => {
    abrir = resolve;
  });
  return { portao, abrir };
};

describe('fila de dados — um ciclo de cada vez', () => {
  beforeEach(async () => {
    upsert.mockReset();
    fetchCloudDeletedKeys.mockReset().mockResolvedValue(new Set<string>());
    fetchCloudConflictRows.mockReset().mockResolvedValue(new Map<string, Record<string, unknown>>());
    exigirGeracao.mockReset().mockResolvedValue(undefined);
    await db.local_assets.clear();
    await db.ativos.clear();
    await db.audit_logs.clear();
    await db.sync_outbox.clear();
    localStorage.setItem('gbr_user_session', JSON.stringify({ id: 'u-1', email: 'semorr@gmail.com', tenantid: 'CICOPAL' }));
    sessionStorage.setItem('filial', '010101 CICOPAL GO');
    sessionStorage.setItem('tenantid', 'CICOPAL');
  });

  it('dois ciclos em simultâneo enviam cada ativo uma só vez', async () => {
    await db.local_assets.put(asset(PK1) as never);
    await db.local_assets.put(asset(PK2) as never);
    await db.local_assets.put(asset(PK3) as never);

    const { portao, abrir } = criarPortao();
    // O primeiro upsert segura o ciclo; o segundo pedido chega com o ciclo aberto.
    upsert.mockImplementation(async () => {
      await portao;
      return { error: null };
    });

    const primeiro = processDataSyncQueue();
    // Espera o ciclo chegar ao upsert.
    await vi.waitFor(() => expect(upsert).toHaveBeenCalled());
    const segundo = processDataSyncQueue();
    const resultadoSegundo = await segundo;

    abrir();
    const resultadoPrimeiro = await primeiro;

    expect(resultadoSegundo.processedCount).toBe(0);
    // O pedido a mais diz que o envio já está a decorrer: não sai em silêncio.
    expect(resultadoSegundo.emCurso).toBe(true);
    expect(resultadoPrimeiro.processedCount).toBeGreaterThan(0);
    expect(resultadoPrimeiro.emCurso).toBeUndefined();

    // A chamada pode levar um array (lote) ou um objecto (um só ativo).
    const enviados = upsert.mock.calls.flatMap((chamada) => {
      const corpo = chamada[0];
      const linhas = Array.isArray(corpo) ? corpo : [corpo];
      return linhas.map((linha) => (linha as { primarykey?: string }).primarykey);
    });
    expect(enviados).toHaveLength(3);
    expect(new Set(enviados).size).toBe(3);
    expect(enviados.sort()).toEqual([PK1, PK2, PK3]);

    const pendentes = await db.local_assets.where('_is_synced').equals(0).count();
    expect(pendentes).toBe(0);
  });

  it('um pedido dirigido espera pelo ciclo em curso e envia o ativo que faltou', async () => {
    await db.local_assets.put(asset(PK1) as never);

    const { portao, abrir } = criarPortao();
    upsert.mockImplementation(async () => {
      await portao;
      return { error: null };
    });

    const ciclo = processDataSyncQueue();
    await vi.waitFor(() => expect(upsert).toHaveBeenCalled());

    // O ativo novo nasce já depois de o ciclo ter lido os pendentes.
    await db.local_assets.put(asset(PK2) as never);
    const dirigido = processDataSyncQueue({ apenasChaves: [PK2] });
    // Ainda não subiu: está à espera do ciclo em curso.
    await Promise.resolve();
    expect(upsert).toHaveBeenCalledTimes(1);

    abrir();
    await ciclo;
    await dirigido;

    const enviados = upsert.mock.calls.map(
      (chamada) => (chamada[0] as { primarykey?: string }).primarykey
    );
    expect(enviados.filter((pk) => pk === PK1)).toHaveLength(1);
    expect(enviados.filter((pk) => pk === PK2)).toHaveLength(1);
    expect(await db.local_assets.where('_is_synced').equals(0).count()).toBe(0);
  });

  it('depois de o ciclo acabar, o ciclo seguinte volta a enviar', async () => {
    upsert.mockResolvedValue({ error: null });
    await db.local_assets.put(asset(PK1) as never);

    await processDataSyncQueue();
    await db.local_assets.put(asset(PK2) as never);
    const resultado = await processDataSyncQueue();

    expect(resultado.processedCount).toBeGreaterThan(0);
    const enviados = upsert.mock.calls.map(
      (chamada) => (chamada[0] as { primarykey?: string }).primarykey
    );
    expect(enviados).toEqual([PK1, PK2]);
  });
});
