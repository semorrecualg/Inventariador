// @vitest-environment jsdom
// src/__tests__/scannerCaixaLeitura.test.tsx
// A área descodificada do html5-qrcode É o `qrbox` (o canvas nasce com
// `qrRegion.width × qrRegion.height`). Em 280×95 um Code 128 chegava ao ZXing
// com ~1–2 px por módulo e só era lido com a etiqueta perfeitamente
// emoldurada. Estes testes fixam a caixa dos barras com a largura do viewfinder
// e 200 px de altura, e o `object-fit: contain` (com `cover`, um quadro 720p num
// ecrã vertical perdia ~3/4 da largura para fora do ecrã).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { render, act, cleanup } from '@testing-library/react';
import Scanner from '../components/Scanner';
import { ScannerMode } from '../types';

const fake = vi.hoisted(() => ({
  configs: [] as { qrbox?: unknown }[]
}));

vi.mock('html5-qrcode', () => {
  class FakeHtml5Qrcode {
    static getCameras = vi.fn(async () => []);

    qrRegion = { x: 0, y: 0, width: 360, height: 200 };

    start = vi.fn(async (_camera: unknown, config: { qrbox?: unknown }) => {
      fake.configs.push(config);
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
    getCapabilities: () => ({}),
    getSettings: () => ({}),
    applyConstraints: vi.fn(async () => {}),
    stop: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn()
  }) as unknown as MediaStreamTrack;

const attachVideo = (track: MediaStreamTrack) => {
  const reader = document.getElementById('reader');
  if (!reader) throw new Error('viewfinder ausente');
  const video = document.createElement('video');
  (video as HTMLVideoElement).srcObject = {
    getVideoTracks: () => [track]
  } as unknown as MediaStream;
  reader.appendChild(video);
  Object.defineProperty(reader, 'clientWidth', { value: 360, configurable: true });
  Object.defineProperty(reader, 'clientHeight', { value: 800, configurable: true });
};

const flush = async (ms = 1600) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};

const abrir = async (mode: ScannerMode) => {
  render(<Scanner mode={mode} onScan={vi.fn(async () => {})} onClose={vi.fn()} />);
  attachVideo(makeTrack());
  await flush();
};

type QrboxFuncao = (largura: number, altura: number) => { width: number; height: number };

/** O `qrbox` dos barras é uma função: é chamada quando o viewfinder tem medida. */
const caixaDoModo = (qrbox: unknown, largura: number, altura: number) =>
  typeof qrbox === 'function' ? (qrbox as QrboxFuncao)(largura, altura) : qrbox;

const caixaAzul = () =>
  document.querySelector('#reader')?.parentElement?.querySelector('div.border-blue-500\\/50') ??
  document.querySelector('div[class*="border-blue-500/50"]');

beforeEach(() => {
  fake.configs.length = 0;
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

describe('Scanner — caixa de leitura dos barras', () => {
  it('usa a largura do viewfinder e 200 px de altura no modo barras', async () => {
    await abrir(ScannerMode.BARCODE);

    expect(fake.configs).toHaveLength(1);
    expect(caixaDoModo(fake.configs[0].qrbox, 360, 800)).toEqual({ width: 360, height: 200 });
  });

  it('nunca devolve um canvas de 0 px quando o viewfinder ainda não tem medida', async () => {
    await abrir(ScannerMode.BARCODE);

    expect(caixaDoModo(fake.configs[0].qrbox, 0, 0)).toEqual({ width: 180, height: 200 });
  });

  it('mantém a caixa pequena do QR', async () => {
    await abrir(ScannerMode.QRCODE);

    expect(fake.configs[0].qrbox).toEqual({ width: 250, height: 250 });
  });

  it('mostra o quadro inteiro (contain) e a caixa azul é a zona descodificada', async () => {
    await abrir(ScannerMode.BARCODE);

    const estilos = Array.from(document.querySelectorAll('style'))
      .map(estilo => estilo.textContent ?? '')
      .join('\n');
    expect(estilos).toContain('object-fit: contain');
    expect(estilos).not.toContain('object-fit: cover');

    const caixa = caixaAzul();
    expect(caixa?.className).toContain('w-full');
    expect(caixa?.className).toContain('h-[200px]');
  });
});
