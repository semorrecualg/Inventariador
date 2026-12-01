// src/utils/scanDiagnosticsReport.ts
// A1b — o ring de diagnóstico agregado por motivo, para o painel do Gestor de
// Base.
//
// A linha do rodapé do leitor (A1a) responde no local a «por que não leu?».
// O suporte precisa do agregado da sessão: «12 tentativas, 5 sem recorte, 6 sem
// descodificação» diz o que a última tentativa sozinha não diz.
//
// Aqui só há contagem e texto: nenhuma leitura de storage, nenhum envio para
// rede, nenhum dado do ativo. A ordem dos motivos é fixa (do mais provável de
// ser problema de arranque para o menos), para o painel não mudar de forma a
// cada leitura.
import { ScanAttempt, ScanOutcome, SCAN_OUTCOME_LABEL, describeScanAttempt } from './scanDiagnostics';

export const SCAN_REPORT_EMPTY_HEADLINE = 'Sem tentativas nesta sessão';

const OUTCOME_ORDER: readonly ScanOutcome[] = ['noRegion', 'regionTooSmall', 'decodeFailed', 'decoded'];

export type ScanDiagnosticsSlice = {
  outcome: ScanOutcome;
  label: string;
  count: number;
  /** Percentagem inteira do total; pode não somar 100 por arredondamento. */
  share: number;
};

export type ScanDiagnosticsReport = {
  total: number;
  slices: ScanDiagnosticsSlice[];
  last: ScanAttempt | null;
  lastDescription: string | null;
};

export const summarizeScanAttempts = (attempts: readonly ScanAttempt[]): ScanDiagnosticsReport => {
  const total = attempts.length;
  const counts = new Map<ScanOutcome, number>();

  for (const attempt of attempts) {
    counts.set(attempt.outcome, (counts.get(attempt.outcome) ?? 0) + 1);
  }

  const slices: ScanDiagnosticsSlice[] = OUTCOME_ORDER.filter(
    outcome => (counts.get(outcome) ?? 0) > 0
  ).map(outcome => {
    const count = counts.get(outcome) ?? 0;
    return {
      outcome,
      label: SCAN_OUTCOME_LABEL[outcome],
      count,
      share: Math.round((count / total) * 100)
    };
  });

  const last = total > 0 ? attempts[total - 1] : null;

  return {
    total,
    slices,
    last,
    lastDescription: last ? describeScanAttempt(last) : null
  };
};

/**
 * Captura 2 — a mediana do tempo até ler, em texto. Sem amostras diz-se que
 * não há, em vez de mostrar «0 ms», que se leria como leitura instantânea.
 */
export const formatReadLatency = (samples: readonly number[], median: number | null): string =>
  median === null || samples.length === 0
    ? 'Mediana até ler: sem amostra'
    : `Mediana até ler: ${median} ms · n=${samples.length}`;

/** Cabeçalho e uma linha por motivo, prontos a mostrar. */
export const formatScanDiagnosticsReport = (
  report: ScanDiagnosticsReport
): { headline: string; rows: string[] } => {
  if (report.total === 0) {
    return { headline: SCAN_REPORT_EMPTY_HEADLINE, rows: [] };
  }

  return {
    headline: `Tentativas: ${report.total} · última: ${report.lastDescription}`,
    rows: report.slices.map(slice => `${slice.label} · ${slice.count} (${slice.share}%)`)
  };
};
