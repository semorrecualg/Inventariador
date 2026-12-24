/**
 * INVENTÁRIO POR ÁREA — perímetro, colcha hexagonal e micropontos
 * ============================================================================
 * Cada área do pátio (já nominada na base: «Área 1», «Setor B», «Pátio
 * Externo») recebe uma cor fixa e o seu próprio desenho. As leituras dos ativos
 * dessa área desenham o contorno físico real, a malha hexagonal recortada
 * dentro do contorno e os micropontos das fileiras.
 *
 * Regras, uma vez, fora do React e testáveis:
 *   1. `filtrarLeiturasDaArea` — descarta leitura com precisão acima de 15 m,
 *      coordenada impossível e salto cinemático acima de 15 m/s entre leituras
 *      consecutivas. Velocidade 0 m/s é válida: o operador parado bipa a
 *      fileira inteira sem se mexer.
 *   2. `perimetroDaArea` — exige 3 ativos válidos; tenta `turf.concave` com a
 *      aresta máxima pedida e cai para `turf.convex` quando o côncavo não
 *      existe (pontos colineares ou muito dispersos). Depois aplica a micro
 *      folga de 1,5 m para os micropontos das extremidades ficarem dentro do
 *      desenho.
 *   3. `colchaHexagonalDaArea` — malha hexagonal sobre a caixa do contorno e
 *      `turf.intersect` célula a célula, para a colcha encaixar exatamente
 *      dentro do polígono. Cada célula leva `areaColor` e `areaName`.
 *
 * Nada aqui lê a base, o mapa ou a rede: entram coordenadas, saem GeoJSONs.
 * Nenhum valor financeiro — a colcha pinta a área, não o valor.
 */
import * as turf from '@turf/turf';
import type { Feature, FeatureCollection, MultiPolygon, Point, Polygon } from 'geojson';
import { PRECISAO_MAXIMA_M } from './h3InventoryProcessor';

/** Área do pátio, já nominada na base local. */
export interface PredefinedArea {
  id: string;
  name: string;
}

/** Ativo lido no campo, preso à área selecionada no momento da leitura. */
export interface InventoriedAsset {
  id: string;
  /** Vínculo obrigatório com a área selecionada na leitura. */
  areaId: string;
  lat: number;
  lng: number;
  /** Precisão GNSS em metros. Ausente = não declarada. */
  accuracy: number;
  /** Instante da leitura em milissegundos. */
  timestamp: number;
}

/** Limites do pipeline, expostos para o ecrã poder mostrá-los. */
export const PADROES_DAS_AREAS = {
  /**
   * Precisão acima disto é ruído de GPS (m). É o MESMO limite da colcha H3
   * (`PRECISAO_MAXIMA_M`): com 15 m aqui e 20 m no aviso, o cartão dizia
   * «0 ativos» enquanto a faixa dizia «2 leituras fora» — dois limites a
   * descrever leituras diferentes do mesmo endereço.
   */
  precisaoMaximaM: PRECISAO_MAXIMA_M,
  /** Salto mais rápido do que isto entre leituras é erro de posição (m/s). */
  velocidadeMaximaMs: 15,
  /** Menos do que isto não fecha contorno (marcadores só). */
  minimoDeAtivos: 3,
  /** Aresta máxima do côncavo (km) — o «abraço» do contorno. */
  maxEdgeKm: 0.05,
  /** Passo do controlo -/+ no ecrã (km). */
  passoDoMaxEdgeKm: 0.005,
  /** Recorte mínimo e máximo do controlo -/+ (km). */
  maxEdgeMinimoKm: 0.01,
  maxEdgeMaximoKm: 0.2,
  /** Folga do contorno para os pontos das extremidades (1,5 m). */
  folgaDoLimiteKm: 0.0015,
  /** Raio do hexágono da colcha (6 m). */
  raioDoHexagonoKm: 0.006,
  /** Teto de células: acima disto a malha não é desenhada a esta escala. */
  maxCelulas: 2500
} as const;

/**
 * Cor única e determinística da área.
 *
 * O ângulo áureo (137,508°) espalha as matizes sem duas áreas vizinhas caírem
 * na mesma cor: `hash * 137.508` gira sempre o mesmo passo, então ids
 * parecidos não produzem cores parecidas.
 */
