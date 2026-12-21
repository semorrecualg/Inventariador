import { Geolocation } from '@capacitor/geolocation';
import { logger } from './logger';

/**
 * GPS DE SATÉLITE PURO (APK Android)
 * ============================================================================
 * O plugin `@capacitor/geolocation` pede a posição ao serviço de localização do
 * Google, que mistura satélite, Wi-Fi e antena de telemóvel. Com dados ligados o
 * telemóvel aceita um ponto de Wi-Fi: é rápido e barato, mas cai dezenas de
 * metros. Em modo avião não há rede e sobra o satélite — foi por isso que as
 * leituras de campo ficaram boas.
 *
 * O casco Android (`android-overlay/MainActivity.java`) expõe
 * `window.GpsSateliteModule`, que escuta SÓ o `GPS_PROVIDER`. Esta porta lê essa
 * ponte primeiro e devolve `null` quando ela não existe (web, testes, APK
 * antigo). Quem chama decide o que fazer com o `null` — a captura do ativo cai
 * então no plugin de sempre.
 */

/** O que a ponte Java devolve em `ultima()`. */
export interface FixSatelite {
  lat: number;
  lng: number;
  /** Precisão declarada pelo recetor (m). -1 quando o aparelho não informa. */
  accuracy: number;
  altitude: number | null;
  /** Relógio do sistema (ms) no momento da leitura. */
  em: number;
  /** Satélites a entrar no fix. -1 quando o aparelho não informa. */
  satelites: number;
}

interface RespostaDaPonte {
  ok?: boolean;
  erro?: string;
  lat?: number;
  lng?: number;
  accuracy?: number;
  altitude?: number | null;
  em?: number;
  satelites?: number;
}

interface PonteGpsSatelite {
  iniciar: () => string;
  ultima: () => string;
  parar: () => void;
}

type JanelaComPonte = Window & { GpsSateliteModule?: PonteGpsSatelite };

const obterPonte = (): PonteGpsSatelite | null => {
  if (typeof window === 'undefined') return null;
  const ponte = (window as JanelaComPonte).GpsSateliteModule;
  if (!ponte || typeof ponte.iniciar !== 'function' || typeof ponte.ultima !== 'function') {
    return null;
  }
  return ponte;
};

/** O APK tem a ponte de satélite puro? */
export const gpsSateliteDisponivel = (): boolean => obterPonte() !== null;

const lerJson = (texto: string): RespostaDaPonte | null => {
  try {
    const dados = JSON.parse(texto) as RespostaDaPonte;
    return dados && typeof dados === 'object' ? dados : null;
  } catch {
    return null;
  }
};

const esperar = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Uma leitura fresca do satélite.
 *
 * Fresca quer dizer medida DEPOIS de este pedido começar: a leitura que já
 * estava na ponte é recusada, porque uma posição velha arrasta o ponto do ativo.
 * Devolve `null` quando não há ponte, quando falta permissão, quando o GPS está
 * desligado ou quando o satélite não fecha dentro do tempo.
 */
export const lerGpsSatelite = async (
  timeoutMs = 10000,
  intervaloMs = 200
): Promise<FixSatelite | null> => {
  const ponte = obterPonte();
  if (!ponte) return null;

  const inicio = Date.now();
  let estado = lerJson(ponte.iniciar());
  if (!estado?.ok && estado?.erro === 'sem_permissao') {
    // A permissão é a mesma do plugin; pedi-la aqui evita um `null` só porque
    // ninguém a pediu ainda nesta sessão.
    const pedido = await Geolocation.requestPermissions({ permissions: ['location'] }).catch(
      () => null
    );
    if (pedido?.location !== 'granted') return null;
    estado = lerJson(ponte.iniciar());
  }
  if (!estado?.ok) {
    logger.info(`>>> [GPS satélite] Ponte sem leitura (${estado?.erro ?? 'desconhecido'}).`);
    return null;
  }

  while (Date.now() - inicio < timeoutMs) {
    const leitura = lerJson(ponte.ultima());
    if (leitura?.ok) {
      const lat = Number(leitura.lat);
      const lng = Number(leitura.lng);
      const accuracy = Number(leitura.accuracy);
      const em = Number(leitura.em);
      const fresca = Number.isFinite(em) && em >= inicio - 500;
      if (Number.isFinite(lat) && Number.isFinite(lng) && fresca) {
        return {
          lat,
          lng,
          accuracy: Number.isFinite(accuracy) ? accuracy : -1,
          altitude:
            leitura.altitude === null || leitura.altitude === undefined
              ? null
              : Number(leitura.altitude),
          em,
          satelites: Number.isFinite(Number(leitura.satelites)) ? Number(leitura.satelites) : -1,
        };
      }
    }
    await esperar(intervaloMs);
  }

  logger.info('>>> [GPS satélite] Sem ponto fresco dentro do tempo; segue a via de sempre.');
  return null;
};
