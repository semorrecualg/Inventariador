// @vitest-environment jsdom
// ============================================================================
// origemHistoricoDiagnostico.test.tsx — o painel de diagnóstico (só leitura)
//
// A ação lê a base local e conta os conferidos com prova do ecrã no histórico.
// O mock de `localDb` só expõe `assets.toArray`: qualquer tentativa de `put`,
// `update`, `bulkPut` ou `delete` rebentaria o teste — é a prova de que a ação
// não altera registos.
// ============================================================================
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';

const { toArray } = vi.hoisted(() => ({ toArray: vi.fn() }));

vi.mock('../services/localDbService', () => ({
  localDb: { assets: { toArray } }
}));

vi.mock('../utils/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }
}));

import { OrigemHistoricoDiagnostico } from '../components/OrigemHistoricoDiagnostico';

const entrada = (ecra: string, origin: string) => ({
  details: `Item atualizado no local SALA 1 via ${ecra}`,
  origin
});

const AMOSTRA = [
  { primarykey: 'A1', etiqueta: 'A1', _conferido: 1, _origemConferencia: '600', _history: [] },
  { primarykey: 'A2', etiqueta: 'A2', _conferido: 1, _history: [entrada('ACCOUNT_RECONCILIATION', '600')] },
  { primarykey: 'A3', etiqueta: 'A3', _conferido: 1, _history: [entrada('INVENTORY', '200')] },
  { primarykey: 'A4', etiqueta: 'A4', _conferido: 1, _history: [] },
  { primarykey: 'A5', etiqueta: 'A5', _conferido: 0, _history: [] }
];

beforeEach(() => {
  cleanup();
  toArray.mockReset();
});

describe('OrigemHistoricoDiagnostico — avaliação na base local', () => {
  it('mostra as contagens por balde e avisa que não altera registos', async () => {
    toArray.mockResolvedValue(AMOSTRA);
    render(<OrigemHistoricoDiagnostico />);

    expect(screen.getByText('Só leitura: conta os conferidos com prova do ecrã no histórico. Nenhum registo é alterado.')).toBeTruthy();

    fireEvent.click(screen.getByText('AVALIAR ORIGEM (SÓ LEITURA)'));

    await waitFor(() => expect(screen.getByTestId('origem-historico-relatorio')).toBeTruthy());

    const relatorio = screen.getByTestId('origem-historico-relatorio').textContent || '';
    expect(relatorio).toContain('Ativos no aparelho: 5');
    expect(relatorio).toContain('Conferidos: 4 · sem conferência: 1');
    expect(relatorio).toContain('Já com carimbo de ecrã: 1');
    expect(relatorio).toContain('Candidatos a backfill: 3');
    expect(relatorio).toContain('Prova única 600 (conciliação): 1');
    expect(relatorio).toContain('Prova única 200 (inventário): 1');
    expect(relatorio).toContain('Sem prova nenhuma no histórico: 1');
    expect(relatorio).toContain('«Sem prova» = conferido antes do carimbo existir');

    // Só houve leitura, e uma só.
    expect(toArray).toHaveBeenCalledTimes(1);
  });

  it('falha de leitura é dita, sem inventar números', async () => {
    toArray.mockRejectedValue(new Error('sem base'));
    render(<OrigemHistoricoDiagnostico />);

    fireEvent.click(screen.getByText('AVALIAR ORIGEM (SÓ LEITURA)'));

    await waitFor(() =>
      expect(screen.getByText('Não foi possível ler a base local. Nada foi alterado.')).toBeTruthy()
    );
    expect(screen.queryByTestId('origem-historico-relatorio')).toBeNull();
  });
});
