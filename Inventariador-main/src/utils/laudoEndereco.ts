/**
 * LAUDO DO ENDEREÇO — a imagem que se anexa ao relatório
 * ============================================================================
 * O mapa de calor por endereço é uma vista interactiva; o laudo é a mesma
 * informação em papel: o PERÍMETRO desenhado a partir das posições GPS lidas no
 * campo, o calor dos ativos dentro dele e o resumo numérico.
 *
 * Este módulo tem só a parte determinística — projecção, escala, formatação e
 * nomes de ficheiro — para poder ser testado sem canvas, sem browser e sem
 * rede. Quem desenha é o `AssetMap`; o PNG não depende das tiles do
 * OpenStreetMap, por isso sai igual com o aparelho offline.
 *
 * Nada aqui inventa posições: os pontos que entram já passaram por
 * `hasMapCoords`/`mapPointOf`.
 */

export interface PontoDoMapa {
  lat: number;
  lng: number;
}

export interface EnderecoDoInventario {
  local: string;
  /** Conferidos no endereço (inclui os que ainda não têm GPS). */
  inventariados: number;
  /** Conferidos com posição GPS válida — só estes desenham perímetro. */
  comGps: number;
  valor: number;
}

export interface AreaDoLaudo {
  x: number;
  y: number;
  largura: number;
  altura: number;
}

export interface Enquadramento {
  /** Coordenada geográfica → pixel no canvas do laudo. */
  projetar: (ponto: PontoDoMapa) => { x: number; y: number };
  /** Metros reais por pixel na latitude do endereço. */
  metrosPorPixel: number;
}

/** Dimensões do PNG do laudo (A4 horizontal a ~140 dpi). */
export const LAUDO = {
  largura: 1600,
  altura: 1200,
  margem: 64
} as const;

/** Endereços que ainda não têm uma única leitura GPS. */
export const enderecosSemGps = (
  enderecos: EnderecoDoInventario[]
): EnderecoDoInventario[] => enderecos.filter((endereco) => endereco.comGps === 0);

/** Um endereço só desenha perímetro quando tem pelo menos um ponto lido. */
export const enderecoDesenhavel = (endereco: EnderecoDoInventario): boolean =>
  endereco.comGps > 0;

const RAIO_DA_TERRA_M = 6378137;
const LATITUDE_MAXIMA = 85.05112878;

const emMercator = (ponto: PontoDoMapa): { x: number; y: number } => {
  const lat = Math.max(-LATITUDE_MAXIMA, Math.min(LATITUDE_MAXIMA, ponto.lat));
  const x = (RAIO_DA_TERRA_M * ponto.lng * Math.PI) / 180;
  const y = RAIO_DA_TERRA_M * Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
  return { x, y };
};

/**
 * Projecta os pontos para dentro da área do laudo, com uma escala única (não
 * distorce o perímetro) e um vão mínimo para um endereço com uma só leitura não
 * aparecer como um pixel perdido.
 *
 * Devolve `null` sem pontos válidos ou com área degenerada — nesse caso quem
 * desenha mostra a nota «sem posição», nunca uma moldura vazia.
 */
