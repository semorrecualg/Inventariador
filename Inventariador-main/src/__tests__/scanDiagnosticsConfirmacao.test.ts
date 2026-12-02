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
  recordConfirmationLatency,
  resetScanDiagnostics,
  SCAN_CONFIRMATION_SAMPLES
} from '../utils/scanDiagnostics';
import { formatConfirmationLatency } from '../utils/scanDiagnosticsReport';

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
