import { Geolocation } from '@capacitor/geolocation';
import { logger } from './logger';
import { canonicalRole } from './roles';
import { assinarGpsSatelite, gpsSateliteDisponivel, lerGpsSatelite } from './gpsSatelite';
import { GPS_ACCURACY, GpsJitterFilter, MINIMO_DE_LEITURAS_DA_MEDIA, PRECISAO_MAXIMA_DA_MEDIA_M, isPreciseFix, isValidCoordinate, juntarLeitura, mediaDeLeiturasGps, toGpsFix, type LeituraDoSensor } from './gpsCore';
import type { CalibracaoGps } from './calibracaoGps';
import { AppScreen } from '../types';

/**
 * Utilitário para captura de geolocalização (GPS)
 */

export interface GeoLocationResult {
  latitude: number;
  longitude: number;
  accuracy: number;
  isBypassed: boolean;
  source: 'native' | 'admin_bypass';
}

/**
 * A posição veio do BYPASS ADMINISTRATIVO — a âncora da unidade a fazer de
 * leitura de aparelho (`admin_bypass`). Serve para a guarda de conformidade
 * mostrar onde o operador deveria estar; NUNCA é GPS do ativo.
 */
export const isAnchorDerivedLocation = (
  loc: Partial<GpsLocation> | null | undefined
): boolean =>
  !!loc && (loc.isBypassed === true || String(loc.source || '') === 'admin_bypass');

/**
 * A única coordenada que pode ser gravada no ativo é a leitura REAL do aparelho.
 *
 * Devolve `null` para bypass administrativo (âncora), para cache de âncora, para
 * coordenada inválida/zero e para ausência de leitura. Sem fix real o ativo fica
 * sem GPS — a âncora continua só na configuração da unidade operacional.
 */
export const persistableAssetGps = (
  loc: Partial<GpsLocation> | null | undefined
): { lat: number; lng: number } | null => {
  if (!loc || isAnchorDerivedLocation(loc)) return null;
  const lat = Number(loc.lat);
  const lng = Number(loc.lng);
  if (!isValidCoordinate(lat, lng)) return null;
  return { lat, lng };
};

/**
 * Decide se vale TENTAR uma leitura do sensor para o ativo.
 *
 * Perfil (admin/master) já não entra na conta: o admin lê o sensor como
 * qualquer operador — o que o desqualifica é o bypass EXPLÍCITO
 * (`gbr_gps_bypass`) e a bateria crítica. A posição obtida continua a passar
 * por `persistableAssetGps`, que recusa qualquer coisa marcada como bypass.
 */
export const shouldAttemptAssetGpsCapture = (opts: {
  bypassed: boolean;
  battery: number | undefined;
}): boolean => !opts.bypassed && Number(opts.battery) > 5;

/**
 * Ecrãs em que a conferência pode acontecer.
 *
 * São os únicos que gravam `latitude`/`longitude` no ativo — pelo toque no
 * inventário, pela ficha do ativo, pela etiquetagem ou pela conciliação.
 */
export const ECRAS_DE_CONFERENCIA: readonly AppScreen[] = [
  AppScreen.INVENTORY,
  AppScreen.ASSET_DETAIL,
  AppScreen.LABELING,
  AppScreen.ACCOUNT_RECONCILIATION
];

/**
 * O RASTREIO CONTÍNUO SÓ EXISTE ENQUANTO SE INVENTARIA
 * ============================================================================
 * O `watchPosition` mantém uma posição recente em cache, e é dela que a
 * conferência se serve quando o sensor não entrega um fix a tempo. Mas um watch
 * ligado o dia inteiro gasta bateria sem servir para nada: fora dos ecrãs de
 * conferência não há coordenada nenhuma a carimbar.
 *
 * Este predicado é a regra única do "quando": o App liga o rastreio quando o
 * ecrã aberto é de conferência e pára-o ao sair. Sem ecrã (boot, ecrãs
 * públicos), fica desligado.
 */
export const deveRastrearGpsContinuo = (ecraAtual?: AppScreen | string | null): boolean =>
  !!ecraAtual && ECRAS_DE_CONFERENCIA.includes(ecraAtual as AppScreen);

