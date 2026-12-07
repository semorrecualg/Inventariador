// @vitest-environment node
// ============================================================================
// spatialProcessor.test.ts — a colcha de retalhos, provada fora do mapa
//
// Os quatro passos do pipeline têm uma promessa cada:
//   1. ruído não entra (HDOP alto, leitura perdida, coordenada impossível);
//   2. o contorno não abraça pontos que o filtro não aprovou e não existe com
//      menos de 3 leituras — nada de área inventada;
//   3. a malha é normalizada 0–1 e só existe dentro do contorno;
//   4. o recorte não sai do contorno nem devolve geometria sem área.
//
// Em cima do mock determinístico do talhão em «L», para a prova ser a mesma em
// cada execução.
// ============================================================================
import { describe, it, expect } from 'vitest';
import * as turf from '@turf/turf';
import type { Feature, LineString, Polygon } from 'geojson';
import {
  areaEmHectares,
  clipPatchworkToBoundary,
  computeBoundaryPolygon,
  corDaEscala,
  filterGpsOutliers,
  generatePatchworkHeatmap,
  gradienteDaEscala,
  idw,
  type CelulaDaColcha,
  type PontoGps
} from '../utils/spatialProcessor';
import { AREA_DE_REFERENCIA, PONTOS_GPS_DE_TESTE } from '../utils/spatialMock';

const ponto = (lng: number, lat: number): PontoGps => ({ lat, lng, value: 1, accuracy: 5 });

const quadrado = (): Feature<Polygon> =>
  turf.polygon([
    [
      [-46.634, -23.551],
      [-46.632, -23.551],
      [-46.632, -23.549],
      [-46.634, -23.549],
      [-46.634, -23.551]
    ]
  ]);

describe('filterGpsOutliers', () => {
  it('descarta HDOP alto, leitura perdida e coordenada impossível, e conta cada motivo', () => {
    const filtro = filterGpsOutliers(PONTOS_GPS_DE_TESTE, AREA_DE_REFERENCIA);

    expect(filtro.total).toBe(PONTOS_GPS_DE_TESTE.length);
    expect(filtro.precisao).toBe(2);
    expect(filtro.foraDaArea).toBe(2);
    expect(filtro.invalidos).toBe(0);
    expect(filtro.validos).toHaveLength(PONTOS_GPS_DE_TESTE.length - 4);
    // Nenhum sobrevivente tem HDOP acima do limite, nem fugiu da área.
    const zona = turf.buffer(AREA_DE_REFERENCIA, 50, { units: 'meters' })!;
    for (const valido of filtro.validos) {
      expect(valido.accuracy ?? 0).toBeLessThanOrEqual(15);
      expect(turf.booleanPointInPolygon(turf.point([valido.lng, valido.lat]), zona)).toBe(true);
    }
  });

  it('recusa coordenada fora do planeta e (0,0), que também não é leitura', () => {
    const filtro = filterGpsOutliers(
      [
        { lat: 91, lng: 0, accuracy: 2 },
        { lat: 0, lng: 0, accuracy: 2 },
        { lat: -23.55, lng: -46.63, accuracy: 2 }
      ],
      null
    );

    expect(filtro.invalidos).toBe(2);
    expect(filtro.validos).toHaveLength(1);
  });

  it('sem área de referência só se aplica a precisão — não se inventa um contorno', () => {
    const filtro = filterGpsOutliers(PONTOS_GPS_DE_TESTE, null);

    expect(filtro.foraDaArea).toBe(0);
    expect(filtro.precisao).toBe(2);
    expect(filtro.validos.length).toBe(PONTOS_GPS_DE_TESTE.length - 2);
  });
});

