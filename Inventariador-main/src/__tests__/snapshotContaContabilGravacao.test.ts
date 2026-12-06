// @vitest-environment jsdom
// ============================================================================
// snapshotContaContabilGravacao.test.ts — a conta contábil DENTRO do laudo.
//
// O laudo final arquiva as linhas que leu: no modo local a linha crua do Dexie
// (só `contacontabil`, sem alias) e, na nuvem, a linha crua do Postgres. Gravar
// assim deixava o documento sem o campo que a impressão consulta; a conta só
// aparecia porque `AssetPrintView` a resolvia por fallback. A gravação passa a
// normalizar pelo MESMO caminho de leitura (`toReactAsset` no Dexie, regra
// única `comContaContabilNormalizada` no JSONB), para que os laudos novos
// levem a conta nos dois nomes e não dependam de quem os lê.
// ============================================================================
import 'fake-indexeddb/auto';
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.hoisted(() => {
  vi.stubEnv('VITE_SUPABASE_URL', 'https://fake.supabase.co');
  vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'fake-anon-key');
});

const { getCampaignsMock, getAllAssetsMock, snapshotPutMock } = vi.hoisted(() => ({
  getCampaignsMock: vi.fn().mockResolvedValue([]),
  getAllAssetsMock: vi.fn().mockResolvedValue([]),
  snapshotPutMock: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('../services/sqliteService', () => ({
  db: {
    campaigns: { get: vi.fn().mockResolvedValue(null) },
    campaign_snapshots: {
      put: snapshotPutMock,
      where: vi.fn(() => ({ equals: vi.fn(() => ({ toArray: vi.fn().mockResolvedValue([]) })) })),
    },
  },
  sqliteService: {
    isImportingBatch: false,
    getIsInitialized: () => true,
    getCampaigns: getCampaignsMock,
    getAllAssets: getAllAssetsMock,
    saveCampaign: vi.fn().mockResolvedValue(undefined),
    persist: vi.fn().mockResolvedValue(undefined),
    logAuditEvent: vi.fn().mockResolvedValue(undefined),
  },
}));

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: vi.fn(() => true) },
}));

