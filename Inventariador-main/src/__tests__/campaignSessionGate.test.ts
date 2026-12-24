// @vitest-environment jsdom
// ============================================================================
// campaignSessionGate.test.ts — a fila de campanhas exige sessão de nuvem.
//
// Antes, `processCampaignSyncQueue` só chamava `canPushToCloud()`. Sem sessão o
// DELETE/UPDATE ia como `anon`, era recusado e o erro ficava apenas no log: o
// operador não via aviso nenhum e a campanha continuava pendente em silêncio.
//
// Agora a fila para antes de tocar na nuvem e o aviso «sem sessão · entrar»
// sobe pelo portão. O item espera pela próxima entrada com sessão.
// ============================================================================
import 'fake-indexeddb/auto';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const { sessao, fromMock, deleteEqMock, updateEqMock, ErroSessao } = vi.hoisted(() => ({
  sessao: { ausente: false },
  fromMock: vi.fn(),
  deleteEqMock: vi.fn(async () => ({ error: null })),
  updateEqMock: vi.fn(async () => ({ error: null })),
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
    storage: { from: vi.fn() }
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
    logAuditEvent: vi.fn(async () => {}),
    markAssetsSynced: vi.fn(async () => {}),
    persist: vi.fn(async () => {})
  }
}));

vi.mock('../utils/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }
}));

import {
  addCampaignToSyncQueue,
  getPendingCampaignSyncItems,
  processCampaignSyncQueue
} from '../services/syncService';

/** `from('campaigns')` com `delete()`/`update()` a devolver o mock de `.eq()`. */
const montarNuvem = () => {
  fromMock.mockImplementation(() => ({
    delete: () => ({ eq: deleteEqMock }),
    update: () => ({ eq: updateEqMock })
  }));
};

describe('fila de campanhas — portão de sessão', () => {
  beforeEach(async () => {
    fromMock.mockReset();
    deleteEqMock.mockClear();
    updateEqMock.mockClear();
    localStorage.clear();
    sessionStorage.clear();
    localStorage.setItem('gbr_user_session', JSON.stringify({ id: 'u-1', email: 'semorr@gmail.com', tenantid: 'CICOPAL' }));
    sessionStorage.setItem('filial', '010101 CICOPAL GO');
    montarNuvem();
    // A fila pode ter itens de outros testes: esvazia com sessão presente.
    sessao.ausente = false;
    await processCampaignSyncQueue();
  });

  it('sem sessão não faz DELETE e mantém o item na fila', async () => {
    sessao.ausente = true;
    // `navigator.onLine` falso evita que o enfileirar dispare o ciclo.
    const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    await addCampaignToSyncQueue('camp-sem-sessao', 'DELETE');
    onLine.mockReturnValue(true);

    const result = await processCampaignSyncQueue();

    expect(result).toEqual({ success: false, processedCount: 0 });
    expect(fromMock).not.toHaveBeenCalled();
    expect(deleteEqMock).not.toHaveBeenCalled();
    expect((await getPendingCampaignSyncItems()).some(i => i.campaignId === 'camp-sem-sessao')).toBe(true);
  });

  it('com sessão faz o DELETE e tira o item da fila', async () => {
    sessao.ausente = false;
    const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    await addCampaignToSyncQueue('camp-com-sessao', 'DELETE');
    onLine.mockReturnValue(true);

    const result = await processCampaignSyncQueue();

    expect(deleteEqMock).toHaveBeenCalledWith('id', 'camp-com-sessao');
    expect(result.success).toBe(true);
    expect((await getPendingCampaignSyncItems()).some(i => i.campaignId === 'camp-com-sessao')).toBe(false);
  });
});
