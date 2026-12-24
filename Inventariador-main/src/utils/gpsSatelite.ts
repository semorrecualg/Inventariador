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

/** Constrói o fix a partir do JSON da ponte; `null` quando não há ponto válido. */
const montarFix = (leitura: RespostaDaPonte | null): FixSatelite | null => {
  if (!leitura?.ok) return null;
  const lat = Number(leitura.lat);
  const lng = Number(leitura.lng);
  const accuracy = Number(leitura.accuracy);
  const em = Number(leitura.em);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || !Number.isFinite(em)) return null;
  return {
    lat,
    lng,
    accuracy: Number.isFinite(accuracy) ? accuracy : -1,
    altitude:
      leitura.altitude === null || leitura.altitude === undefined
        ? null
        : Number(leitura.altitude),
    em,
    satelites: Number.isFinite(Number(leitura.satelites)) ? Number(leitura.satelites) : -1
  };
};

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
    const fix = montarFix(lerJson(ponte.ultima()));
    // A leitura tem de ser medida DEPOIS do pedido: uma posição já na ponte é
    // velha e arrasta o ponto do ativo.
    if (fix && fix.em >= inicio - 500) return fix;
    await esperar(intervaloMs);
  }

  logger.info('>>> [GPS satélite] Sem ponto fresco dentro do tempo; segue a via de sempre.');
  return null;
};

/** Quem recebe as leituras contínuas do satélite. */
export type AssinanteGpsSatelite = (fix: FixSatelite) => void;

/**
 * CORRENTE CONTÍNUA DO SATÉLITE
 * ============================================================================
 * O rastreio contínuo do app e o pino ao vivo do contorno precisam de uma
 * posição a cada segundo, não de um ponto novo por pedido. Um `lerGpsSatelite`
 * por ciclo obrigava a esperar por um fix posterior ao início de cada pedido e,
 * quando o satélite demorava, a leitura caía no plugin de rede — o pino voltava
 * a saltar para o ponto de Wi-Fi com os dados ligados.
 *
 * Esta corrente abre a ponte UMA vez e lê `ultima()` a cada 500 ms. Entrega
 * cada fix novo a todos os assinantes. Quando o último assinante sai, a
 * corrente fecha; a ponte desliga-se sozinha 60 s depois do último pedido.
 */
let aCorrer = false;
let timerDaCorrente: ReturnType<typeof setTimeout> | null = null;
let ultimoEntregueEm = 0;
const assinantesDaCorrente = new Set<AssinanteGpsSatelite>();
const INTERVALO_DA_CORRENTE_MS = 500;
/** Um fix com esta idade ainda serve para começar o pino sem esperar 1 s. */
const IDADE_MAXIMA_DO_PRIMEIRO_FIX_MS = 3000;

const entregar = (fix: FixSatelite) => {
  if (fix.em <= ultimoEntregueEm) return;
  ultimoEntregueEm = fix.em;
  for (const assinante of Array.from(assinantesDaCorrente)) {
    try {
      assinante(fix);
    } catch (erro) {
      logger.warn('>>> [GPS satélite] Assinante falhou (silenciado):', erro);
    }
  }
};

const pararCorrente = () => {
  aCorrer = false;
  if (timerDaCorrente) {
    clearTimeout(timerDaCorrente);
    timerDaCorrente = null;
  }
};

const abrirCorrente = async () => {
  if (aCorrer) return;
  const ponte = obterPonte();
  if (!ponte) return;

  let estado = lerJson(ponte.iniciar());
  if (!estado?.ok && estado?.erro === 'sem_permissao') {
    const pedido = await Geolocation.requestPermissions({ permissions: ['location'] }).catch(
      () => null
    );
    if (pedido?.location !== 'granted') return;
    estado = lerJson(ponte.iniciar());
  }
  if (!estado?.ok) {
    logger.info(`>>> [GPS satélite] Corrente sem leitura (${estado?.erro ?? 'desconhecido'}).`);
    return;
  }

  aCorrer = true;
  ultimoEntregueEm = Date.now() - IDADE_MAXIMA_DO_PRIMEIRO_FIX_MS;

  const ciclo = () => {
    timerDaCorrente = null;
    if (!aCorrer) return;
    const fix = montarFix(lerJson(ponte.ultima()));
    if (fix) entregar(fix);
    if (aCorrer) timerDaCorrente = setTimeout(ciclo, INTERVALO_DA_CORRENTE_MS);
  };
  timerDaCorrente = setTimeout(ciclo, INTERVALO_DA_CORRENTE_MS);
};

/**
 * Assina o satélite puro. Devolve a função que cancela a assinatura.
 *
 * Sem a ponte do APK devolve uma função vazia e nunca chama o assinante — quem
 * chama decide a via de sempre.
 */
export const assinarGpsSatelite = (assinante: AssinanteGpsSatelite): (() => void) => {
  if (!gpsSateliteDisponivel()) return () => undefined;
  assinantesDaCorrente.add(assinante);
  void abrirCorrente();
  return () => {
    assinantesDaCorrente.delete(assinante);
    if (assinantesDaCorrente.size === 0) pararCorrente();
  };
};
