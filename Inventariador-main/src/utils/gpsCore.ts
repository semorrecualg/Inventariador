/**
 * Núcleo único de GPS do app — validação, qualidade e estabilização.
 *
 * REGRA DE OURO: coordenada só entra no inventário, na âncora ou no Mapa de
 * Calor se passar por aqui. Nada de `Math.random()`, nada de "chute" na âncora
 * da unidade: se o sensor não entregou uma leitura utilizável, o resultado é
 * `null` e a tela mostra "sem sinal" — nunca um ponto inventado no mapa.
 *
 * Este módulo é puro (sem React, sem Capacitor, sem storage) para poder ser
 * usado por componentes, serviços e testes sem efeitos colaterais.
 *
 * @see docs/GPS_ANCORA_E_MAPA_DE_CALOR.md
 */

/** Uma leitura de GPS já normalizada. */
export interface GpsFix {
  /** Latitude em graus decimais (WGS-84). */
  lat: number;
  /** Longitude em graus decimais (WGS-84). */
  lng: number;
  /** Precisão horizontal informada pelo sensor, em metros. */
  accuracy: number;
  /**
   * `sensor`  → leitura real do aparelho.
   * `synthetic` → coordenada de contingência (âncora/admin/sandbox). NUNCA deve
   * ser gravada como localização do ativo nem alimentar o mapa de calor.
   */
  source: 'sensor' | 'synthetic';
  /** Epoch em ms do momento da leitura. */
  at: number;
  /** Altitude em metros, quando o aparelho informa. */
  altitude?: number | null;
}

/** Faixas de precisão (metros) usadas como contrato em todo o app. */
export const GPS_ACCURACY = {
  /** Precisão exigida para carimbar a posição de um ativo no mapa de calor. */
  COLLECT: 50,
  /** Acima disto a leitura é ruído de rede/ célula e é descartada. */
  DISCARD: 150,
  /** Distância a partir da qual uma leitura é considerada salto impossível. */
  MAX_JUMP_METERS: 300,
} as const

/**
 * Faixas de qualidade de um ponto do ativo (metros).
 * A qualidade sai da precisão já gravada em `_gps_accuracy`.
 */
export const GPS_QUALITY = {
  /** Ponto bom: precisão até 10 m. */
  BOA: 10,
  /** Ponto médio: acima de 10 m até 25 m. */
  MEDIA: 25,
  /** Ponto fraco: acima de 25 m até `GPS_ACCURACY.COLLECT` (50 m). */
  FRACA: GPS_ACCURACY.COLLECT,
} as const;

export type QualidadeDoPontoGps = 'boa' | 'media' | 'fraca' | null;

/**
 * Classifica a precisão de um ponto em «boa», «media» ou «fraca».
 *
 * Valores ausentes, zero, negativos ou acima de 50 m devolvem `null` — o
 * ponto existe (pino manual, por exemplo) mas não tem qualidade de sensor a
 * declarar. Nunca inventa uma classe para uma precisão que não foi lida.
 */
export const classificarQualidadeGps = (accuracy: unknown): QualidadeDoPontoGps => {
  if (accuracy === null || accuracy === undefined || accuracy === '') return null;
  const acc = Number(accuracy);
  if (!Number.isFinite(acc) || acc <= 0) return null;
  if (acc <= GPS_QUALITY.BOA) return 'boa';
  if (acc <= GPS_QUALITY.MEDIA) return 'media';
  if (acc <= GPS_QUALITY.FRACA) return 'fraca';
  return null;
};

/** Intervalo mínimo (ms) entre duas gravações de posição do mesmo ativo. */
const GPS_MIN_INTERVAL_MS = 30_000;

/** Deslocamento mínimo (m) para considerar que o aparelho realmente se moveu. */
const GPS_MIN_MOVE_METERS = 5;

/**
 * Coordenada geograficamente válida e utilizável.
 *
 * Rejeita: não numérico, NaN, infinito, fora das faixas de latitude/longitude,
 * e o par (0, 0) — que é o "null disfarçado" clássico de sensor sem fix.
 */