function showFloatingBypassToast(lat: number, lng: number, reason: string) {
  if (typeof document === 'undefined') return;
  
  // Remove qualquer toast flutuante existente para não poluir
  const existing = document.getElementById('gbr-gps-bypass-toast');
  if (existing) {
    existing.remove();
  }
  
  const div = document.createElement('div');
  div.id = 'gbr-gps-bypass-toast';
  div.style.position = 'fixed';
  div.style.top = '16px';
  div.style.left = '50%';
  div.style.transform = 'translateX(-50%)';
  div.style.zIndex = '10000';
  div.style.backgroundColor = '#0f172a'; // slate-900
  div.style.color = '#34d399'; // emerald-400
  div.style.border = '1px solid rgba(52, 211, 153, 0.3)';
  div.style.padding = '12px 18px';
  div.style.borderRadius = '16px';
  div.style.boxShadow = '0 10px 25px -5px rgba(0, 0, 0, 0.3), 0 8px 10px -6px rgba(0, 0, 0, 0.3)';
  div.style.display = 'flex';
  div.style.flexDirection = 'column';
  div.style.gap = '2px';
  div.style.fontFamily = 'monospace';
  div.style.fontSize = '10px';
  div.style.fontWeight = 'bold';
  div.style.textTransform = 'uppercase';
  div.style.letterSpacing = '0.05em';
  div.style.maxWidth = '300px';
  div.style.width = 'max-content';
  div.style.transition = 'opacity 0.3s ease-in-out';
  
  div.innerHTML = `
    <div style="display: flex; align-items: center; gap: 6px; font-weight: 900; color: #10b981;">
      <span style="display: inline-block; width: 6px; height: 6px; background-color: #10b981; border-radius: 50%; animation: pulse 1.5s infinite;"></span>
      BYPASS GPS GBR ATIVO
    </div>
    <div style="color: #cbd5e1; margin-top: 4px;">Lat: ${lat.toFixed(6)}</div>
    <div style="color: #cbd5e1;">Lng: ${lng.toFixed(6)}</div>
    <div style="color: #94a3b8; font-size: 8px; margin-top: 3px; border-top: 1px dashed rgba(255,255,255,0.1); padding-top: 3px;">Motivo: ${reason}</div>
  `;
  
  if (!document.getElementById('gbr-toast-keyframes')) {
    const style = document.createElement('style');
    style.id = 'gbr-toast-keyframes';
    style.innerHTML = `
      @keyframes pulse {
        0%, 100% { opacity: 1; transform: scale(1); }
        50% { opacity: 0.4; transform: scale(1.2); }
      }
    `;
    document.head.appendChild(style);
  }
  
  document.body.appendChild(div);
  
  setTimeout(() => {
    if (div.parentNode) {
      div.style.opacity = '0';
      setTimeout(() => div.remove(), 300);
    }
  }, 4000);
}

/**
 * Retorna a posição do aparelho para a guarda de conformidade, ou `null` quando
 * não há leitura válida e não há âncora da unidade para o bypass administrativo.
 * Nunca inventa coordenada: a âncora da unidade é a única contingência usada, e
 * o resultado com `isBypassed`/`source: 'admin_bypass'` NÃO pode ser gravado em
 * ativo — `persistableAssetGps` recusa-o.
 */
