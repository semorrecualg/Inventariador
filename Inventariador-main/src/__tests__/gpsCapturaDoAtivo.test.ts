import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

/**
 * CAPTURA DO ATIVO — mais leituras, mais tempo e limite de dispersão
 * ============================================================================
 * A captura antiga pedia 3 leituras com 150 ms de pausa. A nova pede 5
 * leituras com 700 ms, exige 3 boas e recusa o conjunto com dispersão acima
 * de 8 m. Com sinal fraco cai na contingência curta (3 leituras, mínimo 2).
 */

const estado = vi.hoisted(() => ({
  respostas: [] as Array<{ lat: number; lng: number; accuracy: number }>,
  chamadas: 0
}));

vi.mock('@capacitor/geolocation', () => ({
  Geolocation: {
    getCurrentPosition: vi.fn(async () => {
      estado.chamadas += 1;
      const proxima = estado.respostas.shift() ?? { lat: -16.7075, lng: -49.1068, accuracy: 70 };
      return {
        coords: {
          latitude: proxima.lat,
          longitude: proxima.lng,
          accuracy: proxima.accuracy,
          altitude: null
        }
      };
    }),
    watchPosition: vi.fn(async () => 'watch-de-teste'),
    clearWatch: vi.fn(async () => undefined)
  }
}));

import {
  OPCOES_DE_CAPTURA_DO_ATIVO,
  capturarGpsDoAtivo
} from '../utils/gpsUtils';

const BOAS = Array.from({ length: 5 }, (_, i) => ({
  lat: -16.7075 + i * 0.000002,
  lng: -49.1068 + i * 0.000002,
  accuracy: 8
}));

beforeEach(() => {
  estado.respostas = [];
  estado.chamadas = 0;
  Object.defineProperty(navigator, 'geolocation', { value: {}, configurable: true });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('captura de GPS do ativo', () => {
  it('pede 5 leituras frescas, com 700 ms de pausa e limite de dispersão de 8 m', () => {
    expect(OPCOES_DE_CAPTURA_DO_ATIVO).toMatchObject({
      leituras: 5,
      minimoDeLeituras: 3,
      pausaMs: 700,
      dispersaoMaximaM: 8,
      precisaoMaximaM: 50
    });
  });

  it('usa a média das 5 leituras boas e não chama a contingência', async () => {
    estado.respostas = [...BOAS];
    const fix = await capturarGpsDoAtivo();

    expect(fix).not.toBeNull();
    expect(fix?.leituras).toBe(5);
    expect(fix?.accuracy).toBeLessThan(10);
    expect(fix?.dispersaoM).toBeLessThan(8);
    expect(estado.chamadas).toBe(5);
  });

  it('recusa leituras espalhadas e cai na contingência curta', async () => {
    // 5 leituras boas em precisão, mas ~40 m de dispersão entre elas.
    estado.respostas = [
      { lat: -16.7075, lng: -49.1068, accuracy: 8 },
      { lat: -16.7079, lng: -49.1068, accuracy: 8 },
      { lat: -16.7075, lng: -49.1068, accuracy: 8 },
      { lat: -16.7079, lng: -49.1068, accuracy: 8 },
      { lat: -16.7075, lng: -49.1068, accuracy: 8 },
      // Contingência curta: 3 leituras juntas (mínimo 2).
      { lat: -16.7076, lng: -49.1069, accuracy: 12 },
      { lat: -16.7076, lng: -49.1069, accuracy: 12 },
      { lat: -16.7076, lng: -49.1069, accuracy: 12 }
    ];

    const fix = await capturarGpsDoAtivo();

    expect(fix).not.toBeNull();
    expect(fix?.leituras).toBe(3);
    expect(fix?.lat).toBeCloseTo(-16.7076, 4);
    expect(estado.chamadas).toBe(8);
  });

  it('um salto de 44 m em 700 ms é ruído: a longa recusa e cai na contingência', async () => {
    // As leituras ficam a 700 ms umas das outras. A janela não recomeça por
    // distância; a dispersão acima de 8 m recusa a captura longa e a
    // contingência curta volta a ler no ponto.
    estado.respostas = [
      { lat: -16.7075, lng: -49.1068, accuracy: 8 },
      { lat: -16.7079, lng: -49.1068, accuracy: 8 },
      { lat: -16.7075, lng: -49.1068, accuracy: 8 },
      { lat: -16.7079, lng: -49.1068, accuracy: 8 },
      { lat: -16.7079, lng: -49.1068, accuracy: 8 },
      { lat: -16.7076, lng: -49.1068, accuracy: 12 },
      { lat: -16.7076, lng: -49.1068, accuracy: 12 },
      { lat: -16.7076, lng: -49.1068, accuracy: 12 }
    ];

    const fix = await capturarGpsDoAtivo();

    expect(fix).not.toBeNull();
    expect(fix?.leituras).toBe(3);
    expect(fix?.lat).toBeCloseTo(-16.7076, 4);
    expect(estado.chamadas).toBe(8);
  });

  it('soma o desvio calibrado ao ponto médio e diz quanto corrigiu', async () => {
    estado.respostas = [...BOAS];
    const semCorrecao = await capturarGpsDoAtivo(null);
    estado.respostas = [...BOAS];
    const corrigido = await capturarGpsDoAtivo({
      dLat: -0.0001,
      dLng: 0.0001,
      distanciaM: 17,
      medidoEm: new Date().toISOString()
    });

    expect(semCorrecao).not.toBeNull();
    expect(semCorrecao?.desvioM).toBeUndefined();
    expect(corrigido).not.toBeNull();
    expect(corrigido?.desvioM).toBe(17);
    // O ponto é o mesmo do sensor, deslocado exatamente pelo desvio medido.
    expect(Number(corrigido?.lat) - Number(semCorrecao?.lat)).toBeCloseTo(-0.0001, 8);
    expect(Number(corrigido?.lng) - Number(semCorrecao?.lng)).toBeCloseTo(0.0001, 8);
  });

  it('sem leitura utilizável devolve null (não inventa ponto)', async () => {
    estado.respostas = Array.from({ length: 8 }, () => ({
      lat: -16.7075,
      lng: -49.1068,
      accuracy: 90
    }));

    expect(await capturarGpsDoAtivo()).toBeNull();
  });
});
