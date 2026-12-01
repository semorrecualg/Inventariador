// @vitest-environment jsdom
// ============================================================================
// telemetriaFonte.test.ts — a temperatura tem de dizer de onde veio.
//
// O casco Android não expunha `window.ThermalModule`: `getDeviceMetrics()`
// caía sempre no fallback (35–42 °C simulados) e o `logTelemetry` gravava esse
// número inventado em `log_inventario_termico` como se fosse medido. Aqui
// fixa-se o contrato da ponte nativa, a marca `source` e a regra de que leitura
// simulada NÃO escreve no log térmico da nuvem.
// ============================================================================
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const { inserir } = vi.hoisted(() => ({ inserir: vi.fn().mockResolvedValue({ error: null }) }));

vi.mock('../services/supabaseService', () => ({
  supabase: {
    from: () => ({ insert: inserir })
  }
}));

import { telemetryService } from '../services/telemetryService';

type Ponte = { getDeviceMetrics: () => unknown };

const instalarPonte = (ponte: Ponte | undefined): void => {
  const alvo = window as unknown as { ThermalModule?: Ponte };
  if (ponte) alvo.ThermalModule = ponte;
  else delete alvo.ThermalModule;
};

beforeEach(() => {
  instalarPonte(undefined);
  inserir.mockClear();
});

afterEach(() => {
  instalarPonte(undefined);
});

describe('de onde vem a temperatura', () => {
  it('a ponte nativa devolve JSON e a leitura passa a ser do aparelho', async () => {
    instalarPonte({
      getDeviceMetrics: () =>
        '{"temp":41.3,"battery":77,"source":"battery","thermalStatus":"light"}'
    });

    const metricas = await telemetryService.getDeviceMetrics();

    expect(metricas.temp).toBe(41.3);
    expect(metricas.battery).toBe(77);
    expect(metricas.source).toBe('device');
    expect(metricas.thermalStatus).toBe('light');
  });

  it('a ponte pode responder com uma Promise (contrato antigo mantém-se)', async () => {
    instalarPonte({
      getDeviceMetrics: async () => ({ temp: 49.5, battery: 60, thermalStatus: 'severe' })
    });

    const metricas = await telemetryService.getDeviceMetrics();

    expect(metricas).toMatchObject({ temp: 49.5, battery: 60, source: 'device' });
  });

  it('sem ponte a temperatura é simulada e vem marcada como tal', async () => {
    const metricas = await telemetryService.getDeviceMetrics();

    expect(metricas.source).toBe('simulated');
    expect(metricas.temp).toBeGreaterThanOrEqual(35);
    expect(metricas.temp).toBeLessThanOrEqual(42);
  });

  it('uma ponte que devolve lixo não passa por medição', async () => {
    instalarPonte({ getDeviceMetrics: () => 'sem json aqui' });

    const metricas = await telemetryService.getDeviceMetrics();

    expect(metricas.source).toBe('simulated');
  });

  it('uma temperatura fora do plausível não passa por medição', async () => {
    instalarPonte({ getDeviceMetrics: () => ({ temp: 0, battery: 50 }) });

    const metricas = await telemetryService.getDeviceMetrics();

    expect(metricas.source).toBe('simulated');
  });
});

describe('o log térmico da nuvem só recebe temperatura medida', () => {
  it('leitura simulada não grava nada', async () => {
    await telemetryService.logTelemetry('user-1', 'ATIVO-1', false);

    expect(inserir).not.toHaveBeenCalled();
  });

  it('leitura do aparelho grava a temperatura que o sensor deu', async () => {
    instalarPonte({
      getDeviceMetrics: () => '{"temp":51.5,"battery":64,"source":"battery","thermalStatus":"severe"}'
    });

    await telemetryService.logTelemetry('user-1', 'ATIVO-1', true);

    expect(inserir).toHaveBeenCalledTimes(1);
    expect(inserir).toHaveBeenCalledWith(
      expect.objectContaining({
        usuario_id: 'user-1',
        ativo_tag: 'ATIVO-1',
        temp_celsius: 51.5,
        bateria_nivel: 64,
        lanterna_ativa: true
      })
    );
  });
});
