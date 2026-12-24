// @vitest-environment jsdom
// src/__tests__/mlkitLeitorNativo.test.tsx
// Agenda, fases 6 e 7 — leitor nativo Android com ML Kit.
// Fixa o que o teste em campo precisa de saber: o leitor nativo só abre quando
// a marca local está ligada, o arranque pede permissão e inicia a leitura com
// os formatos certos, a leitura segue a mesma regra de repetição do leitor web,
// a lanterna e o zoom usam o plugin, o diagnóstico de câmara é registado e o
// ecrã volta ao leitor antigo quando o operador o pede.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { render, act, screen, waitFor, cleanup, fireEvent } from '@testing-library/react';
import NativeScanner from '../components/NativeScanner';
import { ScannerMode, ScanFeedbackMode } from '../types';
import {
  MLKIT_READER_FLAG_KEY,
  formatMlKitDiagnostic,
  getMlKitDiagnostic,
  isMlKitReaderEnabled,
  mlkitFormatsFor,
  resetMlKitDiagnostic,
  setMlKitReaderEnabled,
  shouldUseNativeReader
} from '../utils/mlkitScanner';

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

const baseProps = {
  mode: ScannerMode.BARCODE,
  onScan: vi.fn(() => true),
  onClose: vi.fn(),
  scanFeedbackMode: ScanFeedbackMode.BOTH
};

beforeEach(() => {
  localStorage.clear();
  resetMlKitDiagnostic();
  for (const key of Object.keys(fake.listeners)) delete fake.listeners[key];
  vi.clearAllMocks();
  fake.plugin.isSupported.mockResolvedValue({ supported: true });
  fake.plugin.checkPermissions.mockResolvedValue({ camera: 'granted' });
  fake.plugin.requestPermissions.mockResolvedValue({ camera: 'granted' });
  fake.plugin.isGoogleBarcodeScannerModuleAvailable.mockResolvedValue({ available: true });
  fake.plugin.isTorchAvailable.mockResolvedValue({ available: true });
});

afterEach(() => {
  cleanup();
  document.body.classList.remove('barcode-scanner-active');
});

describe('mlkitScanner — escolha do leitor e formatos', () => {
  it('a marca local nasce ligada e liga/desliga sem rede', () => {
    expect(isMlKitReaderEnabled()).toBe(true);
    setMlKitReaderEnabled(false);
    expect(localStorage.getItem(MLKIT_READER_FLAG_KEY)).toBe('0');
    expect(isMlKitReaderEnabled()).toBe(false);
    setMlKitReaderEnabled(true);
    expect(localStorage.getItem(MLKIT_READER_FLAG_KEY)).toBeNull();
    expect(isMlKitReaderEnabled()).toBe(true);
  });

  it('só usa o leitor nativo no Android sem a marca de recusa', () => {
    expect(shouldUseNativeReader({ isNative: true, platform: 'android', enabled: true })).toBe(true);
    expect(shouldUseNativeReader({ isNative: true, platform: 'android', enabled: false })).toBe(false);
    expect(shouldUseNativeReader({ isNative: false, platform: 'web', enabled: true })).toBe(false);
    expect(shouldUseNativeReader({ isNative: true, platform: 'ios', enabled: true })).toBe(false);
  });

  it('usa os mesmos formatos do leitor web', () => {
    expect(mlkitFormatsFor('BARCODE')).toEqual(['CODE_128', 'EAN_13', 'EAN_8', 'CODE_39', 'UPC_A', 'UPC_E']);
    expect(mlkitFormatsFor('QRCODE')).toEqual(['QR_CODE']);
  });
});

describe('NativeScanner — fase 6 (arranque, camada transparente e ciclo de vida)', () => {
  it('pede permissão, inicia o ML Kit com os formatos e mostra a camada transparente', async () => {
    render(<NativeScanner {...baseProps} />);

    await waitFor(() => expect(fake.plugin.startScan).toHaveBeenCalledTimes(1));
    expect(fake.plugin.startScan).toHaveBeenCalledWith({
      formats: ['CODE_128', 'EAN_13', 'EAN_8', 'CODE_39', 'UPC_A', 'UPC_E'],
      lensFacing: 'BACK'
    });
    expect(document.body.classList.contains('barcode-scanner-active')).toBe(true);
    expect(fake.plugin.addListener).toHaveBeenCalledWith('barcodesScanned', expect.any(Function));

    const diagnostico = getMlKitDiagnostic();
    expect(diagnostico?.ativo).toBe(true);
    expect(diagnostico?.modulo).toBe('ok');
    expect(formatMlKitDiagnostic()).toContain('Leitor nativo ML Kit: ativo');
  });

  it('lê pelo evento barcodesScanned, grava e respeita a janela de repetição', async () => {
    const onScan = vi.fn(() => true);
    render(<NativeScanner {...baseProps} onScan={onScan} />);
    await waitFor(() => expect(fake.plugin.startScan).toHaveBeenCalled());

    await act(async () => {
      fake.listeners.barcodesScanned?.({ barcodes: [{ rawValue: '7891234567890' }] });
    });
    await waitFor(() => expect(onScan).toHaveBeenCalledWith('7891234567890'));
    await waitFor(() => expect(screen.getByText('Lido!')).toBeTruthy());

    await act(async () => {
      fake.listeners.barcodesScanned?.({ barcodes: [{ rawValue: '7891234567890' }] });
    });
    expect(onScan).toHaveBeenCalledTimes(1);
  });

  it('mostra o erro do evento scanError e regista no diagnóstico', async () => {
    render(<NativeScanner {...baseProps} />);
    await waitFor(() => expect(fake.plugin.startScan).toHaveBeenCalled());
    expect(fake.plugin.addListener).toHaveBeenCalledWith('scanError', expect.any(Function));

    await act(async () => {
      fake.listeners.scanError?.({ message: 'Câmara ocupada' });
    });
    await waitFor(() => expect(screen.getByText('Câmara ocupada')).toBeTruthy());
    expect(getMlKitDiagnostic()?.ultimoErro).toBe('Câmara ocupada');
    await waitFor(() => expect(fake.plugin.stopScan).toHaveBeenCalled());
  });

  it('para a leitura e limpa a camada ao desmontar', async () => {
    const { unmount } = render(<NativeScanner {...baseProps} />);
    await waitFor(() => expect(fake.plugin.startScan).toHaveBeenCalled());
    unmount();
    await waitFor(() => expect(fake.plugin.stopScan).toHaveBeenCalled());
    expect(document.body.classList.contains('barcode-scanner-active')).toBe(false);
  });

  it('permissão recusada mostra o erro e o botão de voltar ao leitor antigo', async () => {
    fake.plugin.checkPermissions.mockResolvedValue({ camera: 'denied' });
    fake.plugin.requestPermissions.mockResolvedValue({ camera: 'denied' });
    const onFallback = vi.fn();
    render(<NativeScanner {...baseProps} onFallback={onFallback} />);

    await waitFor(() => expect(screen.getAllByText(/Câmera bloqueada/).length).toBeGreaterThan(0));
    expect(fake.plugin.startScan).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('Usar leitor antigo'));
    expect(onFallback).toHaveBeenCalledTimes(1);
  });
});

