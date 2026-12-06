/**
 * CALOR DO MAPA — parâmetros do layer, num só sítio
 * ============================================================================
 * O heatmap tinha `maxzoom: 15` e uma opacidade que caía de 1 para 0 entre os
 * zooms 14 e 15: a mancha de calor DESAPARECIA exatamente no zoom de rua em que
 * o auditor trabalha (sobrava só o perímetro). O calor é o conteúdo da vista —
 * tem de continuar visível em qualquer zoom, sem virar um borrão.
 *
 * Aqui ficam os números do layer (raio e opacidade fecham-se com o zoom; nunca
 * chegam a zero) e a rampa de cor, para o ecrã e o laudo falarem a mesma
 * linguagem. Quem aplica é o `AssetMap`; o teste `calorDoMapa` trava os valores
 * contra a regressão do corte no zoom 15.
 */

export const CALOR_DO_MAPA = {
  /** O calor só termina em 22: até lá continua a desenhar-se. */
  maxzoom: 22,
  /**
   * Raio em px por zoom: abre devagar no afastado, acompanha a rua aos 15 e
   * fecha-se o suficiente aos 19 para a densidade se ler sem cobrir o perímetro.
   */
  raio: ['interpolate', ['linear'], ['zoom'], 0, 2, 10, 8, 15, 20, 18, 14, 22, 10],
  /**
   * Opacidade por zoom: 0.9 aos 14, 0.85 aos 17, 0.6 aos 19 e 0.5 aos 22 —
   * nunca 0. Antes o valor final era 0 e o layer sumia.
   */
  opacidade: ['interpolate', ['linear'], ['zoom'], 0, 1, 14, 0.9, 17, 0.85, 19, 0.6, 22, 0.5],
  /** Rampa azul → vermelho, a mesma no ecrã e no laudo. */
  cor: [
    'interpolate',
    ['linear'],
    ['heatmap-density'],
    0,
    'rgba(33,102,172,0)',
    0.2,
    'rgb(103,169,207)',
    0.4,
    'rgb(209,229,240)',
    0.6,
    'rgb(253,219,199)',
    0.8,
    'rgb(239,138,98)',
    1,
    'rgb(178,24,43)'
  ]
} as const;

/**
 * Último valor numérico da opacidade (o valor no zoom máximo). Serve ao teste e
 * a quem quiser garantir que o calor não volta a apagar-se.
 */
export const opacidadeNoZoomMaximo = (): number => {
  const passos = CALOR_DO_MAPA.opacidade;
  return Number(passos[passos.length - 1]);
};
