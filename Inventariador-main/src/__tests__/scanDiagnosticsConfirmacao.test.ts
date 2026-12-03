// ============================================================================
// scanDiagnosticsConfirmacao.test.ts — quanto tempo entre ler e confirmar.
//
// Captura 2b: o operador vê o código lido e espera pela confirmação da
// gravação. Aqui guarda-se, por leitura confirmada, esse intervalo em ms. A
// mediana é o número que mede o ganho dos índices da v13 em campo. Uma leitura
// descartada ou recusada pelo banco não entra — não houve confirmação.
// ============================================================================
import { describe, it, expect, beforeEach } from 'vitest';
import {
  confirmationLatencyMedian,
  confirmationLatencySamples,
  confirmationPhaseMedian,
  confirmationPhaseSamples,
  CONFIRMATION_PHASES,
  beginConfirmationMeasure,
  commitConfirmationMeasure,
  discardConfirmationMeasure,
  recordConfirmationLatency,
  recordConfirmationPhase,
  resetScanDiagnostics,
  SCAN_CONFIRMATION_SAMPLES
} from '../utils/scanDiagnostics';
import {
  formatConfirmationLatency,
  formatConfirmationPhase
} from '../utils/scanDiagnosticsReport';

beforeEach(() => {
  resetScanDiagnostics();
});

describe('amostras entre a descodificação e a confirmação', () => {
  it('sem confirmações medidas não há mediana', () => {
    expect(confirmationLatencySamples()).toEqual([]);
    expect(confirmationLatencyMedian()).toBeNull();
    expect(formatConfirmationLatency(confirmationLatencySamples(), confirmationLatencyMedian())).toBe(
      'Confirmação após descodificar: sem amostra'
    );
  });

  it('a mediana é o valor do meio, não a média', () => {
    recordConfirmationLatency(80);
    recordConfirmationLatency(20);
    recordConfirmationLatency(50);

    expect(confirmationLatencySamples()).toEqual([80, 20, 50]);
    expect(confirmationLatencyMedian()).toBe(50);
    expect(formatConfirmationLatency(confirmationLatencySamples(), confirmationLatencyMedian())).toBe(
      'Confirmação após descodificar: 50 ms · n=3'
    );
  });

  it('guarda só as últimas amostras, como o ring', () => {
    for (let i = 0; i < SCAN_CONFIRMATION_SAMPLES + 5; i += 1) {
      recordConfirmationLatency(10 + i);
    }

    const samples = confirmationLatencySamples();
    expect(samples).toHaveLength(SCAN_CONFIRMATION_SAMPLES);
    // As antigas caem: a primeira é a 6.ª registada.
    expect(samples[0]).toBe(15);
  });

  it('ignora valores inválidos em vez de contaminar a mediana', () => {
    recordConfirmationLatency(40);
    recordConfirmationLatency(-1);
    recordConfirmationLatency(Number.NaN);
    recordConfirmationLatency(Number.POSITIVE_INFINITY);

    expect(confirmationLatencySamples()).toEqual([40]);
  });

  it('a amostra é copiada — mexer na lista devolvida não altera o histórico', () => {
    recordConfirmationLatency(30);
    const samples = confirmationLatencySamples() as number[];

    samples.push(1);

    expect(confirmationLatencySamples()).toHaveLength(1);
  });

  it('o reset da sessão limpa as amostras', () => {
    recordConfirmationLatency(30);
    resetScanDiagnostics();

    expect(confirmationLatencySamples()).toEqual([]);
    expect(confirmationLatencyMedian()).toBeNull();
  });
});

/** Abre, marca e confirma uma leitura — é o caminho do Scanner + handleScan. */
const medir = (
  fases: Partial<Record<(typeof CONFIRMATION_PHASES)[number], number>>,
  totalMs = 0
): void => {
  beginConfirmationMeasure(0);
  for (const [phase, ms] of Object.entries(fases)) {
    recordConfirmationPhase(phase as (typeof CONFIRMATION_PHASES)[number], ms as number);
  }
  commitConfirmationMeasure(totalMs);
};

