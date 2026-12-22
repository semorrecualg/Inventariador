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
import { JANELA_DA_MEDIA_MS, type LeituraDoSensor } from './gpsCore';

/** Três cantos é o mínimo para fechar uma área. */
export const MINIMO_DE_CANTOS = 3;

/** Dois toques a menos disto são o mesmo canto (m). */
export const DISTANCIA_MINIMA_ENTRE_CANTOS_M = 0.2;

/**
 * Leituras frescas recolhidas no canto, com o operador parado.
 *
 * Medido em campo: uma leitura só do sensor, no mesmo ponto, pode sair 9 ou 39
 * m fora. O canto passa a usar a mediana de cinco leituras novas, por eixo.
 */
export const LEITURAS_POR_CANTO = 5;

/**
 * Tempo máximo de medição de um canto (ms).
 *
 * Com sinal fraco o operador ficaria parado no canto à espera de cinco
 * leituras. A medição para ao fim deste tempo e usa as leituras que tiver; sem
 * nenhuma, o ecrã pede outro canto ou um ponto no mapa.
 */
export const TEMPO_MAXIMO_DA_MEDICAO_DO_CANTO_MS = 12000;

/**
 * Lado mínimo para o contorno poder ser gravado (m).
 *
 * Um lado de centímetros é o mesmo canto marcado duas vezes: o desenho não tem
 * parede ali e a área não serve. O ecrã recusa gravar enquanto houver um lado
 * abaixo deste valor.
 */
export const LADO_MINIMO_DO_CONTORNO_M = 1;

/**
 * Toque a menos disto do primeiro canto (com 3 ou mais já marcados) fecha o
 * anel em vez de criar outro canto em cima da porta.
 */
export const DISTANCIA_DE_FECHO_M = 1;

/**
 * Precisão máxima da leitura de GPS para marcar um canto (m).
 *
 * Dentro de um armazém o GPS erra dezenas de metros. Um canto lido com erro
 * maior do que uma porta desloca a parede inteira e o desenho deixa de bater
 * com o local. Acima deste limite o canto não é aceite: o auditor espera o
 * sinal melhorar ou marca o canto no mapa (satélite).
 */
export const PRECISAO_MAXIMA_DO_CANTO_M = 25;

/** Chave do armazenamento local dos contornos. */
export const CHAVE_DOS_CONTORNOS = 'gbr_contornos_endereco_v1';

/**
 * NÍVEL DA LEITURA AO VIVO
 * ============================================================================
 * O ecrã mostra a precisão em metros e um rótulo, para o auditor decidir quando
 * marcar o canto. Os limites são os mesmos do resto do GPS (`GPS_QUALITY`):
 * até 5 m é excelente, até 10 m é boa, até 25 m é aceitável (o limite do
 * canto) e acima disso é fraca — nesse caso o caminho é esperar o sinal ou
 * ajustar o pino no mapa.
 */
export type NivelDePrecisaoDoCanto = 'sem_sinal' | 'excelente' | 'boa' | 'aceitavel' | 'fraca';

export const nivelDaPrecisaoDoCanto = (
  accuracy: number | null | undefined
): NivelDePrecisaoDoCanto => {
  const valor = Number(accuracy);
  if (!Number.isFinite(valor) || valor <= 0) return 'sem_sinal';
  if (valor <= 5) return 'excelente';
  if (valor <= 10) return 'boa';
  if (valor <= PRECISAO_MAXIMA_DO_CANTO_M) return 'aceitavel';
  return 'fraca';
};

/** Rótulo curto do nível, para o rodapé do ecrã de contorno. */
export const ROTULO_DA_PRECISAO_DO_CANTO: Record<NivelDePrecisaoDoCanto, string> = {
  sem_sinal: 'SEM SINAL',
  excelente: 'EXCELENTE',
  boa: 'BOA',
  aceitavel: 'ACEITÁVEL',
  fraca: 'FRACA'
};

/** O nível deixa marcar sem aviso adicional (até 25 m). */
export const precisaoDoNivelMarcavel = (nivel: NivelDePrecisaoDoCanto): boolean =>
  nivel === 'excelente' || nivel === 'boa' || nivel === 'aceitavel';