describe('NativeScanner — contador de leituras no diagnóstico', () => {
  it('conta cada evento barcodesScanned e mostra o último texto lido', async () => {
    const onScan = vi.fn(() => true);
    render(<NativeScanner {...baseProps} onScan={onScan} />);
    await waitFor(() => expect(fake.plugin.startScan).toHaveBeenCalled());
    expect(screen.getByText(/leituras 0/)).toBeTruthy();

    await act(async () => {
      fake.listeners.barcodesScanned?.({ barcodes: [{ rawValue: '7891234567890' }] });
    });
    await waitFor(() => expect(screen.getByText(/leituras 1/)).toBeTruthy());
    expect(screen.getByText(/último: 7891234567890/)).toBeTruthy();
    expect(getMlKitDiagnostic()?.leituras).toBe(1);
    expect(getMlKitDiagnostic()?.ultimoTexto).toBe('7891234567890');

    // A mesma etiqueta dentro da janela de repetição não grava outra vez, mas
    // conta na mesma: o operador vê que o leitor leu.
    await act(async () => {
      fake.listeners.barcodesScanned?.({ barcodes: [{ rawValue: '7891234567890' }] });
    });
    await waitFor(() => expect(screen.getByText(/leituras 2/)).toBeTruthy());
    expect(onScan).toHaveBeenCalledTimes(1);

    // Um evento sem texto também conta e não apaga o último texto.
    await act(async () => {
      fake.listeners.barcodesScanned?.({ barcodes: [] });
    });
    await waitFor(() => expect(screen.getByText(/leituras 3/)).toBeTruthy());
    expect(getMlKitDiagnostic()?.ultimoTexto).toBe('7891234567890');
  });
});

describe('NativeScanner — confirmação visível (modal por cima do leitor)', () => {
  it('pausa a leitura e devolve a app quando um modal cobre o leitor', async () => {
    const { rerender } = render(<NativeScanner {...baseProps} />);
    await waitFor(() => expect(fake.plugin.startScan).toHaveBeenCalledTimes(1));
    expect(document.body.classList.contains('barcode-scanner-active')).toBe(true);
    expect(screen.getByText('Modo Código de Barras')).toBeTruthy();

    rerender(<NativeScanner {...baseProps} isCoveredByModal />);
    await waitFor(() => expect(fake.plugin.stopScan).toHaveBeenCalled());
    expect(document.body.classList.contains('barcode-scanner-active')).toBe(false);
    expect(screen.queryByText('Modo Código de Barras')).toBeNull();

    rerender(<NativeScanner {...baseProps} isCoveredByModal={false} />);
    await waitFor(() => expect(fake.plugin.startScan).toHaveBeenCalledTimes(2));
    expect(document.body.classList.contains('barcode-scanner-active')).toBe(true);
  });
});

describe('NativeScanner — fase 7 (lanterna, zoom e diagnóstico de câmara)', () => {
  it('aplica o zoom pelo plugin, guarda o factor e liga a lanterna', async () => {
    const { rerender } = render(<NativeScanner {...baseProps} torch="off" onTorchToggle={vi.fn()} />);
    await waitFor(() => expect(fake.plugin.setZoomRatio).toHaveBeenCalledWith({ zoomRatio: 1 }));
    await waitFor(() => expect(screen.getByText('1.0x')).toBeTruthy());

    fireEvent.click(screen.getByLabelText('Aumentar zoom'));
    await waitFor(() => expect(fake.plugin.setZoomRatio).toHaveBeenCalledTimes(2));
    const chamadas = fake.plugin.setZoomRatio.mock.calls as unknown as { zoomRatio: number }[][];
    expect(chamadas[1][0].zoomRatio).toBeGreaterThan(1);
    expect(localStorage.getItem('gbr_scanner_zoom')).toContain('barcode');

    rerender(<NativeScanner {...baseProps} torch="on" onTorchToggle={vi.fn()} />);
    await waitFor(() => expect(fake.plugin.enableTorch).toHaveBeenCalled());

    const diagnostico = getMlKitDiagnostic();
    expect(diagnostico?.lanterna).toBe(true);
    expect(diagnostico?.zoomMin).toBe(1);
    expect(diagnostico?.zoomMax).toBe(4);
  });
});