export async function getCurrentDeviceLocation(
  userRole: string,
  unitAnchorCoordinates?: { lat: number; lng: number }
): Promise<GeoLocationResult | null> {
  const hasAnchor = isValidCoordinate(unitAnchorCoordinates?.lat, unitAnchorCoordinates?.lng);
  const finalAnchor = hasAnchor
    ? { lat: Number(unitAnchorCoordinates?.lat), lng: Number(unitAnchorCoordinates?.lng) }
    : null;

  const roleUpper = canonicalRole(userRole);
  const isAdmin = roleUpper === 'ADMIN' || roleUpper === 'MASTER';

  // 4. Se o usuário possuir perfil administrativo (ADMIN, MASTER), garanta o bypass síncrono definitivo da validação
  if (isAdmin && finalAnchor) {
    logger.info(">>> [SRE GPS Bypass] Perfil administrativo detectado. Aplicando bypass síncrono definitivo.");
    showFloatingBypassToast(finalAnchor.lat, finalAnchor.lng, 'Soberania Admin (Ativa)');
    return {
      latitude: finalAnchor.lat,
      longitude: finalAnchor.lng,
      accuracy: 1.0,
      isBypassed: true,
      source: 'admin_bypass'
    };
  }

  // Se a API navigator.geolocation não existir ou se estivermos em iframe sandbox onde ela pode estar desabilitada
  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    logger.warn(">>> [SRE GPS Fallback] API navigator.geolocation inexistente ou desativada no documento.");
    if (!finalAnchor) return null;
    showFloatingBypassToast(finalAnchor.lat, finalAnchor.lng, 'API Inexistente (Bypass Fallback)');
    return {
      latitude: finalAnchor.lat,
      longitude: finalAnchor.lng,
      accuracy: 1.0,
      isBypassed: true,
      source: 'admin_bypass'
    };
  }

  try {
    const position = await new Promise<GeolocationPosition>((resolve, reject) => {
      // Configura um timeout imperativo interno para a Promise para nunca deixar pendurada
      const timer = setTimeout(() => {
        reject(new Error("Timeout síncrono na obtenção do GPS"));
      }, 8000);

      try {
        navigator.geolocation.getCurrentPosition(
          (pos) => {
            clearTimeout(timer);
            resolve(pos);
          },
          (err) => {
            clearTimeout(timer);
            reject(err);
          },
          {
            // A guarda de conformidade precisa da melhor posição: alta
            // precisão e sem posição em cache.
            enableHighAccuracy: true,
            timeout: 7000,
            maximumAge: 0,
          }
        );
      } catch (err) {
        clearTimeout(timer);
        reject(err);
      }
    });

    // Passa pela porta única do contrato de GPS: leitura inválida ou acima de
    // 150 m não decide perímetro (antes um fix de 900 m virava "fora" ou
    // deixava a guarda presa em «Verificando»).
    const fix = toGpsFix(position.coords);
    if (!fix || !isPreciseFix(fix, GPS_ACCURACY.DISCARD)) {
      logger.warn('>>> [GPS] Leitura do aparelho descartada na guarda (imprecisa ou inválida).');
      return null;
    }

    return {
      latitude: fix.lat,
      longitude: fix.lng,
      accuracy: fix.accuracy,
      isBypassed: false,
      source: 'native',
    };
  } catch (errorVal: unknown) {
    const errorMsg = errorVal instanceof Error ? errorVal.message : String(errorVal || '');
    logger.warn(">>> [SRE GPS Fallback] Falha de permissão ou política de geolocalização capturada:", errorMsg);
    
    // Tratamento específico de erro de Permissions Policy, sandbox, denied, ou timeout
    // Em caso de falha de permissão (como em ambiente web sandbox/iFrame), aplique um FALLBACK AUTOMÁTICO
    // retornando sucesso de forma simulada para destravar o bootstrap do aplicativo.
    if (!finalAnchor) return null;
    showFloatingBypassToast(finalAnchor.lat, finalAnchor.lng, `Bypass Sandbox (${errorMsg.substring(0, 30)})`);
    return {
      latitude: finalAnchor.lat,
      longitude: finalAnchor.lng,
      accuracy: 1.0,
      isBypassed: true,
      source: 'admin_bypass'
    };
  }
}

export interface GpsLocation {
  lat: number;
  lng: number;
  accuracy?: number;
  altitude?: number | null;
  /** Posição vinda do bypass administrativo (âncora), não do sensor. */
  isBypassed?: boolean;
  source?: 'native' | 'admin_bypass';
}

let lastLocation: GpsLocation | null = null;
let lastTimestamp: number = 0;
let watchId: string | null = null;
/** Assinatura da corrente de satélite puro, quando a ponte do APK existe. */
let cancelarSatelite: (() => void) | null = null;
let isReconnectingGps = false;
/** O App pediu o rastreio contínuo (ecrãs de conferência). */
let rastreioPedido = false;
/** Há um watch a ser criado ou ativo — garante UM só watchPosition no app. */
let watchAtivo = false;

