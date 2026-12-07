/**
 * DADOS GEOGRÁFICOS DE TESTE — talhão em «L» e leituras com ruído
 * ============================================================================
 * O cartão da colcha de retalhos precisa de um levantamento com a forma que o
 * campo tem de verdade: reentrâncias, leitura imprecisa e leitura perdida. Este
 * ficheiro gera um talhão em «L» (120 m × 80 m com um canto recortado), ~50
 * leituras válidas a contornar e a preencher a área, e quatro leituras que o
 * `filterGpsOutliers` tem de descartar:
 *
 *   - 2 lidas com HDOP 33–40 m (ruído de GPS dentro da área);
 *   - 2 lidas a mais de 1 km da área (leitura perdida, outro lugar).
 *
 * Tudo é determinístico — mesma lista em cada arranque e em cada teste: não há
 * `Math.random()` nem `Date.now()`, para o cartão e os testes verem o mesmo
 * desenho.
 */
import * as turf from '@turf/turf';
import type { Feature, Polygon } from 'geojson';
import type { PontoGps } from './spatialProcessor';

/** Canto sudoeste da área de referência (São Paulo, sem dado de cliente). */
const BASE = { lat: -23.5505, lng: -46.6333 };

const METROS_POR_GRAU_LAT = 110_540;
const METROS_POR_GRAU_LNG = 111_320 * Math.cos((BASE.lat * Math.PI) / 180);

/** Deslocamento local em metros → coordenada geográfica. */
const geo = (x: number, y: number): { lat: number; lng: number } => ({
  lat: BASE.lat + y / METROS_POR_GRAU_LAT,
  lng: BASE.lng + x / METROS_POR_GRAU_LNG
});

/** Anel do talhão em metros, no sentido horário, começando no canto SO. */
const ANEL_DO_TALHAO: Array<[number, number]> = [
  [0, 0],
  [70, 0],
  [70, 45],
  [120, 45],
  [120, 80],
  [0, 80],
  [0, 0]
];

/** Perímetro planejado (o que o cartão desenha a tracejado). */
export const AREA_DE_REFERENCIA: Feature<Polygon> = turf.polygon([
  ANEL_DO_TALHAO.map(([x, y]) => {
    const { lng, lat } = geo(x, y);
    return [lng, lat];
  })
]);

/** Valor medido no ponto — uma superfície suave, sem aleatoriedade. */
const valorEm = (x: number, y: number): number =>
  Math.round((40 + 0.35 * x - 0.25 * y + 6 * Math.sin(x / 25)) * 100) / 100;

const leritura = (
  x: number,
  y: number,
  indice: number,
  accuracy = 4 + (indice % 4)
): PontoGps => {
  const { lat, lng } = geo(x, y);
  return {
    lat,
    lng,
    value: valorEm(x, y),
    accuracy,
    timestamp: new Date(Date.UTC(2026, 0, 10, 11, 0, 0) + indice * 45_000).toISOString()
  };
};

/** Pontos ao longo de cada aresta do anel, a cada ~10 m. */
const pontosDoPerimetro = (): PontoGps[] => {
  const pontos: PontoGps[] = [];
  let indice = 0;
  for (let i = 0; i < ANEL_DO_TALHAO.length - 1; i += 1) {
    const [x1, y1] = ANEL_DO_TALHAO[i];
    const [x2, y2] = ANEL_DO_TALHAO[i + 1];
    const comprimento = Math.hypot(x2 - x1, y2 - y1);
    const passos = Math.max(1, Math.round(comprimento / 10));
    for (let passo = 0; passo < passos; passo += 1) {
      const t = passo / passos;
      pontos.push(leritura(x1 + (x2 - x1) * t, y1 + (y2 - y1) * t, indice));
      indice += 1;
    }
  }
  return pontos;
};

/**
 * Pontos interiores: braço de baixo (x ≤ 70, y ≤ 45) e braço de cima
 * (x ≤ 120, 45 < y ≤ 80) — é esta separação que dá ao côncavo a reentrância.
 */
const pontosInteriores = (inicio: number): PontoGps[] => {
  const pontos: PontoGps[] = [];
  let indice = inicio;
  for (let x = 10; x < 70; x += 20) {
    for (let y = 10; y < 45; y += 20) {
      pontos.push(leritura(x, y, indice));
      indice += 1;
    }
  }
  for (let x = 10; x < 115; x += 20) {
    for (let y = 55; y < 80; y += 20) {
      pontos.push(leritura(x, y, indice));
      indice += 1;
    }
  }
  return pontos;
};

/** Leituras que o filtro tem de descartar (ruído dentro e leitura perdida). */
const pontosDeRuido = (inicio: number): PontoGps[] => [
  // HDOP alto dentro da área: o desenho da colcha não pode puxar por elas.
  leritura(32, 22, inicio, 33),
  leritura(95, 62, inicio + 1, 40),
  // Leituras perdidas (> 1 km): recusadas pela tolerância da área.
  { ...leritura(24, 30, inicio + 2), lat: BASE.lat + 0.01, lng: BASE.lng + 0.01 },
  { ...leritura(48, 12, inicio + 3), lat: BASE.lat - 0.02, lng: BASE.lng - 0.02 }
];

/**
 * Levantamento completo de teste: ~52 leituras válidas em «L» e 4 de ruído.
 * A ordem é a de uma coleta: perímetro, interior, ruído no fim.
 */
export const PONTOS_GPS_DE_TESTE: PontoGps[] = (() => {
  const perimetro = pontosDoPerimetro();
  const interiores = pontosInteriores(perimetro.length);
  return [...perimetro, ...interiores, ...pontosDeRuido(perimetro.length + interiores.length)];
})();

/** Quantas leituras o cartão mostra antes de o utilizador «simular» as restantes. */
export const LEITURAS_INICIAIS = 18;

/** Quantas leituras cada toque em «Simular Leitura GPS» acrescenta. */
export const LEITURAS_POR_SIMULACAO = 6;
