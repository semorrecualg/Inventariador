/** @vitest-environment jsdom */
// ============================================================================
// auditoriaNuvem.test.ts — trilha de auditoria com deduplicação por
// client_event_id e fallback de insert só quando o upsert falha com 42P10.
// ============================================================================

import 'fake-indexeddb/auto';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const { modo, upsertMock, insertMock, selectMock, eqMock, fromMock } = vi.hoisted(() => {
  const upsertMock = vi.fn();
  const insertMock = vi.fn();
  const selectMock = vi.fn(() => ({ eq: vi.fn(() => ({ count: 0, data: [], error: null })) }));
  const eqMock = vi.fn(() => ({ count: 0, data: [], error: null }));
  const fromMock = vi.fn(() => ({ upsert: upsertMock, select: selectMock, insert: insertMock }));
  return { modo: { value: 'INTERNAL' }, upsertMock, insertMock, selectMock, eqMock, fromMock };
});

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: vi.fn(() => true) }
}));

vi.mock('../services/supabaseService', () => ({
  supabase: { from: fromMock },
  getDatabaseMode: () => modo.value,
  isOnlineDatabaseMode: (m?: string | null) => !String(m ?? modo.value).startsWith('INTERNAL')
}));

vi.mock('../utils/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }
}));

import { db } from '../services/sqliteService';
import { enviarFilaAuditoria, contarAuditoriaPendente, mapearLogParaNuvem } from '../services/auditoriaNuvem';

const eventoBase = {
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
  await db.audit_logs.put({ id, ...eventoBase, ...extra });
};

beforeEach(async () => {
  await db.audit_logs.clear();
  vi.clearAllMocks();
  upsertMock.mockReset();
  upsertMock.mockResolvedValue({ error: null });
  insertMock.mockReset();
  insertMock.mockResolvedValue({ error: null });
  modo.value = 'INTERNAL';
  localStorage.clear();
  sessionStorage.clear();
});

describe('fila da trilha', () => {
  describe('BASE LOCAL é hermética', () => {
    it('em BASE LOCAL não chama a nuvem e o evento fica por subir', async () => {
      await semear('LOG_INTERNAL');

      await expect(enviarFilaAuditoria()).resolves.toMatchObject({
        success: true,
        enviados: 0
      });

      expect(fromMock).not.toHaveBeenCalled();
      expect(await contarAuditoriaPendente()).toBe(1);
      expect((await db.audit_logs.get('LOG_INTERNAL'))?._synced).toBe(0);
    });
  });

  describe('Base Oficial', () => {
    beforeEach(() => {
      modo.value = 'SUPABASE';
      localStorage.setItem('tenantid', 'CICOPAL');
      fromMock.mockReturnValue({
        upsert: upsertMock,
        select: selectMock,
        insert: insertMock
      });
      selectMock.mockReset();
      selectMock.mockReturnValue({ eq: eqMock });
    });

    it('envia por client_event_id e marca a linha como confirmada', async () => {
      await semear('LOG_1');

      const resultado = await enviarFilaAuditoria();

      expect(resultado).toMatchObject({
        success: true,
        enviados: 1,
        falhados: 0,
        pendentes: 0
      });
      expect(fromMock).toHaveBeenCalledWith('audit_logs');

      const [payload, opcoes] = upsertMock.mock.calls[0] as [
        Record<string, unknown>[],
        { onConflict: string; ignoreDuplicates?: boolean }
      ];
      expect(opcoes).toEqual({
        onConflict: 'client_event_id',
        ignoreDuplicates: true
      });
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
      await expect(enviarFilaAuditoria()).resolves.toMatchObject({
        enviados: 0,
        pendentes: 0
      });

      expect(upsertMock).toHaveBeenCalledTimes(1);
    });

    it('recusa da nuvem mantém a linha na fila com o motivo carimbado', async () => {
      upsertMock.mockResolvedValue({
        error: { message: 'column client_event_id does not exist' }
      });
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

    it('coluna que a nuvem não tem sai do lote e o evento sobra com o resto', async () => {
      upsertMock.mockResolvedValueOnce({
        error: {
          code: 'PGRST204',
          message: "Could not find the 'origin' column of 'audit_logs' in the schema cache"
        }
      });
      await semear('LOG_COLUNA');

      await expect(enviarFilaAuditoria()).resolves.toMatchObject({
        success: true,
        enviados: 1
      });

      expect(upsertMock).toHaveBeenCalledTimes(2);
      const segundoLote = upsertMock.mock.calls[1][0] as Record<string, unknown>[];
      expect(segundoLote[0]).not.toHaveProperty('origin');
      expect(segundoLote[0]).toMatchObject({
        client_event_id: 'LOG_COLUNA',
        action: 'CONFERENCIA'
      });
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

      await expect(enviarFilaAuditoria()).resolves.toMatchObject({
        success: true,
        enviados: 1,
        falhados: 0
      });

      expect(insertMock).toHaveBeenCalledTimes(1);
      const [loteInserido] = insertMock.mock.calls[0] as [Record<string, unknown>[]];
      expect(loteInserido[0]).toMatchObject({ client_event_id: 'LOG_SEM_INDICE' });
      expect((await db.audit_logs.get('LOG_SEM_INDICE'))?._synced).toBe(1);
    });

    it('sem o índice único, só envia os client_event_id que faltam na nuvem', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      vi.spyOn(console, 'error').mockImplementation(() => {});

      upsertMock.mockResolvedValue({
        error: {
          code: '42P10',
          message: 'there is no unique or exclusion constraint matching the ON CONFLICT specification'
        }
      });
      selectMock.mockReturnValue({ eq: eqMock });
      eqMock.mockReturnValue({
        count: 1,
        data: [{ client_event_id: 'LOG_JA_EXISTE' } as { client_event_id: string }] as unknown as never[],
        error: null
      });

      await semear('LOG_JA_EXISTE');
      await semear('LOG_NOVO');

      const resultado = await enviarFilaAuditoria();

      expect(resultado).toMatchObject({
        success: true,
        enviados: 1
      });

      expect(upsertMock).toHaveBeenCalledTimes(1);
      expect(insertMock).toHaveBeenCalledTimes(1);
      const loteInserido = insertMock.mock.calls[0][0] as Record<string, unknown>[];
      expect(loteInserido).toHaveLength(1);
      expect(String(loteInserido[0].client_event_id)).toBe('LOG_NOVO');
      expect((await db.audit_logs.get('LOG_JA_EXISTE'))?._synced).toBe(0);
      expect((await db.audit_logs.get('LOG_NOVO'))?._synced).toBe(1);
    });



    it('sem sessão, a fila devolve falha e mantém os eventos na fila', async () => {
      vi.spyOn(console, 'table').mockImplementation(() => {});
      vi.spyOn(console, 'log').mockImplementation(() => {});

      upsertMock.mockResolvedValue({
        error: {
          code: '42501',
          message: 'permission denied'
        }
      });

      await semear('LOG_COM_SESSAO');
      await semear('LOG_SEM_SESSAO');

      await expect(enviarFilaAuditoria()).resolves.toMatchObject({
        success: false, enviados: 0, falhados: 2
      });

      expect(upsertMock).toHaveBeenCalledTimes(1);
      expect(insertMock).not.toHaveBeenCalled();
      expect(eqMock).not.toHaveBeenCalled();
    });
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
    expect(mapa.tenantid).toBeNull();
  });

  it('linha legada com delta continua a alimentar new_data', () => {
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
