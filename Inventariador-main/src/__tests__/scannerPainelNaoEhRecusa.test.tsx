// @vitest-environment jsdom
// src/__tests__/scannerPainelNaoEhRecusa.test.tsx
//
// Uma etiqueta já conferida abre o painel «ITEM JÁ CONFERIDO» e nada é gravado.
// O leitor mostrava também o cartão âmbar «CÓDIGO LIDO — NÃO GRAVADO», que diz
// o contrário do painel. A leitura passa a devolver «painel» e o cartão fica
// calado.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { render, act, screen } from '@testing-library/react';
import Scanner from '../components/Scanner';
import { ScannerMode } from '../types';
import { LEITURA_ABRIU_PAINEL } from '../utils/scanOutcome';
import { MOTIVO_PAINEL_ABERTO, registarMotivoDaLeitura, limparMotivoDaLeitura } from '../utils/motivoDaLeitura';

const fake = vi.hoisted(() => ({
  callbacks: [] as ((text: string) => Promise<void> | void)[]
}));

vi.mock('html5-qrcode', () => {
  class FakeHtml5Qrcode {
    static getCameras = vi.fn(async () => []);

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

const flush = async (ms = 1500) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};

const scan = async (text: string) => {
  const onScanSuccess = fake.callbacks[fake.callbacks.length - 1];
  await act(async () => {
    await onScanSuccess(text);
    await vi.advanceTimersByTimeAsync(10);
  });
};

const repetir = async () => {
  await act(async () => {
    screen.getByRole('button', { name: /Repetir gravação/i }).click();
    await vi.advanceTimersByTimeAsync(10);
  });
};

beforeEach(() => {
  fake.callbacks.length = 0;
  limparMotivoDaLeitura();
  vi.useFakeTimers();
  Object.defineProperty(navigator, 'mediaDevices', {
    value: { getUserMedia: vi.fn() },
    configurable: true
  });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('Scanner — painel aberto não é leitura recusada', () => {
  it('não mostra o cartão âmbar quando a leitura abre um painel', async () => {
    const onScan = vi.fn(async () => LEITURA_ABRIU_PAINEL);

    render(<Scanner mode={ScannerMode.BARCODE} onScan={onScan} onClose={vi.fn()} />);
    await flush();

    await scan('005946');

    expect(onScan).toHaveBeenCalledWith('005946');
    expect(screen.queryByText('Código lido — NÃO gravado')).toBeNull();
    expect(document.getElementById('scanner-save-failure')).toBeNull();
    expect(screen.queryByText('Lido!')).toBeNull();
  });

  it('a repetição mostra o motivo real da recusa, não o texto fixo', async () => {
    const onScan = vi.fn<(result: string) => Promise<boolean | void | 'painel'>>(async () => {
      throw new Error('primeira tentativa recusada');
    });

    render(<Scanner mode={ScannerMode.BARCODE} onScan={onScan} onClose={vi.fn()} />);
    await flush();

    await scan('005946');
    expect(screen.getByText(/primeira tentativa recusada/)).toBeTruthy();

    // O painel do inventário abriu depois da leitura: é ele que impede a
    // gravação, e o cartão passa a dizer isso.
    registarMotivoDaLeitura(MOTIVO_PAINEL_ABERTO);
    onScan.mockResolvedValueOnce(false);

    await repetir();

    // O toque do operador não é uma leitura repetida da câmara: vai marcado.
    expect(onScan).toHaveBeenLastCalledWith('005946', { repeticao: true });
    expect(screen.getByText(MOTIVO_PAINEL_ABERTO)).toBeTruthy();
    expect(document.getElementById('scanner-save-failure')).not.toBeNull();
    expect(screen.queryByText(/A gravação não chegou a ser tentada/)).toBeNull();
  });
});