export function getUniqueAreaColor(areaId: string): string {
  let hash = 0;
  for (let i = 0; i < areaId.length; i++) {
    hash = areaId.charCodeAt(i) + ((hash << 5) - hash);
  }
  const hue = Math.abs(hash * 137.508) % 360;
  return `hsl(${hue.toFixed(0)}, 78%, 46%)`;
}

/** Aresta máxima do côncavo, presa aos limites do controlo `-/+`. */
export const ajustarMaxEdgeKm = (atualKm: number, passo: number): number => {
  const base = Number.isFinite(atualKm) ? atualKm : PADROES_DAS_AREAS.maxEdgeKm;
  const alvo = base + passo * PADROES_DAS_AREAS.passoDoMaxEdgeKm;
  const limitado = Math.min(PADROES_DAS_AREAS.maxEdgeMaximoKm, Math.max(PADROES_DAS_AREAS.maxEdgeMinimoKm, alvo));
  return Number(limitado.toFixed(3));
};

const coordenada = (ativo: InventoriedAsset): [number, number] => [ativo.lng, ativo.lat];

/** Leitura utilizável: coordenada finita e dentro do planeta. */
const pontoValido = (ativo: InventoriedAsset): boolean =>
  Number.isFinite(ativo.lat) &&
  Number.isFinite(ativo.lng) &&
  Math.abs(ativo.lat) <= 90 &&
  Math.abs(ativo.lng) <= 180 &&
  !(ativo.lat === 0 && ativo.lng === 0);

// ----------------------------------------------------------------------------
// 1. Ruído de GPS
// ----------------------------------------------------------------------------

export interface LeiturasFiltradas {
  validos: InventoriedAsset[];
  /** Fora por precisão declarada acima do limite. */
  imprecisos: number;
  /** Fora por coordenada impossível (NaN, fora do planeta, 0/0). */
  invalidos: number;
  /** Fora por salto cinemático entre leituras consecutivas. */
  saltos: number;
  total: number;
}

/**
 * Leituras que desenham a área, sem inventar posições.
 *
 * O salto cinemático é medido entre a leitura e a anterior ACEITA da mesma
 * área: um pico de GPS descartado não arrasta a leitura seguinte consigo. Sem
 * `timestamp` finito não há como medir velocidade, e a leitura fica — a falta
 * de relógio não é prova de erro de posição.
 */
export const filtrarLeiturasDaArea = (ativos: InventoriedAsset[]): LeiturasFiltradas => {
  const resultado: LeiturasFiltradas = {
    validos: [],
    imprecisos: 0,
    invalidos: 0,
    saltos: 0,
    total: ativos.length
  };

  const ordenados = [...ativos].sort(
    (a, b) => (Number(a.timestamp) || 0) - (Number(b.timestamp) || 0)
  );

  for (const ativo of ordenados) {
    if (!pontoValido(ativo)) {
      resultado.invalidos += 1;
      continue;
    }
    const precisao = Number(ativo.accuracy);
    if (Number.isFinite(precisao) && precisao > PADROES_DAS_AREAS.precisaoMaximaM) {
      resultado.imprecisos += 1;
      continue;
    }

    const anterior = resultado.validos[resultado.validos.length - 1];
    if (anterior && Number.isFinite(Number(ativo.timestamp)) && Number.isFinite(Number(anterior.timestamp))) {
      const segundos = Math.abs(Number(ativo.timestamp) - Number(anterior.timestamp)) / 1000;
      // Intervalo zero (duas leituras no mesmo instante) não é velocidade
      // infinita: o operador pode ter bipado dois ativos de uma vez.
      if (segundos > 0) {
        const metros = turf.distance(turf.point(coordenada(anterior)), turf.point(coordenada(ativo)), {
          units: 'meters'
        });
        if (metros / segundos > PADROES_DAS_AREAS.velocidadeMaximaMs) {
          resultado.saltos += 1;
          continue;
        }
      }
    }

    resultado.validos.push(ativo);
  }

  return resultado;
};

// ----------------------------------------------------------------------------
// 2. Perímetro real
// ----------------------------------------------------------------------------

export type MetodoDoPerimetro = 'concave' | 'convex' | 'insuficiente' | 'manual';

export interface PerimetroDaArea {
  /** `null` com menos de 3 ativos: só há micropontos para desenhar. */
  poligono: Feature<Polygon> | null;
  metodo: MetodoDoPerimetro;
  /** Rótulo da área no centro do contorno (`pointOnFeature`). */
  rotulo: Feature<Point> | null;
}

