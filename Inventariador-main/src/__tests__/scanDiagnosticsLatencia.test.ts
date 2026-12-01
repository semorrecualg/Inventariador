// ============================================================================
// scanDiagnosticsLatencia.test.ts — quanto tempo o operador espera até ler.
//
// A captura 2 do brainstorm: «demorou mas leu» e «não leu» apareciam iguais no
// ring (tentativas soltas). Aqui guarda-se, por leitura confirmada, o tempo
// desde o primeiro quadro com recorte válido que o ZXing não descodificou. A
// mediana é o número que diz se o problema é de luz/ângulo (segundos) ou de
// pipeline (nunca lê).
// ============================================================================
import { describe, it, expect, beforeEach } from 'vitest';
import {
  readLatencyMedian,
  readLatencySamples,
  recordReadLatency,
  resetScanDiagnostics,
  SCAN_LATENCY_SAMPLES
} from '../utils/scanDiagnostics';

beforeEach(() => {
  resetScanDiagnostics();
});

describe('amostras de tempo até ler', () => {
  it('sem leituras medidas não há mediana', () => {
    expect(readLatencySamples()).toEqual([]);
    expect(readLatencyMedian()).toBeNull();
  });

  it('a mediana é o valor do meio, não a média', () => {
    recordReadLatency(900);
    recordReadLatency(100);
    recordReadLatency(400);

    expect(readLatencySamples()).toEqual([900, 100, 400]);
    expect(readLatencyMedian()).toBe(400);
  });

  it('com número par de amostras a mediana é a média dos dois do meio', () => {
    recordReadLatency(100);
    recordReadLatency(200);
    recordReadLatency(500);
    recordReadLatency(900);

    expect(readLatencyMedian()).toBe(350);
  });

  it('guarda só as últimas amostras, como o ring', () => {
    for (let i = 0; i < SCAN_LATENCY_SAMPLES + 5; i += 1) {
      recordReadLatency(100 + i);
    }

    const samples = readLatencySamples();
    expect(samples).toHaveLength(SCAN_LATENCY_SAMPLES);
    // As antigas caem: a primeira é a 6.ª registada.
    expect(samples[0]).toBe(105);
  });

  it('a amostra é copiada — mexer na lista devolvida não altera o histórico', () => {
    recordReadLatency(300);
    const samples = readLatencySamples() as number[];

    samples.push(1);

    expect(readLatencySamples()).toHaveLength(1);
  });

  it('o reset da sessão limpa as amostras', () => {
    recordReadLatency(300);
    resetScanDiagnostics();

    expect(readLatencySamples()).toEqual([]);
    expect(readLatencyMedian()).toBeNull();
  });
});
