// @vitest-environment jsdom
// BASE LOCAL → BASE OFICIAL: o conferido offline sobe sem adivinhar onde carregar.
import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach, vi } from 'vitest';

vi.hoisted(() => {
  vi.stubEnv('VITE_SUPABASE_URL', 'https://fake.supabase.co');
  vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'fake-anon-key');
});

const ctx = vi.hoisted(() => ({
  modo: 'INTERNAL',
  upsert: vi.fn(),
  exigirGeracao: vi.fn()
}));

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => true }
}));

vi.mock('../services/supabaseService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/supabaseService')>();
  return {
    ...actual,
    supabase: { from: () => ({ upsert: (...a: unknown[]) => ctx.upsert(...a) }) },
    getDatabaseMode: () => ctx.modo,
    isOnlineDatabaseMode: (m?: string | null) => !String(m ?? ctx.modo).startsWith('INTERNAL'),
    fetchCloudDeletedKeys: async () => new Set<string>(),
    fetchCloudConflictRows: async () => new Map<string, Record<string, unknown>>(),
    registerCampaignSyncQueueDelegate: vi.fn(),
    exigirGeracaoBaseCorrente: ctx.exigirGeracao,
    garantirSessaoNuvemParaEnvio: async () => {}
  };
});

import { db } from '../services/sqliteService';
import { canPushToCloud, processDataSyncQueue } from '../services/syncService';

const PENDENTE: Record<string, unknown> = {
  id: 'PK-1',
  tenantid: 'CICOPAL',
  filial: 'U1',
  primarykey: 'PK-1',
  etiqueta: '000420',
  status: 'CONFERIDO',
  qt: 1,
  descricaodoativo: 'ATIVO DE TESTE',
  _is_synced: 0,
  _is_deleted: 0
};

function sessao() {
  localStorage.setItem('gbr_user_session', JSON.stringify({ id: 'u-1', email: 'a@b.c', tenantid: 'CICOPAL' }));
  sessionStorage.setItem('filial', 'U1');
  sessionStorage.setItem('tenantid', 'CICOPAL');
}

describe('Base Local → Base Oficial', () => {
  beforeEach(async () => {
    ctx.upsert.mockReset().mockResolvedValue({ error: null });
    ctx.exigirGeracao.mockReset().mockResolvedValue(undefined);
    for (const t of [db.local_assets, db.ativos, db.audit_logs, db.sync_outbox]) await t.clear();
    localStorage.removeItem('is_system_locked');
    sessao();
  });

  it('em Base Local nada sobe, mas nada se perde', async () => {
    ctx.modo = 'INTERNAL';
    await db.local_assets.put({ ...PENDENTE } as never);

    expect(canPushToCloud()).toBe(false);
    await expect(processDataSyncQueue()).resolves.toMatchObject({ processedCount: 0 });
    expect(ctx.upsert).not.toHaveBeenCalled();
    await expect(db.local_assets.where('primarykey').equals('PK-1').first()).resolves.toMatchObject({ _is_synced: 0 });
  });

  it('ao ativar a Base Oficial o mesmo pendente sobe sozinho', async () => {
    ctx.modo = 'INTERNAL';
    await db.local_assets.put({ ...PENDENTE } as never);
    await processDataSyncQueue();
    expect(ctx.upsert).not.toHaveBeenCalled();

    ctx.modo = 'SUPABASE';
    expect(canPushToCloud()).toBe(true);
    await expect(processDataSyncQueue()).resolves.toMatchObject({ processedCount: 1 });

    expect(ctx.upsert).toHaveBeenCalledTimes(1);
    expect(ctx.upsert.mock.calls[0][0]).toMatchObject({ primarykey: 'PK-1', status: 'CONFERIDO' });
    await expect(db.local_assets.where('primarykey').equals('PK-1').first()).resolves.toMatchObject({ _is_synced: 1 });
  });

  // A conta 131105001 deixou de ser exceção: não há «sobe como sincronizado sem
  // enviar». Sobe pela fila normal, com o mesmo payload e o mesmo selo.
  it('a conta contábil 131105001 sobe como qualquer outro ativo', async () => {
    ctx.modo = 'SUPABASE';
    await db.local_assets.put({ ...PENDENTE, contacontabil: '131105001' } as never);

    await expect(processDataSyncQueue()).resolves.toMatchObject({ processedCount: 1 });

    expect(ctx.upsert).toHaveBeenCalledTimes(1);
    expect(ctx.upsert.mock.calls[0][0]).toMatchObject({
      primarykey: 'PK-1',
      contacontabil: '131105001'
    });
    await expect(db.local_assets.where('primarykey').equals('PK-1').first()).resolves.toMatchObject({ _is_synced: 1 });
  });
});
