/**
 * PROCESSADOR ESPACIAL — a colcha de retalhos a partir das leituras de campo
 * ============================================================================
 * Transforma uma lista de leituras GPS (`{ lat, lng, value, accuracy }`) na
 * imagem que o auditor precisa: o contorno real do talhão, uma malha contínua
 * interpolada por IDW e o recorte dessa malha pelo contorno.
 *
 * A regra é uma só, fora do React e testável:
 *   1. `filterGpsOutliers` — descarta leitura imprecisa (HDOP > 15 m, ajustável)
 *      e leitura absurdamente fora da área de referência (> 50 m de folga).
 *   2. `computeBoundaryPolygon` — abraça os pontos externos com `turf.concave`
 *      e cai para `turf.convex` quando o côncavo não existe (dispersão,
 *      colinearidade). Devolve `null` com menos de 3 pontos: nada se inventa.
 *   3. `generatePatchworkHeatmap` — malha quadrada sobre a bounding box, só as
 *      células que intersectam o contorno, valor por IDW (p = 2) e
 *      normalização 0–1 com a rampa azul → verde → amarelo → vermelho.
 *   4. `clipPatchworkToBoundary` — `turf.intersect` de cada célula com o
 *      contorno, para a borda da colcha coincidir com o desenho levantado.
 *
 * Nada aqui lê a base, o mapa ou a rede: entram coordenadas, saem GeoJSONs. É
 * o que permite correr o pipeline num teste e prender os limites de tolerância.
 */
import * as turf from '@turf/turf';
import type { Feature, FeatureCollection, MultiPolygon, Polygon } from 'geojson';

/** Leitura GPS crua do campo. `value` é o que a colcha pinta. */
export interface PontoGps {
  lat: number;
  lng: number;
  /** Valor medido no ponto (produtividade, contagem, valor do ativo…). */
  value?: number;
  /** Precisão horizontal em metros (HDOP). Ausente = não declarada. */
  accuracy?: number;
  timestamp?: string;
  /**
   * Endereço da leitura (`_localMaster` → endereço → …). É o que agrupa as
   * leituras em colchas H3 distintas; ausente = leitura sem endereço.
   */
  endereco?: string;
}

/** Limites padrão do pipeline, expostos para o ecrã poder mostrá-los. */
export const PADROES_DO_PROCESSADOR = {
  /** HDOP acima disto é ruído (m). */
  accuracyMaximaM: 15,
  /** Folga em volta da área de referência para recusar pontos perdidos (m). */
  toleranciaDaAreaM: 50,
  /** Aresta máxima do côncavo (km) — o «abraço» do contorno. */
  maxEdgeKm: 0.05,
  /** Folga do contorno para os pontos da borda não ficarem cortados (m). */
  folgaDoLimiteM: 2,
  /** Lado da célula da colcha (m). */
  celulaM: 5,
  /** Expoente do IDW: 2 é o inverso do quadrado da distância. */
  potencia: 2,
  /** Teto de células — acima disto a malha engrossa em vez de travar o ecrã. */
  maxCelulas: 4000
} as const;

const COORDENADA = (ponto: PontoGps): [number, number] => [ponto.lng, ponto.lat];

const valorDoPonto = (ponto: PontoGps): number =>
  Number.isFinite(Number(ponto.value)) ? Number(ponto.value) : 1;

/** Leitura utilizável: coordenada finita e dentro do planeta. */
const pontoValido = (ponto: PontoGps): boolean =>
  Number.isFinite(ponto.lat) &&
  Number.isFinite(ponto.lng) &&
  Math.abs(ponto.lat) <= 90 &&
  Math.abs(ponto.lng) <= 180 &&
  !(ponto.lat === 0 && ponto.lng === 0);

// ----------------------------------------------------------------------------
// 1. Sanitização
// ----------------------------------------------------------------------------

export interface OpcoesDeFiltro {
  accuracyMaximaM?: number;
  toleranciaDaAreaM?: number;
}

export interface PontosFiltrados {
  validos: PontoGps[];
  /** Descartados por HDOP acima do limite. */
  precisao: number;
  /** Descartados por estarem fora da área de referência + tolerância. */
  foraDaArea: number;
  /** Descartados por coordenada impossível. */
  invalidos: number;
  total: number;
}

/**
 * Descarta ruído de GPS sem inventar posições.
 *
 * Sem área de referência só se aplica o filtro de precisão e de coordenada —
 * não há como saber o que está «fora do talhão» sem um contorno.
 */