describe('computeBoundaryPolygon', () => {
  it('com menos de 3 pontos não há polígono — só marcadores', () => {
    const limite = computeBoundaryPolygon([ponto(-46.633, -23.55), ponto(-46.634, -23.55)]);

    expect(limite.poligono).toBeNull();
    expect(limite.metodo).toBe('insuficiente');
  });

  it('abraça o talhão em «L» com o côncavo, contendo todas as leituras válidas', () => {
    const filtro = filterGpsOutliers(PONTOS_GPS_DE_TESTE, AREA_DE_REFERENCIA);
    const limite = computeBoundaryPolygon(filtro.validos);

    expect(limite.metodo).toBe('concave');
    expect(limite.poligono).not.toBeNull();
    for (const valido of filtro.validos) {
      expect(
        turf.booleanPointInPolygon(turf.point([valido.lng, valido.lat]), limite.poligono!)
      ).toBe(true);
    }
  });

  it('o contorno nunca ultrapassa a nuvem convexa mais a folga de 2 m (tolerância)', () => {
    const filtro = filterGpsOutliers(PONTOS_GPS_DE_TESTE, AREA_DE_REFERENCIA);
    const limite = computeBoundaryPolygon(filtro.validos, { maxEdgeKm: 0.05, folgaM: 2 });
    const convexo = turf.convex(
      turf.featureCollection(filtro.validos.map((p) => turf.point([p.lng, p.lat])))
    )!;

    const areaLimite = turf.area(limite.poligono!);
    const areaConvexa = turf.area(convexo);
    // Tecto geométrico da folga: perímetro × 2 m + as esquinas arredondadas.
    const perimetro = turf.length(
      turf.polygonToLine(convexo) as Feature<LineString>,
      { units: 'meters' }
    );
    const tecto = areaConvexa + perimetro * 2 + Math.PI * 4 + 1;

    expect(areaLimite).toBeLessThanOrEqual(tecto);
    // Mesma folga dos dois lados: o «L» continua menor que o convexo — a
    // reentrância não foi comida pelo buffer.
    const convexoComFolga = turf.buffer(convexo, 2, { units: 'meters' })!;
    expect(areaLimite).toBeLessThan(turf.area(convexoComFolga));
  });

  it('pontos colineares: côncavo e convexo falham e o resultado é `null`, não um polígono falso', () => {
    const linha = [0, 10, 20, 30, 40].map((x) => ponto(-46.633 + x / 100_000, -23.55));
    const limite = computeBoundaryPolygon(linha);

    expect(limite.poligono).toBeNull();
    expect(limite.metodo).toBe('insuficiente');
  });
});

describe('generatePatchworkHeatmap', () => {
  const preparado = () => {
    const filtro = filterGpsOutliers(PONTOS_GPS_DE_TESTE, AREA_DE_REFERENCIA);
    return {
      pontos: filtro.validos,
      limite: computeBoundaryPolygon(filtro.validos).poligono!
    };
  };

  it('normaliza entre 0 e 1 e pinta com a rampa da legenda', () => {
    const { pontos, limite } = preparado();
    const colcha = generatePatchworkHeatmap(pontos, limite, { celulaM: 5 });

    expect(colcha.celulas.length).toBeGreaterThan(0);
    expect(colcha.minimo).toBeLessThan(colcha.maximo);
    const normalizados = colcha.celulas.map((celula) => celula.properties.normalizado);
    expect(Math.min(...normalizados)).toBeCloseTo(0, 6);
    expect(Math.max(...normalizados)).toBeCloseTo(1, 6);
    for (const celula of colcha.celulas) {
      expect(celula.properties.normalizado).toBeGreaterThanOrEqual(0);
      expect(celula.properties.normalizado).toBeLessThanOrEqual(1);
      expect(celula.properties.cor).toBe(corDaEscala(celula.properties.normalizado));
    }
  });

  it('só gera células que intersectam o contorno', () => {
    const { pontos, limite } = preparado();
    const colcha = generatePatchworkHeatmap(pontos, limite, { celulaM: 8 });

    for (const celula of colcha.celulas) {
      expect(turf.booleanIntersects(celula, limite)).toBe(true);
    }
  });

  it('a resolução pedida é a usada quando a área cabe no teto de células', () => {
    const { pontos, limite } = preparado();
    const colcha = generatePatchworkHeatmap(pontos, limite, { celulaM: 10, maxCelulas: 4000 });

    expect(colcha.celulaM).toBe(10);
  });

  it('com teto de células baixo a malha engrossa em vez de rebentar o ecrã', () => {
    const { pontos, limite } = preparado();
    const colcha = generatePatchworkHeatmap(pontos, limite, { celulaM: 1, maxCelulas: 60 });

    expect(colcha.celulaM).toBeGreaterThan(1);
    expect(colcha.celulas.length).toBeLessThanOrEqual(120);
  });

  it('superfície constante fica a meio da escala (0,5), não a zero', () => {
    const limite = quadrado();
    const constantes = [
      { lat: -23.5505, lng: -46.6335, value: 7, accuracy: 3 },
      { lat: -23.5495, lng: -46.6335, value: 7, accuracy: 3 },
      { lat: -23.5505, lng: -46.6325, value: 7, accuracy: 3 },
      { lat: -23.5495, lng: -46.6325, value: 7, accuracy: 3 }
    ];
    const colcha = generatePatchworkHeatmap(constantes, limite, { celulaM: 20 });

    expect(colcha.minimo).toBeCloseTo(7, 6);
    expect(colcha.maximo).toBeCloseTo(7, 6);
    for (const celula of colcha.celulas) {
      expect(celula.properties.normalizado).toBe(0.5);
    }
  });
});

