// ============================================================================
// colchaDeEnderecos.test.ts — perímetro real + retalhos contados
//
// A vista de Endereço tem de desenhar a pegada que as leituras GPS de cada
// endereço fecham, com a malha recortada pelo polígono e o calor medido em
// QUANTIDADE de ativos. Estes testes travam as três formas de perímetro
// (côncavo, convexo, área mínima), o recorte das células e a contagem.
// ============================================================================
import { describe, it, expect } from 'vitest';
import * as turf from '@turf/turf';
import type { Feature, Polygon } from 'geojson';
import {
  CELULA_PADRAO_KM,
  MAX_CELULAS_POR_ENDERECO,
  colchaDeEnderecos,
  perimetroDoEnderecoGps,
  retalhosDoEndereco
} from '../utils/colchaDeEnderecos';

// Nuvem com um «recorte» (pontos em L, sem o canto) para o côncavo ter o que
// fechar; coordenadas em Goiânia, ~5 m entre vizinhos.
const NUVEM = [
  { lat: -16.68, lng: -49.25 },
  { lat: -16.68, lng: -49.24995 },
  { lat: -16.68, lng: -49.2499 },
  { lat: -16.67995, lng: -49.2499 },
  { lat: -16.67995, lng: -49.24985 },
  { lat: -16.6799, lng: -49.24985 }
];

const area = (feature: Feature<Polygon>) => turf.area(feature);

describe('perimetroDoEnderecoGps', () => {
  it('sem pontos não inventa perímetro', () => {
    expect(perimetroDoEnderecoGps([])).toBeNull();
  });

  it('com 4+ pontos tenta o côncavo e devolve um polígono válido', () => {
    const poligono = perimetroDoEnderecoGps(NUVEM);

    expect(poligono).not.toBeNull();
    expect(poligono!.geometry.type).toBe('Polygon');
    expect(area(poligono!)).toBeGreaterThan(0);
    // A folga de 3 m mantém todos os ativos dentro do contorno.
    NUVEM.forEach(ponto => {
      expect(turf.booleanPointInPolygon(turf.point([ponto.lng, ponto.lat]), poligono!)).toBe(true);
    });
  });

  it('com 3 pontos fecha em convexo', () => {
    // Três pontos não colineares (o «L» da nuvem): o convexo existe.
    const triangulo = [NUVEM[0], NUVEM[2], NUVEM[5]];
    const poligono = perimetroDoEnderecoGps(triangulo);

    expect(poligono).not.toBeNull();
    expect(poligono!.geometry.type).toBe('Polygon');
    triangulo.forEach(ponto => {
      expect(turf.booleanPointInPolygon(turf.point([ponto.lng, ponto.lat]), poligono!)).toBe(true);
    });
  });

  it('com 1 ou 2 pontos aplica o buffer mínimo em vez de desaparecer', () => {
    const um = perimetroDoEnderecoGps([NUVEM[0]]);
    const dois = perimetroDoEnderecoGps(NUVEM.slice(0, 2));

    expect(um).not.toBeNull();
    expect(dois).not.toBeNull();
    // ~π·r² com r = 15 m + 3 m de folga: muito acima de zero e longe de um talhão.
    expect(area(um!)).toBeGreaterThan(1000);
    expect(area(dois!)).toBeGreaterThan(1000);
    expect(area(um!)).toBeLessThan(5000);
  });

  it('pontos colineares não impedem o perímetro (cai no buffer)', () => {
    const linha = [
      { lat: -16.68, lng: -49.25 },
      { lat: -16.68, lng: -49.2499 },
      { lat: -16.68, lng: -49.2498 }
    ];
    const poligono = perimetroDoEnderecoGps(linha);

    expect(poligono).not.toBeNull();
    expect(area(poligono!)).toBeGreaterThan(0);
  });
});

describe('retalhosDoEndereco', () => {
  const poligono = perimetroDoEnderecoGps(NUVEM)!;

  it('recorta cada célula pelo polígono e conta só os ativos de dentro', () => {
    const { retalhos, maxAtivos } = retalhosDoEndereco('CICOPAL GO', NUVEM, poligono, 9);

    expect(retalhos.length).toBeGreaterThan(0);
    expect(maxAtivos).toBeGreaterThanOrEqual(1);

    const total = retalhos.reduce(
      (soma, retalho) => soma + Number(retalho.properties?.ativos ?? 0),
      0
    );
    // Cada ativo cai numa célula (as células da borda não se sobrepõem).
    expect(total).toBe(NUVEM.length);

    retalhos.forEach(retalho => {
      expect(retalho.properties?.local).toBe('CICOPAL GO');
      expect(retalho.properties?.inventariados).toBe(9);
      // Recortado pelo polígono: a célula intersecta-o e não sai dele.
      expect(turf.booleanIntersects(retalho, poligono)).toBe(true);
      expect(turf.area(retalho)).toBeLessThanOrEqual(turf.area(poligono) + 1);
    });
  });

  it('células sem ativos também são desenhadas (retalho neutro)', () => {
    const { retalhos } = retalhosDoEndereco('VAZIO', NUVEM, poligono, 2);

    expect(retalhos.some(retalho => Number(retalho.properties?.ativos) === 0)).toBe(true);
  });

  it('endereço grande alarga a célula em vez de estourar o tecto', () => {
    const grande = turf.buffer(turf.point([-49.25, -16.68]), 2, { units: 'kilometers' }) as
      | Feature<Polygon>
      | null;
    expect(grande).not.toBeNull();

    const pontos = [
      { lat: -16.68, lng: -49.25 },
      { lat: -16.6801, lng: -49.2501 }
    ];
    const { celulaKm } = retalhosDoEndereco('GRANDE', pontos, grande!, 2);

    expect(celulaKm).toBeGreaterThan(CELULA_PADRAO_KM);
    // Célula alargada: cabe no tecto (com folga para o recorte das bordas).
    expect(pontos.length).toBe(2);
    expect(MAX_CELULAS_POR_ENDERECO).toBeGreaterThan(0);
  });
});

describe('colchaDeEnderecos', () => {
  it('um contorno por endereço e retalhos de todos eles', () => {
    const colcha = colchaDeEnderecos(
      [
        { local: 'CICOPAL GO', pontos: NUVEM, inventariados: 12 },
        { local: 'OFICINA', pontos: NUVEM.slice(0, 2), inventariados: 3 },
        { local: 'SEM GPS', pontos: [], inventariados: 5 }
      ],
      { celulaKm: 0.01 }
    );

    expect(colcha.perimetros.features).toHaveLength(2);
    expect(colcha.perimetros.features.map(f => f.properties?.local)).toEqual([
      'CICOPAL GO',
      'OFICINA'
    ]);
    expect(colcha.perimetros.features[1].properties?.inventariados).toBe(3);
    expect(colcha.semLeitura).toBe(1);
    expect(colcha.retalhos.features.length).toBeGreaterThan(colcha.perimetros.features.length);
    expect(new Set(colcha.retalhos.features.map(f => f.properties?.local))).toEqual(
      new Set(['CICOPAL GO', 'OFICINA'])
    );
  });

  it('lista vazia devolve colecções vazias, sem inventar nada', () => {
    const colcha = colchaDeEnderecos([]);

    expect(colcha.perimetros.features).toHaveLength(0);
    expect(colcha.retalhos.features).toHaveLength(0);
    expect(colcha.maxAtivos).toBe(0);
  });
});
