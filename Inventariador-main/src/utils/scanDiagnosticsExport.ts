// src/utils/scanDiagnosticsExport.ts
// Captura 4 — o diagnóstico sai do aparelho como texto.
//
// O painel responde no local, mas o suporte recebe-o por mensagem ou email. Um
// relatório copiável resolve isso sem servidor, sem ficheiro e sem storage: o
// texto vem do mesmo módulo que alimenta o painel, portanto não pode divergir
// dele.
//
// O que entra: agregado por motivo, par de rearmes com o limiar, mediana até ler
// e as recuperações do arranque (retomadas do A9 e toques manuais). O que NÃO
// entra: texto do código lido, dados do ativo, câmara escolhida, coordenadas do
// recorte. Colar isto num ticket não revela inventário.
import {
  cameraRescanCount,
  manualCameraRetryCount,
  NO_REGION_REARM_THRESHOLD,
  noRegionRearmCount,
  noRegionRearmResolvedCount,
  readLatencyMedian,
  readLatencySamples,
  recentScanAttempts
} from './scanDiagnostics';
import {
  formatReadLatency,
  formatScanDiagnosticsReport,
  summarizeScanAttempts,
  type ScanDiagnosticsReport
} from './scanDiagnosticsReport';

export const SCAN_EXPORT_TITLE = 'Diagnóstico de Leitura — Scanner';

export type ScanDiagnosticsSnapshot = {
  report: ScanDiagnosticsReport;
  rearms: number;
  resolved: number;
  rescans: number;
  manualRetries: number;
  latency: { samples: readonly number[]; median: number | null };
};

/** O estado actual do diagnóstico, sem tocar em storage nem em rede. */
export const readScanDiagnosticsSnapshot = (): ScanDiagnosticsSnapshot => ({
  report: summarizeScanAttempts(recentScanAttempts()),
  rearms: noRegionRearmCount(),
  resolved: noRegionRearmResolvedCount(),
  rescans: cameraRescanCount(),
  manualRetries: manualCameraRetryCount(),
  latency: { samples: readLatencySamples(), median: readLatencyMedian() }
});

/** Uma linha por facto: cola-se em email, e compara-se entre duas sessões. */
export const formatScanDiagnosticsExport = (snapshot: ScanDiagnosticsSnapshot): string => {
  const { headline, rows } = formatScanDiagnosticsReport(snapshot.report);
  return [
    SCAN_EXPORT_TITLE,
    headline,
    ...rows,
    `Rearmes por falta de recorte: ${snapshot.rearms} (resolveram: ${snapshot.resolved}) · limiar ${NO_REGION_REARM_THRESHOLD}`,
    `Arranque da câmara: ${snapshot.rescans} retomadas automáticas (A9) · ${snapshot.manualRetries} «Tentar Novamente»`,
    formatReadLatency(snapshot.latency.samples, snapshot.latency.median)
  ].join('\n');
};

export const buildScanDiagnosticsExport = (): string =>
  formatScanDiagnosticsExport(readScanDiagnosticsSnapshot());

/**
 * Copia para a área de transferência. Devolve `false` quando o navegador não a
 * expõe (contexto não seguro, WebView antiga) ou recusa a escrita: quem chama
 * tem de mostrar o texto, não fingir que copiou.
 */
export const copyScanDiagnosticsToClipboard = async (text: string): Promise<boolean> => {
  try {
    const clipboard = typeof navigator === 'undefined' ? undefined : navigator.clipboard;
    if (!clipboard || typeof clipboard.writeText !== 'function') return false;
    await clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
};
