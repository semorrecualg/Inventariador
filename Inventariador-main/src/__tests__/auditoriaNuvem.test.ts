// @vitest-environment jsdom
// ============================================================================
// auditoriaNuvem.test.ts — a trilha de auditoria tem destino durável (F2).
//
// Em Base Oficial, `logAuditEvent` fazia um `insert` direto com timeout de 2 s:
// uma falha de rede perdia o evento. Agora a linha nasce no Dexie e sobe em
// lotes por `upsert` com `client_event_id` (= `id` local), por isso o reenvio
// não duplica; uma recusa fica carimbada e a linha continua na fila.
// ============================================================================
import 'fake-indexeddb/auto';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const { modo, upsertMock, insertMock, selectMock, eqMock, fromMock } = vi.hoisted(() => {
  const upsertMock = vi.fn();
  const insertMock = vi.fn();
  const eqMock = vi.fn(
    (): { count: number; data: unknown[]; error: unknown } => ({ count: 0, data: [], error: null })
  );
  const selectMock = vi.fn(() => ({ eq: eqMock }));
  const fromMock = vi.fn(() => ({ upsert: upsertMock, insert: insertMock, select: selectMock }));
  return { modo: { value: 'INTERNAL' }, upsertMock, insertMock, selectMock, eqMock, fromMock };
});

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: vi.fn(() => true) }
}));

vi.mock('../services/supabaseService', () => ({
  supabase: { from: fromMock },
  getDatabaseMode: () => modo.value,
  // Mesma regra do serviço real: INTERNAL e INTERNAL_PLUS são base local.
  isOnlineDatabaseMode: (m?: string | null) => !String(m ?? modo.value).startsWith('INTERNAL')
}));

vi.mock('../utils/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }
}));

import { db } from '../services/sqliteService';
import {
  enviarFilaAuditoria,
  contarAuditoriaPendente,
  motivoDoBloqueioDaFila,
  mapearLogParaNuvem
} from '../services/auditoriaNuvem';

const EVENTO = {
  usuario: 'auditor@gbr.com.br',
  acao: 'CONFERENCIA',
  tabela: 'local_assets',
  registro_id: 'PK-1',
  details: 'ativo conferido',
  delta: JSON.stringify({ status: 'CONFERIDO' }),
  updated_at: '2026-11-23T10:00:00.000Z',
  _synced: 0
};

const semear = async (id: string, extra: Record<string, unknown> = {}) => {
  await db.audit_logs.put({ id, ...EVENTO, ...extra });
};

beforeEach(async () => {
  await db.audit_logs.clear();
  fromMock.mockClear();
  upsertMock.mockReset();
  upsertMock.mockResolvedValue({ error: null });
  insertMock.mockReset();
  insertMock.mockResolvedValue({ error: null });
  selectMock.mockReset();
  eqMock.mockReset();
  selectMock.mockReturnValue({ eq: eqMock });
  eqMock.mockReturnValue({ count: 0, data: [], error: null });
  modo.value = 'INTERNAL';
  localStorage.clear();
  sessionStorage.clear();
});

describe('fila da trilha — BASE LOCAL é hermética', () => {
  it('em BASE LOCAL não chama a nuvem e o evento fica por subir', async () => {
    await semear('LOG_INTERNAL');

    await expect(enviarFilaAuditoria()).resolves.toMatchObject({ success: true, enviados: 0 });

    expect(fromMock).not.toHaveBeenCalled();
    expect(await contarAuditoriaPendente()).toBe(1);
    expect((await db.audit_logs.get('LOG_INTERNAL'))?._synced).toBe(0);
  });
});

