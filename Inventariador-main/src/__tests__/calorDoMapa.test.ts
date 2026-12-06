// ============================================================================
// calorDoMapa.test.ts — o calor não desaparece a partir do zoom 15
//
// O heatmap tinha `maxzoom: 15` e `heatmap-opacity` 1 → 0 entre os zooms 14 e
// 15. No zoom de rua (15–19), que é onde o auditor trabalha, sobrava o
// perímetro sem mancha nenhuma. Os parâmetros passaram para
// `utils/calorDoMapa` e este teste fixa-os: o layer só termina aos 22 e a
// opacidade nunca chega a zero.
// ============================================================================
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CALOR_DO_MAPA, opacidadeNoZoomMaximo } from '../utils/calorDoMapa';

/** Pares [zoom, valor] de uma expressão `interpolate` por zoom. */
const passosPorZoom = (expressao: readonly unknown[]): Array<[number, number]> => {
  const passos: Array<[number, number]> = [];
  for (let i = 3; i + 1 < expressao.length; i += 2) {
    passos.push([Number(expressao[i]), Number(expressao[i + 1])]);
  }
  return passos;
};

const fonteMapa = (): string =>
  readFileSync(join(process.cwd(), 'src', 'components', 'AssetMap.tsx'), 'utf8');

describe('calor do mapa — parâmetros', () => {
  it('o layer continua a desenhar-se bem depois do zoom 15', () => {
    expect(CALOR_DO_MAPA.maxzoom).toBeGreaterThanOrEqual(20);
  });

  it('a opacidade nunca cai para zero: há calor no zoom de rua', () => {
    expect(opacidadeNoZoomMaximo()).toBeGreaterThan(0.4);

    const passos = passosPorZoom(CALOR_DO_MAPA.opacidade);
    const aos19 = passos.find(([zoom]) => zoom === 19);
    expect(aos19).toBeDefined();
    expect(aos19![1]).toBeGreaterThan(0.4);
    // Nenhum passo, em zoom nenhum, apaga o layer.
    passos.forEach(([, opacidade]) => expect(opacidade).toBeGreaterThan(0));
  });

  it('o raio fecha-se com o zoom mas não colapsa', () => {
    const passos = passosPorZoom(CALOR_DO_MAPA.raio);
    expect(passos.length).toBeGreaterThanOrEqual(4);
    passos.forEach(([, raio]) => expect(raio).toBeGreaterThan(0));

    const aos15 = passos.find(([zoom]) => zoom === 15)!;
    const aos22 = passos.find(([zoom]) => zoom === 22)!;
    expect(aos22[1]).toBeLessThan(aos15[1]);
  });

  it('a rampa de cor é a mesma do ecrã e do laudo', () => {
    expect(CALOR_DO_MAPA.cor).toContain('rgb(178,24,43)');
    expect(CALOR_DO_MAPA.cor).toContain('rgba(33,102,172,0)');
  });
});

describe('calor do mapa — o AssetMap aplica os parâmetros', () => {
  it('não tem o corte fixo no 15 e reaplica a opacidade por zoom', () => {
    const fonte = fonteMapa();

    expect(fonte).not.toContain('maxzoom: 15');
    expect(fonte).not.toMatch(/'heatmap-opacity':\s*\[[^\]]*15,\s*0\s*\]/);
    expect(fonte).toContain('CALOR_DO_MAPA.maxzoom');
    expect(fonte).toContain('CALOR_DO_MAPA.opacidade');
    expect(fonte).toContain("setLayerZoomRange('heatmap-layer', 0, CALOR_DO_MAPA.maxzoom)");
  });
});