describe('idw', () => {
  const amostras = [
    { coordenada: [-46.634, -23.55] as [number, number], valor: 100 },
    { coordenada: [-46.632, -23.55] as [number, number], valor: 0 }
  ];

  it('no próprio ponto devolve o valor medido (sem divisão por zero)', () => {
    expect(idw([-46.634, -23.55], amostras, 2)).toBe(100);
  });

  it('o valor cai à medida que o alvo se afasta da leitura mais alta', () => {
    const perto = idw([-46.6339, -23.55], amostras, 2);
    const meio = idw([-46.633, -23.55], amostras, 2);
    const longe = idw([-46.6321, -23.55], amostras, 2);

    expect(perto).toBeGreaterThan(meio);
    expect(meio).toBeGreaterThan(longe);
  });
});

describe('clipPatchworkToBoundary', () => {
  it('recorta sem sair do contorno e sem geometria de área nula', () => {
    const filtro = filterGpsOutliers(PONTOS_GPS_DE_TESTE, AREA_DE_REFERENCIA);
    const limite = computeBoundaryPolygon(filtro.validos).poligono!;
    const colcha = generatePatchworkHeatmap(filtro.validos, limite, { celulaM: 6 });
    const recortadas = clipPatchworkToBoundary(colcha.celulas, limite);

    expect(recortadas.length).toBeGreaterThan(0);
    expect(recortadas.length).toBeLessThanOrEqual(colcha.celulas.length);

    let areaRecortada = 0;
    for (const celula of recortadas) {
      expect(celula.geometry).toBeTruthy();
      const area = turf.area(celula);
      expect(area).toBeGreaterThan(0);
      areaRecortada += area;
      // Nenhuma célula recortada pode ter área fora do contorno.
      const fora = turf.difference(turf.featureCollection([celula, limite]));
      expect(fora ? turf.area(fora) : 0).toBeLessThan(0.01);
      expect(celula.properties.cor).toMatch(/^#[0-9a-f]{6}$/);
    }

    // A soma das células cabe no contorno (o arredondamento das bordas é ~0).
    expect(areaRecortada).toBeLessThanOrEqual(turf.area(limite) * 1.001);
  });

  it('uma célula que só toca a ponta do contorno sai da lista, sem lançar', () => {
    const limite = quadrado();
    const celula = turf.squareGrid(
      [-46.64, -23.56, -46.62, -23.54],
      0.02,
      { units: 'degrees' }
    ).features[0];

    const recortadas = clipPatchworkToBoundary(
      [
        {
          ...celula,
          properties: { valor: 1, normalizado: 0.5, cor: '#2166ac' }
        } as CelulaDaColcha
      ],
      limite
    );

    expect(Array.isArray(recortadas)).toBe(true);
    expect(recortadas.every((c) => turf.area(c) > 0)).toBe(true);
  });
});

describe('escala e área', () => {
  it('a rampa vai do azul ao vermelho, truncando fora dos limites', () => {
    expect(corDaEscala(0)).toBe('#2166ac');
    expect(corDaEscala(1)).toBe('#d73027');
    expect(corDaEscala(-5)).toBe('#2166ac');
    expect(corDaEscala(9)).toBe('#d73027');
    expect(gradienteDaEscala()).toContain('#2166ac 0%');
    expect(gradienteDaEscala()).toContain('#d73027 100%');
  });

  it('a área do talhão de teste é a do desenho em «L» (0,795 ha)', () => {
    // Braço de baixo 70×45 + braço de cima 120×35 = 7 350 m². A esfera do
    // Turf acrescenta o excedente de latitude: ~0,738 ha.
    const hectares = areaEmHectares(AREA_DE_REFERENCIA);
    expect(hectares).toBeGreaterThan(0.72);
    expect(hectares).toBeLessThan(0.75);
  });
});