/** Distância em metros entre dois pontos com par válido. */
export const distanciaEntrePontosM = (
  a: { lat: number; lng: number },
  b: { lat: number; lng: number }
): number => {
  const parValido = (p: { lat: number; lng: number }): boolean =>
    Number.isFinite(p.lat) &&
    Number.isFinite(p.lng) &&
    Math.abs(p.lat) <= 90 &&
    Math.abs(p.lng) <= 180 &&
    !(p.lat === 0 && p.lng === 0);
  if (!parValido(a) || !parValido(b)) return Number.POSITIVE_INFINITY;
  return turf.distance(turf.point([a.lng, a.lat]), turf.point([b.lng, b.lat]), {
    units: 'meters'
  });
};

/**
 * A consolidação das leituras do sensor vive no núcleo único do GPS
 * (`gpsCore`) e é a MESMA no canto do contorno e na leitura do ativo no
 * inventário. Fica reexportada aqui para os ecrãs e testes do contorno.
 */
export {
  consolidarLeituras,
  juntarLeitura,
  leituraDentroDaNuvem,
  operadorEmMovimento,
  DESLOCAMENTO_MINIMO_DE_CAMINHADA_M,
  INDICE_DE_RETA_DA_CAMINHADA,
  precisaoDaJanela,
  DISTANCIA_MINIMA_FORA_DA_NUVEM_M,
  JANELA_DA_MEDIA_MS,
  MAXIMO_DE_LEITURAS,
  type LeituraDoSensor
} from './gpsCore';

/**
 * DESVIO ATÉ AO PONTO DE REFERÊNCIA
 * ============================================================================
 * Medido em campo: o pino ficou 15 a 18 m do operador e não se aproximou, com
 * a app a declarar ±7 m. A nuvem de leituras inteira estava deslocada (posição
 * de rede/Wi-Fi em vez de satélite, ou imagem de satélite desalinhada). Nenhuma
 * média corrige um desvio constante: o que corrige é o operador dizer onde está
 * de pé, uma vez, e a app aplicar essa diferença.
 *
 * Regras de honestidade:
 *  - o desvio sai SEMPRE de uma leitura real do sensor e de um toque do
 *    operador no mapa; nunca é inventado;
 *  - só se aplica a leituras do sensor (`origem: 'gps'`), nunca a pontos que o
 *    operador já colocou à mão;
 *  - o canto gravado leva `desvioM`, para o registo dizer que houve correção;
 *  - é reversível: «Sem correção» volta à leitura crua do sensor.
 */
export interface DesvioDoPontoDeReferencia {
  /** Graus a somar à latitude de cada leitura. */
  dLat: number;
  /** Graus a somar à longitude de cada leitura. */
  dLng: number;
  /** Tamanho do desvio corrigido (m), como o auditor o via no mapa. */
  distanciaM: number;
}

const parNoPlaneta = (p: { lat: number; lng: number }): boolean =>
  Number.isFinite(p.lat) &&
  Number.isFinite(p.lng) &&
  Math.abs(p.lat) <= 90 &&
  Math.abs(p.lng) <= 180 &&
  !(p.lat === 0 && p.lng === 0);

/** Desvio máximo aceite num ponto de referência (m). */
export const DESVIO_MAXIMO_DO_PONTO_DE_REFERENCIA_M = 50;

/** Desvio entre a leitura do sensor e o ponto onde o operador está de pé. */
export const desvioAteReferencia = (
  leitura: { lat: number; lng: number },
  referencia: { lat: number; lng: number }
): DesvioDoPontoDeReferencia | null => {
  if (!parNoPlaneta(leitura) || !parNoPlaneta(referencia)) return null;
  const distancia = distanciaEntrePontosM(leitura, referencia);
  if (!Number.isFinite(distancia)) return null;
  return {
    dLat: referencia.lat - leitura.lat,
    dLng: referencia.lng - leitura.lng,
    distanciaM: distancia
  };
};

/**
 * O desvio só vale se for plausível: um toque com o dedo a escorregar ou o mapa
 * arrastado sem querer daria dezenas de metros e deslocaria todos os cantos.
 * Acima de `DESVIO_MAXIMO_DO_PONTO_DE_REFERENCIA_M` o ecrã avisa e pede outro
 * toque, em vez de aceitar a correção.
 */
