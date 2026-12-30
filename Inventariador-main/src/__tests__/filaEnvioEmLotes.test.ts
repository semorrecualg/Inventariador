// @vitest-environment jsdom
// ============================================================================
// filaEnvioEmLotes.test.ts — a fila de dados envia em lotes.
//
// Antes, 120 ativos pendentes davam 120 chamadas ao Supabase (uma por ativo).
// Estes testes provam que os pendentes sobem em lotes de até 50, cada chave
// uma só vez, e que um lote recusado ou uma coluna em falta não perdem nenhum
// registo.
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
import { ASSETS_CONFLICT_TARGET, processDataSyncQueue } from '../services/syncService';

const PK_BASE = '01010100000007000000';
const pkDe = (n: number) => `${PK_BASE.slice(0, -String(n).length)}${n}`;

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

/** Chaves de um corpo de upsert (objeto único ou array de linhas). */
const chavesDoCorpo = (corpo: unknown): string[] => {
  const linhas = Array.isArray(corpo) ? corpo : [corpo];
  return linhas.map((linha) => String((linha as { primarykey?: string }).primarykey));
};

describe('fila de dados — envio em lotes', () => {
  beforeEach(async () => {
    upsert.mockReset();
    upsert.mockResolvedValue({ error: null });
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

  it('120 pendentes sobem em lotes (50, 50, 20), cada chave uma só vez', async () => {
    const chaves = Array.from({ length: 120 }, (_, i) => pkDe(i + 1));
    await db.local_assets.bulkPut(chaves.map((pk) => asset(pk) as never));

    const resultado = await processDataSyncQueue();

    expect(resultado.processedCount).toBe(120);
    expect(resultado.failedCount ?? 0).toBe(0);

    // Três chamadas ao invés de 120: lotes de 50, 50 e 20.
    expect(upsert).toHaveBeenCalledTimes(3);
    const tamanhos = upsert.mock.calls.map((chamada) =>
      Array.isArray(chamada[0]) ? (chamada[0] as unknown[]).length : 1
    );
    expect(tamanhos).toEqual([50, 50, 20]);

    // Todas as chamadas usam o alvo de conflito e arrays (lote com mais de 1).
    for (const chamada of upsert.mock.calls) {
      expect(Array.isArray(chamada[0])).toBe(true);
      expect(chamada[1]).toEqual({ onConflict: ASSETS_CONFLICT_TARGET });
    }

    const enviadas = upsert.mock.calls.flatMap((chamada) => chavesDoCorpo(chamada[0]));
    expect(enviadas).toHaveLength(120);
    expect(new Set(enviadas).size).toBe(120);
    expect(enviadas.sort()).toEqual([...chaves].sort());

    // Todos marcados como sincronizados: ninguém fica pendente para o ciclo seguinte.
    expect(await db.local_assets.where('_is_synced').equals(0).count()).toBe(0);
    for (const pk of chaves) {
      const local = await db.local_assets.where('primarykey').equals(pk).first();
      expect(Number(local?._is_synced)).toBe(1);
    }
  });

  it('lote recusado cai para envio um a um: um registo mau não condena os outros', async () => {
    const pkBom1 = pkDe(1);
    const pkMau = pkDe(2);
    const pkBom2 = pkDe(3);
    await db.local_assets.bulkPut([
      asset(pkBom1) as never,
      asset(pkMau) as never,
      asset(pkBom2) as never
    ]);

    upsert.mockImplementation(async (corpo: unknown) => {
      // O lote inteiro é recusado (erro genérico, não PGRST204 nem 42501);
      // sozinho, só o registo mau é recusado.
      if (Array.isArray(corpo) || (corpo as { primarykey?: string }).primarykey === pkMau) {
        return { error: { message: 'viola a restrição de verificação', code: '23514' } };
      }
      return { error: null };
    });

    const resultado = await processDataSyncQueue();

    expect(resultado.processedCount).toBe(2);
    expect(resultado.failedCount).toBe(1);

    // 1 chamada em lote (3 registos) + 3 chamadas sozinhas.
    expect(upsert).toHaveBeenCalledTimes(4);
    expect(Array.isArray(upsert.mock.calls[0][0])).toBe(true);
    expect(chavesDoCorpo(upsert.mock.calls[0][0])).toHaveLength(3);

    for (const pk of [pkBom1, pkBom2]) {
      const local = await db.local_assets.where('primarykey').equals(pk).first();
      expect(Number(local?._is_synced)).toBe(1);
    }
    const mau = await db.local_assets.where('primarykey').equals(pkMau).first();
    expect(Number(mau?._is_synced)).toBe(0);
  });

  it('coluna em falta (PGRST204) sai de todo o lote e o upsert repete uma vez', async () => {
    const pk1 = pkDe(10);
    const pk2 = pkDe(11);
    await db.local_assets.bulkPut([asset(pk1) as never, asset(pk2) as never]);

    upsert.mockImplementation(async (corpo: unknown) => {
      const linhas = Array.isArray(corpo) ? corpo : [corpo];
      const temColuna = linhas.some((linha) =>
        Object.prototype.hasOwnProperty.call(linha as object, 'rad_recno')
      );
      if (temColuna) {
        return {
          error: {
            message: "Could not find the 'rad_recno' column of 'assets' in the schema cache",
            code: 'PGRST204'
          }
        };
      }
      return { error: null };
    });

    const resultado = await processDataSyncQueue();

    expect(resultado.processedCount).toBe(2);
    expect(resultado.failedCount ?? 0).toBe(0);
    expect(upsert).toHaveBeenCalledTimes(2);
    for (const chamada of upsert.mock.calls) {
      expect(Array.isArray(chamada[0])).toBe(true);
      for (const linha of chamada[0] as Array<Record<string, unknown>>) {
        expect(Object.prototype.hasOwnProperty.call(linha, 'rad_recno')).toBe(false);
      }
    }
    expect(await db.local_assets.where('_is_synced').equals(0).count()).toBe(0);
  });
});
