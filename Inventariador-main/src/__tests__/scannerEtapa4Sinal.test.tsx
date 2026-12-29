// @vitest-environment jsdom
// src/__tests__/scannerEtapa4Sinal.test.tsx
//
// Etapa 4 da agenda do leitor — um sinal só depois de gravar.
//
// O leitor nativo já esperava pela base antes de apitar, mas a recusa (a base
// devolve `false`) não dizia nada e não havia aviso enquanto a gravação corria:
// o operador afastava o telemóvel sem saber se a leitura entrou. Aqui fixa-se:
// nenhum som antes do fim, um sinal por desfecho, aviso «a gravar…», cartão de
// recusa com o motivo e o tempo de gravação no diagnóstico.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { render, act, waitFor, cleanup, screen, fireEvent } from '@testing-library/react';
import NativeScanner from '../components/NativeScanner';
import { ScannerMode, ScanFeedbackMode } from '../types';
import { playScanFeedback } from '../utils/scanFeedback';
import {
  MOTIVO_LEITOR_PARADO,
  limparMotivoDaLeitura,
  registarMotivoDaLeitura
} from '../utils/motivoDaLeitura';
import {
  readingSaveCounts,
  resetScanDiagnostics,
  saveLatencySamples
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

const CODIGO = '7891234567890';

/** Promessa que o teste fecha quando quiser: é assim que se vê o «a gravar…». */
const deferredScan = () => {
  let resolver: ((value: boolean | void) => void) | null = null;
  let rejecter: ((err: Error) => void) | null = null;
  const onScan = vi.fn(
    () =>
      new Promise<boolean | void>((resolve, reject) => {
        resolver = resolve;
        rejecter = reject;
      })
  );
  return {
    onScan,
    resolve: (value: boolean | void) => resolver?.(value),
    reject: (err: Error) => rejecter?.(err)
  };
};

const scanner = (onScan: (text: string) => Promise<boolean | void>) => (
  <NativeScanner
    mode={ScannerMode.BARCODE}
    onScan={onScan}
    onClose={vi.fn()}
    scanFeedbackMode={ScanFeedbackMode.BOTH}
  />
);

const ler = async (text: string = CODIGO) => {
  await act(async () => {
    fake.listeners.barcodesScanned?.({ barcodes: [{ rawValue: text }] });
  });
};

beforeEach(() => {
  localStorage.clear();
  limparMotivoDaLeitura();
  resetScanDiagnostics();
  for (const key of Object.keys(fake.listeners)) delete fake.listeners[key];
  vi.clearAllMocks();
});

afterEach(() => {
  cleanup();
  document.body.classList.remove('barcode-scanner-active');
});

describe('NativeScanner — etapa 4: sinal só depois de gravar', () => {
  it('não dá sinal nenhum enquanto a gravação corre, e mostra «A gravar…»', async () => {
    const { onScan, resolve } = deferredScan();
    render(scanner(onScan));
    await waitFor(() => expect(fake.plugin.startScan).toHaveBeenCalled());

    await ler();

    expect(onScan).toHaveBeenCalledWith(CODIGO);
    expect(screen.getByText('A gravar…')).toBeTruthy();
    expect(playScanFeedback).not.toHaveBeenCalled();
    expect(screen.queryByText('Lido!')).toBeNull();

    await act(async () => resolve(true));

    expect(playScanFeedback).toHaveBeenCalledTimes(1);
    expect(playScanFeedback).toHaveBeenCalledWith(ScanFeedbackMode.BOTH, false);
    expect(screen.getByText('Lido!')).toBeTruthy();
    expect(screen.queryByText('A gravar…')).toBeNull();
    expect(readingSaveCounts().saved).toBe(1);
  });

  it('a base que recusa tem sinal próprio, cartão com o motivo e «Repetir gravação»', async () => {
    const { onScan, resolve } = deferredScan();
    render(scanner(onScan));
    await waitFor(() => expect(fake.plugin.startScan).toHaveBeenCalled());

    await ler();
    await act(async () => resolve(false));

    // Um sinal, e o da recusa: nada de «Lido!».
    expect(playScanFeedback).toHaveBeenCalledTimes(1);
    expect(playScanFeedback).toHaveBeenCalledWith(ScanFeedbackMode.BOTH, false, 'refused');
    expect(screen.getByText('Código lido — NÃO gravado')).toBeTruthy();
    expect(screen.getByText(/A base não gravou esta leitura/)).toBeTruthy();
    expect(screen.queryByText('Lido!')).toBeNull();
    expect(readingSaveCounts().refused).toBe(1);
    expect(screen.getByTitle('Repetir gravação')).toBeTruthy();
  });

  it('o cartão da recusa mostra o motivo escrito por quem recusou', async () => {
    registarMotivoDaLeitura(MOTIVO_LEITOR_PARADO);
    const { onScan, resolve } = deferredScan();
    render(scanner(onScan));
    await waitFor(() => expect(fake.plugin.startScan).toHaveBeenCalled());

    await ler();
    await act(async () => resolve(false));

    expect(screen.getByText('Código lido — NÃO gravado')).toBeTruthy();
    expect(screen.getByText(MOTIVO_LEITOR_PARADO)).toBeTruthy();
    expect(screen.queryByText(/A base não gravou esta leitura/)).toBeNull();
  });

  it('«Repetir gravação» volta a chamar a base e confirma quando ela grava', async () => {
    const { onScan, resolve } = deferredScan();
    render(scanner(onScan));
    await waitFor(() => expect(fake.plugin.startScan).toHaveBeenCalled());

    await ler();
    await act(async () => resolve(false));

    fireEvent.click(screen.getByTitle('Repetir gravação'));
    await act(async () => resolve(true));

    expect(onScan).toHaveBeenCalledTimes(2);
    // O toque leva `repeticao`: a trava de 2 s da mesma etiqueta não o barra.
    expect(onScan).toHaveBeenLastCalledWith(CODIGO, { repeticao: true });
    expect(screen.getByText('Lido!')).toBeTruthy();
    expect(readingSaveCounts()).toEqual({ saved: 1, refused: 1 });
  });

  it('uma falha da base também dá o sinal de recusa, e não o de sucesso', async () => {
    const { onScan, reject } = deferredScan();
    render(scanner(onScan));
    await waitFor(() => expect(fake.plugin.startScan).toHaveBeenCalled());

    await ler();
    await act(async () => reject(new Error('base cheia')));

    expect(playScanFeedback).toHaveBeenCalledTimes(1);
    expect(playScanFeedback).toHaveBeenCalledWith(ScanFeedbackMode.BOTH, false, 'refused');
    expect(screen.getByText('Código lido — NÃO gravado')).toBeTruthy();
    // O motivo aparece no cartão e na linha de diagnóstico: pelo menos um.
    expect(screen.getAllByText(/base cheia/).length).toBeGreaterThan(0);
    expect(screen.queryByText('Lido!')).toBeNull();
  });

  it('uma leitura sem gravação (`void`) conta como «lido, não gravado»', async () => {
    const { onScan, resolve } = deferredScan();
    render(scanner(onScan));
    await waitFor(() => expect(fake.plugin.startScan).toHaveBeenCalled());

    await ler();
    expect(screen.getByText('A gravar…')).toBeTruthy();
    await act(async () => resolve(undefined));

    // Nada foi gravado nem recusado: sem «Lido!», sem sinal de sucesso, com o
    // cartão e o texto retido para repetir a gravação.
    expect(screen.queryByText('Lido!')).toBeNull();
    expect(screen.getByText('Código lido — NÃO gravado')).toBeTruthy();
    expect(screen.getByText(/Código lido sem gravação/)).toBeTruthy();
    expect(screen.getByTitle('Repetir gravação')).toBeTruthy();
    // Sinal neutro e sem flash de falha: ali nada falhou.
    expect(playScanFeedback).toHaveBeenCalledTimes(1);
    expect(playScanFeedback).toHaveBeenCalledWith(ScanFeedbackMode.BOTH, false, 'unsaved');
    expect(document.getElementById('scanner-save-failure-flash')).toBeNull();
    expect(screen.queryByText('A gravar…')).toBeNull();
    // E a amostra do tempo continua fora: nada foi gravado nem recusado.
    expect(saveLatencySamples()).toHaveLength(0);
    expect(readingSaveCounts()).toEqual({ saved: 0, refused: 0 });
  });

  it('«Repetir gravação» de uma leitura sem gravação confirma só quando a base grava', async () => {
    const { onScan, resolve } = deferredScan();
    render(scanner(onScan));
    await waitFor(() => expect(fake.plugin.startScan).toHaveBeenCalled());

    await ler();
    await act(async () => resolve(undefined));

    fireEvent.click(screen.getByTitle('Repetir gravação'));
    await act(async () => resolve(undefined));

    // Ainda sem gravar: o cartão fica e o texto continua repetível.
    expect(screen.queryByText('Lido!')).toBeNull();
    expect(screen.getByTitle('Repetir gravação')).toBeTruthy();

    fireEvent.click(screen.getByTitle('Repetir gravação'));
    await act(async () => resolve(true));

    expect(onScan).toHaveBeenCalledTimes(3);
    expect(screen.getByText('Lido!')).toBeTruthy();
    expect(readingSaveCounts()).toEqual({ saved: 1, refused: 0 });
  });

  it('guarda o tempo da chamada à base no diagnóstico, gravada ou recusada', async () => {
    const primeira = deferredScan();
    const { unmount } = render(scanner(primeira.onScan));
    await waitFor(() => expect(fake.plugin.startScan).toHaveBeenCalled());

    await ler();
    await act(async () => primeira.resolve(true));
    unmount();

    const segunda = deferredScan();
    render(scanner(segunda.onScan));
    await waitFor(() => expect(fake.plugin.startScan).toHaveBeenCalled());
    await ler('7891234567891');
    await act(async () => segunda.resolve(false));

    // Duas amostras, uma de cada desfecho: a recusa também conta o tempo.
    expect(saveLatencySamples()).toHaveLength(2);
    expect(saveLatencySamples().every(ms => ms >= 0)).toBe(true);
  });
});
