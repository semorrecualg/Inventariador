// ============================================================================
// scanDiagnosticsDescricao.test.ts — A1a: o motivo da tentativa em português.
//
// O ring do A3 guarda códigos (`noRegion`, `regionTooSmall`, `decodeFailed`,
// `decoded`). O operador no armazém não lê códigos: lê «região pequena» e
// «não descodificou». Esta função é a única tradução, para a linha do rodapé e
// um eventual painel mostrarem o mesmo texto.
// ============================================================================
import { describe, it, expect } from 'vitest';
import { describeScanAttempt, ScanAttempt } from '../utils/scanDiagnostics';

const tentativa = (over: Partial<ScanAttempt> = {}): ScanAttempt => ({
  outcome: 'decodeFailed',
  mode: 'BARCODE',
  profile: 'performance',
  regionWidth: 280,
  regionHeight: 95,
  decodeFps: 10,
  ...over
});

describe('describeScanAttempt — motivo legível e perfil', () => {
  it('diz o motivo e o perfil da tentativa', () => {
    expect(describeScanAttempt(tentativa())).toBe('Não descodificou · performance 10 fps');
  });

  it('mostra as dimensões do recorte quando era pequeno demais', () => {
    expect(
      describeScanAttempt(tentativa({ outcome: 'regionTooSmall', regionWidth: 40, regionHeight: 20 }))
    ).toBe('Região pequena (40×20 px) · performance 10 fps');
  });

  it('não inventa dimensões quando o recorte estava ausente', () => {
    expect(
      describeScanAttempt(tentativa({ outcome: 'noRegion', regionWidth: null, regionHeight: null }))
    ).toBe('Sem recorte · performance 10 fps');
  });

  it('uma leitura confirmada e recusada pelo banco diz-se como tal', () => {
    expect(describeScanAttempt(tentativa({ outcome: 'decoded' }))).toBe(
      'Lido, não gravado · performance 10 fps'
    );
  });

  it('arredonda as dimensões fracionárias do recorte', () => {
    expect(
      describeScanAttempt(tentativa({ outcome: 'regionTooSmall', regionWidth: 39.6, regionHeight: 20.2 }))
    ).toContain('(40×20 px)');
  });

  it('não mostra as dimensões do recorte quando era utilizável', () => {
    expect(describeScanAttempt(tentativa())).not.toContain('px');
  });
});
