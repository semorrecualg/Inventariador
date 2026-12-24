// @vitest-environment jsdom
// src/__tests__/scanDiagnosticsPainel.test.tsx
//
// A1b — painel do diagnóstico de leitura no Gestor de Base (SRE). O painel lê o
// ring (A3) que o Scanner alimenta, agrega por motivo e permite limpar. Não
// persiste nada: o ring é memória e o painel só o mostra.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import ScanDiagnosticsPanel from '../components/ScanDiagnosticsPanel';
import {
  classifyScanAttempt,
  NO_REGION_REARM_DELAY_MS,
  noRegionRearmCount,
  noRegionRearmResolvedCount,
  recentScanAttempts,
  beginConfirmationMeasure,
  commitConfirmationMeasure,
  recordConfirmationLatency,
  recordConfirmationPhase,
  recordNoRegionRearm,
  recordNoRegionRearmResolved,
  recordReadLatency,
  recordScanAttempt,
  resetScanDiagnostics
} from '../utils/scanDiagnostics';

const registar = (decoded: boolean, region: unknown, profile: 'performance' | 'saver' = 'performance') => {
  recordScanAttempt(
    classifyScanAttempt({
      region,
      mode: 'BARCODE',
      profile,
      decodeFps: profile === 'saver' ? 8 : 10,
      decoded
    })
  );
};

beforeEach(() => {
  resetScanDiagnostics();
});

afterEach(() => {
  cleanup();
  resetScanDiagnostics();
});