describe('fases da confirmação (captura 2c)', () => {
  it('cada fase tem anel e mediana próprios', () => {
    medir({ lookup: 1, write: 40, audit: 2, callback: 3 });
    medir({ lookup: 3, write: 60, audit: 4, callback: 6 });
    medir({ lookup: 2, write: 80, audit: 5, callback: 9 });

    expect(confirmationPhaseSamples('lookup')).toEqual([1, 3, 2]);
    expect(confirmationPhaseMedian('lookup')).toBe(2);
    expect(confirmationPhaseMedian('write')).toBe(60);
    expect(confirmationPhaseMedian('audit')).toBe(4);
    expect(confirmationPhaseMedian('callback')).toBe(6);
  });

  it('cada confirmação grava uma amostra em TODAS as fases e no total', () => {
    medir({ lookup: 1, write: 40, audit: 5, callback: 9 }, 60);
    medir({ lookup: 2, write: 50, audit: 6, callback: 7 }, 70);

    for (const phase of CONFIRMATION_PHASES) {
      expect(confirmationPhaseSamples(phase), `fase: ${phase}`).toHaveLength(2);
    }
    expect(confirmationLatencySamples()).toEqual([60, 70]);
  });

  it('descartar não deixa amostras, nem no total nem nas fases', () => {
    beginConfirmationMeasure(0);
    recordConfirmationPhase('write', 90);
    discardConfirmationMeasure();

    expect(confirmationLatencySamples()).toEqual([]);
    for (const phase of CONFIRMATION_PHASES) {
      expect(confirmationPhaseSamples(phase), `fase: ${phase}`).toEqual([]);
    }
  });

  it('marcar fases sem medição aberta não grava nada (ex.: repetir gravação)', () => {
    recordConfirmationPhase('write', 90);
    commitConfirmationMeasure(100);

    expect(confirmationLatencySamples()).toEqual([]);
    for (const phase of CONFIRMATION_PHASES) {
      expect(confirmationPhaseSamples(phase), `fase: ${phase}`).toEqual([]);
    }
  });

  it('as quatro fases têm nome legível e texto próprio', () => {
    expect(CONFIRMATION_PHASES).toEqual(['lookup', 'write', 'audit', 'callback']);

    expect(formatConfirmationPhase('write', [], null)).toBe('Confirmação — gravação: sem amostra');
    expect(formatConfirmationPhase('write', [40, 60], 50)).toBe(
      'Confirmação — gravação: 50 ms · n=2'
    );
    expect(formatConfirmationPhase('audit', [5], 5)).toBe('Confirmação — auditoria: 5 ms · n=1');
    expect(formatConfirmationPhase('callback', [9], 9)).toBe('Confirmação — callback: 9 ms · n=1');
    expect(formatConfirmationPhase('lookup', [2], 2)).toBe('Confirmação — leitura: 2 ms · n=1');
  });

  it('ignora valores inválidos e guarda só as últimas amostras', () => {
    medir({ write: -1 });
    medir({ write: Number.NaN });
    for (let i = 0; i < SCAN_CONFIRMATION_SAMPLES + 3; i += 1) {
      medir({ write: 10 + i });
    }

    const samples = confirmationPhaseSamples('write');
    expect(samples).toHaveLength(SCAN_CONFIRMATION_SAMPLES);
    expect(samples[0]).toBe(13);
  });

  it('o reset da sessão limpa as fases', () => {
    medir({ lookup: 2, write: 50 });
    resetScanDiagnostics();

    for (const phase of CONFIRMATION_PHASES) {
      expect(confirmationPhaseSamples(phase)).toEqual([]);
      expect(confirmationPhaseMedian(phase)).toBeNull();
    }
  });
});
