// src/utils/scanDiagnostics.ts
// Diagnóstico de leitura do Scanner, observável e só em memória.
//
// Problema que resolve (checklist A3): hoje o Scanner só fala ao operador quando
// a persistência aceita a leitura ou quando falha. Entre o recorte do
// html5-qrcode e o ZXing há tentativas que não chegam ao operador: recorte
// ausente no arranque, recorte pequeno demais, ou recorte válido onde o ZXing
// não devolveu nada. Isso acontece silenciosamente e fica confuso em campo
// («o quadrado cobre o código, por que é que não leu?»).
//
// O que sai daqui (contrato mínimo, e nada mais nesta versão):
// - `ScanAttemptInput` — o que aparece numa tentativa (sem nenhum dado do ativo,
//   nem texto do código lido, nem configuração de câmara).
// - `classifyScanAttempt` — motivo da tentativa: `decoded`, `noRegion`,
//   `regionTooSmall`, `decodeFailed`.
// - `recordScanAttempt` / `recentScanAttempts` / `resetScanDiagnostics` —
//   ring buffer de no máximo 30 tentativas, em memória, sem persistir em
//   storage (para não separar o histórico de qualquer limpeza).
// - `recordReadLatency` — tempo até ler (captura 2).
// - `recordConfirmationLatency` — tempo entre a descodificação e a confirmação
//   (captura 2b), o número que mede o ganho dos índices em campo.
// - `recordConfirmationPhase` — leitura/gravação/auditoria/callback (captura
//   2c), para a próxima optimização ser medida e não inferida.
// - `markReaderOpened` / `recordStartToFirstRead` — do arranque do leitor à
//   primeira leitura entregue (etapa 1 da agenda do leitor).
// - `recordReadingSaved` / `recordReadingRefused` — gravadas contra recusadas
//   pela base, em contadores separados (etapa 1 da agenda do leitor).
//
// O que STAY-OUT, propositalmente:
// - nenhum UI nem `console` neste módulo: o `Scanner.tsx` é que lê
//   `describeScanAttempt` para a linha do rodapé (A1a), e o feedback de leitura
//   continua a ser dele.
// - nenhuma dependência de `threadId`, posição da caixa azul, config do video,
//   câmara escolhida ou texto do código descodificado.
// - nenhum envio para rede, nada em localStorage/sessionStorage.
import { medianOf } from './median';
import { resetThermalBudget } from './thermalBudget';

export type ScanProfile = 'performance' | 'saver';

export type ScanAttemptInput = {
  // `region` é o `qrRegion` interno do html5-qrcode (não API pública): pode
  // vir ausente, inválido, ou um objecto com x/y/width/height. O consumo deste
  // módulo guarda apenas as duas dimensões para a tentativa, nunca o `x/y`.
  region: unknown;
  // Modo de leitura do Scanner (barras ou QR). Usa-se o mesmo tipo do componente
  // para não inventar outro contrato: 'BARCODE' | 'QRCODE'.
  mode: 'BARCODE' | 'QRCODE';
  profile: ScanProfile;
  decodeFps: number;
  decoded: boolean;
};

export type ScanOutcome = 'noRegion' | 'regionTooSmall' | 'decoded' | 'decodeFailed';

export type ScanAttempt = {
  outcome: ScanOutcome;
  mode: 'BARCODE' | 'QRCODE';
  profile: ScanProfile;
  regionWidth: number | null;
  regionHeight: number | null;
  decodeFps: number;
};

type StoredAttempt = ScanAttempt;

const isUsableRegion = (r: unknown): r is { width: number; height: number } => {
  if (typeof r !== 'object' || r === null) return false;
  const candidate = r as Partial<Record<'width' | 'height', unknown>>;
  const dimensions = [candidate.width, candidate.height];
  return (
    dimensions.every((v) => typeof v === 'number' && Number.isFinite(v)) &&
    (candidate.width as number) > 0 &&
    (candidate.height as number) > 0
  );
};

export const MIN_USABLE_DECODE_PX = 64;
export const SCAN_DIAGNOSTICS_RING = 30;
// A9b — tempo contínuo SEM recorte, com a câmara viva, que justifica rearmar
// a câmara uma vez. Vive aqui, e não no `Scanner.tsx`, porque o texto do painel
// também o cita: se o limiar for afinado, a frase do painel acompanha em vez
// de mentir.
export const NO_REGION_REARM_DELAY_MS = 3000;

