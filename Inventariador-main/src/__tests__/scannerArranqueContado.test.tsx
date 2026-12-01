// @vitest-environment jsdom
// src/__tests__/scannerArranqueContado.test.tsx
//
// Captura 5 — o contador só vale se contar o que acontece de verdade. Aqui o
// Scanner real é levado a falhar o arranque e fixa-se que:
// - a retomada automática do A9 incrementa o contador quando chega a arrancar;
// - o «Tentar Novamente» manual incrementa o seu, e não o das retomadas;
// - um erro permanente (ambiente sem suporte) não conta nenhum dos dois, porque
//   nada foi retomado nem tocado.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { render, act, screen, fireEvent, cleanup } from '@testing-library/react';
import Scanner from '../components/Scanner';
import { ScannerMode } from '../types';
import {
  cameraRescanCount,
  manualCameraRetryCount,
  resetScanDiagnostics
} from '../utils/scanDiagnostics';

const fake = vi.hoisted(() => ({
  starts: 0,
  failuresLeft: 0,
  failure: 'NotReadableError: Could not start video source'
}));

vi.mock('html5-qrcode', () => {
  class FakeHtml5Qrcode {
    static getCameras = vi.fn(async () => []);

    start = vi.fn(async () => {
      fake.starts += 1;
      if (fake.failuresLeft > 0) {
        fake.failuresLeft -= 1;
        throw fake.failure;
      }
    });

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

const flush = async (ms = 1500) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};

const abrir = () =>
  render(<Scanner mode={ScannerMode.BARCODE} onScan={vi.fn(async () => {})} onClose={vi.fn()} />);

beforeEach(() => {
  fake.starts = 0;
  fake.failuresLeft = 0;
  fake.failure = 'NotReadableError: Could not start video source';
  resetScanDiagnostics();
  vi.useFakeTimers();
  Object.defineProperty(navigator, 'mediaDevices', {
    value: { getUserMedia: vi.fn() },
    configurable: true
  });
});

afterEach(() => {
  vi.useRealTimers();
  cleanup();
  resetScanDiagnostics();
});

describe('Scanner — o arranque conta no diagnóstico (captura 5)', () => {
  it('conta a retomada automática quando a câmara volta a arrancar', async () => {
    fake.failuresLeft = 1;

    abrir();
    await flush();
    // Ainda a meio da espera de 1,5 s: nada foi retomado, nada se conta.
    expect(cameraRescanCount()).toBe(0);

    await flush(1600);

    expect(fake.starts).toBe(2);
    expect(cameraRescanCount()).toBe(1);
    expect(manualCameraRetryCount()).toBe(0);
  });

  it('conta o «Tentar Novamente» no contador dos toques, não no das retomadas', async () => {
    fake.failuresLeft = 99;

    abrir();
    await flush();
    await flush(20000);

    // Orçamento do A9 esgotado: 3 retomadas, e o botão manual é a saída.
    expect(cameraRescanCount()).toBe(3);

    fireEvent.click(screen.getByText(/Tentar Novamente/i));
    await flush(100);

    expect(manualCameraRetryCount()).toBe(1);
    // O toque repõe o orçamento, não é uma retomada automática.
    expect(cameraRescanCount()).toBe(3);
  });

  it('não conta nenhuma recuperação num erro permanente de ambiente', async () => {
    fake.failuresLeft = 99;
    fake.failure = 'NotSupportedError: mediaDevices indisponível em contexto inseguro';

    abrir();
    await flush();
    await flush(20000);

    expect(fake.starts).toBe(1);
    expect(cameraRescanCount()).toBe(0);
    expect(manualCameraRetryCount()).toBe(0);
  });
});
