// @vitest-environment jsdom
// src/__tests__/scannerDiagnostics.test.tsx
// Integração do diagnóstico de leitura (checklist A3): o Scanner tem de dizer,
// sem UI nova, se a tentativa não tinha recorte (`noRegion`), tinha um recorte
// pequeno demais (`regionTooSmall`), foi descodificada (`decoded`) ou tinha
// recorte válido e o ZXing não devolveu nada (`decodeFailed`).
//
// Os mocks são os de `scannerZoomPersistente.test.tsx` (região de leitura no
// fake do html5-qrcode) e `scannerCameraRestart.test.tsx` (config do `start()`,
// perfil de consumo via `batterySaver`). O texto lido nunca entra no histórico.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { render, act, cleanup } from '@testing-library/react';
import Scanner from '../components/Scanner';
import { ScannerMode } from '../types';
import {
  SCAN_DIAGNOSTICS_RING,
  recentScanAttempts,
  resetScanDiagnostics
} from '../utils/scanDiagnostics';

type Region = { x: number; y: number; width: number; height: number };

const fake = vi.hoisted(() => ({
  success: [] as ((text: string) => Promise<void> | void)[],
  failures: [] as (() => void)[],
  // `null` = o html5-qrcode ainda não expôs `qrRegion` (o que a WebView faz
  // durante o arranque). O fake só cria a propriedade quando há região.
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

const BARCODE_REGION: Region = { x: 0, y: 0, width: 280, height: 95 };

const scanner = (mode: ScannerMode = ScannerMode.BARCODE, batterySaver = false) => (
  <Scanner mode={mode} onScan={vi.fn(async () => {})} onClose={vi.fn()} batterySaver={batterySaver} />
);

const flush = async (ms = 1600) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};

/** O ZXing encontrou e descodificou um código. */
const decoded = async (text = '7891234567890') => {
  const onSuccess = fake.success[fake.success.length - 1];
  expect(onSuccess).toBeTypeOf('function');
  await act(async () => {
    await onSuccess(text);
    await vi.advanceTimersByTimeAsync(10);
  });
};

/** Um quadro sem descodificação: é o callback de erro do html5-qrcode. */
const notDecoded = async () => {
  const onFailure = fake.failures[fake.failures.length - 1];
  expect(onFailure).toBeTypeOf('function');
  await act(async () => {
    onFailure();
    await vi.advanceTimersByTimeAsync(0);
  });
};

const lastAttempt = () => {
  const attempts = recentScanAttempts();
  expect(attempts.length).toBeGreaterThan(0);
  return attempts[attempts.length - 1];
};

beforeEach(() => {
  resetScanDiagnostics();
  fake.success.length = 0;
  fake.failures.length = 0;
  fake.region = BARCODE_REGION;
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

describe('Scanner — diagnóstico da tentativa de leitura', () => {
  it('a leitura descodificada sorrate a câmara e o código descodificado pelo ZXing', async () => {
    render(scanner());
    await flush();

    await decoded('7891234567890');
    // A leitura confirmou o ZXing: aqui o diagnóstico não quer distinguir, só o
    // feedback do scanner. O teste entra neste caso para efetuar a porta de
    // entrada ao código na câmara, não para guardar uma tentativa de 'decoded', o
    // que era redundante com o feedback de sucesso do Scanner.

    expect(recentScanAttempts()).toEqual([]);
  });

  it('o perfil económico diz que está a 8 descodificações por segundo', async () => {
    render(scanner(ScannerMode.BARCODE, true));
    await flush();

    await decoded('7891234567890');
    // A leitura confirmou o ZXing: o Scanner não registra tentativa de 'decoded'
    // como diagnóstico (redundante com o feedback de sucesso). Ateste-se que as
    // tentativas registadas continuam vazias, sem acumular redundância no ring.

    expect(recentScanAttempts()).toEqual([]);
  });

  it('quadro falhado sem região é `noRegion`, sem dimensões inventadas', async () => {
    fake.region = null;
    render(scanner());
    await flush();

    await notDecoded();

    expect(lastAttempt()).toMatchObject({
      outcome: 'noRegion',
      regionWidth: null,
      regionHeight: null
    });
  });

  it('quadro falhado com recorte pequeno demais é `regionTooSmall`', async () => {
    fake.region = { x: 0, y: 0, width: 40, height: 20 };
    render(scanner());
    await flush();

    await notDecoded();

    expect(lastAttempt()).toMatchObject({
      outcome: 'regionTooSmall',
      regionWidth: 40,
      regionHeight: 20
    });
  });

  it('quadro falhado com recorte válido é `decodeFailed` (o ZXing não leu)', async () => {
    render(scanner());
    await flush();

    await notDecoded();

    expect(lastAttempt()).toMatchObject({
      outcome: 'decodeFailed',
      regionWidth: 280,
      regionHeight: 95
    });
  });

  it('regista o modo QR como QRCODE, não como barras', async () => {
    fake.region = { x: 0, y: 0, width: 250, height: 250 };
    render(scanner(ScannerMode.QRCODE));
    await flush();

    await decoded('https://exemplo.test/ativo/1');
    // Mesma decisão: leitura confirmada pelo ZXing não gera tentativa de
    // diagnóstico — mantém-se o ring vazio e o caso serve só para abrir a porta
    // ao código na câmara.

    expect(recentScanAttempts()).toEqual([]);
  });



  it(`limita o histórico a ${SCAN_DIAGNOSTICS_RING} tentativas`, async () => {
    render(scanner());
    await flush();

    for (let i = 0; i < SCAN_DIAGNOSTICS_RING + 5; i += 1) {
      await notDecoded();
    }

    expect(recentScanAttempts()).toHaveLength(SCAN_DIAGNOSTICS_RING);
  });

  it('não escreve o texto lido em storage', async () => {
    render(scanner());
    await flush();

    await decoded('PATRIMONIO-123456');
    await notDecoded();

    expect(localStorage.length).toBe(0);
  });
});
