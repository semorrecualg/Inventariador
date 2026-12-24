/**
 * COLCHA HEXAGONAL H3 — o inventário lido em retalhos
 * ============================================================================
 * Cada ativo bipado com GPS vira uma célula hexagonal da rede Uber H3. O
 * conjunto das células ocupadas por ativos do MESMO endereço é a «colcha de
 * retalhos» desse endereço; a fusão das bordas externas dessas células desenha
 * o perímetro real e a área em m², sem nuvem convexa nem círculo de
 * contingência.
 *
 * Regras (uma vez, fora do React e testável):
 *   1. leitura com `accuracy` acima de `PRECISAO_MAXIMA_M` é descartada — um
 *      ponto a 40 m de erro pintaria hexágonos que o ativo não ocupa;
 *   2. `latLngToCell` na resolução escolhida (12, 13 ou 14), com a contagem de
 *      ativos por célula;
 *   3. lacunas internas: `gridDisk(célula, 1)` acrescenta as células vizinhas
 *      que tenham pelo menos DOIS lados ocupados pelo mesmo endereço — fecha o
 *      corredor entre prateleiras sem inflar a borda (uma saliência de um só
 *      lado não entra);
 *   4. `cellsToMultiPolygon(células, true)` devolve o contorno exato (formato
 *      GeoJSON) e `cellArea(célula, 'm2')` a área de cada retalho.
 *
 * Nada aqui lê a base, o mapa ou a rede: entram pontos, saem hexágonos e
 * GeoJSON. Nenhum valor financeiro — o calor mede QUANTIDADE de ativos.
 */
import { cellArea, cellsToMultiPolygon, gridDisk, latLngToCell } from 'h3-js';
import type { Feature, FeatureCollection, MultiPolygon } from 'geojson';
import { pontoDentroDoContorno, type ContornoDoEndereco } from './contornoDoEndereco';

/** Leitura de um ativo no campo — a matéria-prima da colcha. */
export interface AssetScanPoint {
  /** Identificador do ativo (etiqueta ou chave). */
  id: string;
  /** Chave do endereço; é o que separa uma colcha da outra. */
  enderecoId: string;
  /** Nome legível do endereço (chip, perímetro e tooltip). */
  enderecoNome: string;
  lat: number;
  lng: number;
  /** Precisão horizontal em metros. Ausente = não declarada. */
  accuracy?: number;
  /**
   * Instante da leitura (ms). Só o pipeline por área o usa, para recusar
   * saltos cinemáticos entre leituras consecutivas; ausente = salto não medido.
   */
  timestamp?: number;
}

/** Resoluções oferecidas na UI (área média por hexágono). */
export type ResolucaoDoRetalho = 12 | 13 | 14;

/** Acima disto a leitura distorce a colcha e não entra. */
export const PRECISAO_MAXIMA_M = 20;

/** Resolução padrão: galpões e pátios pequenos (~43 m² por retalho). */
export const RESOLUCAO_PADRAO: ResolucaoDoRetalho = 13;

export const RESOLUCOES_DO_RETALHO: ReadonlyArray<{
  valor: ResolucaoDoRetalho;
  rotulo: string;
  areaMediaM2: number;
}> = [
  { valor: 14, rotulo: 'Sala', areaMediaM2: 6 },
  { valor: 13, rotulo: 'Galpão', areaMediaM2: 43 },
  { valor: 12, rotulo: 'Pátio', areaMediaM2: 307 }
];

/** Um retalho no mapa: uma célula H3 e quantos ativos caíram nela. */
export interface RetalhoH3 {
  h3Index: string;
  enderecoId: string;
  enderecoNome: string;
  /** 0 nas células de preenchimento estrutural (corredor fechado). */
  assetCount: number;
  /** `true` quando a célula foi acrescentada para fechar uma lacuna. */
  preenchimento: boolean;
  /** Área da célula em m² (a mesma que entra no total do endereço). */
  areaM2: number;
}

/** Resumo de um endereço já processado. */
export interface EnderecoProcessado {
  enderecoId: string;
  enderecoNome: string;
  /** Células únicas (com ativos + preenchimento). */
  celulas: string[];
  /** Área de todas as células do endereço, em m². */
  areaTotalM2: number;
  /** Área só das células que têm pelo menos um ativo. */
  areaComAtivosM2: number;
  /** Ativos válidos que entraram na colcha. */
  totalAtivos: number;
  retalhos: number;
}

