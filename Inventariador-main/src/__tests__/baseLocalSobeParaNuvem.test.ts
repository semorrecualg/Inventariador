// @vitest-environment jsdom
// ============================================================================
// baseLocalSobeParaNuvem.test.ts — o trabalho offline sobe ao ativar a Oficial.
// ============================================================================
import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach, vi } from 'vitest';

vi.hoisted(() => {
  vi.stubEnv('VITE_SUPABASE_URL', 'https://fake.supabase.co');
  vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'fake-anon-key');
});

// O modo é a única variável entre as duas fases: INTERNAL (sem rede) e depois
// SUPABASE (Base Oficial). `vi.hoisted` porque o factory do `vi.mock` é içado.
const { modo, upsert, fetchCloudDeletedKeys, fetchCloudConflictRows, exigirGeracao } = vi.hoisted(() => ({
  modo: { value: 'INTERNAL' },
  upsert: vi.fn(),
  fetchCloudDeletedKeys: vi.fn(),
  fetchCloudConflictRows: vi.fn(),
  exigirGeracao: vi.fn()
}));

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: vi.fn(() => true) }
}));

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
    getDatabaseMode: () => modo.value,
    isOnlineDatabaseMode: (m?: string | null) => !String(m ?? modo.value).startsWith('INTERNAL'),
    fetchCloudDeletedKeys,
    fetchCloudConflictRows,
    registerCampaignSyncQueueDelegate: vi.fn(),
    exigirGeracaoBaseCorrente: exigirGeracao,
    garantirSessaoNuvemParaEnvio: vi.fn(async () => {})
  };
});

import { db } from '../services/sqliteService';
import { canPushToCloud, processDataSyncQueue } from '../services/syncService';

const ativoLocal = (over: Record<string, unknown> = {}) =>
  ({
    id: '01010100000005000001',
    tenantid: 'CICOPAL',
    filial: '010101 CICOPAL GO',
    filial_raw: '010101 CICOPAL GO',
    primarykey: '01010100000005000001',
    etiqueta: '000420',
    status: 'CONFERIDO',
    qt: 1,
    descricaodoativo: 'CHAVE FECHADORA DE POCOS',
    sn1_recno: 6569,
    vlraquisic: 10,
    latitude: -16.6434556,
    longitude: -49.2781791,
    _conferido: 1,
    _is_synced: 0,
    _is_deleted: 0,
    _auditor: 'semorr@gmail.com',
    _dataLeitura: '2026-11-28T20:11:46.000Z',
    ...over
  }) as Record<string, unknown>;

describe('BASE LOCAL → BASE OFICIAL — o conferido offline sobe para o Supabase', () => {
  beforeEach(async () => {
    upsert.mockReset();
    upsert.mockResolvedValue({ error: null });
    fetchCloudDeletedKeys.mockReset();
    fetchCloudDeletedKeys.mockResolvedValue(new Set<string>());
    fetchCloudConflictRows.mockReset();
    fetchCloudConflictRows.mockResolvedValue(new Map<string, Record<string, unknown>>());
    exigirGeracao.mockReset();
    exigirGeracao.mockResolvedValue(undefined);
    await db.local_assets.clear();
    await db.ativos.clear();
    await db.audit_logs.clear();
    await db.sync_outbox.clear();
    localStorage.setItem('gbr_user_session', JSON.stringify({ id: 'u-1', email: 'semorr@gmail.com', tenantid: 'CICOPAL' }));
    localStorage.removeItem('filial');
    localStorage.removeItem('app_selected_unit');
    localStorage.removeItem('is_system_locked');
    sessionStorage.setItem('filial', '010101 CICOPAL GO');
    sessionStorage.setItem('tenantid', 'CICOPAL');
    modo.value = 'INTERNAL';
  });

  it('o ativo conferido sem rede fica guardado e sobe ao ativar a Base Oficial', async () => {
    // FASE 1 — BASE LOCAL (sem dados/internet): o inventariador confere no campo.
    await db.local_assets.put(ativoLocal() as never);

    expect(canPushToCloud()).toBe(false);
    const emLocal = await processDataSyncQueue();
    expect(emLocal.processedCount).toBe(0);
    expect(upsert).not.toHaveBeenCalled();

    // Nada se perdeu: o registo continua pendente no aparelho.
    const guardado = await db.local_assets.where('primarykey').equals('01010100000005000001').first();
    expect(guardado?._is_synced).toBe(0);

    // FASE 2 — o operador volta a ter rede e ativa a BASE OFICIAL.
    modo.value = 'SUPABASE';
    expect(canPushToCloud()).toBe(true);

    const naOficial = await processDataSyncQueue();
    expect(upsert).toHaveBeenCalledTimes(1);
    expect(naOficial.processedCount).toBe(1);

    // O GPS capturado no campo viaja no payload da subida.
    const payload = upsert.mock.calls[0][0] as Record<string, unknown>;
    expect(payload.primarykey).toBe('01010100000005000001');
    expect(payload.status).toBe('CONFERIDO');

    const sincronizado = await db.local_assets.where('primarykey').equals('01010100000005000001').first();
    expect(sincronizado?._is_synced).toBe(1);
  });
});
