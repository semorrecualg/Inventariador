import { supabase } from './supabaseService';

/** Estado térmico do sistema devolvido pelo Android (API 29+). */
export type ThermalStatus =
  | 'none'
  | 'light'
  | 'moderate'
  | 'severe'
  | 'critical'
  | 'emergency'
  | 'shutdown'
  | 'unknown';

export interface DeviceMetrics {
  /** °C. Medido no aparelho quando `source === 'device'`; inventado quando é 'simulated'. */
  temp: number;
  battery: number;
  /**
   * De onde veio a temperatura. Só a leitura medida no aparelho pode bloquear
   * as leituras e entrar no log térmico da nuvem: o fallback simulado (35–42 °C)
   * é para a UI ter um número no preview, não é medição.
   */
  source: 'device' | 'simulated';
  /** Estado térmico do sistema, quando a ponte nativa o souber dizer. */
  thermalStatus?: ThermalStatus;
}

/** Ponte nativa: `android-overlay/MainActivity.java` regista-a no WebView. */
type ThermalBridge = { getDeviceMetrics: () => unknown };

/** Fora disto não é temperatura de telemóvel — é lixo da ponte ou sensor avariado. */
const TEMP_MIN_PLAUSIBLE_C = 0;
const TEMP_MAX_PLAUSIBLE_C = 120;

const ESTADOS_TERMICOS: readonly ThermalStatus[] = [
  'none',
  'light',
  'moderate',
  'severe',
  'critical',
  'emergency',
  'shutdown',
  'unknown'
];

/** Lê o payload da ponte (JSON em texto, objecto, ou Promise) e valida-o. */
function leituraDoAparelho(bruto: unknown): DeviceMetrics | null {
  let dados: unknown = bruto;
  if (typeof dados === 'string') {
    try {
      dados = JSON.parse(dados);
    } catch {
      return null;
    }
  }
  if (!dados || typeof dados !== 'object') return null;

  const cru = dados as { temp?: unknown; tempC?: unknown; battery?: unknown; thermalStatus?: unknown };
  const valor = cru.temp ?? cru.tempC;
  const temp = typeof valor === 'string' ? parseFloat(valor) : valor;
  if (typeof temp !== 'number' || !Number.isFinite(temp)) return null;
  if (temp <= TEMP_MIN_PLAUSIBLE_C || temp >= TEMP_MAX_PLAUSIBLE_C) return null;

  const bateria = typeof cru.battery === 'number' && Number.isFinite(cru.battery)
    ? Math.round(cru.battery)
    : 100;
  const estado = ESTADOS_TERMICOS.includes(cru.thermalStatus as ThermalStatus)
    ? (cru.thermalStatus as ThermalStatus)
    : undefined;

  return {
    temp: Math.round(temp * 10) / 10,
    battery: Math.min(100, Math.max(0, bateria)),
    source: 'device',
    ...(estado ? { thermalStatus: estado } : {})
  };
}

class TelemetryService {
  private scanCount: number = 0;
  private lastLoggedTemp: number | null = null;
  private lastLoggedBattery: number | null = null;
  private batchBuffer: unknown[] = [];

  /**
   * Obtém métricas do dispositivo.
   *
   * 1. Ponte nativa (`window.ThermalModule`, instalada pelo casco Android):
   *    temperatura da bateria em °C + estado térmico do sistema.
   * 2. Fallback Web: bateria real, temperatura **simulada e marcada** — serve
   *    para a UI do preview, nunca para bloquear leituras nem para a nuvem.
   */
  async getDeviceMetrics(): Promise<DeviceMetrics> {
    try {
      const ponte = (window as unknown as { ThermalModule?: ThermalBridge }).ThermalModule;
      if (ponte && typeof ponte.getDeviceMetrics === 'function') {
        const medidas = leituraDoAparelho(await ponte.getDeviceMetrics());
        if (medidas) return medidas;
      }
      return await this.metricasSimuladas();
    } catch (error) {
      console.error('Erro ao obter métricas do dispositivo:', error);
      return await this.metricasSimuladas();
    }
  }

  private async metricasSimuladas(): Promise<DeviceMetrics> {
    let batteryLevel = 100;
    try {
      if ('getBattery' in navigator) {
        const battery = await (navigator as unknown as { getBattery: () => Promise<{ level: number }> }).getBattery();
        batteryLevel = Math.round(battery.level * 100);
      }
    } catch {
      // Sem Battery API fica 100% — o número simulado não é usado como medição.
    }

    // Temperatura simulada para o preview (entre 35 e 42 graus), marcada.
    const simulatedTemp = 35 + Math.random() * 7;

    return {
      temp: parseFloat(simulatedTemp.toFixed(1)),
      battery: batteryLevel,
      source: 'simulated'
    };
  }

  /**
   * Registra telemetria com lógica de throttle.
   * Envia apenas se:
   * 1. 5 novas leituras realizadas.
   * 2. Variação de temperatura > 2°C.
   * 3. Queda de bateria > 5%.
   *
   * Leitura simulada não entra no log: um número inventado gravado em
   * `log_inventario_termico` seria indistinguível de uma medição de campo.
   */
  async logTelemetry(userId: string, tag: string | null, torchActive: boolean = false) {
    const metrics = await this.getDeviceMetrics();
    if (metrics.source !== 'device') return;
    this.scanCount++;

    const shouldLog = 
      this.scanCount >= 5 || 
      (this.lastLoggedTemp !== null && Math.abs(metrics.temp - this.lastLoggedTemp) > 2) ||
      (this.lastLoggedBattery !== null && (this.lastLoggedBattery - metrics.battery) > 5) ||
      this.lastLoggedTemp === null;

    if (shouldLog) {
      await this.persistLog(userId, tag, metrics, torchActive);
      this.scanCount = 0;
      this.lastLoggedTemp = metrics.temp;
      this.lastLoggedBattery = metrics.battery;
    }
  }

  private async persistLog(userId: string, tag: string | null, metrics: DeviceMetrics, torchActive: boolean) {
    if (!supabase) return;
    try {
      const { error } = await supabase
        .from('log_inventario_termico')
        .insert({
          usuario_id: userId,
          ativo_tag: tag,
          temp_celsius: metrics.temp,
          bateria_nivel: metrics.battery,
          lanterna_ativa: torchActive,
          timestamp: new Date().toISOString()
        });

      if (error) throw error;
    } catch (error) {
      console.error('Erro ao persistir log térmico:', error);
    }
  }
}

export const telemetryService = new TelemetryService();
