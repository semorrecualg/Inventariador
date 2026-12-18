// @vitest-environment jsdom
// ENVIAR ESTE ATIVO AGORA: o botão do cartão corre a fila normal e responde
// pelo registo escolhido — subiu, já estava na nuvem, ou não subiu e porquê.
import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach, vi } from 'vitest';

vi.hoisted(() => {
  vi.stubEnv('VITE_SUPABASE_URL', 'https://fake.supabase.co');
  vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'fake-anon-key');
});

const ctx = vi.hoisted(() => ({
  modo: 'SUPABASE',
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
import { enviarAtivoAgora } from '../services/syncService';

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

describe('enviarAtivoAgora — tentar enviar um ativo agora', () => {
  beforeEach(async () => {
    ctx.modo = 'SUPABASE';
    ctx.upsert.mockReset().mockResolvedValue({ error: null });
    ctx.exigirGeracao.mockReset().mockResolvedValue(undefined);
    for (const t of [db.local_assets, db.ativos, db.audit_logs, db.sync_outbox]) await t.clear();
    localStorage.removeItem('is_system_locked');
    sessao();
  });

  it('envia o pendente escolhido e diz que subiu', async () => {
    await db.local_assets.put({ ...PENDENTE } as never);

    const resultado = await enviarAtivoAgora('PK-1');

    expect(resultado).toMatchObject({ sincronizado: true });
    expect(resultado.mensagem).toContain('Enviado agora');
    expect(ctx.upsert).toHaveBeenCalledTimes(1);
    await expect(db.local_assets.where('primarykey').equals('PK-1').first()).resolves.toMatchObject({ _is_synced: 1 });
  });

  it('só envia o ativo escolhido: os outros pendentes ficam como estavam', async () => {
    await db.local_assets.put({ ...PENDENTE } as never);
    await db.local_assets.put({ ...PENDENTE, id: 'PK-2', primarykey: 'PK-2', etiqueta: '000421' } as never);

    const resultado = await enviarAtivoAgora('PK-1');

    expect(resultado).toMatchObject({ sincronizado: true });
    expect(ctx.upsert).toHaveBeenCalledTimes(1);
    expect(ctx.upsert.mock.calls[0][0]).toMatchObject({ primarykey: 'PK-1' });
    await expect(db.local_assets.where('primarykey').equals('PK-1').first()).resolves.toMatchObject({ _is_synced: 1 });
    await expect(db.local_assets.where('primarykey').equals('PK-2').first()).resolves.toMatchObject({ _is_synced: 0 });
  });

  it('um ativo já igual à nuvem não é reenviado', async () => {
    await db.local_assets.put({ ...PENDENTE, _is_synced: 1 } as never);

    const resultado = await enviarAtivoAgora('PK-1');

    expect(resultado).toMatchObject({ sincronizado: true });
    expect(resultado.mensagem).toContain('já está igual');
    expect(ctx.upsert).not.toHaveBeenCalled();
  });

  it('em Base Local não envia e diz o motivo', async () => {
    ctx.modo = 'INTERNAL';
    await db.local_assets.put({ ...PENDENTE } as never);

    const resultado = await enviarAtivoAgora('PK-1');

    expect(resultado.sincronizado).toBe(false);
    expect(resultado.mensagem).toContain('Base Local');
    expect(ctx.upsert).not.toHaveBeenCalled();
    await expect(db.local_assets.where('primarykey').equals('PK-1').first()).resolves.toMatchObject({ _is_synced: 0 });
  });

  it('ativo que não está no aparelho não é enviado', async () => {
    const resultado = await enviarAtivoAgora('NAO-EXISTE');

    expect(resultado.sincronizado).toBe(false);
    expect(resultado.mensagem).toContain('não está guardado no aparelho');
    expect(ctx.upsert).not.toHaveBeenCalled();
  });
});
