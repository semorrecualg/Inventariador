import React, { useState, useEffect, useRef, useCallback } from 'react';
import { APP_VERSION_LABEL } from '../utils/appVersion';
import {
  Save,
  AlertCircle,
  CheckCircle2,
  Loader2,
  Layers,
  ArrowLeft,
  WifiOff,
  Unlock,
  Search,
  Plus,
  Minus,
  Navigation,
  Zap
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { Geolocation } from '@capacitor/geolocation';
import * as turf from '@turf/turf';
import { AnchorSource, UnitConfig, User, AppScreen } from '../types';
import { fetchUnitConfigs, saveUnitConfig } from '../services/supabaseService';
import { logger } from '../utils/logger';
import { canonicalRole } from '../utils/roles';
import { findUnitConfigForUnit, mergeUnitConfigIntoList } from '../utils/gpsAnchors';
import { getAveragedLocation } from '../utils/gpsUtils';
import { GPS_ACCURACY } from '../utils/gpsCore';
import { normalizeKey } from '../utils/schema';

interface UnitConfiguratorProps {
  user: User;
  units: string[];
  onBack: () => void;
  onUpdateConfigs?: (configs: UnitConfig[]) => void;
  onNavigate?: (screen: AppScreen) => void;
  initialUnit?: string | null;
  /** Bypass offline: chamado com a UNIDADE quando a campanha de contingência é aberta — sem coordenada nenhuma. */
  onBypassApplied?: (unit: string) => void;
}

// ============================================================================
// ÂNCORA GPS — CENTRO PADRÃO / FALLBACK CANÔNICO
// Brasília - DF: [longitude: -47.8825, latitude: -15.7942], zoom inicial 4 (nacional)
// ============================================================================
const BRASILIA_DEFAULT = { lat: -15.7942, lng: -47.8825 } as const;
const DEFAULT_ZOOM = 4;
const UNIT_ZOOM = 12;
const PRAZO_NOMINATIM_MS = 6000;

/** Motivo de uma falha da busca na nuvem — cada um tem a sua mensagem. */
type MotivoFalhaNuvem = 'sem-rede' | 'tempo-esgotado' | 'servidor';
class FalhaBuscaNuvem extends Error {
  readonly motivo: MotivoFalhaNuvem;
  constructor(motivo: MotivoFalhaNuvem) {
    super(motivo);
    this.name = 'FalhaBuscaNuvem';
    this.motivo = motivo;
  }
}
const MOTIVO_NUVEM_TEXTO: Record<MotivoFalhaNuvem, string> = {
  'sem-rede': 'SEM REDE',
  'tempo-esgotado': `TEMPO ESGOTADO (${PRAZO_NOMINATIM_MS / 1000} s)`,
  'servidor': 'SERVIDOR SEM RESPOSTA'
};

/**
 * safeLngLat — higienizador estrito de coordenadas (Guarda Defensiva).
 * Aceita [lng, lat] ou { lng/longitude/lngLat, lat/latitude/lngLat } e SEMPRE
 * devolve um par [lng, lat] finito — ou o centro canônico Brasília-DF.
 * Intercepta o crash "Cannot read properties of undefined (reading 'lng')".
 */
const BRASILIA_CENTER: [number, number] = [BRASILIA_DEFAULT.lng, BRASILIA_DEFAULT.lat];

const safeLngLat = (coords: unknown): [number, number] => {
  const DEFAULT_CENTER: [number, number] = BRASILIA_CENTER;
  if (!coords) return DEFAULT_CENTER;

  // Se for Array [lng, lat]
  if (Array.isArray(coords) && coords.length >= 2) {
    const lng = Number(coords[0]);
    const lat = Number(coords[1]);
    return isNaN(lng) || isNaN(lat) ? DEFAULT_CENTER : [lng, lat];
  }

  // Se for Objeto { lng, lat } ou { longitude, latitude } ou variantes normais
  const c = coords as { lng?: unknown; longitude?: unknown; lat?: unknown; latitude?: unknown; lngLat?: { lng?: unknown; lat?: unknown } };
  const lng = Number(c.lng ?? c.longitude ?? c.lngLat?.lng);
  const lat = Number(c.lat ?? c.latitude ?? c.lngLat?.lat);

  if (isNaN(lng) || isNaN(lat)) return DEFAULT_CENTER;
  return [lng, lat];
};

/** Variante { lat, lng } finitos — para o estado currentConfig e persistência. */
const safeLatLngPair = (coords: unknown): { lat: number; lng: number } => {
  const [lng, lat] = safeLngLat(coords);
  return { lat, lng };
};

/**
 * Estilo LOCAL inline JSON (prevenção de tela preta no Capacitor): o STYLE nunca é
 * buscado da rede (zero crash), mas camadas de TILES RASTER reais (OSM/Esri) são
 * declaradas no style — com rede o mapa exibe relevo/ruas; offline, a falha de tile
 * é não-fatal e o fundo + grade de coordenadas continuam visíveis.
 */
function buildOfflineStyle(): maplibregl.StyleSpecification {
  return {
    version: 8,
    sources: {
      'graticule-source': {
        type: 'geojson',
        data: buildGraticuleGeoJSON() as unknown as maplibregl.GeoJSONSourceSpecification['data']
      },
      // Tiles raster REAIS (OSM street / Esri satellite): quando ha rede, o mapa exibe
      // relevo/ruas de verdade. Quando offline, a falha de tile e NAO-FATAL no MapLibre
      // (apenas eventos 'error' — o fundo + grade continuam visiveis, sem tela preta).
      'street-tiles': {
        type: 'raster',
        tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
        tileSize: 256,
        maxzoom: 19,
        attribution: '© OpenStreetMap contributors'
      },
      'satellite-tiles': {
        type: 'raster',
        tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'],
        tileSize: 256,
        maxzoom: 19,
        attribution: '© Esri — Source: Esri, Maxar, Earthstar Geographics'
      },
      // Geocerca já no estilo inicial: o mapa não depende de 'load' (que espera
      // pelos tiles raster) para criar as camadas locais.
      'geofence-source': {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] }
      }
    },
    layers: [
      {
        id: 'bg-street',
        type: 'background',
        paint: { 'background-color': '#e8ecf2' }
      },
      {
        id: 'bg-satellite',
        type: 'background',
        paint: { 'background-color': '#040b1a' }
      },
      {
        id: 'graticule-layer',
        type: 'line',
        source: 'graticule-source',
        paint: {
          'line-color': 'rgba(71, 85, 105, 0.28)',
          'line-width': 0.75
        }
      },
      {
        id: 'graticule-satellite-layer',
        type: 'line',
        source: 'graticule-source',
        paint: {
          'line-color': 'rgba(59, 130, 246, 0.22)',
          'line-width': 0.75
        }
      },
      // Camadas raster ACIMA da grade: cobrem a grade quando os tiles carregam;
      // quando falham (offline) ficam transparentes e o fundo + grade aparecem.
      {
        id: 'street-raster',
        type: 'raster',
        source: 'street-tiles',
        paint: { 'raster-opacity': 1 }
      },
      {
        id: 'satellite-raster',
        type: 'raster',
        source: 'satellite-tiles',
        paint: { 'raster-opacity': 1 }
      },
      {
        id: 'geofence-fill',
        type: 'fill',
        source: 'geofence-source',
        paint: {
          'fill-color': '#3b82f6',
          'fill-opacity': 0.18,
          'fill-outline-color': '#3b82f6'
        }
      },
      {
        id: 'geofence-line',
        type: 'line',
        source: 'geofence-source',
        paint: {
          'line-color': '#3b82f6',
          'line-width': 2,
          'line-dasharray': [3, 2]
        }
      }
    ]
  };
}

/** Grade de coordenadas gerada localmente (2° de passo sobre o Brasil) — zero rede. */
function buildGraticuleGeoJSON() {
  const latMin = -34, latMax = 6, lngMin = -74, lngMax = -34, step = 2;
  const features: unknown[] = [];
  for (let lat = latMin; lat <= latMax; lat += step) {
    features.push({
      type: 'Feature',
      geometry: { type: 'LineString', coordinates: [[lngMin, lat], [lngMax, lat]] }
    });
  }
  for (let lng = lngMin; lng <= lngMax; lng += step) {
    features.push({
      type: 'Feature',
      geometry: { type: 'LineString', coordinates: [[lng, latMin], [lng, latMax]] }
    });
  }
  return { type: 'FeatureCollection', features };
}

