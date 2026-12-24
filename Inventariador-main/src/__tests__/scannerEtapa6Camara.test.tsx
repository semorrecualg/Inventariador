// @vitest-environment jsdom
// src/__tests__/scannerEtapa6Camara.test.tsx
//
// Etapa 6 da agenda do leitor — câmara sem reinícios e sem pausas duplas.
//
// O leitor nativo parava a câmara duas vezes por janela aberta (o cleanup do
// efeito e o corpo, mais o `startScanner`), pedia a permissão outra vez ao
// reabrir e não deixava rasto de nada disto. Aqui fixa-se: uma paragem por
// evento com o motivo, uma reabertura por paragem, permissão pedida uma só vez,
// lanterna e zoom a sobreviver à janela, e um erro que não reinicia a câmara
// sozinho.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { render, act, waitFor, cleanup, screen, fireEvent } from '@testing-library/react';
import NativeScanner from '../components/NativeScanner';
import { ScannerMode, ScanFeedbackMode } from '../types';
import {
  cameraRestartCount,
  cameraStopCounts,
  cameraStopTotal,
  resetScanDiagnostics
} from '../utils/scanDiagnostics';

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
  resetScanDiagnostics();
  for (const key of Object.keys(fake.listeners)) delete fake.listeners[key];
  vi.clearAllMocks();
  fake.plugin.isSupported.mockResolvedValue({ supported: true });
  fake.plugin.checkPermissions.mockResolvedValue({ camera: 'granted' });
  fake.plugin.requestPermissions.mockResolvedValue({ camera: 'granted' });
  fake.plugin.isGoogleBarcodeScannerModuleAvailable.mockResolvedValue({ available: true });
  fake.plugin.isTorchAvailable.mockResolvedValue({ available: true });
  fake.plugin.getMinZoomRatio.mockResolvedValue({ zoomRatio: 1 });
  fake.plugin.getMaxZoomRatio.mockResolvedValue({ zoomRatio: 4 });
});

afterEach(() => {
  cleanup();
  document.body.classList.remove('barcode-scanner-active');
});

