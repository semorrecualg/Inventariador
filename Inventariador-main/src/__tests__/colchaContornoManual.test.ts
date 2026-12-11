// src/__tests__/colchaContornoManual.test.ts
// O contorno marcado à mão tem de ser o desenho do endereço em TODAS as
// camadas: a colcha hexagonal nasce recortada dentro dele e a área em m² é a
// do desenho, não a da nuvem de GPS.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as turf from '@turf/turf';
import type { Feature, Polygon } from 'geojson';
import { processarAreaComContorno, type InventoriedAsset } from '../utils/areasInventario';

const LOCAL = '550670 ADMINISTRATIVO - 1 ANDAR - SL ARQUIVO';

/** Retângulo de ~21 m por ~33 m desenhado no mapa (cantos à mão). */
const CONTORNO: Feature<Polygon> = turf.polygon([
  [
    [-49.0912, -16.7051],
    [-49.091, -16.7051],
    [-49.091, -16.7054],
    [-49.0912, -16.7054],
    [-49.0912, -16.7051]
  ]
]);

const ativo = (lat: number, lng: number, id: string): InventoriedAsset => ({
  id,
  areaId: LOCAL,
  lat,
  lng,
  accuracy: 8,
  timestamp: Date.now()
});

describe('colcha e área a partir do contorno marcado à mão', () => {
  it('usa a área do desenho, não a da nuvem de pontos', () => {
    const area = processarAreaComContorno({ id: LOCAL, name: LOCAL }, CONTORNO, [
      ativo(-16.7052, -49.0911, 'A'),
      ativo(-16.7053, -49.0911, 'B'),
      ativo(-16.7053, -49.09115, 'C')
    ]);

    expect(area.metodo).toBe('manual');
    expect(area.poligono).toBe(CONTORNO);
    expect(area.areaM2).toBe(Math.round(turf.area(CONTORNO)));
    expect(area.areaM2).toBeGreaterThan(600);
    expect(area.areaM2).toBeLessThan(850);
  });

  it('recorta a colcha hexagonal dentro do contorno', () => {
    const area = processarAreaComContorno({ id: LOCAL, name: LOCAL }, CONTORNO, [
      ativo(-16.7052, -49.0911, 'A'),
      ativo(-16.7053, -49.0911, 'B'),
      ativo(-16.7053, -49.09115, 'C')
    ]);

    expect(area.celulas.length).toBeGreaterThan(0);
    for (const celula of area.celulas) {
      // Nenhum hexágono fora da parede desenhada.
      expect(turf.booleanPointInPolygon(turf.centroid(celula), CONTORNO)).toBe(true);
    }

    // A soma das células recortadas cobre a área do desenho (a malha é fina).
    const soma = area.celulas.reduce((total, celula) => total + turf.area(celula), 0);
    expect(soma / turf.area(CONTORNO)).toBeGreaterThan(0.7);
    expect(soma / turf.area(CONTORNO)).toBeLessThan(1.3);
  });

  it('desenha a área mesmo sem nenhuma leitura de GPS', () => {
    const area = processarAreaComContorno({ id: LOCAL, name: LOCAL }, CONTORNO, []);
    expect(area.ativos).toHaveLength(0);
    expect(area.poligono).toBe(CONTORNO);
    expect(area.celulas.length).toBeGreaterThan(0);
    expect(area.areaM2).toBeGreaterThan(0);
  });

  it('o mapa usa o contorno marcado à mão na área da vista', () => {
    const fonte = readFileSync(
      resolve(process.cwd(), 'src/components/AssetMap.tsx'),
      'utf8'
    );
    // O contorno por endereço é calculado uma vez e alimenta a área da vista.
    expect(fonte).toContain('const contornoPorLocal = useMemo');
    expect(fonte).toContain('processarAreaComContorno');
    expect(fonte).toContain('const manual = contornoPorLocal.get(local)');
    // A colcha desenhada sai dessas áreas.
    expect(fonte).toContain("id: 'area-colcha'");
  });
});