export const isValidCoordinate = (lat: unknown, lng: unknown): boolean => {
  const la = Number(lat);
  const lo = Number(lng);
  if (!Number.isFinite(la) || !Number.isFinite(lo)) return false;
  if (la < -90 || la > 90 || lo < -180 || lo > 180) return false;
  if (la === 0 && lo === 0) return false;
  return true;
};

/**
 * A leitura tem precisão declarada e dentro do limite pedido?
 * `maxAccuracyM` default = `GPS_ACCURACY.COLLECT`.
 */
export const isPreciseFix = (
  fix: Pick<GpsFix, 'accuracy'> | null | undefined,
  maxAccuracyM: number = GPS_ACCURACY.COLLECT
): boolean => {
  if (!fix) return false;
  const acc = Number(fix.accuracy);
  return Number.isFinite(acc) && acc > 0 && acc <= maxAccuracyM;
};

/** Precisão máxima aceita numa leitura que entra na média (m). */
export const PRECISAO_MAXIMA_DA_MEDIA_M = GPS_ACCURACY.COLLECT;

/** Mínimo de leituras boas para formar a posição média. */
export const MINIMO_DE_LEITURAS_DA_MEDIA = 2;

/** Resultado da média de várias leituras reais do sensor. */
export interface GpsMediaFix {
  lat: number;
  lng: number;
  /** Precisão conservadora: erro combinado das leituras ou dispersão medida. */
  accuracy: number;
  /** Quantidade de leituras boas que entraram na média. */
  leituras: number;
  /** Maior distância de uma leitura ao ponto médio (m). */
  dispersaoM: number;
}

/**
 * Média de várias leituras reais do sensor.
 *
 * Recusa leituras nulas, sintéticas, com coordenada inválida ou com precisão
 * acima de `precisaoMaximaM` (por omissão, `GPS_ACCURACY.COLLECT` = 50 m).
 * Exige pelo menos `minimo` leituras aceitas; senão devolve `null` — sem leitura
 * boa não há posição.
 *
 * A média é a mesma dos cantos do contorno (`consolidarLeituras`): ponderada
 * por 1/erro², com o piso do erro. A precisão final é conservadora: nunca é
 * menor do que a consolidada nem do que a dispersão das leituras em relação ao
 * ponto médio.
 */
export const mediaDeLeiturasGps = (
  leituras: Array<Partial<GpsFix> | null | undefined>,
  opcoes: { precisaoMaximaM?: number; minimo?: number; dispersaoMaximaM?: number } = {}
): GpsMediaFix | null => {
  const precisaoMaximaM = opcoes.precisaoMaximaM ?? PRECISAO_MAXIMA_DA_MEDIA_M;
  const minimo = opcoes.minimo ?? MINIMO_DE_LEITURAS_DA_MEDIA;
  const aceitas: Array<{ lat: number; lng: number; accuracy: number }> = [];
  for (const leitura of leituras ?? []) {
    if (!leitura) continue;
    if (leitura.source !== undefined && leitura.source !== 'sensor') continue;
    const lat = Number(leitura.lat);
    const lng = Number(leitura.lng);
    const accuracy = Number(leitura.accuracy);
    if (!isValidCoordinate(lat, lng)) continue;
    if (!Number.isFinite(accuracy) || accuracy <= 0 || accuracy > precisaoMaximaM) continue;
    aceitas.push({ lat, lng, accuracy });
  }
  if (aceitas.length < Math.max(1, minimo)) return null;
  const n = aceitas.length;
  const consolidada = consolidarLeituras(aceitas.map((a) => ({ ...a, em: 0 })));
  if (!consolidada) return null;
  const { lat, lng } = consolidada;
  const dispersaoM = aceitas.reduce(
    (maior, a) => Math.max(maior, distanceMeters(a, { lat, lng })),
    0
  );
  // Leituras muito espalhadas não formam um ponto confiável: o conjunto inteiro
  // é recusado quando a dispersão passa do limite pedido (ex.: 8 m na captura
  // do ativo). Sem limite, a dispersão só entra na precisão final.
  if (opcoes.dispersaoMaximaM !== undefined && dispersaoM > opcoes.dispersaoMaximaM) return null;
  const accuracy = Math.max(consolidada.accuracy, dispersaoM);
  return { lat, lng, accuracy, leituras: n, dispersaoM };
};