describe('NativeScanner — etapa 6: ciclo da câmara', () => {
  it('abrir e fechar uma janela custa uma paragem e uma reabertura', async () => {
    const { rerender } = render(<NativeScanner {...baseProps} />);
    await waitFor(() => expect(fake.plugin.startScan).toHaveBeenCalledTimes(1));
    expect(cameraStopTotal()).toBe(0);

    rerender(<NativeScanner {...baseProps} isCoveredByModal />);
    await waitFor(() => expect(fake.plugin.stopScan).toHaveBeenCalledTimes(1));
    // Uma paragem, não duas: o cleanup do efeito já não pára por conta própria.
    expect(cameraStopTotal()).toBe(1);
    expect(cameraStopCounts().janela).toBe(1);
    expect(document.body.classList.contains('barcode-scanner-active')).toBe(false);

    rerender(<NativeScanner {...baseProps} isCoveredByModal={false} />);
    await waitFor(() => expect(fake.plugin.startScan).toHaveBeenCalledTimes(2));
    expect(cameraRestartCount()).toBe(1);
    expect(document.body.classList.contains('barcode-scanner-active')).toBe(true);
  });

  it('pausa e janela juntas não somam duas paragens', async () => {
    const { rerender } = render(<NativeScanner {...baseProps} />);
    await waitFor(() => expect(fake.plugin.startScan).toHaveBeenCalledTimes(1));

    rerender(<NativeScanner {...baseProps} isPaused />);
    await waitFor(() => expect(cameraStopCounts().pausa).toBe(1));

    rerender(<NativeScanner {...baseProps} isPaused isCoveredByModal />);
    await act(async () => {});

    // A câmara já estava parada: o segundo pedido não conta nem chama o plugin.
    expect(cameraStopTotal()).toBe(1);
    expect(fake.plugin.stopScan).toHaveBeenCalledTimes(1);
  });

  it('uma janela aberta a meio do arranque não deixa a câmara viva por trás', async () => {
    let resolverModulo: (() => void) | null = null;
    fake.plugin.isGoogleBarcodeScannerModuleAvailable.mockImplementationOnce(
      () =>
        new Promise<{ available: boolean }>(resolve => {
          resolverModulo = () => resolve({ available: true });
        })
    );
    const { rerender } = render(<NativeScanner {...baseProps} />);
    await waitFor(() =>
      expect(fake.plugin.isGoogleBarcodeScannerModuleAvailable).toHaveBeenCalled()
    );

    // A janela abre com o arranque ainda a meio (módulo, permissão).
    rerender(<NativeScanner {...baseProps} isCoveredByModal />);
    await act(async () => resolverModulo?.());
    await act(async () => {});

    // O arranque acaba depois da paragem: a câmara pára e a app fica visível.
    expect(fake.plugin.stopScan).toHaveBeenCalled();
    expect(document.body.classList.contains('barcode-scanner-active')).toBe(false);
    expect(fake.listeners.barcodesScanned).toBeUndefined();
  });

  it('não pede a permissão outra vez depois de uma janela', async () => {
    const { rerender } = render(<NativeScanner {...baseProps} />);
    await waitFor(() => expect(fake.plugin.startScan).toHaveBeenCalledTimes(1));
    expect(fake.plugin.checkPermissions).toHaveBeenCalledTimes(1);

    rerender(<NativeScanner {...baseProps} isCoveredByModal />);
    await waitFor(() => expect(fake.plugin.stopScan).toHaveBeenCalled());
    rerender(<NativeScanner {...baseProps} isCoveredByModal={false} />);
    await waitFor(() => expect(fake.plugin.startScan).toHaveBeenCalledTimes(2));

    expect(fake.plugin.checkPermissions).toHaveBeenCalledTimes(1);
    expect(fake.plugin.requestPermissions).not.toHaveBeenCalled();
  });

  it('o zoom escolhido e a lanterna voltam depois de uma janela', async () => {
    const { rerender } = render(
      <NativeScanner {...baseProps} torch="on" onTorchToggle={vi.fn()} />
    );
    await waitFor(() => expect(fake.plugin.startScan).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(fake.plugin.enableTorch).toHaveBeenCalled());
    const lanternaAntes = fake.plugin.enableTorch.mock.calls.length;

    fireEvent.click(screen.getByLabelText('Aumentar zoom'));
    await waitFor(() => expect(fake.plugin.setZoomRatio).toHaveBeenCalledTimes(2));
    const chamadas = fake.plugin.setZoomRatio.mock.calls as unknown as { zoomRatio: number }[][];
    const zoomEscolhido = chamadas[1][0].zoomRatio;
    expect(zoomEscolhido).toBeGreaterThan(1);

    rerender(<NativeScanner {...baseProps} torch="on" onTorchToggle={vi.fn()} isCoveredByModal />);
    await waitFor(() => expect(fake.plugin.stopScan).toHaveBeenCalled());
    rerender(<NativeScanner {...baseProps} torch="on" onTorchToggle={vi.fn()} />);
    await waitFor(() => expect(fake.plugin.startScan).toHaveBeenCalledTimes(2));

    await waitFor(() => {
      const ultima = (fake.plugin.setZoomRatio.mock.calls as unknown as { zoomRatio: number }[][]).at(-1);
      expect(ultima?.[0].zoomRatio).toBeCloseTo(zoomEscolhido, 5);
    });
    await waitFor(() =>
      expect(fake.plugin.enableTorch.mock.calls.length).toBeGreaterThan(lanternaAntes)
    );
  });

  it('um erro do ML Kit pára a câmara uma vez com o motivo e não a reinicia sozinho', async () => {
    render(<NativeScanner {...baseProps} />);
    await waitFor(() => expect(fake.plugin.startScan).toHaveBeenCalledTimes(1));

    await act(async () => {
      fake.listeners.scanError?.({ message: 'Câmara ocupada' });
    });

    await waitFor(() => expect(screen.getByText('Câmara ocupada')).toBeTruthy());
    await waitFor(() => expect(cameraStopCounts().erro).toBe(1));
    expect(cameraStopTotal()).toBe(1);
    // Sem reinício automático: o operador é que toca em «Tentar Novamente».
    await act(async () => {});
    expect(fake.plugin.startScan).toHaveBeenCalledTimes(1);
    expect(cameraRestartCount()).toBe(0);
  });

  it('«Limpar» repõe o ciclo da câmara', async () => {
    const { rerender } = render(<NativeScanner {...baseProps} />);
    await waitFor(() => expect(fake.plugin.startScan).toHaveBeenCalledTimes(1));
    rerender(<NativeScanner {...baseProps} isCoveredByModal />);
    await waitFor(() => expect(cameraStopTotal()).toBe(1));

    resetScanDiagnostics();

    expect(cameraStopTotal()).toBe(0);
    expect(cameraRestartCount()).toBe(0);
  });
});
