// @vitest-environment jsdom
// ============================================================================
// syncSessionPort.test.ts — F2: a porta real do contrato no ciclo de envio.
//
// Prova que o recibo do ciclo:
//  · chama o envio existente UMA vez e devolve o mesmo resultado;
//  · mostra o motivo de rejeição por ativo (carimbo que o envio deixou);
//  · mostra os recebidos da nuvem pela leitura do contrato;
//  · sem nuvem a ler, marca «nuvem lida: não correu» (puxou false, 0 recebidos);
//  · mantém o motivo genérico quando não há carimbo por ativo;
//  · fecha a sessão como FALHOU quando o envio lança (comportamento antigo).
// ============================================================================
import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach, vi } from 'vitest';

import { db } from '../services/sqliteService';
import { logger } from '../utils/logger';
import { criarPortaDeSyncDoCiclo } from '../services/syncSessionPort';
import {
  comReciboDeSync,
  type ResultadoDoEnvioDoCiclo
} from '../services/syncSessionService';
import type { DexieSessaoDeSync } from '../services/syncSessionSchema';

const CONTRATO = 'CICOPAL';

const pendente = (primarykey: string, extra: Record<string, unknown> = {}) => ({
  tenantid: CONTRATO,
  primarykey,
  filial: '010101 CICOPAL GO',
  _is_synced: 0,
  ...extra
});

const unicaSessao = async (): Promise<DexieSessaoDeSync> => {
  const sessoes = await db.sync_sessions.toArray();
  expect(sessoes).toHaveLength(1);
  return sessoes[0];
};