/** Distância em metros entre dois pontos (Haversine). */
export const distanceMeters = (a: { lat: number; lng: number }, b: { lat: number; lng: number }): number => {
  const R = 6_371_000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
};

/**
 * CONSOLIDAÇÃO DAS LEITURAS DO SENSOR — procedimento único do app
 * ============================================================================
 * Uma leitura isolada do GPS tem ruído: o aparelho devolve valores a 10–15 m
 * de erro que saltam de ciclo para ciclo, mesmo com o operador parado. A média
 * das últimas leituras, ponderada pelo erro de cada uma, aproxima o ponto real
 * e baixa o erro indicado.
 *
 * É a MESMA conta no canto do contorno e na leitura do ativo no inventário.
 * Nunca promete mais do que metade do melhor erro lido: leituras seguidas do
 * mesmo sensor não são independentes, e dividir por √n mentiria ao auditor.
 */
export interface LeituraDoSensor {
  lat: number;
  lng: number;
  accuracy: number;
  /** Epoch em ms do momento da leitura. */
  em: number;
}

/** Leituras mais velhas do que isto já não descrevem o ponto onde o operador está (ms). */
export const JANELA_DA_MEDIA_MS = 12000;

/** Teto de leituras na média: mais do que isto não melhora e trava o pino. */
export const MAXIMO_DE_LEITURAS = 6;

/** Média ponderada (1/erro²) das leituras; `null` sem leitura válida. */
export const consolidarLeituras = (
  leituras: LeituraDoSensor[]
): { lat: number; lng: number; accuracy: number } | null => {
  let somaDosPesos = 0;
  let lat = 0;
  let lng = 0;
  let melhorErro = Number.POSITIVE_INFINITY;
  for (const leitura of leituras) {
    if (
      !Number.isFinite(leitura.lat) ||
      !Number.isFinite(leitura.lng) ||
      !Number.isFinite(leitura.accuracy) ||
      leitura.accuracy <= 0
    ) {
      continue;
    }
    const peso = 1 / (leitura.accuracy * leitura.accuracy);
    somaDosPesos += peso;
    lat += leitura.lat * peso;
    lng += leitura.lng * peso;
    melhorErro = Math.min(melhorErro, leitura.accuracy);
  }
  if (somaDosPesos === 0) return null;
  const erroDaMedia = 1 / Math.sqrt(somaDosPesos);
  return {
    lat: lat / somaDosPesos,
    lng: lng / somaDosPesos,
    accuracy: Math.max(melhorErro / 2, erroDaMedia, 2)
  };
};

/**
 * Junta a leitura nova à janela de 12 s.
 *
 * NÃO há recomeço por distância. As leituras do contorno chegam a cada 1,2 s e,
 * quando o pino é comparado com a média da janela (que fica para trás), um
 * simples ruído de ±3 m já ultrapassava os 5 m com o operador PARADO: o
 * reinício disparava a cada poucas leituras e a janela nunca chegava a fazer
 * média. Uma caminhada normal também não dá 5 m entre duas leituras de 1,2 s.
 *
 * A janela é limitada por dois cortes que chegam para o ruído:
 *  - tempo: leituras mais velhas do que `JANELA_DA_MEDIA_MS` saem da conta;
 *  - dispersão: a média recusa o conjunto espalhado (`dispersaoMaximaM` em
 *    `mediaDeLeiturasGps`) em vez de reiniciar a janela.
 */
export const juntarLeitura = (
  atuais: LeituraDoSensor[],
  nova: LeituraDoSensor
): LeituraDoSensor[] => {
  const recentes = atuais.filter((leitura) => nova.em - leitura.em <= JANELA_DA_MEDIA_MS);
  return [...recentes, nova].slice(-MAXIMO_DE_LEITURAS);
};

/**
 * PODA DA JANELA — leitura fora da nuvem não entra na média
 * ============================================================================
 * O sensor de telemóvel não salta sozinho 15 m num segundo e volta: quando o
 * pino "pulsa" com o operador parado, há duas nuvens de leituras (satélite e
 * rede/Wi-Fi, por exemplo) e a média oscila entre elas. Uma leitura que fica
 * fora da nuvem atual é descartada em vez de arrastar o ponto médio.
 *
 * O limite é a distância maior entre `DISTANCIA_MINIMA_FORA_DA_NUVEM_M` e o
 * dobro do erro que a própria leitura declara: quem diz que duvida de 30 m não
 * pode ser recusado por estar a 20 m do centro.
 */