/** Quem recebe cada leitura aceite do rastreio contínuo. */
export type GpsAssinante = (localizacao: GpsLocation) => void;

/** Assinantes únicos do rastreio (guarda de conformidade, contrato de trabalho). */
const assinantesDePosicao = new Set<GpsAssinante>();
/**
 * Filtro anti-jitter do rastreamento autónomo (ver gpsCore.ts).
 *
 * O limite é o de DESCARTE (150 m), não o de COLETA (50 m) que o filtro usa por
 * omissão. O watch é registado com `enableHighAccuracy: false` — precisão de
 * rede/Wi-Fi, justamente para gastar pouca bateria — e as leituras de rede num
 * armazém ficam quase sempre entre 60 e 150 m. Com o limite de 50 m o filtro
 * recusava TODAS elas, a última posição nunca era guardada e cada conferência
 * ficava dependente de uma leitura fria do sensor, que em recinto fechado não
 * fecha dentro dos 10 s nativo / 5 s web e devolvia `null`: o ativo era gravado
 * sem latitude nem longitude. Acima de 150 m continua a ser ruído e é recusado,
 * como no resto do contrato de GPS.
 */
const jitterFilter = new GpsJitterFilter({
  maxAccuracyM: GPS_ACCURACY.DISCARD,
  minIntervalMs: 0,
  minMoveMeters: 0
});

const precisaDeWatch = () => rastreioPedido || assinantesDePosicao.size > 0;

const notificarAssinantes = (loc: GpsLocation) => {
  for (const assinante of Array.from(assinantesDePosicao)) {
    try {
      assinante(loc);
    } catch (e) {
      logger.warn('Autônomo: assinante de posição falhou (silenciado):', e);
    }
  }
};

const pararWatchAutonomo = async () => {
  const id = watchId;
  const cancelarDoSatelite = cancelarSatelite;
  watchId = null;
  cancelarSatelite = null;
  watchAtivo = false;
  jitterFilter.reset();
  if (cancelarDoSatelite) {
    // A corrente do satélite entrega sozinha; a ponte fecha-se 60 s depois.
    try {
      cancelarDoSatelite();
    } catch (e) {
      logger.warn('Autônomo: falha ao largar a corrente do satélite:', e);
    }
  }
  if (id !== null) {
    try {
      await Geolocation.clearWatch({ id });
    } catch (e) {
      logger.warn('Autônomo: falha ao limpar watchPosition:', e);
    }
  }
};

const tratarErroDoWatch = (err: { message?: string; code?: number } | null | undefined) => {
  const message = err?.message || '';
  logger.warn('Autônomo: Erro no rastreio', message);

  const isPermissionDenied = message && (
    message.toLowerCase().includes('permission') ||
    message.toLowerCase().includes('disabled') ||
    message.toLowerCase().includes('policy')
  );
  if (isPermissionDenied) {
    logger.warn('Autônomo: Permissão negada ou desabilitada por política. Desativando rastreamento autônomo definitivo para evitar loops.');
    void pararWatchAutonomo();
    return;
  }

  const isTimeout = err?.code === 3 || /timeout|expired/i.test(message);
  if (isTimeout) {
    logger.warn('Autônomo: Erro por timeout/expired capturado na WebView. Decoplando e limpando watch de rede...');
    void pararWatchAutonomo();
    // Bypass administrativo NÃO gera coordenada: a âncora da unidade não é
    // leitura do aparelho e não pode virar GPS de ativo. O cache fica nulo até
    // haver um fix real do sensor.
    lastLocation = null;
    if (!isReconnectingGps) {
      isReconnectingGps = true;
      setTimeout(() => {
        isReconnectingGps = false;
        if (precisaDeWatch()) void garantirWatchAutonomo();
      }, 5000);
    }
  }
};

/**
 * Garante UM único `watchPosition` para todo o app.
 *
 * O rastreio autónomo (App, ecrãs de conferência) e os assinantes (guarda de
 * conformidade, contrato de trabalho) partilham a mesma escuta. A escuta para
 * quando não há pedido do App nem assinantes.
 */
