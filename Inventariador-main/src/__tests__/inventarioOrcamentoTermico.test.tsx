// @vitest-environment jsdom
// src/__tests__/inventarioOrcamentoTermico.test.tsx
// Captura 7a — prova que o relógio do orçamento térmico está ligado ao Inventory.
//
// O módulo `utils/thermalBudget` prova a conta (anel, uma amostra por episódio,
// mediana). O que faltava provar era a **ligação**: em standby não conta, um
// episódio de 48 °C dá uma só amostra, e abaixo de 45 °C recomeça.
//
// A ligação vive em `hooks/useThermalBudget`, que é o que o `Inventory` chama
// com os três sinais que já tem (temperatura do poller, leitor aberto, standby).
// Aqui monta-se um palco mínimo com esse hook — a mesma regra que corre no ecrã
// —, em vez de montar a app inteira.
//
// A outra metade — que o Inventory passa mesmo os três sinais reais e que
// «Limpar» usa o mesmo reset da sessão — está no gate de fonte
// `inventarioOrcamentoTermicoFonte.test.ts`, no estilo de
// `inventarioSessaoDiagnostico.test.ts`.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import React from 'react';
import { render, screen, cleanup } from '@testing-library/react';
import { useThermalBudget, type ThermalBudgetSignals } from '../hooks/useThermalBudget';
import { thermalBudgetSamples } from '../utils/thermalBudget';
import { resetScanDiagnostics } from '../utils/scanDiagnostics';

/** O palco: a regra do Inventory com os três sinais, e nada mais. */
const Palco = ({
  tempC,
  measured = true,
  scannerOpen,
  paused
}: Omit<ThermalBudgetSignals, 'measured'> & { measured?: boolean }) => {
  const bloqueado = useThermalBudget({ tempC, measured, scannerOpen, paused });
  return <p data-testid="bloqueado">{bloqueado ? 'sim' : 'nao'}</p>;
};

beforeEach(() => {
  // O reset da sessão repõe também o orçamento térmico: se não repusesse, as
  // amostras de um teste apareciam no seguinte.
  resetScanDiagnostics();
  vi.useFakeTimers();
  vi.setSystemTime(new Date(0));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('Inventory — o relógio térmico segue os três sinais do ecrã', () => {
  it('em standby o relógio pára: só conta o tempo com o leitor a correr', () => {
    const { rerender } = render(<Palco tempC={40} scannerOpen paused={false} />);

    // 1 s a ler; o ecrã fica 4 s em standby; volta e lê mais 2 s; chega aos 48 °C.
    vi.setSystemTime(new Date(1000));
    rerender(<Palco tempC={40} scannerOpen paused />);
    vi.setSystemTime(new Date(5000));
    rerender(<Palco tempC={40} scannerOpen paused={false} />);
    vi.setSystemTime(new Date(7000));
    rerender(<Palco tempC={49} scannerOpen paused={false} />);

    expect(thermalBudgetSamples()).toEqual([3000]);
  });

  it('com o leitor fechado não conta nada', () => {
    const { rerender } = render(<Palco tempC={40} scannerOpen={false} paused={false} />);

    vi.setSystemTime(new Date(60000));
    rerender(<Palco tempC={49} scannerOpen={false} paused={false} />);

    expect(thermalBudgetSamples()).toEqual([]);
  });

  it('um episódio de 48 °C dá uma só amostra e abaixo de 45 °C recomeça', () => {
    const { rerender } = render(<Palco tempC={40} scannerOpen paused={false} />);

    vi.setSystemTime(new Date(60000));
    rerender(<Palco tempC={49} scannerOpen paused={false} />);
    expect(thermalBudgetSamples()).toEqual([60000]);
    expect(screen.getByTestId('bloqueado').textContent).toBe('sim');

    // O poller de 5 s volta a ver 49/50 °C no mesmo episódio: não é outra amostra.
    vi.setSystemTime(new Date(65000));
    rerender(<Palco tempC={50} scannerOpen paused={false} />);
    expect(thermalBudgetSamples()).toEqual([60000]);

    // 46 °C está dentro da histerese: continua bloqueado (a regra é > 48 / < 45).
    vi.setSystemTime(new Date(70000));
    rerender(<Palco tempC={46} scannerOpen paused={false} />);
    expect(screen.getByTestId('bloqueado').textContent).toBe('sim');
    expect(thermalBudgetSamples()).toEqual([60000]);

    // Abaixo de 45 °C: liberta e o relógio recomeça para o episódio seguinte.
    vi.setSystemTime(new Date(80000));
    rerender(<Palco tempC={44} scannerOpen paused={false} />);
    expect(screen.getByTestId('bloqueado').textContent).toBe('nao');

    vi.setSystemTime(new Date(140000));
    rerender(<Palco tempC={49} scannerOpen paused={false} />);
    expect(thermalBudgetSamples()).toEqual([60000, 60000]);
  });

  it('temperatura simulada não bloqueia nem grava amostra', () => {
    // Sem a ponte nativa o poller devolve 35–42 °C simulados. Aqui força-se um
    // valor acima dos 48 °C com `measured: false` — o caso extremo do que o
    // simulador nunca dá — e o ecrã tem de ficar a ler.
    const { rerender } = render(<Palco tempC={40} scannerOpen paused={false} />);

    vi.setSystemTime(new Date(60000));
    rerender(<Palco tempC={52} measured={false} scannerOpen paused={false} />);

    expect(screen.getByTestId('bloqueado').textContent).toBe('nao');
    expect(thermalBudgetSamples()).toEqual([]);
  });
});

