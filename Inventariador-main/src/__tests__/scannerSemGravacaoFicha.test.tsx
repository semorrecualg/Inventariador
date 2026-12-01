// @vitest-environment jsdom
// «Lido!» só quando a gravação acontece — também fora do caminho de recusa.
//
// O `handleScan` do Inventory tinha duas saídas que leem o código e NÃO gravam
// nada, mas resolviam a promessa como uma gravação qualquer:
//
// 1. auto-confirmação desligada → abre a ficha de confirmação e devolve, à
//    espera do toque do auditor;
// 2. ativo divergente → grava um log de divergência e abre a resolução global,
//    sem conferir nenhum ativo.
//
// Nos dois casos o leitor apitava, piscava de verde e mostrava «Lido!» sobre um
// item que continua por gravar. A decisão que estes testes fixam: **não há
// confirmação** (som, flash, «Lido!»), porque a gravação não aconteceu; há um
// aviso próprio — «Sem gravação» — que diz o que falta fazer.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { render, act, screen, fireEvent } from '@testing-library/react';
import Scanner from '../components/Scanner';
import { ScannerMode } from '../types';
import { playScanFeedback } from '../utils/scanFeedback';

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

const CODIGO = '7891234567890';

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
    fireEvent.click(screen.getByTitle('Repetir gravação'));
  });
  await flush(20);
};

beforeEach(() => {
  fake.callbacks.length = 0;
  vi.clearAllMocks();
  vi.useFakeTimers();
  Object.defineProperty(navigator, 'mediaDevices', {
    value: { getUserMedia: vi.fn() },
    configurable: true
  });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('Scanner — leituras sem gravação (ficha por confirmar e divergente)', () => {
  it('não confirma a leitura que só abre a ficha de confirmação', async () => {
    // Auto-confirmação desligada: o `handleScan` abre a ficha e devolve sem
    // gravar. O toque do auditor é que grava — até lá não há confirmação.
    const onScan = vi
      .fn<(result: string) => Promise<void | boolean | 'pending-confirmation'>>()
      .mockResolvedValue('pending-confirmation');

    render(
      <Scanner mode={ScannerMode.BARCODE} onScan={onScan} onClose={vi.fn()} scanContext="unidade-A" />
    );
    await flush();

    await scan(CODIGO);

    expect(onScan).toHaveBeenCalledWith(CODIGO);
    expect(screen.queryByText('Lido!')).toBeNull();
    expect(playScanFeedback).not.toHaveBeenCalled();
    // O aviso diz porque não há confirmação, em vez de deixar o ecrã mudo.
    expect(screen.getByText('Sem gravação')).toBeTruthy();
    expect(screen.getByText(/Confirme a leitura na ficha/)).toBeTruthy();
    // Não é uma recusa do banco: nada ficou retido para repetir.
    expect(screen.queryByText('Código lido — NÃO gravado')).toBeNull();
    expect(screen.queryByTitle('Repetir gravação')).toBeNull();
  });

  it('não confirma a leitura de um ativo divergente', async () => {
    // O ativo não existe no inventário da unidade: o `handleScan` grava só o
    // log de divergência e abre a resolução global. Nenhum ativo foi conferido,
    // por isso «Lido!» faria o operador seguir em frente com o item por gravar.
    const onScan = vi
      .fn<(result: string) => Promise<void | boolean | 'divergent'>>()
      .mockResolvedValue('divergent');

    render(
      <Scanner mode={ScannerMode.BARCODE} onScan={onScan} onClose={vi.fn()} scanContext="unidade-A" />
    );
    await flush();

    await scan(CODIGO);

    expect(screen.queryByText('Lido!')).toBeNull();
    expect(playScanFeedback).not.toHaveBeenCalled();
    expect(screen.getByText('Sem gravação')).toBeTruthy();
    expect(screen.getByText(/Ativo não localizado no inventário/)).toBeTruthy();
    expect(screen.queryByTitle('Repetir gravação')).toBeNull();
  });

  it('não confirma a repetição que termina numa ficha por confirmar', async () => {
    // A repetição passa pelo mesmo `handleScan`: se o inventário devolver uma
    // ficha por confirmar, também não gravou nada — e o texto continua retido.
    const onScan = vi
      .fn<(result: string) => Promise<void | boolean | 'pending-confirmation'>>()
      .mockRejectedValueOnce(new Error('base ocupada'))
      .mockResolvedValueOnce('pending-confirmation');

    render(
      <Scanner mode={ScannerMode.BARCODE} onScan={onScan} onClose={vi.fn()} scanContext="unidade-A" />
    );
    await flush();

    await scan(CODIGO);
    expect(screen.getByTitle('Repetir gravação')).toBeTruthy();

    await repetir();

    expect(onScan).toHaveBeenCalledTimes(2);
    expect(screen.queryByText('Lido!')).toBeNull();
    expect(playScanFeedback).not.toHaveBeenCalled();
    expect(screen.getByText(/Confirme a leitura na ficha/)).toBeTruthy();
    // Nada foi gravado: o texto continua repetível.
    expect(screen.getByTitle('Repetir gravação')).toBeTruthy();
  });
});
