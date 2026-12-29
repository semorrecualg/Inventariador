// @vitest-environment jsdom
// src/__tests__/scanDiagnosticsPainelDiario.test.tsx
//
// Agenda item 1 no painel: «EXPORTAR DIÁRIO» lê a tabela local no momento do
// clique e mostra o texto no ecrã. O teste prova o caminho do operador — monta
// o painel, toca no botão e vê o texto do diário.
import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import ScanDiagnosticsPanel from '../components/ScanDiagnosticsPanel';
import { db } from '../services/sqliteService';
import { registarNoDiario, TECTO_DO_DIARIO } from '../utils/diarioDeBordo';

const withClipboard = (value: unknown) => {
  Object.defineProperty(navigator, 'clipboard', { value, configurable: true });
};

beforeEach(async () => {
  await db.diario.clear();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('ScanDiagnosticsPanel — exportar o Diário de Bordo', () => {
  it('o botão mostra o texto do diário no ecrã', async () => {
    const writeText = vi.fn<(text: string) => Promise<void>>(async () => {});
    withClipboard({ writeText });
    await registarNoDiario({
      acao: 'LEITURA',
      ativo: 'ETQ900',
      mensagem: 'base ocupada na conferência'
    });

    render(<ScanDiagnosticsPanel />);
    expect(screen.queryByTestId('diario-de-bordo-export')).toBeNull();

    fireEvent.click(screen.getByText(/EXPORTAR DIÁRIO/i));

    const texto = await screen.findByTestId('diario-de-bordo-export');
    expect(texto.textContent).toContain('Diário de Bordo — GBR KARDEK');
    expect(texto.textContent).toContain('ETQ900');
    expect(texto.textContent).toContain('base ocupada na conferência');
    expect(texto.textContent).toContain('1 entrada(s)');
    // O mesmo texto vai para a área de transferência.
    expect(writeText).toHaveBeenCalledWith(texto.textContent);
    expect(await screen.findByText('COPIADO')).toBeTruthy();
  });

  it('sem área de transferência o texto do diário fica visível para copiar à mão', async () => {
    withClipboard(undefined);
    await registarNoDiario({ acao: 'ENVIO', mensagem: 'fila de dados falhou' });

    render(<ScanDiagnosticsPanel />);
    fireEvent.click(screen.getByText(/EXPORTAR DIÁRIO/i));

    const texto = await screen.findByTestId('diario-de-bordo-export');
    expect(texto.textContent).toContain('fila de dados falhou');
    expect(await screen.findByText('NÃO COPIÁVEL')).toBeTruthy();
  });

  it('o botão lê o diário no momento do clique, não no arranque do painel', async () => {
    withClipboard(undefined);

    render(<ScanDiagnosticsPanel />);
    await registarNoDiario({ acao: 'LEITURA', ativo: 'ETQ901', mensagem: 'falha depois de abrir' });

    fireEvent.click(screen.getByText(/EXPORTAR DIÁRIO/i));

    const texto = await screen.findByTestId('diario-de-bordo-export');
    expect(texto.textContent).toContain('ETQ901');
    expect(texto.textContent).toContain('1 entrada(s)');
  });

  it('um diário vazio diz que não tem entradas', async () => {
    withClipboard(undefined);

    render(<ScanDiagnosticsPanel />);
    fireEvent.click(screen.getByText(/EXPORTAR DIÁRIO/i));

    const texto = await screen.findByTestId('diario-de-bordo-export');
    expect(texto.textContent).toContain('0 entrada(s)');
    expect(await db.diario.count()).toBeLessThanOrEqual(TECTO_DO_DIARIO);
  });

  it('o botão do diário não confunde o texto com o do diagnóstico', async () => {
    withClipboard(undefined);

    render(<ScanDiagnosticsPanel />);
    fireEvent.click(screen.getByText(/COPIAR DIAGNÓSTICO/i));
    await screen.findByTestId('scan-diagnostics-export');

    fireEvent.click(screen.getByText(/EXPORTAR DIÁRIO/i));
    const diario = await screen.findByTestId('diario-de-bordo-export');
    expect(diario.textContent).toContain('Diário de Bordo — GBR KARDEK');
    // Os dois textos ficam no ecrã, cada um no seu bloco.
    expect(screen.getByTestId('scan-diagnostics-export').textContent).not.toContain(
      'Diário de Bordo — GBR KARDEK'
    );
    await waitFor(() => expect(screen.getAllByText('NÃO COPIÁVEL').length).toBe(2));
  });
});
