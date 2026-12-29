// src/utils/scanBoxGeometry.ts
// Etapa 2 da agenda do leitor — a caixa azul como guia, não como portão.
//
// 28/12/2026: a caixa exigia pontaria. No vídeo de campo o código estava à
// vista, o ML Kit detetava-o e a leitura era deitada fora por o centro cair uns
// pixels ao lado do rectângulo. A caixa passou a ter folga: um código um pouco
// fora do centro é lido na mesma (`reason: 'near'`), e só um código longe dela
// continua a ser recusado. Com dois códigos à vista, ganha o que está dentro da
// caixa; se nenhum estiver, ganha o mais próximo do centro dela.
//
// Problema que resolve: o ML Kit escolhe o código mais forte da imagem. Com duas
// plaquetas no ecrã, o operador aponta a de cima e o leitor grava a de baixo.
// Aqui comparam-se as pontas de cada código com a caixa desenhada no ecrã.
//
// As coordenadas já chegam no mesmo espaço que a caixa: o plugin normaliza as
// pontas do sensor para pixels do ecrã (rotação e recorte de `FILL_CENTER`
// incluídos, ver `BarcodeScannerHelper.normalizeCornerPoints`). Por isso não há
// rotação a fazer de novo aqui — a conversão é só CSS → pixels do aparelho
// (`devicePixelRatio`), que é o único passo que o plugin não vê.
//
// Sem `cornerPoints` (o ML Kit nem sempre os devolve) não se inventa geometria:
// o código é aceite como antes e contado como «sem geometria». Uma leitura
// recusada por falta de dados seria pior do que uma leitura fora da caixa.
export type BoxRect = { x: number; y: number; width: number; height: number };
export type BoxPoint = { x: number; y: number };
export type CornerPoint = readonly [number, number];
export type CornerList = readonly CornerPoint[];

/** Caixa do ecrã (CSS px) para pixels do aparelho, o espaço das pontas do ML Kit. */
export const boxFromViewport = (
  rect: { left: number; top: number; width: number; height: number },
  pixelRatio: number
): BoxRect => {
  const scale = Number.isFinite(pixelRatio) && pixelRatio > 0 ? pixelRatio : 1;
  return {
    x: rect.left * scale,
    y: rect.top * scale,
    width: Math.max(0, rect.width) * scale,
    height: Math.max(0, rect.height) * scale
  };
};

const isFinitePoint = (p: CornerPoint | undefined): p is CornerPoint =>
  Array.isArray(p) &&
  p.length >= 2 &&
  Number.isFinite(p[0]) &&
  Number.isFinite(p[1]);

/** Quatro pontas válidas, ou nada. Três pontas não descrevem um código. */
const usableCorners = (corners: CornerList | undefined | null): CornerList | null => {
  if (!Array.isArray(corners) || corners.length < 4) return null;
  const valid = corners.filter(isFinitePoint);
  return valid.length >= 4 ? valid : null;
};

/** Centro do código: a média das pontas, que é o que a caixa tem de conter. */
export const centerOfCorners = (corners: CornerList | undefined | null): BoxPoint | null => {
  const valid = usableCorners(corners);
  if (!valid) return null;
  const sum = valid.reduce<BoxPoint>((acc, [x, y]) => ({ x: acc.x + x, y: acc.y + y }), { x: 0, y: 0 });
  return { x: sum.x / valid.length, y: sum.y / valid.length };
};

export const boundsOfCorners = (corners: CornerList | undefined | null): BoxRect | null => {
  const valid = usableCorners(corners);
  if (!valid) return null;
  const xs = valid.map(([x]) => x);
  const ys = valid.map(([, y]) => y);
  const left = Math.min(...xs);
  const top = Math.min(...ys);
  return { x: left, y: top, width: Math.max(...xs) - left, height: Math.max(...ys) - top };
};

const areaOf = (rect: BoxRect): number => Math.max(0, rect.width) * Math.max(0, rect.height);

/** Área da intersecção de dois rectângulos; zero quando não se tocam. */
export const overlapArea = (a: BoxRect, b: BoxRect): number => {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return width > 0 && height > 0 ? width * height : 0;
};

/** O centro cai dentro da caixa. As bordas contam como dentro. */
export const pointInBox = (box: BoxRect, point: BoxPoint): boolean =>
  point.x >= box.x &&
  point.x <= box.x + box.width &&
  point.y >= box.y &&
  point.y <= box.y + box.height;

export type BoxSelectionReason =
  | 'inside'
  | 'near'
  | 'outside'
  | 'without-geometry'
  | 'empty';

/**
 * Folga em volta da caixa, em fração da medida dela (`0,5` = metade da largura
 * para cada lado). Um código cujo centro cai nesta folga é lido na mesma.
 */