export const filterGpsOutliers = (
  pontos: PontoGps[],
  referencia?: Feature<Polygon> | null,
  opcoes: OpcoesDeFiltro = {}
): PontosFiltrados => {
  const accuracyMaximaM = opcoes.accuracyMaximaM ?? PADROES_DO_PROCESSADOR.accuracyMaximaM;
  const toleranciaDaAreaM = opcoes.toleranciaDaAreaM ?? PADROES_DO_PROCESSADOR.toleranciaDaAreaM;

  const zona = referencia
    ? turf.buffer(referencia, toleranciaDaAreaM, { units: 'meters' })
    : null;

  const filtrados: PontosFiltrados = {
    validos: [],
    precisao: 0,
    foraDaArea: 0,
    invalidos: 0,
    total: pontos.length
  };

  for (const ponto of pontos) {
    if (!pontoValido(ponto)) {
      filtrados.invalidos += 1;
      continue;
    }
    // Precisão ausente não é precisão má: a leitura antiga não declarava HDOP.
    const accuracy = Number(ponto.accuracy);
    if (Number.isFinite(accuracy) && accuracy > accuracyMaximaM) {
      filtrados.precisao += 1;
      continue;
    }
    if (zona && !turf.booleanPointInPolygon(turf.point(COORDENADA(ponto)), zona)) {
      filtrados.foraDaArea += 1;
      continue;
    }
    filtrados.validos.push(ponto);
  }

  return filtrados;
};

// ----------------------------------------------------------------------------
// 2. Contorno pelos pontos externos
// ----------------------------------------------------------------------------

export interface OpcoesDoLimite {
  maxEdgeKm?: number;
  folgaM?: number;
}

export interface LimiteCalculado {
  /** `null` com menos de 3 pontos válidos: só há marcadores para desenhar. */
  poligono: Feature<Polygon> | null;
  /** Método que produziu o contorno (ou o motivo de não haver). */
  metodo: 'concave' | 'convex' | 'insuficiente';
}

/**
 * Polígono delimitador dos pontos mais externos.
 *
 * Côncavo primeiro (abraça reentrâncias); convexo quando o côncavo não existe —
 * `turf.concave` devolve `null` com pontos colineares, muito dispersos ou já
 * dentro do `maxEdge`. Sem nenhum dos dois, o resultado é `null`; o chamador
 * desenha os marcadores e diz que a área ainda não está fechada.
 */
export const computeBoundaryPolygon = (
  pontos: PontoGps[],
  opcoes: OpcoesDoLimite = {}
): LimiteCalculado => {
  const maxEdge = opcoes.maxEdgeKm ?? PADROES_DO_PROCESSADOR.maxEdgeKm;
  const folgaM = opcoes.folgaM ?? PADROES_DO_PROCESSADOR.folgaDoLimiteM;

  const validos = pontos.filter(pontoValido);
  if (validos.length < 3) return { poligono: null, metodo: 'insuficiente' };

  const colecao = turf.featureCollection(validos.map((ponto) => turf.point(COORDENADA(ponto))));

  let bruto: Feature<Polygon | MultiPolygon> | null = null;
  let metodo: LimiteCalculado['metodo'] = 'concave';
  try {
    bruto = turf.concave(colecao, { maxEdge, units: 'kilometers' });
  } catch {
    bruto = null;
  }
  if (!bruto) {
    metodo = 'convex';
    try {
      bruto = turf.convex(colecao);
    } catch {
      bruto = null;
    }
  }
  if (!bruto) return { poligono: null, metodo: 'insuficiente' };

  const comFolga = turf.buffer(bruto, folgaM, { units: 'meters' });
  const poligono = (comFolga ?? bruto) as Feature<Polygon>;
  if (!poligono?.geometry || turf.area(poligono) <= 0) {
    return { poligono: null, metodo: 'insuficiente' };
  }
  return { poligono, metodo };
};

// ----------------------------------------------------------------------------
// 3. Colcha de retalhos (malha + IDW)
// ----------------------------------------------------------------------------

/** Propriedades que cada célula leva ao GeoJSON do mapa. */
export interface PropriedadesDaCelula {
  valor: number;
  normalizado: number;
  cor: string;
}

export type CelulaDaColcha = Feature<Polygon | MultiPolygon, PropriedadesDaCelula>;

