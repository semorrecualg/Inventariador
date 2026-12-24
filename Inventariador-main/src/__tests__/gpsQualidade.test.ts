import { describe, it, expect, vi, beforeAll } from 'vitest';

/**
 * QUALIDADE DO POSICIONAMENTO — FILIAL, ENDEREÇOS E ATIVOS
 * ============================================================================
 * - Leitura fresca no navegador pede alta precisão e sem cache (ativo, canto
 *   do contorno, âncora).
 * - A âncora não aceita posição antiga guardada na memória do módulo.
 * - A guarda de conformidade só decide perímetro com leitura fiável (≤ 150 m).
 */
vi.mock('@capacitor/geolocation', () => ({
  Geolocation: {
    getCurrentPosition: vi.fn(async () => {
      throw new Error('sem GPS nativo no teste');
    }),
    watchPosition: vi.fn(async () => 'watch-de-teste'),
    clearWatch: vi.fn(async () => undefined)
  }
}));

import { getAveragedLocation, getCurrentDeviceLocation, getCurrentLocation } from '../utils/gpsUtils';

const ANCORA = { lat: -16.706719, lng: -49.106422 };

const webGeolocation = (fix: { lat: number; lng: number; accuracy: number } | null) => {
  const opcoes: Array<Record<string, unknown>> = [];
  const geolocation = {
    getCurrentPosition: (
      ok: PositionCallback,
      erro: PositionErrorCallback,
      options?: PositionOptions
    ) => {
      opcoes.push((options || {}) as Record<string, unknown>);
      if (!fix) {
        erro({ code: 2, message: 'POSITION_UNAVAILABLE' } as GeolocationPositionError);
        return;
      }
      ok({
        coords: { latitude: fix.lat, longitude: fix.lng, accuracy: fix.accuracy }
      } as GeolocationPosition);
    },
    watchPosition: () => 1,
    clearWatch: () => undefined
  };
  Object.defineProperty(navigator, 'geolocation', { value: geolocation, configurable: true });
  return opcoes;
};

beforeAll(() => {
  Object.defineProperty(navigator, 'geolocation', { value: undefined, configurable: true });
});

describe('GPS — leitura fresca e precisa', () => {
  it('no navegador, a leitura forçada pede alta precisão e sem cache', async () => {
    const opcoes = webGeolocation({ lat: -16.7, lng: -49.1, accuracy: 12 });

    const loc = await getCurrentLocation(true);

    expect(loc).toMatchObject({ lat: -16.7, lng: -49.1, accuracy: 12 });
    expect(opcoes[0]?.enableHighAccuracy).toBe(true);
    expect(opcoes[0]?.maximumAge).toBe(0);
  });

  it('a âncora não usa posição antiga da memória quando não há sensor', async () => {
    webGeolocation(null);

    // Há uma leitura anterior na memória: o uso normal ainda a devolve...
    const memoria = await getCurrentLocation(true);
    expect(memoria).not.toBeNull();
    // ...mas a âncora exige leitura fresca e recebe `null`.
    const ancora = await getCurrentLocation(true, { permitirMemoria: false });
    expect(ancora).toBeNull();
  });

  it('a média usa leituras boas, recusa leituras fracas e mostra a contagem', async () => {
    let chamada = 0;
    const leituras = [
      { lat: -16.7, lng: -49.1, accuracy: 10 },
      { lat: -16.7, lng: -49.1, accuracy: 90 },
      { lat: -16.7, lng: -49.1, accuracy: 12 }
    ];
    const geolocation = {
      getCurrentPosition: (ok: PositionCallback) => {
        const fix = leituras[Math.min(chamada++, leituras.length - 1)];
        ok({ coords: { latitude: fix.lat, longitude: fix.lng, accuracy: fix.accuracy } } as GeolocationPosition);
      },
      watchPosition: () => 1,
      clearWatch: () => undefined
    };
    Object.defineProperty(navigator, 'geolocation', { value: geolocation, configurable: true });

    const media = await getAveragedLocation({ leituras: 3, minimoDeLeituras: 2, timeoutMs: 100, pausaMs: 0 });
    expect(media).not.toBeNull();
    expect(media?.leituras).toBe(2);
    expect(media?.lat).toBeCloseTo(-16.7, 9);
    expect(media?.lng).toBeCloseTo(-49.1, 9);
    expect(media?.accuracy).toBeLessThan(50);

    // Só leituras fracas: recusa a posição inteira.
    webGeolocation({ lat: -16.7, lng: -49.1, accuracy: 90 });
    expect(await getAveragedLocation({ leituras: 3, minimoDeLeituras: 2, timeoutMs: 100, pausaMs: 0 })).toBeNull();
  });

  it('a guarda descarta leitura acima de 150 m e aceita leitura precisa', async () => {
    webGeolocation({ lat: ANCORA.lat, lng: ANCORA.lng, accuracy: 200 });
    expect(await getCurrentDeviceLocation('AUDITOR', ANCORA)).toBeNull();

    webGeolocation({ lat: ANCORA.lat, lng: ANCORA.lng, accuracy: 18 });
    const fix = await getCurrentDeviceLocation('AUDITOR', ANCORA);
    expect(fix).toMatchObject({ latitude: ANCORA.lat, longitude: ANCORA.lng, accuracy: 18 });
    expect(fix?.isBypassed).toBe(false);
  });
});