describe('F2 — porta real do contrato no ciclo de envio', () => {
  beforeEach(async () => {
    await db.sync_sessions.clear();
    await db.local_assets.clear();
    vi.restoreAllMocks();
  });

  it('chama o envio uma vez, guarda o motivo por ativo e os recebidos da nuvem', async () => {
    const info = vi.spyOn(logger, 'info');
    await db.local_assets.bulkPut([pendente('ATIVO-01'), pendente('ATIVO-02')] as never);

    const resultadoEnvio: ResultadoDoEnvioDoCiclo = {
      success: false,
      processedCount: 1,
      failedCount: 1,
      error: 'um registo recusado'
    };
    const enviar = vi.fn(async () => {
      await db.local_assets.update([CONTRATO, 'ATIVO-01'], { _is_synced: 1 });
      await db.local_assets.update([CONTRATO, 'ATIVO-02'], {
        _syncFailAt: '2026-12-15T12:00:00.000Z',
        _syncFailReason: 'território de outro contrato'
      });
      return resultadoEnvio;
    });
    const lerNuvem = vi.fn(async () => 7);
    const porta = criarPortaDeSyncDoCiclo({
      tenantid: CONTRATO,
      enviar,
      lerNuvem,
      podeLerNuvem: async () => true
    });

    const devolvido = await comReciboDeSync(CONTRATO, enviar, { porta });

    // O envio existente correu uma vez e o resultado é o mesmo objeto.
    expect(enviar).toHaveBeenCalledTimes(1);
    expect(devolvido).toBe(resultadoEnvio);

    const recibo = await unicaSessao();
    expect(recibo.passo).toBe('FECHADA');
    expect(recibo.enviados).toBe(2);
    expect(recibo.aceitos).toBe(1);
    expect(recibo.rejeitados).toBe(1);
    expect(recibo.faltantes).toBe(0);
    expect(recibo.puxou).toBe(true);
    expect(recibo.recebidos).toBe(7);
    expect(recibo.rejeicoes).toEqual([
      { chave: 'ATIVO-02', motivo: 'território de outro contrato' }
    ]);
    expect(recibo.hash).toMatch(/^[0-9a-f]{8}$/);
    expect(lerNuvem).toHaveBeenCalledWith(CONTRATO, undefined);
    expect(info).toHaveBeenCalledWith(expect.stringContaining('Nuvem lida: 7'));
  });

  it('escolhe primeiro o carimbo desta volta e não uma recusa antiga', async () => {
    await db.local_assets.bulkPut([
      pendente('ATIVO-ANTIGO', {
        _syncFailAt: '2026-12-14T09:00:00.000Z',
        _syncFailReason: 'motivo de ontem'
      }),
      pendente('ATIVO-NOVO')
    ] as never);
    const enviar = vi.fn(async (): Promise<ResultadoDoEnvioDoCiclo> => {
      await db.local_assets.update([CONTRATO, 'ATIVO-NOVO'], {
        _syncFailAt: '2026-12-15T12:00:00.000Z',
        _syncFailReason: 'regra fiscal bloqueia o envio'
      });
      return { success: false, processedCount: 0, failedCount: 1 };
    });
    const porta = criarPortaDeSyncDoCiclo({
      tenantid: CONTRATO,
      enviar,
      lerNuvem: async () => 0,
      podeLerNuvem: async () => true
    });

    await comReciboDeSync(CONTRATO, enviar, { porta });

    const recibo = await unicaSessao();
    expect(recibo.rejeicoes).toEqual([
      { chave: 'ATIVO-NOVO', motivo: 'regra fiscal bloqueia o envio' }
    ]);
    expect(recibo.aceitos + recibo.rejeitados).toBe(recibo.enviados);
  });

  it('sem nuvem a ler mantém «nuvem lida: não correu» e não inventa recebidos', async () => {
    const enviar = vi.fn(async (): Promise<ResultadoDoEnvioDoCiclo> => ({
      success: true,
      processedCount: 2,
      failedCount: 0
    }));
    const lerNuvem = vi.fn(async () => 999);
    const porta = criarPortaDeSyncDoCiclo({
      tenantid: CONTRATO,
      enviar,
      lerNuvem,
      podeLerNuvem: async () => false
    });

    await comReciboDeSync(CONTRATO, enviar, { porta });

    const recibo = await unicaSessao();
    expect(recibo.passo).toBe('FECHADA');
    expect(recibo.puxou).toBe(false);
    expect(recibo.recebidos).toBe(0);
    expect(recibo.aceitos).toBe(2);
    expect(recibo.enviados).toBe(2);
    expect(recibo.faltantes).toBe(0);
    expect(lerNuvem).not.toHaveBeenCalled();
  });

  it('mantém o motivo do envio quando o ativo falhado não tem carimbo', async () => {
    const enviar = vi.fn(async (): Promise<ResultadoDoEnvioDoCiclo> => ({
      success: false,
      processedCount: 0,
      failedCount: 1,
      error: 'falha ao contactar a nuvem'
    }));
    const porta = criarPortaDeSyncDoCiclo({
      tenantid: CONTRATO,
      enviar,
      lerNuvem: async () => null,
      podeLerNuvem: async () => true
    });

    await comReciboDeSync(CONTRATO, enviar, { porta });

    const recibo = await unicaSessao();
    expect(recibo.rejeicoes).toEqual([
      { chave: 'lote', motivo: 'falha ao contactar a nuvem' }
    ]);
    // A leitura da nuvem devolveu null: o recibo não diz que leu.
    expect(recibo.puxou).toBe(false);
    expect(recibo.recebidos).toBe(0);
  });

  it('fecha a sessão como FALHOU quando o envio lança e propaga o erro', async () => {
    const enviar = vi.fn(async (): Promise<ResultadoDoEnvioDoCiclo> => {
      throw new Error('rede caiu a meio do envio');
    });
    const porta = criarPortaDeSyncDoCiclo({
      tenantid: CONTRATO,
      enviar,
      lerNuvem: async () => 0,
      podeLerNuvem: async () => true
    });

    await expect(comReciboDeSync(CONTRATO, enviar, { porta })).rejects.toThrow(/rede caiu/);

    const recibo = await unicaSessao();
    expect(recibo.passo).toBe('FALHOU');
    expect(recibo.erro).toMatch(/rede caiu/);
  });
});