export const desvioDeReferenciaAceitavel = (
  desvio: DesvioDoPontoDeReferencia | null | undefined
): boolean =>
  !!desvio &&
  Number.isFinite(desvio.distanciaM) &&
  desvio.distanciaM <= DESVIO_MAXIMO_DO_PONTO_DE_REFERENCIA_M;

/**
 * Toques no mapa que formam a correção.
 *
 * A referência é um canto que o operador VÊ na imagem (o canto da laje), e não
 * o ponto onde está de pé: dentro de uma área coberta o operador não se
 * reconhece no satélite, e o toque «onde estou» vira adivinhação. Um só toque
 * num canto visível basta: a leitura que entra na conta já é a média da janela,
 * e o toque é sempre no mesmo pixel da imagem.
 */
export const TOQUES_DE_REFERENCIA = 1;

/** Metros por grau de latitude (valor médio, bom para poucas dezenas de metros). */
const METROS_POR_GRAU = 111_320;

/** Mediana de uma lista de números; lista vazia devolve `NaN`. */
const mediana = (valores: number[]): number => {
  if (valores.length === 0) return Number.NaN;
  const ordenados = [...valores].sort((a, b) => a - b);
  const meio = Math.floor(ordenados.length / 2);
  return ordenados.length % 2 === 1
    ? ordenados[meio]
    : (ordenados[meio - 1] + ordenados[meio]) / 2;
};

/**
 * Desvio mediano de vários toques: um valor por eixo (lat/lng), não a média das
 * distâncias. `latitudeBase` serve só para converter graus em metros na conta da
 * distância mostrada.
 */
export const desvioMediano = (
  desvios: Array<DesvioDoPontoDeReferencia | null | undefined>,
  latitudeBase: number
): DesvioDoPontoDeReferencia | null => {
  const validos = desvios.filter(
    (desvio): desvio is DesvioDoPontoDeReferencia =>
      !!desvio && Number.isFinite(desvio.dLat) && Number.isFinite(desvio.dLng)
  );
  if (validos.length === 0) return null;
  const dLat = mediana(validos.map((desvio) => desvio.dLat));
  const dLng = mediana(validos.map((desvio) => desvio.dLng));
  const metrosPorGrauDeLongitude =
    METROS_POR_GRAU * Math.max(Math.cos((Number(latitudeBase) * Math.PI) / 180), 0.01);
  return {
    dLat,
    dLng,
    distanciaM: Math.hypot(dLat * METROS_POR_GRAU, dLng * metrosPorGrauDeLongitude)
  };
};

/** Distância a partir da qual o pino mudou de sítio: o tempo parado recomeça (m). */
export const DESLOCAMENTO_QUE_RECOMECA_M = 5;

/** Tempo parado a partir do qual a leitura serve para marcar um canto (s). */
export const SEGUNDOS_PARA_PINO_ESTAVEL = 6;

/** Quanto tempo o pino está parado e se já vale a pena marcar. */
export interface EstabilidadeDoPino {
  /** Segundos desde que o pino deixou de saltar (janela da média, até 12 s). */
  segundosParado: number;
  /** Melhor precisão declarada na janela (m). */
  melhorPrecisao: number | null;
  /** Já passou tempo suficiente e a precisão serve para marcar. */
  estavel: boolean;
}

/**
 * ESTABILIDADE DO PINO — é isto que o operador espera ver antes de marcar
 * ============================================================================
 * O círculo da precisão não encolhe até metros dentro de um galpão: o satélite
 * lá dentro dá 10 a 40 m e fica. O que o ecrã pode dizer com honestidade é há
 * quanto tempo o pino está no mesmo sítio e qual foi a melhor precisão lida.
 * Parado e com a melhor leitura dentro do limite do canto, o operador sabe que
 * esperar mais não melhora.
 *
 * A conta usa a janela da média (`leiturasRef` do ecrã): a cadeia de leituras
 * para trás que não se afasta mais de `DESLOCAMENTO_QUE_RECOMECA_M` do ponto
 * atual. Devolve `null` sem leitura válida.
 */
