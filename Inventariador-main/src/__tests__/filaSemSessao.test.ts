// @vitest-environment jsdom
// ============================================================================
// filaSemSessao.test.ts — a fila de fotos e a fila de campanhas param antes do
// primeiro pedido quando o aparelho não tem sessão da nuvem.
//
// Antes só `processDataSyncQueue` tinha o portão. Nas fotos cada ciclo subia
// `attempts` e ao chegar a 3 o item era expurgado — a foto perdia-se sem nunca
// ter sido enviada com token. Nas campanhas o DELETE/UPDATE saía como `anon` e
// recebia 42501 a cada ciclo.
// ============================================================================
import 'fake-indexeddb/auto';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import localforage from 'localforage';

const { fromMock, uploadMock, semSessao } = vi.hoisted(() => ({
  fromMock: vi.fn(),
  uploadMock: vi.fn(),
  semSessao: { value: true }
}));

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: vi.fn(() => true) }
}));

vi.mock('../services/supabaseService', () => {
  class SessaoNuvemAusenteError extends Error {
    constructor() {
      super('Sem sessão da nuvem neste aparelho — saia e entre com e-mail e senha para enviar.');
      this.name = 'SessaoNuvemAusenteError';
    }
  }
  return {
    supabase: {
      from: fromMock,
      storage: { from: vi.fn(() => ({ upload: uploadMock })) }
    },
    registerCampaignSyncQueueDelegate: vi.fn(),
    getDatabaseMode: () => 'SUPABASE',
    isOnlineDatabaseMode: () => true,
    fetchCloudDeletedKeys: vi.fn(async () => new Set<string>()),
    fetchCloudConflictRows: vi.fn(async () => new Map<string, Record<string, unknown>>()),
    chaveDaNuvem: (t: unknown, p: unknown) => `${String(t || '').trim().toUpperCase()}|${String(p || '').trim()}`,
    isQuotaExceededError: () => false,
    exigirGeracaoBaseCorrente: vi.fn(async () => {}),
    estadoDaSessaoNuvem: vi.fn(async () => (semSessao.value ? 'ausente' : 'autenticada')),
    garantirSessaoNuvemParaEnvio: vi.fn(async () => {
      if (semSessao.value) throw new SessaoNuvemAusenteError();
    }),
    SessaoNuvemAusenteError
  };
});

vi.mock('../services/sqliteService', () => ({
  db: {},
  sqliteService: {
    isImportingBatch: false,
    getIsInitialized: () => true,
    logAuditEvent: vi.fn(),
    markAssetsSynced: vi.fn(),
    persist: vi.fn()
  }
}));

vi.mock('../utils/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }
}));

import {
  photoSyncManager,
  processCampaignSyncQueue,
  getPendingSyncItems,
  getPendingCampaignSyncItems
} from '../services/syncService';

const fotoQueue = localforage.createInstance({
  name: 'GBR_Audit_v24',
  storeName: 'gbr_photo_sync_queue'
});

const campanhaQueue = localforage.createInstance({
  name: 'GBR_Audit_v24',
  storeName: 'gbr_campaign_sync_queue'
});

const itemDeFoto = (id: string, attempts: number, timestamp: number) => ({
  id,
  assetId: `ATIVO-${id}`,
  tenantid: 'CICOPAL',
  photoBlob: new Blob(['x'], { type: 'image/jpeg' }),
  timestamp,
  attempts
});

describe('sem sessão da nuvem, as filas param antes do primeiro pedido', () => {
  beforeEach(async () => {
    semSessao.value = true;
    fromMock.mockReset();
    uploadMock.mockReset();
    await fotoQueue.clear();
    await campanhaQueue.clear();
    localStorage.clear();
    sessionStorage.clear();
    localStorage.setItem('app_database_mode', 'SUPABASE');
    localStorage.setItem('gbr_user_session', JSON.stringify({
      id: 'u-1',
      email: 'semorr@gmail.com',
      tenantid: 'CICOPAL'
    }));
    sessionStorage.setItem('filial', '010101 CICOPAL GO');
  });

  it('a fila de fotos não sobe nada e não gasta tentativas', async () => {
    await fotoQueue.setItem('foto-1', itemDeFoto('foto-1', 2, 1));
    await fotoQueue.setItem('foto-2', itemDeFoto('foto-2', 0, 2));

    const result = await photoSyncManager.processPhotoSyncQueue();

    expect(result).toEqual({ success: false, uploadCount: 0, failedCount: 0 });
    expect(uploadMock).not.toHaveBeenCalled();

    // Nada expurgado e nenhuma tentativa gasta: a foto espera a entrada.
    const restantes = await getPendingSyncItems();
    expect(restantes.map((item) => item.attempts)).toEqual([2, 0]);
  });

  it('a fila de campanhas não faz DELETE nem UPDATE sem sessão', async () => {
    await campanhaQueue.setItem('camp-1', {
      id: 'camp-1',
      campaignId: 'camp-a',
      action: 'DELETE',
      timestamp: 1
    });

    const result = await processCampaignSyncQueue();

    expect(result).toEqual({ success: false, processedCount: 0 });
    expect(fromMock).not.toHaveBeenCalled();
    expect((await getPendingCampaignSyncItems()).map((item) => item.id)).toEqual(['camp-1']);
  });

  it('com sessão, a fila de campanhas volta a tentar o DELETE', async () => {
    semSessao.value = false;
    const eq = vi.fn().mockResolvedValue({ error: null });
    const del = vi.fn(() => ({ eq }));
    fromMock.mockReturnValue({ delete: del } as never);
    await campanhaQueue.setItem('camp-2', {
      id: 'camp-2',
      campaignId: 'camp-b',
      action: 'DELETE',
      timestamp: 1
    });

    const result = await processCampaignSyncQueue();

    expect(del).toHaveBeenCalled();
    expect(result).toEqual({ success: true, processedCount: 1 });
    expect(await getPendingCampaignSyncItems()).toEqual([]);
  });
});
