// @vitest-environment jsdom
// src/__tests__/scannerZoomPersistente.test.tsx
// O scanner esquecia o zoom a cada arranque: `startScanner` removia o
// `--scanner-zoom` e repunha 1x. O zoom guardado só se repõe no QR: nos
// barras, repor um 2x de outra sessão encolhia o canvas de descodificação (o
// `qrbox`) para 1/2 da fatia do sensor e a leitura só voltava ao afastar o
// telemóvel — o modo barras arranca sempre a 1,0x e o zoom vive na sessão.
// Estes testes fixam essa regra em `initZoom`.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { render, act, fireEvent, cleanup } from '@testing-library/react';
import Scanner from '../components/Scanner';
import { ScannerMode } from '../types';
import { SCANNER_ZOOM_STORAGE_KEY } from '../utils/scannerZoomPreference';

const fake = vi.hoisted(() => ({
  callbacks: [] as ((text: string) => Promise<void> | void)[]
}));

vi.mock('html5-qrcode', () => {
  class FakeHtml5Qrcode {
    static getCameras = vi.fn(async () => []);
    // Região de leitura como o html5-qrcode 2.3.8 a expõe: sem ela o zoom
    // digital fica desactivado e o teste não provaria nada.
    qrRegion = { x: 0, y: 0, width: 350, height: 150 };

    start = vi.fn(async (_camera: unknown, _config: unknown, onSuccess: (text: string) => Promise<void> | void) => {
      fake.callbacks.push(onSuccess);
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

const makeTrack = (): MediaStreamTrack =>
  ({
    readyState: 'live',
    // Sem `zoom` nas capacidades: é o caminho da WebView Android,
    // que cai no zoom digital (CSS + região de leitura).
    getCapabilities: () => ({}),
    getSettings: () => ({}),
    applyConstraints: vi.fn(async () => {}),
    // O desmontar do Scanner pára o track guardado.
    stop: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn()
  }) as unknown as MediaStreamTrack;

/**
 * O html5-qrcode real injeta o `<video>` dentro de `#reader`; aqui é o teste
 * que o faz, com um track falso, e dá tamanho ao viewfinder (jsdom = 0).
 */
const attachVideo = (track: MediaStreamTrack) => {
  const reader = document.getElementById('reader');
  if (!reader) throw new Error('viewfinder ausente');
  const video = document.createElement('video');
  (video as HTMLVideoElement).srcObject = {
    getVideoTracks: () => [track]
  } as unknown as MediaStream;
  reader.appendChild(video);
  Object.defineProperty(reader, 'clientWidth', { value: 390, configurable: true });
  Object.defineProperty(reader, 'clientHeight', { value: 844, configurable: true });
  return reader;
};

const scanner = (mode: ScannerMode) => (
  <Scanner mode={mode} onScan={vi.fn(async () => {})} onClose={vi.fn()} />
);

const flush = async (ms = 1600) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};

const zoomCss = () =>
  document.getElementById('reader')?.style.getPropertyValue('--scanner-zoom');

beforeEach(() => {
  fake.callbacks.length = 0;
  localStorage.clear();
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

describe('Scanner — o zoom dos barras arranca a 1,0x', () => {
  it('não repõe no arranque o factor guardado para os barras', async () => {
    localStorage.setItem(SCANNER_ZOOM_STORAGE_KEY, JSON.stringify({ barcode: 2 }));

    render(scanner(ScannerMode.BARCODE));
    attachVideo(makeTrack());
    await flush();

    expect(zoomCss()).toBe('1');
  });

  it('o QR repõe o factor guardado do próprio modo', async () => {
    localStorage.setItem(SCANNER_ZOOM_STORAGE_KEY, JSON.stringify({ barcode: 2, qr: 3 }));

    render(scanner(ScannerMode.QRCODE));
    attachVideo(makeTrack());
    await flush();

    expect(zoomCss()).toBe('3');
  });

  it('aumenta o zoom dos barras na sessão sem gravar preferência', async () => {
    render(scanner(ScannerMode.BARCODE));
    attachVideo(makeTrack());
    await flush();

    expect(zoomCss()).toBe('1');

    // Um passo de software é 0.5: do 1,0x o primeiro toque leva a 1,5x.
    fireEvent.click(document.querySelector('button[aria-label="Aumentar zoom"]') as HTMLButtonElement);

    expect(zoomCss()).toBe('1.5');
    // O zoom dos barras não é preferência: não sobrevive ao arranque seguinte.
    expect(localStorage.getItem(SCANNER_ZOOM_STORAGE_KEY)).toBeNull();
  });
});