const garantirWatchAutonomo = async () => {
  if (watchAtivo || !precisaDeWatch()) return;

  // SATÉLITE PURO primeiro (só no APK com a ponte): o rastreio contínuo deixa
  // de seguir o plugin, que com dados e Wi-Fi ligados devolve pontos de rede.
  // Sem ponte, fica o `watchPosition` de sempre — nada muda no web nem nos
  // testes.
  if (gpsSateliteDisponivel()) {
    watchAtivo = true;
    logger.info('Iniciando rastreio contínuo por satélite puro (GPS_PROVIDER)...');
    cancelarSatelite = assinarGpsSatelite((doSatelite) => {
      const fix = toGpsFix(
        {
          latitude: doSatelite.lat,
          longitude: doSatelite.lng,
          accuracy: doSatelite.accuracy,
          altitude: doSatelite.altitude
        },
        doSatelite.em
      );
      // O filtro continua a recusar precisão acima de 150 m e saltos
      // fisicamente impossíveis; o satélite não tem a imprecisão da rede.
      if (fix && jitterFilter.accept(fix)) {
        lastLocation = {
          lat: fix.lat,
          lng: fix.lng,
          accuracy: fix.accuracy,
          altitude: fix.altitude
        };
        lastTimestamp = Date.now();
        notificarAssinantes(lastLocation);
      } else {
        logger.info('Autônomo: leitura de satélite descartada pelo filtro anti-jitter/precisão.');
      }
    });
    if (!precisaDeWatch()) {
      await pararWatchAutonomo();
    }
    return;
  }

  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    logger.warn('Autônomo: Geolocation desativado ou indisponível.');
    return;
  }

  watchAtivo = true;
  logger.info('Iniciando Rastreamento Autônomo (Capacitor/Web)...');

  try {
    watchId = await Geolocation.watchPosition(
      {
        // Cada evento do sensor é uma leitura NOVA: `maximumAge: 0` proíbe o
        // sistema de devolver a posição em cache. O rastreio é a última posição
        // conhecida, e uma posição velha arrastaria o ponto do ativo.
        enableHighAccuracy: false,
        timeout: 15000,
        maximumAge: 0
      },
      (position, err) => {
        if (err) {
          tratarErroDoWatch(err);
          return;
        }
        if (position) {
          const fix = toGpsFix(position.coords);
          // Sem intervalo mínimo: o auditor pode conferir dezenas de itens no
          // mesmo minuto e cada leitura do sensor tem de atualizar a posição.
          // O filtro continua a recusar precisão acima de 150 m e saltos
          // fisicamente impossíveis.
          if (fix && jitterFilter.accept(fix)) {
            lastLocation = { lat: fix.lat, lng: fix.lng, accuracy: fix.accuracy, altitude: fix.altitude };
            lastTimestamp = Date.now();
            notificarAssinantes(lastLocation);
          } else {
            logger.info('Autônomo: leitura descartada pelo filtro anti-jitter/precisão.');
          }
        }
      }
    ).catch((e: unknown) => {
      logger.warn('Autônomo [Promise Catch]: erro ao registrar watchPosition (silenciado):', e);
      return null;
    });

    if (watchId === null) {
      watchAtivo = false;
      return;
    }
    // Pediu-se para parar enquanto o watch era criado.
    if (!precisaDeWatch()) {
      await pararWatchAutonomo();
    }
  } catch (e) {
    watchAtivo = false;
    logger.error('Falha ao iniciar watchPosition:', e);
  }
};

/**
 * Inicia o rastreamento autônomo em segundo plano (ecrãs de conferência).
 */
export const startAutonomousTracking = async () => {
  rastreioPedido = true;
  await garantirWatchAutonomo();
};

/**
 * Para o rastreamento autônomo. O watch partilhado só para quando também não
 * há assinantes.
 */
export const stopAutonomousTracking = async () => {
  rastreioPedido = false;
  if (!precisaDeWatch()) {
    await pararWatchAutonomo();
    logger.info('Rastreamento Autônomo Finalizado.');
  }
};

/**
 * Assina o rastreio contínuo único do app.
 *
 * Recebe cada leitura aceite pelo filtro anti-jitter. A partir daqui existe um
 * só `watchPosition` partilhado com o rastreio do App. Devolve a função que
 * cancela a assinatura; quando não resta nenhum assinante nem pedido do App, o
 * watch é limpo.
 */