export const estabilidadeDoPino = (
  leituras: LeituraDoSensor[],
  agoraMs: number = Date.now()
): EstabilidadeDoPino | null => {
  const validas = leituras.filter(
    (leitura) =>
      Number.isFinite(leitura.lat) &&
      Number.isFinite(leitura.lng) &&
      Number.isFinite(leitura.accuracy) &&
      leitura.accuracy > 0 &&
      Number.isFinite(leitura.em)
  );
  if (validas.length === 0) return null;

  const ultima = validas[validas.length - 1];
  let maisAntiga = ultima;
  let melhorPrecisao = ultima.accuracy;
  for (let i = validas.length - 1; i >= 0; i -= 1) {
    const leitura = validas[i];
    if (i < validas.length - 1) {
      const seguinte = validas[i + 1];
      if (distanciaEntrePontosM(leitura, seguinte) > DESLOCAMENTO_QUE_RECOMECA_M) break;
    }
    maisAntiga = leitura;
    melhorPrecisao = Math.min(melhorPrecisao, leitura.accuracy);
  }

  const segundosParado = Math.max(0, Math.round((ultima.em - maisAntiga.em) / 1000));
  // Uma última leitura velha não é pino estável: o ecrã está a mostrar o
  // passado, e marcar agora gravaria esse ponto.
  const leituraRecente = Math.abs(agoraMs - ultima.em) <= JANELA_DA_MEDIA_MS;
  const estavel =
    leituraRecente &&
    segundosParado >= SEGUNDOS_PARA_PINO_ESTAVEL &&
    melhorPrecisao <= PRECISAO_MAXIMA_DO_CANTO_M;

  return {
    segundosParado: Number.isFinite(segundosParado) ? segundosParado : 0,
    melhorPrecisao: Number.isFinite(melhorPrecisao) ? melhorPrecisao : null,
    estavel
  };
};

/** Aplica o desvio a um ponto; sem desvio devolve o mesmo ponto. */
export const aplicarDesvio = <T extends { lat: number; lng: number }>(
  ponto: T,
  desvio: DesvioDoPontoDeReferencia | null | undefined
): T =>
  desvio ? { ...ponto, lat: ponto.lat + desvio.dLat, lng: ponto.lng + desvio.dLng } : ponto;

export type OrigemDoCanto = 'mapa' | 'gps';

