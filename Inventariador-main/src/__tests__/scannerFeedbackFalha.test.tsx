// @vitest-environment jsdom
// src/__tests__/scannerFeedbackFalha.test.tsx
//
// Captura 11 — «sem recorte» e «não descodificou» não pedem o mesmo gesto, e o
// operador não pode ter de ler o rodapé para o saber.
//
// O que este contrato fixa (e o que NÃO fixa):
// - um quadro isolado não sinaliza: no arranque o primeiro quadro ainda não tem
//   recorte e apitar por isso seria ruído;
// - dois quadros seguidos com o mesmo motivo sinalizam **uma vez**, com o
//   motivo dentro do estímulo (`playScanFeedback(..., 'noRegion')`);
// - uma série longa não repete o estímulo — a 10 fps isso seria uma vibração
//   contínua;
// - mudar de motivo volta a sinalizar, mas nunca dentro do cooldown;
// - `regionTooSmall` não ganha estímulo próprio: continua no rodapé, e um zoom
//   é uma decisão do operador, não um reflexo.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { render, act, cleanup } from '@testing-library/react';
import Scanner from '../components/Scanner';
import { ScannerMode, ScanFeedbackMode } from '../types';
import { playScanFeedback } from '../utils/scanFeedback';
import { resetScanDiagnostics } from '../utils/scanDiagnostics';

const fake = vi.hoisted(() => ({
  success: [] as ((text: string) => Promise<void> | void)[],
  failures: [] as (() => void)[],
  region: null as { x: number; y: number; width: number; height: number } | null
}));

vi.mock('html5-qrcode', () => {
  class FakeHtml5Qrcode {
    static getCameras = vi.fn(async () => []);

    get qrRegion(): { x: number; y: number; width: number; height: number } | undefined {
      return fake.region ? { ...fake.region } : undefined;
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

const scanner = () =>
  render(<Scanner mode={ScannerMode.BARCODE} onScan={vi.fn(async () => {})} onClose={vi.fn()} />);

const flush = async (ms = 1600) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};

/** Um quadro sem descodificação, com o motivo que o recorte lhe dá. */
const quadro = async () => {
  const onFailure = fake.failures[fake.failures.length - 1];
  expect(onFailure).toBeTypeOf('function');
  await act(async () => {
    onFailure();
    await vi.advanceTimersByTimeAsync(0);
  });
};

const quadros = async (n: number) => {
  for (let i = 0; i < n; i += 1) {
    await quadro();
  }
};

beforeEach(() => {
  resetScanDiagnostics();
  vi.mocked(playScanFeedback).mockClear();
  fake.success.length = 0;
  fake.failures.length = 0;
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

describe('Scanner — feedback distinto por motivo (captura 11)', () => {
  it('um quadro sem recorte não sinaliza nada', async () => {
    fake.region = null;
    scanner();
    await flush();

    await quadros(1);

    // No arranque o primeiro quadro ainda não tem recorte: apitar aqui seria
    // ruído em cada abertura de câmara.
    expect(playScanFeedback).not.toHaveBeenCalled();
  });

  it('dois quadros seguidos sem recorte sinalizam «noRegion» uma vez', async () => {
    fake.region = null;
    scanner();
    await flush();

    await quadros(2);

    expect(playScanFeedback).toHaveBeenCalledTimes(1);
    expect(playScanFeedback).toHaveBeenCalledWith(ScanFeedbackMode.BOTH, false, 'noRegion');
  });

  it('uma série longa sem recorte não repete o estímulo', async () => {
    fake.region = null;
    scanner();
    await flush();

    await quadros(6);

    expect(playScanFeedback).toHaveBeenCalledTimes(1);
  });

  it('dois quadros seguidos com recorte sinalizam «decodeFailed» — outro motivo', async () => {
    fake.region = { x: 0, y: 0, width: 280, height: 95 };
    scanner();
    await flush();

    await quadros(2);

    expect(playScanFeedback).toHaveBeenCalledTimes(1);
    expect(playScanFeedback).toHaveBeenCalledWith(ScanFeedbackMode.BOTH, false, 'decodeFailed');
  });

  it('recorte pequeno demais não ganha estímulo — fica no rodapé', async () => {
    fake.region = { x: 0, y: 0, width: 40, height: 20 };
    scanner();
    await flush();

    await quadros(4);

    expect(playScanFeedback).not.toHaveBeenCalled();
  });

  it('mudar de motivo volta a sinalizar, mas só depois do cooldown', async () => {
    fake.region = null;
    scanner();
    await flush();
    await quadros(2);
    expect(playScanFeedback).toHaveBeenCalledTimes(1);

    // O mesmo ecrã a oscilar de motivo não pode virar uma metralhadora de bips.
    fake.region = { x: 0, y: 0, width: 280, height: 95 };
    await quadros(2);
    expect(playScanFeedback).toHaveBeenCalledTimes(1);

    await flush(2600);
    // Fecha a série anterior com um recorte demasiado pequeno (não sinaliza) e
    // abre uma série nova de `decodeFailed` já fora do cooldown.
    fake.region = { x: 0, y: 0, width: 40, height: 20 };
    await quadros(1);
    fake.region = { x: 0, y: 0, width: 280, height: 95 };
    await quadros(2);

    expect(playScanFeedback).toHaveBeenCalledTimes(2);
    expect(playScanFeedback).toHaveBeenLastCalledWith(ScanFeedbackMode.BOTH, false, 'decodeFailed');
  });
});
