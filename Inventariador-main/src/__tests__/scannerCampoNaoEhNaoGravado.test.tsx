// @vitest-environment jsdom
// src/__tests__/scannerCampoNaoEhNaoGravado.test.tsx
//
// A consulta e a rotulagem abrem o leitor só para preencher um campo (o filtro
// da etiqueta, a descrição do rótulo) e fecham-no logo. Essas leituras não
// gravam nada. No leitor nativo resolviam `void`, que é «lido, não gravado», e
// o operador via o cartão âmbar «CÓDIGO LIDO — NÃO GRAVADO» com «Repetir
// gravação» para uma leitura que fez o que tinha de fazer. Passam a devolver
// `campo`, e o leitor trata esse desfecho em silêncio.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { render, act, waitFor, cleanup, screen } from '@testing-library/react';
import NativeScanner from '../components/NativeScanner';
import { ScannerMode, ScanFeedbackMode } from '../types';
import { playScanFeedback } from '../utils/scanFeedback';
import { LEITURA_PREENCHEU_CAMPO } from '../utils/scanOutcome';
import { readingSaveCounts, resetScanDiagnostics, saveLatencySamples } from '../utils/scanDiagnostics';

type Listener = (event: unknown) => void;

const fake = vi.hoisted(() => {
  const listeners: Record<string, Listener> = {};
  const plugin = {
    isSupported: vi.fn(async () => ({ supported: true })),
    checkPermissions: vi.fn(async () => ({ camera: 'granted' })),
    requestPermissions: vi.fn(async () => ({ camera: 'granted' })),
    isGoogleBarcodeScannerModuleAvailable: vi.fn(async () => ({ available: true })),
    addListener: vi.fn(async (eventName: string, listener: Listener) => {
      listeners[eventName] = listener;
      return { remove: vi.fn(async () => { delete listeners[eventName]; }) };
    }),
    removeAllListeners: vi.fn(async () => {}),
    startScan: vi.fn(async () => {}),
    stopScan: vi.fn(async () => {}),
    enableTorch: vi.fn(async () => {}),
    disableTorch: vi.fn(async () => {}),
    isTorchAvailable: vi.fn(async () => ({ available: true })),
    getMinZoomRatio: vi.fn(async () => ({ zoomRatio: 1 })),
    getMaxZoomRatio: vi.fn(async () => ({ zoomRatio: 4 })),
    getZoomRatio: vi.fn(async () => ({ zoomRatio: 1 })),
    setZoomRatio: vi.fn(async () => {})
  };
  return { listeners, plugin };
});

vi.mock('@capacitor-mlkit/barcode-scanning', () => ({ BarcodeScanner: fake.plugin }));
vi.mock('../utils/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }
}));
vi.mock('../utils/scanFeedback', () => ({ playScanFeedback: vi.fn() }));

const CODIGO = '005946';

const ler = async (text: string = CODIGO) => {
  await act(async () => {
    fake.listeners.barcodesScanned?.({ barcodes: [{ rawValue: text }] });
  });
};

beforeEach(() => {
  localStorage.clear();
  resetScanDiagnostics();
  for (const key of Object.keys(fake.listeners)) delete fake.listeners[key];
  vi.clearAllMocks();
});

afterEach(() => {
  cleanup();
  document.body.classList.remove('barcode-scanner-active');
});

describe('NativeScanner — leitura que só preenche um campo', () => {
  it('não mostra o cartão âmbar nem pede para repetir a gravação', async () => {
    const onScan = vi.fn(async () => LEITURA_PREENCHEU_CAMPO);
    render(
      <NativeScanner
        mode={ScannerMode.BARCODE}
        onScan={onScan}
        onClose={vi.fn()}
        scanFeedbackMode={ScanFeedbackMode.BOTH}
      />
    );
    await waitFor(() => expect(fake.plugin.startScan).toHaveBeenCalled());

    await ler();

    expect(onScan).toHaveBeenCalledWith(CODIGO);
    expect(document.getElementById('scanner-save-failure')).toBeNull();
    expect(screen.queryByText('Código lido — NÃO gravado')).toBeNull();
    expect(screen.queryByTitle('Repetir gravação')).toBeNull();
    expect(document.getElementById('scanner-save-failure-flash')).toBeNull();
  });

  it('dá o sinal da leitura e não conta como gravação', async () => {
    const onScan = vi.fn(async () => LEITURA_PREENCHEU_CAMPO);
    render(
      <NativeScanner
        mode={ScannerMode.BARCODE}
        onScan={onScan}
        onClose={vi.fn()}
        scanFeedbackMode={ScanFeedbackMode.BOTH}
      />
    );
    await waitFor(() => expect(fake.plugin.startScan).toHaveBeenCalled());

    await ler();

    expect(playScanFeedback).toHaveBeenCalledTimes(1);
    expect(playScanFeedback).toHaveBeenCalledWith(ScanFeedbackMode.BOTH, false);
    expect(screen.getByText('Lido!')).toBeTruthy();
    // Nada foi gravado nem recusado.
    expect(readingSaveCounts()).toEqual({ saved: 0, refused: 0 });
    expect(saveLatencySamples()).toHaveLength(0);
  });
});
