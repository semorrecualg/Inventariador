// ============================================================================
// scanDiagnosticsRelatorio.test.ts — A1b: as últimas tentativas agregadas.
//
// A linha do rodapé (A1a) responde no local, mas o suporte precisa do agregado:
// «em 12 tentativas, 5 sem recorte e 6 sem descodificação» diz o que a linha
// sozinha não diz. Este módulo é a única contagem — o painel do Gestor de Base
// só a mostra.
// ============================================================================
import { describe, it, expect } from 'vitest';
import { ScanAttempt } from '../utils/scanDiagnostics';
import {
  SCAN_REPORT_EMPTY_HEADLINE,
  formatScanDiagnosticsReport,
  summarizeScanAttempts
} from '../utils/scanDiagnosticsReport';

const tentativa = (outcome: ScanAttempt['outcome'], over: Partial<ScanAttempt> = {}): ScanAttempt => ({
  outcome,
  mode: 'BARCODE',
  profile: 'performance',
  regionWidth: outcome === 'noRegion' ? null : 280,
  regionHeight: outcome === 'noRegion' ? null : 95,
  decodeFps: 10,
  ...over
});

describe('summarizeScanAttempts — agregado por motivo', () => {
  it('sem tentativas não há fatias nem última tentativa', () => {
    const report = summarizeScanAttempts([]);

    expect(report.total).toBe(0);
    expect(report.slices).toEqual([]);
    expect(report.last).toBeNull();
    expect(report.lastDescription).toBeNull();
  });

  it('conta por motivo e calcula a fatia em percentagem inteira', () => {
    const report = summarizeScanAttempts([
      tentativa('noRegion'),
      tentativa('noRegion'),
      tentativa('decodeFailed')
    ]);

    expect(report.total).toBe(3);
    expect(report.slices).toEqual([
      { outcome: 'noRegion', label: 'Sem recorte', count: 2, share: 67 },
      { outcome: 'decodeFailed', label: 'Não descodificou', count: 1, share: 33 }
    ]);
  });

  it('mantém a ordem dos motivos, seja qual for a ordem de chegada', () => {
    const report = summarizeScanAttempts([
      tentativa('decoded'),
      tentativa('decodeFailed'),
      tentativa('regionTooSmall', { regionWidth: 40, regionHeight: 20 }),
      tentativa('noRegion')
    ]);

    expect(report.slices.map(slice => slice.outcome)).toEqual([
      'noRegion',
      'regionTooSmall',
      'decodeFailed',
      'decoded'
    ]);
  });

  it('a última tentativa é a que chegou por último, não a mais grave', () => {
    const report = summarizeScanAttempts([tentativa('noRegion'), tentativa('decodeFailed')]);

    expect(report.last?.outcome).toBe('decodeFailed');
    expect(report.lastDescription).toBe('Não descodificou · performance 10 fps');
  });
});

describe('formatScanDiagnosticsReport — texto do painel', () => {
  it('sem tentativas diz que a sessão está limpa', () => {
    expect(formatScanDiagnosticsReport(summarizeScanAttempts([]))).toEqual({
      headline: SCAN_REPORT_EMPTY_HEADLINE,
      rows: []
    });
  });

  it('cabeçalho com o total e a última tentativa, uma linha por motivo', () => {
    const { headline, rows } = formatScanDiagnosticsReport(
      summarizeScanAttempts([
        tentativa('noRegion'),
        tentativa('noRegion'),
        // A última a chegar é a que o cabeçalho mostra, mesmo sendo a mais rara.
        tentativa('regionTooSmall', { regionWidth: 40, regionHeight: 20, profile: 'saver', decodeFps: 8 })
      ])
    );

    expect(headline).toBe(
      'Tentativas: 3 · última: Região pequena (40×20 px) · saver 8 fps'
    );
    expect(rows).toEqual(['Sem recorte · 2 (67%)', 'Região pequena · 1 (33%)']);
  });
});
