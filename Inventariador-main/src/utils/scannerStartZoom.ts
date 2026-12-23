// src/utils/scannerStartZoom.ts
// Etapa 3 da agenda do leitor — zoom de arranque por modo.
//
// Hoje o leitor arranca no mínimo da câmara. Se o mínimo for 0,5x, a etiqueta
// pequena fica ainda mais pequena e o operador perde segundos a aumentar à mão.
// O valor de arranque passa a ser uma regra por modo: barras a 1,0x, QR um
// pouco mais alto (o QR é maior, mas costuma ser lido de mais longe ou por uma
// câmara que não abre tanto).
//
// Regras, todas nesta unidade pura:
// - nunca abaixo de 1,0x e nunca abaixo do mínimo do aparelho;
// - nunca acima do máximo do aparelho;
// - a escolha do operador, guardada por modo, ganha ao valor de arranque.
//
// O factor guardado (`gbr_scanner_zoom`) continua relativo ao mínimo da câmara,
// como nas versões anteriores: `factor × min` é o valor que se pede ao plugin.
import { ScannerMode } from '../types';

/** Valor de arranque por modo, em zoom do aparelho (1,0x = sem ampliação). */
export const SCANNER_START_ZOOM: Record<'barcode' | 'qr', number> = {
  barcode: 1,
  qr: 1.5
};

export type ZoomRange = { min: number; max: number };

const isPositive = (value: number): boolean => Number.isFinite(value) && value > 0;

/** O modo em dois grupos, os mesmos da preferência guardada. */
export const zoomSlotFor = (mode: ScannerMode): 'barcode' | 'qr' =>
  mode === ScannerMode.QRCODE ? 'qr' : 'barcode';

/** Um valor dentro da câmara, e nunca abaixo de 1,0x. */
export const clampStartZoom = (value: number, range: ZoomRange): number => {
  const piso = Math.min(range.max, Math.max(1, range.min));
  if (!Number.isFinite(value)) return piso;
  return Math.min(range.max, Math.max(piso, value));
};

/**
 * Valor que se pede ao plugin ao abrir o leitor. Sem preferência guardada é o
 * valor do modo; com preferência antiga, a do operador, dentro dos limites.
 */
export const resolveStartZoom = (params: {
  mode: ScannerMode;
  range: ZoomRange;
  savedFactor: number | null;
}): number => {
  const { mode, range, savedFactor } = params;
  if (savedFactor !== null && isPositive(savedFactor) && isPositive(range.min)) {
    return clampStartZoom(range.min * savedFactor, range);
  }
  return clampStartZoom(SCANNER_START_ZOOM[zoomSlotFor(mode)], range);
};

/** O factor no ecrã: uma casa decimal, para o número não saltar a cada toque. */
export const formatZoomFactor = (factor: number): string => {
  const seguro = isPositive(factor) ? factor : 1;
  return `${(Math.round(seguro * 10) / 10).toFixed(1)}x`;
};