/** Saída completa do pipeline. */
export interface InventarioH3 {
  retalhos: RetalhoH3[];
  /** Um contorno (MultiPolygon) por endereço, pronto para o GeoJsonLayer. */
  perimetros: FeatureCollection<
    MultiPolygon,
    { enderecoId: string; enderecoNome: string; areaTotalM2: number; totalAtivos: number }
  >;
  enderecos: EnderecoProcessado[];
  totalEnderecos: number;
  totalAtivos: number;
  /** Soma da área de todos os endereços, em m². */
  areaTotalM2: number;
  /** Leituras descartadas por precisão acima do limite. */
  descartadosPorPrecisao: number;
  /** Leituras descartadas por coordenada impossível. */
  descartadosPorCoordenada: number;
  resolucao: ResolucaoDoRetalho;
}

export interface OpcoesDoInventario {
  resolution?: ResolucaoDoRetalho;
  /** Fechar corredores internos com `gridDisk` (padrão: sim). */
  preencherLacunas?: boolean;
  /** Limite de precisão em metros (padrão: 20). */
  precisaoMaximaM?: number;
}

/** Escala de calor por quantidade de ativos, na ordem em que se lê. */
export const CORES_DO_CALOR: ReadonlyArray<{
  limite: number;
  rotulo: string;
  cor: [number, number, number, number];
}> = [
  { limite: 0, rotulo: 'Área vazia', cor: [148, 163, 184, 45] },
  { limite: 1, rotulo: 'Baixa (1-3)', cor: [52, 211, 153, 160] },
  { limite: 4, rotulo: 'Média (4-10)', cor: [250, 204, 21, 180] },
  { limite: 11, rotulo: 'Alta (11-25)', cor: [249, 115, 22, 200] },
  { limite: 26, rotulo: 'Crítica (25+)', cor: [239, 68, 68, 220] }
];

/** Cor de preenchimento de um retalho, pela quantidade de ativos. */
export const corDoRetalho = (assetCount: number): [number, number, number, number] => {
  const contagem = Number.isFinite(assetCount) ? Math.max(0, assetCount) : 0;
  if (contagem === 0) return CORES_DO_CALOR[0].cor;
  if (contagem <= 3) return CORES_DO_CALOR[1].cor;
  if (contagem <= 10) return CORES_DO_CALOR[2].cor;
  if (contagem <= 25) return CORES_DO_CALOR[3].cor;
  return CORES_DO_CALOR[4].cor;
};

/** Área legível: m² abaixo de 1 ha, hectares acima (2 casas). */
export const formatarAreaInventariada = (m2: number): string => {
  const area = Number.isFinite(m2) ? Math.max(0, m2) : 0;
  if (area >= 10_000) {
    return `${(area / 10_000).toLocaleString('pt-BR', { maximumFractionDigits: 2 })} ha`;
  }
  return `${Math.round(area).toLocaleString('pt-BR')} m²`;
};

/** Coordenada utilizável: finita, dentro do planeta e fora do «(0, 0)». */
export const pontoUtilizavel = (ponto: AssetScanPoint): boolean =>
  Number.isFinite(ponto.lat) &&
  Number.isFinite(ponto.lng) &&
  Math.abs(ponto.lat) <= 90 &&
  Math.abs(ponto.lng) <= 180 &&
  !(ponto.lat === 0 && ponto.lng === 0);

export interface PontosDoInventario {
  /** Leituras que entram na colcha (coordenada sã e precisão aceitável). */
  validos: AssetScanPoint[];
  descartadosPorPrecisao: number;
  descartadosPorCoordenada: number;
}

/**
 * Separa o que entra do que distorce.
 *
 * A mesma regra serve o pipeline e a camada de pontos individuais: se o mapa
 * desenhasse um ponto que a colcha recusou, o utilizador via um ativo que não
 * conta para a área.
 */
export const filtrarPontosDoInventario = (
  pontos: AssetScanPoint[],
  precisaoMaximaM: number = PRECISAO_MAXIMA_M
): PontosDoInventario => {
  const filtrados: PontosDoInventario = {
    validos: [],
    descartadosPorPrecisao: 0,
    descartadosPorCoordenada: 0
  };
  for (const ponto of Array.isArray(pontos) ? pontos : []) {
    if (!pontoUtilizavel(ponto)) {
      filtrados.descartadosPorCoordenada += 1;
      continue;
    }
    const precisao = Number(ponto.accuracy);
    if (Number.isFinite(precisao) && precisao > precisaoMaximaM) {
      filtrados.descartadosPorPrecisao += 1;
      continue;
    }
    filtrados.validos.push(ponto);
  }
  return filtrados;
};

