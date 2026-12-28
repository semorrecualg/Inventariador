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

const { modo, upsertMock, insertMock, selectMock, eqMock, rangeMock, fromMock } = vi.hoisted(() => {
  const upsertMock = vi.fn();
  const insertMock = vi.fn();
  // A leitura dos ids encadeia `.select().eq().order().range()`: cada página
  // é respondida por `rangeMock`.
  const rangeMock = vi.fn(async (): Promise<{ data: unknown[] | null; error: unknown }> => ({
    data: [],
    error: null
  }));
  const eqMock = vi.fn(() => ({ order: vi.fn(() => ({ range: rangeMock })) }));
  const selectMock = vi.fn(() => ({ eq: eqMock }));
  const fromMock = vi.fn(() => ({ upsert: upsertMock, insert: insertMock, select: selectMock }));
  return { modo: { value: 'INTERNAL' }, upsertMock, insertMock, selectMock, eqMock, rangeMock, fromMock };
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

import { db, construirAuditoria } from '../services/sqliteService';
import {
  enviarFilaAuditoria,
  contarAuditoriaPendente,
  contarAuditoriaDeLado,
  devolverEventosDeLado,
  motivoDoBloqueioDaFila,
  mapearLogParaNuvem,
  esperaDaTentativa,
  IDS_POR_PAGINA,
  LOTE_AUDITORIA,
  MAXIMO_PAGINAS_IDS,
  MAXIMO_LOTES_POR_CICLO,
  MAXIMO_TENTATIVAS_AUDITORIA,
  ESPERA_BASE_RETENTATIVA_MS,
  TEMPO_LIMITE_ENVIO_MS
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
  rangeMock.mockReset();
  selectMock.mockReturnValue({ eq: eqMock });
  eqMock.mockReturnValue({ order: vi.fn(() => ({ range: rangeMock })) });
  rangeMock.mockResolvedValue({ data: [], error: null });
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
    // A leitura só devolve o id que já existe: o LOG_JA_EXISTE já está na
    // nuvem e o LOG_NOVO não.
    rangeMock.mockResolvedValue({ data: [{ client_event_id: 'LOG_JA_EXISTE' }], error: null });
    await semear('LOG_JA_EXISTE');
    await semear('LOG_NOVO');

    const resultado = await enviarFilaAuditoria();

    // Dois confirmados: o que já estava na nuvem (a leitura provou-o) e o que
    // foi inserido agora.
    expect(resultado).toMatchObject({ success: true, enviados: 2, falhados: 0, pendentes: 0 });

    expect(upsertMock).toHaveBeenCalledTimes(1);
    expect(insertMock).toHaveBeenCalledTimes(1);
    const loteInserido = insertMock.mock.calls[0][0] as Record<string, unknown>[];
    expect(loteInserido).toHaveLength(1);
    expect(String(loteInserido[0].client_event_id)).toBe('LOG_NOVO');
    expect((await db.audit_logs.get('LOG_JA_EXISTE'))?._synced).toBe(1);
    expect((await db.audit_logs.get('LOG_NOVO'))?._synced).toBe(1);
  });

  it('sem o índice único, o lote que já está todo na nuvem fica confirmado', async () => {
    // Sem o índice único, a fila lê os ids do contrato. Se o lote inteiro já
    // lá está, nada era inserido e nada era confirmado: as linhas ficavam
    // `_synced = 0` em todos os ciclos, para sempre.
    upsertMock.mockResolvedValue({
      error: {
        code: '42P10',
        message: 'there is no unique or exclusion constraint matching the ON CONFLICT specification'
      }
    });
    rangeMock.mockResolvedValue({
      data: [{ client_event_id: 'LOG_JA_LA' }, { client_event_id: 'LOG_JA_LA_2' }],
      error: null
    });
    await semear('LOG_JA_LA', { updated_at: '2026-11-23T08:00:00.000Z' });
    await semear('LOG_JA_LA_2', { updated_at: '2026-11-23T09:00:00.000Z' });

    const resultado = await enviarFilaAuditoria();

    expect(resultado).toMatchObject({ success: true, enviados: 2, falhados: 0, pendentes: 0 });
    expect(insertMock).not.toHaveBeenCalled();
    expect(upsertMock).toHaveBeenCalledTimes(1);
    for (const id of ['LOG_JA_LA', 'LOG_JA_LA_2']) {
      const linha = await db.audit_logs.get(id);
      expect(linha?._synced).toBe(1);
      expect(linha?._syncError ?? null).toBeNull();
      expect(linha?._syncAttempts ?? 0).toBe(0);
    }
    expect(await contarAuditoriaPendente()).toBe(0);
  });

  it('leitura dos ids que falha não vira insert do lote inteiro', async () => {
    // 42P10 manda ler o que já existe; a leitura falha. Antes, o erro virava
    // `[]` = «nuvem vazia» e o lote inteiro era inserido, duplicando eventos.
    upsertMock.mockResolvedValue({
      error: {
        code: '42P10',
        message: 'there is no unique or exclusion constraint matching the ON CONFLICT specification'
      }
    });
    rangeMock.mockResolvedValue({
      data: null,
      error: { code: '57014', message: 'canceling statement due to statement timeout' }
    });
    await semear('LOG_LEITURA_FALHA');

    const resultado = await enviarFilaAuditoria();

    expect(resultado.success).toBe(false);
    expect(resultado.falhados).toBe(1);
    expect(insertMock).not.toHaveBeenCalled();

    const linha = await db.audit_logs.get('LOG_LEITURA_FALHA');
    expect(linha?._synced).toBe(0);
    expect(linha?._syncError).toContain('[57014]');
    expect(await contarAuditoriaPendente()).toBe(1);
  });

  it('resposta sem lista de ids também não vira insert do lote inteiro', async () => {
    upsertMock.mockResolvedValue({
      error: {
        code: '42P10',
        message: 'there is no unique or exclusion constraint matching the ON CONFLICT specification'
      }
    });
    rangeMock.mockResolvedValue({ data: null, error: null });
    await semear('LOG_SEM_LISTA');

    await expect(enviarFilaAuditoria()).resolves.toMatchObject({ success: false, falhados: 1 });
    expect(insertMock).not.toHaveBeenCalled();
    expect((await db.audit_logs.get('LOG_SEM_LISTA'))?._synced).toBe(0);
  });

  it('lê os ids em páginas até a última vir incompleta', async () => {
    upsertMock.mockResolvedValue({
      error: {
        code: '42P10',
        message: 'there is no unique or exclusion constraint matching the ON CONFLICT specification'
      }
    });
    const primeiraPagina = Array.from({ length: IDS_POR_PAGINA }, (_, i) => ({
      client_event_id: `OUTRO_${i}`
    }));
    rangeMock
      .mockResolvedValueOnce({ data: primeiraPagina, error: null })
      .mockResolvedValueOnce({ data: [], error: null });
    await semear('LOG_PAGINADO');

    await expect(enviarFilaAuditoria()).resolves.toMatchObject({ success: true, enviados: 1 });

    expect(rangeMock).toHaveBeenNthCalledWith(1, 0, IDS_POR_PAGINA - 1);
    expect(rangeMock).toHaveBeenNthCalledWith(2, IDS_POR_PAGINA, IDS_POR_PAGINA * 2 - 1);
    const [lote] = insertMock.mock.calls[0] as [Record<string, unknown>[]];
    expect(lote).toHaveLength(1);
    expect(lote[0].client_event_id).toBe('LOG_PAGINADO');
  });

  it('leitura que passa do teto de páginas não insere o lote', async () => {
    upsertMock.mockResolvedValue({
      error: {
        code: '42P10',
        message: 'there is no unique or exclusion constraint matching the ON CONFLICT specification'
      }
    });
    rangeMock.mockResolvedValue({
      data: Array.from({ length: IDS_POR_PAGINA }, (_, i) => ({ client_event_id: `OUTRO_${i}` })),
      error: null
    });
    await semear('LOG_TETO');

    await expect(enviarFilaAuditoria()).resolves.toMatchObject({ success: false, falhados: 1 });

    expect(rangeMock).toHaveBeenCalledTimes(MAXIMO_PAGINAS_IDS);
    expect(insertMock).not.toHaveBeenCalled();
    expect((await db.audit_logs.get('LOG_TETO'))?._synced).toBe(0);
  });

  it('envia primeiro os eventos mais antigos, não a ordem em que o Dexie os devolve', async () => {
    // A linha mais nova entra primeiro na tabela: sem ordenação por idade era
    // ela que ocupava o lote.
    await semear('LOG_NOVO', { updated_at: '2026-11-23T12:00:00.000Z' });
    await semear('LOG_VELHO', { updated_at: '2026-11-23T08:00:00.000Z' });
    await semear('LOG_MEIO', { updated_at: '2026-11-23T10:00:00.000Z' });

    await enviarFilaAuditoria();

    const [payload] = upsertMock.mock.calls[0] as [Record<string, unknown>[]];
    expect(payload.map((linha) => String(linha.client_event_id))).toEqual([
      'LOG_VELHO',
      'LOG_MEIO',
      'LOG_NOVO'
    ]);
  });

  it('depois de uma falha o evento espera antes da tentativa seguinte', async () => {
    upsertMock.mockResolvedValue({
      error: { code: '42501', message: 'permission denied for table audit_logs' }
    });
    await semear('LOG_ESPERA');

    await enviarFilaAuditoria();

    const linha = await db.audit_logs.get('LOG_ESPERA');
    expect(linha?._syncAttempts).toBe(1);
    const espera = Date.parse(String(linha?._syncNextAt)) - Date.now();
    expect(espera).toBeGreaterThan(30_000);
    expect(espera).toBeLessThanOrEqual(ESPERA_BASE_RETENTATIVA_MS);

    // O ciclo seguinte não volta a tentar: a linha está em espera.
    upsertMock.mockClear();
    await expect(enviarFilaAuditoria()).resolves.toMatchObject({ enviados: 0, pendentes: 1 });
    expect(upsertMock).not.toHaveBeenCalled();
  });

  it('a espera dobra a cada falha', async () => {
    upsertMock.mockResolvedValue({
      error: { code: '42501', message: 'permission denied for table audit_logs' }
    });
    await semear('LOG_DOBRA');

    await enviarFilaAuditoria();
    await db.audit_logs.update('LOG_DOBRA', {
      _syncNextAt: new Date(Date.now() - 1_000).toISOString()
    });
    await enviarFilaAuditoria();

    const linha = await db.audit_logs.get('LOG_DOBRA');
    expect(linha?._syncAttempts).toBe(2);
    expect(esperaDaTentativa(2)).toBe(ESPERA_BASE_RETENTATIVA_MS * 2);
    const espera = Date.parse(String(linha?._syncNextAt)) - Date.now();
    expect(espera).toBeGreaterThan(ESPERA_BASE_RETENTATIVA_MS);
    expect(espera).toBeLessThanOrEqual(ESPERA_BASE_RETENTATIVA_MS * 2);
  });

  it('ao chegar ao máximo de tentativas o evento fica de lado com o motivo', async () => {
    upsertMock.mockResolvedValue({
      error: { code: '42501', message: 'permission denied for table audit_logs' }
    });
    await semear('LOG_DE_LADO', {
      _syncAttempts: MAXIMO_TENTATIVAS_AUDITORIA - 1,
      _syncNextAt: new Date(Date.now() - 1_000).toISOString()
    });

    await enviarFilaAuditoria();

    const linha = await db.audit_logs.get('LOG_DE_LADO');
    expect(linha?._synced).toBe(0);
    expect(linha?._syncPaused).toBe(1);
    expect(linha?._syncAttempts).toBe(MAXIMO_TENTATIVAS_AUDITORIA);
    expect(linha?._syncError).toContain('posto de lado');
    expect(await contarAuditoriaPendente()).toBe(0);
    expect(await contarAuditoriaDeLado()).toBe(1);
    await expect(motivoDoBloqueioDaFila()).resolves.toContain('posto de lado');

    // Já não volta a ser tentado, mesmo com o ciclo a correr de novo.
    upsertMock.mockClear();
    await enviarFilaAuditoria();
    expect(upsertMock).not.toHaveBeenCalled();
  });

  it('um evento de lado não bloqueia os eventos seguintes', async () => {
    await semear('LOG_ZUMBIDO', {
      updated_at: '2026-11-01T00:00:00.000Z',
      _syncAttempts: MAXIMO_TENTATIVAS_AUDITORIA,
      _syncPaused: 1,
      _syncError: 'recusa fixa'
    });
    await semear('LOG_SEGUINTE', { updated_at: '2026-11-23T10:00:00.000Z' });

    await expect(enviarFilaAuditoria()).resolves.toMatchObject({ success: true, enviados: 1 });

    const [payload] = upsertMock.mock.calls[0] as [Record<string, unknown>[]];
    expect(payload.map((linha) => String(linha.client_event_id))).toEqual(['LOG_SEGUINTE']);
    expect((await db.audit_logs.get('LOG_SEGUINTE'))?._synced).toBe(1);
    expect((await db.audit_logs.get('LOG_ZUMBIDO'))?._synced).toBe(0);
  });

  it('uma falha repetida de um evento não põe os bons de lado', async () => {
    // Só o evento mau é recusado. Antes, a falha do lote carimbava tentativa
    // nos três eventos e, à 5.ª falha, punha os três de lado ao mesmo tempo.
    upsertMock.mockImplementation(async (lote: Array<{ client_event_id: string }>) =>
      lote.some((linha) => String(linha.client_event_id) === 'LOG_MAU')
        ? {
            error: {
              code: '23514',
              message: 'new row for relation "audit_logs" violates check constraint',
            },
          }
        : { error: null }
    );
    await semear('LOG_MAU', { updated_at: '2026-11-23T08:00:00.000Z' });
    await semear('LOG_BOM_1', { updated_at: '2026-11-23T09:00:00.000Z' });
    await semear('LOG_BOM_2', { updated_at: '2026-11-23T10:00:00.000Z' });

    for (let volta = 0; volta <= MAXIMO_TENTATIVAS_AUDITORIA; volta++) {
      // A espera cresce a cada falha: o teste não espera 1 minuto entre ciclos.
      await db.audit_logs.update('LOG_MAU', {
        _syncNextAt: new Date(Date.now() - 1_000).toISOString(),
      });
      await enviarFilaAuditoria();
    }

    const mau = await db.audit_logs.get('LOG_MAU');
    expect(mau?._synced).toBe(0);
    expect(mau?._syncAttempts).toBe(MAXIMO_TENTATIVAS_AUDITORIA);
    expect(mau?._syncPaused).toBe(1);

    for (const id of ['LOG_BOM_1', 'LOG_BOM_2']) {
      const bom = await db.audit_logs.get(id);
      expect(bom?._synced).toBe(1);
      expect(bom?._syncPaused).not.toBe(1);
      expect(bom?._syncAttempts ?? 0).toBe(0);
    }

    expect(await contarAuditoriaDeLado()).toBe(1);
    expect(await contarAuditoriaPendente()).toBe(0);
  });

  it('falha que atinge o lote inteiro faz esperar sem gastar tentativa', async () => {
    // Sem evento culpado (rede em baixo), nenhum evento bom pode chegar ao tecto.
    upsertMock.mockResolvedValue({ error: new Error('Failed to fetch') });
    await semear('LOG_REDE_1', { updated_at: '2026-11-23T08:00:00.000Z' });
    await semear('LOG_REDE_2', { updated_at: '2026-11-23T09:00:00.000Z' });

    await expect(enviarFilaAuditoria()).resolves.toMatchObject({ success: false, falhados: 2 });

    for (const id of ['LOG_REDE_1', 'LOG_REDE_2']) {
      const linha = await db.audit_logs.get(id);
      expect(linha?._synced).toBe(0);
      expect(linha?._syncAttempts ?? 0).toBe(0);
      expect(linha?._syncPaused).not.toBe(1);
      expect(Date.parse(String(linha?._syncNextAt))).toBeGreaterThan(Date.now());
    }
    expect(await contarAuditoriaDeLado()).toBe(0);
  });

  it('a procura do evento mau fecha por tempo e não gasta chamadas a mais', async () => {
    // Cada chamada à nuvem leva 20 s. Sem prazo, a divisão do lote chegava a
    // 30 chamadas (10 min) e prendia o ciclo de sincronização de 60 s.
    const t0 = Date.now();
    let relogio = t0;
    const relogioSpy = vi.spyOn(Date, 'now').mockImplementation(() => relogio);

    // As duas metades têm de estar a voar ao mesmo tempo: em série, o pior caso
    // do ciclo passava de 40 s para 60 s. Se corressem uma a seguir à outra,
    // este teste ficava preso à espera do par até ao tempo limite do Vitest.
    let emCurso = 0;
    let maximoEmCurso = 0;
    let libertarPar: () => void = () => {};
    const parAAvoar = new Promise<void>((resolve) => {
      libertarPar = resolve;
    });

    upsertMock.mockImplementation(async (lote: Array<{ client_event_id: string }>) => {
      emCurso += 1;
      maximoEmCurso = Math.max(maximoEmCurso, emCurso);
      if (emCurso === 2) libertarPar();
      if (lote.length === 2) await parAAvoar;
      // O relógio só avança no fim: as duas metades começam com o mesmo tempo
      // que resta, como na rede real.
      relogio += 20_000;
      emCurso -= 1;
      return lote.some((linha) => String(linha.client_event_id) === 'LOG_MAU')
        ? { error: { code: '23514', message: 'check constraint' } }
        : { error: null };
    });

    try {
      await semear('LOG_MAU', { updated_at: '2026-11-23T08:00:00.000Z' });
      await semear('LOG_TARDIO_1', { updated_at: '2026-11-23T09:00:00.000Z' });
      await semear('LOG_TARDIO_2', { updated_at: '2026-11-23T10:00:00.000Z' });
      await semear('LOG_TARDIO_3', { updated_at: '2026-11-23T11:00:00.000Z' });

      await enviarFilaAuditoria();
    } finally {
      relogioSpy.mockRestore();
    }

    expect(maximoEmCurso).toBe(2);

    // Um envio do lote, um par de metades, e a procura fecha: nada de 30 chamadas.
    expect(upsertMock.mock.calls.length).toBeLessThanOrEqual(4);

    // O lado que a nuvem aceitou fica confirmado — o tempo limite não perde nada.
    for (const id of ['LOG_TARDIO_2', 'LOG_TARDIO_3']) {
      expect((await db.audit_logs.get(id))?._synced).toBe(1);
    }

    // O resto espera sem gastar tentativa e sem ser posto de lado, e o carimbo
    // guarda o erro real da nuvem (23514), não só o motivo do fecho.
    for (const id of ['LOG_MAU', 'LOG_TARDIO_1']) {
      const linha = await db.audit_logs.get(id);
      expect(linha?._synced).toBe(0);
      expect(linha?._syncAttempts ?? 0).toBe(0);
      expect(linha?._syncPaused).not.toBe(1);
      expect(linha?._syncError).toContain('23514');
      expect(Date.parse(String(linha?._syncNextAt))).toBeGreaterThan(Date.now());
    }
    expect(await contarAuditoriaDeLado()).toBe(0);
  });

  it('esvazia a fila em vários lotes no mesmo ciclo', async () => {
    // Um aparelho que ficou um dia offline tem mais do que os 200 de um lote.
    // Antes, cada ciclo subia 200 e o resto esperava o minuto seguinte.
    const total = LOTE_AUDITORIA * 3 - 50;
    const linhas = Array.from({ length: total }, (_, i) => ({
      id: `LOG_LOTE_${i}`,
      ...EVENTO,
      updated_at: new Date(Date.UTC(2026, 10, 23, 8, 0, i)).toISOString(),
    }));
    await db.audit_logs.bulkPut(linhas);

    // Relógio parado: o ciclo tem 40 s de prazo e só começa um lote se ainda
    // couber um envio de 20 s. Com o relógio real, uma máquina ocupada gastava
    // mais de 20 s em dois lotes e o terceiro não começava — o teste falhava
    // por carga (400 enviados, 2 lotes) e não por defeito. Com o tempo parado,
    // o resultado não depende da velocidade da máquina.
    const relogio = vi.spyOn(Date, 'now').mockReturnValue(Date.UTC(2026, 10, 23, 8, 0, 0));
    let resultado: Awaited<ReturnType<typeof enviarFilaAuditoria>>;
    try {
      resultado = await enviarFilaAuditoria();
    } finally {
      relogio.mockRestore();
    }

    expect(resultado).toMatchObject({
      success: true,
      enviados: total,
      falhados: 0,
      lotes: 3,
      pendentes: 0,
    });
    expect(upsertMock).toHaveBeenCalledTimes(3);
    expect((upsertMock.mock.calls[1][0] as unknown[]).length).toBe(LOTE_AUDITORIA);
    expect(await contarAuditoriaPendente()).toBe(0);
  }, 120_000);

  it('para no prazo do ciclo e deixa o lote que não começou intacto', async () => {
    const t0 = Date.now();
    let relogio = t0;
    const relogioSpy = vi.spyOn(Date, 'now').mockImplementation(() => relogio);
    // Cada lote leva 20 s: no prazo do ciclo só cabem dois envios.
    upsertMock.mockImplementation(async () => {
      relogio += TEMPO_LIMITE_ENVIO_MS;
      return { error: null };
    });

    const total = LOTE_AUDITORIA * 3;
    const linhas = Array.from({ length: total }, (_, i) => ({
      id: `LOG_PRAZO_${i}`,
      ...EVENTO,
      updated_at: new Date(Date.UTC(2026, 10, 23, 8, 0, i)).toISOString(),
    }));
    await db.audit_logs.bulkPut(linhas);

    let resultado: Awaited<ReturnType<typeof enviarFilaAuditoria>>;
    try {
      resultado = await enviarFilaAuditoria();
    } finally {
      relogioSpy.mockRestore();
    }

    // Só os lotes que cabiam no prazo subiram; o terceiro espera o próximo ciclo.
    expect(resultado).toMatchObject({ success: true, enviados: 2 * LOTE_AUDITORIA, lotes: 2 });
    expect(resultado.pendentes).toBe(total - 2 * LOTE_AUDITORIA);
    expect(resultado.lotes).toBeLessThanOrEqual(MAXIMO_LOTES_POR_CICLO);

    // O lote que não começou não gasta tentativa nem ganha espera: o ciclo
    // seguinte pega nele logo no arranque.
    const restantes = await db.audit_logs.filter((log) => log._synced !== 1).toArray();
    expect(restantes).toHaveLength(total - 2 * LOTE_AUDITORIA);
    for (const linha of restantes) {
      expect(linha._syncAttempts ?? 0).toBe(0);
      expect(linha._syncNextAt ?? null).toBeNull();
    }
  }, 120_000);

  it('os eventos de lado voltam à fila quando o operador os devolve', async () => {
    await semear('LOG_VOLTA', {
      _syncAttempts: MAXIMO_TENTATIVAS_AUDITORIA,
      _syncPaused: 1,
      _syncError: 'recusa fixa'
    });

    await expect(devolverEventosDeLado()).resolves.toBe(1);
    await expect(enviarFilaAuditoria()).resolves.toMatchObject({ success: true, enviados: 1 });

    expect((await db.audit_logs.get('LOG_VOLTA'))?._synced).toBe(1);
    expect(await contarAuditoriaDeLado()).toBe(0);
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

describe('contagens da fila — baratas (índice, não a tabela toda)', () => {
  it('conta a fila activa pelo índice, sem abrir a audit_logs inteira', async () => {
    // A contagem corre no cartão global em todos os ecrãs: com `filter(...)`
    // cada chamada lia todos os eventos já gravados. Com o índice `_synced`
    // (v15) lê só os que ainda estão na fila.
    await semear('LOG_FILA_1', { _synced: 0 });
    await semear('LOG_FILA_2', { _synced: 0 });
    await semear('LOG_LADO', { _synced: 0, _syncPaused: 1 });
    await semear('LOG_FEITO', { _synced: 1 });

    const filtroSpy = vi.spyOn(db.audit_logs, 'filter');
    const colecaoSpy = vi.spyOn(db.audit_logs, 'toCollection');

    // O evento de lado não entra na fila activa; o confirmado também não.
    await expect(contarAuditoriaPendente()).resolves.toBe(2);
    expect(filtroSpy).not.toHaveBeenCalled();
    expect(colecaoSpy).not.toHaveBeenCalled();

    filtroSpy.mockRestore();
    colecaoSpy.mockRestore();
  });

  it('conta só os eventos de lado, sem abrir a audit_logs inteira', async () => {
    // O cartão global repete esta contagem a cada 5 s, em todos os ecrãs. Com
    // `filter(...)` sobre a tabela, cada ciclo lia todos os eventos já alguma
    // vez gravados; com o índice `_syncPaused` lê só os que estão de lado.
    await semear('LOG_LADO_1', { _syncPaused: 1, _syncError: 'recusado pela nuvem' });
    await semear('LOG_LADO_2', { _syncPaused: 1, _syncError: 'recusado pela nuvem' });
    await semear('LOG_PENDENTE');
    await semear('LOG_FEITO', { _synced: 1 });
    // De lado que já subiu não conta: o cartão não pode pedir devolução de um
    // evento que já está na nuvem.
    await semear('LOG_LADO_MAS_SUBIU', { _syncPaused: 1, _synced: 1 });

    const filtroSpy = vi.spyOn(db.audit_logs, 'filter');
    const colecaoSpy = vi.spyOn(db.audit_logs, 'toCollection');

    await expect(contarAuditoriaDeLado()).resolves.toBe(2);
    expect(filtroSpy).not.toHaveBeenCalled();
    expect(colecaoSpy).not.toHaveBeenCalled();

    filtroSpy.mockRestore();
    colecaoSpy.mockRestore();
  });

  it('a devolução usa o índice e devolve todos os eventos de lado', async () => {
    await semear('LOG_LADO_A', { _syncPaused: 1, _syncAttempts: 5 });
    await semear('LOG_LADO_B', { _syncPaused: 1, _syncAttempts: 5 });
    await semear('LOG_NORMAL');

    const filtroSpy = vi.spyOn(db.audit_logs, 'filter');

    await expect(devolverEventosDeLado()).resolves.toBe(2);
    expect(await contarAuditoriaDeLado()).toBe(0);
    expect(filtroSpy).not.toHaveBeenCalled();
    filtroSpy.mockRestore();

    // De volta à fila: os dois eventos voltam a contar como pendentes.
    expect(await contarAuditoriaPendente()).toBe(3);
  });
});

describe('leituras da fila — baratas (índice, não a tabela toda)', () => {
  beforeEach(() => {
    modo.value = 'SUPABASE';
    localStorage.setItem('tenantid', 'CICOPAL');
  });

  it('escolhe o lote por idade pelo índice, sem abrir a audit_logs inteira', async () => {
    // A escolha do lote corria `orderBy('updated_at').filter(...)`: lia a tabela
    // toda para juntar 200 pendentes. O índice composto (v16) devolve a fila já
    // por idade, e a história confirmada não é percorrida.
    await semear('LOG_FEITO_VELHO', {
      _synced: 1,
      updated_at: '2026-11-01T10:00:00.000Z',
      _syncError: 'recusa antiga'
    });
    await semear('LOG_LADO_VELHO', {
      _syncPaused: 1,
      updated_at: '2026-11-02T10:00:00.000Z'
    });
    await semear('LOG_NOVO', { updated_at: '2026-11-04T10:00:00.000Z' });
    await semear('LOG_VELHO', { updated_at: '2026-11-03T10:00:00.000Z' });

    const filtroSpy = vi.spyOn(db.audit_logs, 'filter');
    const colecaoSpy = vi.spyOn(db.audit_logs, 'toCollection');

    const resultado = await enviarFilaAuditoria();

    expect(resultado).toMatchObject({ success: true, enviados: 2 });
    const enviados = (upsertMock.mock.calls[0][0] as Array<{ client_event_id: string }>).map(
      (linha) => linha.client_event_id
    );
    // Só os pendentes, do mais antigo para o mais novo.
    expect(enviados).toEqual(['LOG_VELHO', 'LOG_NOVO']);
    expect(filtroSpy).not.toHaveBeenCalled();
    expect(colecaoSpy).not.toHaveBeenCalled();

    filtroSpy.mockRestore();
    colecaoSpy.mockRestore();
  });

  it('o motivo do bloqueio lê pelo índice e acha o erro do evento pendente', async () => {
    // Antes, o segundo ramo abria a tabela toda e podia devolver o erro de um
    // evento já confirmado. O índice `_synced` só devolve a fila.
    await semear('LOG_FEITO_ERRO', { _synced: 1, _syncError: 'recusa já resolvida' });
    await semear('LOG_ESPERA_ERRO', { _syncError: 'recusa actual' });

    const filtroSpy = vi.spyOn(db.audit_logs, 'filter');
    const colecaoSpy = vi.spyOn(db.audit_logs, 'toCollection');

    await expect(motivoDoBloqueioDaFila()).resolves.toBe('recusa actual');
    expect(filtroSpy).not.toHaveBeenCalled();
    expect(colecaoSpy).not.toHaveBeenCalled();

    filtroSpy.mockRestore();
    colecaoSpy.mockRestore();
  });
});

describe('data do evento — validada antes de entrar na fila', () => {
  beforeEach(() => {
    modo.value = 'SUPABASE';
    localStorage.setItem('tenantid', 'CICOPAL');
  });

  it('um carimbo inválido nasce com a hora local e entra na fila', () => {
    // O caso real: `updated_at: "nao-e-data"` só era recusado pela nuvem
    // (`22007`), gastava tentativas e acabava de lado sem subir.
    const linha = construirAuditoria({
      usuario: 'auditor@gbr.com.br',
      acao: 'CONFERENCIA',
      updated_at: 'nao-e-data'
    });

    expect(Number.isFinite(Date.parse(linha.updated_at))).toBe(true);
    expect(linha._synced).toBe(0);
    expect(linha.acao).toBe('CONFERENCIA');
  });

  it('um carimbo válido fica como está', () => {
    const linha = construirAuditoria({
      usuario: 'auditor@gbr.com.br',
      acao: 'CONFERENCIA',
      updated_at: '2026-11-23T10:00:00.000Z'
    });

    expect(linha.updated_at).toBe('2026-11-23T10:00:00.000Z');
  });

  it('sem carimbo, ou só com espaços, usa a hora de agora', () => {
    const antes = Date.now();
    const semCarimbo = construirAuditoria({ usuario: 'u', acao: 'LOGIN' });
    const vazio = construirAuditoria({ usuario: 'u', acao: 'LOGIN', updated_at: '   ' });
    const depois = Date.now();

    for (const linha of [semCarimbo, vazio]) {
      const ms = Date.parse(linha.updated_at);
      expect(Number.isFinite(ms)).toBe(true);
      expect(ms).toBeGreaterThanOrEqual(antes);
      expect(ms).toBeLessThanOrEqual(depois);
    }
  });

  it('o evento já gravado com data inválida sobe com data válida e sem gastar tentativa', async () => {
    await semear('LOG_DATA_MA', { updated_at: 'nao-e-data' });

    const resultado = await enviarFilaAuditoria();

    expect(resultado).toMatchObject({ success: true, enviados: 1, falhados: 0, pendentes: 0 });
    const lote = upsertMock.mock.calls[0][0] as Record<string, unknown>[];
    expect(lote).toHaveLength(1);
    expect(Number.isFinite(Date.parse(String(lote[0].created_at)))).toBe(true);
    const linha = await db.audit_logs.get('LOG_DATA_MA');
    expect(linha?._synced).toBe(1);
    expect(linha?._syncAttempts ?? 0).toBe(0);
    expect(linha?._syncError ?? null).toBeNull();
  });
});
