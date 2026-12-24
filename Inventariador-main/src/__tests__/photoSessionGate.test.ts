// @vitest-environment jsdom
// ============================================================================
// photoSessionGate.test.ts — a fila de fotos exige sessão de nuvem.
//
// Antes, `photoSyncManager.processPhotoSyncQueue` só chamava `canPushToCloud()`
// (modo de base + blindagem). Com a sessão expirada, cada upload ia como `anon`
// e o Storage respondia 42501: a tentativa contava e, à terceira, o item era
// expurgado — a foto perdia-se.
//
// Agora a fila para antes de tocar na nuvem e antes de incrementar tentativas.
// O pendente fica guardado para quando o operador entrar de novo.
// ============================================================================
import 'fake-indexeddb/auto';
import localforage from 'localforage';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const { sessao, fromMock, uploadMock, markSyncedMock, logAuditMock, ErroSessao } = vi.hoisted(() => ({
  sessao: { ausente: false },
  fromMock: vi.fn(),
  uploadMock: vi.fn(async () => ({ error: null })),
  markSyncedMock: vi.fn(async () => {}),
  logAuditMock: vi.fn(async () => {}),
  ErroSessao: class SessaoNuvemAusenteError extends Error {
    constructor(message = 'Sem sessão da nuvem neste aparelho — saia e entre com e-mail e senha para enviar.') {
      super(message);
      this.name = 'SessaoNuvemAusenteError';
    }
  }
}));

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: vi.fn(() => true) }
}));

vi.mock('../services/supabaseService', () => ({
  supabase: {
    from: fromMock,
    storage: { from: vi.fn(() => ({ upload: uploadMock })) }
  },
  registerCampaignSyncQueueDelegate: vi.fn(),
  getDatabaseMode: () => 'SUPABASE',
  isOnlineDatabaseMode: (m?: string | null) => String(m ?? 'SUPABASE') === 'SUPABASE',
  fetchCloudDeletedKeys: vi.fn(async () => new Set<string>()),
  fetchCloudConflictRows: vi.fn(async () => new Map<string, Record<string, unknown>>()),
  chaveDaNuvem: (t: unknown, p: unknown) => `${String(t ?? '')}|${String(p ?? '')}`,
  isQuotaExceededError: () => false,
  exigirGeracaoBaseCorrente: vi.fn(async () => {}),
  estadoDaSessaoNuvem: async () => (sessao.ausente ? 'ausente' : 'autenticada'),
  garantirSessaoNuvemParaEnvio: async () => {
    if (sessao.ausente) throw new ErroSessao();
  },
  SessaoNuvemAusenteError: ErroSessao
}));

vi.mock('../services/sqliteService', () => ({
  db: {},
  sqliteService: {
    isImportingBatch: false,
    getIsInitialized: () => true,
    logAuditEvent: logAuditMock,
    markAssetsSynced: markSyncedMock,
    persist: vi.fn(async () => {})
  }
}));

vi.mock('../utils/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }
}));

import { photoSyncManager, getPendingSyncItems } from '../services/syncService';

/** Mesma instância que o serviço usa (nome e store de `syncService`). */
const photoQueue = localforage.createInstance({
  name: 'GBR_Audit_v24',
  storeName: 'gbr_photo_sync_queue'
});

const fotoPendente = (id: string) => ({
  id,
  assetId: 'PK-1',
  tenantid: 'CICOPAL',
  photoBlob: new Blob(['x'], { type: 'image/jpeg' }),
  timestamp: Date.now(),
  attempts: 0
});

describe('fila de fotos — portão de sessão', () => {
  beforeEach(async () => {
    await photoQueue.clear();
    uploadMock.mockClear();
    markSyncedMock.mockClear();
    fromMock.mockClear();
    localStorage.clear();
    sessionStorage.clear();
    localStorage.setItem('gbr_user_session', JSON.stringify({ id: 'u-1', email: 'semorr@gmail.com', tenantid: 'CICOPAL' }));
    sessionStorage.setItem('filial', '010101 CICOPAL GO');
  });

  it('sem sessão não tenta upload, não incrementa tentativas e não expurga', async () => {
    sessao.ausente = true;
    await photoQueue.setItem('foto-1', fotoPendente('foto-1'));

    const result = await photoSyncManager.processPhotoSyncQueue();

    expect(result).toEqual({ success: false, uploadCount: 0, failedCount: 0 });
    expect(uploadMock).not.toHaveBeenCalled();
    // O item continua na fila, intacto: nada foi tentado nem descartado.
    const fila = await getPendingSyncItems();
    expect(fila).toHaveLength(1);
    expect(fila[0].attempts).toBe(0);
    expect(fila[0].error).toBeUndefined();
  });

  it('com sessão a fila envia e limpa o item', async () => {
    sessao.ausente = false;
    await photoQueue.setItem('foto-2', fotoPendente('foto-2'));

    const result = await photoSyncManager.processPhotoSyncQueue();

    expect(uploadMock).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ success: true, uploadCount: 1, failedCount: 0 });
    expect(await getPendingSyncItems()).toHaveLength(0);
  });
});