/**
 * Pontos aceites com contorno marcado à mão: o desenho decide sozinho.
 *
 * Sem contorno, mantém-se o corte de precisão (`aceitosPorPrecisao`). Com
 * contorno, o corte de 20 m deixa de valer: o ativo dentro do polígono entra
 * mesmo com precisão acima de 20 m, e o ativo fora do polígono sai mesmo com
 * precisão boa. A coordenada tem de continuar válida.
 */
export const aceitarPontosDoContorno = (
  aceitosPorPrecisao: AssetScanPoint[],
  todos: AssetScanPoint[],
  contornosPorEndereco: ReadonlyMap<string, ContornoDoEndereco>
): AssetScanPoint[] => {
  const resultado = (Array.isArray(aceitosPorPrecisao) ? aceitosPorPrecisao : []).filter(
    ponto => !contornosPorEndereco.has(ponto.enderecoId)
  );
  for (const ponto of Array.isArray(todos) ? todos : []) {
    const contorno = contornosPorEndereco.get(ponto.enderecoId);
    if (!contorno) continue;
    if (!pontoUtilizavel(ponto)) continue;
    if (pontoDentroDoContorno(contorno, { lat: ponto.lat, lng: ponto.lng })) {
      resultado.push(ponto);
    }
  }
  return resultado;
};

/**
 * O QUE O GPS ENTREGOU — a qualidade das leituras que montaram a colcha.
 *
 * Sem estes números o mapa mostra um desenho e esconde a razão dele: quinze
 * ativos inventariados numa sala saem espalhados porque parte das leituras veio
 * com dezenas de metros de erro, e não porque o retalho esteja errado. A
 * mediana diz a precisão típica; o descarte diz quantas leituras ficaram de
 * fora (e portanto explicam a diferença entre «inventariados» e «no retalho»).
 */
export interface QualidadeDoGps {
  /** Leituras recebidas, todas. */
  lidas: number;
  /** Leituras com coordenada sã e precisão dentro do limite. */
  utilizaveis: number;
  /** Descartadas por coordenada impossível (inclui o par 0,0). */
  descartadasPorCoordenada: number;
  /** Descartadas por precisão declarada acima do limite. */
  descartadasPorPrecisao: number;
  /** Total descartado (as duas razões). */
  descartadas: number;
  /** Leituras utilizáveis que não declaram precisão (registo legado). */
  semPrecisao: number;
  /** Mediana da precisão declarada, em metros; `null` sem amostras. */
  precisaoMedianaM: number | null;
  /** Mediana da precisão das leituras DESCARTADAS (m); `null` sem amostras. */
  precisaoMedianaDescartadaM: number | null;
}

/** Mediana arredondada de uma lista de números; `null` quando está vazia. */
const medianaDe = (valores: number[]): number | null => {
  if (valores.length === 0) return null;
  const ordenados = [...valores].sort((a, b) => a - b);
  const meio = Math.floor(ordenados.length / 2);
  const mediana =
    ordenados.length % 2 === 1
      ? ordenados[meio]
      : (ordenados[meio - 1] + ordenados[meio]) / 2;
  return Math.round(mediana);
};

/** Lê a precisão das leituras: o que entrou, o que caiu e a mediana. */
export const qualidadeDoGps = (
  pontos: AssetScanPoint[],
  precisaoMaximaM: number = PRECISAO_MAXIMA_M
): QualidadeDoGps => {
  const filtro = filtrarPontosDoInventario(pontos, precisaoMaximaM);
  const declaradas: number[] = [];
  const declaradasDescartadas: number[] = [];
  let semPrecisao = 0;

  for (const ponto of filtro.validos) {
    const precisao = Number(ponto.accuracy);
    if (Number.isFinite(precisao) && precisao > 0) declaradas.push(precisao);
    else semPrecisao += 1;
  }

  for (const ponto of Array.isArray(pontos) ? pontos : []) {
    const precisao = Number(ponto.accuracy);
    if (!Number.isFinite(precisao) || precisao <= precisaoMaximaM) continue;
    declaradasDescartadas.push(precisao);
  }

  return {
    lidas: Array.isArray(pontos) ? pontos.length : 0,
    utilizaveis: filtro.validos.length,
    descartadasPorCoordenada: filtro.descartadosPorCoordenada,
    descartadasPorPrecisao: filtro.descartadosPorPrecisao,
    descartadas: filtro.descartadosPorCoordenada + filtro.descartadosPorPrecisao,
    semPrecisao,
    precisaoMedianaM: medianaDe(declaradas),
    precisaoMedianaDescartadaM: medianaDe(declaradasDescartadas)
  };
};