/** Canto marcado pelo operador. `accuracy` só existe na leitura do sensor. */
export interface CantoMarcado {
  lat: number;
  lng: number;
  accuracy?: number;
  origem: OrigemDoCanto;
  lidoEm: string;
  /**
   * Desvio (m) que foi somado à leitura do GPS com o ponto de referência do
   * operador. Só existe quando o canto foi corrigido no ecrã do contorno.
   */
  desvioM?: number;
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

/**
 * CANTO MEDIDO — mediana de leituras novas, um valor por eixo
 * ============================================================================
 * O pino ao vivo é uma média em movimento: a andar até ao canto, ele fica
 * metros atrás do operador. Por isso o canto não usa o pino: recolhe leituras
 * novas já parado no canto e fica com a mediana de cada eixo. Um valor esquisito
 * fica de fora, e o canto não herda o atraso da caminhada.
 */
export const cantoMediano = (
  leituras: LeituraDoSensor[],
  desvio?: DesvioDoPontoDeReferencia | null,
  lidoEm: Date = new Date()
): CantoMarcado | null => {
  const validas = leituras.filter(
    (leitura) =>
      Number.isFinite(leitura.lat) &&
      Number.isFinite(leitura.lng) &&
      Number.isFinite(leitura.accuracy) &&
      leitura.accuracy > 0
  );
  if (validas.length === 0) return null;
  const ponto = aplicarDesvio(
    {
      lat: mediana(validas.map((leitura) => leitura.lat)),
      lng: mediana(validas.map((leitura) => leitura.lng))
    },
    desvio ?? null
  );
  return {
    lat: ponto.lat,
    lng: ponto.lng,
    // A mediana dos erros declarados: não promete um rigor que o sensor não deu.
    accuracy: mediana(validas.map((leitura) => leitura.accuracy)),
    origem: 'gps',
    lidoEm: lidoEm.toISOString(),
    desvioM: desvio ? Number(desvio.distanciaM.toFixed(1)) : undefined
  };
};

/** Opções da medição de um canto. */
export interface OpcoesDaMedicaoDoCanto {
  /** Leituras novas que se quer juntar. Default: `LEITURAS_POR_CANTO`. */
  leituras?: number;
  /** Tempo máximo da medição (ms). Default: `TEMPO_MAXIMO_DA_MEDICAO_DO_CANTO_MS`. */
  limiteMs?: number;
  /** Relógio em ms, para o teste não esperar 12 s. Default: `Date.now`. */
  agora?: () => number;
  /** O operador pediu para cancelar. */
  cancelado?: () => boolean;
  /** Aviso de cada leitura recolhida (1 = primeira). */
  aoLer?: (recolhidas: number) => void;
}

export interface ResultadoDaMedicaoDoCanto {
  leituras: LeituraDoSensor[];
  cancelado: boolean;
  /** O tempo acabou antes de juntar todas as leituras. */
  esgotouTempo: boolean;
}

/** Falhas seguidas do sensor que terminam a medição em vez de esperar o limite. */
export const FALHAS_SEGUIDAS_DA_MEDICAO = 3;

/**
 * MEDIÇÃO DO CANTO COM LIMITE DE TEMPO — cinco leituras novas, no máximo 12 s
 * ============================================================================
 * A medição é a única leitura do sensor que corre no ecrã enquanto o operador
 * está parado no canto. Ela para por três razões: juntou as leituras, o tempo
 * acabou, ou o sensor falhou três vezes seguidas. Se o operador cancelar, a
 * função devolve o que já tem e o ecrã não grava canto nenhum.
 *
 * O tempo que resta é entregue a quem lê, para a leitura seguinte não começar
 * outra espera de 8 s quando já não há tempo.
 */
export const medirCantoComLimite = async (
  ler: (restanteMs: number) => Promise<LeituraDoSensor | null>,
  opcoes: OpcoesDaMedicaoDoCanto = {}
): Promise<ResultadoDaMedicaoDoCanto> => {
  const alvo = opcoes.leituras ?? LEITURAS_POR_CANTO;
  const limiteMs = opcoes.limiteMs ?? TEMPO_MAXIMO_DA_MEDICAO_DO_CANTO_MS;
  const agora = opcoes.agora ?? Date.now;
  const inicio = agora();
  const leituras: LeituraDoSensor[] = [];
  let falhasSeguidas = 0;

  while (leituras.length < alvo) {
    if (opcoes.cancelado?.()) return { leituras, cancelado: true, esgotouTempo: false };
    const restante = limiteMs - (agora() - inicio);
    if (restante <= 0) break;
    opcoes.aoLer?.(leituras.length + 1);
    let leitura: LeituraDoSensor | null = null;
    try {
      leitura = await ler(restante);
    } catch {
      leitura = null;
    }
    if (opcoes.cancelado?.()) return { leituras, cancelado: true, esgotouTempo: false };
    if (leitura) {
      leituras.push(leitura);
      falhasSeguidas = 0;
    } else {
      falhasSeguidas += 1;
      if (falhasSeguidas >= FALHAS_SEGUIDAS_DA_MEDICAO) break;
    }
  }

  return { leituras, cancelado: false, esgotouTempo: leituras.length < alvo };
};

const cantoValido = (canto: CantoMarcado): boolean =>
  Number.isFinite(canto.lat) &&
  Number.isFinite(canto.lng) &&
  Math.abs(canto.lat) <= 90 &&
  Math.abs(canto.lng) <= 180 &&
  !(canto.lat === 0 && canto.lng === 0);

/** Leitura de GPS aceitável para um canto: precisão finita e até 25 m. */
export const precisaoDoCantoAceitavel = (
  accuracy: number | null | undefined
): boolean => {
  const valor = Number(accuracy);
  return Number.isFinite(valor) && valor > 0 && valor <= PRECISAO_MAXIMA_DO_CANTO_M;
};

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
    // Voltar ao primeiro canto fecha o anel: não cria um canto repetido em cima
    // da porta (era o que deixava o desenho com dois pontos sobrepostos).
    if (
      uteis.length >= MINIMO_DE_CANTOS &&
      distanciaM(uteis[0], canto) < DISTANCIA_DE_FECHO_M
    ) {
      continue;
    }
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

export interface AvisoDePrecisaoDoCanto {
  /** Número do canto (1 porta, 2 direita, 3 fundo, 4 esquerda). */
  indice: number;
  accuracy: number;
  menorLadoM: number;
  limiteM: number;
}

/** Lado do contorno: o número do lado e o comprimento em metros. */
export interface LadoDoContorno {
  /** 1 = canto 1 → 2; o último lado fecha no canto 1. */
  indice: number;
  metros: number;
}

/**
 * Lados do contorno em metros: arestas entre cantos seguidos, com a aresta de
 * fecho quando o anel já existe (3 ou mais cantos).
 */
export const ladosDoContornoM = (cantos: CantoMarcado[]): LadoDoContorno[] => {
  const uteis = cantosUtilizaveis(cantos);
  if (uteis.length < 2) return [];
  const lados: LadoDoContorno[] = [];
  for (let i = 1; i < uteis.length; i += 1) {
    lados.push({ indice: i, metros: distanciaM(uteis[i - 1], uteis[i]) });
  }
  if (uteis.length >= MINIMO_DE_CANTOS) {
    lados.push({ indice: uteis.length, metros: distanciaM(uteis[uteis.length - 1], uteis[0]) });
  }
  return lados;
};

/** Menor lado do contorno em metros, ou `null` sem dois cantos. */
export const menorLadoDoContornoM = (cantos: CantoMarcado[]): number | null => {
  const lados = ladosDoContornoM(cantos);
  if (lados.length === 0) return null;
  const menor = Math.min(...lados.map((lado) => lado.metros));
  return Number.isFinite(menor) && menor > 0 ? menor : null;
};

/**
 * Nome curto do lado para o ecrã: `1→2`, `2→3`, e o último fecha no canto 1.
 * O operador lê o lado errado e sabe que parede repetir.
 */
export const rotuloDoLado = (indice: number, total: number): string => {
  // Só o anel fechado volta ao canto 1: com dois cantos há uma parede só.
  const fecha = total >= MINIMO_DE_CANTOS && indice >= total;
  return `${indice}→${fecha ? 1 : indice + 1}`;
};

/**
 * Primeiro lado abaixo do mínimo gravável, ou `null` quando todos servem.
 * O ecrã usa-o para recusar a gravação e dizer qual é o lado curto.
 */
export const ladoCurtoDoContorno = (cantos: CantoMarcado[]): LadoDoContorno | null =>
  ladosDoContornoM(cantos).find((lado) => lado.metros < LADO_MINIMO_DO_CONTORNO_M) ?? null;

/**
 * Cantos lidos com GPS cuja precisão passa de metade do menor lado.
 *
 * O erro do canto pode deslocar a parede mais do que meia parede e trocar a
 * ordem dos cantos. O ecrã avisa o auditor para repetir a leitura ou marcar
 * o canto no mapa de satélite. O aviso não bloqueia a gravação.
 */
export const cantosComPrecisaoAcimaDeMetadeDoMenorLado = (
  cantos: CantoMarcado[]
): AvisoDePrecisaoDoCanto[] => {
  const menorLadoM = menorLadoDoContornoM(cantos);
  if (menorLadoM === null) return [];
  const limiteM = menorLadoM / 2;
  const uteis = cantosUtilizaveis(cantos);
  const avisos: AvisoDePrecisaoDoCanto[] = [];
  uteis.forEach((canto, indice) => {
    if (canto.origem !== 'gps') return;
    const accuracy = Number(canto.accuracy);
    if (!Number.isFinite(accuracy) || accuracy <= 0) return;
    if (accuracy > limiteM) {
      avisos.push({ indice: indice + 1, accuracy, menorLadoM, limiteM });
    }
  });
  return avisos;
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

const pontoValido = (lat: number, lng: number): boolean =>
  Number.isFinite(lat) &&
  Number.isFinite(lng) &&
  Math.abs(lat) <= 90 &&
  Math.abs(lng) <= 180 &&
  !(lat === 0 && lng === 0);

export interface PontoClassificavel {
  lat: number;
  lng: number;
  /** Precisão declarada da leitura; não entra na decisão. */
  accuracy?: number | null;
}

/**
 * REGRA ÚNICA DO CONTORNO: o polígono desenhado pelo auditor decide sozinho.
 * O ativo está DENTRO quando o seu ponto cai no polígono. A precisão declarada
 * da leitura e o erro dos cantos não mudam a classe: dentro é dentro, fora é
 * fora. Sem contorno válido não há dentro nem fora (`false`).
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
  return turf.booleanPointInPolygon(turf.point([lng, lat]), poligono);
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
  // Mais do que 4 cantos só aparece em locais irregulares: o nome é genérico.
  return `CANTO ${indice + 1}`;
};