export interface OpcoesDaColcha {
  celulaM?: number;
  potencia?: number;
  maxCelulas?: number;
}

export interface ColchaDeRetalhos {
  celulas: CelulaDaColcha[];
  minimo: number;
  maximo: number;
  /** Lado efetivamente usado: a malha engrossa em vez de rebentar o ecrã. */
  celulaM: number;
  /** Células avaliadas antes do recorte (as que intersectam o contorno). */
  celulasNaMalha: number;
}

/**
 * Cores da escala normalizada: azul (frio) → verde → amarelo → vermelho (quente).
 * A mesma função serve as células e a legenda do cartão — uma rampa só.
 */
export const ESCALA_DE_COR: ReadonlyArray<{ posicao: number; cor: [number, number, number] }> = [
  { posicao: 0, cor: [33, 102, 172] },
  { posicao: 0.4, cor: [26, 152, 80] },
  { posicao: 0.7, cor: [254, 224, 139] },
  { posicao: 1, cor: [215, 48, 39] }
];

const paraHex = (c: [number, number, number]): string =>
  `#${c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;

/** Cor da rampa para um valor normalizado (fora dos limites é truncado). */
export const corDaEscala = (normalizado: number): string => {
  const n = Number.isFinite(normalizado) ? Math.min(1, Math.max(0, normalizado)) : 0;
  for (let i = 1; i < ESCALA_DE_COR.length; i += 1) {
    const anterior = ESCALA_DE_COR[i - 1];
    const seguinte = ESCALA_DE_COR[i];
    if (n <= seguinte.posicao) {
      const t = (n - anterior.posicao) / (seguinte.posicao - anterior.posicao || 1);
      const mistura = anterior.cor.map((v, k) => v + (seguinte.cor[k] - v) * t) as [
        number,
        number,
        number
      ];
      return paraHex(mistura);
    }
  }
  return paraHex(ESCALA_DE_COR[ESCALA_DE_COR.length - 1].cor);
};

/** Gradiente CSS da legenda, gerado da mesma escala (nunca divergem). */
export const gradienteDaEscala = (): string =>
  `linear-gradient(90deg, ${ESCALA_DE_COR.map(
    (parada) => `${paraHex(parada.cor)} ${(parada.posicao * 100).toFixed(0)}%`
  ).join(', ')})`;

/** Distância em metros entre duas coordenadas `[lng, lat]`. */
const distanciaM = (a: [number, number], b: [number, number]): number =>
  turf.distance(turf.point(a), turf.point(b), { units: 'meters' });

/**
 * IDW — inverso da distância elevado a `p`.
 *
 * Um ponto a menos de meio metro manda no valor da célula (evita a divisão por
 * zero e a média de pontos coincidentes): duas leituras no mesmo sítio não
 * podem virar uma vizinhança infinita.
 */
export const idw = (
  alvo: [number, number],
  pontos: Array<{ coordenada: [number, number]; valor: number }>,
  potencia: number = PADROES_DO_PROCESSADOR.potencia
): number => {
  let somaPesos = 0;
  let somaValores = 0;
  for (const ponto of pontos) {
    const distancia = distanciaM(alvo, ponto.coordenada);
    if (distancia < 0.5) return ponto.valor;
    const peso = 1 / Math.pow(distancia, potencia);
    somaPesos += peso;
    somaValores += peso * ponto.valor;
  }
  return somaPesos > 0 ? somaValores / somaPesos : 0;
};

/**
 * Malha interpolada dentro do contorno.
 *
 * A malha nasce na bounding box do polígono e só as células que o intersectam
 * são avaliadas. Se o contorno for grande para a resolução pedida, o lado da
 * célula cresce até caber em `maxCelulas` — o cartão diz o lado usado, não
 * finge a resolução que não desenhou.
 */
export const generatePatchworkHeatmap = (
  pontos: PontoGps[],
  limite: Feature<Polygon>,
  opcoes: OpcoesDaColcha = {}
): ColchaDeRetalhos => {
  const potencia = opcoes.potencia ?? PADROES_DO_PROCESSADOR.potencia;
  const maxCelulas = opcoes.maxCelulas ?? PADROES_DO_PROCESSADOR.maxCelulas;
  const pedido = opcoes.celulaM ?? PADROES_DO_PROCESSADOR.celulaM;

  const amostras = pontos
    .filter(pontoValido)
    .map((ponto) => ({ coordenada: COORDENADA(ponto), valor: valorDoPonto(ponto) }));
  if (amostras.length === 0) {
    return { celulas: [], minimo: 0, maximo: 0, celulaM: pedido, celulasNaMalha: 0 };
  }

  const [minLng, minLat, maxLng, maxLat] = turf.bbox(limite);
  // Lado em graus equivalente a 1 m no centro da área (só para estimar a grelha).
  const latMedia = (minLat + maxLat) / 2;
  const metrosPorGrauLng = 111_320 * Math.cos((latMedia * Math.PI) / 180);
  const metrosPorGrauLat = 110_540;
  const larguraM = Math.abs(maxLng - minLng) * metrosPorGrauLng;
  const alturaM = Math.abs(maxLat - minLat) * metrosPorGrauLat;
  const areaCaixaM = Math.max(1, larguraM * alturaM);

  let celulaM = Math.max(0.5, pedido);
  const celulasEstimadas = areaCaixaM / (celulaM * celulaM);
  if (celulasEstimadas > maxCelulas) {
    celulaM = Math.sqrt(areaCaixaM / maxCelulas);
  }

  const grade = turf.squareGrid([minLng, minLat, maxLng, maxLat], celulaM / 1000, {
    units: 'kilometers'
  });

  const brutas: Array<{ feature: CelulaDaColcha; valor: number; centro: [number, number] }> = [];
  for (const celula of grade.features) {
    const geometria = celula.geometry;
    if (!geometria) continue;
    if (!turf.booleanIntersects(celula, limite)) continue;
    const centro = turf.centroid(celula).geometry.coordinates as [number, number];
    const valor = idw(centro, amostras, potencia);
    brutas.push({
      feature: celula as CelulaDaColcha,
      valor,
      centro
    });
  }

  if (brutas.length === 0) {
    return { celulas: [], minimo: 0, maximo: 0, celulaM, celulasNaMalha: 0 };
  }

  const valores = brutas.map((bruta) => bruta.valor);
  const minimo = Math.min(...valores);
  const maximo = Math.max(...valores);
  const intervalo = maximo - minimo;

  const celulas = brutas.map((bruta) => {
    // Superfície constante (todas as leituras iguais): meio da escala, não zero
    // — zero pintaria a área toda a azul como se fosse o mínimo medido.
    const normalizado = intervalo > 1e-9 ? (bruta.valor - minimo) / intervalo : 0.5;
    return {
      ...bruta.feature,
      properties: {
        valor: bruta.valor,
        normalizado,
        cor: corDaEscala(normalizado)
      }
    } as CelulaDaColcha;
  });

  return { celulas, minimo, maximo, celulaM, celulasNaMalha: brutas.length };
};

// ----------------------------------------------------------------------------
// 4. Recorte pelo contorno
// ----------------------------------------------------------------------------

/**
 * Recorta cada célula pelo contorno real.
 *
 * `turf.intersect` pode devolver `null` (célula que só toca a linha) ou um
 * MultiPolygon (célula que entra por duas bocas do contorno): os dois casos são
 * normais e não são erro topológico — as células sem área útil saem da lista.
 */
export const clipPatchworkToBoundary = (
  celulas: CelulaDaColcha[],
  limite: Feature<Polygon>
): CelulaDaColcha[] => {
  const recortadas: CelulaDaColcha[] = [];
  for (const celula of celulas) {
    let recorte: Feature<Polygon | MultiPolygon> | null = null;
    try {
      recorte = turf.intersect(turf.featureCollection([celula, limite]));
    } catch {
      recorte = null;
    }
    if (!recorte?.geometry) continue;
    if (turf.area(recorte) <= 0) continue;
    recortadas.push({
      type: 'Feature',
      geometry: recorte.geometry,
      properties: celula.properties
    });
  }
  return recortadas;
};

/** Área do contorno em hectares (o cartão mostra ha e m²). */
export const areaEmHectares = (poligono: Feature<Polygon>): number => {
  const area = turf.area(poligono);
  return Number.isFinite(area) ? area / 10_000 : 0;
};

/** Coleção pronta para `map.getSource(...).setData(...)`. */
export const colecaoDeCelulas = (celulas: CelulaDaColcha[]): FeatureCollection<
  Polygon | MultiPolygon,
  PropriedadesDaCelula
> => turf.featureCollection(celulas);
