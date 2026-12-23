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
import { percentileOf } from './median';
import {
  CameraStopReason,
  CAMERA_STOP_REASONS,
  CAMERA_STOP_REASON_LABEL,
  ScanAttempt,
  ScanOutcome,
  SCAN_OUTCOME_LABEL,
  CONFIRMATION_PHASE_LABEL,
  ConfirmationPhase,
  describeScanAttempt
} from './scanDiagnostics';

export const SCAN_REPORT_EMPTY_HEADLINE = 'Sem tentativas nesta sessão';

/**
 * Linha do arranque da câmara (captura 5), igual no painel e no export.
 *
 * O número vai antes do nome, por isso a concordância muda com ele: «1 retomada
 * automática», «3 retomadas automáticas». Um único contador já vale a pena — é
 * o caso que o suporte vê depois de um arranque que só precisou de uma
 * tentativa, e «1 retomadas» faz duvidar do resto do relatório.
 */
export const formatCameraStartLine = (rescans: number, manualRetries: number): string =>
  `Arranque da câmara: ${rescans} ${rescans === 1 ? 'retomada automática' : 'retomadas automáticas'} (A9) · ${manualRetries} «Tentar Novamente»`;

/**
 * Etapa 6 da agenda do leitor — o ciclo da câmara do leitor nativo: paragens
 * por motivo e reaberturas. «1 paragem (janela 1) · 1 reabertura» diz que a
 * janela custou uma paragem; um número maior denuncia a pausa dupla.
 */
export const formatCameraCycleLine = (
  stops: Record<CameraStopReason, number>,
  restarts: number
): string => {
  const total = CAMERA_STOP_REASONS.reduce((soma, reason) => soma + stops[reason], 0);
  const motivos = CAMERA_STOP_REASONS.filter(reason => stops[reason] > 0).map(
    reason => `${CAMERA_STOP_REASON_LABEL[reason]} ${stops[reason]}`
  );
  const fecho =
    total === 1 ? '1 paragem' : `${total} paragens`;
  const aberturas = restarts === 1 ? '1 reabertura' : `${restarts} reaberturas`;
  return `Câmara: ${fecho}${motivos.length > 0 ? ` (${motivos.join(' · ')})` : ''} · ${aberturas} depois de parar`;
};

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
export const formatReadLatency = (samples: readonly number[], median: number | null): string => {
  if (median === null || samples.length === 0) return 'Mediana até ler: sem amostra';
  // O P95 é a leitura quase mais lenta da sessão: é este número que a meta de
  // 500 ms da agenda olha, e não a mediana, que esconde as leituras más.
  const p95 = percentileOf(samples, 95);
  return `Mediana até ler: ${median} ms${p95 === null ? '' : ` · P95 ${p95} ms`} · n=${samples.length}`;
};

/**
 * Captura 2b — a mediana do tempo entre a descodificação e a confirmação. É o
 * número que mede o ganho dos índices da v13 em campo; sem amostras diz-se que
 * não há, em vez de «0 ms», que se leria como confirmação instantânea.
 */
export const formatConfirmationLatency = (samples: readonly number[], median: number | null): string =>
  median === null || samples.length === 0
    ? 'Confirmação após descodificar: sem amostra'
    : `Confirmação após descodificar: ${median} ms · n=${samples.length}`;

/**
 * Captura 2c — uma fase da confirmação em texto. O total (2b) continua a ser a
 * referência; estas linhas dizem ONDE ele é gasto no aparelho.
 */
export const formatConfirmationPhase = (
  phase: ConfirmationPhase,
  samples: readonly number[],
  median: number | null
): string =>
  median === null || samples.length === 0
    ? `Confirmação — ${CONFIRMATION_PHASE_LABEL[phase]}: sem amostra`
    : `Confirmação — ${CONFIRMATION_PHASE_LABEL[phase]}: ${median} ms · n=${samples.length}`;

/**
 * Etapa 1 da agenda do leitor — do arranque do leitor à primeira leitura
 * entregue. Uma amostra por abertura; sem amostra diz-se que não há, e não
 * «0 ms», que se leria como leitura instantânea.
 */
export const formatStartToFirstRead = (samples: readonly number[], median: number | null): string =>
  median === null || samples.length === 0
    ? 'Arranque até à 1.ª leitura: sem amostra'
    : `Arranque até à 1.ª leitura: ${median} ms · n=${samples.length}`;

/**
 * Etapa 1 da agenda do leitor — gravadas contra recusadas pela base. Os dois
 * números aparecem sempre: «12 gravadas, 0 recusadas» é tão informativo como
 * «9 gravadas, 3 recusadas».
 */
export const formatReadingSaveCounts = (saved: number, refused: number): string =>
  `Leituras gravadas: ${saved} · recusadas pela base: ${refused}`;

/**
 * Etapa 4 da agenda do leitor — quanto tempo a chamada à base leva. É este
 * número que diz se o aviso «a gravar…» aparece sempre ou só nos casos lentos.
 *
 * Entram só as leituras com desfecho da base: gravadas e recusadas. Uma leitura
 * sem gravação (`onScan` devolve `void`) não entra, e a linha diz isso por
 * palavras para ninguém procurar no número o que ele não mede.
 */
export const formatSaveLatency = (samples: readonly number[], median: number | null): string =>
  median === null || samples.length === 0
    ? 'Tempo de gravação: sem amostra · gravadas e recusadas (leituras sem gravação não contam)'
    : `Tempo de gravação: ${median} ms · n=${samples.length} · gravadas e recusadas (leituras sem gravação não contam)`;

/**
 * Etapa 1 — dois números que faltam no diagnóstico. Dizer na linha que não
 * existem evita que alguém os procure ou os leia como zero.
 */
export const VOTES_UNAVAILABLE_LINE =
  'Votos por leitura: não disponível — o ML Kit não expõe o número de votos';

/**
 * Etapa 2 — os três desfechos da caixa azul, sempre os três. «8 aceites · 3
 * fora» diz que o filtro está a trabalhar; «0 aceites · 0 fora» diz que ainda
 * não houve leitura nenhuma, e não que a caixa nunca recusa.
 */
export const formatBoxReadLine = (counts: {
  inside: number;
  outside: number;
  unknown: number;
}): string =>
  `Caixa azul: ${counts.inside} aceites · ${counts.outside} fora (ignoradas) · ${counts.unknown} sem geometria`;

const formatDuracao = (ms: number): string =>
  ms < 60000 ? `${Math.round(ms / 1000)} s` : `${(ms / 60000).toFixed(1).replace('.', ',')} min`;

/**
 * Captura 7a — o tempo de leitor até aos 48 °C em texto. É este número que vai
 * decidir o degrau de fps (7b): sem amostra diz-se que não há, e não «0 min»,
 * que se leria como bloqueio imediato.
 */
export const formatThermalBudget = (samples: readonly number[], median: number | null): string =>
  median === null || samples.length === 0
    ? 'Leitor até 48 °C: sem amostra'
    : `Leitor até 48 °C: ${formatDuracao(median)} (n=${samples.length})`;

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
