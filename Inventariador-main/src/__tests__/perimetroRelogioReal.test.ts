// ============================================================================
// perimetroRelogioReal.test.ts — o perímetro usa o relógio da leitura
//
// Bug real (telemóvel): 48 ativos conferidos com GPS no endereço «550670
// ADMINISTRATIVO - 1 ANDAR - SL ARQUIVO», e o mapa mostrava «2 ativos · sem
// contorno» com «faltam 1 leitura com GPS». O AssetMap mandava o ÍNDICE do
// ativo como instante da leitura, por isso leituras verdadeiras ficavam a «1
// segundo» umas das outras; o filtro de salto cinemático (15 m/s) via 40 m em
// 1 s e descartava quase todas.
//
// Estes testes fixam as duas metades: o relógio real mantém as leituras e fecha
// o contorno; o relógio falso reproduz o descarte (para a regressão não voltar).
// ============================================================================
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  filtrarLeiturasDaArea,
  processarArea,
  type InventoriedAsset
} from '../utils/areasInventario';

const AREA = { id: '550670 ADMINISTRATIVO', name: '550670 ADMINISTRATIVO' };

/** Retângulo de ~40 m por 25 m: as bordas do arquivo, bipadas a pé. */
const BORDAS: Array<{ lat: number; lng: number }> = [
  { lat: -16.68, lng: -49.26 },
  { lat: -16.68, lng: -49.25962 },
  { lat: -16.67977, lng: -49.25962 },
  { lat: -16.67977, lng: -49.26 },
  { lat: -16.67989, lng: -49.26 },
  { lat: -16.68, lng: -49.25981 },
  { lat: -16.67989, lng: -49.25981 },
  { lat: -16.67989, lng: -49.25962 }
];

const leituras = (instante: (indice: number) => number): InventoriedAsset[] =>
  BORDAS.map((ponto, indice) => ({
    id: `ATIVO-${indice}`,
    areaId: AREA.id,
    lat: ponto.lat,
    lng: ponto.lng,
    accuracy: 6,
    timestamp: instante(indice)
  }));

describe('perímetro com o relógio REAL da leitura', () => {
  it('48 leituras de borda com minutos de intervalo entram todas', () => {
    // 60 s entre bipes: ~40 m em 60 s = 0,7 m/s, um passo normal.
    const filtro = filtrarLeiturasDaArea(leituras((indice) => 1_000 + indice * 60_000));
    expect(filtro.total).toBe(BORDAS.length);
    expect(filtro.validos).toHaveLength(BORDAS.length);
    expect(filtro.saltos).toBe(0);
  });

  it('com o relógio real o contorno fecha', () => {
    const desenho = processarArea(AREA, leituras((indice) => 1_000 + indice * 60_000), {
      maxEdgeKm: 0.05
    });
    expect(desenho.ativos).toHaveLength(BORDAS.length);
    expect(desenho.poligono).not.toBeNull();
    expect(desenho.areaM2).toBeGreaterThan(0);
  });

  it('o relógio falso (índice = 1 s) descarta as mesmas leituras — a causa do bug', () => {
    const filtro = filtrarLeiturasDaArea(leituras((indice) => indice));
    expect(filtro.saltos).toBeGreaterThan(0);
    expect(filtro.validos.length).toBeLessThan(BORDAS.length);
  });

  it('sem carimbo a velocidade não é medida e a leitura fica', () => {
    const filtro = filtrarLeiturasDaArea(leituras(() => NaN));
    expect(filtro.validos).toHaveLength(BORDAS.length);
  });
});

describe('o mapa não inventa o instante da leitura', () => {
  const FONTE = readFileSync('src/components/AssetMap.tsx', 'utf8');

  it('lê o carimbo do ativo e não o índice da lista', () => {
    expect(FONTE).toContain('const instanteDaLeitura = (asset: Asset)');
    expect(FONTE).not.toContain('timestamp: indice');
    expect(FONTE).toContain('timestamp: Number(ponto.timestamp ?? NaN)');
  });
});