export const enquadramentoDosPontos = (
  pontos: PontoDoMapa[],
  area: AreaDoLaudo,
  opcoes: { margemPx?: number; vaoMinimoM?: number } = {}
): Enquadramento | null => {
  const validos = pontos.filter(
    (ponto) =>
      Number.isFinite(ponto.lat) &&
      Number.isFinite(ponto.lng) &&
      Math.abs(ponto.lat) <= 89 &&
      Math.abs(ponto.lng) <= 180
  );
  if (validos.length === 0) return null;

  const margemPx = opcoes.margemPx ?? 40;
  const vaoMinimoM = opcoes.vaoMinimoM ?? 60;
  const larguraUtil = area.largura - margemPx * 2;
  const alturaUtil = area.altura - margemPx * 2;
  if (larguraUtil <= 0 || alturaUtil <= 0) return null;

  const projectados = validos.map(emMercator);
  const xs = projectados.map((p) => p.x);
  const ys = projectados.map((p) => p.y);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);

  const centroX = (minX + maxX) / 2;
  const centroY = (minY + maxY) / 2;
  const meiaLarguraM = Math.max((maxX - minX) / 2, vaoMinimoM / 2);
  const meiaAlturaM = Math.max((maxY - minY) / 2, vaoMinimoM / 2);

  const escala = Math.min(larguraUtil / (2 * meiaLarguraM), alturaUtil / (2 * meiaAlturaM));
  if (!Number.isFinite(escala) || escala <= 0) return null;

  const centroLat = Math.atan(Math.sinh(centroY / RAIO_DA_TERRA_M)) * (180 / Math.PI);
  const coseno = Math.max(0.01, Math.cos((centroLat * Math.PI) / 180));
  const metrosPorPixel = coseno / escala;

  const centroPxX = area.x + area.largura / 2;
  const centroPxY = area.y + area.altura / 2;

  return {
    projetar: (ponto) => {
      const mercator = emMercator(ponto);
      return {
        x: centroPxX + (mercator.x - centroX) * escala,
        y: centroPxY - (mercator.y - centroY) * escala
      };
    },
    metrosPorPixel
  };
};

/**
 * Comprimento «redondo» para a barra de escala: o maior degrau que ainda cabe
 * em `maxPx`. Sem pixels por metro válidos, devolve o primeiro degrau.
 */
export const comprimentoDaEscala = (
  metrosPorPixel: number,
  maxPx: number
): { metros: number; pixels: number } => {
  const degraus = [5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000];
  if (!Number.isFinite(metrosPorPixel) || metrosPorPixel <= 0) {
    return { metros: degraus[0], pixels: degraus[0] };
  }
  const cabe = degraus.filter((metros) => metros / metrosPorPixel <= maxPx);
  const metros = cabe.length > 0 ? cabe[cabe.length - 1] : degraus[0];
  return { metros, pixels: metros / metrosPorPixel };
};

/** Área legível: metros quadrados até 1 ha, hectares acima disso. */
export const formatarArea = (m2: number): string =>
  m2 >= 10000
    ? `${(m2 / 10000).toLocaleString('pt-BR', { maximumFractionDigits: 2 })} ha`
    : `${Math.round(m2).toLocaleString('pt-BR')} m²`;

/** Valor em reais sem centavos, como no resto do mapa. */
export const formatarMoeda = (valor: number): string =>
  valor.toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL',
    maximumFractionDigits: 0
  });

/**
 * Que endereço vai no laudo: o escolhido **só** quando ele está de facto
 * desenhado no mapa. Se o filtro activo o esvaziou, o laudo é dos «Todos os
 * endereços» — nunca leva no nome um endereço que a imagem não mostra.
 */
export const enderecoDoLaudo = (
  selecionado: string,
  locaisDesenhados: string[]
): string =>
  selecionado !== 'ALL' && locaisDesenhados.includes(selecionado)
    ? selecionado
    : 'Todos os endereços';

const semAcento = (texto: string): string =>
  texto.normalize('NFD').replace(/[\u0300-\u036f]/g, '');

const slug = (texto: string): string => {
  const limpo = semAcento(texto)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  return limpo.slice(0, 60).replace(/-$/, '');
};

/** `laudo-perimetro-<endereço>-<aaaa-mm-dd>.png`. */
export const nomeDoFicheiroDoLaudo = (endereco: string, data: Date): string => {
  const nome = slug(endereco) || 'endereco';
  const ano = data.getFullYear();
  const mes = String(data.getMonth() + 1).padStart(2, '0');
  const dia = String(data.getDate()).padStart(2, '0');
  return `laudo-perimetro-${nome}-${ano}-${mes}-${dia}.png`;
};
