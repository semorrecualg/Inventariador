// @vitest-environment jsdom
// A9 — rescan-after-failure.
//
// Uma falha de arranque da câmara (fonte ocupada por outra app, track
// reclamado pelo sistema, WebView a recuperar de segundo plano) deixa o ecrã
// num erro vermelho que só o botão «Tentar Novamente» resolvia. Em campo o
// operador fica sem leitor até reparar no aviso — e o inventário pára.
//
// Aqui fixa-se a retomada automática: o Scanner volta a arrancar sozinho
// depois da falha, com um número fixo de tentativas (nunca um ciclo), e não
// insiste quando a permissão da câmara foi negada (isso exige o utilizador).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { render, act, screen, fireEvent } from '@testing-library/react';
import Scanner from '../components/Scanner';
import { ScannerMode } from '../types';

const fake = vi.hoisted(() => ({
  starts: 0,
  // Quantas das próximas tentativas de arranque falham.
  failuresLeft: 0,
  // A lib rejeita ora com Error, ora com string ("NotAllowedError: ...").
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
  vi.useFakeTimers();
  Object.defineProperty(navigator, 'mediaDevices', {
    value: { getUserMedia: vi.fn() },
    configurable: true
  });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('Scanner — A9 rescan depois de uma falha', () => {
  it('volta a arrancar sozinho depois de a câmara falhar', async () => {
    fake.failuresLeft = 1;

    abrir();
    await flush();

    expect(fake.starts).toBe(1);
    expect(screen.getByText(/a retomar automaticamente/i)).toBeTruthy();

    // Nenhum toque: a retomada é do próprio Scanner.
    await flush(1600);

    expect(fake.starts).toBe(2);
    expect(screen.queryByText(/a retomar automaticamente/i)).toBeNull();
  });

  it('não entra em ciclo: para ao fim das tentativas previstas', async () => {
    fake.failuresLeft = 99;

    abrir();
    await flush();

    // Cada ciclo leva ~2 s (500 ms de arranque + 1500 ms de espera): 20 s é
    // margem de sobra para as três retomadas e nada mais.
    await flush(20000);

    // 1 tentativa inicial + 3 retomadas.
    expect(fake.starts).toBe(4);

    await flush(20000);
    expect(fake.starts).toBe(4);
    expect(screen.getByText(/Tentar Novamente/i)).toBeTruthy();
  });

  it('não gasta tentativas num erro permanente de ambiente', async () => {
    fake.failuresLeft = 99;
    fake.failure = 'NotSupportedError: mediaDevices indisponível em contexto inseguro';

    abrir();
    await flush();
    await flush(20000);

    // Repetir não torna a API disponível: uma tentativa e nada mais.
    expect(fake.starts).toBe(1);
    expect(screen.getByText(/NotSupportedError/)).toBeTruthy();
    expect(screen.getByText(/Tentar Novamente/i)).toBeTruthy();
  });

  it('o botão manual repõe o orçamento de retomadas', async () => {
    fake.failuresLeft = 99;

    abrir();
    await flush();
    await flush(20000);
    expect(fake.starts).toBe(4);

    fireEvent.click(screen.getByText(/Tentar Novamente/i));
    await flush(20000);

    // Mais 1 tentativa + 3 retomadas: corrigido o problema, o operador volta a
    // ter o mesmo orçamento, em vez de ficar preso a um contador esgotado.
    expect(fake.starts).toBe(8);
  });

  it('não insiste quando a permissão da câmara foi negada', async () => {
    fake.failuresLeft = 99;
    fake.failure = 'NotAllowedError: Permission denied';

    abrir();
    await flush();
    await flush(6000);

    // Permissão negada exige o utilizador: nada de retomadas automáticas.
    expect(fake.starts).toBe(1);
    expect(screen.getByText(/Câmera bloqueada/i)).toBeTruthy();
  });
});
