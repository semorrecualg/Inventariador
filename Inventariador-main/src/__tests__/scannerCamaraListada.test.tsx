// @vitest-environment jsdom
// Captura 6b — câmara listada.
//
// A captura 6 provou que o pipeline descodifica, mas só pelo caminho
// `facingMode`: com o `enumerateDevices` a devolver uma câmara a sério, o
// leitor ficava parado em «Scanner paused».
//
// A causa está no ciclo de vida. A lista de câmaras descoberta no arranque
// entra em estado (`availableCameras`/`currentCameraIndex`), essas duas variáveis
// fazem parte das dependências de `startScanner`, e o efeito de arranque
// depende dessa identidade: assim que a lista chegava, o efeito desmontava a
// câmara acabada de abrir e voltava a chamar o arranque — que devolvia cedo
// porque a instância anterior ainda existia enquanto era parada. O vídeo morria
// sem erro visível, sem segunda tentativa e com o ecrã em «Iniciando Câmera…»
// para sempre.
//
// Aqui fixa-se o que o operador precisa: a câmara listada abre, fica aberta, e
// a troca de câmara — que é uma ordem do operador, não um efeito secundário de
// estado — reinicia o leitor de forma explícita.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { render, act, screen, fireEvent } from '@testing-library/react';
import Scanner from '../components/Scanner';
import { ScannerMode } from '../types';

const fake = vi.hoisted(() => ({
  cameras: [] as { id: string; label: string }[],
  starts: [] as { camera: unknown }[],
  stops: 0
}));

vi.mock('html5-qrcode', () => {
  class FakeHtml5Qrcode {
    static getCameras = vi.fn(async () => fake.cameras);

    start = vi.fn(async (camera: unknown) => {
      fake.starts.push({ camera });
    });

    stop = vi.fn(async () => {
      fake.stops += 1;
    });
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

// O arranque tem esperas reais: 500 ms antes de instanciar, 400 ms para ler as
// capacidades do track, e a paragem leva mais 300 ms a libertar o hardware.
const flush = async (ms = 1500) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};

const abrir = () =>
  render(<Scanner mode={ScannerMode.BARCODE} onScan={vi.fn(async () => {})} onClose={vi.fn()} />);

beforeEach(() => {
  fake.starts.length = 0;
  fake.stops = 0;
  // Ordem do dispositivo: a traseira é a última e é a que o leitor usa.
  fake.cameras = [
    { id: 'cam-frontal', label: 'Frontal' },
    { id: 'cam-traseira', label: 'Traseira' }
  ];
  vi.useFakeTimers();
  Object.defineProperty(navigator, 'mediaDevices', {
    value: { getUserMedia: vi.fn() },
    configurable: true
  });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('Scanner — câmara listada', () => {
  it('abre a câmara listada e mantém-na aberta', async () => {
    abrir();
    await flush();

    // Arranca pela última câmara da lista (a traseira principal).
    expect(fake.starts.map((inicio) => inicio.camera)).toEqual(['cam-traseira']);
    expect(fake.stops).toBe(0);

    // Informar a lista não pode fechar a câmara: o operador não pediu troca
    // nenhuma. Antes, o efeito parava-a aqui e nunca a reabria.
    await flush(5000);

    expect(fake.starts).toHaveLength(1);
    expect(fake.stops).toBe(0);
    expect(screen.queryByText(/Iniciando Câmera/)).toBeNull();
  });

  it('trocar de câmara reinicia o leitor explicitamente', async () => {
    abrir();
    await flush();

    fireEvent.click(screen.getByTitle('Trocar Câmera'));
    await flush(3000);

    // Uma paragem deliberada e um arranque com a câmara seguinte da lista.
    expect(fake.stops).toBe(1);
    expect(fake.starts.map((inicio) => inicio.camera)).toEqual(['cam-traseira', 'cam-frontal']);
    expect(screen.queryByText(/Iniciando Câmera/)).toBeNull();
  });
});
