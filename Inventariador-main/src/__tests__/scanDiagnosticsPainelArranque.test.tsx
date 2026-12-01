// @vitest-environment jsdom
// src/__tests__/scanDiagnosticsPainelArranque.test.tsx
//
// Captura 5 — a simetria do arranque no painel. O painel contava o rearme do A9b
// e mais nada: quem lia «Rearmes: 0» podia concluir que o arranque estava bem,
// quando na verdade o operador tinha carregado três vezes em «Tentar Novamente».
// Aqui fixa-se a linha que faltava, no painel e no texto exportado — os dois
// lêem os mesmos contadores, para não dizerem coisas diferentes.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import ScanDiagnosticsPanel from '../components/ScanDiagnosticsPanel';
import {
  recordCameraRescan,
  recordManualCameraRetry,
  resetScanDiagnostics
} from '../utils/scanDiagnostics';
import { buildScanDiagnosticsExport } from '../utils/scanDiagnosticsExport';

beforeEach(() => {
  resetScanDiagnostics();
});

afterEach(() => {
  cleanup();
  resetScanDiagnostics();
});

describe('ScanDiagnosticsPanel — arranque da câmara', () => {
  it('sem recuperações diz zero, em vez de esconder a linha', () => {
    render(<ScanDiagnosticsPanel />);

    // A linha existe desde o início: ausente, o painel não diria «não houve
    // retomadas» — diria nada, que é o que o levava a mentir por omissão.
    expect(
      screen.getByText(/Arranque da câmara: 0 retomadas automáticas \(A9\) · 0 «Tentar Novamente»/)
    ).toBeTruthy();
  });

  it('mostra as retomadas do A9 e os toques manuais, cada um no seu número', () => {
    recordCameraRescan();
    recordCameraRescan();
    recordManualCameraRetry();

    render(<ScanDiagnosticsPanel />);

    expect(
      screen.getByText(/Arranque da câmara: 2 retomadas automáticas \(A9\) · 1 «Tentar Novamente»/)
    ).toBeTruthy();
  });

  it('«Atualizar» relê os contadores, como relê o ring', () => {
    render(<ScanDiagnosticsPanel />);

    recordCameraRescan();
    fireEvent.click(screen.getByRole('button', { name: /atualizar/i }));

    // Um só conta, e a frase concorda com ele: «1 retomadas» fazia duvidar do
    // resto do relatório.
    expect(
      screen.getByText(/Arranque da câmara: 1 retomada automática \(A9\) · 0 «Tentar Novamente»/)
    ).toBeTruthy();
  });

  it('«Limpar» repõe os dois contadores', () => {
    recordCameraRescan();
    recordManualCameraRetry();
    render(<ScanDiagnosticsPanel />);

    fireEvent.click(screen.getByRole('button', { name: /limpar/i }));

    expect(
      screen.getByText(/Arranque da câmara: 0 retomadas automáticas \(A9\) · 0 «Tentar Novamente»/)
    ).toBeTruthy();
  });

  it('o texto exportado leva a mesma linha, para o suporte ver o mesmo', () => {
    recordCameraRescan();
    recordCameraRescan();
    recordCameraRescan();
    recordManualCameraRetry();

    const texto = buildScanDiagnosticsExport();

    expect(texto).toContain(
      'Arranque da câmara: 3 retomadas automáticas (A9) · 1 «Tentar Novamente»'
    );
  });

  it('o painel continua a não escrever nada em storage', () => {
    recordCameraRescan();
    render(<ScanDiagnosticsPanel />);
    fireEvent.click(screen.getByRole('button', { name: /atualizar/i }));

    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
  });
});
