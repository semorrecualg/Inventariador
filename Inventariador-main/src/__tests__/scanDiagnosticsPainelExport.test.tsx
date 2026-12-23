// @vitest-environment jsdom
// src/__tests__/scanDiagnosticsPainelExport.test.tsx
//
// Captura 4 no painel: um botão que põe o relatório na área de transferência e,
// quando o navegador não deixa copiar, o mesmo texto visível para se seleccionar
// à mão. Um botão que falha em silêncio seria pior do que não ter botão.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import ScanDiagnosticsPanel from '../components/ScanDiagnosticsPanel';
import {
  classifyScanAttempt,
  recordNoRegionRearm,
  recordReadLatency,
  recordScanAttempt,
  resetScanDiagnostics
} from '../utils/scanDiagnostics';
import { SCAN_EXPORT_TITLE } from '../utils/scanDiagnosticsExport';

const withClipboard = (value: unknown) => {
  Object.defineProperty(navigator, 'clipboard', { value, configurable: true });
};

beforeEach(() => {
  resetScanDiagnostics();
  recordScanAttempt(
    classifyScanAttempt({
      region: { x: 0, y: 0, width: 280, height: 95 },
      mode: 'BARCODE',
      profile: 'performance',
      decodeFps: 15,
      decoded: false
    })
  );
  recordNoRegionRearm();
  recordReadLatency(800);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('ScanDiagnosticsPanel — exportar', () => {
  it('«Copiar diagnóstico» põe o relatório completo na área de transferência', async () => {
    const writeText = vi.fn<(text: string) => Promise<void>>(async () => {});
    withClipboard({ writeText });

    render(<ScanDiagnosticsPanel />);
    fireEvent.click(screen.getByText(/COPIAR DIAGNÓSTICO/i));

    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));

    const text = writeText.mock.calls[0][0] as string;
    expect(text.startsWith(SCAN_EXPORT_TITLE)).toBe(true);
    expect(text).toContain('Tentativas: 1');
    expect(text).toContain('Rearmes por falta de recorte: 1 (resolveram: 0) · limiar 3 s');
    expect(text).toContain('Mediana até ler: 800 ms · P95 800 ms · n=1');

    expect(await screen.findByText('COPIADO')).toBeTruthy();
    expect(screen.getByTestId('scan-diagnostics-export').textContent).toBe(text);
  });

  it('sem área de transferência mostra o texto para copiar à mão', async () => {
    withClipboard(undefined);

    render(<ScanDiagnosticsPanel />);
    fireEvent.click(screen.getByText(/COPIAR DIAGNÓSTICO/i));

    expect(await screen.findByText('NÃO COPIÁVEL')).toBeTruthy();
    expect(screen.getByTestId('scan-diagnostics-export').textContent).toContain(
      'Mediana até ler: 800 ms · P95 800 ms · n=1'
    );
  });

  it('uma escrita recusada não se anuncia como copiada', async () => {
    const writeText = vi.fn(async () => {
      throw new Error('NotAllowedError');
    });
    withClipboard({ writeText });

    render(<ScanDiagnosticsPanel />);
    fireEvent.click(screen.getByText(/COPIAR DIAGNÓSTICO/i));

    expect(await screen.findByText('NÃO COPIÁVEL')).toBeTruthy();
    expect(screen.queryByText('COPIADO')).toBeNull();
  });

  it('o texto exportado segue o ring no momento do clique, não o do arranque', async () => {
    const writeText = vi.fn<(text: string) => Promise<void>>(async () => {});
    withClipboard({ writeText });

    render(<ScanDiagnosticsPanel />);
    recordReadLatency(1200);
    fireEvent.click(screen.getByText(/COPIAR DIAGNÓSTICO/i));

    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    expect(writeText.mock.calls[0][0]).toContain('Mediana até ler: 1000 ms · P95 1200 ms · n=2');
  });
});
