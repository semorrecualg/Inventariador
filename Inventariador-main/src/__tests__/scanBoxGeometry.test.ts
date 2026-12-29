// src/__tests__/scanBoxGeometry.test.ts
//
// Etapa 2 da agenda do leitor: ler só dentro da caixa azul. Aqui fixa-se a
// regra — entra o código cujo CENTRO cai na caixa, e entre os que entram ganha
// o que cobre mais área dentro dela, nunca o primeiro nem o mais forte.
import { describe, it, expect, beforeEach } from 'vitest';
import {
  boxFromViewport,
  boundsOfCorners,
  centerOfCorners,
  describeBoxGeometry,
  overlapArea,
  pointInBox,
  selectBarcodeInBox,
  type BoxRect
} from '../utils/scanBoxGeometry';
import {
  boxGeometryText,
  boxReadCounts,
  recordBoxRead,
  resetScanDiagnostics
} from '../utils/scanDiagnostics';
import { buildScanDiagnosticsExport } from '../utils/scanDiagnosticsExport';
import { formatBoxReadLine } from '../utils/scanDiagnosticsReport';

// Caixa azul do modo barras, em pixels do aparelho (280×95).
const CAIXA: BoxRect = { x: 100, y: 400, width: 280, height: 95 };

/** Quatro pontas de um código com o centro e o tamanho pedidos. */
const codigo = (cx: number, cy: number, w: number, h: number) =>
  [
    [cx - w / 2, cy - h / 2],
    [cx + w / 2, cy - h / 2],
    [cx + w / 2, cy + h / 2],
    [cx - w / 2, cy + h / 2]
  ] as [number, number][];

beforeEach(() => {
  resetScanDiagnostics();
});

describe('etapa 2 — geometria da caixa', () => {
  it('a caixa em CSS px passa para pixels do aparelho', () => {
    expect(boxFromViewport({ left: 10, top: 20, width: 280, height: 95 }, 3)).toEqual({
      x: 30,
      y: 60,
      width: 840,
      height: 285
    });
  });

  it('um rácio inválido não apaga a caixa', () => {
    expect(boxFromViewport({ left: 10, top: 20, width: 280, height: 95 }, 0)).toEqual({
      x: 10,
      y: 20,
      width: 280,
      height: 95
    });
  });

  it('o centro é a média das quatro pontas e as bordas contam como dentro', () => {
    const centro = centerOfCorners(codigo(240, 447.5, 40, 20));
    expect(centro).toEqual({ x: 240, y: 447.5 });
    expect(pointInBox(CAIXA, { x: 100, y: 400 })).toBe(true);
    expect(pointInBox(CAIXA, { x: 380, y: 495 })).toBe(true);
    expect(pointInBox(CAIXA, { x: 99, y: 447 })).toBe(false);
  });

  it('sem quatro pontas válidas não há centro nem caixa própria', () => {
    expect(centerOfCorners(undefined)).toBeNull();
    expect(centerOfCorners([])).toBeNull();
    expect(boundsOfCorners([[1, 2], [3, 4]])).toBeNull();
  });
});