/**
 * Contorno físico desenhado pelos ativos das extremidades.
 *
 * Côncavo primeiro (abraça corredores e quinas); convexo quando o côncavo não
 * existe. Sem nenhum dos dois o resultado é `null` — o ecrã mostra os pontos e
 * diz que a área ainda não fechou, em vez de inventar um polígono.
 */
export const perimetroDaArea = (
  ativos: InventoriedAsset[],
  maxEdgeKm: number = PADROES_DAS_AREAS.maxEdgeKm
): PerimetroDaArea => {
  const validos = ativos.filter(pontoValido);
  if (validos.length < PADROES_DAS_AREAS.minimoDeAtivos) {
    return { poligono: null, metodo: 'insuficiente', rotulo: null };
  }

  const colecao = turf.featureCollection(validos.map((ativo) => turf.point(coordenada(ativo))));

  let bruto: Feature<Polygon | MultiPolygon> | null = null;
  let metodo: MetodoDoPerimetro = 'concave';
  try {
    bruto = turf.concave(colecao, { maxEdge: maxEdgeKm, units: 'kilometers' });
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
  if (!bruto) return { poligono: null, metodo: 'insuficiente', rotulo: null };

  let poligono: Feature<Polygon>;
  try {
    const comFolga = turf.buffer(bruto, PADROES_DAS_AREAS.folgaDoLimiteKm, { units: 'kilometers' });
    poligono = (comFolga ?? bruto) as Feature<Polygon>;
  } catch {
    poligono = bruto as Feature<Polygon>;
  }

  if (!poligono?.geometry || turf.area(poligono) <= 0) {
    return { poligono: null, metodo: 'insuficiente', rotulo: null };
  }

  return { poligono, metodo, rotulo: turf.pointOnFeature(poligono) };
};

// ----------------------------------------------------------------------------
// 2b. Área a partir do contorno marcado à mão
// ----------------------------------------------------------------------------

/**
 * Área desenhada pelos CANTOS marcados à mão (AddressSelector).
 *
 * O poligono entra pronto: não se calcula côncavo, não se aplica folga e não se
 * inventa forma a partir dos pontos. A colcha hexagonal é recortada DENTRO do
 * mesmo poligono, e a área em m² é a do desenho — assim a colcha, o contorno,
 * o cartão e o laudo mostram a mesma área do endereço.
 */
export const processarAreaComContorno = (
  area: PredefinedArea,
  poligono: Feature<Polygon>,
  ativos: InventoriedAsset[],
  opcoes: { raioKm?: number } = {}
): AreaProcessada => {
  // O contorno marcado à mão é a autoridade do endereço: quem chama já
  // classificou os ativos contra o polígono. Aqui só se recusa coordenada
  // impossível — a precisão acima de 20 m não tira um ativo do endereço nem
  // da colcha quando o auditor desenhou as paredes.
  const lista = Array.isArray(ativos) ? ativos : [];
  const validos = lista.filter(pontoValido);
  const filtro: LeiturasFiltradas = {
    validos,
    imprecisos: 0,
    invalidos: lista.length - validos.length,
    saltos: 0,
    total: lista.length
  };
  const colcha = colchaHexagonalDaArea(poligono, area, opcoes.raioKm);

  let areaM2 = 0;
  try {
    const medida = turf.area(poligono);
    areaM2 = Number.isFinite(medida) ? Math.round(medida) : 0;
  } catch {
    areaM2 = 0;
  }

  let rotulo: Feature<Point> | null = null;
  try {
    rotulo = turf.pointOnFeature(poligono);
  } catch {
    rotulo = null;
  }

  return {
    area,
    cor: getUniqueAreaColor(area.id),
    ativos: filtro.validos,
    filtro,
    poligono,
    rotulo,
    metodo: 'manual',
    celulas: colcha.celulas,
    areaM2
  };
};

// ----------------------------------------------------------------------------
// 3. Colcha hexagonal recortada
// ----------------------------------------------------------------------------

/** Propriedades que cada célula leva ao mapa. */
export interface PropriedadesDaCelulaDaArea {
  areaId: string;
  areaName: string;
  areaColor: string;
}

export type CelulaDaArea = Feature<Polygon | MultiPolygon, PropriedadesDaCelulaDaArea>;

export interface ColchaDaArea {
  celulas: CelulaDaArea[];
  /** Raio efetivamente usado: a malha engrossa em vez de travar o ecrã. */
  raioKm: number;
  /** `true` quando a malha foi engrossada para caber no teto de células. */
  engrossada: boolean;
}

/**
 * Colcha hexagonal dentro do contorno.
 *
 * A malha nasce na caixa do polígono, então a primeira e a última fila caem
 * fora dele: `turf.intersect` recorta cada célula e as que só tocam a linha
 * (ou não sobram com área) saem. Nenhuma célula atravessa a borda desenhada.
 */
export const colchaHexagonalDaArea = (
  perimetro: Feature<Polygon>,
  area: PredefinedArea,
  raioKm: number = PADROES_DAS_AREAS.raioDoHexagonoKm
): ColchaDaArea => {
  const cor = getUniqueAreaColor(area.id);
  const propriedades: PropriedadesDaCelulaDaArea = {
    areaId: area.id,
    areaName: area.name,
    areaColor: cor
  };

  const caixa = turf.bbox(perimetro);
  if (!caixa.every(Number.isFinite)) return { celulas: [], raioKm, engrossada: false };

  // O hexágono de lado `r` cabe numa caixa de ~2r: estima-se quantos caberiam
  // e engrossa-se o raio até caber no teto, em vez de gerar 50 mil células.
  const larguraKm = turf.distance(turf.point([caixa[0], caixa[1]]), turf.point([caixa[2], caixa[1]]), {
    units: 'kilometers'
  });
  const alturaKm = turf.distance(turf.point([caixa[0], caixa[1]]), turf.point([caixa[0], caixa[3]]), {
    units: 'kilometers'
  });
  let raio = Math.max(0.0005, Number(raioKm) || PADROES_DAS_AREAS.raioDoHexagonoKm);
  let engrossada = false;
  const estimativa = (larguraKm * alturaKm) / (Math.sqrt(3) * Math.pow(raio, 2));
  if (estimativa > PADROES_DAS_AREAS.maxCelulas) {
    raio = Math.sqrt((larguraKm * alturaKm) / (Math.sqrt(3) * PADROES_DAS_AREAS.maxCelulas));
    engrossada = true;
  }

  // A malha nasce na caixa do contorno ACRESCIDA de um raio: sem essa folga
  // um galpão menor do que um hexágono caía entre células e ficava sem colcha.
  let caixaDaMalha = caixa as [number, number, number, number];
  try {
    const folga = turf.buffer(perimetro, raio * 1000, { units: 'meters' });
    const comFolga = folga ? turf.bbox(folga) : null;
    if (comFolga?.every(Number.isFinite)) caixaDaMalha = comFolga as [number, number, number, number];
  } catch {
    caixaDaMalha = caixa as [number, number, number, number];
  }

  let grade: FeatureCollection<Polygon>;
  try {
    grade = turf.hexGrid(caixaDaMalha, raio, { units: 'kilometers' });
  } catch {
    return { celulas: [], raioKm: raio, engrossada };
  }

  const celulas: CelulaDaArea[] = [];
  for (const hexagono of grade.features) {
    if (celulas.length >= PADROES_DAS_AREAS.maxCelulas) break;
    let recorte: Feature<Polygon | MultiPolygon> | null = null;
    try {
      recorte = turf.intersect(turf.featureCollection([hexagono, perimetro]));
    } catch {
      recorte = null;
    }
    if (!recorte?.geometry) continue;
    if (turf.area(recorte) <= 0) continue;
    celulas.push({ type: 'Feature', geometry: recorte.geometry, properties: propriedades });
  }

  return { celulas, raioKm: raio, engrossada };
};

// ----------------------------------------------------------------------------
// 4. Área processada + cache
// ----------------------------------------------------------------------------

export interface AreaProcessada {
  area: PredefinedArea;
  cor: string;
  ativos: InventoriedAsset[];
  filtro: LeiturasFiltradas;
  poligono: Feature<Polygon> | null;
  rotulo: Feature<Point> | null;
  metodo: MetodoDoPerimetro;
  celulas: CelulaDaArea[];
  /** Área física do contorno em m² (0 enquanto não fecha). */
  areaM2: number;
}

/** Tudo o que o mapa desenha de uma área, a partir das leituras dela. */
export const processarArea = (
  area: PredefinedArea,
  ativos: InventoriedAsset[],
  opcoes: { maxEdgeKm?: number; raioKm?: number } = {}
): AreaProcessada => {
  const filtro = filtrarLeiturasDaArea(ativos);
  const { poligono, rotulo, metodo } = perimetroDaArea(
    filtro.validos,
    opcoes.maxEdgeKm ?? PADROES_DAS_AREAS.maxEdgeKm
  );
  const colcha = poligono
    ? colchaHexagonalDaArea(poligono, area, opcoes.raioKm)
    : { celulas: [] as CelulaDaArea[] };

  return {
    area,
    cor: getUniqueAreaColor(area.id),
    ativos: filtro.validos,
    filtro,
    poligono,
    rotulo,
    metodo,
    celulas: colcha.celulas,
    areaM2: poligono ? turf.area(poligono) : 0
  };
};

/** Cache das áreas já fechadas: só a área ativa é recalculada. */
export type CacheDeAreas = Map<string, AreaProcessada>;

export const novoCacheDeAreas = (): CacheDeAreas => new Map();

/** Grava a área processada no cache, sem fechar a porta a reprocessar. */
export const guardarAreaNoCache = (cache: CacheDeAreas, processada: AreaProcessada): void => {
  cache.set(processada.area.id, processada);
};

/** Coleção pronta para `map.getSource(...).setData(...)`. */
export const colecaoDeCelulas = (
  celulas: CelulaDaArea[]
): FeatureCollection<Polygon | MultiPolygon, PropriedadesDaCelulaDaArea> =>
  turf.featureCollection(celulas);

/** Coleção dos contornos (um polígono por área com perímetro fechado). */
export const colecaoDePerimetros = (
  processadas: AreaProcessada[]
): FeatureCollection<Polygon, { areaId: string; areaName: string; areaColor: string }> =>
  turf.featureCollection(
    processadas
      .filter((processada): processada is AreaProcessada & { poligono: Feature<Polygon> } => !!processada.poligono)
      .map((processada) => ({
        type: 'Feature' as const,
        geometry: processada.poligono.geometry,
        properties: {
          areaId: processada.area.id,
          areaName: processada.area.name,
          areaColor: processada.cor
        }
      }))
  );

/** Rótulos das áreas, em caixa alta e no centro de cada contorno. */
export const colecaoDeRotulos = (
  processadas: AreaProcessada[]
): FeatureCollection<Point, { areaId: string; areaName: string; areaColor: string }> =>
  turf.featureCollection(
    processadas
      .filter((processada): processada is AreaProcessada & { rotulo: Feature<Point> } => !!processada.rotulo)
      .map((processada) => ({
        type: 'Feature' as const,
        geometry: processada.rotulo.geometry,
        properties: {
          areaId: processada.area.id,
          areaName: processada.area.name.toUpperCase(),
          areaColor: processada.cor
        }
      }))
  );

/** Um microponto por ativo válido, com a cor da área. */
export const colecaoDeMicropontos = (
  processadas: AreaProcessada[]
): FeatureCollection<Point, { areaId: string; areaColor: string }> =>
  turf.featureCollection(
    processadas.flatMap((processada) =>
      processada.ativos.map((ativo) => ({
        type: 'Feature' as const,
        geometry: { type: 'Point' as const, coordinates: coordenada(ativo) },
        properties: { areaId: processada.area.id, areaColor: processada.cor }
      }))
    )
  );

/**
 * Agrupa as leituras por área, pela ordem de chegada.
 *
 * Área sem nenhuma leitura não entra: o seletor mostra as áreas nominadas,
 * mas o mapa só desenha o que existe.
 */
export const agruparLeiturasPorArea = (
  ativos: InventoriedAsset[],
  nomes: Map<string, string> = new Map()
): Array<{ area: PredefinedArea; ativos: InventoriedAsset[] }> => {
  const grupos = new Map<string, InventoriedAsset[]>();
  for (const ativo of ativos) {
    const chave = String(ativo.areaId ?? '').trim();
    if (!chave) continue;
    const lista = grupos.get(chave);
    if (lista) lista.push(ativo);
    else grupos.set(chave, [ativo]);
  }
  return [...grupos.entries()].map(([id, lista]) => ({
    area: { id, name: nomes.get(id) || id },
    ativos: lista
  }));
};
