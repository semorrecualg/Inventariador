import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * CONSOLIDAÇÃO ÚNICA — contorno, ativo, filial e âncora da filial
 * ============================================================================
 * Houve duas médias de GPS no app: a do canto do contorno (ponderada 1/erro²,
 * janela de 12 s, piso do erro) e a do ativo (`mediaDeLeiturasGps`, RMS ÷ √n).
 * Duas contas davam duas precisões para a mesma leitura.
 *
 * Agora só há `consolidarLeituras` (em `gpsCore.ts`): o canto e a leitura do
 * ativo — inventário, lote, filial e âncora da filial — usam a mesma janela
 * (`juntarLeitura`) e a mesma média.
 */

const estado = vi.hoisted(() => ({
  respostas: [] as Array<{ lat: number; lng: number; accuracy: number }>,
  chamadas: 0
}));

vi.mock('@capacitor/geolocation', () => ({
  Geolocation: {
    getCurrentPosition: vi.fn(async () => {
      const proxima = estado.respostas[estado.chamadas] ??
        estado.respostas[estado.respostas.length - 1] ??
        { lat: 0, lng: 0, accuracy: 0 };
      estado.chamadas += 1;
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

import { consolidarLeituras, mediaDeLeiturasGps } from '../utils/gpsCore';
import { getAveragedLocation } from '../utils/gpsUtils';

/** Três leituras com precisões diferentes: a média ponderada puxa para a melhor. */
const LEITURAS = [
  { lat: -16.7, lng: -49.1, accuracy: 10 },
  { lat: -16.70002, lng: -49.1, accuracy: 12 },
  { lat: -16.70004, lng: -49.1, accuracy: 8 }
];

const ler = (caminho: string): string =>
  readFileSync(join(process.cwd(), 'src', caminho), 'utf8');

beforeEach(() => {
  estado.respostas = [...LEITURAS];
  estado.chamadas = 0;
  Object.defineProperty(navigator, 'geolocation', { value: {}, configurable: true });
});

describe('consolidação única das leituras de GPS', () => {
  it('o ativo e o canto do contorno dão a mesma posição e a mesma precisão', async () => {
    const esperado = consolidarLeituras(LEITURAS.map((l) => ({ ...l, em: 0 })));
    const viaAtivo = mediaDeLeiturasGps(
      LEITURAS.map((l) => ({ ...l, source: 'sensor' as const }))
    );

    expect(esperado).not.toBeNull();
    expect(viaAtivo).not.toBeNull();
    expect(viaAtivo?.lat).toBeCloseTo(esperado!.lat, 9);
    expect(viaAtivo?.lng).toBeCloseTo(esperado!.lng, 9);
    expect(viaAtivo?.accuracy).toBeCloseTo(esperado!.accuracy, 9);
  });

  it('a média do inventário (ativo) usa o procedimento único e a janela das leituras', async () => {
    const esperado = consolidarLeituras(LEITURAS.map((l) => ({ ...l, em: 0 })));
    const media = await getAveragedLocation({
      leituras: 3,
      minimoDeLeituras: 2,
      timeoutMs: 50,
      pausaMs: 0
    });

    expect(media).not.toBeNull();
    expect(media?.leituras).toBe(3);
    expect(media?.lat).toBeCloseTo(esperado!.lat, 9);
    expect(media?.lng).toBeCloseTo(esperado!.lng, 9);
    // A precisão é a consolidada; a dispersão só a pode alargar.
    expect(media?.accuracy).toBeCloseTo(Math.max(esperado!.accuracy, media!.dispersaoM), 9);
    // Piso do erro: metade do melhor erro lido, no mínimo 2 m.
    expect(media!.accuracy).toBeGreaterThanOrEqual(esperado!.accuracy);
    expect(esperado!.accuracy).toBeGreaterThanOrEqual(4);
  });

  it('a âncora da filial usa a mesma média (3 leituras, mínimo 2, limite de 50 m)', async () => {
    const esperado = consolidarLeituras(LEITURAS.map((l) => ({ ...l, em: 0 })));
    const ancora = await getAveragedLocation({
      leituras: 3,
      minimoDeLeituras: 2,
      precisaoMaximaM: 50,
      timeoutMs: 50,
      pausaMs: 0
    });

    expect(ancora).not.toBeNull();
    expect(ancora?.leituras).toBe(3);
    expect(ancora?.lat).toBeCloseTo(esperado!.lat, 9);
    expect(ancora?.lng).toBeCloseTo(esperado!.lng, 9);
    expect(ancora?.accuracy).toBeCloseTo(Math.max(esperado!.accuracy, ancora!.dispersaoM), 9);
  });

  it('a âncora aceita leituras com salto de ruído em 0,3 s (a janela não recomeça)', async () => {
    // Três leituras com um salto de 12 m entre elas, a 150 ms (o intervalo do
    // botão «Minha Posição»). O salto é ruído: 12 m em 150 ms seria 80 m/s.
    estado.respostas = [
      { lat: -16.7, lng: -49.1, accuracy: 10 },
      { lat: -16.7001, lng: -49.1, accuracy: 10 },
      { lat: -16.7, lng: -49.1, accuracy: 10 }
    ];
    estado.chamadas = 0;

    const ancora = await getAveragedLocation({
      leituras: 3,
      minimoDeLeituras: 2,
      precisaoMaximaM: 50,
      timeoutMs: 50,
      pausaMs: 0
    });

    expect(ancora).not.toBeNull();
    expect(ancora?.leituras).toBe(3);
    expect(ancora?.lat).toBeCloseTo(-16.7, 4);
    // A dispersão entra na precisão: a âncora mostra ±N m honesto.
    expect(ancora!.accuracy).toBeGreaterThanOrEqual(ancora!.dispersaoM);
  });

  it('só existe uma implementação: o contorno reexporta a do núcleo', () => {
    const contorno = ler('utils/contornoDoEndereco.ts');
    expect(contorno).toMatch(/export \{[\s\S]*consolidarLeituras[\s\S]*\} from '\.\/gpsCore'/);
    expect(contorno).not.toContain('export const consolidarLeituras');
    expect(contorno).not.toContain('export const juntarLeitura');
  });

  it('a leitura do ativo usa a janela e a média do núcleo', () => {
    const utils = ler('utils/gpsUtils.ts');
    expect(utils).toContain('juntarLeitura');
    expect(utils).toContain('mediaDeLeiturasGps');

    const nucleo = ler('utils/gpsCore.ts');
    expect(nucleo).toContain('export const consolidarLeituras');
    expect(nucleo).toContain('export const juntarLeitura');
    // A média das leituras passa pelo procedimento único, não por RMS ÷ √n.
    expect(nucleo).toContain('consolidarLeituras(aceitas');
  });

  it('a filial e a âncora usam a porta única da média, não o sensor direto', () => {
    const unit = ler('components/UnitConfigurator.tsx');
    expect(unit).toContain('getAveragedLocation');
    expect(unit).not.toContain('navigator.geolocation');

    const controlo = ler('components/AssetControlModule.tsx');
    expect(controlo).toContain('getAveragedLocation');
    expect(controlo).not.toContain('navigator.geolocation');
  });
});
