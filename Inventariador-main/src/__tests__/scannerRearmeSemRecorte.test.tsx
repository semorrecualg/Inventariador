// @vitest-environment jsdom
// src/__tests__/scannerRearmeSemRecorte.test.tsx
//
// A9b — rearmar a leitura quando o pipeline está SEM RECORTE.
//
// O A9 fixou uma fronteira: `decodeFailed` é do operador (enquadramento) e não
// reinicia a câmara. `noRegion` é outra coisa: não há recorte nenhum (arranque a
// meio, viewfinder a 0 px, região pedida antes do vídeo ter dimensões). Nesse
// caso o operador pode apontar bem e o ZXing nunca recebe imagem — reiniciar o
// pipeline uma vez é legítimo.
//
// Contrato fixado aqui:
// - 3 s seguidos de `noRegion`, com a câmara viva → um reinício (stop + start),
//   uma só vez;
// - menos de 3 s não reinicia;
// - nunca em ciclo: uma série longa de `noRegion` continua a valer um reinício;
// - uma leitura confirmada repõe o relógio — e uma série nova pode rearmar;
// - `decodeFailed` continua a não reiniciar nada (só o `noRegion` arma).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { render, act, cleanup } from '@testing-library/react';
import Scanner from '../components/Scanner';
import { ScannerMode } from '../types';
import {
  noRegionRearmCount,
  noRegionRearmResolvedCount,
  recentScanAttempts,
  resetScanDiagnostics
} from '../utils/scanDiagnostics';

const fake = vi.hoisted(() => ({
  starts: 0,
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
        fake.starts += 1;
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

/** Quadro sem descodificação: com `region` nula, o motivo é `noRegion`. */
const semRecorte = async () => {
  const onFailure = fake.failures[fake.failures.length - 1];
  expect(onFailure).toBeTypeOf('function');
  await act(async () => {
    onFailure();
    await vi.advanceTimersByTimeAsync(0);
  });
};

/** Leitura confirmada: prova que há região e o pipeline está vivo. */
const leu = async (text = '7891234567890') => {
  const onSuccess = fake.success[fake.success.length - 1];
  expect(onSuccess).toBeTypeOf('function');
  await act(async () => {
    await onSuccess(text);
    await vi.advanceTimersByTimeAsync(10);
  });
};

/** Primeiro quadro sem recorte e espera até ao limiar, com novo quadro no fim. */
const noRegionApos3s = async () => {
  await semRecorte();
  await flush(3000);
  await semRecorte();
  await flush(1600);
};

beforeEach(() => {
  resetScanDiagnostics();
  fake.starts = 0;
  fake.success.length = 0;
  fake.failures.length = 0;
  // Sem região: é o estado em que o html5-qrcode ainda não expôs `qrRegion`.
  fake.region = null;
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

describe('Scanner — rearme por falta de recorte (A9b)', () => {
  it('menos de 3 s sem recorte não reiniciam a câmara', async () => {
    scanner();
    await flush();
    expect(fake.starts).toBe(1);

    await semRecorte();
    await flush(1500);
    await semRecorte();
    await flush(1400);
    await semRecorte();
    await flush(1600);

    expect(fake.starts).toBe(1);
  });

  it('3 s sem recorte reiniciam a câmara uma vez', async () => {
    scanner();
    await flush();

    await noRegionApos3s();

    expect(fake.starts).toBe(2);
    // O diagnóstico continua a registar o motivo: o rearme não o substitui.
    expect(recentScanAttempts().filter(a => a.outcome === 'noRegion')).toHaveLength(2);
  });

  it('uma série longa não entra em ciclo: um reinício, não seis', async () => {
    scanner();
    await flush();

    await noRegionApos3s();
    expect(fake.starts).toBe(2);

    for (let i = 0; i < 5; i += 1) {
      await semRecorte();
      await flush(1000);
    }
    await flush(1600);

    expect(fake.starts).toBe(2);
  });

  it('uma leitura confirmada pelo meio repõe o relógio', async () => {
    scanner();
    await flush();

    await semRecorte();
    await flush(2000);
    await leu();
    await semRecorte();
    await flush(2000);
    await semRecorte();
    await flush(1600);

    expect(fake.starts).toBe(1);
  });

  it('conta o rearme no diagnóstico, para o limiar de tempo poder ser medido', async () => {
    scanner();
    await flush();
    expect(noRegionRearmCount()).toBe(0);

    await noRegionApos3s();

    // O painel do Gestor de Base lê este contador: sem ele, o limiar de tempo
    // nunca teria dados de campo.
    expect(noRegionRearmCount()).toBe(1);
  });

  it('conta como resolvido o rearme que é seguido de uma leitura', async () => {
    scanner();
    await flush();

    await noRegionApos3s();
    expect(noRegionRearmCount()).toBe(1);
    expect(noRegionRearmResolvedCount()).toBe(0);

    await leu();

    expect(noRegionRearmResolvedCount()).toBe(1);
  });

  it('não conta como resolvido o rearme que continua sem leitura', async () => {
    scanner();
    await flush();

    await noRegionApos3s();
    expect(noRegionRearmCount()).toBe(1);

    // Continuar sem recorte depois do rearme não é resolver nada: o par fica
    // «1 rearme, 0 resolveram», que é o veredicto contra o A9b.
    await semRecorte();
    await flush(1000);

    expect(noRegionRearmCount()).toBe(1);
    expect(noRegionRearmResolvedCount()).toBe(0);
  });

  it('uma leitura sem rearme nenhum não conta como rearme resolvido', async () => {
    scanner();
    await flush();

    await leu();

    expect(noRegionRearmCount()).toBe(0);
    expect(noRegionRearmResolvedCount()).toBe(0);
  });

  it('depois de um rearme, uma série nova volta a poder rearmar', async () => {
    scanner();
    await flush();

    await noRegionApos3s();
    expect(fake.starts).toBe(2);

    await leu();
    await noRegionApos3s();

    expect(fake.starts).toBe(3);
  });
});
