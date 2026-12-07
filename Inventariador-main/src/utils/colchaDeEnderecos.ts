/**
 * COLCHA DE ENDEREÇOS — o perímetro real de cada local, desenhado pelos ativos
 * ============================================================================
 * A vista de Endereço não mede dinheiro: agrupa os ativos inventariados pelo
 * endereço e desenha a PEGADA que as leituras GPS desse endereço fecham. O
 * desenho é uma malha de retalhos (quadrados pequenos recortados pelo polígono)
 * colorida pela QUANTIDADE de ativos — a «colcha de retalhos».
 *
 * Regra do perímetro (uma vez, testável fora do React):
 *   - ≥ 4 pontos → `turf.concave` (aresta máxima de 50 m); se devolver `null`
 *     (nuvem degenerada), `turf.convex`;
 *   - 3 pontos → `turf.convex`;
 *   - 1–2 pontos → `turf.buffer` de 15 m, só para existir geometria visível;
 *   - no fim, uma folga de 3 m para os ativos da borda caírem dentro.
 *
 * A malha usa `turf.squareGrid` com células de `CELULA_PADRAO_KM` (5 m), cada
 * célula é recortada com `turf.intersect` (nada de retalhos a sair do
 * perímetro) e conta os ativos com `turf.pointsWithinPolygon`.
 *
 * Endereços grandes degradam a célula em vez de bloquear o ecrã: o número de
 * células por endereço tem tecto (`MAX_CELULAS_POR_ENDERECO`), e um tecto
 * global (`MAX_RETALHOS`) trava a soma. Nada aqui lê valores financeiros.
 */
import * as turf from '@turf/turf';
import type { Feature, FeatureCollection, MultiPolygon, Point, Polygon } from 'geojson';

export interface PontoDoEndereco {
  lat: number;
  lng: number;
}

export interface EnderecoDoMapa {
  /** Chave do endereço, a mesma dos filtros e do perímetro. */
  local: string;
  /** Ativos com leitura GPS válida dentro do endereço. */
  pontos: PontoDoEndereco[];
  /** Ativos inventariados no endereço (inclui os que ficaram sem GPS). */
  inventariados: number;
}

/** Lado da célula da colcha em km — 0.005 km = 5 m. */
export const CELULA_PADRAO_KM = 0.005;

/** Aresta máxima do contorno côncavo em km (50 m). */
export const ARESTA_MAXIMA_KM = 0.05;

/** Folga em volta do perímetro (m): engloba os ativos da borda. */
export const FOLGA_DO_PERIMETRO_M = 3;

/** Raio da geometria mínima quando há 1–2 leituras (m). */
export const RAIO_MINIMO_M = 15;

/** Tecto de células por endereço: acima disto a célula alarga. */
export const MAX_CELULAS_POR_ENDERECO = 1200;

/** Tecto de retalhos no total (vários endereços na mesma vista). */
export const MAX_RETALHOS = 12000;

export interface ColchaDeEnderecos {
  /** Contornos de cada endereço (linha sólida no mapa). */
  perimetros: FeatureCollection<Polygon>;
  /** Células recortadas, com `local`, `ativos` e `inventariados`. */
  retalhos: FeatureCollection<Polygon>;
  /** Maior contagem de ativos numa célula (para a escala de calor). */
  maxAtivos: number;
  /** Lado efetivamente usado (km) — pode ter sido alargado pelo tecto. */
  celulaKm: number;
  /** Endereços sem uma única leitura GPS (não entram no desenho). */
  semLeitura: number;
}

const pontoTurf = (ponto: PontoDoEndereco): Feature<Point> =>
  turf.point([ponto.lng, ponto.lat]);

/**
 * O `turf.buffer` devolve `Feature` para um polígono e `FeatureCollection`
 * quando recebe uma colecção de pontos (um círculo por ponto). Aqui fica uma
 * geometria única, para o resto do pipeline poder tratar tudo como polígono.
 */
const geometriaUnica = (
  resultado: unknown
): Feature<Polygon | MultiPolygon> | null => {
  if (!resultado) return null;
  const valor = resultado as
    | Feature<Polygon | MultiPolygon>
    | FeatureCollection<Polygon | MultiPolygon>;
  if (valor.type === 'FeatureCollection') {
    if (valor.features.length === 0) return null;
    if (valor.features.length === 1) return valor.features[0].geometry ? valor.features[0] : null;
    const uniao = turf.union(turf.featureCollection(valor.features));
    return uniao && uniao.geometry ? uniao : null;
  }
  return valor.geometry ? valor : null;
};