const _ring: StoredAttempt[] = [];


export const classifyScanAttempt = (input: ScanAttemptInput): ScanAttempt => {
  if (input.decoded) {
    // Quando o ZXing devolveu texto, a leitura aconteceu. Marcá-la como
    // `noRegion` (porque o recorte estivesse ainda não pronto) esconderia uma
    // leitura real — pior do que não ter diagnóstico.
    return {
      outcome: 'decoded',
      mode: input.mode,
      profile: input.profile,
      regionWidth: isUsableRegion(input.region) ? input.region.width : null,
      regionHeight: isUsableRegion(input.region) ? input.region.height : null,
      decodeFps: input.decodeFps
    };
  }

  if (!isUsableRegion(input.region)) {
    return {
      outcome: 'noRegion',
      mode: input.mode,
      profile: input.profile,
      regionWidth: null,
      regionHeight: null,
      decodeFps: input.decodeFps
    };
  }

  if (input.region.width < MIN_USABLE_DECODE_PX || input.region.height < MIN_USABLE_DECODE_PX) {
    return {
      outcome: 'regionTooSmall',
      mode: input.mode,
      profile: input.profile,
      regionWidth: input.region.width,
      regionHeight: input.region.height,
      decodeFps: input.decodeFps
    };
  }

  return {
    outcome: 'decodeFailed',
    mode: input.mode,
    profile: input.profile,
    regionWidth: input.region.width,
    regionHeight: input.region.height,
    decodeFps: input.decodeFps
  };
};

export const recordScanAttempt = (attempt: ScanAttempt): void => {
  _ring.push(attempt);

  while (_ring.length > SCAN_DIAGNOSTICS_RING) {
    _ring.shift();
  }

};

export const SCAN_OUTCOME_LABEL: Record<ScanOutcome, string> = {
  // `decoded` só entra no ring quando a leitura foi confirmada e a gravação
  // recusada — dizer só «lido» faria o operador achar que o ativo ficou gravado.
  decoded: 'Lido, não gravado',
  noRegion: 'Sem recorte',
  regionTooSmall: 'Região pequena',
  decodeFailed: 'Não descodificou'
};

/**
 * A1a — o motivo da tentativa em português, para o rodapé do leitor. A tradução
 * vive aqui, e não no componente, para a linha do Scanner e um futuro painel
 * dizerem o mesmo. Só texto: nunca o `x/y` do recorte nem o código lido.
 */
export const describeScanAttempt = (attempt: ScanAttempt): string => {
  const label = SCAN_OUTCOME_LABEL[attempt.outcome];
  const size =
    attempt.outcome === 'regionTooSmall' && attempt.regionWidth !== null && attempt.regionHeight !== null
      ? ` (${Math.round(attempt.regionWidth)}×${Math.round(attempt.regionHeight)} px)`
      : '';
  return `${label}${size} · ${attempt.profile} ${attempt.decodeFps} fps`;
};

export const recentScanAttempts = (): readonly ScanAttempt[] => [..._ring];

// A9b — quantos rearmes por falta de recorte esta sessão já gastou. O limiar
// de 3 s é uma escolha, não uma medição: este contador é o que a torna
// medível em campo (o painel do Gestor de Base mostra-o).
let _noRegionRearms = 0;

export const recordNoRegionRearm = (): void => {
  _noRegionRearms += 1;
};

export const noRegionRearmCount = (): number => _noRegionRearms;

// A9b — dos rearmes acima, quantos foram seguidos de leitura. Sem este par o
// contador só diz que a câmara foi rearmada, não se isso serviu de algo: é este
// número que dá veredicto sobre o limiar.
let _noRegionRearmsResolved = 0;

export const recordNoRegionRearmResolved = (): void => {
  _noRegionRearmsResolved += 1;
};

export const noRegionRearmResolvedCount = (): number => _noRegionRearmsResolved;