export const DISTANCIA_MINIMA_FORA_DA_NUVEM_M = 10;

/**
 * A leitura está dentro da nuvem que forma o ponto médio?
 * Sem nuvem (janela vazia) tudo entra: não há contra o que comparar.
 */
export const leituraDentroDaNuvem = (
  consolidada: { lat: number; lng: number } | null | undefined,
  leitura: { lat: number; lng: number; accuracy?: number },
  opcoes: { minimoM?: number } = {}
): boolean => {
  if (!consolidada) return true;
  const minimo = opcoes.minimoM ?? DISTANCIA_MINIMA_FORA_DA_NUVEM_M;
  const erro = Number(leitura.accuracy);
  const limite = Math.max(minimo, Number.isFinite(erro) && erro > 0 ? 2 * erro : minimo);
  return distanceMeters(consolidada, leitura) <= limite;
};

/**
 * PODA SÓ COM O OPERADOR PARADO
 * ============================================================================
 * A poda da nuvem existe para o pino não pulsar com o operador parado. A andar
 * até ao canto, o deslocamento é real: podar recusava 2 leituras e congelava o
 * pino a metros do canto. Com o operador em movimento a nuvem recomeça, em vez
 * de recusar a leitura.
 */

/**
 * Deslocamento líquido mínimo para falar de caminhada (m). Abaixo disto o
 * operador está parado ou o sensor só tremeu.
 */
export const DESLOCAMENTO_MINIMO_DE_CAMINHADA_M = 3;

/**
 * Índice de reta: deslocamento líquido dividido pelo percurso percorrido.
 *
 * Quem anda em direção ao canto faz um caminho quase reto (índice perto de 1).
 * O ruído do sensor com o operador parado salta de um lado para o outro: o
 * percurso é longo e o deslocamento líquido é curto (índice baixo). Uma
 * leitura isolada nunca decide; a janela inteira decide.
 */
export const INDICE_DE_RETA_DA_CAMINHADA = 0.5;

/** A janela de leituras mostra o operador a andar até ao canto? */
export const operadorEmMovimento = (
  ultimas: LeituraDoSensor[],
  leitura: { lat: number; lng: number; em: number },
  opcoes: { deslocamentoMinimoM?: number; indice?: number } = {}
): boolean => {
  const validas = ultimas
    .filter((candidata) => Number.isFinite(candidata.lat) && Number.isFinite(candidata.lng))
    .sort((a, b) => a.em - b.em);
  if (validas.length < 2) return false;
  const pontos = [...validas, leitura];
  const deslocamento = distanceMeters(pontos[0], pontos[pontos.length - 1]);
  if (deslocamento < (opcoes.deslocamentoMinimoM ?? DESLOCAMENTO_MINIMO_DE_CAMINHADA_M)) {
    return false;
  }
  let percurso = 0;
  for (let i = 1; i < pontos.length; i += 1) {
    percurso += distanceMeters(pontos[i - 1], pontos[i]);
  }
  if (percurso <= 0) return false;
  return deslocamento / percurso >= (opcoes.indice ?? INDICE_DE_RETA_DA_CAMINHADA);
};

/**
 * Melhor precisão DECLARADA pelo sensor na janela (m), ou `null`.
 *
 * A média baixa o erro indicado (1/√n), mas leituras seguidas do mesmo sensor
 * não são independentes: mostrar 3 m quando o sensor nunca declarou menos de
 * 7 m promete ao auditor um rigor que ele não tem. O ecrã usa este valor como
 * piso da precisão mostrada.
 */
export const precisaoDaJanela = (leituras: LeituraDoSensor[]): number | null => {
  let melhor = Number.POSITIVE_INFINITY;
  for (const leitura of leituras) {
    const erro = Number(leitura.accuracy);
    if (!Number.isFinite(erro) || erro <= 0) continue;
    melhor = Math.min(melhor, erro);
  }
  return Number.isFinite(melhor) ? melhor : null;
};