describe('fila da trilha — Base Oficial', () => {
  beforeEach(() => {
    modo.value = 'SUPABASE';
    localStorage.setItem('tenantid', 'CICOPAL');
  });

  it('envia por client_event_id e marca a linha como confirmada', async () => {
    await semear('LOG_1');

    const resultado = await enviarFilaAuditoria();

    expect(resultado).toMatchObject({ success: true, enviados: 1, falhados: 0, pendentes: 0 });
    expect(fromMock).toHaveBeenCalledWith('audit_logs');

    const [payload, opcoes] = upsertMock.mock.calls[0] as [
      Record<string, unknown>[],
      { onConflict: string; ignoreDuplicates?: boolean },
    ];
    // Append-only na nuvem (só SELECT/INSERT em audit_logs): ON CONFLICT DO
    // NOTHING, para o reenvio não exigir UPDATE nem reescrever a linha.
    expect(opcoes).toEqual({ onConflict: 'client_event_id', ignoreDuplicates: true });
    expect(payload).toHaveLength(1);
    expect(payload[0]).toMatchObject({
      client_event_id: 'LOG_1',
      user_email: 'auditor@gbr.com.br',
      action: 'CONFERENCIA',
      table_name: 'local_assets',
      record_id: 'PK-1',
      origin: 'APP',
      created_at: '2026-11-23T10:00:00.000Z',
      tenantid: 'CICOPAL',
      new_data: { status: 'CONFERIDO' }
    });

    expect((await db.audit_logs.get('LOG_1'))?._synced).toBe(1);
    expect(await contarAuditoriaPendente()).toBe(0);
  });

  it('sobe com o contrato do nascimento, mesmo com outro contrato activo no envio', async () => {
    await semear('LOG_NASCIDO', { tenantid: 'CICOPAL' });
    // O operador trocou de contrato antes de a fila subir.
    localStorage.setItem('tenantid', 'OUTRO_CONTRATO');

    await enviarFilaAuditoria();

    const [payload] = upsertMock.mock.calls[0][0] as Record<string, unknown>[];
    expect(payload.tenantid).toBe('CICOPAL');
  });

  it('envia old_data e new_data em colunas próprias', async () => {
    await semear('LOG_ESTADOS', {
      tenantid: 'CICOPAL',
      old_data: JSON.stringify({ status: 'PENDENTE' }),
      new_data: JSON.stringify({ status: 'CONFERIDO' })
    });

    await enviarFilaAuditoria();

    const [payload] = upsertMock.mock.calls[0][0] as Record<string, unknown>[];
    expect(payload.new_data).toEqual({ status: 'CONFERIDO' });
    expect(payload.old_data).toEqual({ status: 'PENDENTE' });
  });

  it('reenviar não duplica: sem pendentes, não há segundo upsert', async () => {
    await semear('LOG_2');

    await enviarFilaAuditoria();
    await expect(enviarFilaAuditoria()).resolves.toMatchObject({ enviados: 0, pendentes: 0 });

    expect(upsertMock).toHaveBeenCalledTimes(1);
  });

  it('recusa da nuvem mantém a linha na fila com o motivo carimbado', async () => {
    upsertMock.mockResolvedValue({ error: { message: 'column client_event_id does not exist' } });
    await semear('LOG_3');

    const resultado = await enviarFilaAuditoria();

    expect(resultado.success).toBe(false);
    expect(resultado.falhados).toBe(1);

    const linha = await db.audit_logs.get('LOG_3');
    expect(linha?._synced).toBe(0);
    expect(linha?._syncAttempts).toBe(1);
    expect(linha?._syncError).toContain('client_event_id');
    expect(await contarAuditoriaPendente()).toBe(1);
  });

  it('coluna que a nuvem não tem sai do lote e o evento sobe com o resto', async () => {
    upsertMock.mockResolvedValueOnce({
      error: {
        code: 'PGRST204',
        message: "Could not find the 'origin' column of 'audit_logs' in the schema cache"
      }
    });
    await semear('LOG_COLUNA');

    await expect(enviarFilaAuditoria()).resolves.toMatchObject({ success: true, enviados: 1 });

    expect(upsertMock).toHaveBeenCalledTimes(2);
    const segundoLote = upsertMock.mock.calls[1][0] as Record<string, unknown>[];
    expect(segundoLote[0]).not.toHaveProperty('origin');
    expect(segundoLote[0]).toMatchObject({ client_event_id: 'LOG_COLUNA', action: 'CONFERENCIA' });
    expect((await db.audit_logs.get('LOG_COLUNA'))?._synced).toBe(1);
  });

  it('sem o índice único de client_event_id o lote segue por insert', async () => {
    upsertMock.mockResolvedValue({
      error: {
        code: '42P10',
        message: 'there is no unique or exclusion constraint matching the ON CONFLICT specification'
      }
    });
    await semear('LOG_SEM_INDICE');

    await expect(enviarFilaAuditoria()).resolves.toMatchObject({ success: true, enviados: 1, falhados: 0 });

    expect(insertMock).toHaveBeenCalledTimes(1);
    const [loteInserido] = insertMock.mock.calls[0] as [Record<string, unknown>[]];
    expect(loteInserido[0]).toMatchObject({ client_event_id: 'LOG_SEM_INDICE' });
    expect((await db.audit_logs.get('LOG_SEM_INDICE'))?._synced).toBe(1);
  });

  it('sem o índice único, só envia os client_event_id que faltam na nuvem', async () => {
    upsertMock.mockResolvedValue({
      error: {
        code: '42P10',
        message: 'there is no unique or exclusion constraint matching the ON CONFLICT specification'
      }
    });
    selectMock.mockReturnValue({ eq: eqMock });
    eqMock.mockReturnValue({
      count: 1,
      data: [{ client_event_id: 'LOG_JA_EXISTE' }],
      error: null
    });
    await semear('LOG_JA_EXISTE');
    await semear('LOG_NOVO');

    const resultado = await enviarFilaAuditoria();

    expect(resultado).toMatchObject({ success: true, enviados: 1, falhados: 0 });

    expect(upsertMock).toHaveBeenCalledTimes(1);
    expect(insertMock).toHaveBeenCalledTimes(1);
    const loteInserido = insertMock.mock.calls[0][0] as Record<string, unknown>[];
    expect(loteInserido).toHaveLength(1);
    expect(String(loteInserido[0].client_event_id)).toBe('LOG_NOVO');
    expect((await db.audit_logs.get('LOG_JA_EXISTE'))?._synced).toBe(0);
    expect((await db.audit_logs.get('LOG_NOVO'))?._synced).toBe(1);
  });

  it('carimba o motivo na linha e o ecrã pode lê-lo', async () => {
    upsertMock.mockResolvedValue({
      error: { code: '42501', message: 'permission denied for table audit_logs' }
    });
    await semear('LOG_MOTIVO');

    await enviarFilaAuditoria();

    await expect(motivoDoBloqueioDaFila()).resolves.toContain('[42501]');
  });

  it('o carimbo da fila guarda o código real do PostgREST, não só a mensagem', async () => {
    upsertMock.mockResolvedValue({
      error: { code: '42501', message: 'permission denied for table audit_logs', hint: 'grant INSERT' }
    });
    await semear('LOG_CODIGO');

    const resultado = await enviarFilaAuditoria();

    expect(resultado.error).toContain(
      '[42501] permission denied for table audit_logs · dica: grant INSERT'
    );
    const linha = await db.audit_logs.get('LOG_CODIGO');
    expect(linha?._syncError).toContain('[42501]');
    expect(await contarAuditoriaPendente()).toBe(1);
  });
});

