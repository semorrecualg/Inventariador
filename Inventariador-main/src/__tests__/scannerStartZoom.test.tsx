// @vitest-environment jsdom
// src/__tests__/scannerStartZoom.test.tsx
// Etapa 3 da agenda do leitor — zoom de arranque por modo.
// Fixa a regra: barras abrem a 1,0x, QR um pouco mais alto, nunca abaixo de
// 1,0x nem acima do máximo do aparelho, e a escolha guardada do operador ganha.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { render, act, waitFor, cleanup, screen } from '@testing-library/react';
import NativeScanner from '../components/NativeScanner';
import { ScannerMode, ScanFeedbackMode } from '../types';
import {
  SCANNER_START_ZOOM,
  clampStartZoom,
  formatZoomFactor,
  resolveStartZoom,
  zoomSlotFor
} from '../utils/scannerStartZoom';
import { SCANNER_ZOOM_STORAGE_KEY } from '../utils/scannerZoomPreference';
import { getMlKitDiagnostic, resetMlKitDiagnostic } from '../utils/mlkitScanner';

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

const zoomPedido = () => {
  const chamadas = fake.plugin.setZoomRatio.mock.calls as unknown as { zoomRatio: number }[][];
  return chamadas.length ? chamadas[chamadas.length - 1][0].zoomRatio : null;
};

const scanner = (mode: ScannerMode) => (
  <NativeScanner
    mode={mode}
    onScan={vi.fn(() => true)}
    onClose={vi.fn()}
    scanFeedbackMode={ScanFeedbackMode.BOTH}
  />
);

beforeEach(() => {
  localStorage.clear();
  resetMlKitDiagnostic();
  for (const key of Object.keys(fake.listeners)) delete fake.listeners[key];
  vi.clearAllMocks();
  fake.plugin.getMinZoomRatio.mockResolvedValue({ zoomRatio: 1 });
  fake.plugin.getMaxZoomRatio.mockResolvedValue({ zoomRatio: 4 });
});

afterEach(() => {
  cleanup();
});

describe('scannerStartZoom — regra do valor de arranque', () => {
  it('barras arranca a 1,0x e QR um pouco mais alto', () => {
    expect(SCANNER_START_ZOOM.barcode).toBe(1);
    expect(SCANNER_START_ZOOM.qr).toBeGreaterThan(1);

    const range = { min: 1, max: 4 };
    expect(resolveStartZoom({ mode: ScannerMode.BARCODE, range, savedFactor: null })).toBe(1);
    expect(resolveStartZoom({ mode: ScannerMode.QRCODE, range, savedFactor: null })).toBe(SCANNER_START_ZOOM.qr);
  });

  it('não arranca abaixo de 1,0x quando a câmara abre a 0,5x', () => {
    expect(clampStartZoom(0.5, { min: 0.5, max: 8 })).toBe(1);
    expect(clampStartZoom(SCANNER_START_ZOOM.qr, { min: 0.5, max: 8 })).toBe(SCANNER_START_ZOOM.qr);
  });

  it('fica no máximo do aparelho e nunca inventa valores inválidos', () => {
    expect(clampStartZoom(8, { min: 1, max: 2 })).toBe(2);
    expect(clampStartZoom(Number.NaN, { min: 1, max: 2 })).toBe(1);
    // Câmara que só tem 2x ou mais: o arranque é o mínimo dela.
    expect(resolveStartZoom({ mode: ScannerMode.BARCODE, range: { min: 2, max: 6 }, savedFactor: null })).toBe(2);
  });

  it('a preferência antiga ganha ao valor do modo, dentro dos limites', () => {
    const range = { min: 1, max: 4 };
    expect(resolveStartZoom({ mode: ScannerMode.BARCODE, range, savedFactor: 2 })).toBe(2);
    expect(resolveStartZoom({ mode: ScannerMode.BARCODE, range, savedFactor: 100 })).toBe(4);
    // 0,5x relativo ao mínimo: a regra de «nunca abaixo de 1,0x» manda.
    expect(resolveStartZoom({ mode: ScannerMode.BARCODE, range, savedFactor: 0.5 })).toBe(1);
  });

  it('mostra o factor com uma casa decimal, sem saltar', () => {
    expect(formatZoomFactor(1)).toBe('1.0x');
    expect(formatZoomFactor(1.54)).toBe('1.5x');
    expect(formatZoomFactor(2.96)).toBe('3.0x');
    expect(formatZoomFactor(Number.NaN)).toBe('1.0x');
  });

  it('cada modo tem o seu lugar na preferência', () => {
    expect(zoomSlotFor(ScannerMode.BARCODE)).toBe('barcode');
    expect(zoomSlotFor(ScannerMode.QRCODE)).toBe('qr');
  });
});