export const subscribeGpsLocation = (assinante: GpsAssinante): (() => void) => {
  assinantesDePosicao.add(assinante);
  void garantirWatchAutonomo();
  return () => {
    assinantesDePosicao.delete(assinante);
    if (!precisaDeWatch()) {
      void pararWatchAutonomo();
    }
  };
};

/**
 * Posição atual para gravar em ativo/lote. Retorna `null` quando não há leitura
 * válida e utilizável (ou seja, não há coordenada a gravar). Nunca inventa ponto.
 *
 * `forceRefresh = true` ignora a memória de 30 s e o cache do sistema
 * (`maximumAge: 0`): é o modo da conferência, em que cada ativo tem de levar a
 * leitura do momento e não a do ativo anterior.
 *
 * O limite aceito é `GPS_ACCURACY.DISCARD` (150 m), não `COLLECT` (50 m):
 * uma leitura de 60–150 m ainda situa o ativo no mapa de calor, e descartá-la
 * deixava a conferência sem GPS num aparelho cujo sensor nunca chega aos 50 m.
 * Acima de 150 m é ruído de célula e continua a ser recusado.
 */
export interface OpcoesDeLeituraGps {
  permitirMemoria?: boolean;
  /** Tempo máximo de cada leitura do sensor (ms). */
  timeoutMs?: number;
}

export const getCurrentLocation = async (
  forceRefresh = false,
  opcoes: OpcoesDeLeituraGps = {}
): Promise<GpsLocation | null> => {
  // Posição antiga guardada no módulo (cache de 30 s ou última leitura do
  // rastreio). A âncora pede `permitirMemoria: false`: só vale leitura fresca.
  const permitirMemoria = opcoes.permitirMemoria !== false;
  const memoria = (): GpsLocation | null => (permitirMemoria ? lastLocation : null);
  const now = Date.now();
  
  // Retorna cache se for recente (30 segundos) e não for forçado
  if (!forceRefresh && lastLocation && (now - lastTimestamp < 30000)) {
    return lastLocation;
  }

  try {
    // SATÉLITE PURO primeiro (só no APK Android com a ponte): com dados e
    // Wi-Fi ligados o plugin devolve pontos de rede que caem dezenas de metros.
    // A ponte escuta só o GPS_PROVIDER. Sem ponte, ou sem ponto fresco dentro do
    // tempo, segue a via de sempre — nada muda no web nem nos testes.
    const doSatelite = await lerGpsSatelite(
      Math.min(opcoes.timeoutMs ?? 10000, 10000)
    ).catch(() => null);
    if (doSatelite) {
      const fixSatelite = { lat: doSatelite.lat, lng: doSatelite.lng, accuracy: doSatelite.accuracy };
      if (isPreciseFix(fixSatelite, GPS_ACCURACY.DISCARD)) {
        const satelite: GpsLocation = {
          lat: fixSatelite.lat,
          lng: fixSatelite.lng,
          accuracy: fixSatelite.accuracy,
          altitude: doSatelite.altitude
        };
        lastLocation = satelite;
        lastTimestamp = Date.now();
        return satelite;
      }
      logger.warn('>>> [GPS satélite] Leitura fora do contrato de precisão; segue o plugin.');
    }

    // Capacitor (Nativo)
    const coordinates = await Geolocation.getCurrentPosition({
      enableHighAccuracy: true,
      timeout: opcoes.timeoutMs ?? 10000,
      maximumAge: forceRefresh ? 0 : 60000
    });

    const fix = toGpsFix(coordinates?.coords);
    if (fix && isPreciseFix(fix, GPS_ACCURACY.DISCARD)) {
      const newLoc: GpsLocation = { lat: fix.lat, lng: fix.lng, accuracy: fix.accuracy, altitude: fix.altitude };
      lastLocation = newLoc;
      lastTimestamp = Date.now();
      return newLoc;
    }
    logger.warn('>>> [GPS] Leitura nativa descartada (imprecisa ou inválida).');
  } catch (err) {
    logger.warn('>>> [GPS] Falha no Geolocation.getCurrentPosition Nativo, tentando Web API...', err);
  }

  // Fallback para Web Geolocation API com Try/Catch robusto
  return new Promise((resolve) => {
    try {
      if (typeof navigator === 'undefined' || !navigator.geolocation) {
        logger.info('>>> [GPS] Geolocalização não suportada ou indisponível.');
        resolve(memoria());
        return;
      }

      navigator.geolocation.getCurrentPosition(
        (position) => {
          const fix = toGpsFix(position.coords);
          if (fix && isPreciseFix(fix, GPS_ACCURACY.DISCARD)) {
            const newLoc: GpsLocation = { lat: fix.lat, lng: fix.lng, accuracy: fix.accuracy, altitude: fix.altitude };
            lastLocation = newLoc;
            lastTimestamp = Date.now();
            resolve(newLoc);
          } else {
            resolve(memoria());
          }
        },
        (err) => {
          // Captura silenciosa de erros de permissão ou política
          logger.warn('>>> [GPS] Fallback Web Geolocation erro (silenciado):', err.message);
          resolve(memoria());
        },
        {
          // Leitura fresca (ativo, canto do contorno, âncora) pede alta
          // precisão: a posição de rede é grosseira e cairia longe no mapa.
          // O cache do sistema só é aceite fora da leitura fresca.
          enableHighAccuracy: forceRefresh,
          timeout: opcoes.timeoutMs ?? (forceRefresh ? 10000 : 5000),
          maximumAge: forceRefresh ? 0 : 60000
        }
      );
    } catch (e) {
      logger.warn('>>> [GPS] Geolocation Web API lançou exceção (silenciada):', e);
      resolve(memoria());
    }
  });
};

