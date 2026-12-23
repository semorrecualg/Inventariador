// src/__tests__/scanDiagnosticsMedicao.test.ts
//
// Etapa 1 da agenda do leitor: medir sem mudar o comportamento. Aqui fixa-se o
// que os números novos querem dizer — uma amostra de arranque por abertura do
// leitor, gravadas separadas das recusadas, e o «Limpar» a repor tudo.
import { describe, it, expect, beforeEach } from 'vitest';
import {
  markReaderOpened,
  readingSaveCounts,
  recordReadLatency,
  recordReadingRefused,
  recordReadingSaved,
  recordStartToFirstRead,
  readLatencyMedian,
  readLatencySamples,
  resetScanDiagnostics,
  startToFirstReadMedian,
  startToFirstReadSamples
} from '../utils/scanDiagnostics';
import {
  formatReadLatency,
  formatReadingSaveCounts,
  formatBoxReadLine,
  formatStartToFirstRead,
  VOTES_UNAVAILABLE_LINE
} from '../utils/scanDiagnosticsReport';
import { buildScanDiagnosticsExport } from '../utils/scanDiagnosticsExport';

beforeEach(() => {
  resetScanDiagnostics();
});

describe('etapa 1 — arranque até à primeira leitura', () => {
  it('mede uma vez por abertura: a segunda leitura da mesma sessão não conta', () => {
    markReaderOpened(1000);

    expect(recordStartToFirstRead(2200)).toBe(1200);
    expect(recordStartToFirstRead(2600)).toBeNull();
    expect(startToFirstReadSamples()).toEqual([1200]);
    expect(startToFirstReadMedian()).toBe(1200);
  });

  it('sem abertura em aberto não inventa amostra', () => {
    expect(recordStartToFirstRead(5000)).toBeNull();
    expect(startToFirstReadSamples()).toEqual([]);
    expect(formatStartToFirstRead(startToFirstReadSamples(), startToFirstReadMedian())).toBe(
      'Arranque até à 1.ª leitura: sem amostra'
    );
  });

  it('cada abertura nova abre outra amostra e a mediana usa as duas', () => {
    markReaderOpened(0);
    recordStartToFirstRead(1000);
    markReaderOpened(10000);
    recordStartToFirstRead(13000);

    expect(startToFirstReadSamples()).toEqual([1000, 3000]);
    expect(startToFirstReadMedian()).toBe(2000);
  });

  it('um relógio que anda para trás não gera amostra negativa', () => {
    markReaderOpened(2000);
    expect(recordStartToFirstRead(1500)).toBe(0);
  });
});

describe('etapa 1 — gravadas contra recusadas', () => {
  it('conta cada desfecho no seu contador', () => {
    recordReadingSaved();
    recordReadingSaved();
    recordReadingRefused();

    expect(readingSaveCounts()).toEqual({ saved: 2, refused: 1 });
    expect(formatReadingSaveCounts(2, 1)).toBe('Leituras gravadas: 2 · recusadas pela base: 1');
  });

  it('«Limpar» repõe contadores e amostras', () => {
    markReaderOpened(0);
    recordStartToFirstRead(1000);
    recordReadingSaved();
    recordReadingRefused();

    resetScanDiagnostics();

    expect(startToFirstReadSamples()).toEqual([]);
    expect(startToFirstReadMedian()).toBeNull();
    expect(readingSaveCounts()).toEqual({ saved: 0, refused: 0 });
    // Uma abertura já limpa não mede a leitura seguinte.
    expect(recordStartToFirstRead(9000)).toBeNull();
  });
});

describe('etapa 1 — P95 da leitura', () => {
  it('com 20 amostras o P95 é a segunda pior, não a mediana', () => {
    for (let i = 1; i <= 20; i += 1) recordReadLatency(i * 100);

    const linha = formatReadLatency(readLatencySamples(), readLatencyMedian());

    expect(linha).toBe('Mediana até ler: 1050 ms · P95 1900 ms · n=20');
  });

  it('duas amostras não fingem um P95 diferente do máximo', () => {
    recordReadLatency(300);
    recordReadLatency(900);

    expect(formatReadLatency(readLatencySamples(), readLatencyMedian())).toBe(
      'Mediana até ler: 600 ms · P95 900 ms · n=2'
    );
  });
});

describe('etapa 1 — o export leva as linhas novas', () => {
  it('mostra o arranque, o par de gravações e o que ainda não se mede', () => {
    markReaderOpened(0);
    recordStartToFirstRead(1800);
    recordReadingSaved();
    recordReadingRefused();
    recordReadingRefused();

    const text = buildScanDiagnosticsExport();

    expect(text).toContain('Arranque até à 1.ª leitura: 1800 ms · n=1');
    expect(text).toContain('Leituras gravadas: 1 · recusadas pela base: 2');
    expect(text).toContain(VOTES_UNAVAILABLE_LINE);
    expect(text).toContain(formatBoxReadLine({ inside: 0, outside: 0, unknown: 0 }));
  });
});
