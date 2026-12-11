import { describe, it, expect, vi, beforeAll } from 'vitest';

/**
 * LEITURA FRESCA POR CONFERÊNCIA
 * ============================================================================
 * A conferência gravava a posição da memória de 30 s (`getCurrentLocation` sem
 * `forceRefresh`) e o rastreio contínuo pedia `maximumAge: 60000`. Vários
 * ativos conferidos no mesmo minuto ficavam com a coordenada do primeiro
 * toque, e o perímetro da área saía de pontos repetidos.
 *
 * A regra agora é: cada ativo conferido pede uma leitura nova do sensor
 * (`forceRefresh = true`) e o watch não aceita posição de cache.
 */

const estado = vi.hoisted(() => ({
  leituras: 0,
  opcoesWatch: null as Record<string, unknown> | null,
  opcoesNativas: [] as Array<Record<string, unknown>>
}));

vi.mock('@capacitor/geolocation', () => ({
  Geolocation: {
    getCurrentPosition: vi.fn(async (opcoes: Record<string, unknown>) => {
      estado.leituras += 1;
      estado.opcoesNativas.push(opcoes);
      return {
        coords: {
          latitude: -16.7075576 + estado.leituras * 0.00002,
          longitude: -49.1068138 + estado.leituras * 0.00002,
          accuracy: 8,
          altitude: null
        }
      };
    }),
    watchPosition: vi.fn(async (opcoes: Record<string, unknown>) => {
      estado.opcoesWatch = opcoes;
      return 'watch-de-teste';
    }),
    clearWatch: vi.fn(async () => undefined)
  }
}));

import { getCurrentLocation, startAutonomousTracking } from '../utils/gpsUtils';

beforeAll(() => {
  Object.defineProperty(navigator, 'geolocation', { value: {}, configurable: true });
});

describe('leitura de GPS por conferência', () => {
  it('duas conferências seguidas recebem duas leituras diferentes', async () => {
    const primeira = await getCurrentLocation(true);
    const segunda = await getCurrentLocation(true);

    expect(primeira).not.toBeNull();
    expect(segunda).not.toBeNull();
    expect(segunda?.lat).not.toBe(primeira?.lat);
    expect(estado.leituras).toBe(2);
  });

  it('pede ao sistema uma leitura sem cache (maximumAge 0)', () => {
    const ultima = estado.opcoesNativas[estado.opcoesNativas.length - 1];
    expect(ultima?.maximumAge).toBe(0);
    expect(ultima?.enableHighAccuracy).toBe(true);
  });

  it('sem forceRefresh, usa a leitura recente e não chama o sensor', async () => {
    const antes = estado.leituras;
    const cache = await getCurrentLocation();
    expect(estado.leituras).toBe(antes);
    expect(cache).not.toBeNull();
  });

  it('o rastreio contínuo não aceita posição de cache', async () => {
    await startAutonomousTracking();
    expect(estado.opcoesWatch?.maximumAge).toBe(0);
  });
});