/**
 * AVISO EXPLÍCITO: todas as leituras ficaram fora do limite de precisão.
 *
 * Sem isto o ecrã ficava vazio — hexágonos, perímetro e retalhos a zero — e a
 * única explicação era um contador no rodapé. Devolve `null` quando há pelo
 * menos uma leitura utilizável (aí não há nada a avisar).
 */
export const avisoDeLeiturasForaDoLimite = (
  qualidade: QualidadeDoGps,
  precisaoMaximaM: number = PRECISAO_MAXIMA_M
): string | null => {
  if (qualidade.utilizaveis > 0) return null;
  if (qualidade.descartadasPorPrecisao === 0) return null;

  const total = qualidade.descartadasPorPrecisao;
  const leituras = total === 1 ? '1 leitura ficou' : `${total} leituras ficaram`;
  const mediana = qualidade.precisaoMedianaDescartadaM;
  const erroTipico = mediana === null ? '' : ` (mediana ±${mediana} m)`;

  return `${leituras} fora da colcha por precisão acima de ${precisaoMaximaM} m${erroTipico}. Nada foi apagado: repita as leituras com melhor sinal — parado, sem cobertura, e alguns segundos de fix antes de bipar.`;
};

/**
 * Células que fecham lacunas internas.
 *
 * Um corredor entre duas filas de ativos é uma célula com dois vizinhos
 * ocupados; uma saliência é uma célula com um só. Exigir dois lados ocupados
 * fecha o corredor sem alargar a borda do endereço — a colcha fica contínua,
 * o perímetro continua a ser o que as leituras desenharam.
 */
const celulasDePreenchimento = (ocupadas: Set<string>): string[] => {
  const lados = new Map<string, number>();
  for (const celula of ocupadas) {
    for (const vizinha of gridDisk(celula, 1)) {
      if (ocupadas.has(vizinha)) continue;
      lados.set(vizinha, (lados.get(vizinha) ?? 0) + 1);
    }
  }
  return [...lados.entries()].filter(([, ladosOcupados]) => ladosOcupados >= 2).map(([c]) => c);
};

/** Converte a lista de células no contorno GeoJSON do endereço. */
const contornoDoEndereco = (
  celulas: string[]
): MultiPolygon => {
  const poligonos = cellsToMultiPolygon(celulas, true);
  // `cellsToMultiPolygon` devolve um MultiPolygon (coordenadas GeoJSON) por
  // bloco contíguo: um endereço com dois galpões separados sai como dois blocos
  // e junta-se num só contorno. As tipagens do `h3-js` ainda descrevem o
  // formato antigo (`CoordPair[][]`), daí o cast — o formato real é o GeoJSON
  // pedido por `formatAsGeoJson = true`.
  const coordinates = poligonos.flatMap(
    poligono => poligono
  ) as unknown as MultiPolygon['coordinates'];
  return { type: 'MultiPolygon', coordinates };
};

/**
 * Pipeline completo: pontos GPS → retalhos, perímetros e área.
 *
 * Endereço sem nenhuma leitura utilizável não entra no desenho (não se inventa
 * geometria para ele) e por isso não aparece em `enderecos`.
 */
