// @vitest-environment jsdom
// src/__tests__/scannerTempoConfirmacao.test.tsx
//
// Captura 2b — o tempo entre a descodificação e a confirmação.
//
// O contrato do `onScan` já distingue três desfechos: gravado (resolve),
// descartado (`false`) e recusado (rejeita). O relógio só pode fechar no
// primeiro: nos outros dois não houve confirmação, e registar uma amostra
// baixaria a mediana com leituras que o operador nem viu confirmadas.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { render, act, cleanup } from '@testing-library/react';
import Scanner from '../components/Scanner';
import { ScannerMode } from '../types';
import {
  confirmationLatencySamples,
  confirmationPhaseSamples,
  CONFIRMATION_PHASES,
  recordConfirmationPhase,
  resetScanDiagnostics
} from '../utils/scanDiagnostics';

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

type OnScan = (result: string) => void | boolean | Promise<void | boolean>;

const renderScanner = (onScan: OnScan) =>
  render(<Scanner mode={ScannerMode.BARCODE} onScan={onScan} onClose={vi.fn()} />);

const flush = async () => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1600);
  });
};

/**
 * Descodifica `text` e deixa correr `ms` de relógio com o `onScan` pendente —
 * o intervalo que o operador espera entre o código lido e o desfecho. O
 * `onScan` resolve/rejeita durante esse avanço, como a gravação real.
 */
const leu = async (ms: number, text = '7891234567890') => {
  const onSuccess = fake.success[fake.success.length - 1];
  expect(onSuccess).toBeTypeOf('function');
  await act(async () => {
    const promise = onSuccess(text);
    await vi.advanceTimersByTimeAsync(ms);
    await promise;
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

describe('Scanner — tempo entre a descodificação e a confirmação', () => {
  it('regista a amostra quando o banco aceita a gravação', async () => {
    const onScan = vi.fn(async () => {
      await new Promise<void>(resolve => setTimeout(resolve, 120));
      return true as const;
    });
    renderScanner(onScan);
    await flush();

    await leu(120);

    expect(onScan).toHaveBeenCalledTimes(1);
    const samples = confirmationLatencySamples();
    expect(samples).toHaveLength(1);
    // O relógio fecha depois dos 120 ms de gravação, não no instante da leitura.
    expect(samples[0]).toBeGreaterThanOrEqual(100);
    expect(samples[0]).toBeLessThan(300);
  });

  it('não regista quando o consumidor descarta a leitura (`false`)', async () => {
    const onScan = vi.fn(async () => false as const);
    renderScanner(onScan);
    await flush();

    await leu(500);

    expect(onScan).toHaveBeenCalledTimes(1);
    expect(confirmationLatencySamples()).toEqual([]);
  });

  it('não regista quando o banco recusa a gravação (rejeita)', async () => {
    const onScan = vi.fn(async () => {
      throw new Error('falha de gravação');
    });
    renderScanner(onScan);
    await flush();

    await leu(500);

    expect(onScan).toHaveBeenCalledTimes(1);
    expect(confirmationLatencySamples()).toEqual([]);
  });

  it('total e fases ficam com o mesmo n numa gravação confirmada', async () => {
    const onScan = vi.fn(async () => {
      recordConfirmationPhase('lookup', 3);
      recordConfirmationPhase('write', 80);
      recordConfirmationPhase('audit', 5);
      recordConfirmationPhase('callback', 12);
      return true as const;
    });
    renderScanner(onScan);
    await flush();

    await leu(200);

    expect(confirmationLatencySamples()).toHaveLength(1);
    for (const phase of CONFIRMATION_PHASES) {
      expect(confirmationPhaseSamples(phase), `fase: ${phase}`).toHaveLength(1);
    }
  });

  it('resolver sem confirmar a gravação não deixa amostras — nem total nem fases', async () => {
    const onScan = vi.fn(async () => {
      // Simula um consumidor que mede fases mas não confirma a gravação
      // (ex.: leitura sem gravação): o buffer é descartado inteiro.
      recordConfirmationPhase('lookup', 3);
      recordConfirmationPhase('write', 90);
    });
    renderScanner(onScan);
    await flush();

    await leu(400);

    expect(onScan).toHaveBeenCalledTimes(1);
    expect(confirmationLatencySamples()).toEqual([]);
    for (const phase of CONFIRMATION_PHASES) {
      expect(confirmationPhaseSamples(phase), `fase: ${phase}`).toEqual([]);
    }
  });

  it('uma leitura descartada seguida de uma aceite regista só a aceite', async () => {
    const onScan = vi
      .fn<OnScan>()
      .mockResolvedValueOnce(false)
      .mockImplementationOnce(async () => {
        await new Promise<void>(resolve => setTimeout(resolve, 90));
        return true as const;
      });
    renderScanner(onScan);
    await flush();

    await leu(400, '7890000000001');
    await leu(90, '7890000000002');

    expect(onScan).toHaveBeenCalledTimes(2);
    expect(confirmationLatencySamples()).toHaveLength(1);
    expect(confirmationLatencySamples()[0]).toBeGreaterThanOrEqual(70);
    expect(confirmationLatencySamples()[0]).toBeLessThan(250);
  });
});
