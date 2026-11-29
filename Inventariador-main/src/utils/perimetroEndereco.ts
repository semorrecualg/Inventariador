/**
 * PERÍMETRO DO ENDEREÇO — a «pegada» que o mapa de calor desenha
 * ============================================================================
 * O inventário é feito por ENDEREÇO: os ativos de um mesmo local partilham a
 * posição GPS lida no campo, e é essa nuvem de pontos que define a área
 * ocupada. O mapa de calor por endereço precisa de um polígono — não de um
 * monte de pontos soltos — para que a «imagem» do perímetro exista mesmo com
 * poucas leituras.
 *
 * Regra única (uma vez, testável fora do React):
 *   1. 0 pontos  → sem perímetro (`null`); nada se inventa;
 *   2. ≥ 3 pontos → nuvem convexa (`turf.convex`) com folga métrica, para o
 *      desenho não colar nos pontos da borda;
 *   3. 1–2 pontos (ou nuvem degenerada, pontos colineares) → círculo em volta
 *      do centro com raio mínimo, para o endereço continuar a ter perímetro.
 *
 * Os pontos que aqui entram já passaram por `hasMapCoords`/`mapPointOf`
 * (`utils/assetGps`): sem leitura válida, sem proveniência sintética e sem
 * precisão acima do limite de descarte. Este módulo não valida coordenadas nem
 * inventa posições — só transforma pontos reais em área.
 */
import * as turf from '@turf/turf';
import type { Feature, Polygon } from 'geojson';

export interface PontoDoEndereco {
  lat: number;
  lng: number;
}

/** Folga do perímetro em volta da nuvem de pontos (m). */
export const FOLGA_DO_PERIMETRO_M = 10;

/**
 * Raio mínimo quando há menos de 3 leituras (m). Um único ponto ainda não é
 * uma área; 12 m é a ordem de grandeza de uma sala/box, não de um edifício.
 */
export const RAIO_MINIMO_DO_PERIMETRO_M = 12;

/** Turf fala `[lng, lat]`; o app fala `{ lat, lng }`. */
const coordenada = (ponto: PontoDoEndereco): [number, number] => [ponto.lng, ponto.lat];

/**
 * Centro da nuvem (centróide), ou `null` sem pontos. É o centro do círculo de
 * contingência e o ponto de partida para o zoom da vista.
 */
export const centroDoEndereco = (pontos: PontoDoEndereco[]): PontoDoEndereco | null => {
  if (pontos.length === 0) return null;

  const media = turf.centroid(
    turf.featureCollection(pontos.map((ponto) => turf.point(coordenada(ponto))))
  );
  const [lng, lat] = media.geometry.coordinates;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

  return { lat, lng };
};

/** Distância (m) do ponto mais afastado do centro — define o raio de contingência. */
const maiorDistanciaAoCentro = (
  pontos: PontoDoEndereco[],
  centro: PontoDoEndereco
): number =>
  pontos.reduce((maior, ponto) => {
    const distancia = turf.distance(
      turf.point(coordenada(centro)),
      turf.point(coordenada(ponto)),
      { units: 'meters' }
    );
    return Number.isFinite(distancia) ? Math.max(maior, distancia) : maior;
  }, 0);

/**
 * Polígono do perímetro do endereço, ou `null` quando não há um único ponto.
 *
 * Nunca devolve um polígono sem área válida: a nuvem convexa degenerada
 * (pontos colineares) cai para o círculo, e o círculo tem sempre o raio mínimo.
 */
export const perimetroDoEndereco = (
  pontos: PontoDoEndereco[]
): Feature<Polygon> | null => {
  const centro = centroDoEndereco(pontos);
  if (!centro) return null;

  if (pontos.length >= 3) {
    const nuvem = turf.convex(
      turf.featureCollection(pontos.map((ponto) => turf.point(coordenada(ponto))))
    );
    if (nuvem) {
      const comFolga = turf.buffer(nuvem, FOLGA_DO_PERIMETRO_M, { units: 'meters' });
      if (comFolga && comFolga.geometry) return comFolga as Feature<Polygon>;
    }
  }

  // `maiorDistanciaAoCentro` já é o raio que cobre o ponto mais afastado; a
  // folga acrescenta-se por fora, para o perímetro não cortar a leitura.
  const raio = Math.max(
    RAIO_MINIMO_DO_PERIMETRO_M,
    maiorDistanciaAoCentro(pontos, centro) + FOLGA_DO_PERIMETRO_M
  );
  return turf.circle(coordenada(centro), raio, {
    steps: 64,
    units: 'meters'
  }) as Feature<Polygon>;
};

/** Área do perímetro em m² (inteiro), para o resumo do endereço. */
export const areaDoPerimetroM2 = (poligono: Feature<Polygon>): number => {
  const area = turf.area(poligono);
  return Number.isFinite(area) ? Math.round(area) : 0;
};