describe('NativeScanner — zoom de arranque no aparelho', () => {
  it('sem preferência, abre nas barras a 1,0x e mostra 1.0x', async () => {
    render(scanner(ScannerMode.BARCODE));

    await waitFor(() => expect(fake.plugin.setZoomRatio).toHaveBeenCalled());
    expect(zoomPedido()).toBe(1);
    await waitFor(() => expect(screen.getByText('1.0x')).toBeTruthy());
    expect(localStorage.getItem(SCANNER_ZOOM_STORAGE_KEY)).toBeNull();
    expect(getMlKitDiagnostic()?.zoomArranque).toBe(1);
    expect(getMlKitDiagnostic()?.zoomMin).toBe(1);
    expect(getMlKitDiagnostic()?.zoomMax).toBe(4);
  });

  it('sem preferência, o QR abre mais alto do que as barras', async () => {
    render(scanner(ScannerMode.QRCODE));

    await waitFor(() => expect(fake.plugin.setZoomRatio).toHaveBeenCalled());
    expect(zoomPedido()).toBe(SCANNER_START_ZOOM.qr);
    await waitFor(() => expect(screen.getByText(`${SCANNER_START_ZOOM.qr.toFixed(1)}x`)).toBeTruthy());
    expect(getMlKitDiagnostic()?.zoomArranque).toBe(SCANNER_START_ZOOM.qr);
  });

  it('a preferência guardada do operador ganha ao valor do modo', async () => {
    localStorage.setItem(SCANNER_ZOOM_STORAGE_KEY, JSON.stringify({ barcode: 2 }));

    render(scanner(ScannerMode.BARCODE));

    await waitFor(() => expect(fake.plugin.setZoomRatio).toHaveBeenCalled());
    expect(zoomPedido()).toBe(2);
    await waitFor(() => expect(screen.getByText('2.0x')).toBeTruthy());
  });

  it('preferência acima do máximo do aparelho fica no máximo', async () => {
    localStorage.setItem(SCANNER_ZOOM_STORAGE_KEY, JSON.stringify({ barcode: 100 }));

    render(scanner(ScannerMode.BARCODE));

    await waitFor(() => expect(fake.plugin.setZoomRatio).toHaveBeenCalled());
    expect(zoomPedido()).toBe(4);
    await waitFor(() => expect(screen.getByText('4.0x')).toBeTruthy());
  });

  it('abrir o modo QR não mexe na preferência das barras', async () => {
    localStorage.setItem(SCANNER_ZOOM_STORAGE_KEY, JSON.stringify({ barcode: 2 }));

    render(scanner(ScannerMode.QRCODE));

    await waitFor(() => expect(fake.plugin.setZoomRatio).toHaveBeenCalled());
    expect(zoomPedido()).toBe(SCANNER_START_ZOOM.qr);
    await act(async () => {});
    expect(JSON.parse(localStorage.getItem(SCANNER_ZOOM_STORAGE_KEY) || '{}')).toEqual({ barcode: 2 });
  });
});
