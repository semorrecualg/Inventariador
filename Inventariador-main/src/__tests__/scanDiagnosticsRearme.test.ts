// ============================================================================
// scanDiagnosticsRearme.test.ts — quantos rearmes a sessão já gastou.
//
// O A9b rearma a câmara ao 3.º quadro seguido sem recorte. O limiar 3 é uma
// escolha, não uma medição: sem contador não há como saber, em campo, se ele
// dispara demasiado (arranque lento) ou nunca (limiar alto demais). O contador
// é da sessão, como o ring, e morre com ele.
// ============================================================================
import { describe, it, expect, beforeEach } from 'vitest';
import {
  classifyScanAttempt,
  noRegionRearmCount,
  recentScanAttempts,
  recordNoRegionRearm,
  recordScanAttempt,
  resetScanDiagnostics
} from '../utils/scanDiagnostics';

beforeEach(() => {
  resetScanDiagnostics();
});

describe('contador de rearmes por falta de recorte', () => {
  it('conta cada rearme', () => {
    expect(noRegionRearmCount()).toBe(0);

    recordNoRegionRearm();
    recordNoRegionRearm();

    expect(noRegionRearmCount()).toBe(2);
  });

  it('é da sessão: o reset do arranque volta a zero', () => {
    recordNoRegionRearm();
    expect(noRegionRearmCount()).toBe(1);

    resetScanDiagnostics();

    expect(noRegionRearmCount()).toBe(0);
  });

  it('contar rearmes não mexe no ring de tentativas', () => {
    recordScanAttempt(
      classifyScanAttempt({
        region: undefined,
        mode: 'BARCODE',
        profile: 'performance',
        decodeFps: 10,
        decoded: false
      })
    );

    recordNoRegionRearm();

    expect(recentScanAttempts()).toHaveLength(1);
    expect(noRegionRearmCount()).toBe(1);
  });
});
