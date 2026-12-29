// @vitest-environment jsdom
// Captura 3 — repetir a gravação sem re-apontar.
//
// Quando o banco recusa uma leitura, o operador já apontou, já viu o código ser
// descodificado e mesmo assim tem de voltar a apontar para tentar de novo. A
// leitura existe em memória nesse instante; deitá-la fora é o gesto mais caro
// do fluxo, e é o único que não depende de mais dados de campo.
//
// O que este contrato fixa:
//
// 1. o texto recusado fica retido e «Repetir gravação» chama o MESMO `onScan`
//    com ele, sem passar pela câmara;
// 2. o texto retido morre com o leitor — fechar e reabrir não deixa uma
//    gravação pendente à espera de um toque;
// 3. se o inventário mudou de unidade (o `scanContext` do consumidor), o texto
//    morre também: repetir gravaria o item no sítio errado;
// 4. uma repetição que falha NÃO perde o texto — ainda há o que repetir.
//
// Nada disto toca em storage: a retenção é estado do componente e morre com ele.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { render, act, screen, fireEvent } from '@testing-library/react';
import Scanner from '../components/Scanner';
import { ScannerMode, ScanFeedbackMode } from '../types';
import { playScanFeedback } from '../utils/scanFeedback';
import { LEITURA_PREENCHEU_CAMPO } from '../utils/scanOutcome';
import type { ScanResult } from '../components/scannerTypes';
import { readingSaveCounts, resetScanDiagnostics } from '../utils/scanDiagnostics';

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
  resetScanDiagnostics();
  vi.useFakeTimers();
  Object.defineProperty(navigator, 'mediaDevices', {
    value: { getUserMedia: vi.fn() },
    configurable: true
  });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('Scanner — repetir a gravação sem re-apontar', () => {
  it('repete a gravação do mesmo texto sem voltar a apontar', async () => {
    const onScan = vi
      .fn<(result: string) => Promise<ScanResult>>()
      .mockRejectedValueOnce(new Error('QuotaExceededError: a base local está cheia'))
      .mockResolvedValueOnce(true);

    render(
      <Scanner
        mode={ScannerMode.BARCODE}
        onScan={onScan}
        onClose={vi.fn()}
        scanContext="unidade-A|local-1"
      />
    );
    await flush();

    await scan(CODIGO);
    expect(screen.getByText('Código lido — NÃO gravado')).toBeTruthy();
    expect(onScan).toHaveBeenCalledTimes(1);

    await repetir();

    // O mesmo texto, pelo mesmo caminho: a câmara não entra na repetição. O
    // toque vai marcado com `repeticao`, para a trava de 2 s não o barrar.
    expect(onScan).toHaveBeenCalledTimes(2);
    expect(onScan).toHaveBeenLastCalledWith(CODIGO, { repeticao: true });

    // A repetição que passa dá a mesma confirmação de uma leitura directa.
    expect(screen.queryByText('Código lido — NÃO gravado')).toBeNull();
    expect(screen.getByText('Lido!')).toBeTruthy();
    expect(screen.queryByTitle('Repetir gravação')).toBeNull();
  });

  it('não conta como gravada a repetição que só preenche um campo', async () => {
    // A consulta e a rotulagem devolvem `campo`: a leitura preencheu o filtro
    // e fechou o leitor. O leitor nativo dá o sinal de leitura e fica fora do
    // contador; o leitor web dizia o mesmo «Lido!», mas somava uma gravação
    // que nunca aconteceu.
    const onScan = vi
      .fn<(result: string) => Promise<ScanResult>>()
      .mockRejectedValueOnce(new Error('base ocupada'))
      .mockResolvedValueOnce(LEITURA_PREENCHEU_CAMPO);

    render(
      <Scanner mode={ScannerMode.BARCODE} onScan={onScan} onClose={vi.fn()} scanContext="unidade-A" />
    );
    await flush();

    await scan(CODIGO);
    await repetir();

    expect(onScan).toHaveBeenCalledTimes(2);
    // A leitura fez o que tinha de fazer: sinal de leitura, sem cartão âmbar.
    expect(screen.getByText('Lido!')).toBeTruthy();
    expect(screen.queryByText('Código lido — NÃO gravado')).toBeNull();
    // Mas nada foi gravado, logo nada entra no contador das gravadas
    // (a recusa da primeira leitura continua a contar como recusa).
    expect(readingSaveCounts()).toEqual({ saved: 0, refused: 1 });
  });

  it('perde o texto retido quando o leitor fecha', async () => {
    const onScan = vi.fn<(result: string) => Promise<void>>().mockRejectedValue(new Error('base ocupada'));

    const { unmount } = render(
      <Scanner mode={ScannerMode.BARCODE} onScan={onScan} onClose={vi.fn()} scanContext="unidade-A" />
    );
    await flush();

    await scan(CODIGO);
    expect(screen.getByTitle('Repetir gravação')).toBeTruthy();

    // Fechar o leitor desmonta o componente: a retenção é estado dele, por isso
    // não sobrevive a uma reabertura (nada em storage, nada pendente).
    unmount();

    render(
      <Scanner mode={ScannerMode.BARCODE} onScan={onScan} onClose={vi.fn()} scanContext="unidade-A" />
    );
    await flush();

    expect(screen.queryByTitle('Repetir gravação')).toBeNull();
    expect(screen.queryByText('Código lido — NÃO gravado')).toBeNull();
    expect(onScan).toHaveBeenCalledTimes(1);
  });

  it('não repete a gravação quando o inventário mudou de unidade', async () => {
    const onScan = vi.fn<(result: string) => Promise<void>>().mockRejectedValue(new Error('base ocupada'));

    const { rerender } = render(
      <Scanner
        mode={ScannerMode.BARCODE}
        onScan={onScan}
        onClose={vi.fn()}
        scanContext="unidade-A|local-1"
      />
    );
    await flush();

    await scan(CODIGO);
    expect(screen.getByTitle('Repetir gravação')).toBeTruthy();

    // Outra unidade, outro local: o texto foi lido para o contexto anterior.
    // Repetir aqui gravaria o item no inventário errado — a oferta desaparece.
    rerender(
      <Scanner
        mode={ScannerMode.BARCODE}
        onScan={onScan}
        onClose={vi.fn()}
        scanContext="unidade-B|local-1"
      />
    );

    expect(screen.queryByTitle('Repetir gravação')).toBeNull();
    expect(screen.queryByText('Código lido — NÃO gravado')).toBeNull();
    expect(onScan).toHaveBeenCalledTimes(1);
  });

  it('mantém o texto retido quando a repetição também falha', async () => {
    const onScan = vi
      .fn<(result: string) => Promise<void>>()
      .mockRejectedValueOnce(new Error('base ocupada'))
      .mockRejectedValueOnce(new Error('base ainda ocupada'));

    render(
      <Scanner mode={ScannerMode.BARCODE} onScan={onScan} onClose={vi.fn()} scanContext="unidade-A" />
    );
    await flush();

    await scan(CODIGO);
    await repetir();

    expect(onScan).toHaveBeenCalledTimes(2);
    // A segunda recusa conta o motivo novo e não deita fora o que se pode
    // repetir: o operador só tem de tocar outra vez.
    expect(screen.getByText(/base ainda ocupada/)).toBeTruthy();
    expect(screen.getByTitle('Repetir gravação')).toBeTruthy();

    await repetir();
    expect(onScan).toHaveBeenCalledTimes(3);
  });

  it('não confirma a repetição quando o inventário devolve cedo sem gravar', async () => {
    // A janela de guarda de 2 s, a gravação em curso e o «modal aberto» fazem
    // o `handleScan` do Inventory devolver `false`: nada foi gravado. Resolver
    // a promessa não é gravar, e confirmar aqui seria a mesma mentira do
    // «Lido!» sobre um registo que não entrou na base. O cartão diz o motivo,
    // como no leitor nativo.
    const onScan = vi
      .fn<(result: string) => Promise<ScanResult>>()
      .mockRejectedValueOnce(new Error('base ocupada'))
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);

    render(
      <Scanner mode={ScannerMode.BARCODE} onScan={onScan} onClose={vi.fn()} scanContext="unidade-A" />
    );
    await flush();

    await scan(CODIGO);
    await repetir();

    expect(onScan).toHaveBeenCalledTimes(2);
    expect(screen.queryByText('Lido!')).toBeNull();
    expect(playScanFeedback).toHaveBeenCalledWith(ScanFeedbackMode.BOTH, false, 'refused');
    // O aviso diz o mesmo da leitura directa, e o texto continua repetível.
    expect(screen.getByText(/A base não gravou esta leitura/)).toBeTruthy();
    expect(screen.getByTitle('Repetir gravação')).toBeTruthy();

    // E quando a gravação acontece mesmo, a confirmação aparece.
    await repetir();
    expect(onScan).toHaveBeenCalledTimes(3);
    expect(screen.getByText('Lido!')).toBeTruthy();
    expect(playScanFeedback).toHaveBeenCalledTimes(2);
  });

  it('a repetição sem gravação diz «lido, não gravado», como a leitura directa', async () => {
    // O inventário devolve `void`: a base resolveu sem gravar. O texto da
    // repetição é o mesmo da leitura directa, e não o da recusa.
    const onScan = vi
      .fn<(result: string) => Promise<ScanResult>>()
      .mockRejectedValueOnce(new Error('base ocupada'))
      .mockResolvedValueOnce(undefined);

    render(
      <Scanner mode={ScannerMode.BARCODE} onScan={onScan} onClose={vi.fn()} scanContext="unidade-A" />
    );
    await flush();

    await scan(CODIGO);
    await repetir();

    expect(screen.queryByText('Lido!')).toBeNull();
    expect(screen.getByText('Código lido — NÃO gravado')).toBeTruthy();
    expect(screen.getByText(/Código lido sem gravação/)).toBeTruthy();
    expect(playScanFeedback).toHaveBeenLastCalledWith(ScanFeedbackMode.BOTH, false, 'unsaved');
    expect(screen.getByTitle('Repetir gravação')).toBeTruthy();
  });

  it('mostra o cartão de recusa quando o inventário devolve `false`', async () => {
    // `false` é a recusa: nada foi gravado. O leitor nativo mostra o cartão com
    // o motivo; o leitor web ficava calado e o operador seguia com o item por
    // gravar sem saber.
    const onScan = vi.fn<(result: string) => Promise<ScanResult>>().mockResolvedValue(false);

    render(
      <Scanner mode={ScannerMode.BARCODE} onScan={onScan} onClose={vi.fn()} scanContext="unidade-A" />
    );
    await flush();

    await scan(CODIGO);

    expect(onScan).toHaveBeenCalledWith(CODIGO);
    expect(screen.queryByText('Lido!')).toBeNull();
    expect(screen.getByText('Código lido — NÃO gravado')).toBeTruthy();
    expect(screen.getByText(/A base não gravou esta leitura/)).toBeTruthy();
    expect(playScanFeedback).toHaveBeenCalledWith(ScanFeedbackMode.BOTH, false, 'refused');
    expect(screen.getByTitle('Repetir gravação')).toBeTruthy();
  });
});