/** Polígono do perímetro real do endereço, ou `null` sem pontos. */
export const perimetroDoEnderecoGps = (
  pontos: PontoDoEndereco[]
): Feature<Polygon> | null => {
  if (pontos.length === 0) return null;

  const nuvem = turf.featureCollection(pontos.map(pontoTurf));
  let base: Feature<Polygon> | null = null;

  if (pontos.length >= 4) {
    const concavo = turf.concave(nuvem, {
      maxEdge: ARESTA_MAXIMA_KM,
      units: 'kilometers'
    }) as Feature<Polygon> | null;
    base = concavo ?? null;
  }
  if (!base && pontos.length >= 3) {
    base = (turf.convex(nuvem) as Feature<Polygon> | null) ?? null;
  }
  if (!base) {
    // 1–2 pontos (ou nuvem que o Turf recusou): área mínima visível.
    base = geometriaUnica(
      turf.buffer(nuvem, RAIO_MINIMO_M, { units: 'meters' })
    ) as Feature<Polygon> | null;
  }
  if (!base) return null;

  const comFolga = geometriaUnica(
    turf.buffer(base, FOLGA_DO_PERIMETRO_M, { units: 'meters' })
  ) as Feature<Polygon> | null;
  return comFolga ?? base;
};

/**
 * Malha de quadrados recortada pelo polígono do endereço. As células guardam a
 * contagem de ativos que caem dentro delas; as de contagem 0 ficam (o mapa
 * pinta-as transparentes/neutras).
 */
export const retalhosDoEndereco = (
  local: string,
  pontos: PontoDoEndereco[],
  poligono: Feature<Polygon>,
  inventariados: number,
  celulaKm: number = CELULA_PADRAO_KM
): { retalhos: Feature<Polygon>[]; celulaKm: number; maxAtivos: number } => {
  const vazio = { retalhos: [] as Feature<Polygon>[], celulaKm, maxAtivos: 0 };
  if (pontos.length === 0) return vazio;

  const [minX, minY, maxX, maxY] = turf.bbox(poligono);
  if (![minX, minY, maxX, maxY].every(Number.isFinite)) return vazio;

  const larguraKm = turf.distance([minX, minY], [maxX, minY], { units: 'kilometers' });
  const alturaKm = turf.distance([minX, minY], [minX, maxY], { units: 'kilometers' });
  if (!Number.isFinite(larguraKm) || !Number.isFinite(alturaKm)) return vazio;

  // Tecto por endereço: endereço grande alarga a célula em vez de criar
  // dezenas de milhares de retalhos.
  const estimadas = (larguraKm / celulaKm) * (alturaKm / celulaKm);
  let lado = celulaKm;
  if (estimadas > MAX_CELULAS_POR_ENDERECO) {
    lado = Math.sqrt((larguraKm * alturaKm) / MAX_CELULAS_POR_ENDERECO);
  }
  if (!Number.isFinite(lado) || lado <= 0) return vazio;

  const malha = turf.squareGrid([minX, minY, maxX, maxY], lado, {
    units: 'kilometers',
    mask: poligono
  });

  const ativos = turf.featureCollection(pontos.map(pontoTurf));
  const retalhos: Feature<Polygon>[] = [];
  let maxAtivos = 0;

  malha.features.forEach(celula => {
    const recorte = turf.intersect(
      turf.featureCollection([celula, poligono])
    ) as Feature<Polygon> | null;
    if (!recorte || !recorte.geometry) return;

    // `pointsWithinPolygon` aceita Polygon/MultiPolygon; o recorte tem ambas
    // as formas possíveis, por isso o cast fica aqui e não no chamador.
    const dentro = turf.pointsWithinPolygon(
      ativos,
      recorte as unknown as Feature<Polygon>
    ).features.length;

    if (dentro > maxAtivos) maxAtivos = dentro;
    retalhos.push({
      ...recorte,
      properties: { local, ativos: dentro, inventariados }
    } as Feature<Polygon>);
  });

  return { retalhos, celulaKm: lado, maxAtivos };
};

/** Colcha completa: contornos de todos os endereços + retalhos recortados. */
export const colchaDeEnderecos = (
  enderecos: EnderecoDoMapa[],
  opcoes: { celulaKm?: number } = {}
): ColchaDeEnderecos => {
  const celulaKm = opcoes.celulaKm ?? CELULA_PADRAO_KM;
  const perimetros: Feature<Polygon>[] = [];
  const retalhos: Feature<Polygon>[] = [];
  let maxAtivos = 0;
  let ladoUsado = celulaKm;
  let semLeitura = 0;

  enderecos.forEach(endereco => {
    const poligono = perimetroDoEnderecoGps(endereco.pontos);
    if (!poligono) {
      semLeitura += 1;
      return;
    }

    perimetros.push({
      ...poligono,
      properties: {
        local: endereco.local,
        ativos: endereco.pontos.length,
        inventariados: endereco.inventariados
      }
    } as Feature<Polygon>);

    if (retalhos.length >= MAX_RETALHOS) return;
    const malha = retalhosDoEndereco(
      endereco.local,
      endereco.pontos,
      poligono,
      endereco.inventariados,
      celulaKm
    );
    ladoUsado = Math.max(ladoUsado, malha.celulaKm);
    maxAtivos = Math.max(maxAtivos, malha.maxAtivos);
    const espaco = MAX_RETALHOS - retalhos.length;
    retalhos.push(...malha.retalhos.slice(0, espaco));
  });

  return {
    perimetros: { type: 'FeatureCollection', features: perimetros },
    retalhos: { type: 'FeatureCollection', features: retalhos },
    maxAtivos,
    celulaKm: ladoUsado,
    semLeitura
  };
};
