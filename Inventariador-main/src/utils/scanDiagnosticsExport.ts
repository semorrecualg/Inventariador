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
  boxGeometryText,
  boxReadCounts,
  cameraRescanCount,
  cameraRestartCount,
  cameraStopCounts,
  type CameraStopReason,
  confirmationLatencyMedian,
  confirmationLatencySamples,
  confirmationPhaseMedian,
  confirmationPhaseSamples,
  CONFIRMATION_PHASES,
  manualCameraRetryCount,
  NO_REGION_REARM_DELAY_MS,
  noRegionRearmCount,
  noRegionRearmResolvedCount,
  readLatencyMedian,
  readLatencySamples,
  readingSaveCounts,
  recentScanAttempts,
  saveLatencyMedian,
  saveLatencySamples,
  startToFirstReadMedian,
  startToFirstReadSamples
} from './scanDiagnostics';
import {
  formatCameraCycleLine,
  formatCameraStartLine,
  formatBoxReadLine,
  formatConfirmationLatency,
  formatConfirmationPhase,
  formatReadLatency,
  formatReadingSaveCounts,
  formatSaveLatency,
  formatScanDiagnosticsReport,
  formatStartToFirstRead,
  formatThermalBudget,
  summarizeScanAttempts,
  VOTES_UNAVAILABLE_LINE,
  type ScanDiagnosticsReport
} from './scanDiagnosticsReport';
import { thermalBudgetMedian, thermalBudgetSamples } from './thermalBudget';
import { formatMlKitDiagnostic, getMlKitDiagnostic } from './mlkitScanner';

export const SCAN_EXPORT_TITLE = 'Diagnóstico de Leitura — Scanner';

export type ScanDiagnosticsSnapshot = {
  report: ScanDiagnosticsReport;
  rearms: number;
  resolved: number;
  rescans: number;
  manualRetries: number;
  latency: { samples: readonly number[]; median: number | null };
  /** Captura 2b — tempo entre a descodificação e a confirmação da leitura. */
  confirmation: { samples: readonly number[]; median: number | null };
  /** Captura 2c — as fases desse tempo, medidas no aparelho. */
  confirmationPhases: {
    phase: (typeof CONFIRMATION_PHASES)[number];
    samples: readonly number[];
    median: number | null;
  }[];
  /** Captura 7a — tempo de leitor até aos 48 °C; decide o degrau de fps (7b). */
  thermal: { samples: readonly number[]; median: number | null };
  /** Etapa 1 — do arranque do leitor à primeira leitura entregue. */
  start: { samples: readonly number[]; median: number | null };
  /** Etapa 1 — gravadas contra recusadas pela base. */
  saves: { saved: number; refused: number };
  /** Etapa 4 — quanto tempo a chamada à base leva (gravadas e recusadas). */
  saveTime: { samples: readonly number[]; median: number | null };
  /** Etapa 2 — leituras aceites, ignoradas e sem geometria pela caixa azul. */
  box: { inside: number; outside: number; unknown: number; geometry: string | null };
  /** Fase 7 — diagnóstico de câmara do leitor nativo ML Kit (null se nunca usado). */
  mlkit?: string | null;
  /** Etapa 6 — paragens da câmara por motivo e reaberturas depois de parar. */
  camera: { stops: Record<CameraStopReason, number>; restarts: number };
};

/** O estado actual do diagnóstico, sem tocar em storage nem em rede. */
export const readScanDiagnosticsSnapshot = (): ScanDiagnosticsSnapshot => ({
  report: summarizeScanAttempts(recentScanAttempts()),
  rearms: noRegionRearmCount(),
  resolved: noRegionRearmResolvedCount(),
  rescans: cameraRescanCount(),
  manualRetries: manualCameraRetryCount(),
  latency: { samples: readLatencySamples(), median: readLatencyMedian() },
  confirmation: {
    samples: confirmationLatencySamples(),
    median: confirmationLatencyMedian()
  },
  confirmationPhases: CONFIRMATION_PHASES.map(phase => ({
    phase,
    samples: confirmationPhaseSamples(phase),
    median: confirmationPhaseMedian(phase)
  })),
  thermal: { samples: thermalBudgetSamples(), median: thermalBudgetMedian() },
  start: { samples: startToFirstReadSamples(), median: startToFirstReadMedian() },
  saves: readingSaveCounts(),
  saveTime: { samples: saveLatencySamples(), median: saveLatencyMedian() },
  box: { ...boxReadCounts(), geometry: boxGeometryText() },
  mlkit: getMlKitDiagnostic() ? formatMlKitDiagnostic() : null,
  camera: { stops: cameraStopCounts(), restarts: cameraRestartCount() }
});

/** Uma linha por facto: cola-se em email, e compara-se entre duas sessões. */
export const formatScanDiagnosticsExport = (snapshot: ScanDiagnosticsSnapshot): string => {
  const { headline, rows } = formatScanDiagnosticsReport(snapshot.report);
  return [
    SCAN_EXPORT_TITLE,
    headline,
    ...rows,
    `Rearmes por falta de recorte: ${snapshot.rearms} (resolveram: ${snapshot.resolved}) · limiar ${Math.round(NO_REGION_REARM_DELAY_MS / 1000)} s`,
    formatCameraStartLine(snapshot.rescans, snapshot.manualRetries),
    formatCameraCycleLine(snapshot.camera.stops, snapshot.camera.restarts),
    formatReadLatency(snapshot.latency.samples, snapshot.latency.median),
    formatStartToFirstRead(snapshot.start.samples, snapshot.start.median),
    formatConfirmationLatency(snapshot.confirmation.samples, snapshot.confirmation.median),
    ...snapshot.confirmationPhases.map(item =>
      formatConfirmationPhase(item.phase, item.samples, item.median)
    ),
    formatThermalBudget(snapshot.thermal.samples, snapshot.thermal.median),
    formatReadingSaveCounts(snapshot.saves.saved, snapshot.saves.refused),
    formatSaveLatency(snapshot.saveTime.samples, snapshot.saveTime.median),
    formatBoxReadLine(snapshot.box),
    ...(snapshot.box.geometry ? [snapshot.box.geometry] : []),
    VOTES_UNAVAILABLE_LINE,
    ...(snapshot.mlkit ? [snapshot.mlkit] : [])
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