// Captura 5 — as recuperações do arranque, contadas em par. O A9 retoma a
// câmara sozinho (até 3 tentativas); esgotado o orçamento, o leitor fica com o
// botão «Tentar Novamente». Contar só o rearme do A9b deixava o painel a dizer
// «0» sobre um ecrã onde o operador já tinha tocado três vezes: estes dois
// números mostram se o leitor volta sozinho ou se continua a precisar de
// resgate manual — e é isso que diz se o A9 serve.
let _cameraRescans = 0;

export const recordCameraRescan = (): void => {
  _cameraRescans += 1;
};

export const cameraRescanCount = (): number => _cameraRescans;

let _manualCameraRetries = 0;

export const recordManualCameraRetry = (): void => {
  _manualCameraRetries += 1;
};

export const manualCameraRetryCount = (): number => _manualCameraRetries;

// Captura 2 — amostras do tempo até ler (ms), por leitura confirmada depois de
// um quadro com recorte válido que o ZXing não descodificou. A mediana é o que
// distingue «demorou mas leu» de «não lê», sem guardar nada do código lido.
export const SCAN_LATENCY_SAMPLES = 30;

let _readLatencies: number[] = [];

export const recordReadLatency = (ms: number): void => {
  if (!Number.isFinite(ms) || ms < 0) return;
  _readLatencies.push(Math.round(ms));
  while (_readLatencies.length > SCAN_LATENCY_SAMPLES) {
    _readLatencies.shift();
  }
};

export const readLatencySamples = (): readonly number[] => [..._readLatencies];

/** A mediana de amostras em ms — a mesma conta para a leitura e o térmico. */
export const readLatencyMedian = (): number | null => medianOf(_readLatencies);

// Captura 2b — tempo entre a descodificação e a confirmação da leitura (ms):
// o intervalo que o operador espera entre o código lido e o «Ativo Conferido com
// Sucesso». É este número que mede o ganho dos índices da v13 em campo, sem
// guardar nada do código lido.
export const SCAN_CONFIRMATION_SAMPLES = 30;

let _confirmationLatencies: number[] = [];

export const recordConfirmationLatency = (ms: number): void => {
  if (!Number.isFinite(ms) || ms < 0) return;
  _confirmationLatencies.push(Math.round(ms));
  while (_confirmationLatencies.length > SCAN_CONFIRMATION_SAMPLES) {
    _confirmationLatencies.shift();
  }
};

export const confirmationLatencySamples = (): readonly number[] => [..._confirmationLatencies];

export const confirmationLatencyMedian = (): number | null => medianOf(_confirmationLatencies);

// Captura 2c — as fases do tempo de confirmação, para a optimização seguinte
// ser medida NO APARELHO e não inferida: leitura (`scanAsset`), gravação
// (`update` dos dois espelhos), auditoria (log CONFERENCIA) e callback
// (`onUpdateAsset`, o estado global do app). A soma das fases pode ser menor
// que o total: há trabalho entre elas.
export type ConfirmationPhase = 'lookup' | 'write' | 'audit' | 'callback';

export const CONFIRMATION_PHASES: readonly ConfirmationPhase[] = [
  'lookup',
  'write',
  'audit',
  'callback'
];

export const CONFIRMATION_PHASE_LABEL: Record<ConfirmationPhase, string> = {
  lookup: 'leitura',
  write: 'gravação',
  audit: 'auditoria',
  callback: 'callback'
};

const _confirmationPhases: Record<ConfirmationPhase, number[]> = {
  lookup: [],
  write: [],
  audit: [],
  callback: []
};

type PendingConfirmation = { startedAt: number; phases: Record<ConfirmationPhase, number> };
const emptyPhases = (): Record<ConfirmationPhase, number> => ({
  lookup: 0,
  write: 0,
  audit: 0,
  callback: 0
});

// A medição é ABERTA na descodificação (`beginConfirmationMeasure`) e só é
// CONFIRMADA quando o consumidor devolve `true` (`commitConfirmationMeasure`).
// As fases ficam num buffer até lá: um descarte, uma recusa ou uma leitura sem
// gravação não deixa amostras — o total e as fases têm, por construção, o
// mesmo n (era o defeito das amostras sobre populações diferentes).
let _pendingConfirmation: PendingConfirmation | null = null;

export const beginConfirmationMeasure = (startedAt: number): void => {
  _pendingConfirmation = { startedAt, phases: emptyPhases() };
};

