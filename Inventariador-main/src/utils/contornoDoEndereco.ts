/**
 * CONTORNO DO ENDEREÇO — os cantos marcados à mão
 * ============================================================================
 * O GPS dentro de uma sala não dá a forma do perímetro: as leituras ficam
 * juntas, a nuvem convexa fecha num traço fino e a área em m² não serve para
 * nada. O operador marca os cantos do endereço (toque no mapa ou leitura do
 * sensor no canto) e é esse desenho que a área passa a usar.
 *
 * Regra única (uma vez, fora do React e testável):
 *   1. um canto tem de ser uma coordenada válida (não zero, dentro do planeta);
 *   2. cantos repetidos no mesmo local (> 0,2 m) não contam duas vezes;
 *   3. com menos de 3 cantos distintos não há contorno (`null`);
 *   4. anel que se cruza (`turf.kinks`) ou sem área também não é contorno.
 *
 * O desenho guardado segue o contrato pedido para a área:
 *   { local_id, nome, mapeado, perimetro: { type: 'Polygon', coordinates } }
 * As coordenadas estão em GeoJSON — `[longitude, latitude]`.
 *
 * O registo vive no armazenamento local do aparelho. Não toca na base de
 * ativos nem no valor: é desenho de área, não dado contabilístico.
 */
import * as turf from '@turf/turf';
import type { Feature, Polygon } from 'geojson';
import { GPS_ACCURACY } from './gpsCore';

/** Três cantos é o mínimo para fechar uma área. */
export const MINIMO_DE_CANTOS = 3;

/** Dois toques a menos disto são o mesmo canto (m). */
export const DISTANCIA_MINIMA_ENTRE_CANTOS_M = 0.2;

/** Chave do armazenamento local dos contornos. */
export const CHAVE_DOS_CONTORNOS = 'gbr_contornos_endereco_v1';

export type OrigemDoCanto = 'mapa' | 'gps';

/** Canto marcado pelo operador. `accuracy` só existe na leitura do sensor. */
export interface CantoMarcado {
  lat: number;
  lng: number;
  accuracy?: number;
  origem: OrigemDoCanto;
  lidoEm: string;
}

/** Contorno gravado de um endereço. */
export interface ContornoDoEndereco {
  local_id: string;
  nome: string;
  unidade: string;
  mapeado: boolean;
  perimetro: {
    type: 'Polygon';
    coordinates: [number, number][][];
  } | null;
  cantos: CantoMarcado[];
  areaM2: number;
  atualizadoEm: string;
}

const cantoValido = (canto: CantoMarcado): boolean =>
  Number.isFinite(canto.lat) &&
  Number.isFinite(canto.lng) &&
  Math.abs(canto.lat) <= 90 &&
  Math.abs(canto.lng) <= 180 &&
  !(canto.lat === 0 && canto.lng === 0);

