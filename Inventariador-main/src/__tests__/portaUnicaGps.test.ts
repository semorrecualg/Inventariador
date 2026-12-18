import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * PORTA ÚNICA DO GPS
 * ============================================================================
 * Os ecrãs chamavam `navigator.geolocation` diretamente (Inventory, AssetDetail,
 * GPSComplianceGuard, WorkContextSelector) e cada um abria o seu próprio
 * `watchPosition`. Essas chamadas não passavam pela leitura fresca nem pelo
 * filtro anti-jitter, e dois watches davam duas posições diferentes.
 *
 * Agora tudo passa por `gpsUtils`:
 *  - as leituras únicas usam `getCurrentLocation` / `getCurrentDeviceLocation`;
 *  - o rastreio contínuo é UM só `watchPosition`, partilhado pelo rastreio do
 *    App e pelos assinantes (`subscribeGpsLocation`).
 */
const estado = vi.hoisted(() => ({
  watchCalls: 0,
  clearCalls: 0,
  opcoes: null as Record<string, unknown> | null,
  emitir: null as null | ((pos: unknown, err?: unknown) => void)
}));

vi.mock('@capacitor/geolocation', () => ({
  Geolocation: {
    watchPosition: vi.fn(async (opcoes: Record<string, unknown>, cb: (pos: unknown, err?: unknown) => void) => {
      estado.watchCalls += 1;
      estado.opcoes = opcoes;
      estado.emitir = cb;
      return 'watch-unico';
    }),
    clearWatch: vi.fn(async () => {
      estado.clearCalls += 1;
    }),
    getCurrentPosition: vi.fn(async () => {
      throw new Error('sem GPS nativo no teste');
    })
  }
}));

import {
  startAutonomousTracking,
  stopAutonomousTracking,
  subscribeGpsLocation
} from '../utils/gpsUtils';

const posicao = (lat: number, lng: number, accuracy = 10) => ({
  coords: { latitude: lat, longitude: lng, accuracy, altitude: null }
});

const lerComponente = (nome: string) =>
  readFileSync(join(process.cwd(), 'src', 'components', nome), 'utf8');

beforeAll(() => {
  Object.defineProperty(navigator, 'geolocation', { value: {}, configurable: true });
});

beforeEach(() => {
  estado.watchCalls = 0;
  estado.clearCalls = 0;
  estado.opcoes = null;
  estado.emitir = null;
});

describe('porta única do GPS', () => {
  it('um só watchPosition serve o rastreio do App e vários assinantes', async () => {
    const recebidasA: Array<{ lat: number; lng: number }> = [];
    const recebidasB: Array<{ lat: number; lng: number }> = [];

    const cancelarA = subscribeGpsLocation((loc) => recebidasA.push({ lat: loc.lat, lng: loc.lng }));
    await startAutonomousTracking();
    const cancelarB = subscribeGpsLocation((loc) => recebidasB.push({ lat: loc.lat, lng: loc.lng }));

    expect(estado.watchCalls).toBe(1);
    expect(estado.opcoes?.maximumAge).toBe(0);

    estado.emitir?.(posicao(-16.6869, -49.2648));

    expect(recebidasA).toHaveLength(1);
    expect(recebidasB).toHaveLength(1);
    expect(recebidasA[0]).toEqual({ lat: -16.6869, lng: -49.2648 });

    // Ainda há pedido do App: sair dos assinantes não fecha o watch.
    cancelarA();
    cancelarB();
    expect(estado.clearCalls).toBe(0);

    await stopAutonomousTracking();
    expect(estado.clearCalls).toBe(1);
  });

  it('assinante sozinho abre o watch e fecha-o ao sair', async () => {
    const cancelar = subscribeGpsLocation(() => undefined);
    expect(estado.watchCalls).toBe(1);

    cancelar();
    await vi.waitFor(() => expect(estado.clearCalls).toBe(1));
  });

  it('os quatro ecrãs já não chamam navigator.geolocation diretamente', () => {
    for (const nome of [
      'Inventory.tsx',
      'AssetDetail.tsx',
      'GPSComplianceGuard.tsx',
      'WorkContextSelector.tsx'
    ]) {
      const fonte = lerComponente(nome);
      expect(fonte, nome).not.toContain('navigator.geolocation');
      expect(fonte, nome).not.toContain('watchPosition(');
    }
    expect(lerComponente('GPSComplianceGuard.tsx')).toContain('subscribeGpsLocation');
    expect(lerComponente('WorkContextSelector.tsx')).toContain('subscribeGpsLocation');
    expect(lerComponente('Inventory.tsx')).toContain('getCurrentLocation');
    expect(lerComponente('AssetDetail.tsx')).toContain('getCurrentLocation');
  });
});