export const recordConfirmationPhase = (phase: ConfirmationPhase, ms: number): void => {
  if (!_pendingConfirmation) return;
  if (!Number.isFinite(ms) || ms < 0) return;
  _pendingConfirmation.phases[phase] += Math.round(ms);
};

export const discardConfirmationMeasure = (): void => {
  _pendingConfirmation = null;
};

/** Fecha a medição e grava total + fases juntos; sem medida aberta, não grava nada. */
export const commitConfirmationMeasure = (finishedAt: number): boolean => {
  const pending = _pendingConfirmation;
  _pendingConfirmation = null;
  if (!pending) return false;

  recordConfirmationLatency(finishedAt - pending.startedAt);
  for (const phase of CONFIRMATION_PHASES) {
    const samples = _confirmationPhases[phase];
    samples.push(pending.phases[phase]);
    while (samples.length > SCAN_CONFIRMATION_SAMPLES) {
      samples.shift();
    }
  }
  return true;
};

export const confirmationPhaseSamples = (phase: ConfirmationPhase): readonly number[] => [
  ..._confirmationPhases[phase]
];

export const confirmationPhaseMedian = (phase: ConfirmationPhase): number | null =>
  medianOf(_confirmationPhases[phase]);

// Etapa 1 da agenda do leitor — do arranque do leitor à primeira leitura
// entregue. Uma amostra por abertura: diz se o operador espera pelo motor ou se
// demora a apontar. Em memória, como o resto.
export const SCAN_START_SAMPLES = 30;
let _readerOpenedAt: number | null = null;
let _firstReadPending = false;
let _startToFirstRead: number[] = [];

/** Marca a abertura do leitor. Cada abertura espera uma primeira leitura. */
export const markReaderOpened = (at: number = Date.now()): void => {
  _readerOpenedAt = at;
  _firstReadPending = true;
};

/**
 * Fecha a espera na primeira leitura entregue. Devolve os ms medidos, ou `null`
 * quando não havia abertura à espera (leitura seguinte da mesma sessão).
 */
export const recordStartToFirstRead = (at: number = Date.now()): number | null => {
  if (_readerOpenedAt === null || !_firstReadPending) return null;
  const ms = Math.max(0, at - _readerOpenedAt);
  _startToFirstRead.push(ms);
  while (_startToFirstRead.length > SCAN_START_SAMPLES) _startToFirstRead.shift();
  _firstReadPending = false;
  return ms;
};

export const startToFirstReadSamples = (): readonly number[] => [..._startToFirstRead];

export const startToFirstReadMedian = (): number | null => medianOf(_startToFirstRead);

// Etapa 1 da agenda do leitor — leituras gravadas e leituras recusadas pela
// base, em contadores separados. O ring diz o motivo da tentativa; estes dois
// dizem o desfecho da gravação, que é o que o operador sente.
let _readingsSaved = 0;
let _readingsRefused = 0;

export const recordReadingSaved = (): void => {
  _readingsSaved += 1;
};

export const recordReadingRefused = (): void => {
  _readingsRefused += 1;
};

export const readingSaveCounts = (): { saved: number; refused: number } => ({
  saved: _readingsSaved,
  refused: _readingsRefused
});

// Etapa 4 da agenda do leitor — quanto tempo a chamada à base leva, medida na
// chamada (`onScan`) do leitor. Entram gravadas E recusadas: uma recusa lenta
// explica a espera do operador tão bem como uma gravação lenta, e é este o
// número que justifica o aviso «a gravar…".
//
// Uma leitura sem gravação (`onScan` devolve `void`) NÃO entra: nada foi
// gravado nem recusado, e misturá-la na mediana diluía o número que se quer
// medir. Em memória, como o resto.
export const SCAN_SAVE_TIME_SAMPLES = 30;

let _saveTimes: number[] = [];

export const recordSaveLatency = (ms: number): void => {
  if (!Number.isFinite(ms) || ms < 0) return;
  _saveTimes.push(Math.round(ms));
  while (_saveTimes.length > SCAN_SAVE_TIME_SAMPLES) {
    _saveTimes.shift();
  }
};

export const saveLatencySamples = (): readonly number[] => [..._saveTimes];

export const saveLatencyMedian = (): number | null => medianOf(_saveTimes);

