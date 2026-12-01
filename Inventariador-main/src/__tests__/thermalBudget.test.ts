// src/__tests__/thermalBudget.test.ts
//
// Captura 7a — o orçamento térmico mede-se antes de se mexer nos fps.
//
// O bloqueio dos 48 °C já existe (`Inventory.tsx`, regra térmica) e pára as
// leituras. A captura 7 do brainstorm é baixar os fps antes do bloqueio — mas o
// degrau tem de vir dos números, não da intuição: primeiro mede-se quanto tempo
// de leitor passa até ao bloqueio, e é essa distribuição que decide o degrau.
//
// O que este contrato fixa (e o que NÃO fixa):
// - sem o leitor aberto não há amostra: o relógio não inventa tempo;
// - em standby, pausa ou bloqueado a câmara está parada e conta como tempo
//   fora — o número é tempo de leitor a correr, não tempo de ecrã aberto;
// - um episódio de bloqueio dá **uma** amostra, mesmo que o poller de 5 s
//   volte a ver 49 °C;
// - um episódio abaixo de 1 s não é amostra: o leitor abriu já a 48 °C e isso
//   não mede aquecimento;
// - a mediana do anel é o degrau (não o pior caso), e o anel guarda as últimas
//   `THERMAL_BUDGET_SAMPLES` — como o ring do diagnóstico;
// - nada em storage: os números vivem em memória e «Limpar» repõe-nos.
//
// O que só se valida em aparelho: se o degrau de fps adia mesmo os 48 °C e se o
// tempo medido corresponde a calor (armazém quente ≠ sala fria). Aqui prova-se a
// conta, não o estímulo.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  pauseThermalClock,
  recordThermalBlock,
  resetThermalBudget,
  startThermalClock,
  thermalBudgetMedian,
  thermalBudgetSamples,
  THERMAL_BUDGET_SAMPLES
} from '../utils/thermalBudget';
import { formatThermalBudget } from '../utils/scanDiagnosticsReport';
import { resetScanDiagnostics } from '../utils/scanDiagnostics';

beforeEach(() => {
  resetThermalBudget();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('thermalBudget — tempo de leitor até aos 48 °C (captura 7a)', () => {
  it('sem o leitor aberto não inventa amostra', () => {
    expect(recordThermalBlock(5000)).toBeNull();
    expect(thermalBudgetSamples()).toEqual([]);
  });

  it('conta só o tempo com o leitor a correr — o standby é tempo fora', () => {
    startThermalClock(0);
    pauseThermalClock(1000);
    // O ecrã esteve 4 s em standby: a câmara estava parada e não aqueceu.
    startThermalClock(5000);

    expect(recordThermalBlock(7000)).toBe(3000);
    expect(thermalBudgetSamples()).toEqual([3000]);
  });

  it('um episódio de bloqueio dá uma amostra, mesmo que o poller volte a ver 49 °C', () => {
    startThermalClock(0);
    expect(recordThermalBlock(60000)).toBe(60000);
    expect(recordThermalBlock(65000)).toBeNull();
    expect(thermalBudgetSamples()).toEqual([60000]);

    // Depois de a temperatura descer, um novo episódio mede de novo.
    startThermalClock(70000);
    expect(recordThermalBlock(130000)).toBe(60000);
    expect(thermalBudgetSamples()).toEqual([60000, 60000]);
  });

  it('leitor aberto já a 48 °C não é amostra — não mede aquecimento', () => {
    startThermalClock(0);
    expect(recordThermalBlock(500)).toBeNull();
    expect(thermalBudgetSamples()).toEqual([]);
  });

  it('a mediana é o degrau, não o pior caso', () => {
    for (const [inicio, fim] of [
      [0, 60000],
      [100000, 220000],
      [300000, 900000]
    ]) {
      startThermalClock(inicio);
      recordThermalBlock(fim);
    }

    expect(thermalBudgetSamples()).toEqual([60000, 120000, 600000]);
    expect(thermalBudgetMedian()).toBe(120000);
  });

  it('o anel guarda as últimas amostras — as antigas saem', () => {
    const total = THERMAL_BUDGET_SAMPLES + 1;
    for (let i = 0; i < total; i += 1) {
      startThermalClock(i * 100000);
      recordThermalBlock(i * 100000 + (i + 1) * 1000);
    }

    const samples = thermalBudgetSamples();
    expect(samples).toHaveLength(THERMAL_BUDGET_SAMPLES);
    // A primeira (1 s) saiu; a segunda (2 s) passou a ser a mais antiga.
    expect(samples[0]).toBe(2000);
  });

  it('o reset da sessão repõe o orçamento térmico — sessão e painel alinham', () => {
    startThermalClock(0);
    recordThermalBlock(60000);
    expect(thermalBudgetSamples()).toHaveLength(1);

    // É este o reset que o arranque do inventário e o «Limpar» do painel chamam.
    resetScanDiagnostics();

    expect(thermalBudgetSamples()).toEqual([]);
    expect(thermalBudgetMedian()).toBeNull();
  });

  it('o reset com o relógio a andar recomeça o episódio, não o mata', () => {
    startThermalClock(0);

    // A sessão recomeça a meio de uma medição — o leitor já estava aberto.
    resetThermalBudget(30000);

    // O episódio conta a partir do reset: 30 s depois, o bloqueio mede 30 s —
    // não zero (relógio morto) nem 60 s (tempo da sessão anterior).
    expect(recordThermalBlock(60000)).toBe(30000);
    expect(thermalBudgetSamples()).toEqual([30000]);
  });

  it('o reset da sessão não pára a contagem com o leitor a ler', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(0));
    startThermalClock();

    vi.setSystemTime(new Date(30000));
    resetScanDiagnostics();

    vi.setSystemTime(new Date(60000));
    expect(recordThermalBlock()).toBe(30000);
  });

  it('«Limpar» repõe as amostras e o relógio', () => {
    startThermalClock(0);
    recordThermalBlock(60000);
    expect(thermalBudgetSamples()).toHaveLength(1);

    resetThermalBudget();

    expect(thermalBudgetSamples()).toEqual([]);
    expect(thermalBudgetMedian()).toBeNull();
    // Sem relógio novo, o bloqueio seguinte não tem o que medir.
    expect(recordThermalBlock(120000)).toBeNull();
  });
});

describe('formatThermalBudget — o número em texto', () => {
  it('sem amostra diz que não há, e não «0 min»', () => {
    expect(formatThermalBudget([], null)).toBe('Leitor até 48 °C: sem amostra');
  });

  it('mostra minutos com vírgula, para se colar num email', () => {
    expect(formatThermalBudget([744000], 744000)).toBe('Leitor até 48 °C: 12,4 min (n=1)');
  });

  it('abaixo de um minuto mostra segundos', () => {
    expect(formatThermalBudget([45000], 45000)).toBe('Leitor até 48 °C: 45 s (n=1)');
  });
});
