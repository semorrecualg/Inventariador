// src/__tests__/perimetroEndereco.test.ts
// O perímetro do endereço é a «imagem» que o mapa de calor por endereço
// desenha. A regra é uma só e não depende do React:
//   - sem pontos, não há perímetro;
//   - 1–2 pontos (ou colineares) → círculo de contingência;
//   - ≥ 3 pontos → nuvem convexa com folga métrica, contendo TODAS as leituras.
import { describe, expect, it } from 'vitest';
import * as turf from '@turf/turf';
import {
  areaDoPerimetroM2,
  centroDoEndereco,
  perimetroDoEndereco,
  RAIO_MINIMO_DO_PERIMETRO_M,
  type PontoDoEndereco
} from '../utils/perimetroEndereco';

const dentro = (poligono: NonNullable<ReturnType<typeof perimetroDoEndereco>>, ponto: PontoDoEndereco) =>
  turf.booleanPointInPolygon(turf.point([ponto.lng, ponto.lat]), poligono);

// Praça de referência (Goiânia), longe de (0,0).
const A: PontoDoEndereco = { lat: -16.6869, lng: -49.2648 };
const B: PontoDoEndereco = { lat: -16.6871, lng: -49.2645 };
const C: PontoDoEndereco = { lat: -16.6873, lng: -49.2651 };
const D: PontoDoEndereco = { lat: -16.6870, lng: -49.2653 };

describe('perímetro do endereço — geometria a partir do GPS dos ativos', () => {
  it('sem nenhuma leitura não há perímetro (nada é inventado)', () => {
    expect(centroDoEndereco([])).toBeNull();
    expect(perimetroDoEndereco([])).toBeNull();
  });

  it('um único ponto gera o círculo mínimo e contém o ponto', () => {
    const poligono = perimetroDoEndereco([A]);
    expect(poligono).not.toBeNull();
    expect(poligono!.geometry.type).toBe('Polygon');
    expect(dentro(poligono!, A)).toBe(true);

    // Área de um círculo de raio mínimo (π·r²), com folga de arredondamento.
    const area = areaDoPerimetroM2(poligono!);
    expect(area).toBeGreaterThanOrEqual(Math.floor(Math.PI * RAIO_MINIMO_DO_PERIMETRO_M ** 2));
  });

  it('dois pontos distantes ficam ambos dentro do perímetro', () => {
    const longe: PontoDoEndereco = { lat: A.lat, lng: A.lng + 0.0015 }; // ~160 m
    const poligono = perimetroDoEndereco([A, longe]);
    expect(poligono).not.toBeNull();
    expect(dentro(poligono!, A)).toBe(true);
    expect(dentro(poligono!, longe)).toBe(true);
  });

  it('três ou mais leituras: a nuvem convexa contém todos os ativos do endereço', () => {
    const pontos = [A, B, C, D];
    const poligono = perimetroDoEndereco(pontos);
    expect(poligono).not.toBeNull();
    for (const ponto of pontos) {
      expect(dentro(poligono!, ponto)).toBe(true);
    }
    expect(areaDoPerimetroM2(poligono!)).toBeGreaterThan(0);
  });

  it('pontos colineares não deixam o endereço sem perímetro', () => {
    const colineares: PontoDoEndereco[] = [
      { lat: A.lat, lng: A.lng },
      { lat: A.lat, lng: A.lng + 0.0003 },
      { lat: A.lat, lng: A.lng + 0.0006 }
    ];
    const poligono = perimetroDoEndereco(colineares);
    expect(poligono).not.toBeNull();
    for (const ponto of colineares) {
      expect(dentro(poligono!, ponto)).toBe(true);
    }
  });

  it('o centro fica junto das leituras do endereço', () => {
    const centro = centroDoEndereco([A, B, C, D]);
    expect(centro).not.toBeNull();
    expect(turf.distance(turf.point([centro!.lng, centro!.lat]), turf.point([A.lng, A.lat]), { units: 'meters' }))
      .toBeLessThan(100);
  });
});