// Etapa 6 da agenda do leitor — o ciclo da câmara do leitor nativo. Uma paragem
// por janela aberta, sem pausas duplas e sem reinícios às cegas: cada paragem
// tem um motivo, e cada reabertura conta. Sem estes números, «a câmara
// reinicia» continua a ser opinião.
export type CameraStopReason = 'modal' | 'pausa' | 'aba' | 'inativo' | 'erro' | 'manual' | 'fecho';

export const CAMERA_STOP_REASONS: readonly CameraStopReason[] = [
  'modal',
  'pausa',
  'aba',
  'inativo',
  'erro',
  'manual',
  'fecho'
];

export const CAMERA_STOP_REASON_LABEL: Record<CameraStopReason, string> = {
  modal: 'janela',
  pausa: 'pausa',
  aba: 'aba',
  inativo: 'inatividade',
  erro: 'erro',
  manual: 'reiniciar',
  fecho: 'fecho'
};

type CameraStopCounts = Record<CameraStopReason, number>;

const semParagens = (): CameraStopCounts => ({
  modal: 0,
  pausa: 0,
  aba: 0,
  inativo: 0,
  erro: 0,
  manual: 0,
  fecho: 0
});

let _cameraStops: CameraStopCounts = semParagens();
let _cameraRestarts = 0;

/** Conta uma paragem real da câmara (uma paragem pedida sem câmara não conta). */
export const recordCameraStop = (reason: CameraStopReason): void => {
  _cameraStops = { ..._cameraStops, [reason]: _cameraStops[reason] + 1 };
};

export const cameraStopCounts = (): CameraStopCounts => ({ ..._cameraStops });

export const cameraStopTotal = (): number =>
  CAMERA_STOP_REASONS.reduce((total, reason) => total + _cameraStops[reason], 0);

/** Uma reabertura da câmara depois de uma paragem: a primeira abertura não conta. */
export const recordCameraRestart = (): void => {
  _cameraRestarts += 1;
};

export const cameraRestartCount = (): number => _cameraRestarts;

// Etapa 2 da agenda do leitor — leituras julgadas pela caixa azul. Três
// desfechos, porque a caixa não julga tudo: `inside` (aceite), `outside`
// (ignorada) e `unknown` (o ML Kit não devolveu pontas, aceite como antes).
export type BoxReadKind = 'inside' | 'outside' | 'unknown';
export type BoxReadCounts = { inside: number; outside: number; unknown: number };

let _boxReads: BoxReadCounts = { inside: 0, outside: 0, unknown: 0 };
let _boxGeometry: string | null = null;

/** Conta o desfecho da caixa e guarda a geometria daquele quadro. */
export const recordBoxRead = (kind: BoxReadKind, geometry: string | null = null): void => {
  _boxReads = { ..._boxReads, [kind]: _boxReads[kind] + 1 };
  if (geometry) _boxGeometry = geometry;
};

export const boxReadCounts = (): BoxReadCounts => ({ ..._boxReads });

/** A última geometria medida (caixa e centro), para corrigir sem adivinhar. */
export const boxGeometryText = (): string | null => _boxGeometry;

export const resetScanDiagnostics = (): void => {
  _ring.length = 0;
  _noRegionRearms = 0;
  _noRegionRearmsResolved = 0;
  _cameraRescans = 0;
  _manualCameraRetries = 0;
  _readLatencies = [];
  _confirmationLatencies = [];
  _confirmationPhases.lookup = [];
  _confirmationPhases.write = [];
  _confirmationPhases.audit = [];
  _confirmationPhases.callback = [];
  _pendingConfirmation = null;
  _readerOpenedAt = null;
  _firstReadPending = false;
  _startToFirstRead = [];
  _readingsSaved = 0;
  _readingsRefused = 0;
  _saveTimes = [];
  _cameraStops = semParagens();
  _cameraRestarts = 0;
  _boxReads = { inside: 0, outside: 0, unknown: 0 };
  _boxGeometry = null;
  // Captura 7a — o orçamento térmico também é da sessão: o arranque do
  // inventário e o «Limpar» do painel repõem-no por aqui, e não cada um à sua
  // maneira (era assim que os dois resets podiam divergir).
  resetThermalBudget();
};
