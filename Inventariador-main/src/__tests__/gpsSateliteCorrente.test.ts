// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

/**
 * CORRENTE DO SATÉLITE — pino ao vivo e rastreio contínuo
 * ============================================================================
 * Com a ponte do APK, o pino ao vivo e o rastreio contínuo seguem uma corrente
 * de leituras do `GPS_PROVIDER` (uma ponte aberta, `ultima()` a cada 500 ms).
 * Sem a ponte nada muda: o rastreio cai no `watchPosition` de sempre.
 */

const estado = vi.hoisted(() => ({
  watchCalls: 0,
  clearCalls: 0
}));

vi.mock('@capacitor/geolocation', () => ({
  Geolocation: {
    requestPermissions: vi.fn(async () => ({ location: 'granted' })),
    watchPosition: vi.fn(async () => {
      estado.watchCalls += 1;
      return 'watch-de-teste';
    }),
    clearWatch: vi.fn(async () => {
      estado.clearCalls += 1;
    }),
    getCurrentPosition: vi.fn(async () => {
      throw new Error('sem GPS nativo no teste');
    })
  }
}));

import { assinarGpsSatelite } from '../utils/gpsSatelite';
import {
  startAutonomousTracking,
  stopAutonomousTracking,
  subscribeGpsLocation
} from '../utils/gpsUtils';

type Ponte = {
  iniciar: () => string;
  ultima: () => string;
  parar: () => void;
};

const instalarPonte = (ultima: () => string) => {
  (window as unknown as { GpsSateliteModule?: Ponte }).GpsSateliteModule = {
    iniciar: () => JSON.stringify({ ok: true }),
    ultima,
    parar: () => undefined
  };
};

const limparPonte = () => {
  delete (window as unknown as { GpsSateliteModule?: Ponte }).GpsSateliteModule;
};

const fixJson = (em: number) =>
  JSON.stringify({
    ok: true,
    lat: -16.7075,
    lng: -49.1068,
    accuracy: 4,
    altitude: 720,
    em,
    satelites: 11,
    provider: 'gps'
  });

beforeEach(() => {
  estado.watchCalls = 0;
  estado.clearCalls = 0;
  limparPonte();
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
});

afterEach(async () => {
  await stopAutonomousTracking();
  limparPonte();
  vi.useRealTimers();
});

describe('corrente do satélite', () => {
  it('entrega cada ponto novo uma só vez', async () => {
    let emDaPonte = 1_000_000;
    instalarPonte(() => fixJson(emDaPonte));
    const recebidas: number[] = [];
    const cancelar = assinarGpsSatelite((fix) => recebidas.push(fix.em));
    try {
      await vi.advanceTimersByTimeAsync(600);
      expect(recebidas).toHaveLength(1);

      // O mesmo ponto na ponte não volta a ser entregue.
      await vi.advanceTimersByTimeAsync(1200);
      expect(recebidas).toHaveLength(1);

      // Um ponto novo é entregue.
      emDaPonte = 1_005_000;
      await vi.advanceTimersByTimeAsync(600);
      expect(recebidas).toEqual([1_000_000, 1_005_000]);
    } finally {
      cancelar();
    }
  });

  it('o rastreio contínuo usa a ponte e não abre o watchPosition do plugin', async () => {
    instalarPonte(() => fixJson(Date.now()));
    const recebidas: Array<{ lat: number; lng: number }> = [];

    await startAutonomousTracking();
    const cancelar = subscribeGpsLocation((loc) => recebidas.push({ lat: loc.lat, lng: loc.lng }));
    try {
      await vi.advanceTimersByTimeAsync(600);

      expect(estado.watchCalls).toBe(0);
      expect(estado.clearCalls).toBe(0);
      expect(recebidas[0]).toEqual({ lat: -16.7075, lng: -49.1068 });
    } finally {
      cancelar();
    }
  });
});
