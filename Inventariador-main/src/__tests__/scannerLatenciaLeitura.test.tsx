// @vitest-environment jsdom
// src/__tests__/scannerLatenciaLeitura.test.tsx
//
// Captura 2 — medir o tempo até ler no Scanner.
//
// O relógio começa no primeiro quadro com recorte válido que o ZXing não
// descodificou (`decodeFailed`) e pára na primeira leitura confirmada. Recorte
// pequeno demais ou ausente não abre o relógio: aí o problema é outro (zoom,
// pipeline) e já tem contador próprio.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { render, act, cleanup } from '@testing-library/react';
import Scanner from '../components/Scanner';
import { ScannerMode } from '../types';
import { readLatencySamples, resetScanDiagnostics } from '../utils/scanDiagnostics';

const fake = vi.hoisted(() => ({
  success: [] as ((text: string) => Promise<void> | void)[],
  failures: [] as (() => void)[],
  region: null as { x: number; y: number; width: number; height: number } | null
}));

vi.mock('html5-qrcode', () => {
  class FakeHtml5Qrcode {
    static getCameras = vi.fn(async () => []);

    qrRegion?: { x: number; y: number; width: number; height: number };

    constructor() {
      if (fake.region) this.qrRegion = { ...fake.region };
    }

    start = vi.fn(
      async (
        _camera: unknown,
        _config: unknown,
        onSuccess: (text: string) => Promise<void> | void,
        onFailure?: () => void
      ) => {
        fake.success.push(onSuccess);
        if (onFailure) fake.failures.push(onFailure);
      }
    );

    stop = vi.fn(async () => {});
  }

  return {
    Html5Qrcode: FakeHtml5Qrcode,
    Html5QrcodeSupportedFormats: {
      QR_CODE: 0,
      CODE_128: 1,
      EAN_13: 2,
      EAN_8: 3,
      CODE_39: 4,
      UPC_A: 5,
      UPC_E: 6
    }
  };
});

vi.mock('../utils/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }
}));

vi.mock('../utils/scanFeedback', () => ({ playScanFeedback: vi.fn() }));

const VALID_REGION = { x: 0, y: 0, width: 280, height: 95 };
const SMALL_REGION = { x: 0, y: 0, width: 40, height: 20 };

const scanner = () =>
  render(<Scanner mode={ScannerMode.BARCODE} onScan={vi.fn(async () => {})} onClose={vi.fn()} />);

const flush = async (ms = 1600) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};

/** Quadro sem descodificação: o motivo depende da região da instância. */
const semLeitura = async (ms = 0) => {
  const onFailure = fake.failures[fake.failures.length - 1];
  expect(onFailure).toBeTypeOf('function');
  await act(async () => {
    onFailure();
    await vi.advanceTimersByTimeAsync(ms);
  });
};

/** Leitura confirmada, `ms` depois do instante em que o teste a chama. */
const leu = async (ms = 0, text = '7891234567890') => {
  const onSuccess = fake.success[fake.success.length - 1];
  expect(onSuccess).toBeTypeOf('function');
  await act(async () => {
    if (ms > 0) await vi.advanceTimersByTimeAsync(ms);
    await onSuccess(text);
    await vi.advanceTimersByTimeAsync(10);
  });
};

beforeEach(() => {
  resetScanDiagnostics();
  fake.success.length = 0;
  fake.failures.length = 0;
  fake.region = VALID_REGION;
  vi.useFakeTimers();
  Object.defineProperty(navigator, 'mediaDevices', {
    value: { getUserMedia: vi.fn() },
    configurable: true
  });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('Scanner — tempo até ler', () => {
  it('uma leitura sem falhas antes não mede nada', async () => {
    scanner();
    await flush();

    await leu();

    expect(readLatencySamples()).toEqual([]);
  });

  it('mede do primeiro quadro não descodificado até à leitura', async () => {
    scanner();
    await flush();

    await semLeitura();
    await semLeitura(500);
    await leu(200);

    // O relógio abre no primeiro `decodeFailed` (recorte válido, sem texto) e
    // fecha na leitura: 500 + 200 ms.
    expect(readLatencySamples()).toHaveLength(1);
    expect(readLatencySamples()[0]).toBeGreaterThanOrEqual(700);
    expect(readLatencySamples()[0]).toBeLessThan(1000);
  });

  it('cada leitura fecha a sua própria espera', async () => {
    scanner();
    await flush();

    await semLeitura(100);
    await leu();
    await semLeitura(300);
    // Texto diferente do primeiro: a janela de guarda rejeita a repetição.
    await leu(0, '7890000000001');

    expect(readLatencySamples()).toHaveLength(2);
  });

  it('recorte pequeno demais não abre o relógio', async () => {
    fake.region = SMALL_REGION;
    scanner();
    await flush();

    await semLeitura(600);
    await leu();

    expect(readLatencySamples()).toEqual([]);
  });

  it('a amostra é da sessão: o reset limpa-a', async () => {
    scanner();
    await flush();

    await semLeitura(300);
    await leu();
    expect(readLatencySamples()).toHaveLength(1);

    resetScanDiagnostics();

    expect(readLatencySamples()).toEqual([]);
  });
});