vi.mock('../utils/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import * as supabaseModule from '../services/supabaseService';

const client = supabaseModule.supabase as unknown as { from: (table: string) => unknown };
const campaignRow = { id: 'camp-a', tenantid: 'cicopal', filial: '010101 cicopal go' };

/** Linha crua do Dexie: o canónico é `contacontabil`; o alias não existe. */
const linhaDexie = (over: Record<string, unknown> = {}) => ({
  id: 'a1',
  primarykey: 'a1',
  filial: '010101 CICOPAL GO',
  status: 'PENDENTE',
  etiqueta: '004229',
  _conferido: 1,
  ...over,
});

/** Linha crua do Postgres: a conta chega no canónico `contacontabil`. */
const linhaPostgres = (over: Record<string, unknown> = {}) => ({
  id: 'a1',
  primarykey: 'a1',
  tenantid: 'cicopal',
  filial: '010101 cicopal go',
  status: 'PENDENTE',
  etiqueta: '004229',
  ...over,
});

const stubCloud = (rows: Record<string, unknown>[]) => {
  const insertSnapshot = vi.fn().mockResolvedValue({ error: null });
  const updateCampaign = vi.fn(() => ({ eq: vi.fn().mockResolvedValue({ error: null }) }));

  const from = vi.spyOn(client, 'from').mockImplementation((table: string) => {
    if (table === 'campaigns') {
      return {
        select: () => ({ eq: () => ({ single: async () => ({ data: campaignRow }) }) }),
        update: updateCampaign,
      };
    }
    if (table === 'assets') {
      return { select: () => ({ eq: () => ({ eq: async () => ({ data: rows, error: null }) }) }) };
    }
    if (table === 'campaign_snapshots') {
      return { insert: insertSnapshot };
    }
    return {};
  });

  return { from, insertSnapshot };
};

const ativosArquivados = (insertSnapshot: { mock: { calls: unknown[][] } }) => {
  const argumento = insertSnapshot.mock.calls[0][0];
  const inserido = (Array.isArray(argumento) ? argumento[0] : argumento) as Record<string, unknown>;
  return inserido.assets_data as Record<string, unknown>[];
};

const copiaLocal = () => {
  const row = snapshotPutMock.mock.calls[0][0] as Record<string, unknown>;
  return JSON.parse(String(row.assets_data)) as Record<string, unknown>[];
};

const modoLocal = () => {
  localStorage.setItem('app_database_mode', 'INTERNAL');
  localStorage.setItem('app_last_tenant', 'CICOPAL');
  getCampaignsMock.mockResolvedValue([{ id: 'camp-a', filial: '010101 CICOPAL GO' }]);
};

describe('createCampaignSnapshot — conta contábil gravada no laudo local', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    getCampaignsMock.mockClear();
    getAllAssetsMock.mockClear();
    snapshotPutMock.mockClear();
  });

  it('grava os dois nomes da conta a partir da linha crua do Dexie', async () => {
    modoLocal();
    getAllAssetsMock.mockResolvedValue([
      linhaDexie({ id: 'a1', primarykey: 'a1', contacontabil: '1.02.01.01.03' }),
      linhaDexie({ id: 'a2', primarykey: 'a2', conta_contabil: '2.03.04.05' }),
      linhaDexie({ id: 'a3', primarykey: 'a3', contacontabil: 'NULL' }),
      linhaDexie({ id: 'a4', primarykey: 'a4', contacontabil: '   ' }),
    ]);

    const ok = await supabaseModule.createCampaignSnapshot('camp-a', 'ana@gbr.com');

    expect(ok).toBe(true);
    const [a1, a2, a3, a4] = copiaLocal();

    // Canónico preenchido → os dois campos, já sem fallback nenhum na leitura.
    expect(a1).toMatchObject({ contacontabil: '1.02.01.01.03', conta_contabil: '1.02.01.01.03' });
    // Alias como único recurso → o canónico também fica preenchido.
    expect(a2).toMatchObject({ contacontabil: '2.03.04.05', conta_contabil: '2.03.04.05' });
    // `NULL` literal e espaços não inventam conta.
    expect(a3).toMatchObject({ contacontabil: '', conta_contabil: '' });
    expect(a4).toMatchObject({ contacontabil: '', conta_contabil: '' });

    // A linha gravada é a do caminho único de leitura (booleano já traduzido),
    // não a linha crua do Dexie.
    expect(a1._conferido).toBe(true);
    // E o documento leva o alias no próprio JSON: a impressão não precisa de
    // resolver o par canónico/alias para mostrar a conta.
    expect(Object.prototype.hasOwnProperty.call(a1, 'conta_contabil')).toBe(true);
  });
});

describe('createCampaignSnapshot — conta contábil gravada no laudo da nuvem', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    localStorage.removeItem('app_database_mode');
    snapshotPutMock.mockClear();
  });

  it('grava os dois nomes da conta sem reescrever a identidade fiscal', async () => {
    const cloud = stubCloud([
      linhaPostgres({ id: 'a1', primarykey: 'a1', contacontabil: '1.02.01.01.03', conferido: true }),
      linhaPostgres({ id: 'a2', primarykey: 'a2', conta_contabil: '2.03.04.05' }),
    ]);

    const ok = await supabaseModule.createCampaignSnapshot('camp-a', 'ana@gbr.com');

    expect(ok).toBe(true);
    const [a1, a2] = ativosArquivados(cloud.insertSnapshot);

    expect(a1).toMatchObject({ contacontabil: '1.02.01.01.03', conta_contabil: '1.02.01.01.03' });
    expect(a2).toMatchObject({ contacontabil: '2.03.04.05', conta_contabil: '2.03.04.05' });

    // Identidade intacta dentro do documento: minúsculas como no Postgres, sem
    // `unitid` legado — a normalização da conta não alarga o que se arquiva.
    expect(a1.tenantid).toBe('cicopal');
    expect(a1.filial).toBe('010101 cicopal go');
    expect(a1.unitid).toBeUndefined();
    expect(a1._conferido).toBe(true);

    // A cópia local do laudo leva o mesmo documento normalizado.
    const [c1] = copiaLocal();
    expect(c1).toMatchObject({ contacontabil: '1.02.01.01.03', conta_contabil: '1.02.01.01.03' });
  });
});