describe('etapa 2 — escolha do código', () => {
  it('código no centro da caixa é aceite', () => {
    const escolha = selectBarcodeInBox([codigo(240, 447.5, 60, 30)], CAIXA);

    expect(escolha).toMatchObject({ chosenIndex: 0, insideCount: 1, outsideCount: 0, reason: 'inside' });
  });

  it('código um pouco fora do centro da caixa é lido na mesma', () => {
    // A caixa vai de y=400 a y=495; a folga chega a y=542,5.
    const escolha = selectBarcodeInBox([codigo(240, 530, 60, 30)], CAIXA);

    expect(escolha.chosenIndex).toBe(0);
    expect(escolha.reason).toBe('near');
    expect(escolha.outsideCount).toBe(1);
  });

  it('com dois códigos na folga, ganha o mais próximo do centro', () => {
    const escolha = selectBarcodeInBox(
      [codigo(240, 540, 60, 30), codigo(240, 525, 60, 30)],
      CAIXA
    );

    expect(escolha.reason).toBe('near');
    expect(escolha.chosenIndex).toBe(1);
  });

  it('código no canto, com o centro fora da caixa, é recusado', () => {
    const escolha = selectBarcodeInBox([codigo(480, 700, 60, 30)], CAIXA);

    expect(escolha.chosenIndex).toBeNull();
    expect(escolha.reason).toBe('outside');
    expect(escolha.outsideCount).toBe(1);
  });

  it('código grande que atravessa a caixa com o centro dentro é aceite', () => {
    const escolha = selectBarcodeInBox([codigo(240, 447.5, 600, 400)], CAIXA);

    expect(escolha.chosenIndex).toBe(0);
    expect(overlapArea(boundsOfCorners(codigo(240, 447.5, 600, 400))!, CAIXA)).toBe(CAIXA.width * CAIXA.height);
  });

  it('duas etiquetas juntas: ganha a que está mais dentro, não a primeira', () => {
    // A primeira cai na caixa só com uma ponta; a segunda está quase toda dentro.
    const escolha = selectBarcodeInBox(
      [codigo(115, 447.5, 60, 30), codigo(240, 447.5, 120, 40)],
      CAIXA
    );

    expect(escolha.chosenIndex).toBe(1);
    expect(escolha.insideCount).toBe(2);
  });

  it('duas etiquetas dentro da caixa: empate de área decide pela maior etiqueta', () => {
    const escolha = selectBarcodeInBox(
      [codigo(240, 447.5, 40, 20), codigo(240, 447.5, 80, 40)],
      CAIXA
    );

    expect(escolha.chosenIndex).toBe(1);
  });

  it('código sem pontas é aceite como antes, e contado à parte', () => {
    const escolha = selectBarcodeInBox([undefined], CAIXA);

    expect(escolha.chosenIndex).toBe(0);
    expect(escolha.reason).toBe('without-geometry');
    expect(escolha.withoutGeometryCount).toBe(1);
    expect(escolha.outsideCount).toBe(0);
  });

  it('um código sabidamente fora e outro sem pontas: nada é entregue', () => {
    // Há prova de que algo ficou fora da caixa e nada confirma o que está dentro.
    // Entregar o código sem pontas podia gravar a plaqueta vizinha.
    const escolha = selectBarcodeInBox([codigo(480, 700, 60, 30), undefined], CAIXA);

    expect(escolha.chosenIndex).toBeNull();
    expect(escolha.reason).toBe('outside');
    expect(escolha.outsideCount).toBe(1);
    expect(escolha.withoutGeometryCount).toBe(1);
  });

  it('quadro sem códigos não escolhe nada', () => {
    expect(selectBarcodeInBox([], CAIXA)).toMatchObject({ chosenIndex: null, reason: 'empty' });
  });

  it('a geometria em texto guarda a caixa e o centro do código', () => {
    expect(describeBoxGeometry(CAIXA, { x: 240, y: 447.5 })).toBe(
      'Geometria: caixa 280×95 em (100,400) · centro do código (240,448)'
    );
    expect(describeBoxGeometry(null, null)).toBeNull();
  });
});

describe('etapa 2 — contadores no diagnóstico', () => {
  it('conta aceites, ignoradas e sem geometria em separado', () => {
    recordBoxRead('inside');
    recordBoxRead('inside');
    recordBoxRead('outside');

    expect(boxReadCounts()).toEqual({ inside: 2, outside: 1, unknown: 0 });
    expect(formatBoxReadLine(boxReadCounts())).toBe(
      'Caixa azul: 2 aceites · 1 fora (ignoradas) · 0 sem geometria'
    );
  });

  it('guarda a última geometria e o export leva-a numa linha própria', () => {
    recordBoxRead('outside', 'Geometria: caixa 280×95 em (100,400) · centro do código (480,700)');

    const text = buildScanDiagnosticsExport();

    expect(boxGeometryText()).toBe('Geometria: caixa 280×95 em (100,400) · centro do código (480,700)');
    expect(text).toContain('Caixa azul: 0 aceites · 1 fora (ignoradas) · 0 sem geometria');
    expect(text).toContain('Geometria: caixa 280×95 em (100,400) · centro do código (480,700)');
  });

  it('o «Limpar» repõe os contadores e esquece a geometria', () => {
    recordBoxRead('inside', 'Geometria: caixa 10×10 em (1,1) · sem centro');
    resetScanDiagnostics();

    expect(boxReadCounts()).toEqual({ inside: 0, outside: 0, unknown: 0 });
    expect(boxGeometryText()).toBeNull();
  });
});