interface JitterOptions {
  /** Precisão máxima aceita (m). Default: `GPS_ACCURACY.COLLECT`. */
  maxAccuracyM?: number;
  /** Salto máximo aceito entre duas leituras (m). Default: `MAX_JUMP_METERS`. */
  maxJumpMeters?: number;
  /** Intervalo mínimo entre leituras aceitas (ms). Default: `GPS_MIN_INTERVAL_MS`. */
  minIntervalMs?: number;
  /** Deslocamento mínimo para valer como nova leitura (m). Default: `MIN_MOVE_METERS`. */
  minMoveMeters?: number;
}

/**
 * Filtro anti-jitter com histerese.
 *
 * O sensor de celular oscila alguns metros mesmo parado, e a rede celular
 * "salta" centenas de metros. Este filtro descarta:
 *  - leitura inválida ou imprecisa demais;
 *  - leitura repetida (mesmo lugar, pouco tempo);
 *  - salto grande demais para o tempo decorrido (impossível fisicamente).
 *
 * A leitura aceita anterior fica disponível em `last` e é ela que deve ser
 * usada para gravar posição — não a leitura bruta.
 */
export class GpsJitterFilter {
  private last: GpsFix | null = null;
  private readonly opts: Required<JitterOptions>;

  constructor(options: JitterOptions = {}) {
    this.opts = {
      maxAccuracyM: options.maxAccuracyM ?? GPS_ACCURACY.COLLECT,
      maxJumpMeters: options.maxJumpMeters ?? GPS_ACCURACY.MAX_JUMP_METERS,
      minIntervalMs: options.minIntervalMs ?? GPS_MIN_INTERVAL_MS,
      minMoveMeters: options.minMoveMeters ?? GPS_MIN_MOVE_METERS,
    };
  }

  /** Última leitura aceita (ou `null`). */
  get lastAccepted(): GpsFix | null {
    return this.last;
  }

  reset(): void {
    this.last = null;
  }

  /**
   * Decide se a leitura pode ser usada. Devolve `true` quando aceita — e então
   * passa a ser a nova referência.
   */
  accept(fix: GpsFix | null | undefined, now: number = Date.now()): boolean {
    if (!fix) return false;
    if (fix.source !== 'sensor') return false;
    if (!isValidCoordinate(fix.lat, fix.lng)) return false;
    if (!isPreciseFix(fix, this.opts.maxAccuracyM)) return false;

    if (!this.last) {
      this.last = { ...fix, at: now };
      return true;
    }

    const elapsed = Math.max(0, now - this.last.at);
    const moved = distanceMeters(this.last, fix);

    if (elapsed < this.opts.minIntervalMs && moved < this.opts.minMoveMeters) {
      return false;
    }

    // Salto grande em pouco tempo = ruído de célula, não deslocamento real.
    const maxSpeedMps = 15; // ~54 km/h — teto generoso para auditor a pé/veículo interno
    const allowed = Math.min(
      this.opts.maxJumpMeters,
      maxSpeedMps * Math.max(elapsed / 1000, 1)
    );
    if (moved > allowed) return false;

    this.last = { ...fix, at: now };
    return true;
  }
}

/**
 * Converte o que veio do sensor (Web/Capacitor) num `GpsFix` ou `null`.
 * Única porta de entrada aceita pelos serviços.
 */
export const toGpsFix = (
  coords: { latitude?: unknown; longitude?: unknown; accuracy?: unknown; altitude?: unknown } | null | undefined,
  at: number = Date.now()
): GpsFix | null => {
  if (!coords) return null;
  const lat = Number(coords.latitude);
  const lng = Number(coords.longitude);
  const accuracy = Number(coords.accuracy);
  if (!isValidCoordinate(lat, lng)) return null;
  if (!Number.isFinite(accuracy) || accuracy <= 0) return null;
  const altitude = coords.altitude === null || coords.altitude === undefined ? null : Number(coords.altitude);
  return {
    lat,
    lng,
    accuracy,
    altitude: Number.isFinite(altitude as number) ? (altitude as number) : null,
    source: 'sensor',
    at,
  };
};
