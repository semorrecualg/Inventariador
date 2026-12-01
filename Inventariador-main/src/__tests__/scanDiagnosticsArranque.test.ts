// ============================================================================
// scanDiagnosticsArranque.test.ts — as recuperações do arranque, contadas.
//
// Existem três formas de o leitor voltar a arrancar: a retomada automática do A9
// (até 3), o «Tentar Novamente» manual quando o orçamento acaba, e o rearme por
// falta de recorte do A9b. O painel só contava a última — e por isso não podia
// responder à pergunta que decide o A9: o leitor volta sozinho, ou é o operador
// que continua a resgatar a câmara?
//
// Os dois contadores são da sessão, como o ring: morrem com ele e não guardam
// nada do código lido.
// ============================================================================
import { describe, it, expect, beforeEach } from 'vitest';
import {
  cameraRescanCount,
  classifyScanAttempt,
  manualCameraRetryCount,
  noRegionRearmCount,
  recentScanAttempts,
  recordCameraRescan,
  recordManualCameraRetry,
  recordNoRegionRearm,
  recordScanAttempt,
  resetScanDiagnostics
} from '../utils/scanDiagnostics';

beforeEach(() => {
  resetScanDiagnostics();
});

describe('contadores do arranque da câmara', () => {
  it('começam a zero numa sessão nova', () => {
    expect(cameraRescanCount()).toBe(0);
    expect(manualCameraRetryCount()).toBe(0);
  });

  it('conta cada retomada automática do A9', () => {
    recordCameraRescan();
    recordCameraRescan();

    expect(cameraRescanCount()).toBe(2);
  });

  it('conta o «Tentar Novamente» à parte das retomadas', () => {
    recordCameraRescan();
    recordManualCameraRetry();

    // Números independentes: «3 retomadas, 1 toque manual» diz que o A9 evita o
    // botão; «1 retomada, 1 toque» diz que não evitou nada.
    expect(cameraRescanCount()).toBe(1);
    expect(manualCameraRetryCount()).toBe(1);
  });

  it('o reset da sessão zera os dois', () => {
    recordCameraRescan();
    recordManualCameraRetry();

    resetScanDiagnostics();

    expect(cameraRescanCount()).toBe(0);
    expect(manualCameraRetryCount()).toBe(0);
  });

  it('não se mistura com o par de rearmes por falta de recorte', () => {
    recordCameraRescan();
    recordManualCameraRetry();
    recordNoRegionRearm();

    expect(cameraRescanCount()).toBe(1);
    expect(manualCameraRetryCount()).toBe(1);
    expect(noRegionRearmCount()).toBe(1);
  });

  it('contar arranques não mexe no ring de tentativas', () => {
    recordScanAttempt(
      classifyScanAttempt({
        region: undefined,
        mode: 'BARCODE',
        profile: 'performance',
        decodeFps: 10,
        decoded: false
      })
    );

    recordCameraRescan();
    recordManualCameraRetry();

    expect(recentScanAttempts()).toHaveLength(1);
  });
});