export interface OpcoesDeMediaGps {
  /** Quantas leituras pedir ao sensor. Default: 3. */
  leituras?: number;
  /** Mínimo de leituras boas para aceitar a média. Default: 2. */
  minimoDeLeituras?: number;
  /** Precisão máxima de cada leitura (m). Default: 50 m. */
  precisaoMaximaM?: number;
  /** Tempo máximo de cada leitura (ms). Default: 3000. */
  timeoutMs?: number;
  /** Pausa entre leituras (ms). Default: 150. */
  pausaMs?: number;
  /** Dispersão máxima aceita entre as leituras (m). Sem valor, não há corte. */
  dispersaoMaximaM?: number;
}

export interface GpsMediaLocation extends GpsLocation {
  /** Quantidade de leituras boas que entraram na média. */
  leituras: number;
  /** Maior distância de uma leitura ao ponto médio (m). */
  dispersaoM: number;
  /**
   * Desvio fixo (m) somado ao ponto pela calibração do endereço. Só existe
   * quando a captura recebeu uma calibração aplicável (`lerCalibracao`).
   */
  desvioM?: number;
}

/**
 * Leitura média de várias leituras frescas do sensor.
 *
 * Cada leitura ignora a memória de 30 s e o cache do sistema. Leituras fracas
 * (precisão acima de `precisaoMaximaM`) são recusadas dentro da média. Se não
 * houver o mínimo de leituras boas, devolve `null` — nunca inventa posição.
 *
 * As leituras entram na MESMA janela do canto do contorno (`juntarLeitura`, em
 * `gpsCore`): janela de 12 s e máximo de 6 leituras, sem recomeço por
 * distância. A média e o piso do erro são também os mesmos.
 */