/** Texto de comparação: sem acento, maiúsculas, só letras e números. */
export const normalizarTexto = (valor: string): string =>
  String(valor ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim();

/** Identificador estável e legível do endereço (ex.: `END-SALA-101`). */
export const localIdDoEndereco = (endereco: string): string => {
  const limpo = normalizarTexto(endereco).replace(/ /g, '-').slice(0, 40);
  return limpo ? `END-${limpo}` : 'END-SEM-NOME';
};

/** Chave de gravação: unidade + endereço, para duas filiais não colidirem. */
export const chaveDoContorno = (unidade: string, endereco: string): string =>
  `${normalizarTexto(unidade)}::${normalizarTexto(endereco)}`;

/** Distância em metros entre dois cantos. */
const distanciaM = (a: CantoMarcado, b: CantoMarcado): number =>
  turf.distance(turf.point([a.lng, a.lat]), turf.point([b.lng, b.lat]), {
    units: 'meters'
  });

/** Cantos válidos, sem repetições seguidas nem o primeiro repetido no fim. */
export const cantosUtilizaveis = (cantos: CantoMarcado[]): CantoMarcado[] => {
  const uteis: CantoMarcado[] = [];
  for (const canto of cantos) {
    if (!cantoValido(canto)) continue;
    const anterior = uteis[uteis.length - 1];
    if (anterior && distanciaM(anterior, canto) < DISTANCIA_MINIMA_ENTRE_CANTOS_M) continue;
    uteis.push(canto);
  }
  // Voltar ao primeiro canto é fechar o desenho, não marcar um canto novo.
  if (uteis.length > 1) {
    const primeiro = uteis[0];
    const ultimo = uteis[uteis.length - 1];
    if (distanciaM(primeiro, ultimo) < DISTANCIA_MINIMA_ENTRE_CANTOS_M) uteis.pop();
  }
  return uteis;
};

/**
 * Contorno a partir dos cantos marcados, ou `null` quando ainda não fecha área.
 *
 * O anel é fechado aqui (último ponto = primeiro) porque o contrato pede um
 * polígono GeoJSON completo. Sem fechar, o desenho abria no mapa mas nunca era
 * uma área.
 */
export const contornoDeCantos = (
  endereco: string,
  unidade: string,
  cantos: CantoMarcado[],
  agora: Date = new Date()
): ContornoDoEndereco | null => {
  const uteis = cantosUtilizaveis(cantos);
  if (uteis.length < MINIMO_DE_CANTOS) return null;

  const anel: [number, number][] = uteis.map((canto) => [canto.lng, canto.lat]);
  anel.push([anel[0][0], anel[0][1]]);

  let poligono: Feature<Polygon>;
  try {
    poligono = turf.polygon([anel]);
  } catch {
    return null;
  }

  // Cantos marcados fora de ordem cruzam as paredes: não é um contorno.
  try {
    if (turf.kinks(poligono).features.length > 0) return null;
  } catch {
    return null;
  }

  const areaM2 = turf.area(poligono);
  if (!Number.isFinite(areaM2) || areaM2 <= 0.5) return null;

  return {
    local_id: localIdDoEndereco(endereco),
    nome: endereco,
    unidade,
    mapeado: true,
    perimetro: { type: 'Polygon', coordinates: [anel] },
    cantos: uteis,
    areaM2: Math.round(areaM2),
    atualizadoEm: agora.toISOString()
  };
};

/** O contorno gravado como polígono do mapa, ou `null` sem desenho válido. */
export const contornoParaFeature = (
  contorno: ContornoDoEndereco | null | undefined
): Feature<Polygon> | null => {
  const anel = contorno?.perimetro?.coordinates?.[0];
  if (!Array.isArray(anel) || anel.length < 4) return null;
  try {
    const poligono = turf.polygon([anel as [number, number][]]);
    if (turf.area(poligono) <= 0) return null;
    return poligono;
  } catch {
    return null;
  }
};

/** Área desenhada em m² (0 sem contorno). */
export const areaDoContornoM2 = (contorno: ContornoDoEndereco | null | undefined): number =>
  Number.isFinite(Number(contorno?.areaM2)) ? Number(contorno?.areaM2) : 0;

// ----------------------------------------------------------------------------
// Quem está DENTRO do contorno
// ----------------------------------------------------------------------------

/** Precisão declarada da leitura (m); 0 quando não declarada. */
const precisaoEmMetros = (valor: unknown): number => {
  const numero = Number(valor);
  return Number.isFinite(numero) && numero > 0 ? numero : 0;
};

/** Maior erro declarado dos cantos marcados com GPS (m). Canto no mapa = 0. */
export const precisaoDosCantosM = (contorno: ContornoDoEndereco | null | undefined): number => {
  let maior = 0;
  for (const canto of contorno?.cantos ?? []) {
    if (canto.origem !== 'gps') continue;
    maior = Math.max(maior, precisaoEmMetros(canto.accuracy));
  }
  return maior;
};

/**
 * Folga da borda para um ponto com a precisão declarada (m): erro da leitura
 * mais erro dos cantos marcados com GPS, limitada ao maior erro que o mapa
 * aceita (`GPS_ACCURACY.DISCARD`). Uma leitura dentro desta distância da
 * parede ainda é compatível com o ativo estar lá dentro.
 */
export const folgaDaBordaM = (
  contorno: ContornoDoEndereco | null | undefined,
  accuracy: unknown
): number =>
  Math.min(GPS_ACCURACY.DISCARD, precisaoEmMetros(accuracy) + precisaoDosCantosM(contorno));

const pontoValido = (lat: number, lng: number): boolean =>
  Number.isFinite(lat) &&
  Number.isFinite(lng) &&
  Math.abs(lat) <= 90 &&
  Math.abs(lng) <= 180 &&
  !(lat === 0 && lng === 0);

export interface PontoClassificavel {
  lat: number;
  lng: number;
  accuracy?: number | null;
}

/**
 * REGRA ÚNICA DO CONTORNO: um ativo está DENTRO quando o seu ponto cai no
 * polígono desenhado pelo auditor ou fica à distância do erro declarado da
 * borda. Sem contorno válido não há dentro nem fora (`false`).
 */
export const pontoDentroDoContorno = (
  contorno: ContornoDoEndereco | null | undefined,
  ponto: PontoClassificavel | null | undefined
): boolean => {
  if (!ponto) return false;
  const lat = Number(ponto.lat);
  const lng = Number(ponto.lng);
  if (!pontoValido(lat, lng)) return false;
  const poligono = contornoParaFeature(contorno);
  if (!poligono) return false;
  const alvo = turf.point([lng, lat]);
  if (turf.booleanPointInPolygon(alvo, poligono)) return true;
  const folga = folgaDaBordaM(contorno, ponto.accuracy);
  if (folga <= 0) return false;
  try {
    return turf.pointToPolygonDistance(alvo, poligono, { units: 'meters' }) <= folga;
  } catch {
    return false;
  }
};

export interface ContagemNoContorno {
  total: number;
  /** Ativos com GPS dentro do contorno (ou dentro do erro declarado). */
  dentro: number;
  /** Ativos com GPS fora do contorno. */
  fora: number;
  /** Ativos sem leitura de GPS válida do endereço. */
  semGps: number;
}

/** Conta os ativos inventariados dentro e fora do contorno; sem GPS à parte. */
export const contarAtivosNoContorno = (
  contorno: ContornoDoEndereco | null | undefined,
  pontos: Array<PontoClassificavel | null | undefined>
): ContagemNoContorno => {
  const contagem: ContagemNoContorno = { total: 0, dentro: 0, fora: 0, semGps: 0 };
  for (const ponto of pontos) {
    contagem.total += 1;
    if (!ponto || !pontoValido(Number(ponto.lat), Number(ponto.lng))) {
      contagem.semGps += 1;
      continue;
    }
    if (pontoDentroDoContorno(contorno, ponto)) contagem.dentro += 1;
    else contagem.fora += 1;
  }
  return contagem;
};

/**
 * Contorno do endereço na unidade: primeiro pela chave exata (unidade +
 * endereço) e depois pelo nome normalizado, sem trocar de filial.
 */
export const procurarContornoDaUnidade = (
  unidade: string,
  endereco: string
): ContornoDoEndereco | null => {
  const alvo = normalizarTexto(endereco);
  if (!alvo) return null;
  const unidadeAlvo = normalizarTexto(unidade);
  const todos = lerContornos();
  for (const contorno of Object.values(todos)) {
    if (normalizarTexto(contorno.nome) !== alvo) continue;
    if (!unidadeAlvo || normalizarTexto(contorno.unidade) === unidadeAlvo) return contorno;
  }
  return null;
};

/** Contorno do local: chave exata primeiro, nome normalizado da unidade depois. */
export const contornoDoLocal = (unidade: string, endereco: string): ContornoDoEndereco | null =>
  carregarContorno(unidade, endereco) ?? procurarContornoDaUnidade(unidade, endereco);

/** Lê o registo completo do armazenamento local, sem rebentar com lixo. */
export const lerContornos = (): Record<string, ContornoDoEndereco> => {
  if (typeof window === 'undefined' || !window.localStorage) return {};
  try {
    const bruto = window.localStorage.getItem(CHAVE_DOS_CONTORNOS);
    if (!bruto) return {};
    const dados = JSON.parse(bruto) as unknown;
    if (!dados || typeof dados !== 'object') return {};
    const mapa: Record<string, ContornoDoEndereco> = {};
    for (const [chave, valor] of Object.entries(dados as Record<string, unknown>)) {
      const contorno = valor as ContornoDoEndereco;
      if (!contorno || typeof contorno !== 'object') continue;
      if (String(contorno.nome ?? '').trim() === '') continue;
      if (!contornoParaFeature(contorno)) continue;
      mapa[chave] = contorno;
    }
    return mapa;
  } catch {
    return {};
  }
};

/** Contorno do endereço na unidade indicada, ou `null` se ainda não foi mapeado. */
export const carregarContorno = (
  unidade: string,
  endereco: string
): ContornoDoEndereco | null => {
  const todos = lerContornos();
  return todos[chaveDoContorno(unidade, endereco)] ?? null;
};

/**
 * Contorno por nome de endereço, sem saber a unidade.
 *
 * O mapa de calor recebe só o nome do local; a gravação é por unidade. A
 * procura exata vem primeiro e a comparação pelo texto normalizado é a
 * contingência (endereço escrito de outra forma na base).
 */
export const procurarContorno = (endereco: string): ContornoDoEndereco | null => {
  const alvo = normalizarTexto(endereco);
  if (!alvo) return null;
  const todos = lerContornos();
  for (const contorno of Object.values(todos)) {
    if (normalizarTexto(contorno.nome) === alvo) return contorno;
  }
  return null;
};

/**
 * Contornos gravados de uma unidade.
 *
 * O mapa precisa de conhecer o desenho mesmo quando o endereço não tem uma
 * única leitura de GPS (foi por isso que o operador o marcou à mão). A chave
 * guarda a unidade, por isso a lista não arrasta o desenho de outra filial.
 */
export const contornosDaUnidade = (unidade: string): ContornoDoEndereco[] => {
  const prefixo = `${normalizarTexto(unidade)}::`;
  if (!normalizarTexto(unidade)) return [];
  return Object.entries(lerContornos())
    .filter(([chave]) => chave.startsWith(prefixo))
    .map(([, contorno]) => contorno);
};

/** Grava (ou substitui) o contorno do endereço. */
export const gravarContorno = (
  unidade: string,
  endereco: string,
  contorno: ContornoDoEndereco
): boolean => {
  if (typeof window === 'undefined' || !window.localStorage) return false;
  if (!contornoParaFeature(contorno)) return false;
  try {
    const todos = lerContornos();
    todos[chaveDoContorno(unidade, endereco)] = contorno;
    window.localStorage.setItem(CHAVE_DOS_CONTORNOS, JSON.stringify(todos));
    return true;
  } catch {
    return false;
  }
};

/** Apaga o contorno do endereço (o próximo inventário volta a pedir os cantos). */
export const apagarContorno = (unidade: string, endereco: string): void => {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    const todos = lerContornos();
    delete todos[chaveDoContorno(unidade, endereco)];
    window.localStorage.setItem(CHAVE_DOS_CONTORNOS, JSON.stringify(todos));
  } catch {
    /* sem armazenamento não há nada a apagar */
  }
};

/**
 * Ordem sugerida dos cantos. O operador começa na porta e anda no sentido dos
 * ponteiros do relógio; a lista dá o nome do canto que falta marcar.
 */
export const rotuloDoCanto = (indice: number): string => {
  if (indice === 0) return 'PORTA / ENTRADA';
  if (indice === 1) return 'PAREDE DA DIREITA';
  if (indice === 2) return 'FUNDO À DIREITA';
  if (indice === 3) return 'FUNDO À ESQUERDA';
  if (indice === 4) return 'PAREDE DA ESQUERDA';
  return `CANTO ${indice + 1}`;
};
