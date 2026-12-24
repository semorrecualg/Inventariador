// @vitest-environment jsdom
// ============================================================================
// syncBadgeCounter.test.tsx — «Sincronizado» com trabalho por enviar.
//
// O selo contava `db.ativos`. A confirmação pelo cartão grava `_is_synced: 0` em
// `local_assets` (a tabela que a fila lê) e em `ativos` só mexe no `_conferido`
// — o `_is_synced` de `ativos` ficava a 1. Resultado: o selo dizia
// «Sincronizado» e o botão manual ficava desactivado com a fila cheia.
// ============================================================================
import 'fake-indexeddb/auto';
import React from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, cleanup, waitFor } from '@testing-library/react';

// O contador é o real (`contarAtivosPorSubir`): o alvo destes testes é o selo,
// mas o número que ele mostra vem do único contador do app — substituí-lo por
// um mock aqui provaria só o mock.
vi.mock('../services/syncService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/syncService')>();
  return {
    ...actual,
    syncService: { processDataSyncQueue: vi.fn().mockResolvedValue({ success: true, processedCount: 0 }) },
    photoSyncManager: { processPhotoSyncQueue: vi.fn().mockResolvedValue({ success: true, uploadCount: 0 }) },
  };
});

import { db } from '../services/sqliteService';
import SyncBadge from '../components/SyncBadge';

const linha = (over: Record<string, unknown> = {}) => ({
  id: 'PK-1',
  primarykey: 'PK-1',
  tenantid: 'CICOPAL',
  filial: '010101 CICOPAL GO',
  etiqueta: '004229',
  _is_synced: 0,
  _is_deleted: 0,
  ...over,
});

describe('SyncBadge — contador de pendentes', () => {
  beforeEach(async () => {
    await db.local_assets.clear();
    await db.ativos.clear();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('conta o pendente de local_assets mesmo com ativos já marcado como sincronizado', async () => {
    await db.ativos.put(linha({ _is_synced: 1 }) as never);
    await db.local_assets.put(linha({ _is_synced: 0 }) as never);

    render(<SyncBadge />);

    await waitFor(() => expect(screen.getByText('1 pendentes')).toBeTruthy());
    expect((screen.getByRole('button') as HTMLButtonElement).disabled).toBe(false);
  });

  it('diz «Sincronizado» quando nada está pendente', async () => {
    await db.local_assets.put(linha({ _is_synced: 1 }) as never);

    render(<SyncBadge />);

    await waitFor(() => expect(screen.getByText('Sincronizado')).toBeTruthy());
    expect((screen.getByRole('button') as HTMLButtonElement).disabled).toBe(true);
  });

  // A exclusão também sobe: uma linha apagada com `_is_synced = 0` é trabalho
  // por enviar. Dizer «Sincronizado» aqui escondia a exclusão à espera na fila.
  it('conta a exclusão que ainda não subiu', async () => {
    await db.local_assets.put(linha({ _is_synced: 0, _is_deleted: 1 }) as never);

    render(<SyncBadge />);

    await waitFor(() => expect(screen.getByText('1 pendentes')).toBeTruthy());
    expect((screen.getByRole('button') as HTMLButtonElement).disabled).toBe(false);
  });

  it('a exclusão já aceita pela nuvem não conta', async () => {
    await db.local_assets.put(linha({ _is_synced: 1, _is_deleted: 1 }) as never);

    render(<SyncBadge />);

    await waitFor(() => expect(screen.getByText('Sincronizado')).toBeTruthy());
  });

  // Na fila e recusado pela nuvem são estados diferentes — o botão pinta de
  // vermelho e diz quantos pendentes têm falha de envio.
  it('pinta o botão de vermelho e conta as falhas de envio', async () => {
    await db.local_assets.bulkPut([
      linha({ id: 'PK-1', primarykey: 'PK-1', _syncFailAt: '2026-11-19T10:00:00.000Z', _syncFailReason: 'RLS' }) as never,
      linha({ id: 'PK-2', primarykey: 'PK-2' }) as never
    ]);

    render(<SyncBadge />);

    const rotulo = await screen.findByText('1 falha de envio');
    expect(rotulo.closest('button')?.className).toContain('text-red-400');
    expect((screen.getByRole('button') as HTMLButtonElement).disabled).toBe(false);
  });

  it('sem falhas carimbadas o botão continua âmbar', async () => {
    await db.local_assets.put(linha() as never);

    render(<SyncBadge />);

    const rotulo = await screen.findByText('1 pendentes');
    expect(rotulo.closest('button')?.className).toContain('text-amber-400');
  });

  it('conta sem trazer as linhas inteiras para a memória', async () => {
    // O selo corre a cada 5 s. Com `toArray()` cada ciclo trazia os registos
    // pendentes inteiros (com fotos). A contagem percorre o índice e não guarda
    // as linhas.
    await db.local_assets.bulkPut([
      linha({ id: 'PK-1', primarykey: 'PK-1' }) as never,
      linha({ id: 'PK-2', primarykey: 'PK-2' }) as never,
      linha({ id: 'PK-3', primarykey: 'PK-3', _is_deleted: 1 }) as never,
      linha({ id: 'PK-4', primarykey: 'PK-4', _is_synced: 1 }) as never
    ]);
    const toArraySpy = vi.spyOn(db.local_assets, 'toArray');

    render(<SyncBadge />);

    // Os 3 pendentes contam (incluindo a exclusão por subir) e as linhas não
    // são trazidas inteiras para a memória.
    await waitFor(() => expect(screen.getByText('3 pendentes')).toBeTruthy());
    expect(toArraySpy).not.toHaveBeenCalled();
  });

  it('conta a linha antiga sem `_is_deleted` como ativo vivo', async () => {
    // Só o valor `1` apaga. Uma linha antiga sem o campo continua a contar,
    // como contava antes (filtro em memória, sem o campo).
    await db.local_assets.put(linha({ _is_deleted: undefined }) as never);

    render(<SyncBadge />);

    await waitFor(() => expect(screen.getByText('1 pendentes')).toBeTruthy());
  });
});