describe('mapeamento local → nuvem', () => {
  it('não rebenta com delta em texto livre e não inventa new_data', () => {
    const mapa = mapearLogParaNuvem(
      {
        id: 'LOG_X',
        usuario: 'auditor@gbr.com.br',
        acao: 'LOGIN',
        tabela: 'users',
        registro_id: 'U-1',
        details: 'login ok',
        delta: 'texto solto',
        updated_at: '2026-11-23T10:00:00.000Z'
      },
      null
    );

    expect(mapa).not.toHaveProperty('new_data');
    expect(mapa.client_event_id).toBe('LOG_X');
    // Linha legada (sem carimbo): usa o contrato activo como fallback.
    expect(mapa.tenantid).toBeNull();
  });

  it('linha legada com `delta` continua a alimentar `new_data`', () => {
    const mapa = mapearLogParaNuvem(
      {
        id: 'LOG_LEGADO',
        usuario: 'auditor@gbr.com.br',
        acao: 'CONFERENCIA',
        tabela: 'local_assets',
        registro_id: 'PK-1',
        details: 'conferido',
        delta: JSON.stringify({ status: 'CONFERIDO' }),
        updated_at: '2026-11-23T10:00:00.000Z'
      },
      'CICOPAL'
    );

    expect(mapa.new_data).toEqual({ status: 'CONFERIDO' });
    expect(mapa).not.toHaveProperty('old_data');
    expect(mapa.tenantid).toBe('CICOPAL');
  });
});
