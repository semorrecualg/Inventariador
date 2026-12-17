// src/hooks/useThermalBudget.ts
// Captura 7a — a ligação entre o ecrã de inventário e o relógio térmico.
//
// A regra térmica (bloquear aos 48 °C, libertar abaixo de 45 °C) e a medição do
// orçamento térmico estavam em dois efeitos do `Inventory`. Juntos aqui por duas
// razões: a regra que pára as leituras e a medição que vai decidir o degrau de
// fps (7b) não podem divergir — se a temperatura bloquear sem medir, o degrau
// fica sem dados; se medir sem bloquear, o número mente. E, como hook, a ligação
// passa a ser executável num teste com um palco mínimo, em vez de exigir montar
// a app inteira.
//
// O relógio só anda com o leitor aberto e a correr. Em standby, em pausa ou já
// bloqueado a câmara está parada: o tempo de ecrã aberto não aquece o sensor e
// não serve para decidir fps.
import { useEffect, useState } from 'react';
import { pauseThermalClock, recordThermalBlock, startThermalClock } from '../utils/thermalBudget';

/** Limites da regra térmica: bloqueia acima de 48 °C, liberta abaixo de 45 °C. */
export const THERMAL_BLOCK_C = 48;
export const THERMAL_UNBLOCK_C = 45;

export type ThermalBudgetSignals = {
  /** Temperatura do aparelho, do poller de 5 s (`useDeviceMetrics`). */
  tempC: number;
  /**
   * A temperatura é medida no aparelho (`source === 'device'`). Sem a ponte
   * nativa o poller devolve 35–42 °C simulados: esse número não pode bloquear
   * leituras nem entrar no orçamento térmico como se fosse campo.
   */
  measured: boolean;
  /** O leitor está aberto (`isScannerOpen`). */
  scannerOpen: boolean;
  /** O leitor está em pausa por outro motivo que não o bloqueio térmico. */
  paused: boolean;
};

/** Devolve o estado de bloqueio, como antes — os consumidores não mudam. */
export const useThermalBudget = ({ tempC, measured, scannerOpen, paused }: ThermalBudgetSignals): boolean => {
  const [blocked, setBlocked] = useState(false);

  useEffect(() => {
    if (!measured) return;
    if (tempC > THERMAL_BLOCK_C) {
      setBlocked(true);
      // Uma amostra por episódio: o poller volta a ver 49 °C e o módulo não
      // conta duas vezes (o episódio só fecha quando a temperatura desce).
      recordThermalBlock();
    } else if (tempC < THERMAL_UNBLOCK_C) {
      setBlocked(false);
    }
  }, [tempC, measured]);

  useEffect(() => {
    if (scannerOpen && !paused && !blocked) {
      startThermalClock();
    } else {
      pauseThermalClock();
    }
  }, [scannerOpen, paused, blocked]);

  return blocked;
};

export default useThermalBudget;