describe('ScanDiagnosticsPanel — o ring tem leitor no Gestor de Base', () => {
  it('sem tentativas diz que a sessão está limpa e não inventa números', () => {
    render(<ScanDiagnosticsPanel />);

    expect(screen.getByText('Sem tentativas nesta sessão')).toBeTruthy();
    expect(screen.queryAllByTestId('scan-diagnostics-row')).toHaveLength(0);
  });

  it('mostra o total e uma linha por motivo, com a contagem', () => {
    registar(false, undefined); // noRegion
    registar(false, { x: 0, y: 0, width: 280, height: 95 }); // decodeFailed

    render(<ScanDiagnosticsPanel />);

    expect(screen.getByText(/Tentativas: 2/)).toBeTruthy();
    const rows = screen.getAllByTestId('scan-diagnostics-row').map(row => row.textContent);
    expect(rows[0]).toContain('Sem recorte · 1 (50%)');
    expect(rows[1]).toContain('Não descodificou · 1 (50%)');
  });

  it('«Atualizar» relê o ring depois de novas tentativas', () => {
    render(<ScanDiagnosticsPanel />);
    expect(screen.getByText('Sem tentativas nesta sessão')).toBeTruthy();

    registar(false, undefined);
    fireEvent.click(screen.getByRole('button', { name: /atualizar/i }));

    expect(screen.getByText(/Tentativas: 1/)).toBeTruthy();
    expect(screen.getByText(/Sem recorte · 1 \(100%\)/)).toBeTruthy();
  });

  it('«Limpar» esvazia o ring e o painel volta ao estado limpo', () => {
    registar(false, undefined);
    render(<ScanDiagnosticsPanel />);
    expect(screen.getByText(/Tentativas: 1/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /limpar/i }));

    expect(recentScanAttempts()).toEqual([]);
    expect(screen.getByText('Sem tentativas nesta sessão')).toBeTruthy();
  });

  it('mostra o contador de rearmes por falta de recorte', () => {
    recordNoRegionRearm();
    recordNoRegionRearm();

    render(<ScanDiagnosticsPanel />);

    expect(screen.getByText(/Rearmes por falta de recorte: 2/)).toBeTruthy();
  });

  it('o «3 s» do texto vem do limiar, não de um literal', () => {
    render(<ScanDiagnosticsPanel />);

    expect(
      screen.getByText(
        new RegExp(`dispara após ${Math.round(NO_REGION_REARM_DELAY_MS / 1000)} s sem recorte`)
      )
    ).toBeTruthy();
  });

  it('diz quantos rearmes resolveram, para o limiar ter veredicto', () => {
    recordNoRegionRearm();
    recordNoRegionRearm();
    recordNoRegionRearm();
    recordNoRegionRearmResolved();

    render(<ScanDiagnosticsPanel />);

    expect(screen.getByText(/Rearmes por falta de recorte: 3 \(resolveram: 1\)/)).toBeTruthy();
  });

  it('mostra a mediana do tempo até ler', () => {
    recordReadLatency(900);
    recordReadLatency(300);
    recordReadLatency(600);

    render(<ScanDiagnosticsPanel />);

    expect(screen.getByText(/Mediana até ler: 600 ms · P95 900 ms · n=3/)).toBeTruthy();
  });

  it('sem leituras medidas diz «sem amostra»', () => {
    render(<ScanDiagnosticsPanel />);

    expect(screen.getByText(/Mediana até ler: sem amostra/)).toBeTruthy();
  });

  it('mostra a mediana entre a descodificação e a confirmação', () => {
    recordConfirmationLatency(80);
    recordConfirmationLatency(20);
    recordConfirmationLatency(50);

    render(<ScanDiagnosticsPanel />);

    expect(screen.getByText(/Confirmação após descodificar: 50 ms · n=3/)).toBeTruthy();
  });

  it('sem confirmações medidas diz «sem amostra»', () => {
    render(<ScanDiagnosticsPanel />);

    expect(screen.getByText(/Confirmação após descodificar: sem amostra/)).toBeTruthy();
  });

  it('mostra as quatro fases da confirmação, cada uma com a sua mediana', () => {
    beginConfirmationMeasure(0);
    recordConfirmationPhase('lookup', 3);
    recordConfirmationPhase('write', 120);
    recordConfirmationPhase('audit', 6);
    recordConfirmationPhase('callback', 30);
    commitConfirmationMeasure(0);
    beginConfirmationMeasure(0);
    recordConfirmationPhase('lookup', 1);
    recordConfirmationPhase('write', 80);
    recordConfirmationPhase('audit', 4);
    recordConfirmationPhase('callback', 20);
    commitConfirmationMeasure(0);

    render(<ScanDiagnosticsPanel />);

    const phases = screen
      .getAllByTestId('scan-diagnostics-confirmation-phase')
      .map(node => node.textContent);
    expect(phases).toEqual([
      'Confirmação — leitura: 2 ms · n=2',
      'Confirmação — gravação: 100 ms · n=2',
      'Confirmação — auditoria: 5 ms · n=2',
      'Confirmação — callback: 25 ms · n=2'
    ]);
  });

  it('sem fases medidas mostra «sem amostra» em cada uma', () => {
    render(<ScanDiagnosticsPanel />);

    const phases = screen
      .getAllByTestId('scan-diagnostics-confirmation-phase')
      .map(node => node.textContent);
    expect(phases).toHaveLength(4);
    expect(phases.every(text => text?.includes('sem amostra'))).toBe(true);
  });

  it('«Limpar» também repõe o contador de rearmes', () => {
    recordNoRegionRearm();
    recordNoRegionRearmResolved();
    render(<ScanDiagnosticsPanel />);

    fireEvent.click(screen.getByRole('button', { name: /limpar/i }));

    expect(noRegionRearmCount()).toBe(0);
    expect(noRegionRearmResolvedCount()).toBe(0);
    expect(screen.getByText(/Rearmes por falta de recorte: 0 \(resolveram: 0\)/)).toBeTruthy();
  });

  it('o painel não escreve nada em storage', () => {
    registar(false, undefined, 'saver');
    render(<ScanDiagnosticsPanel />);

    fireEvent.click(screen.getByRole('button', { name: /atualizar/i }));

    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
  });
});
