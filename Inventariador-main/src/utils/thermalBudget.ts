// src/utils/thermalBudget.ts
// Captura 7a — orçamento térmico: quanto tempo de leitor até ao bloqueio dos 48 °C.
//
// O bloqueio a 48 °C (regra térmica do ecrã de inventário) pára as leituras. A
// captura 7 do brainstorm é baixar os fps antes do bloqueio chegar; mas um degrau
// escolhido por intuição pode só tornar o leitor mais lento sem adiar nada. Este
// módulo mede primeiro: o tempo de leitor a correr até ao bloqueio, para o degrau
// (7b) sair desta distribuição.
//
// O que conta: só o tempo com a câmara a correr. Em standby, em pausa ou já
// bloqueado a câmara está parada — o tempo de ecrã aberto não aquece o sensor e
// não serve para decidir fps. O relógio é iniciado e pausado pelo ecrã de
// inventário (abertura do leitor, standby, bloqueio).
//
// O que STAY-OUT, propositalmente:
// - nada em storage e nada em rede: as amostras são desta sessão, em memória;
// - nenhum limiar de degrau aqui: este módulo mede, não decide fps;
// - nenhum dado do ativo, do código lido, da câmara escolhida ou do recorte.
import { medianOf } from './median';

/** Quantas amostras o anel guarda, como o ring do diagnóstico (30). */
export const THERMAL_BUDGET_SAMPLES = 10;

/**
 * Um episódio abaixo de 1 s não é amostra: o leitor abriu já a 48 °C, e isso não
 * diz nada sobre aquecimento. Sem esta guarda o `n` da mediana contava aberturas
 * já em bloqueio.
 */
const MIN_SAMPLE_MS = 1000;

let _runningSince: number | null = null;
let _accumulatedMs = 0;
const _samples: number[] = [];

/** O leitor começou a correr (ou voltou de standby/pausa). Idempotente. */
export const startThermalClock = (now = Date.now()): void => {
  if (_runningSince !== null) return;
  _runningSince = now;
};

/** A câmara parou (standby, pausa ou bloqueio): guarda o tempo que correu. */
export const pauseThermalClock = (now = Date.now()): void => {
  if (_runningSince === null) return;
  _accumulatedMs += Math.max(0, now - _runningSince);
  _runningSince = null;
};

/**
 * O bloqueio dos 48 °C chegou: fecha o episódio e devolve o tempo de leitor que
 * ele levou, ou `null` quando não há relógio a correr (leitor fechado). O poller
 * de 5 s volta a ver 49 °C no mesmo episódio e não pode contar duas vezes —
 * fechar o episódio aqui é o que dá uma amostra por bloqueio.
 */
export const recordThermalBlock = (now = Date.now()): number | null => {
  if (_runningSince === null && _accumulatedMs === 0) return null;

  const total = _accumulatedMs + (_runningSince === null ? 0 : Math.max(0, now - _runningSince));
  _runningSince = null;
  _accumulatedMs = 0;

  const ms = Math.round(total);
  if (ms < MIN_SAMPLE_MS) return null;

  _samples.push(ms);
  while (_samples.length > THERMAL_BUDGET_SAMPLES) {
    _samples.shift();
  }

  return ms;
};

export const thermalBudgetSamples = (): readonly number[] => [..._samples];

/** A mediana é o degrau (robusta a um episódio anómalo), não o pior caso. */
export const thermalBudgetMedian = (): number | null => medianOf(_samples);

/**
 * Repõe as amostras e o episódio. Nada em storage.
 *
 * Com o relógio **a andar**, o episódio recomeça agora em vez de parar: o reset
 * da sessão pode chegar com o leitor aberto (entrada no inventário, «Limpar» no
 * painel), e parar o relógio aqui calava a medição até uma mudança de leitor,
 * standby ou bloqueio — o efeito do hook não volta a correr sozinho.
 */
export const resetThermalBudget = (now = Date.now()): void => {
  _accumulatedMs = 0;
  _runningSince = _runningSince === null ? null : now;
  _samples.length = 0;
};