const UnitConfigurator: React.FC<UnitConfiguratorProps> = ({
  user,
  units,
  onBack,
  onUpdateConfigs,
  initialUnit,
  onBypassApplied
}) => {
  const mapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const mapInstance = useRef<maplibregl.Map | null>(null);
  const markerRef = useRef<maplibregl.Marker | null>(null);
  const readyTimerRef = useRef<number | null>(null);

  const [mapReady, setMapReady] = useState(false);
  const [mapFailed, setMapFailed] = useState(false);
  const [configs, setConfigs] = useState<UnitConfig[]>([]);
  const [selectedUnit, setSelectedUnit] = useState<string | null>(null);
  const [currentConfig, setCurrentConfig] = useState<Partial<UnitConfig>>({
    // SEM coordenada inicial: o formulário nasce vazio e o SALVAR fica
    // desabilitado até alguém marcar a posição (clique/arraste ou leitura do
    // sensor). Brasília é só o centro visual do mapa (BRASILIA_CENTER), nunca
    // uma âncora pronta a gravar.
    radius_meters: 500,
    is_active: true
  });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [aLerGps, setALerGps] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [justSaved, setJustSaved] = useState(false);
  const [mapType, setMapType] = useState<'street' | 'satellite'>(() => {
    const saved = sessionStorage.getItem('unit_config_map_type');
    return (saved === 'satellite' || saved === 'street') ? saved : 'street';
  });
  const [message, setMessage] = useState<{ text: string, type: 'success' | 'error' } | null>(null);
  const [isOffline, setIsOffline] = useState(!navigator.onLine);
  const [showAdminBypassToast, setShowAdminBypassToast] = useState(false);
  const [bypassCampaignId, setBypassCampaignId] = useState<string | null>(null);

  // Solução para Stale Closure bugs (Captura os estados mais recentes nos listeners assíncronos do mapa)
  const selectedUnitRef = useRef<string | null>(null);
  const currentConfigRef = useRef<Partial<UnitConfig>>({});
  const mapClickRef = useRef<(lat: number, lng: number, source?: AnchorSource, accuracy?: number) => void>(() => {});
  // Proveniência da âncora exibida. Clique/arraste no mapa é posicionamento
  // manual; só a leitura bem-sucedida do hardware marca 'sensor'.
  const anchorSourceRef = useRef<AnchorSource>('manual');

  useEffect(() => {
    // Mantem o ref sempre alinhado: cai para initialUnit enquanto o estado nao for setado.
    selectedUnitRef.current = selectedUnit || initialUnit || null;
  }, [selectedUnit, initialUnit]);

  useEffect(() => {
    currentConfigRef.current = currentConfig;
  }, [currentConfig]);

  // ==========================================================================
  // MOTOR MAPLIBRE OFFLINE-FIRST
  // ==========================================================================
  // Destino guardado quando o mapa ainda não está pronto: `mapInstance.current`
  // só existe depois do evento `load`, e o `flyTo` da unidade escolhida chegava
  // antes disso — o mapa abria no centro do país mesmo com a âncora gravada.
  const pendingFocusRef = useRef<{ lat: number; lng: number; zoom: number } | null>(null);

  const flyTo = useCallback((lat: number, lng: number, zoom = UNIT_ZOOM) => {
    const map = mapInstance.current;
    if (!map) {
      pendingFocusRef.current = { lat, lng, zoom };
      return;
    }
    // Guarda Defensiva: nunca alimenta o motor com coordenadas indefinidas/NaN
    const [safeLng, safeLat] = safeLngLat({ lat, lng });
    map.flyTo({ center: [safeLng, safeLat], zoom, essential: true, duration: 900 });
  }, []);

  // Aplica o foco que chegou antes de o mapa terminar de carregar.
  useEffect(() => {
    if (!mapReady) return;
    const pending = pendingFocusRef.current;
    if (!pending) return;
    pendingFocusRef.current = null;
    flyTo(pending.lat, pending.lng, pending.zoom);
  }, [mapReady, flyTo]);

  useEffect(() => {
    // Handler de clique no mapa: atualiza coordenadas; marcador/círculo reagem via estado
    mapClickRef.current = (lat: number, lng: number, source: AnchorSource = 'manual', accuracy?: number) => {
      const activeUnit = selectedUnitRef.current;
      if (!activeUnit) {
        setMessage({ text: 'SELECIONE UMA OPERACIONAL NO PAINEL INFERIOR ANTES DE MARCAR O MAPA.', type: 'error' });
        return;
      }
      anchorSourceRef.current = source;
      // Pino manual não tem precisão de sensor: a precisão só acompanha uma
      // leitura real do aparelho.
      const acc = Number(accuracy);
      const precisao = source === 'sensor' && Number.isFinite(acc) && acc > 0 ? acc : undefined;
      setCurrentConfig(prev => ({ ...prev, lat, lng, accuracy: precisao }));
      sessionStorage.setItem(`kardek_temp_gps_lat_${activeUnit}`, String(lat));
      sessionStorage.setItem(`kardek_temp_gps_lng_${activeUnit}`, String(lng));
    };
  }, []);

  const initMap = () => {
    if (!mapRef.current || mapInstance.current) return;
    try {
      const style = buildOfflineStyle();

      const map = new maplibregl.Map({
        container: mapRef.current,
        style,
        center: [BRASILIA_DEFAULT.lng, BRASILIA_DEFAULT.lat], // [lng, lat] Brasília DF
        zoom: DEFAULT_ZOOM, // nível nacional
        attributionControl: false,
        dragRotate: false,
        pitchWithRotate: false,
        touchZoomRotate: true,
        fadeDuration: 0
      });

      // O mapa fica disponível logo após a construção. O evento 'load' do
      // MapLibre só dispara depois de TODOS os tiles raster (OSM/Esri) — offline
      // ou com a rede lenta, ele nunca chega e a tela fica presa em
      // "Inicializando MapLibre GL". O estilo inline já traz as camadas locais.
      mapInstance.current = map;

      // Clique/toque no mapa move o pino e o círculo para a coordenada clicada
      map.on('click', (e) => {
        mapClickRef.current(e.lngLat.lat, e.lngLat.lng);
      });

      map.on('error', (evt) => {
        // Erros de estilo/rede são ignorados: o estilo é 100% local.
        logger.warn('>>> [MAP] Evento de erro não-fatal do MapLibre:', evt?.error?.message);
      });

      let pronto = false;
      const marcarPronto = () => {
        if (pronto || mapInstance.current !== map) return;
        pronto = true;
        if (readyTimerRef.current !== null) {
          clearTimeout(readyTimerRef.current);
          readyTimerRef.current = null;
        }
        setMapReady(true);
        setMapFailed(false);
        logger.info('>>> [MAP] MapLibre GL iniciado (estilo local; tiles raster são opcionais).');

        // Ponto de partida: unidade com coordenadas válidas → voa para a âncora; senão mantém Brasília/zoom nacional
        const cfg = currentConfigRef.current;
        if (cfg.lat !== undefined && cfg.lng !== undefined && !isNaN(Number(cfg.lat)) && !isNaN(Number(cfg.lng))) {
          const { lat: safeLat, lng: safeLng } = safeLatLngPair(cfg);
          flyTo(safeLat, safeLng, UNIT_ZOOM);
        }
      };

      // 'style.load' dispara quando o estilo inline está carregado e não espera
      // pelos tiles da rede. 'load' fica como reforço quando a rede responde.
      map.on('style.load', marcarPronto);
      map.on('load', marcarPronto);

      // Rede de segurança: se o WebView demorar a renderizar, o mapa local
      // continua utilizável ao fim de 3s.
      readyTimerRef.current = window.setTimeout(() => {
        if (!pronto && mapInstance.current === map) {
          logger.warn('>>> [MAP] style.load não chegou em 3s; liberando o mapa local.');
          marcarPronto();
        }
      }, 3000);
    } catch (err) {
      logger.error('>>> [MAP] Falha catastrófica ao inicializar MapLibre GL. Acionando fallback Canvas 2D (CPU):', err);
      setMapFailed(true);
    }
  };

  // Ref para initMap: o efeito de montagem roda uma única vez (init do MapLibre)
  const initMapRef = useRef<() => void>(() => {});
  useEffect(() => {
    initMapRef.current = initMap;
  });

  useEffect(() => {
    initMapRef.current();
    return () => {
      if (readyTimerRef.current !== null) {
        clearTimeout(readyTimerRef.current);
        readyTimerRef.current = null;
      }
      if (mapInstance.current) {
        try { mapInstance.current.remove(); } catch { /* ignore */ }
        mapInstance.current = null;
      }
      markerRef.current = null;
    };
  }, []);

  // Sincroniza marcador + círculo de geocerca com a configuração atual
  useEffect(() => {
    if (!mapReady || !mapInstance.current) return;
    const map = mapInstance.current;
    const lat = currentConfig.lat;
    const lng = currentConfig.lng;
    if (lat === undefined || lng === undefined || isNaN(Number(lat)) || isNaN(Number(lng))) {
      // Sem coordenada aplicada não há pino: retira o marcador anterior para o
      // mapa não continuar a mostrar a posição de uma busca que falhou.
      if (markerRef.current) {
        try { markerRef.current.remove(); } catch { /* ignore */ }
        markerRef.current = null;
      }
      return;
    }

    // Guarda Defensiva: coordenadas finitas garantidas antes de tocar Marker/geocerca
    const [safeLng, safeLat] = safeLngLat({ lat: Number(lat), lng: Number(lng) });

    // FIX(CRITICO): em MapLibre, Marker.addTo(map) chama _update() sincronamente e le
    // this._lngLat.lng. Se setLngLat nao for chamado ANTES do addTo, _lngLat e undefined e
    // o motor estoura 'Cannot read properties of undefined (reading lng)' -> ErrorBoundary.
    try {
      if (!markerRef.current) {
        const marker = new maplibregl.Marker({ color: '#ef4444', draggable: true })
          .setLngLat([safeLng, safeLat])
          .addTo(map);
        marker.on('dragend', () => {
          const { lat, lng } = marker.getLngLat();
          anchorSourceRef.current = 'manual';
          setCurrentConfig(prev => ({ ...prev, lat, lng, accuracy: undefined }));
          const activeUnit = selectedUnitRef.current;
          if (activeUnit) {
            sessionStorage.setItem(`kardek_temp_gps_lat_${activeUnit}`, String(lat));
            sessionStorage.setItem(`kardek_temp_gps_lng_${activeUnit}`, String(lng));
          }
        });
        markerRef.current = marker;
      } else {
        markerRef.current.setLngLat([safeLng, safeLat]);
      }
    } catch (err) {
      // Nunca derruba a esteira: sem marcador/geocerca, o mapa continua navegavel.
      logger.warn('>>> [MAP] Marker indisponivel (modo offline):', err);
      markerRef.current = null;
    }

    try {
      const radiusKm = (currentConfig.radius_meters || 500) / 1000;
      const circle = turf.circle([safeLng, safeLat], radiusKm, {
        units: 'kilometers',
        steps: 64
      }) as unknown as maplibregl.GeoJSONSourceSpecification['data'];

      if (map.getSource('geofence-source')) {
        (map.getSource('geofence-source') as maplibregl.GeoJSONSource).setData(circle);
      }
    } catch (err) {
      logger.warn('>>> [MAP] Geocerca indisponivel (modo offline):', err);
    }
  }, [mapReady, currentConfig.lat, currentConfig.lng, currentConfig.radius_meters]);

  // Alternância de camada (street/satellite) reativa via APIs programáticas do mapa
  useEffect(() => {
    const map = mapInstance.current;
    if (!map || !mapReady) return;
    const satellite = mapType === 'satellite';
    try {
      map.setLayoutProperty('bg-street', 'visibility', satellite ? 'none' : 'visible');
      map.setLayoutProperty('bg-satellite', 'visibility', satellite ? 'visible' : 'none');
      map.setLayoutProperty('graticule-layer', 'visibility', satellite ? 'none' : 'visible');
      map.setLayoutProperty('graticule-satellite-layer', 'visibility', satellite ? 'visible' : 'none');
      map.setLayoutProperty('street-raster', 'visibility', satellite ? 'none' : 'visible');
      map.setLayoutProperty('satellite-raster', 'visibility', satellite ? 'visible' : 'none');
    } catch { /* camadas ainda não criadas */ }
  }, [mapType, mapReady]);

  // Controles nativos reativos (React onClick → API programática do mapa)
  const handleZoomIn = () => {
    if (mapInstance.current) mapInstance.current.zoomIn();
  };
  const handleZoomOut = () => {
    if (mapInstance.current) mapInstance.current.zoomOut();
  };

  /**
   * "MINHA POSIÇÃO" — Hardware Hook defensivo (Capacitor Geolocation).
   *
   * LOGÍSTICA DE TESTE MOBILE: a validação REAL do hardware de GPS depende do
   * build nativo e das diretivas de permissões ativas no emulador Android ou
   * dispositivo físico (ACCESS_FINE_LOCATION + permissão em runtime):
   *   npm run build && npx cap sync android && npx cap open android
   *
   * No preview Desktop/iframe, o domínio pode bloquear a chamada por Permissions
   * Policy ("[Violation] Permissions policy violation: Geolocation access has
   * been blocked") ou o Capacitor pode lançar exceção silenciosa. O catch abaixo
   * intercepta o erro e aplica o fallback canônico de Brasília suavemente, sem
   * quebrar a esteira reativa do MapLibre nem ativar o ErrorBoundary.
   */
  const handleUseMyPosition = async () => {
    if (aLerGps) return;
    setALerGps(true);
    try {
      // Média de 3 leituras novas do sensor, sem posição antiga da memória.
      // Leituras acima de 50 m são recusadas: a âncora merece o melhor fix.
      const fix = await getAveragedLocation({
        leituras: 3,
        minimoDeLeituras: 2,
        precisaoMaximaM: GPS_ACCURACY.COLLECT,
        timeoutMs: 4000
      });
      if (!fix) throw new Error('Sem leitura de GPS precisa');

      // Guarda Defensiva final (belt-and-suspenders) — sanitiza antes de tocar o motor
      const { lat, lng } = safeLatLngPair({ lat: fix.lat, lng: fix.lng });
      const rawAccuracy = Number(fix.accuracy);
      const precisao = Number.isFinite(rawAccuracy) && rawAccuracy > 0 ? Math.round(rawAccuracy) : undefined;
      setCurrentConfig(prev => ({ ...prev, lat, lng, accuracy: precisao }));
      flyTo(lat, lng, 16);
      if (precisao !== undefined && precisao > GPS_ACCURACY.COLLECT) {
        setMessage({
          text: `POSIÇÃO FIXADA COM PRECISÃO BAIXA (±${precisao} m). REPITA EM LOCAL ABERTO OU AJUSTE O PINO NO MAPA.`,
          type: 'error'
        });
      } else {
        setMessage({
          text: `POSIÇÃO FIXADA COM ${fix.leituras} LEITURAS MÉDIAS!${precisao !== undefined ? ` (±${precisao} m)` : ''}`,
          type: 'success'
        });
      }
      mapClickRef.current(lat, lng, 'sensor', precisao);
    } catch (err) {
      // Sem leitura precisa NÃO há âncora: a câmera vai para o centro visual
      // do país e o operador marca a posição no mapa.
      logger.warn('>>> [GPS Fallback] Sem leitura precisa. Sem âncora aplicada:', err);
      flyTo(BRASILIA_DEFAULT.lat, BRASILIA_DEFAULT.lng, DEFAULT_ZOOM);
      setMessage({
        text: `SEM LEITURA GPS PRECISA (MÉDIA DE 3 LEITURAS, ATÉ ${GPS_ACCURACY.COLLECT} m). REPITA EM LOCAL ABERTO OU TOQUE NO MAPA.`,
        type: 'error'
      });
    } finally {
      setALerGps(false);
    }
  };

  // Canvas drawing for 2D Fallback (apenas se o MapLibre falhar — último recurso)
  const handleCanvasClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!currentConfig.lat || !currentConfig.lng) return;
    const canvas = canvasRef.current;
    if (!canvas) return;

    const rect = canvas.getBoundingClientRect();
    const clickX = e.clientX - rect.left;
    const clickY = e.clientY - rect.top;

    const cx = canvas.width / 2;
    const cy = canvas.height / 2;

    const dx = clickX - cx;
    const dy = clickY - cy;

    // Map 1 pixel to ~0.00001 degrees of lat/lng for smooth interaction
    const deltaLat = -dy * 0.000005;
    const deltaLng = dx * 0.000005;

    const newLat = currentConfig.lat + deltaLat;
    const newLng = currentConfig.lng + deltaLng;
    const { lat: safeLat, lng: safeLng } = safeLatLngPair({ lat: newLat, lng: newLng });

    anchorSourceRef.current = 'manual';
    setCurrentConfig(prev => ({ ...prev, lat: safeLat, lng: safeLng, accuracy: undefined }));
  };

  useEffect(() => {
    if (!mapFailed || !canvasRef.current) return;
    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let animationFrameId: number;

    const render = () => {
      const w = canvas.width = canvas.clientWidth;
      const h = canvas.height = canvas.clientHeight;

      // Draw modern dark cyber space/grid background
      ctx.fillStyle = mapType === 'satellite' ? '#040b1a' : '#0b1329';
      ctx.fillRect(0, 0, w, h);

      // Draw subtle tech grids
      ctx.strokeStyle = mapType === 'satellite' ? 'rgba(59, 130, 246, 0.15)' : '#1e293b';
      ctx.lineWidth = 1;
      const gridSize = 40;
      for (let x = 0; x < w; x += gridSize) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, h);
        ctx.stroke();
      }
      for (let y = 0; y < h; y += gridSize) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
        ctx.stroke();
      }

      // Draw decorative orbit rings
      ctx.strokeStyle = 'rgba(59, 130, 246, 0.05)';
      ctx.lineWidth = 1;
      const maxRadius = Math.max(w, h);
      for (let r = 100; r < maxRadius; r += 100) {
        ctx.beginPath();
        ctx.arc(w / 2, h / 2, r, 0, 2 * Math.PI);
        ctx.stroke();
      }

      // Draw coordinate indicators
      ctx.fillStyle = '#475569';
      ctx.font = '10px monospace';
      ctx.fillText(`FALLBACK CPU 2D (MAPLIBRE INDISPONÍVEL)`, 20, 30);
      ctx.fillText(`CENTER LAT: ${currentConfig.lat?.toFixed(6) || 'N/A'}`, 20, 50);
      ctx.fillText(`CENTER LNG: ${currentConfig.lng?.toFixed(6) || 'N/A'}`, 20, 70);

      // Draw the geofence circle in the center of the viewport
      const cx = w / 2;
      const cy = h / 2;
      const radiusMeters = currentConfig.radius_meters || 500;
      const radiusPixels = Math.max(20, Math.min(w / 3, radiusMeters * 0.4));

      // Geofence fill
      ctx.fillStyle = 'rgba(59, 130, 246, 0.15)';
      ctx.beginPath();
      ctx.arc(cx, cy, radiusPixels, 0, 2 * Math.PI);
      ctx.fill();

      // Geofence stroke
      ctx.strokeStyle = '#3b82f6';
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      ctx.arc(cx, cy, radiusPixels, 0, 2 * Math.PI);
      ctx.stroke();
      ctx.setLineDash([]);

      // Draw the anchor/marker pin at center
      ctx.fillStyle = 'rgba(239, 68, 68, 0.3)';
      ctx.beginPath();
      ctx.arc(cx, cy, 12, 0, 2 * Math.PI);
      ctx.fill();

      const pulse = (Date.now() % 1500) / 1500;
      ctx.strokeStyle = `rgba(239, 68, 68, ${1 - pulse})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(cx, cy, 12 + pulse * 20, 0, 2 * Math.PI);
      ctx.stroke();

      ctx.fillStyle = '#ef4444';
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.bezierCurveTo(cx - 10, cy - 15, cx - 10, cy - 30, cx, cy - 30);
      ctx.bezierCurveTo(cx + 10, cy - 30, cx + 10, cy - 15, cx, cy);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(cx, cy - 20, 4, 0, 2 * Math.PI);
      ctx.fill();

      ctx.fillStyle = '#f8fafc';
      ctx.font = 'bold 9px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(selectedUnit || 'ANCORA GBR', cx, cy - 38);

      animationFrameId = requestAnimationFrame(render);
    };

    render();

    return () => {
      cancelAnimationFrame(animationFrameId);
    };
  }, [mapFailed, currentConfig.lat, currentConfig.lng, currentConfig.radius_meters, selectedUnit, mapType]);

  useEffect(() => {
    sessionStorage.setItem('unit_config_map_type', mapType);
  }, [mapType]);

  useEffect(() => {
    const handleOnline = () => setIsOffline(false);
    const handleOffline = () => setIsOffline(true);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  useEffect(() => {
    if (typeof onUpdateConfigs === 'function' && configs.length > 0) {
      onUpdateConfigs(configs);
    }
  }, [configs, onUpdateConfigs]);

  const loadConfigs = useCallback(async () => {
    setLoading(true);
    // Só entra na lista quem TEM coordenada utilizável: registro sem âncora (nulo,
    // NaN ou zero) é descartado. Antes o sanitizador preenchia-o com Brasília e a
    // unidade sem âncora aparecia com um pino pronto — bastava SALVAR para gravar a
    // coordenada canônica como âncora. O formulário fica vazio e o SALVAR travado.
    const aplicar = (data: UnitConfig[] | null | undefined): UnitConfig[] => {
      const sanitized = (data || [])
        .filter(cfg => cfg.lat !== undefined && cfg.lng !== undefined &&
          !isNaN(Number(cfg.lat)) && !isNaN(Number(cfg.lng)) &&
          Number(cfg.lat) !== 0 && Number(cfg.lng) !== 0)
        .map(cfg => ({ ...cfg, ...safeLatLngPair(cfg) }));
      setConfigs(sanitized);
      return sanitized;
    };
    try {
      const data = await fetchUnitConfigs(user.tenantid, {
        // As âncoras locais aparecem JÁ; a nuvem chega depois, com prazo.
        aoCarregarLocais: (locais) => {
          const validos = aplicar(locais);
          // Só liberta o formulário se a unidade em uso já tem âncora local.
          // Sem ela, espera pela nuvem: o efeito que escolhe a unidade corre
          // uma só vez, e escolhê-la antes de a âncora chegar a deixava sem
          // posição mesmo depois da resposta da nuvem.
          const ativa = selectedUnitRef.current;
          if (!ativa || findUnitConfigForUnit(validos, ativa)) setLoading(false);
        }
      });
      aplicar(data);
    } catch (err) {
      logger.warn('>>> [GPS] Falha ao carregar as âncoras:', err);
    } finally {
      setLoading(false);
    }
  }, [user?.tenantid]);

  const handleSelectUnit = useCallback((unit: string) => {
    if (!unit) return;
    setSelectedUnit(unit);
    selectedUnitRef.current = unit;

    // Recuperar rascunhos preventivos do sessionStorage
    const sessionLat = sessionStorage.getItem(`kardek_temp_gps_lat_${unit}`);
    const sessionLng = sessionStorage.getItem(`kardek_temp_gps_lng_${unit}`);
    const sessionRadius = sessionStorage.getItem(`kardek_temp_gps_radius_${unit}`);

    // A âncora pode estar gravada em `filial` (canônico), `unit_id` ou `_unitid`
    // — registros antigos e vindos da nuvem variam no campo. A comparação é
    // normalizada, então `010101_CICOPAL_GO` e `010101 CICOPAL GO` são a mesma
    // filial (antes, âncora só com `filial` não era encontrada e o mapa abria
    // no centro do país).
    const existing = findUnitConfigForUnit(configs, unit);

    const draftLat = Number(sessionLat);
    const draftLng = Number(sessionLng);
    const draftValid = !!sessionLat && !!sessionLng && Number.isFinite(draftLat) && Number.isFinite(draftLng) &&
      draftLat !== 0 && draftLng !== 0;
    const existingLat = Number(existing?.lat);
    const existingLng = Number(existing?.lng);
    const existingValid = !!existing && existing.lat !== undefined && existing.lng !== undefined &&
      Number.isFinite(existingLat) && Number.isFinite(existingLng) && existingLat !== 0 && existingLng !== 0;

    if (draftValid) {
      const { lat: safeLat, lng: safeLng } = safeLatLngPair({ lat: draftLat, lng: draftLng });
      const cfg = {
        tenantid: user.tenantid,
        unit_id: unit,
        lat: safeLat,
        lng: safeLng,
        radius_meters: sessionRadius ? Number(sessionRadius) : (existing?.radius_meters || 500),
        is_active: true
      };
      setCurrentConfig(cfg);
      // Rascunho não guarda proveniência: só pode ter vindo de posicionamento no mapa.
      anchorSourceRef.current = 'manual';
      flyTo(cfg.lat, cfg.lng, UNIT_ZOOM);
    } else if (existing && existingValid) {
      const { lat: safeLat, lng: safeLng } = safeLatLngPair(existing);
      const safeExisting = { ...existing, lat: safeLat, lng: safeLng };
      setCurrentConfig(safeExisting);
      anchorSourceRef.current = existing.source ?? 'manual';
      flyTo(safeExisting.lat, safeExisting.lng, UNIT_ZOOM);
    } else {
      // Unidade sem âncora (ou rascunho inválido): formulário SEM coordenada. O
      // mapa apenas voa para o centro visual do país — Brasília não é a posição
      // da filial e não pode virar âncora por um clique em SALVAR.
      setCurrentConfig({
        tenantid: user.tenantid,
        unit_id: unit,
        radius_meters: existing?.radius_meters || 500,
        is_active: true
      });
      anchorSourceRef.current = 'manual';
      flyTo(BRASILIA_DEFAULT.lat, BRASILIA_DEFAULT.lng, DEFAULT_ZOOM);
    }
    setMessage(null);
  }, [configs, user?.tenantid, flyTo]);

  useEffect(() => {
    loadConfigs();
  }, [user.tenantid, loadConfigs]);

  // Unidade herdada da tela anterior (o cartão do CONTRATO DE TRABALHO manda
  // `unitName`): seleciona UMA vez, e só depois que as âncoras terminaram de
  // carregar. Antes o efeito corria no mount com `configs` vazio, não encontrava
  // a âncora persistida e o formulário/mapa abriam sem posição (centro do país).
  const initialUnitAppliedRef = useRef<string | null>(null);
  useEffect(() => {
    if (loading || !initialUnit) return;
    if (initialUnitAppliedRef.current === initialUnit) return;
    initialUnitAppliedRef.current = initialUnit;
    handleSelectUnit(initialUnit);
  }, [initialUnit, loading, handleSelectUnit]);





  useEffect(() => {
    if (selectedUnit) {
      if (currentConfig.lat !== undefined && currentConfig.lng !== undefined) {
        sessionStorage.setItem(`kardek_temp_gps_lat_${selectedUnit}`, String(currentConfig.lat));
        sessionStorage.setItem(`kardek_temp_gps_lng_${selectedUnit}`, String(currentConfig.lng));
      }
      if (currentConfig.radius_meters !== undefined) {
        sessionStorage.setItem(`kardek_temp_gps_radius_${selectedUnit}`, String(currentConfig.radius_meters));
      }
    }
  }, [currentConfig.lat, currentConfig.lng, currentConfig.radius_meters, selectedUnit]);

  /**
   * Falha da busca da âncora: retira o pino e a geocerca anteriores, limpa a
   * coordenada aplicada (para um SALVAR seguinte não gravar a posição antiga)
   * e devolve o mapa ao centro visual do país (Brasília), sem definir âncora.
   */
  const limparCoordenadaDaBusca = useCallback(() => {
    if (markerRef.current) {
      try { markerRef.current.remove(); } catch { /* ignore */ }
      markerRef.current = null;
    }
    const map = mapInstance.current;
    if (map) {
      try {
        const source = map.getSource('geofence-source');
        if (source) {
          (source as maplibregl.GeoJSONSource).setData(
            { type: 'FeatureCollection', features: [] } as unknown as maplibregl.GeoJSONSourceSpecification['data']
          );
        }
      } catch { /* geocerca ainda não criada */ }
    }
    const activeUnit = selectedUnitRef.current || initialUnit || null;
    if (activeUnit) {
      sessionStorage.removeItem(`kardek_temp_gps_lat_${activeUnit}`);
      sessionStorage.removeItem(`kardek_temp_gps_lng_${activeUnit}`);
    }
    anchorSourceRef.current = 'manual';
    setCurrentConfig(prev => ({ ...prev, lat: undefined, lng: undefined, accuracy: undefined }));
    flyTo(BRASILIA_DEFAULT.lat, BRASILIA_DEFAULT.lng, DEFAULT_ZOOM);
  }, [flyTo, initialUnit]);

  const handleSearchLocation = async (e: React.FormEvent) => {
    e.preventDefault();
    const termo = searchQuery.trim();
    if (!termo) return;

    setSearching(true);
    const alvo = normalizeKey(termo);
    const casa = (valor: unknown): boolean => {
      const chave = normalizeKey(valor);
      if (!chave) return false;
      return chave.includes(alvo) || (chave.length >= 4 && alvo.includes(chave));
    };
    const coordenadaValida = (lat: unknown, lng: unknown): boolean => {
      const la = Number(lat);
      const ln = Number(lng);
      return Number.isFinite(la) && Number.isFinite(ln) && la !== 0 && ln !== 0 &&
        Math.abs(la) <= 90 && Math.abs(ln) <= 180;
    };
    // A unidade em uso é `selectedUnit` OU a herdada da tela anterior
    // (`initialUnit`), como no SALVAR. `selectedUnit` só é definido quando a
    // escolha da unidade termina (depende das configurações da nuvem); antes
    // disto, uma busca que acabasse primeiro anunciava «CENTRALIZADO EM» e não
    // guardava a coordenada — o formulário ficava «AGUARDANDO GPS» e o
    // operador não tinha como fixar a âncora. O rascunho é gravado porque a
    // escolha da unidade, se chegar depois, repõe a configuração a partir dele.
    const aplicarCoordenada = (lat: number, lng: number) => {
      const unidadeEmUso = selectedUnit || initialUnit || null;
      if (!unidadeEmUso) return;
      sessionStorage.setItem(`kardek_temp_gps_lat_${unidadeEmUso}`, String(lat));
      sessionStorage.setItem(`kardek_temp_gps_lng_${unidadeEmUso}`, String(lng));
      setCurrentConfig(prev => ({ ...prev, unit_id: prev.unit_id || unidadeEmUso, lat, lng }));
    };
    const aplicarLocal = (lat: number, lng: number, texto: string) => {
      aplicarCoordenada(lat, lng);
      flyTo(lat, lng, UNIT_ZOOM);
      setMessage({ text: texto, type: 'success' });
    };

    try {
      let localFalhou = false;
      let localSemCoordenadas: string | null = null;

      // 1. Local-First: âncoras de unidade já guardadas no aparelho.
      try {
        logger.info(`>>> [Local-First Search] Procurando "${termo}" localmente no dispositivo...`);
        const casaAncora = (cfg: UnitConfig): boolean =>
          casa(cfg.unit_id) || casa(cfg.filial) || casa((cfg as unknown as { nome?: string }).nome);
        // A unidade selecionada tem prioridade: "CICOPAL" casa com todas as
        // filiais do contrato e a busca não pode abrir uma unidade vizinha.
        const selecionada = findUnitConfigForUnit(configs, selectedUnit || initialUnit);
        const ancoraLocal =
          (selecionada && casaAncora(selecionada) ? selecionada : undefined) ??
          configs.find(cfg => normalizeKey(cfg.filial || cfg.unit_id) === alvo && casaAncora(cfg)) ??
          configs.find(casaAncora);
        if (ancoraLocal && coordenadaValida(ancoraLocal.lat, ancoraLocal.lng)) {
          const { lat, lng } = safeLatLngPair(ancoraLocal);
          aplicarLocal(lat, lng, `COORDENADAS LOCAIS ENCONTRADAS: ${ancoraLocal.filial || ancoraLocal.unit_id || termo}`);
          return;
        }
        if (ancoraLocal) localSemCoordenadas = String(ancoraLocal.filial || ancoraLocal.unit_id || termo);
        else {
          const unidadeLocal = [selectedUnit, initialUnit].find(u => !!u && casa(u));
          if (unidadeLocal) localSemCoordenadas = String(unidadeLocal);
        }

        // Nome de filial (a selecionada, a herdada, a lista de unidades ou uma
        // âncora guardada): a busca tem de usar a âncora DA FILIAL. Sem âncora
        // gravada, o Nominatim não é chamado — «CICOPAL» é uma filial, não uma
        // cidade. Antes o pedido seguia para a nuvem e falhava sem posição.
        const unidadesConhecidas = Array.from(new Set(
          [selectedUnit, initialUnit, ...(units || []), ...configs.map(cfg => String(cfg.filial || cfg.unit_id || ''))]
            .filter((u): u is string => !!u && u.trim().length > 0)
        ));
        const filialDigitada = alvo.length >= 3 ? unidadesConhecidas.find(u => casa(u)) ?? null : null;
        if (filialDigitada) {
          limparCoordenadaDaBusca();
          setMessage({
            text: `"${filialDigitada}" ESTÁ SEM ÂNCORA GPS GRAVADA. MARQUE A POSIÇÃO NO MAPA E TOQUE EM FIXAR ÂNCORA GPS.`,
            type: 'error'
          });
          return;
        }

        // 2. Local-First: endereços/localidades da base local (ativos + local_assets + índice).
        const { sqliteService } = await import('../services/sqliteService');
        const locais = await sqliteService.getAddressesFromAssetsCounting(user?.tenantid || '');
        // Só o ENDEREÇO identifica uma localidade. A filial (ex.: "010101 CICOPAL
        // GO") repete-se em todos os ativos do contrato e o GPS do ativo é a
        // posição do aparelho na leitura, não a coordenada da filial — buscar
        // "CICOPAL" só pela filial abria o mapa no lugar de um inventário
        // antigo (ex.: Anápolis) e anunciava «COORDENADAS LOCAIS ENCONTRADAS».
        const casam = locais.filter(a => casa(a.endereco));
        if (casam.length === 0) {
          const daFilial = locais.find(a => casa(a.filial));
          if (daFilial && !localSemCoordenadas) {
            localSemCoordenadas = String(daFilial.filial || termo);
          }
        }
        if (casam.length > 0) {
          const comGps = casam.find(a => coordenadaValida(a.lat, a.lng));
          if (comGps) {
            const { lat, lng } = safeLatLngPair(comGps);
            const rotulo = [comGps.filial, comGps.endereco].filter(Boolean).join(' - ');
            aplicarLocal(lat, lng, `COORDENADAS LOCAIS ENCONTRADAS: ${rotulo}`);
            return;
          }
          // Localidade sem GPS próprio: usa a âncora da unidade a que pertence.
          for (const item of casam) {
            const ancoraDaFilial = findUnitConfigForUnit(configs, item.filial);
            if (ancoraDaFilial && coordenadaValida(ancoraDaFilial.lat, ancoraDaFilial.lng)) {
              const { lat, lng } = safeLatLngPair(ancoraDaFilial);
              const rotulo = [item.filial, item.endereco].filter(Boolean).join(' - ');
              aplicarLocal(lat, lng, `COORDENADAS LOCAIS ENCONTRADAS: ${rotulo}`);
              return;
            }
          }
          if (!localSemCoordenadas) {
            localSemCoordenadas = [casam[0].filial, casam[0].endereco].filter(Boolean).join(' - ');
          }
        }
      } catch (err) {
        localFalhou = true;
        logger.warn('Busca local falhou; tentando a nuvem:', err);
      }

      // 3. Nuvem apenas como complemento: Nominatim quando a base local não deu coordenada.
      try {
        logger.info('>>> [Local-First Search] Sem coordenada local; recorrendo à nuvem...');
        const consultarNominatim = async (url: string): Promise<unknown> => {
          // Sem rede não há pedido a fazer: o aviso mostra logo «SEM REDE».
          if (typeof navigator !== 'undefined' && navigator.onLine === false) {
            throw new FalhaBuscaNuvem('sem-rede');
          }
          const controller = new AbortController();
          const timeoutId = setTimeout(() => controller.abort(), PRAZO_NOMINATIM_MS);
          let respondeu = false;
          try {
            const response = await fetch(url, {
              signal: controller.signal,
              headers: {
                'Accept-Language': 'pt-BR',
                'User-Agent': 'GBR-Kardek-Inventory-V2.6'
              }
            });
            respondeu = true;
            if (!response.ok) throw new FalhaBuscaNuvem('servidor');
            return await response.json();
          } catch (err) {
            if (err instanceof FalhaBuscaNuvem) throw err;
            if ((err as Error)?.name === 'AbortError') throw new FalhaBuscaNuvem('tempo-esgotado');
            // Antes da resposta, a rede não chega à internet («Failed to fetch»);
            // depois dela, a falha é do servidor (ex.: corpo que não é JSON).
            throw new FalhaBuscaNuvem(respondeu ? 'servidor' : 'sem-rede');
          } finally {
            clearTimeout(timeoutId);
          }
        };
        const buscarNominatim = async (url: string): Promise<Array<Record<string, unknown>>> => {
          const body = await consultarNominatim(url);
          return Array.isArray(body) ? body as Array<Record<string, unknown>> : [];
        };
        // A política do Nominatim limita a 1 pedido por segundo.
        const esperarNominatim = () => new Promise<void>(resolve => setTimeout(resolve, 1100));
        const q = encodeURIComponent(termo);
        // Cidade: restrito ao Brasil e a lugares do tipo cidade. Pedimos 5 porque
        // um lugar pode devolver dois resultados com o mesmo nome: o limite do
        // município e o distrito (sede urbana).
        let data = await buscarNominatim(`https://nominatim.openstreetmap.org/search?format=json&q=${q}&limit=5&countrycodes=br&featuretype=city`);
        if (data.length > 0) {
          const nomeTopo = normalizeKey(String(data[0].display_name ?? ''));
          const mesmoNome = data.filter(r => normalizeKey(String(r.display_name ?? '')) === nomeTopo);
          const rank = (r: Record<string, unknown>) => Number(r.place_rank) || 0;
          // Remove candidatos com as mesmas coordenadas.
          const candidatos = mesmoNome.filter((r, i) => mesmoNome.findIndex(x => String(x.lat) === String(r.lat) && String(x.lon) === String(r.lon)) === i);
          let escolhido = candidatos[0];
          if (candidatos.length > 1) {
            // O place_rank não indica a sede urbana: em Morrinhos e no Rio de Janeiro
            // o distrito é urbano; em Uberlândia o município é o centro urbano e o
            // distrito é rural. Faz geocodificação inversa de cada candidato e fica
            // com o que cai numa área urbana (rua, bairro, código postal).
            const pontuacaoUrbana = async (r: Record<string, unknown>): Promise<number> => {
              try {
                const lat = encodeURIComponent(String(r.lat ?? ''));
                const lon = encodeURIComponent(String(r.lon ?? ''));
                const rev = await consultarNominatim(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lon}&zoom=16&addressdetails=1`);
                const addr = (rev as { address?: Record<string, unknown> } | null)?.address;
                if (!addr || typeof addr !== 'object') return 0;
                const chaves = ['road', 'house_number', 'suburb', 'neighbourhood', 'city_district', 'quarter', 'town', 'postcode'];
                return chaves.reduce((total, chave) => total + (String(addr[chave] ?? '').trim() ? 1 : 0), 0);
              } catch (err) {
                logger.warn('Geocodificação inversa falhou para um candidato:', err);
                return 0;
              }
            };
            const pontuados: Array<{ r: Record<string, unknown>; pontos: number }> = [];
            for (const r of candidatos) {
              if (pontuados.length > 0) await esperarNominatim();
              pontuados.push({ r, pontos: await pontuacaoUrbana(r) });
            }
            escolhido = pontuados.reduce((melhor, atual) => {
              if (atual.pontos !== melhor.pontos) return atual.pontos > melhor.pontos ? atual : melhor;
              return rank(atual.r) > rank(melhor.r) ? atual : melhor;
            }).r;
          }
          data = [escolhido];
        } else {
          // Endereço ou rua (a busca de cidade não devolveu nada): busca geral,
          // ainda restrita ao Brasil.
          await esperarNominatim();
          data = await buscarNominatim(`https://nominatim.openstreetmap.org/search?format=json&q=${q}&limit=1&countrycodes=br`);
        }

        if (data && data.length > 0) {
          const { lat, lon } = data[0];
          // Guarda Defensiva: resposta da nuvem pode vir sem campos ou com NaN
          const { lat: newLat, lng: newLng } = safeLatLngPair({ lat: parseFloat(String(lat)), lng: parseFloat(String(lon)) });

          aplicarCoordenada(newLat, newLng);
          flyTo(newLat, newLng, UNIT_ZOOM);
          setMessage({ text: `CENTRALIZADO EM: ${termo}`, type: 'success' });
        } else {
          // Sem resultado: limpa o pino anterior e a câmera volta ao centro
          // visual do país, sem definir coordenada — buscar um lugar inexistente
          // não pode virar âncora nem manter a coordenada anterior.
          limparCoordenadaDaBusca();
          setMessage({ text: `SEM RESULTADO PARA "${termo}". TOQUE NO MAPA PARA MARCAR A POSIÇÃO.`, type: 'error' });
        }
      } catch (err: unknown) {
        logger.warn('Busca na nuvem falhou; nenhuma coordenada foi aplicada:', err);
        limparCoordenadaDaBusca();
        const motivo: MotivoFalhaNuvem = err instanceof FalhaBuscaNuvem
          ? err.motivo
          : (typeof navigator !== 'undefined' && navigator.onLine === false ? 'sem-rede' : 'servidor');
        const motivoTexto = MOTIVO_NUVEM_TEXTO[motivo];
        let texto: string;
        if (localFalhou) {
          texto = `BUSCA LOCAL INDISPONÍVEL. A BUSCA NA NUVEM FALHOU (${motivoTexto}). TOQUE NO MAPA PARA MARCAR A POSIÇÃO DA UNIDADE.`;
        } else if (localSemCoordenadas) {
          texto = `"${termo}" EXISTE NA BASE LOCAL (${localSemCoordenadas}), MAS SEM COORDENADAS GRAVADAS. A BUSCA NA NUVEM FALHOU (${motivoTexto}). TOQUE NO MAPA PARA MARCAR A POSIÇÃO.`;
        } else {
          texto = `"${termo}" NÃO ESTÁ NA BASE LOCAL. A BUSCA NA NUVEM FALHOU (${motivoTexto}). TOQUE NO MAPA PARA MARCAR A POSIÇÃO DA UNIDADE.`;
        }
        setMessage({ text: texto, type: 'error' });
      }
    } finally {
      setSearching(false);
    }
  };

  const handleSave = async () => {
    const l_lat = currentConfig.lat;
    const l_lng = currentConfig.lng;
    const l_radius = currentConfig.radius_meters || 500;

    // FIX(CRITICO): aceita a unidade herdada da tela anterior (initialUnit) caso o estado
    // selectedUnit ainda nao tenha sido populado — nunca mais bloqueia o FIXAR ANCORA GPS.
    const unitToSave = selectedUnit || initialUnit || null;
    if (!unitToSave || l_lat === undefined || l_lng === undefined || isNaN(Number(l_lat))) {
      setMessage({ text: 'SELECIONE UMA UNIDADE E MARQUE A POSIÇÃO NO MAPA.', type: 'error' });
      return;
    }

    setSaving(true);
    setMessage(null);

    // Determina se o usuário é Administrador ou Master
    const checkIsAdmin = (): boolean => {
      const roleUpper = canonicalRole(user?.role);
      if (roleUpper === 'ADMIN' || roleUpper === 'MASTER' || user?.isAdmin || user?.is_admin) return true;
      try {
        const userStr = sessionStorage.getItem('app_current_user');
        if (userStr) {
          const u = JSON.parse(userStr);
          const uRole = canonicalRole(u.role);
          if (uRole === 'ADMIN' || uRole === 'MASTER' || u.isAdmin === true || u.is_admin === true) {
            return true;
          }
        }
      } catch { /* ignore */ }
      return false;
    };
    const isAdminUser = checkIsAdmin();

    // Validação Espacial Turf.js — SÓ com leitura real do hardware. Sem leitura
    // (desktop/iframe/offline), não existe distância física a comparar: o pino
    // posicionado no mapa é gravado sem bloqueio. Nunca simular um deslocamento
    // (~1,1 km) para forçar a geocerca: isso bloqueava o salvamento manual.
    let physicalPosition: { lat: number; lng: number } | null = null;

    try {
      const pos = await Geolocation.getCurrentPosition({
        enableHighAccuracy: true,
        timeout: 5000,
        maximumAge: 0
      });
      if (pos && pos.coords) {
        const acc = Number(pos.coords.accuracy);
        // Leitura sem precisão declarada ou acima de 150 m não serve de prova
        // para bloquear o pino: a validação de geocerca só corre com fix fiável.
        if (Number.isFinite(acc) && acc > 0 && acc <= GPS_ACCURACY.DISCARD) {
          physicalPosition = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        }
      }
    } catch (e) {
      logger.warn('>>> [GPS] Sem leitura real de hardware; validação de geocerca ignorada (âncora posicionada manualmente).', e);
    }

    if (physicalPosition) {
      try {
        const fromPoint = turf.point([physicalPosition.lng, physicalPosition.lat]);
        const toPoint = turf.point([Number(l_lng), Number(l_lat)]);
        const distanceM = turf.distance(fromPoint, toPoint, { units: 'kilometers' }) * 1000;

        if (distanceM > l_radius) {
          if (isAdminUser) {
            // Emite o feedback visual animado flutuante informando o bypass ativo
            setShowAdminBypassToast(true);
            setTimeout(() => setShowAdminBypassToast(false), 5000);
          } else {
            setMessage({
              text: `BLOQUEADO: Sua distância física (${Math.round(distanceM)}m) excede o raio de geocerca (${l_radius}m).`,
              type: 'error'
            });
            setSaving(false);
            return;
          }
        }
      } catch (turfErr) {
        logger.error('>>> [Spatial Error]', turfErr);
      }
    }

    // Guarda Defensiva: coordenadas canônicas finitas antes da persistência (SQLite + Dexie)
    const { lat: safeLat, lng: safeLng } = safeLatLngPair({ lat: Number(l_lat), lng: Number(l_lng) });

    const configData: UnitConfig = {
      tenantid: user?.tenantid || '',
      filial: unitToSave,
      unit_id: unitToSave,
      lat: safeLat,
      lng: safeLng,
      radius_meters: Number(l_radius),
      is_active: true,
      source: anchorSourceRef.current,
      ...(anchorSourceRef.current === 'sensor' && Number(currentConfig.accuracy) > 0
        ? { accuracy: Number(currentConfig.accuracy) }
        : {}),
      updated_by: user?.email || 'auditor',
      updated_at: new Date().toISOString()
    };

    try {
      // Gravação síncrona/bloqueante no SQLite local (+ espelho Dexie/IndexedDB e localStorage)
      const ok = await saveUnitConfig(configData);

      if (ok === true || (typeof ok === 'string' && ok.includes('sucesso'))) {
        setJustSaved(true);
        setTimeout(() => setJustSaved(false), 3000);
        setMessage({ text: 'COORDENADAS GRAVADAS E ANCORADAS NO DISPOSITIVO!', type: 'success' });

        // PERSISTÊNCIA PREVENTIVA COMPULSÓRIA NO SESSIONSTORAGE E LOCALSTORAGE DO OPERADOR
        sessionStorage.setItem(`unit_gps_config_${unitToSave}`, JSON.stringify(configData));
        sessionStorage.setItem('last_configured_gps_unit', unitToSave);
        sessionStorage.setItem(`gps_lat_${unitToSave}`, String(configData.lat));
        sessionStorage.setItem(`gps_lng_${unitToSave}`, String(configData.lng));
        localStorage.setItem(`kardek_gps_ancora_${unitToSave}`, JSON.stringify(configData));

        // Limpa rascunhos preventivos de geocerca salvos com sucesso
        sessionStorage.removeItem(`kardek_temp_gps_lat_${unitToSave}`);
        sessionStorage.removeItem(`kardek_temp_gps_lng_${unitToSave}`);
        sessionStorage.removeItem(`kardek_temp_gps_radius_${unitToSave}`);

        // Atualiza estado local E notifica o pai com a MESMA lista já atualizada.
        // FIX(CRITICO): antes passava `configs` (closure obsoleta, sem a âncora recém-gravada),
        // então o App mantinha unitConfigs sem a âncora e o botão GPS voltava 'SEM ÂNCORA'.
        const updatedConfigs = mergeUnitConfigIntoList(configs, configData);
        setConfigs(updatedConfigs);

        // Notifica o componente pai se houver callback
        if (typeof onUpdateConfigs === 'function') {
          onUpdateConfigs(updatedConfigs);
        }
      } else {
        setMessage({ text: `NÃO FOI POSSÍVEL GRAVAR NO SQLITE: ${ok}`, type: 'error' });
      }
    } catch (saveErr: unknown) {
      const se = saveErr as Error;
      setMessage({ text: `ERRO DE PERSISTÊNCIA: ${se.message || 'Falha no banco local'}`, type: 'error' });
    } finally {
      setSaving(false);
    }
  };

  // ==========================================================================
  // BYPASS DE SEGURANÇA TEMPORÁRIO (Diretiva 5) — SEM COORDENADA
  // Abre a campanha/esteira de contingência da filial sem gravar coordenada
  // nenhuma. A âncora continua em falta ("FALTA ÂNCORA GPS") e nenhum ativo
  // recebe GPS inventado. Antes o bypass gravava Brasília como âncora no
  // SQLite/Dexie/localStorage e na nuvem — era o último caminho que fabricava
  // coordenada.
  // ==========================================================================
  const handleOfflineBypass = () => {
    const unit = selectedUnitRef.current || selectedUnit || initialUnit;
    if (!unit) {
      setMessage({ text: 'SELECIONE UMA UNIDADE ANTES DE APLICAR O BYPASS.', type: 'error' });
      return;
    }

    setSaving(true);
    setMessage({ text: 'BYPASS OFFLINE: ABRINDO A CAMPANHA SEM ÂNCORA GPS...', type: 'success' });

    try {
      // Só flags de campanha: nenhuma chave de GPS é escrita (nem `kardek_gps_ancora_*`,
      // nem `gps_lat_/gps_lng_`, nem `unit_gps_config_*`), então a unidade continua sem
      // âncora e o inventário herda "FALTA ÂNCORA GPS".
      const campaignFlag = `BYPASS_${unit}_${Date.now()}`;
      setBypassCampaignId(campaignFlag);
      sessionStorage.setItem(`kardek_campaign_open_${unit}`, campaignFlag);
      localStorage.setItem(`kardek_campaign_open_${unit}`, campaignFlag);
      sessionStorage.setItem('campaign_bypass_open', 'true');
      localStorage.setItem('campaign_bypass_open', 'true');
      sessionStorage.setItem('kardek_campaign_open', campaignFlag);

      // NÃO toca em `justSaved`: o rótulo do botão de âncora ("POSIÇÃO FIXADA!")
      // é exclusivo do handleSave. Aqui nada foi fixado — só a campanha abriu.
      setMessage({
        text: 'BYPASS ATIVADO: CAMPANHA DE CONTINGÊNCIA ABERTA. A FILIAL CONTINUA EM FALTA ÂNCORA GPS.',
        type: 'success'
      });
      logger.info(`>>> [GPS Bypass] Campanha ${campaignFlag} aberta para ${unit} sem gravar coordenada.`);

      // Avança na esteira operacional (App abre a flag de campanha e navega).
      if (typeof onBypassApplied === 'function') {
        onBypassApplied(unit);
      }
    } catch (err: unknown) {
      const se = err as Error;
      logger.error('>>> [GPS Bypass] Falha ao abrir a campanha de contingência:', err);
      setMessage({ text: `BYPASS PARCIAL: ${se.message || 'falha ao abrir a campanha'}.`, type: 'error' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="relative w-full h-[100dvh] bg-slate-900 overflow-hidden font-sans">
      {/* Background Map Container (Camada Base) */}
      <div className="absolute top-0 left-0 w-screen h-screen z-1">
        {!mapFailed ? (
          <div
            ref={mapRef}
            id="gbr-unit-map"
            className="w-full h-full"
          />
        ) : (
          <canvas
            ref={canvasRef}
            onClick={handleCanvasClick}
            className="w-full h-full cursor-crosshair"
          />
        )}
        {/* Overlay de carregamento do motor MapLibre */}
        {!mapFailed && !mapReady && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-slate-950/85 backdrop-blur-sm p-12 text-center">
            <div className="w-20 h-20 bg-slate-900 rounded-[2.5rem] flex items-center justify-center border border-slate-800 mb-6 animate-pulse">
              <Loader2 className="text-blue-500 animate-spin" size={32} />
            </div>
            <h2 className="text-white text-xs font-black uppercase tracking-[0.2em] mb-3">Motor Nativo Offline</h2>
            <p className="text-[10px] font-bold text-ink-muted uppercase tracking-tight leading-relaxed max-w-[240px]">
              Inicializando MapLibre GL (estilo local, zero rede)...
            </p>
          </div>
        )}
      </div>

      {/* Banner de Orientação Offline */}
      <AnimatePresence>
        {isOffline && (
          <motion.div
            initial={{ y: -50, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: -50, opacity: 0 }}
            className="absolute top-24 left-1/2 -translate-x-1/2 z-[1000] w-[90%] max-w-md pointer-events-none"
          >
            <div className="bg-amber-500/90 backdrop-blur-md border border-amber-400 p-3 rounded-2xl shadow-2xl flex items-center space-x-3 text-white">
              <div className="w-8 h-8 bg-white/20 rounded-xl flex items-center justify-center shrink-0">
                <WifiOff size={16} className="text-white" />
              </div>
              <p className="text-[9px] font-black uppercase tracking-tight leading-tight">
                Ambiente Offline: o mapa roda em modo simulado local (estilo embutido). Use “Minha Posição”, a busca ou o bypass para fixar a âncora.
              </p>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Slim Floating Header */}
      <div className="absolute top-4 left-0 right-0 z-20 px-4 pointer-events-none">
        <div className="max-w-xl mx-auto flex items-center justify-between bg-[#0F172A]/95 backdrop-blur-md border border-slate-800 p-3 rounded-2xl shadow-2xl pointer-events-auto">
          {/* Botão voltar ← */}
          <button
            onClick={() => {
              if (typeof onBack === 'function') {
                onBack();
              } else {
                logger.warn('onBack prop is not a function');
              }
            }}
            title="Retornar para Unidades"
            className="flex items-center gap-2 px-3 h-10 bg-slate-800/80 hover:bg-slate-700/80 border border-slate-700 rounded-xl text-white active:scale-95 transition-all shrink-0 font-sans font-bold text-[10px] uppercase tracking-wider"
          >
            <ArrowLeft size={18} />
            <span>Retornar para Unidades</span>
          </button>

          {/* Centro: Texto limpo */}
          <div className="flex-1 text-center px-4 overflow-hidden">
            <h2 className="text-xs font-black text-white uppercase tracking-wider truncate">
              {selectedUnit || '010101 - CICOPAL GO'}
            </h2>
            {/* Tag flutuante Bypass Admin */}
            {(user?.role?.toUpperCase() === 'ADMIN' || user?.role?.toUpperCase() === 'MASTER' || user?.isAdmin || user?.is_admin) && (
              <div className="inline-flex items-center space-x-1 mt-0.5 bg-emerald-500/10 border border-emerald-500/30 px-1.5 py-0.5 rounded-md">
                <span className="w-1 h-1 rounded-full bg-emerald-400 animate-pulse" />
                <span className="text-[7px] font-black text-emerald-400 uppercase tracking-widest leading-none">Bypass Admin</span>
              </div>
            )}
            {bypassCampaignId && (
              <div className="inline-flex items-center space-x-1 mt-0.5 bg-blue-500/10 border border-blue-500/30 px-1.5 py-0.5 rounded-md ml-1">
                <span className="w-1 h-1 rounded-full bg-blue-400 animate-pulse" />
                <span className="text-[7px] font-black text-blue-400 uppercase tracking-widest leading-none">Campanha Aberta</span>
              </div>
            )}
          </div>

          {/* Direita: selo discreto com a versão lida de `package.json`. */}
          <div className="px-2.5 py-1 bg-blue-500/10 border border-blue-500/20 rounded-lg text-blue-400 shrink-0">
            <span className="text-[8px] font-black uppercase tracking-widest">GBR {APP_VERSION_LABEL}</span>
          </div>
        </div>
      </div>

      {/* Elegant Address Search Bar (Ultra-Slim) */}
      <div className="absolute top-[76px] left-0 right-0 z-20 px-4 pointer-events-none">
        <div className="max-w-xl mx-auto pointer-events-auto">
          <form
            onSubmit={handleSearchLocation}
            className="flex items-center bg-[#0F172A]/90 backdrop-blur-md border border-slate-800 rounded-xl shadow-xl overflow-hidden h-9 px-3"
          >
            <Search size={14} className="text-slate-400 mr-2 shrink-0" />
            <input
              type="text"
              placeholder="BUSCAR CIDADE OU ENDEREÇO..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value.toUpperCase())}
              className="flex-1 bg-transparent text-[10px] font-bold uppercase tracking-wider text-white focus:outline-none placeholder:text-ink-muted animate-none"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="text-slate-400 hover:text-white text-xs px-1"
              >
                ✕
              </button>
            )}
            <button
              type="submit"
              disabled={searching}
              className="ml-3 h-6 px-3 bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white font-black text-[9px] uppercase tracking-wider rounded-lg transition-all"
            >
              {searching ? <Loader2 size={10} className="animate-spin" /> : 'BUSCAR'}
            </button>
          </form>
        </div>
      </div>

      {/* Floating Action Buttons (Zoom + / - , Camada, Minha Posição, Raio) */}
      <div className="absolute bottom-[calc(18dvh+16px)] right-4 z-20 flex flex-col space-y-3 items-center pointer-events-none">
        {/* Alternância de camada (street/satellite) — reativa via API do mapa */}
        <button
          onClick={() => setMapType(mapType === 'street' ? 'satellite' : 'street')}
          className={`w-12 h-12 rounded-2xl shadow-2xl flex flex-col items-center justify-center transition-all active:scale-90 border pointer-events-auto ${
            mapType === 'satellite'
              ? 'bg-blue-600 text-white border-blue-400'
              : 'bg-[#0F172A]/95 text-slate-200 border-slate-800'
          }`}
        >
          <Layers size={18} />
        </button>

        {/* Zoom + / - (controles nativos reativos via onClick → map.zoomIn/zoomOut) */}
        <div className="flex flex-col items-center bg-[#0F172A]/95 backdrop-blur-md border border-slate-800 rounded-2xl p-1.5 shadow-2xl pointer-events-auto space-y-1">
          <span className="text-[7px] font-black text-ink-muted uppercase tracking-widest leading-none text-center block pt-0.5 px-0.5">
            Zoom
          </span>
          <button
            onClick={handleZoomIn}
            disabled={mapFailed}
            className="w-8 h-8 bg-slate-800/80 hover:bg-slate-700/80 disabled:opacity-30 border border-slate-700 rounded-xl flex items-center justify-center text-white active:scale-95 transition-all text-xs font-black shrink-0 animate-none"
            title="Aproximar (+)"
          >
            <Plus size={14} />
          </button>
          <button
            onClick={handleZoomOut}
            disabled={mapFailed}
            className="w-8 h-8 bg-slate-800/80 hover:bg-slate-700/80 disabled:opacity-30 border border-slate-700 rounded-xl flex items-center justify-center text-white active:scale-95 transition-all text-xs font-black shrink-0 animate-none"
            title="Afastar (−)"
          >
            <Minus size={14} />
          </button>
        </div>

        {/* Minha Posição (hardware GPS) */}
        <button
          onClick={handleUseMyPosition}
          disabled={aLerGps}
          className="w-12 h-12 rounded-2xl shadow-2xl flex flex-col items-center justify-center transition-all active:scale-90 border pointer-events-auto bg-[#0F172A]/95 text-blue-400 border-slate-800 hover:bg-blue-600 hover:text-white disabled:opacity-50"
          title="Fixar pela posição real do dispositivo (média de 3 leituras)"
        >
          {aLerGps ? <Loader2 size={18} className="animate-spin" /> : <Navigation size={18} />}
        </button>

        {/* Geofence Radius +/- controls */}
        <div className="flex flex-col items-center bg-[#0F172A]/95 backdrop-blur-md border border-slate-800 rounded-2xl p-1.5 shadow-2xl pointer-events-auto space-y-1">
          <span className="text-[7px] font-black text-ink-muted uppercase tracking-widest leading-none text-center block pt-0.5 px-0.5">
            Raio
          </span>
          <button
            onClick={() => {
              setCurrentConfig(prev => {
                const current = prev.radius_meters || 500;
                const next = Math.min(1000, current + 50);
                return { ...prev, radius_meters: next };
              });
            }}
            disabled={(currentConfig.radius_meters || 500) >= 1000}
            className="w-8 h-8 bg-slate-800/80 hover:bg-slate-700/80 disabled:opacity-30 border border-slate-700 rounded-xl flex items-center justify-center text-white active:scale-95 transition-all text-xs font-black shrink-0 animate-none"
          >
            +
          </button>
          <div className="py-0.5 tracking-tighter text-center">
            <span className="text-[9px] font-black text-blue-400 block leading-none">
              {currentConfig.radius_meters || 500}
            </span>
            <span className="text-[6.5px] font-black text-ink-muted block mt-0.5">
              m
            </span>
          </div>
          <button
            onClick={() => {
              setCurrentConfig(prev => {
                const current = prev.radius_meters || 500;
                const next = Math.max(50, current - 50);
                return { ...prev, radius_meters: next };
              });
            }}
            disabled={(currentConfig.radius_meters || 500) <= 50}
            className="w-8 h-8 bg-slate-800/80 hover:bg-slate-700/80 disabled:opacity-30 border border-slate-700 rounded-xl flex items-center justify-center text-white active:scale-95 transition-all text-xs font-black shrink-0 animate-none"
          >
            -
          </button>
        </div>
      </div>

      {/* Alert Messages Overlay floating above bottom panel */}
      <AnimatePresence>
        {message && (
          <motion.div
            initial={{ opacity: 0, y: 10, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 10, scale: 0.95 }}
            className="absolute bottom-[calc(18dvh+16px)] left-4 right-20 z-20 max-w-sm pointer-events-auto"
          >
            <div
              className={`p-3 rounded-xl flex items-center space-x-3 border shadow-2xl backdrop-blur-md ${
                message.type === 'success'
                  ? 'bg-emerald-950/90 border-emerald-500/40 text-emerald-400'
                  : 'bg-rose-950/90 border-rose-500/40 text-rose-400'
              }`}
            >
              {message.type === 'success' ? <CheckCircle2 size={16} className="shrink-0" /> : <AlertCircle size={16} className="shrink-0" />}
              <div className="flex-1 min-w-0">
                <p className="text-[9px] font-black uppercase tracking-wider leading-relaxed truncate">{message.text}</p>
              </div>
              <button onClick={() => setMessage(null)} className="text-current opacity-60 hover:opacity-100 font-bold text-xs px-1 shrink-0">✕</button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Bottom Panel - ULTRA-SLIM & INDUSTRIAL (v2.6 Radical Re-design) */}
      <div
        className="absolute bottom-0 left-0 right-0 z-10 bg-[#0F172A] border-t border-slate-800 shadow-[0_-15px_50px_rgba(0,0,0,0.4)] flex flex-col text-white h-[18dvh] min-h-[140px] p-4 pb-5 justify-between no-scrollbar rounded-t-[2rem]"
      >
        {/* Linha 1 (Labels menores): Latitude e Longitude atuais lidas pelo dispositivo */}
        <div className="grid grid-cols-2 gap-3 bg-slate-950/40 border border-slate-800/60 p-2 rounded-xl">
          <div className="flex flex-col items-center">
            <span className="text-[7.5px] font-black text-ink-muted uppercase tracking-widest leading-none mb-1">Latitude</span>
            <span className="text-[11px] font-mono font-bold text-slate-200 tracking-tight leading-none">
              {currentConfig.lat !== undefined ? Number(currentConfig.lat).toFixed(6) : 'AGUARDANDO GPS'}
            </span>
          </div>
          <div className="flex flex-col items-center border-l border-slate-800/80">
            <span className="text-[7.5px] font-black text-ink-muted uppercase tracking-widest leading-none mb-1">Longitude</span>
            <span className="text-[11px] font-mono font-bold text-slate-200 tracking-tight leading-none">
              {currentConfig.lng !== undefined ? Number(currentConfig.lng).toFixed(6) : 'AGUARDANDO GPS'}
            </span>
          </div>
          <div className="col-span-2 text-center -mt-0.5">
            {aLerGps ? (
              <span className="text-[8px] font-black uppercase tracking-widest text-blue-400">
                A ler GPS · média de 3 leituras…
              </span>
            ) : Number(currentConfig.accuracy) > 0 ? (
              <span
                className={`text-[8px] font-black uppercase tracking-widest ${
                  Number(currentConfig.accuracy) > GPS_ACCURACY.COLLECT ? 'text-rose-400' : 'text-emerald-400'
                }`}
              >
                Precisão GPS ±{Math.round(Number(currentConfig.accuracy))} m
              </span>
            ) : currentConfig.lat !== undefined && currentConfig.lng !== undefined ? (
              <span className="text-[8px] font-black uppercase tracking-widest text-ink-muted">
                Sem precisão GPS · pino manual
              </span>
            ) : (
              <span className="text-[8px] font-black uppercase tracking-widest text-ink-muted">
                Sem leitura GPS
              </span>
            )}
          </div>
        </div>

        {/* Linha 2 (Ações): Botão principal de âncora + Bypass offline */}
        <div className="grid grid-cols-[1.6fr_1fr] gap-2 pt-1">
          <button
            onClick={handleSave}
            disabled={saving || currentConfig.lat === undefined || currentConfig.lat === null}
            className={`w-full py-3.5 text-white rounded-xl font-black uppercase text-[9px] tracking-[0.2em] shadow-xl hover:scale-[1.01] transition-all disabled:opacity-40 flex items-center justify-center space-x-2 pointer-events-auto ${
              justSaved
                ? 'bg-emerald-600 hover:bg-emerald-500 border-emerald-400 shadow-emerald-500/20'
                : 'bg-blue-600 hover:bg-blue-500 border-blue-400 shadow-blue-500/10'
            } border`}
          >
            {saving ? <Loader2 size={13} className="animate-spin" /> : <Save size={13} />}
            <span>{justSaved ? 'POSIÇÃO FIXADA!' : 'FIXAR ÂNCORA GPS'}</span>
          </button>
          <button
            onClick={handleOfflineBypass}
            disabled={saving}
            className="w-full py-3.5 text-white rounded-xl font-black uppercase text-[8px] tracking-[0.15em] shadow-xl hover:scale-[1.01] transition-all disabled:opacity-40 flex items-center justify-center space-x-2 pointer-events-auto bg-slate-800 hover:bg-slate-700 border border-slate-600"
            title="Abre a campanha de contingência SEM gravar coordenada — a filial fica em FALTA ÂNCORA GPS até alguém marcar o pino"
          >
            {saving ? <Loader2 size={13} className="animate-spin" /> : <Zap size={13} />}
            <span>Bypass Offline</span>
          </button>
        </div>
      </div>

      {/* Toast Flutuante de Bypass Admin do Turf.js */}
      <AnimatePresence>
        {showAdminBypassToast && (
          <motion.div
            initial={{ y: -60, opacity: 0, scale: 0.9 }}
            animate={{ y: 0, opacity: 1, scale: 1 }}
            exit={{ y: -60, opacity: 0, scale: 0.9 }}
            className="absolute top-24 left-1/2 -translate-x-1/2 z-[2005] w-[90%] max-w-md pointer-events-auto"
          >
            <div className="bg-blue-600/95 backdrop-blur-md border border-blue-400 p-4 rounded-2xl shadow-2xl flex items-center space-x-3 text-white">
              <div className="w-10 h-10 bg-white/20 rounded-xl flex items-center justify-center shrink-0">
                <Unlock size={20} className="text-white" />
              </div>
              <div className="flex-1">
                <p className="text-[10px] font-black uppercase tracking-wider">BYPASS DE TESTE DE MESA ATIVO</p>
                <p className="text-[8px] font-bold text-blue-200 uppercase tracking-tight mt-0.5">
                  Validação especial do @turf/turf liberada para perfil administrativo. Gravação efetuada com sucesso!
                </p>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

export default React.memo(UnitConfigurator);
