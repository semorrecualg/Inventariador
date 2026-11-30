// @vitest-environment jsdom
// src/__tests__/scannerLeitorDiagnostico.test.tsx
//
// A1a — o ring de diagnóstico (A3) ganha leitor. Até aqui `recentScanAttempts()`
// só era chamado pelos testes: o operador via «não leu» e nunca sabia porquê.
// O rodapé do leitor passa a mostrar, em texto discreto, a última tentativa e o
// perfil. Sem painel, sem storage, sem o texto lido.
//
// A2 fecha o outro lado: o ring é limpo no arranque da sessão de inventário
// (`Inventory.tsx`), por isso um Scanner remontado dentro da mesma sessão mostra
// apenas o que aconteceu depois do reset.
//
// Mocks copiados de `scannerDiagnostics.test.tsx` (região de leitura no fake do
// html5-qrcode) — o comportamento medido é outro, a montagem é a mesma.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { render, act, cleanup } from '@testing-library/react';
import Scanner from '../components/Scanner';
import { ScannerMode } from '../types';
import {
  classifyScanAttempt,
  recordScanAttempt,
  recentScanAttempts,
  resetScanDiagnostics
} from '../utils/scanDiagnostics';

type Region = { x: number; y: number; width: number; height: number };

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

const BARCODE_REGION: Region = { x: 0, y: 0, width: 280, height: 95 };

const scanner = (mode: ScannerMode = ScannerMode.BARCODE, batterySaver = false) => (
  <Scanner
    mode={mode}
    onScan={vi.fn(async () => {})}
    onClose={vi.fn()}
    batterySaver={batterySaver}
    isInline
  />
);

const flush = async (ms = 1600) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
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

const linha = () => document.querySelector('#scanner-scan-diagnostic');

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

describe('Scanner — linha de estado do diagnóstico (A1a)', () => {
  it('sem tentativas não mostra linha nenhuma', async () => {
    render(scanner());
    await flush();

    expect(linha()).toBeNull();
  });

  it('mostra o último motivo e o perfil depois de um quadro falhado', async () => {
    fake.region = null;
    render(scanner());
    await flush();

    await notDecoded();

    expect(linha()?.textContent).toContain('Sem recorte');
    expect(linha()?.textContent).toContain('performance 10 fps');
  });

  it('no perfil económico diz saver 8 fps', async () => {
    render(scanner(ScannerMode.BARCODE, true));
    await flush();

    await notDecoded();

    expect(linha()?.textContent).toContain('Não descodificou');
    expect(linha()?.textContent).toContain('saver 8 fps');
  });

  it('mostra as dimensões quando o recorte era pequeno demais', async () => {
    fake.region = { x: 0, y: 0, width: 40, height: 20 };
    render(scanner());
    await flush();

    await notDecoded();

    expect(linha()?.textContent).toContain('Região pequena (40×20 px)');
  });

  it('lê o ring ao montar: uma tentativa anterior ao Scanner já aparece', async () => {
    recordScanAttempt(
      classifyScanAttempt({
        region: undefined,
        mode: 'QRCODE',
        profile: 'saver',
        decodeFps: 8,
        decoded: false
      })
    );

    render(scanner());
    await flush();

    expect(linha()?.textContent).toContain('Sem recorte');
    expect(linha()?.textContent).toContain('saver 8 fps');
  });

  it('depois do reset da sessão (A2) a linha desaparece', async () => {
    recordScanAttempt(
      classifyScanAttempt({
        region: undefined,
        mode: 'BARCODE',
        profile: 'performance',
        decodeFps: 10,
        decoded: false
      })
    );

    const primeira = render(scanner());
    await flush();
    expect(linha()).not.toBeNull();
    primeira.unmount();
    expect(recentScanAttempts()).toHaveLength(1);

    // É o que o arranque da sessão de inventário faz: o scanner seguinte desta
    // sessão não pode herdar o diagnóstico do local anterior.
    resetScanDiagnostics();

    render(scanner());
    await flush();

    expect(recentScanAttempts()).toEqual([]);
    expect(linha()).toBeNull();
  });

  it('não escreve o diagnóstico em storage', async () => {
    render(scanner());
    await flush();

    await notDecoded();

    expect(localStorage.length).toBe(0);
  });
});
