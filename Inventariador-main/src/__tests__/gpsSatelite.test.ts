// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

/**
 * GPS DE SATÉLITE PURO — porta da ponte `window.GpsSateliteModule`
 * ============================================================================
 * A ponte escuta só o `GPS_PROVIDER` do Android. Aqui testa-se o lado JS: sem
 * ponte devolve `null`, com ponto fresco devolve a leitura, com ponto velho
 * recusa, e sem permissão pede-a uma vez antes de desistir.
 */

const permissao = vi.hoisted(() => ({ estado: 'granted' as string, pedidos: 0 }));

vi.mock('@capacitor/geolocation', () => ({
  Geolocation: {
    requestPermissions: vi.fn(async () => {
      permissao.pedidos += 1;
      return { location: permissao.estado };
    })
  }
}));

import { gpsSateliteDisponivel, lerGpsSatelite } from '../utils/gpsSatelite';

type Ponte = {
  iniciar: () => string;
  ultima: () => string;
  parar: () => void;
};

const instalarPonte = (ponte: Ponte) => {
  (window as unknown as { GpsSateliteModule?: Ponte }).GpsSateliteModule = ponte;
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
  permissao.estado = 'granted';
  permissao.pedidos = 0;
  limparPonte();
});

afterEach(() => {
  limparPonte();
  vi.restoreAllMocks();
});

describe('GPS de satélite puro', () => {
  it('sem a ponte do APK não inventa leitura', async () => {
    expect(gpsSateliteDisponivel()).toBe(false);
    await expect(lerGpsSatelite(100, 25)).resolves.toBeNull();
  });

  it('devolve o ponto de satélite fresco com precisão e satélites', async () => {
    instalarPonte({
      iniciar: () => JSON.stringify({ ok: true }),
      ultima: () => fixJson(Date.now()),
      parar: () => undefined
    });

    const fix = await lerGpsSatelite(500, 25);

    expect(fix).toMatchObject({ lat: -16.7075, lng: -49.1068, accuracy: 4, satelites: 11 });
    expect(fix?.altitude).toBe(720);
  });

  it('recusa a leitura que já estava na ponte antes do pedido', async () => {
    instalarPonte({
      iniciar: () => JSON.stringify({ ok: true }),
      ultima: () => fixJson(Date.now() - 5000),
      parar: () => undefined
    });

    await expect(lerGpsSatelite(200, 25)).resolves.toBeNull();
  });

  it('sem permissão pede-a uma vez e volta a abrir a escuta', async () => {
    let aberturas = 0;
    instalarPonte({
      iniciar: () => {
        aberturas += 1;
        return aberturas === 1
          ? JSON.stringify({ ok: false, erro: 'sem_permissao' })
          : JSON.stringify({ ok: true });
      },
      ultima: () => fixJson(Date.now()),
      parar: () => undefined
    });

    const fix = await lerGpsSatelite(500, 25);

    expect(fix?.accuracy).toBe(4);
    expect(permissao.pedidos).toBe(1);
    expect(aberturas).toBe(2);
  });

  it('com GPS desligado no aparelho desiste sem pedir permissão', async () => {
    instalarPonte({
      iniciar: () => JSON.stringify({ ok: false, erro: 'gps_desligado' }),
      ultima: () => JSON.stringify({ ok: false }),
      parar: () => undefined
    });

    await expect(lerGpsSatelite(200, 25)).resolves.toBeNull();
    expect(permissao.pedidos).toBe(0);
  });
});