export const getAveragedLocation = async (
  opcoes: OpcoesDeMediaGps = {}
): Promise<GpsMediaLocation | null> => {
  const total = Math.max(1, Math.floor(opcoes.leituras ?? 3));
  const minimo = Math.max(1, Math.floor(opcoes.minimoDeLeituras ?? MINIMO_DE_LEITURAS_DA_MEDIA));
  const precisaoMaximaM = opcoes.precisaoMaximaM ?? PRECISAO_MAXIMA_DA_MEDIA_M;
  const timeoutMs = opcoes.timeoutMs ?? 3000;
  const pausaMs = opcoes.pausaMs ?? 150;
  let janela: LeituraDoSensor[] = [];
  for (let i = 0; i < total; i++) {
    if (i > 0 && pausaMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, pausaMs));
    }
    try {
      const leitura = await getCurrentLocation(true, { permitirMemoria: false, timeoutMs });
      if (!leitura) continue;
      const accuracy = Number(leitura.accuracy);
      // Só as leituras que podem entrar na média mexem na janela: uma leitura
      // de 90 m não pode reiniciar a média de um ponto bom.
      if (!Number.isFinite(accuracy) || accuracy <= 0 || accuracy > precisaoMaximaM) continue;
      janela = juntarLeitura(janela, {
        lat: Number(leitura.lat),
        lng: Number(leitura.lng),
        accuracy,
        em: Date.now()
      });
    } catch (erro) {
      logger.warn('>>> [GPS] Leitura da média falhou; sigo para a próxima:', erro);
    }
  }
  const media = mediaDeLeiturasGps(janela, {
    precisaoMaximaM,
    minimo,
    dispersaoMaximaM: opcoes.dispersaoMaximaM
  });
  if (!media) return null;
  lastLocation = { lat: media.lat, lng: media.lng, accuracy: media.accuracy, altitude: null };
  lastTimestamp = Date.now();
  return {
    lat: media.lat,
    lng: media.lng,
    accuracy: media.accuracy,
    altitude: null,
    leituras: media.leituras,
    dispersaoM: media.dispersaoM
  };
};

/**
 * CAPTURA DO ATIVO — mais longa e com limite de dispersão
 * ============================================================================
 * Três leituras com 150 ms de pausa podiam ser o mesmo cálculo do sensor.
 * A captura do ativo pede 5 leituras frescas, com 700 ms entre elas, exige 3
 * boas e recusa o conjunto quando as leituras ficam espalhadas além de 8 m.
 * A qualidade do ponto sai depois de `classificarQualidadeGps(accuracy)`.
 */
export const OPCOES_DE_CAPTURA_DO_ATIVO: OpcoesDeMediaGps = {
  leituras: 5,
  minimoDeLeituras: 3,
  precisaoMaximaM: GPS_ACCURACY.COLLECT,
  timeoutMs: 2500,
  pausaMs: 700,
  dispersaoMaximaM: 8,
};

/**
 * Captura a posição do ativo com a leitura longa; com sinal fraco, usa a
 * contingência curta (3 leituras, mínimo 2) para não deixar o ativo sem ponto.
 * Sem leitura utilizável nas duas tentativas devolve `null`.
 *
 * CORREÇÃO DO DESVIO (opcional): o desvio fixo do GPS do telemóvel não sai com
 * média nenhuma — a média baixa o ruído, não o erro de sistema. Quando o
 * endereço tem uma calibração medida em campo (`calibracaoGps`), ela é somada
 * ao ponto médio e o resultado diz quanto foi corrigido (`desvioM`). Sem
 * calibração, o ponto é a leitura crua do sensor.
 */
export const capturarGpsDoAtivo = async (
  calibracao?: CalibracaoGps | null
): Promise<GpsMediaLocation | null> => {
  const longa = await getAveragedLocation(OPCOES_DE_CAPTURA_DO_ATIVO);
  const bruta =
    longa ??
    (await getAveragedLocation({ leituras: 3, minimoDeLeituras: 2, timeoutMs: 2000, pausaMs: 200 }));
  if (!bruta) return null;
  if (!calibracao) return bruta;
  return {
    ...bruta,
    lat: bruta.lat + calibracao.dLat,
    lng: bruta.lng + calibracao.dLng,
    desvioM: calibracao.distanciaM
  };
};

/**
 * Calcula a distância entre dois pontos em metros usando a fórmula de Haversine
 */
export const calculateDistance = (lat1: number, lon1: number, lat2: number, lon2: number): number => {
  const R = 6371e3; // Raio da Terra em metros
  const φ1 = lat1 * Math.PI / 180;
  const φ2 = lat2 * Math.PI / 180;
  const Δφ = (lat2 - lat1) * Math.PI / 180;
  const Δλ = (lon2 - lon1) * Math.PI / 180;

  const a = Math.sin(Δφ / 2) * Math.sin(Δφ / 2) +
            Math.cos(φ1) * Math.cos(φ2) *
            Math.sin(Δλ / 2) * Math.sin(Δλ / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

  return R * c;
};