export const FOLGA_DA_CAIXA = 0.5;

/** A caixa com a folga em volta, onde um código ainda conta como «o que se aponta». */
export const expandBox = (box: BoxRect, folga: number = FOLGA_DA_CAIXA): BoxRect => ({
  x: box.x - box.width * folga,
  y: box.y - box.height * folga,
  width: box.width * (1 + 2 * folga),
  height: box.height * (1 + 2 * folga)
});

const squareDistance = (a: BoxPoint, b: BoxPoint): number =>
  (a.x - b.x) * (a.x - b.x) + (a.y - b.y) * (a.y - b.y);

export type BoxSelection = {
  /** Índice do código a entregar; `null` quando nenhum centro cai na caixa. */
  chosenIndex: number | null;
  /** Códigos cujo centro caiu na caixa. */
  insideCount: number;
  /** Códigos vistos com centro fora da caixa (ficam de fora da leitura). */
  outsideCount: number;
  /** Códigos sem pontas: a caixa não os pode julgar. */
  withoutGeometryCount: number;
  reason: BoxSelectionReason;
};

/**
 * Escolhe o código a entregar entre os que o ML Kit devolveu neste quadro.
 *
 * Regra: entra o código cujo centro cai na caixa. Entre os que entram, ganha o
 * que cobre mais área DENTRO da caixa — não o mais forte, que é o que escolhia
 * a plaqueta vizinha. Empate: maior etiqueta, depois a primeira devolvida.
 *
 * Sem nenhum centro dentro, entra o código mais próximo do centro da caixa, se
 * o centro dele cair na folga (`FOLGA_DA_CAIXA`): a caixa é guia, não portão.
 * Só o que está longe dela continua de fora.
 */
export const selectBarcodeInBox = (
  cornersList: ReadonlyArray<CornerList | undefined | null>,
  box: BoxRect
): BoxSelection => {
  const candidates: { index: number; insideArea: number; ownArea: number }[] = [];
  const proximos: { index: number; distancia: number }[] = [];
  const centroCaixa: BoxPoint = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const caixaComFolga = expandBox(box);
  let outsideCount = 0;
  let withoutGeometryCount = 0;

  cornersList.forEach((corners, index) => {
    const center = centerOfCorners(corners);
    const bounds = boundsOfCorners(corners);
    if (!center || !bounds) {
      withoutGeometryCount += 1;
      return;
    }
    if (!pointInBox(box, center)) {
      outsideCount += 1;
      if (pointInBox(caixaComFolga, center)) {
        proximos.push({ index, distancia: squareDistance(center, centroCaixa) });
      }
      return;
    }
    candidates.push({ index, insideArea: overlapArea(bounds, box), ownArea: areaOf(bounds) });
  });

  if (candidates.length > 0) {
    const best = candidates.reduce((winner, candidate) => {
      if (candidate.insideArea !== winner.insideArea) {
        return candidate.insideArea > winner.insideArea ? candidate : winner;
      }
      if (candidate.ownArea !== winner.ownArea) {
        return candidate.ownArea > winner.ownArea ? candidate : winner;
      }
      return winner.index <= candidate.index ? winner : candidate;
    });
    return {
      chosenIndex: best.index,
      insideCount: candidates.length,
      outsideCount,
      withoutGeometryCount,
      reason: 'inside'
    };
  }

  if (proximos.length > 0) {
    const maisProximo = proximos.reduce((vencedor, atual) =>
      atual.distancia < vencedor.distancia ? atual : vencedor
    );
    return {
      chosenIndex: maisProximo.index,
      insideCount: 0,
      outsideCount,
      withoutGeometryCount,
      reason: 'near'
    };
  }

  if (outsideCount > 0) {
    return { chosenIndex: null, insideCount: 0, outsideCount, withoutGeometryCount, reason: 'outside' };
  }

  if (cornersList.length === 0) {
    return { chosenIndex: null, insideCount: 0, outsideCount: 0, withoutGeometryCount: 0, reason: 'empty' };
  }

  // Só códigos sem pontas: aceita-se o primeiro, como antes da etapa 2.
  return {
    chosenIndex: 0,
    insideCount: 0,
    outsideCount: 0,
    withoutGeometryCount,
    reason: 'without-geometry'
  };
};

/** Geometria em texto para o diagnóstico: sem ela, corrigir é adivinhar. */
export const describeBoxGeometry = (box: BoxRect | null, center: BoxPoint | null): string | null => {
  if (!box) return null;
  const caixa = `caixa ${Math.round(box.width)}×${Math.round(box.height)} em (${Math.round(box.x)},${Math.round(box.y)})`;
  const ponto = center ? `centro do código (${Math.round(center.x)},${Math.round(center.y)})` : 'sem centro';
  return `Geometria: ${caixa} · ${ponto}`;
};