export const processarInventarioH3 = (
  pontos: AssetScanPoint[],
  opcoes: OpcoesDoInventario = {}
): InventarioH3 => {
  const resolucao = opcoes.resolution ?? RESOLUCAO_PADRAO;
  const preencherLacunas = opcoes.preencherLacunas ?? true;
  const precisaoMaximaM = opcoes.precisaoMaximaM ?? PRECISAO_MAXIMA_M;

  const vazio: InventarioH3 = {
    retalhos: [],
    perimetros: { type: 'FeatureCollection', features: [] },
    enderecos: [],
    totalEnderecos: 0,
    totalAtivos: 0,
    areaTotalM2: 0,
    descartadosPorPrecisao: 0,
    descartadosPorCoordenada: 0,
    resolucao
  };
  if (!Array.isArray(pontos) || pontos.length === 0) return vazio;

  const resultado: InventarioH3 = { ...vazio };
  const filtro = filtrarPontosDoInventario(pontos, precisaoMaximaM);
  resultado.descartadosPorPrecisao = filtro.descartadosPorPrecisao;
  resultado.descartadosPorCoordenada = filtro.descartadosPorCoordenada;
  /** enderecoId → { nome, célula → contagem } */
  const porEndereco = new Map<
    string,
    { nome: string; celulas: Map<string, number> }
  >();

  for (const ponto of filtro.validos) {
    const celula = latLngToCell(ponto.lat, ponto.lng, resolucao);
    const chave = ponto.enderecoId || ponto.enderecoNome || 'SEM_ENDERECO';
    const endereco = porEndereco.get(chave) ?? {
      nome: ponto.enderecoNome || chave,
      celulas: new Map<string, number>()
    };
    endereco.celulas.set(celula, (endereco.celulas.get(celula) ?? 0) + 1);
    porEndereco.set(chave, endereco);
  }

  const retalhos: RetalhoH3[] = [];
  const enderecos: EnderecoProcessado[] = [];
  const features: Array<
    Feature<
      MultiPolygon,
      { enderecoId: string; enderecoNome: string; areaTotalM2: number; totalAtivos: number }
    >
  > = [];
  let areaTotalM2 = 0;
  let totalAtivos = 0;

  for (const [enderecoId, dados] of porEndereco) {
    const ocupadas = new Set(dados.celulas.keys());
    const lacunas = preencherLacunas ? celulasDePreenchimento(ocupadas) : [];
    const areaDaCelula = new Map<string, number>();
    const areaDe = (celula: string): number => {
      const guardada = areaDaCelula.get(celula);
      if (guardada !== undefined) return guardada;
      const calculada = cellArea(celula, 'm2');
      areaDaCelula.set(celula, calculada);
      return calculada;
    };

    let areaTotalDoEndereco = 0;
    let areaComAtivos = 0;
    let ativosDoEndereco = 0;

    for (const [celula, contagem] of dados.celulas) {
      const areaM2 = areaDe(celula);
      areaTotalDoEndereco += areaM2;
      areaComAtivos += areaM2;
      ativosDoEndereco += contagem;
      retalhos.push({
        h3Index: celula,
        enderecoId,
        enderecoNome: dados.nome,
        assetCount: contagem,
        preenchimento: false,
        areaM2
      });
    }

    for (const celula of lacunas) {
      const areaM2 = areaDe(celula);
      areaTotalDoEndereco += areaM2;
      retalhos.push({
        h3Index: celula,
        enderecoId,
        enderecoNome: dados.nome,
        assetCount: 0,
        preenchimento: true,
        areaM2
      });
    }

    const celulas = [...dados.celulas.keys(), ...lacunas];
    enderecos.push({
      enderecoId,
      enderecoNome: dados.nome,
      celulas,
      areaTotalM2: areaTotalDoEndereco,
      areaComAtivosM2: areaComAtivos,
      totalAtivos: ativosDoEndereco,
      retalhos: celulas.length
    });

    features.push({
      type: 'Feature',
      geometry: contornoDoEndereco(celulas),
      properties: {
        enderecoId,
        enderecoNome: dados.nome,
        areaTotalM2: areaTotalDoEndereco,
        totalAtivos: ativosDoEndereco
      }
    });

    areaTotalM2 += areaTotalDoEndereco;
    totalAtivos += ativosDoEndereco;
  }

  // Os retalhos saem ordenados por endereço e por ocupação (cheios primeiro):
  // a ordem dos dados do layer não muda o desenho, mas torna o teste estável.
  retalhos.sort(
    (a, b) =>
      a.enderecoId.localeCompare(b.enderecoId) ||
      b.assetCount - a.assetCount ||
      a.h3Index.localeCompare(b.h3Index)
  );

  resultado.retalhos = retalhos;
  resultado.enderecos = enderecos;
  resultado.perimetros = { type: 'FeatureCollection', features };
  resultado.totalEnderecos = enderecos.length;
  resultado.totalAtivos = totalAtivos;
  resultado.areaTotalM2 = areaTotalM2;
  return resultado;
};
