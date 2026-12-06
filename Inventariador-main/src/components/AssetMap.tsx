
import React, { useMemo, useState, useEffect, useRef } from 'react';
import maplibregl from 'maplibre-gl';
import * as turf from '@turf/turf';
import { Asset, TransactionOrigin, DatabaseMode, type MapHeatmapMode } from '../types';
import { motion, AnimatePresence } from 'motion/react';
import { Layers, Info, Download, X, Activity, Database, Map as MapIcon, Box, Cloud, ArrowLeft, Flame, ShieldCheck, SlidersHorizontal, ChevronDown, CheckCircle2, WifiOff, Loader2, Hexagon, Eye } from 'lucide-react';
import { db } from '../services/sqliteService';
import { logger } from '../utils/logger';
import { hasMapCoords, mapPointOf } from '../utils/assetGps';
import { APP_VERSION_LABEL } from '../utils/appVersion';
import { isConferido } from '../utils/conferencia';
import { areaDoPerimetroM2, perimetroDoEndereco } from '../utils/perimetroEndereco';
import { normalizeKey } from '../utils/schema';
import {
  LAUDO,
  comprimentoDaEscala,
  enderecoDoLaudo,
  enquadramentoDosPontos,
  formatarArea,
  formatarMoeda,
  nomeDoFicheiroDoLaudo,
  type PontoDoMapa
} from '../utils/laudoEndereco';
import { PASTA_DO_LAUDO, gravarLaudoPng } from '../services/laudoEnderecoExportService';
import {
  PALETA_DA_COLCHA,
  areaDoRetalho,
  coresDosRetalhos,
  formatarValorCompacto,
  resumoDaColcha,
  rotuloDoRetalho,
  type RetalhoDoMapa
} from '../utils/colchaRetalhos';
import { CALOR_DO_MAPA } from '../utils/calorDoMapa';

interface AssetMapProps {
  assets: Asset[];
  tenantid?: string;
  filial?: string;
  onBack: () => void;
  databaseMode: DatabaseMode;
  onSelectLocation?: (location: string) => void;
  /** Modo de abertura. Sem pedido explícito (Dashboard), mantém o `AREA`. */
  initialMode?: MapHeatmapMode;
  /**
   * SÓ LEITURA (hub): o mapa não grava na base nem abre edição — neste modo
   * o App nem passa `onSelectLocation`, e o selo abaixo assinala o modo no
   * ecrã. A exportação do laudo PNG é saída, não mutação. O teste
   * `mapaCalorSomenteLeitura` trava qualquer chamada de escrita ou saída
   * para edição neste modo.
   */
  readOnly?: boolean;
  /**
   * Nomes das filiais conhecidas (`inventory.companies`, passados pelo App).
   * Com lista não-vazia, filial fora dela é desconhecida e cai na mesma
   * guarda de baixo. Lista vazia ou omissa = base ainda a carregar: não
   * bloqueia (só a filial ausente bloqueia). Comparação por `normalizeKey`.
   */
  filiaisConhecidas?: string[];
}

/**
 * Chave do filtro de origem para o ativo conferido que não regista transação.
 * Sem esta opção ele só aparecia em «Todas as origens»: escolher qualquer
 * código escondia-o sem que nenhuma opção o pudesse trazer de volta.
 */
const ORIGEM_SEM_REGISTO = 'SEM_ORIGEM';

type FiltroDeOrigem = TransactionOrigin | 'ALL' | typeof ORIGEM_SEM_REGISTO;

/**
 * Origem da ÚLTIMA transação que gravou o ativo (código do ERP).
 *
 * O código vem em texto (`'200'`), mas uma linha carregada de planilha pode
 * trazê-lo como número: comparar `200` com a chave `'200'` dava zero em todas
 * as opções do filtro. A chave é sempre texto.
 *
 * Sem código gravado, um ativo CONFERIDO conta como INVENTÁRIO: a conferência
 * é a transação do inventário, e é o que a população deste mapa significa
 * (`participaDoInventario`). Sem esse contingente, uma base sincronizada — em
 * que `_origemTransacao` não sobrevive ao pull, por não ser coluna da nuvem —
 * mostrava «INVENTÁRIO · 200 — 0» com 2.650 ativos inventariados ao lado.
 * Quem tem código registado (400/600/800) continua a contar pelo código.
 * Só o ativo que entra no mapa apenas por GPS (`sem origem`) fica de fora.
 */
const origemDoAtivo = (asset: Asset): string => {
  const registada = String(asset._origemTransacao ?? '').trim();
  if (registada) return registada;
  return isConferido(asset) ? TransactionOrigin.INVENTORY : ORIGEM_SEM_REGISTO;
};

/** Guarda Defensiva: converte para numero finito ou NaN (para descartar). */
const asFiniteCoord = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : NaN;
};

/** Valor do ativo na mesma leitura do resto do mapa (texto da planilha incluído). */
const valorDoAtivo = (asset: Asset): number => {
  const raw = (asset as unknown as Record<string, unknown>).vlraquisic;
  if (typeof raw === 'string') {
    return parseFloat(raw.replace(/[^\d,.-]/g, '').replace(',', '.')) || 0;
  }
  return Number(raw) || 0;
};

/**
 * POPULAÇÃO DO MAPA DO INVENTÁRIO
 * ============================================================================
 * Entra no mapa o ativo que o inventário marcou: o conferido (carimbo de
 * conferência) e também o ativo com posição GPS lida no campo (`mapPointOf`
 * recusa ponto sintético e ruído acima de 150 m).
 *
 * Antes o corte era só `isConferido`: um inventário com a origem gravada mas
 * sem `AUDITOR_STATUS_CONFERENCIA` abria o mapa vazio, apesar de ter as
 * posições lidas durante o inventário. A regra é uma só para chips, contagens,
 * perímetro, calor, resumo e laudo.
 */
const participaDoInventario = (asset: Asset): boolean =>
  isConferido(asset) || hasMapCoords(asset);

/** Chave do ENDEREÇO no mapa — uma só grafia para chips, perímetro e camadas. */
const localDoAtivo = (asset: Asset): string =>
  asset._localMaster || asset.endereco || 'SEM LOCAL';

/** Texto que cabe na largura dada, com reticências (texto do laudo em canvas). */
const truncarNoCanvas = (
  ctx: CanvasRenderingContext2D,
  texto: string,
  larguraMax: number
): string => {
  if (ctx.measureText(texto).width <= larguraMax) return texto;
  let cortado = texto;
  while (cortado.length > 1 && ctx.measureText(`${cortado}…`).width > larguraMax) {
    cortado = cortado.slice(0, -1);
  }
  return `${cortado}…`;
};

/** Rectângulo arredondado desenhado à mão (não depende de `ctx.roundRect`). */
const retanguloArredondado = (
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  largura: number,
  altura: number,
  raio: number
) => {
  const r = Math.min(raio, largura / 2, altura / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + largura - r, y);
  ctx.quadraticCurveTo(x + largura, y, x + largura, y + r);
  ctx.lineTo(x + largura, y + altura - r);
  ctx.quadraticCurveTo(x + largura, y + altura, x + largura - r, y + altura);
  ctx.lineTo(x + r, y + altura);
  ctx.quadraticCurveTo(x, y + altura, x, y + altura - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
};


const AssetMap: React.FC<AssetMapProps> = ({ assets, onBack, databaseMode, tenantid, filial, initialMode, readOnly = false, filiaisConhecidas }) => {
  const mapRef = useRef<HTMLDivElement>(null);
  const mapInstance = useRef<maplibregl.Map | null>(null);
  
  const [showInfo, setShowInfo] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [avisoDoLaudo, setAvisoDoLaudo] = useState<{ texto: string; erro?: boolean } | null>(null);
  const avisoDoLaudoTimer = useRef<number | null>(null);

  const avisarLaudo = (texto: string, erro = false) => {
    setAvisoDoLaudo({ texto, erro });
    if (avisoDoLaudoTimer.current) window.clearTimeout(avisoDoLaudoTimer.current);
    avisoDoLaudoTimer.current = window.setTimeout(() => setAvisoDoLaudo(null), 7000);
  };

  useEffect(() => () => {
    if (avisoDoLaudoTimer.current) window.clearTimeout(avisoDoLaudoTimer.current);
  }, []);
  const [isFilterModalOpen, setIsFilterModalOpen] = useState(false);
  const [selectedOrigin, setSelectedOrigin] = useState<FiltroDeOrigem>('ALL');
  const [selectedLocation, setSelectedLocation] = useState<string | 'ALL'>('ALL');
  const [selectedFloor, setSelectedFloor] = useState<number>(0);
  const [heatmapMode, setHeatmapMode] = useState<MapHeatmapMode>(initialMode ?? 'AREA');
  const [mapReady, setMapReady] = useState(false);
  
  // Dexie fallback: carrega ativos do IndexedDB se a prop estiver vazia
  const [dexieAssets, setDexieAssets] = useState<Asset[]>([]);
  const [isDexieLoading, setIsDexieLoading] = useState(false);
  
  useEffect(() => {
    if (assets.length === 0 && tenantid && filial) {
      setIsDexieLoading(true);
      db.ativos.where('[tenantid+filial]').equals([tenantid, filial]).toArray()
        .then((result) => { setDexieAssets(result as unknown as Asset[]); })
        .catch(() => { /* fallback silencioso */ })
        .finally(() => setIsDexieLoading(false));
    } else {
      if (dexieAssets.length > 0) setDexieAssets([]);
      setIsDexieLoading(false);
    }
  }, [assets, tenantid, filial, dexieAssets.length]);
  
  const sourceAssets = dexieAssets.length > 0 ? dexieAssets : assets;

  // ── PERÍMETRO POR ENDEREÇO — derivação única ──────────────────────────────
  // O inventário é feito por ENDEREÇO: os ativos de um mesmo local partilham a
  // posição GPS lida no campo, e é essa nuvem que define a pegada do local.
  //
  // UMA passagem por ativo produz, por endereço: os conferidos (todos, com e
  // sem GPS), os pontos que desenham perímetro (`isConferido` + `mapPointOf` +
  // filtro de origem) e o valor desses pontos. Chips, contagem «com GPS»,
  // perímetro, calor, resumo e laudo leem todos daqui — a regra não volta a ser
  // escrita num segundo sítio (foi assim que um endereço só com GPS sintético
  // ficou com chip activo e vista vazia).
  const resumoPorEndereco = useMemo(() => {
    const resumo = new Map<
      string,
      { inventariados: number; valorNoPerimetro: number; pontos: PontoDoMapa[] }
    >();
    sourceAssets.forEach(a => {
      if (!participaDoInventario(a)) return;
      const local = localDoAtivo(a);
      const atual = resumo.get(local) ?? { inventariados: 0, valorNoPerimetro: 0, pontos: [] };
      atual.inventariados += 1;
      if (selectedOrigin === 'ALL' || origemDoAtivo(a) === selectedOrigin) {
        const gps = mapPointOf(a);
        if (gps) {
          atual.pontos.push({ lat: gps.lat, lng: gps.lng });
          atual.valorNoPerimetro += valorDoAtivo(a);
        }
      }
      resumo.set(local, atual);
    });
    return resumo;
  }, [sourceAssets, selectedOrigin]);

  // Endereço escolhido sem uma única leitura que desenhe perímetro. A escolha
  // NÃO é desfeita: antes a selecção voltava sozinha a «Todos os endereços»
  // quando a origem activa esvaziava o endereço, e isso lia-se como o select a
  // recusar a localidade. Agora o recorte mantém-se e o ecrã diz porquê.
  const enderecoEscolhidoSemLeitura =
    selectedLocation !== 'ALL' &&
    (resumoPorEndereco.get(selectedLocation)?.pontos.length ?? 0) === 0;

  const initMapRef = useRef<() => void>(() => {});
  useEffect(() => {
    initMapRef.current = initMap;
  });

  useEffect(() => {
    initMapRef.current();
    return () => {
      if (mapInstance.current) mapInstance.current.remove();
    };
  }, []);

  const initMap = () => {
    if (!mapRef.current || mapInstance.current) return;
    try {
      // Guarda Defensiva: centro canonico finito (nunca NaN/undefined no MapLibre)
      const [latC, lngC] = initialCenter;
      const safeCenter: [number, number] = [
        asFiniteCoord(lngC) || -46.6333,
        asFiniteCoord(latC) || -23.5505
      ];

      const map = new maplibregl.Map({
        container: mapRef.current,
        style: {
          version: 8,
          sources: {
            'osm-raster': {
              type: 'raster',
              tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
              tileSize: 256,
              attribution: '© OpenStreetMap contributors'
            }
          },
          layers: [
            {
              id: 'osm-layer',
              type: 'raster',
              source: 'osm-raster',
              minzoom: 0,
              maxzoom: 19
            }
          ]
        },
        center: safeCenter,
        zoom: 13
      });

      // Erros de estilo/tile/geojson sao nao-fatais: loga e segue (previne crash da esteira)
      map.on('error', (evt) => {
        logger.warn('>>> [MAP] Evento de erro nao-fatal do MapLibre (AssetMap):', evt?.error?.message);
      });

      map.on('load', () => {
        mapInstance.current = map;
        setMapReady(true);
        logger.info('>>> [MAP] Asset Map LibLibre Inicializado (Offline Sovereignty).');
        renderMapData();
      });
    } catch (err) {
      logger.error('>>> [MAP] Falha ao inicializar Asset Map:', err);
    }
  };







  const filteredAssets = useMemo(() => {
    // REGRA: o mapa de calor/área lê a população do inventário — conferidos e
    // ativos com GPS lido no campo (`participaDoInventario`).
    let filtered = sourceAssets.filter(participaDoInventario);
    
    // Filtragem de andar movida para o motor do mapa via ['get', 'id_andar']
    // Porém para cálculos de BI e grid aqui, ainda filtramos
    filtered = filtered.filter(a => (a._id_andar || 0) === selectedFloor);
    
    if (selectedOrigin !== 'ALL') {
      filtered = filtered.filter(a => origemDoAtivo(a) === selectedOrigin);
    }
    if (selectedLocation !== 'ALL') {
      filtered = filtered.filter(a => localDoAtivo(a) === selectedLocation);
    }

    return filtered;
  }, [sourceAssets, selectedOrigin, selectedLocation, selectedFloor]);

  const gridData = useMemo(() => {
    if (heatmapMode !== 'GRID' || filteredAssets.length === 0) return [];

    const validAssets = filteredAssets.filter(hasMapCoords);
    if (validAssets.length === 0) return [];

    // Otimização: Binning por coordenadas em vez de interseção de polígonos Turf (O(N) vs O(N*M))
    // 0.0002 graus é aproximadamente 20 metros
    const cellSizeDegrees = 0.0002;
    const bins: Record<string, { count: number, value: number, assets: Asset[], lat: number, lng: number }> = {};

    validAssets.forEach(a => {
      const gps = mapPointOf(a) as { lat: number; lng: number };
      const latBin = Math.floor(gps.lat / cellSizeDegrees) * cellSizeDegrees;
      const lngBin = Math.floor(gps.lng / cellSizeDegrees) * cellSizeDegrees;
      const key = `${latBin.toFixed(6)}|${lngBin.toFixed(6)}`;

      if (!bins[key]) {
        bins[key] = { count: 0, value: 0, assets: [], lat: latBin, lng: lngBin };
      }
      
      const bin = bins[key];
      bin.count++;
      bin.assets.push(a);
      
      const rawVlr = (a as unknown as Record<string, unknown>).vlraquisic;
      const val = typeof rawVlr === 'string' 
        ? parseFloat((rawVlr as string).replace(/[^\d,.-]/g, '').replace(',', '.')) 
        : (Number(rawVlr) || 0);
      bin.value += (val || 0);
    });

    return Object.values(bins).map(bin => ({
      geometry: {
        type: 'Polygon',
        coordinates: [[
          [bin.lng, bin.lat],
          [bin.lng + cellSizeDegrees, bin.lat],
          [bin.lng + cellSizeDegrees, bin.lat + cellSizeDegrees],
          [bin.lng, bin.lat + cellSizeDegrees],
          [bin.lng, bin.lat]
        ]]
      },
      count: bin.count,
      value: bin.value,
      assets: bin.assets
    }));
  }, [filteredAssets, heatmapMode]);

  const geojsonAssets = useMemo(() => {
    // GBR v25: a GPU filtra piso/origem/local, mas só sobre a população do mapa
    // (`participaDoInventario`), a mesma regra dos chips, do perímetro e do
    // resumo. Antes exigia `isConferido` e um inventário com GPS de campo mas
    // sem o carimbo de conferência desenhava uma mancha vazia.
    const features = sourceAssets
      .filter(participaDoInventario)
      .filter(hasMapCoords)
      .map(a => {
        const val = Number(a.vlraquisic) || 0;
        const gps = mapPointOf(a) as { lat: number; lng: number };
        const lat = gps.lat;
        const lng = gps.lng;
        return {
          type: 'Feature',
          geometry: {
            type: 'Point',
            coordinates: [lng, lat]
          },
          properties: {
            id: a.id || a.etiqueta,
            label: a.etiqueta,
            value: val,
            intensity: val > 0 ? Math.log10(val) : 1,
            id_andar: a._id_andar || 0,
            origin: origemDoAtivo(a),
            location: localDoAtivo(a)
          }
        };
      });

    return { type: 'FeatureCollection', features };
  }, [sourceAssets]);

  // Perímetros de Auditoria (Turf.js) Otimizados via Reduce e Cache por Piso
  const geojsonArea = useMemo(() => {
    // Agrupamento Otimizado via Reduce (GBR v25 Pipeline)
    const groups = filteredAssets.reduce((acc, a) => {
      const gps = mapPointOf(a);
      if (!gps) return acc;
      const loc = localDoAtivo(a);
      if (!acc[loc]) acc[loc] = { points: [], totalValue: 0 };
      acc[loc].points.push([gps.lng, gps.lat]);
      acc[loc].totalValue += (Number(a.vlraquisic) || 0);
      return acc;
    }, {} as Record<string, { points: [number, number][], totalValue: number }>);

    const features = Object.entries(groups)
      .filter(([, data]) => data.points.length >= 3)
      .map(([loc, data]) => {
        try {
          const ptFeatures = data.points.map(p => turf.point(p));
          const hull = turf.convex(turf.featureCollection(ptFeatures));
          if (hull) {
            return {
              ...hull,
              properties: {
                location: loc,
                value: data.totalValue,
                id_andar: selectedFloor
              }
            };
          }
        } catch (e) {
          logger.warn(`[Turf] Erro no Convex Hull de ${loc}`, e);
        }
        return null;
      })
      .filter(f => f !== null);

    return { type: 'FeatureCollection', features: features as unknown as maplibregl.GeoJSONFeature[] };
  }, [filteredAssets, selectedFloor]);

  // Chips do endereço: `comGps` é literalmente o número de pontos do perímetro.
  const enderecos = useMemo(
    () =>
      Array.from(resumoPorEndereco.entries())
        .map(([local, dados]) => ({
          local,
          inventariados: dados.inventariados,
          comGps: dados.pontos.length
        }))
        .sort((a, b) => b.comGps - a.comGps || a.local.localeCompare(b.local)),
    [resumoPorEndereco]
  );

  // Inventário todo sem uma única leitura: mostrar o aviso em vez de chips
  // todos desactivados. A pergunta é feita sobre o INVENTÁRIO, não sobre o
  // recorte de origem — `enderecos` já vem filtrado pela origem activa, e usar
  // essa contagem aqui dizia «nenhum com posição gravada» num inventário com
  // 2.644 leituras, só porque a origem escolhida não tinha ativos.
  const leiturasNoInventario = useMemo(() => {
    let participantes = 0;
    let comPonto = 0;
    sourceAssets.forEach(a => {
      if (!participaDoInventario(a)) return;
      participantes += 1;
      if (mapPointOf(a)) comPonto += 1;
    });
    return { participantes, comPonto };
  }, [sourceAssets]);

  const semGpsNoInventario =
    leiturasNoInventario.participantes > 0 && leiturasNoInventario.comPonto === 0;

  // A origem escolhida é que esvaziou os pontos: há GPS no inventário, mas
  // nenhum ativo dessa origem tem leitura. O aviso diz isso, com o nome da
  // origem, em vez de acusar o inventário inteiro.
  const semGpsComOrigemAtiva =
    enderecos.length > 0 &&
    !semGpsNoInventario &&
    enderecos.every(endereco => endereco.comGps === 0);

  // O perímetro é a mesma derivação, recortada ao endereço escolhido: nuvem
  // convexa dos pontos lidos, com folga métrica; círculo quando há menos de 3
  // leituras. É por endereço, não por piso — o perímetro é a pegada do local.
  const geojsonPerimetro = useMemo(() => {
    const features: maplibregl.GeoJSONFeature[] = [];
    resumoPorEndereco.forEach((dados, local) => {
      if (selectedLocation !== 'ALL' && local !== selectedLocation) return;
      const poligono = perimetroDoEndereco(dados.pontos);
      if (!poligono) return;
      features.push({
        type: 'Feature',
        geometry: poligono.geometry,
        properties: {
          location: local,
          area: areaDoPerimetroM2(poligono),
          count: dados.pontos.length,
          value: dados.valorNoPerimetro
        }
      } as unknown as maplibregl.GeoJSONFeature);
    });

    return { type: 'FeatureCollection', features };
  }, [resumoPorEndereco, selectedLocation]);

  const resumoDoPerimetro = useMemo(() => {
    let area = 0;
    let ativosNoPerimetro = 0;
    let inventariados = 0;
    let valor = 0;
    geojsonPerimetro.features.forEach(f => {
      const atributos = (f.properties ?? {}) as Record<string, unknown>;
      area += Number(atributos.area) || 0;
      ativosNoPerimetro += Number(atributos.count) || 0;
      valor += Number(atributos.value) || 0;
      const dados = resumoPorEndereco.get(String(atributos.location ?? ''));
      if (dados) inventariados += dados.inventariados;
    });
    return { area, ativosNoPerimetro, inventariados, valor, enderecos: geojsonPerimetro.features.length };
  }, [geojsonPerimetro, resumoPorEndereco]);

  // ── COLCHA DE RETALHOS — um retalho por localidade ───────────────────────
  // Cada perímetro é um retalho com identidade própria (cor estável) e os três
  // números que o tornam útil: área, contagem e valor. Sai da MESMA derivação
  // do perímetro (`geojsonPerimetro`) — não há contagem paralela que possa
  // divergir do desenho nem do laudo. A área é a pegada DESENHADA (nuvem
  // convexa + folga, ou círculo de contingência); com menos de 3 leituras o
  // retalho é estimado e o ecrã marca-o com `≈`.
  const retalhos = useMemo<RetalhoDoMapa[]>(() => {
    const lista: RetalhoDoMapa[] = [];
    geojsonPerimetro.features.forEach(feature => {
      const atributos = (feature.properties ?? {}) as Record<string, unknown>;
      const local = String(atributos.location ?? '');
      if (!local) return;
      const itens = Number(atributos.count) || 0;
      const dados = resumoPorEndereco.get(local);
      lista.push({
        local,
        area: Number(atributos.area) || 0,
        itens,
        inventariados: dados?.inventariados ?? itens,
        valor: Number(atributos.value) || 0,
        estimado: itens < 3
      });
    });
    return lista.sort((a, b) => b.area - a.area || a.local.localeCompare(b.local));
  }, [geojsonPerimetro, resumoPorEndereco]);

  const retalhoPorLocal = useMemo(
    () => new Map(retalhos.map(retalho => [retalho.local, retalho])),
    [retalhos]
  );

  const coresDosLocais = useMemo(
    () => coresDosRetalhos(retalhos.map(retalho => retalho.local)),
    [retalhos]
  );

  /** Totais da colcha visível — o valor do cartão «Todos os endereços». */
  const resumoDaColchaVisivel = useMemo(() => resumoDaColcha(retalhos), [retalhos]);

  /** Centro de cada retalho (rótulo no mapa), a partir do polígono desenhado. */
  const centroDosRetalhos = useMemo(() => {
    const centros = new Map<string, { lat: number; lng: number }>();
    geojsonPerimetro.features.forEach(feature => {
      const local = String((feature.properties as Record<string, unknown> | null)?.location ?? '');
      if (!local) return;
      try {
        const centro = turf.centroid(feature as unknown as Parameters<typeof turf.centroid>[0]);
        const [lng, lat] = centro.geometry.coordinates;
        if (Number.isFinite(lat) && Number.isFinite(lng)) centros.set(local, { lat, lng });
      } catch {
        /* geometria inválida: o retalho fica sem rótulo, o desenho continua */
      }
    });
    return centros;
  }, [geojsonPerimetro]);

  /** Perímetros com cor e destaque — a fonte que o MapLibre desenha. */
  const perimetroComCores = useMemo(
    () => ({
      type: 'FeatureCollection' as const,
      features: geojsonPerimetro.features.map(feature => {
        const atributos = (feature.properties ?? {}) as Record<string, unknown>;
        const local = String(atributos.location ?? '');
        return {
          ...feature,
          properties: {
            ...atributos,
            cor: coresDosLocais.get(local) ?? PALETA_DA_COLCHA[0],
            selecionado: selectedLocation !== 'ALL' && local === selectedLocation ? 1 : 0,
            estimado: (Number(atributos.count) || 0) < 3 ? 1 : 0
          }
        };
      })
    }),
    [geojsonPerimetro, coresDosLocais, selectedLocation]
  );

  const geojsonGrid = useMemo(() => {
    if (heatmapMode !== 'GRID') return { type: 'FeatureCollection', features: [] };
    const features = gridData.map(cell => ({
      type: 'Feature',
      geometry: cell.geometry,
      properties: {
        count: cell.count,
        value: cell.value
      }
    }));

    return {
      type: 'FeatureCollection',
      features
    };
  }, [gridData, heatmapMode]);



  const renderMapDataRef = useRef<() => void>(() => {});
  useEffect(() => {
    renderMapDataRef.current = renderMapData;
  });

  useEffect(() => {
    if (mapReady) {
      renderMapDataRef.current();
    }
  }, [mapReady, heatmapMode, geojsonAssets, geojsonArea, geojsonGrid, perimetroComCores]);

  // ── RÓTULOS DOS RETALHOS ────────────────────────────────────────────────
  // O estilo do mapa não tem `glyphs`, por isso nada de camadas de símbolo: os
  // rótulos são marcadores HTML (funcionam offline, sem fonte externa e sem
  // depender do canvas). Cada um mostra o nome e os três números do retalho.
  const rotulosRef = useRef<Map<string, maplibregl.Marker>>(new Map());
  useEffect(
    () => () => {
      rotulosRef.current.forEach(marcador => marcador.remove());
      rotulosRef.current.clear();
    },
    []
  );

  useEffect(() => {
    const map = mapInstance.current;
    const Marcador = (maplibregl as unknown as {
      Marker?: new (opcoes: { element: HTMLElement }) => maplibregl.Marker;
    }).Marker;

    const removerTodos = () => {
      rotulosRef.current.forEach(marcador => marcador.remove());
      rotulosRef.current.clear();
    };

    if (!map || !mapReady || heatmapMode !== 'ADDRESS' || !Marcador) {
      removerTodos();
      return;
    }

    // Com muitos endereços os rótulos cobriam o mapa: mostra-se só o escolhido.
    const mostrarTodos = retalhos.length <= 40;
    const vistos = new Set<string>();

    retalhos.forEach(retalho => {
      const centro = centroDosRetalhos.get(retalho.local);
      if (!centro) return;
      if (!mostrarTodos && retalho.local !== selectedLocation) return;
      vistos.add(retalho.local);

      const cor = coresDosLocais.get(retalho.local) ?? PALETA_DA_COLCHA[0];
      let marcador = rotulosRef.current.get(retalho.local);
      if (!marcador) {
        const elemento = document.createElement('div');
        elemento.style.cssText =
          'pointer-events:none;user-select:none;background:rgba(15,23,42,0.88);' +
          `border:1px solid ${cor};border-radius:10px;padding:5px 8px;color:#F8FAFC;` +
          'font:800 10px/1.25 system-ui,-apple-system,sans-serif;max-width:180px;' +
          'box-shadow:0 6px 18px rgba(0,0,0,0.35);';
        marcador = new Marcador({ element: elemento })
          .setLngLat([centro.lng, centro.lat])
          .addTo(map);
        rotulosRef.current.set(retalho.local, marcador);
      }

      const elemento = marcador.getElement();
      elemento.style.borderColor = cor;
      // Conteúdo montado por nós com `textContent`: nada de HTML de dados.
      elemento.textContent = '';
      const nome = document.createElement('div');
      nome.textContent = retalho.local;
      nome.style.cssText =
        'max-width:164px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;' +
        'text-transform:uppercase;letter-spacing:0.06em;';
      const numeros = document.createElement('div');
      numeros.textContent = `${areaDoRetalho(retalho)} · ${rotuloDoRetalho(retalho)}`;
      numeros.style.cssText = `margin-top:2px;font-weight:700;color:${cor};`;
      elemento.append(nome, numeros);
      marcador.setLngLat([centro.lng, centro.lat]);
    });

    rotulosRef.current.forEach((marcador, local) => {
      if (vistos.has(local)) return;
      marcador.remove();
      rotulosRef.current.delete(local);
    });
  }, [mapReady, heatmapMode, retalhos, centroDosRetalhos, coresDosLocais, selectedLocation]);

  // Enquadrar o perímetro do endereço escolhido (ou todos, em «TODOS»).
  const enquadramentoRef = useRef('');
  useEffect(() => {
    const map = mapInstance.current;
    if (!mapReady || !map || heatmapMode !== 'ADDRESS') return;
    const features = geojsonPerimetro.features;
    if (features.length === 0) return;

    const chave = `${selectedLocation}|${features.length}|${sourceAssets.length}`;
    if (enquadramentoRef.current === chave) return;

    let minLng = Infinity;
    let minLat = Infinity;
    let maxLng = -Infinity;
    let maxLat = -Infinity;
    features.forEach(f => {
      const anel = (f.geometry as unknown as { coordinates?: number[][][] }).coordinates?.[0] ?? [];
      anel.forEach(([lng, lat]) => {
        if (!Number.isFinite(lng) || !Number.isFinite(lat)) return;
        minLng = Math.min(minLng, lng);
        minLat = Math.min(minLat, lat);
        maxLng = Math.max(maxLng, lng);
        maxLat = Math.max(maxLat, lat);
      });
    });
    if (![minLng, minLat, maxLng, maxLat].every(Number.isFinite)) return;

    try {
      map.fitBounds(
        [[minLng, minLat], [maxLng, maxLat]],
        { padding: { top: 160, bottom: 160, left: 60, right: 60 }, maxZoom: 19, duration: 700 }
      );
      enquadramentoRef.current = chave;
    } catch (err) {
      logger.warn('>>> [MAP] Falha ao enquadrar o perímetro do endereço:', err);
    }
  }, [mapReady, heatmapMode, selectedLocation, geojsonPerimetro, sourceAssets]);

  const renderMapData = () => {
    if (!mapInstance.current || !mapReady) return;
    const map = mapInstance.current;

    try {
      // 1. Gerenciar Fontes (Sources)
      if (map.getSource('assets-source')) {
        (map.getSource('assets-source') as maplibregl.GeoJSONSource).setData(geojsonAssets as unknown as maplibregl.GeoJSONSourceSpecification['data']);
      } else {
        map.addSource('assets-source', { type: 'geojson', data: geojsonAssets as unknown as maplibregl.GeoJSONSourceSpecification['data'] });
      }

      if (map.getSource('area-source')) {
        (map.getSource('area-source') as maplibregl.GeoJSONSource).setData(geojsonArea as unknown as maplibregl.GeoJSONSourceSpecification['data']);
      } else {
        map.addSource('area-source', { type: 'geojson', data: geojsonArea as unknown as maplibregl.GeoJSONSourceSpecification['data'] });
      }

      if (map.getSource('grid-source')) {
        (map.getSource('grid-source') as maplibregl.GeoJSONSource).setData(geojsonGrid as unknown as maplibregl.GeoJSONSourceSpecification['data']);
      } else {
        map.addSource('grid-source', { type: 'geojson', data: geojsonGrid as unknown as maplibregl.GeoJSONSourceSpecification['data'] });
      }

      // Perímetro do endereço: polígono por local (nuvem convexa + folga).
      // A fonte leva já a cor de cada retalho e o destaque do escolhido.
      if (map.getSource('perimeter-source')) {
        (map.getSource('perimeter-source') as maplibregl.GeoJSONSource).setData(perimetroComCores as unknown as maplibregl.GeoJSONSourceSpecification['data']);
      } else {
        map.addSource('perimeter-source', { type: 'geojson', data: perimetroComCores as unknown as maplibregl.GeoJSONSourceSpecification['data'] });
      }

      // 2. Gerenciar Camada de Perímetros (Retalhos de Auditoria - BASE)
      // Visível se houver dados de área, independente do modo, para coexistência conforme solicitado
      if (!map.getLayer('area-layer')) {
        map.addLayer({
          id: 'area-layer',
          type: 'fill',
          source: 'area-source',
          paint: {
            'fill-color': '#3b82f6',
            'fill-opacity': 0.3,
            'fill-outline-color': '#3b82f6'
          }
        });
      }
      map.setLayoutProperty(
        'area-layer',
        'visibility',
        heatmapMode !== 'ADDRESS' && geojsonArea.features.length > 0 ? 'visible' : 'none'
      );

      // 2-B. Contorno e preenchimento do perímetro do endereço.
      if (!map.getLayer('perimeter-fill')) {
        map.addLayer({
          id: 'perimeter-fill',
          type: 'fill',
          source: 'perimeter-source',
          paint: {
            'fill-color': '#22d3ee',
            'fill-opacity': 0.1
          }
        });
      }
      if (!map.getLayer('perimeter-line')) {
        map.addLayer({
          id: 'perimeter-line',
          type: 'line',
          source: 'perimeter-source',
          paint: {
            'line-color': '#22d3ee',
            'line-width': 2,
            'line-dasharray': [2, 1.5]
          }
        });
      }
      // COLCHA: cada retalho com a sua cor; o escolhido sobe de opacidade e de
      // espessura, os estimados (< 3 leituras) ficam mais finos. Estas
      // propriedades são reaplicadas em cada render, porque o layer é criado
      // uma só vez e a cor vem do feature — não é o ciano fixo de antes.
      const corDoRetalho = ['get', 'cor'] as unknown as maplibregl.ExpressionSpecification;
      map.setPaintProperty('perimeter-fill', 'fill-color', corDoRetalho);
      map.setPaintProperty(
        'perimeter-fill',
        'fill-opacity',
        ['case', ['==', ['get', 'selecionado'], 1], 0.28, 0.16] as unknown as maplibregl.ExpressionSpecification
      );
      map.setPaintProperty('perimeter-line', 'line-color', corDoRetalho);
      map.setPaintProperty(
        'perimeter-line',
        'line-width',
        [
          'case',
          ['==', ['get', 'selecionado'], 1],
          3,
          ['==', ['get', 'estimado'], 1],
          1.5,
          2
        ] as unknown as maplibregl.ExpressionSpecification
      );

      const perimetroVisivel =
        heatmapMode === 'ADDRESS' && geojsonPerimetro.features.length > 0 ? 'visible' : 'none';
      map.setLayoutProperty('perimeter-fill', 'visibility', perimetroVisivel);
      map.setLayoutProperty('perimeter-line', 'visibility', perimetroVisivel);

      // 3. Gerenciar Camadas de Calor / Grade (SOBREPOSIÇÃO)
      const overlayLayers = ['heatmap-layer', 'grid-layer'];
      overlayLayers.forEach(lyr => {
        if (map.getLayer(lyr)) map.setLayoutProperty(lyr, 'visibility', 'none');
      });

      if (heatmapMode === 'DENSITY' || heatmapMode === 'VALUE' || heatmapMode === 'ADDRESS') {
        // O perímetro do endereço é a pegada do local: não se recorta por piso.
        const gpuFilter = [
          'all',
          ...(heatmapMode === 'ADDRESS' ? [] : [['==', ['get', 'id_andar'], selectedFloor]]),
          selectedOrigin !== 'ALL' ? ['==', ['get', 'origin'], selectedOrigin] : true,
          selectedLocation !== 'ALL' ? ['==', ['get', 'location'], selectedLocation] : true
        ] as unknown as maplibregl.FilterSpecification;

        if (!map.getLayer('heatmap-layer')) {
          map.addLayer({
            id: 'heatmap-layer',
            type: 'heatmap',
            source: 'assets-source',
            // O calor continua a desenhar-se em qualquer zoom (antes parava no
            // 15 e a mancha desaparecia exactamente no zoom de rua).
            maxzoom: CALOR_DO_MAPA.maxzoom,
            filter: gpuFilter,
            paint: {
              'heatmap-weight': heatmapMode === 'VALUE' ? ['get', 'intensity'] : 1,
              'heatmap-intensity': ['interpolate', ['linear'], ['zoom'], 0, 1, 15, 3],
              'heatmap-color': CALOR_DO_MAPA.cor as unknown as maplibregl.ExpressionSpecification,
              'heatmap-radius': CALOR_DO_MAPA.raio as unknown as maplibregl.ExpressionSpecification,
              'heatmap-opacity': CALOR_DO_MAPA.opacidade as unknown as maplibregl.ExpressionSpecification
            }
          });
        } else {
          map.setPaintProperty('heatmap-layer', 'heatmap-weight', heatmapMode === 'VALUE' ? ['get', 'intensity'] : 1);
          map.setFilter('heatmap-layer', gpuFilter);
          map.setLayoutProperty('heatmap-layer', 'visibility', 'visible');
          map.moveLayer('heatmap-layer');
        }

        // Reaplica os valores por zoom mesmo quando o layer já existia: é isto
        // que tira o corte do 15 a quem já abriu o mapa nesta sessão.
        map.setPaintProperty(
          'heatmap-layer',
          'heatmap-color',
          CALOR_DO_MAPA.cor as unknown as maplibregl.ExpressionSpecification
        );
        map.setPaintProperty(
          'heatmap-layer',
          'heatmap-radius',
          CALOR_DO_MAPA.raio as unknown as maplibregl.ExpressionSpecification
        );
        map.setPaintProperty(
          'heatmap-layer',
          'heatmap-opacity',
          CALOR_DO_MAPA.opacidade as unknown as maplibregl.ExpressionSpecification
        );
        if (typeof map.setLayerZoomRange === 'function') {
          map.setLayerZoomRange('heatmap-layer', 0, CALOR_DO_MAPA.maxzoom);
        }
      } else if (heatmapMode === 'GRID') {
        const gpuFilter: maplibregl.FilterSpecification = [
          'all',
          ['==', ['get', 'id_andar'], selectedFloor]
        ] as maplibregl.FilterSpecification;

        if (!map.getLayer('grid-layer')) {
          const maxCount = gridData.length > 0 ? Math.max(1, ...gridData.map(c => c.count)) : 1;
          map.addLayer({
            id: 'grid-layer',
            type: 'fill',
            source: 'grid-source',
            filter: gpuFilter,
            paint: {
              'fill-color': [
                'interpolate',
                ['linear'],
                ['get', 'count'],
                0, '#ffffb2',
                maxCount * 0.25, '#fecc5c',
                maxCount * 0.5, '#fd8d3c',
                maxCount * 0.75, '#f03b20',
                maxCount, '#bd0026'
              ],
              'fill-opacity': 0.6,
              'fill-outline-color': '#ffffff'
            }
          });
        } else {
          map.setFilter('grid-layer', ['==', ['get', 'id_andar'], selectedFloor]);
          map.setLayoutProperty('grid-layer', 'visibility', 'visible');
          map.moveLayer('grid-layer');
        }
      }
    } catch (err) {
      logger.warn('>>> [MAP] Erro ao renderizar dados no MapLibre:', err);
    }
  };

  // Contagem de filtros ativos
  const activeFiltersCount = useMemo(() => {
    let count = 0;
    if (selectedOrigin !== 'ALL') count++;
    if (selectedLocation !== 'ALL') count++;
    return count;
  }, [selectedOrigin, selectedLocation]);

  // Localidades do filtro: AGRUPADAS POR FILIAL, na chave do mapa
  // (`localDoAtivo`) e com a contagem que o perímetro vai usar.
  //
  // Antes a lista saía de `_localMaster || endereco` sem filial: num inventário
  // em que o endereço não veio preenchido a lista ficava vazia e o select só
  // mostrava «TODAS AS LOCALIDADES» — sem forma de escolher a filial.
  const locaisPorFilial = useMemo(() => {
    const filialDoLocal = new Map<string, string>();
    sourceAssets.forEach(a => {
      if (!participaDoInventario(a)) return;
      const local = localDoAtivo(a);
      if (filialDoLocal.has(local)) return;
      const nome = String(a.filial || filial || '').trim();
      if (nome) filialDoLocal.set(local, nome);
    });

    const grupos = new Map<string, { local: string; inventariados: number; comGps: number }[]>();
    resumoPorEndereco.forEach((dados, local) => {
      const grupo = filialDoLocal.get(local) || 'SEM FILIAL';
      const lista = grupos.get(grupo) ?? [];
      lista.push({ local, inventariados: dados.inventariados, comGps: dados.pontos.length });
      grupos.set(grupo, lista);
    });

    return Array.from(grupos.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([grupo, locais]) => ({
        filial: grupo,
        locais: locais.sort((x, y) => y.comGps - x.comGps || x.local.localeCompare(y.local))
      }));
  }, [sourceAssets, resumoPorEndereco, filial]);

  // Contagem REAL por origem entre os conferidos. Os números nas etiquetas
  // (200/400/600) eram códigos de movimento do ERP e liam-se como quantidade de
  // ativos; o 800 (automação de impairment) não tinha opção nenhuma.
  const origensContadas = useMemo(() => {
    const contagem = new Map<string, number>();
    sourceAssets.forEach(a => {
      if (!participaDoInventario(a)) return;
      const chave = origemDoAtivo(a);
      contagem.set(chave, (contagem.get(chave) ?? 0) + 1);
    });
    return contagem;
  }, [sourceAssets]);

  // Quantos ativos o mapa recebeu, quantos estão conferidos e quantos desses têm
  // ponto — o «0» do filtro sem esta linha não dizia se era falta de dados ou
  // falta de conferências.
  const totalConferidos = useMemo(
    () => Array.from(origensContadas.values()).reduce((soma, n) => soma + n, 0),
    [origensContadas]
  );

  const conferidosComGps = useMemo(() => {
    let total = 0;
    sourceAssets.forEach(a => {
      if (participaDoInventario(a) && hasMapCoords(a)) total += 1;
    });
    return total;
  }, [sourceAssets]);

  const originOptions = useMemo(() => {
    const total = totalConferidos;
    const linha = (rotulo: string, codigo: string, valor: FiltroDeOrigem) => ({
      label: `${rotulo} · ${codigo}`,
      value: valor,
      quantidade: origensContadas.get(String(valor)) ?? 0
    });

    return [
      { label: 'TODAS AS ORIGENS', value: 'ALL' as FiltroDeOrigem, quantidade: total },
      linha('INVENTÁRIO', '200', TransactionOrigin.INVENTORY),
      linha('ETIQUETAR', '400', TransactionOrigin.LABELING),
      linha('CONCILIAÇÃO', '600', TransactionOrigin.ACCOUNT_RECONCILIATION),
      linha('IMPAIRMENT', '800', TransactionOrigin.IMPAIRMENT_AUTOMATION),
      ...(origensContadas.get(ORIGEM_SEM_REGISTO)
        ? [linha('SEM ORIGEM', '—', ORIGEM_SEM_REGISTO)]
        : [])
    ];
  }, [origensContadas, totalConferidos]);

  // Lista de andares únicos presentes nos ativos
  const availableFloors = useMemo(() => {
    const floors = new Set<number>();
    sourceAssets.forEach(a => {
      if (a._id_andar !== undefined) {
        floors.add(a._id_andar);
      } else {
        floors.add(0); // Padrão Térreo
      }
    });
    return Array.from(floors).sort((a, b) => b - a); // Ordem decrescente (topo para base)
  }, [sourceAssets]);



  const [isOffline, setIsOffline] = useState(!navigator.onLine);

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



  const totalValue = useMemo(() => {
    return filteredAssets.reduce((acc, a) => {
      const rawVlr = (a as unknown as Record<string, unknown>).vlraquisic;
      const val = typeof rawVlr === 'string' 
        ? parseFloat((rawVlr as string).replace(/[^\d,.-]/g, '').replace(',', '.')) 
        : (Number(rawVlr) || 0);
      return acc + (val || 0);
    }, 0);
  }, [filteredAssets]);

  const initialCenter = useMemo(() => {
    const validPoints = filteredAssets.map(a => mapPointOf(a)).filter(Boolean) as Array<{ lat: number; lng: number }>;
    if (validPoints.length === 0) return [-23.5505, -46.6333] as [number, number];
    const sumLat = validPoints.reduce((acc, p) => acc + p.lat, 0);
    const sumLng = validPoints.reduce((acc, p) => acc + p.lng, 0);
    return [sumLat / validPoints.length, sumLng / validPoints.length] as [number, number];
  }, [filteredAssets]);

  /**
   * Laudo do endereço em PNG: perímetro + calor + resumo, para anexar ao
   * relatório. Desenhado a partir do GeoJSON do mapa, não das tiles do OSM —
   * sai igual com o aparelho offline e sem risco de canvas contaminado.
   */
  const descarregarLaudo = async () => {
    if (isExporting) return;
    const features = geojsonPerimetro.features;
    if (features.length === 0) return;

    setIsExporting(true);
    try {
      const canvas = document.createElement('canvas');
      canvas.width = LAUDO.largura;
      canvas.height = LAUDO.altura;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas 2D indisponível');

      const agora = new Date();
      // O nome do laudo segue o que a imagem mostra: se o filtro esvaziou o
      // endereço escolhido, é o laudo de «Todos os endereços».
      const locaisDesenhados = features.map(feature =>
        String((feature.properties as Record<string, unknown> | null)?.location ?? '')
      );
      const localDoLaudo = enderecoDoLaudo(selectedLocation, locaisDesenhados);
      const recortado = localDoLaudo !== 'Todos os endereços';
      const resumo = resumoDoPerimetro;
      const doEndereco = recortado ? resumoPorEndereco.get(localDoLaudo) ?? null : null;

      ctx.fillStyle = '#0F172A';
      ctx.fillRect(0, 0, LAUDO.largura, LAUDO.altura);
      ctx.fillStyle = '#22D3EE';
      ctx.fillRect(0, 0, LAUDO.largura, 8);

      ctx.fillStyle = '#94A3B8';
      ctx.font = '700 18px system-ui, -apple-system, sans-serif';
      ctx.fillText('LAUDO DE INVENTÁRIO · COLCHA DE RETALHOS', LAUDO.margem, 78);

      ctx.fillStyle = '#F8FAFC';
      ctx.font = '800 46px system-ui, -apple-system, sans-serif';
      ctx.fillText(
        truncarNoCanvas(ctx, localDoLaudo, LAUDO.largura - LAUDO.margem * 2 - 240),
        LAUDO.margem,
        140
      );

      ctx.fillStyle = '#94A3B8';
      ctx.font = '500 20px system-ui, -apple-system, sans-serif';
      ctx.fillText(
        `${agora.toLocaleDateString('pt-BR')} · ${agora.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })} · ${APP_VERSION_LABEL}`,
        LAUDO.margem,
        178
      );
      ctx.textAlign = 'right';
      ctx.fillText(
        `${retalhos.length} ${retalhos.length === 1 ? 'retalho' : 'retalhos'} na colcha`,
        LAUDO.largura - LAUDO.margem,
        178
      );
      ctx.textAlign = 'left';

      const areaMapa = {
        x: LAUDO.margem,
        y: 214,
        largura: LAUDO.largura - LAUDO.margem * 2,
        altura: 630
      };
      ctx.fillStyle = '#101B2D';
      retanguloArredondado(ctx, areaMapa.x, areaMapa.y, areaMapa.largura, areaMapa.altura, 24);
      ctx.fill();
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
      ctx.lineWidth = 2;
      ctx.stroke();

      const anelDoFeature = (feature: maplibregl.GeoJSONFeature): number[][] =>
        (feature.geometry as unknown as { coordinates?: number[][][] }).coordinates?.[0] ?? [];

      const pontosDoPerimetro: PontoDoMapa[] = [];
      features.forEach(feature => {
        anelDoFeature(feature).forEach(([lng, lat]) => {
          if (Number.isFinite(lat) && Number.isFinite(lng)) pontosDoPerimetro.push({ lat, lng });
        });
      });

      const pontosDosAtivos: PontoDoMapa[] = [];
      resumoPorEndereco.forEach((dados, local) => {
        if (recortado && local !== localDoLaudo) return;
        dados.pontos.forEach(ponto => pontosDosAtivos.push(ponto));
      });

      const enquadramento = enquadramentoDosPontos(
        [...pontosDoPerimetro, ...pontosDosAtivos],
        areaMapa,
        { margemPx: 56, vaoMinimoM: 80 }
      );

      if (enquadramento) {
        ctx.save();
        retanguloArredondado(ctx, areaMapa.x, areaMapa.y, areaMapa.largura, areaMapa.altura, 24);
        ctx.clip();

        // Calor: um gradiente aditivo por ativo conferido com GPS; a
        // sobreposição é a densidade, a mesma leitura do heatmap da vista.
        const raioCalor = Math.max(26, Math.min(64, 1200 / Math.max(1, pontosDosAtivos.length)));
        ctx.globalCompositeOperation = 'lighter';
        pontosDosAtivos.forEach(ponto => {
          const p = enquadramento.projetar(ponto);
          const gradiente = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, raioCalor);
          // Mesma rampa do mapa (vermelho no centro → azul transparente na borda).
          gradiente.addColorStop(0, 'rgba(178, 24, 43, 0.50)');
          gradiente.addColorStop(0.35, 'rgba(239, 138, 98, 0.30)');
          gradiente.addColorStop(0.7, 'rgba(253, 219, 199, 0.16)');
          gradiente.addColorStop(1, 'rgba(33, 102, 172, 0)');
          ctx.fillStyle = gradiente;
          ctx.beginPath();
          ctx.arc(p.x, p.y, raioCalor, 0, Math.PI * 2);
          ctx.fill();
        });
        ctx.globalCompositeOperation = 'source-over';

        features.forEach(feature => {
          const anel = anelDoFeature(feature);
          if (anel.length < 3) return;

          ctx.beginPath();
          anel.forEach(([lng, lat], indice) => {
            const p = enquadramento.projetar({ lat, lng });
            if (indice === 0) ctx.moveTo(p.x, p.y);
            else ctx.lineTo(p.x, p.y);
          });
          ctx.closePath();

          const rotulo = String((feature.properties as Record<string, unknown> | null)?.location ?? '');
          const retalho = retalhoPorLocal.get(rotulo);
          const cor = coresDosLocais.get(rotulo) ?? PALETA_DA_COLCHA[0];
          const destacado = recortado && rotulo === localDoLaudo;

          // O retalho é da cor dele — a mesma do ecrã e do cartão.
          ctx.fillStyle = cor;
          ctx.globalAlpha = destacado ? 0.16 : 0.10;
          ctx.fill();
          ctx.globalAlpha = 1;
          ctx.strokeStyle = cor;
          ctx.lineWidth = destacado ? 4 : 2.5;
          ctx.stroke();

          if (rotulo) {
            const centro = enquadramento.projetar({
              lat: anel.reduce((soma, [, lat]) => soma + lat, 0) / anel.length,
              lng: anel.reduce((soma, [lng]) => soma + lng, 0) / anel.length
            });
            ctx.textAlign = 'center';
            ctx.font = '800 15px system-ui, -apple-system, sans-serif';
            ctx.fillStyle = cor;
            ctx.fillText(truncarNoCanvas(ctx, rotulo, 260), centro.x, centro.y - (retalho ? 6 : 0));
            if (retalho) {
              ctx.font = '600 13px system-ui, -apple-system, sans-serif';
              ctx.fillStyle = 'rgba(248, 250, 252, 0.85)';
              ctx.fillText(
                truncarNoCanvas(ctx, `${areaDoRetalho(retalho)} · ${rotuloDoRetalho(retalho)}`, 300),
                centro.x,
                centro.y + 12
              );
            }
            ctx.textAlign = 'left';
          }
        });

        ctx.fillStyle = 'rgba(248, 250, 252, 0.92)';
        pontosDosAtivos.forEach(ponto => {
          const p = enquadramento.projetar(ponto);
          ctx.beginPath();
          ctx.arc(p.x, p.y, 3.2, 0, Math.PI * 2);
          ctx.fill();
        });

        const barra = comprimentoDaEscala(enquadramento.metrosPorPixel, 180);
        const baseX = areaMapa.x + 32;
        const baseY = areaMapa.y + areaMapa.altura - 30;
        ctx.strokeStyle = 'rgba(248, 250, 252, 0.75)';
        ctx.fillStyle = 'rgba(248, 250, 252, 0.75)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(baseX, baseY);
        ctx.lineTo(baseX + barra.pixels, baseY);
        ctx.moveTo(baseX, baseY - 6);
        ctx.lineTo(baseX, baseY + 6);
        ctx.moveTo(baseX + barra.pixels, baseY - 6);
        ctx.lineTo(baseX + barra.pixels, baseY + 6);
        ctx.stroke();
        ctx.font = '600 14px system-ui, -apple-system, sans-serif';
        ctx.fillText(`${barra.metros} m`, baseX, baseY - 14);

        ctx.restore();
      } else {
        ctx.fillStyle = '#94A3B8';
        ctx.font = '600 20px system-ui, -apple-system, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(
          'Sem posições GPS para desenhar o perímetro',
          areaMapa.x + areaMapa.largura / 2,
          areaMapa.y + areaMapa.altura / 2
        );
        ctx.textAlign = 'left';
      }

      const cartoes = [
        { rotulo: 'ATIVOS NO PERÍMETRO', valor: String(resumo.ativosNoPerimetro) },
        {
          rotulo: 'INVENTARIADOS NO ENDEREÇO',
          valor: String(doEndereco ? doEndereco.inventariados : resumo.inventariados)
        },
        {
          rotulo: 'ÁREA DA COLCHA',
          // Soma dos retalhos desenhados; `≈` quando algum é de contingência.
          valor: `${resumoDaColchaVisivel.estimados > 0 ? '≈' : ''}${formatarArea(resumoDaColchaVisivel.area)}`
        },
        { rotulo: 'VALOR INVENTARIADO', valor: formatarMoeda(resumo.valor) }
      ];
      const espaco = 20;
      const larguraCartao =
        (LAUDO.largura - LAUDO.margem * 2 - espaco * (cartoes.length - 1)) / cartoes.length;
      const yCartoes = areaMapa.y + areaMapa.altura + 40;
      const alturaCartao = 132;
      cartoes.forEach((cartao, indice) => {
        const x = LAUDO.margem + indice * (larguraCartao + espaco);
        ctx.fillStyle = '#16233A';
        retanguloArredondado(ctx, x, yCartoes, larguraCartao, alturaCartao, 20);
        ctx.fill();
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.18)';
        ctx.lineWidth = 1.5;
        ctx.stroke();

        ctx.fillStyle = '#64748B';
        ctx.font = '700 13px system-ui, -apple-system, sans-serif';
        ctx.fillText(truncarNoCanvas(ctx, cartao.rotulo, larguraCartao - 40), x + 20, yCartoes + 44);

        ctx.fillStyle = indice === 3 ? '#60A5FA' : '#F8FAFC';
        ctx.font = '800 30px system-ui, -apple-system, sans-serif';
        ctx.fillText(truncarNoCanvas(ctx, cartao.valor, larguraCartao - 40), x + 20, yCartoes + 94);
      });

      // A colcha ao pé da imagem: cada retalho com área, contagem e valor.
      if (retalhos.length > 0) {
        const visiveis = retalhos.slice(0, 6);
        const porColuna = Math.ceil(visiveis.length / 2);
        const colunas = [LAUDO.margem, LAUDO.largura / 2 + 10];
        const larguraColuna = (LAUDO.largura - LAUDO.margem * 2) / 2 - 24;
        visiveis.forEach((retalho, indice) => {
          const linha = indice % porColuna;
          const coluna = Math.floor(indice / porColuna);
          const x = colunas[coluna] ?? LAUDO.margem;
          const y = 1044 + linha * 22;
          const cor = coresDosLocais.get(retalho.local) ?? PALETA_DA_COLCHA[0];
          ctx.fillStyle = cor;
          ctx.beginPath();
          ctx.arc(x + 4, y - 4, 4, 0, Math.PI * 2);
          ctx.fill();
          ctx.font = '600 13px system-ui, -apple-system, sans-serif';
          ctx.fillStyle = '#CBD5E1';
          ctx.fillText(
            truncarNoCanvas(
              ctx,
              `${retalho.local} — ${areaDoRetalho(retalho)} · ${rotuloDoRetalho(retalho)}`,
              larguraColuna
            ),
            x + 16,
            y
          );
        });
        if (retalhos.length > visiveis.length) {
          ctx.fillStyle = '#64748B';
          ctx.font = '700 12px system-ui, -apple-system, sans-serif';
          ctx.fillText(
            `+${retalhos.length - visiveis.length} outros retalhos`,
            colunas[1],
            1044 + porColuna * 22
          );
        }
      }

      const foraDoPerimetro = doEndereco
        ? Math.max(0, doEndereco.inventariados - resumo.ativosNoPerimetro)
        : 0;
      ctx.fillStyle = '#64748B';
      ctx.font = '500 15px system-ui, -apple-system, sans-serif';
      ctx.fillText(
        truncarNoCanvas(
          ctx,
          'Colcha: um retalho por endereço (nuvem convexa + folga de 10 m; círculo de 12 m com menos de 3 leituras, marcado ≈). Calor = densidade dos ativos inventariados.',
          LAUDO.largura - LAUDO.margem * 2
        ),
        LAUDO.margem,
        LAUDO.altura - 58
      );
      ctx.fillText(
        foraDoPerimetro > 0
          ? `${foraDoPerimetro} conferido(s) deste endereço ficaram fora do perímetro (sem GPS ou excluídos pelos filtros activos).`
          : 'Todos os conferidos do endereço entram no perímetro com os filtros activos.',
        LAUDO.margem,
        LAUDO.altura - 32
      );

      const nomeDoFicheiro = nomeDoFicheiroDoLaudo(localDoLaudo, agora);
      const dataUrl = canvas.toDataURL('image/png');
      const destino = await gravarLaudoPng(dataUrl, nomeDoFicheiro);
      setIsExporting(false);

      if (destino === 'nativo') {
        avisarLaudo(`Laudo gravado em Documentos/${PASTA_DO_LAUDO}`);
      } else if (destino === 'web') {
        avisarLaudo('Laudo descarregado');
      } else {
        avisarLaudo('Não foi possível gravar o laudo', true);
      }
    } catch (err) {
      setIsExporting(false);
      avisarLaudo('Falha ao gerar o laudo', true);
      logger.error('>>> [MAP] Falha ao gerar o laudo do endereço:', err);
    }
  };

  // GUARDA DE FILIAL (item 6): o mapa nunca abre com filial errada, vazia ou
  // desconhecida em silêncio. Sem filial — ou com filial fora da lista de
  // conhecidas (deep-link `#/map`, Dashboard sem contexto, sessão com unidade
  // obsoleta) — mostra o aviso e devolve ao contrato pelo Voltar, que sem
  // histórico ancora no CONTRATO DE TRABALHO (`historicoAposVoltar`). Os
  // efeitos acima ficam inertes: sem `mapRef` o mapa nem inicializa.
  const filialDesconhecida =
    !!filial &&
    (filiaisConhecidas ?? []).length > 0 &&
    !(filiaisConhecidas ?? []).some((c) => normalizeKey(c) === normalizeKey(filial));
  if (!filial || filialDesconhecida) {
    return (
      <div className="flex flex-col items-center justify-center h-[100dvh] bg-[#0F172A] px-8 text-center font-sans text-white">
        <div className="w-16 h-16 rounded-2xl bg-white/10 border border-white/10 flex items-center justify-center mb-5">
          <MapIcon size={26} className="text-cyan-300" />
        </div>
        <p className="text-[11px] font-black uppercase tracking-widest">
          {filialDesconhecida ? 'Filial desconhecida' : 'Mapa sem filial'}
        </p>
        <p className="mt-2 text-[11px] font-medium text-white/60 leading-relaxed max-w-[280px]">
          {filialDesconhecida
            ? `A filial "${filial}" não existe nesta base. Volte e escolha outra no contrato para ver o perímetro, o calor e o laudo.`
            : 'O mapa de calor abre sempre com a filial do contrato de trabalho. Volte e escolha a filial para ver o perímetro, o calor e o laudo.'}
        </p>
        <button
          onClick={onBack}
          className="mt-6 px-6 py-3 rounded-2xl bg-[#22D3EE] text-[#0F172A] text-[10px] font-black uppercase tracking-widest active:scale-95 transition-all"
        >
          Voltar ao contrato
        </button>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-[100dvh] bg-[#0F172A] overflow-hidden relative font-sans text-white">
      {/* Mapa Fullscreen Container */}
      <div className="absolute inset-0 z-0">
        <div 
          ref={mapRef} 
          id="gbr-asset-map" 
          className="w-full h-full"
        />
        {!mapReady ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-slate-950 p-12 text-center">
            <div className="w-20 h-20 bg-slate-900 rounded-[2.5rem] flex items-center justify-center border border-slate-800 mb-6 animate-pulse">
              <Loader2 className="text-blue-500 animate-spin" size={32} />
            </div>
            <h2 className="text-white text-xs font-black uppercase tracking-[0.2em] mb-3">Motor Nativo</h2>
            <p className="text-[10px] font-bold text-ink-muted uppercase tracking-tight leading-relaxed max-w-[240px]">
              Carregando Ambiente Cartográfico MapLibre GPU...
            </p>
          </div>
        ) : isDexieLoading && sourceAssets.length === 0 ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-slate-950/80 backdrop-blur-sm p-12 text-center z-10">
            <div className="w-16 h-16 bg-slate-800 rounded-2xl flex items-center justify-center border border-slate-700 mb-5 animate-pulse">
              <Loader2 className="text-blue-400 animate-spin" size={28} />
            </div>
            <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest max-w-[220px] leading-relaxed">
              Carregando ativos do banco local...
            </p>
          </div>
        ) : null}
      </div>

      {/* Seletor de Andar Flutuante (Vertical) */}
      <div className="absolute right-6 top-1/2 -translate-y-1/2 z-[1001] flex flex-col space-y-2 pointer-events-auto">
        {availableFloors.map(floor => (
          <button
            key={floor}
            onClick={() => setSelectedFloor(floor)}
            className={`w-10 h-10 rounded-xl font-bold text-[10px] shadow-2xl border transition-all ${
              selectedFloor === floor
                ? 'bg-[#3B82F6] text-white border-[#3B82F6] scale-110'
                : 'bg-white/10 backdrop-blur-md text-white/40 border-white/10 hover:bg-white/20'
            }`}
          >
            {floor === 0 ? 'T' : `${floor}º`}
          </button>
        ))}
        <div className="h-4" /> {/* Spacer */}
        <div className="text-[8px] font-black text-white/30 uppercase text-center rotate-90 origin-center whitespace-nowrap">
          Nível Vertical
        </div>
      </div>

      {/* Banner de Orientação Offline */}
      <AnimatePresence>
        {isOffline && (
          <motion.div 
            initial={{ y: -50, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: -50, opacity: 0 }}
            className="absolute top-24 left-1/2 -translate-x-1/2 z-[1002] w-[90%] max-w-md"
          >
            <div className="bg-amber-500/90 backdrop-blur-md border border-amber-400 p-3 rounded-2xl shadow-2xl flex items-center space-x-3 text-white">
              <div className="w-8 h-8 bg-white/20 rounded-xl flex items-center justify-center shrink-0">
                <WifiOff size={16} className="text-white" />
              </div>
              <p className="text-[9px] font-black uppercase tracking-tight leading-tight">
                Ambiente Offline: O mapa visual está indisponível, mas o GPS Nativo continua operacional. Sua auditoria está protegida localmente.
              </p>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Header & Navegação (Stripe Style) */}
      <div className="absolute top-0 left-0 right-0 z-[1001] px-6 pt-6 pb-6 bg-gradient-to-b from-[#0F172A]/80 to-transparent pointer-events-none">
        <div className="flex items-center justify-between pointer-events-auto">
          <div className="flex items-center space-x-4">
            <button 
              onClick={onBack}
              className="w-10 h-10 bg-white/10 backdrop-blur-md rounded-xl flex items-center justify-center text-white border border-white/10 active:scale-90 transition-all shadow-lg"
            >
              <ArrowLeft size={18} strokeWidth={2} />
            </button>
            <div className="flex flex-col">
              <h1 className="text-sm font-medium text-white/90 tracking-tight">Auditoria</h1>
              <div className="flex items-center space-x-2">
                <div className="flex items-center space-x-1 bg-emerald-500/20 px-2 py-0.5 rounded-full border border-emerald-500/30">
                  <ShieldCheck size={10} className="text-emerald-400" />
                  <span className="text-[8px] font-bold text-emerald-400 uppercase tracking-widest">Safe</span>
                </div>
                {readOnly && (
                  <div className="flex items-center space-x-1 bg-white/10 px-2 py-0.5 rounded-full border border-white/20" title="Modo só leitura: o mapa não grava nem abre edição">
                    <Eye size={10} className="text-white/70" />
                    <span className="text-[8px] font-bold text-white/70 uppercase tracking-widest">Só leitura</span>
                  </div>
                )}
                <span className="text-[8px] font-medium text-white/40 uppercase tracking-widest">{APP_VERSION_LABEL}</span>
                {filial && (
                  <div className="flex items-center space-x-1 bg-cyan-500/20 px-2 py-0.5 rounded-full border border-cyan-400/30" title="Filial activa do contrato de trabalho">
                    <MapIcon size={10} className="text-cyan-300" />
                    <span className="text-[8px] font-bold text-cyan-300 uppercase tracking-widest">Filial {filial}</span>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Segmented Control (CALOR, GRADE, ÁREA, VALOR) */}
          <div className="bg-[#1E293B]/90 backdrop-blur-md p-1 rounded-xl shadow-2xl border border-white/5 flex items-center ml-2">
            {[
              { id: 'ADDRESS', label: 'Endereço', icon: Hexagon },
              { id: 'DENSITY', label: 'Calor', icon: Flame },
              { id: 'GRID', label: 'Grade', icon: Box },
              { id: 'AREA', label: 'Área', icon: MapIcon },
              { id: 'VALUE', label: 'Valor', icon: Activity }
            ].map((mode) => (
              <button
                key={mode.id}
                onClick={() => setHeatmapMode(mode.id as MapHeatmapMode)}
                className={`px-3 sm:px-4 py-2 rounded-lg text-[9px] font-bold uppercase tracking-widest transition-all flex items-center space-x-2 ${
                  heatmapMode === mode.id 
                    ? 'bg-surface text-[#0F172A] shadow-md scale-[1.02]' 
                    : 'text-white/40 hover:text-white/70'
                }`}
              >
                <mode.icon size={12} strokeWidth={1.5} />
                <span className="hidden md:inline">{mode.label}</span>
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Botão de Filtros Flutuante (Ilha) */}
      <div className="absolute top-32 left-6 z-[1001]">
        <button 
          onClick={() => setIsFilterModalOpen(true)}
          className="bg-white/10 backdrop-blur-md border border-white/10 px-4 py-2.5 rounded-2xl shadow-2xl flex items-center space-x-3 active:scale-95 transition-all group"
        >
          <div className="relative">
            <SlidersHorizontal size={16} className="text-[#3B82F6] group-hover:rotate-12 transition-transform" />
            {activeFiltersCount > 0 && (
              <div className="absolute -top-2 -right-2 w-4 h-4 bg-[#3B82F6] rounded-full flex items-center justify-center border-2 border-[#0F172A]">
                <span className="text-[8px] font-black text-white">{activeFiltersCount}</span>
              </div>
            )}
          </div>
          <span className="text-[10px] font-bold text-white uppercase tracking-widest">Filtros</span>
          <ChevronDown size={12} className="text-white/40" />
        </button>
      </div>

      {/* Endereços do inventário em andamento: a vista de calor é recortada
          pelo perímetro do endereço escolhido. */}
      {heatmapMode === 'ADDRESS' && semGpsNoInventario && (
        <div className="absolute bottom-24 left-0 right-0 z-[1001] px-5 pointer-events-none">
          <div className="pointer-events-auto rounded-2xl border border-amber-400/30 bg-[#1E293B]/95 backdrop-blur-md px-4 py-3 shadow-2xl">
            <p className="text-[9px] font-black uppercase tracking-widest text-amber-300">
              Sem leituras GPS neste inventário
            </p>
            <p className="mt-1 text-[10px] font-medium text-white/60 leading-snug">
              {enderecos.length} endereço(s) inventariado(s), nenhum com posição gravada. O perímetro
              aparece assim que uma leitura do inventário gravar GPS — a vista não abre vazia.
            </p>
          </div>
        </div>
      )}

      {heatmapMode === 'ADDRESS' && totalConferidos === 0 && (
        <div className="absolute bottom-24 left-0 right-0 z-[1001] px-5 pointer-events-none">
          <div className="pointer-events-auto rounded-2xl border border-amber-400/30 bg-[#1E293B]/95 backdrop-blur-md px-4 py-3 shadow-2xl">
            <p className="text-[9px] font-black uppercase tracking-widest text-amber-300">
              Nenhum ativo do inventário com GPS neste filtro
            </p>
            <p className="mt-1 text-[10px] font-medium text-white/60 leading-snug">
              {sourceAssets.length} ativo(s) carregado(s), nenhum conferido nem com posição lida no
              campo. O perímetro e o calor desenham os ativos inventariados — leia o GPS de um ativo
              para a vista abrir.
            </p>
          </div>
        </div>
      )}

      {heatmapMode === 'ADDRESS' && semGpsComOrigemAtiva && (
        <div className="absolute bottom-24 left-0 right-0 z-[1001] px-5 pointer-events-none">
          <div className="pointer-events-auto rounded-2xl border border-amber-400/30 bg-[#1E293B]/95 backdrop-blur-md px-4 py-3 shadow-2xl">
            <p className="text-[9px] font-black uppercase tracking-widest text-amber-300">
              Origem sem leitura GPS neste inventário
            </p>
            <p className="mt-1 text-[10px] font-medium text-white/60 leading-snug">
              O inventário tem {conferidosComGps} ativo(s) com posição, mas nenhum deles tem a
              origem «{originOptions.find(opt => opt.value === selectedOrigin)?.label ?? selectedOrigin}».
              Muda a origem ou volta a «Todas as origens» para ver o perímetro e o calor.
            </p>
          </div>
        </div>
      )}

      {heatmapMode === 'ADDRESS' && enderecoEscolhidoSemLeitura && !semGpsNoInventario && (
        <div className="absolute bottom-40 left-0 right-0 z-[1001] px-5 pointer-events-none">
          <div className="pointer-events-auto rounded-2xl border border-amber-400/30 bg-[#1E293B]/95 backdrop-blur-md px-4 py-3 shadow-2xl">
            <p className="text-[9px] font-black uppercase tracking-widest text-amber-300">
              Endereço sem leitura GPS com os filtros activos
            </p>
            <p className="mt-1 text-[10px] font-medium text-white/60 leading-snug">
              {selectedLocation} está escolhido e o recorte mantém-se, mas nenhum ativo inventariado
              deste endereço tem ponto válido para a origem activa — não há perímetro nem calor para
              desenhar. Muda a origem ou volta a «Todas as localidades».
            </p>
          </div>
        </div>
      )}

      {heatmapMode === 'ADDRESS' && enderecos.length > 0 && !semGpsNoInventario && !semGpsComOrigemAtiva && (
        <div className="absolute bottom-24 left-0 right-0 z-[1001] px-5 pointer-events-none">
          <div className="flex items-center space-x-2 overflow-x-auto no-scrollbar pb-1 pointer-events-auto">
            <button
              onClick={() => setSelectedLocation('ALL')}
              className={`shrink-0 px-4 py-2 rounded-2xl text-[9px] font-black uppercase tracking-widest border shadow-2xl backdrop-blur-md transition-all active:scale-95 ${
                selectedLocation === 'ALL'
                  ? 'bg-[#22D3EE] text-[#0F172A] border-[#22D3EE]'
                  : 'bg-[#1E293B]/90 text-white/50 border-white/10'
              }`}
            >
              <span className="flex flex-col items-start">
                <span>Todos os endereços</span>
                <span className="mt-0.5 text-[8px] font-bold normal-case tracking-normal opacity-80">
                  {resumoDaColchaVisivel.retalhos} retalhos · {resumoDaColchaVisivel.itens} itens ·{' '}
                  {formatarValorCompacto(resumoDaColchaVisivel.valor)}
                </span>
              </span>
            </button>
            {enderecos.map(endereco => {
              const semLeitura = endereco.comGps === 0;
              const retalho = retalhoPorLocal.get(endereco.local);
              const cor = coresDosLocais.get(endereco.local) ?? PALETA_DA_COLCHA[0];
              return (
                <button
                  key={endereco.local}
                  onClick={() => { if (!semLeitura) setSelectedLocation(endereco.local); }}
                  disabled={semLeitura}
                  title={semLeitura
                    ? `${endereco.inventariados} inventariado(s) sem nenhuma leitura GPS — ainda sem perímetro`
                    : `${endereco.comGps} de ${endereco.inventariados} inventariados com GPS`}
                  className={`shrink-0 flex items-center space-x-2 pl-4 pr-3 py-2.5 rounded-2xl text-[9px] font-black uppercase tracking-widest border shadow-2xl backdrop-blur-md transition-all ${
                    semLeitura
                      ? 'bg-[#1E293B]/60 text-white/25 border-white/5 cursor-not-allowed'
                      : selectedLocation === endereco.local
                        ? 'bg-[#22D3EE] text-[#0F172A] border-[#22D3EE] active:scale-95'
                        : 'bg-[#1E293B]/90 text-white/50 border-white/10 active:scale-95'
                  }`}
                >
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-full"
                    style={{ background: semLeitura ? 'rgba(248,250,252,0.25)' : cor }}
                  />
                  <span className="flex flex-col items-start">
                    <span className="max-w-[170px] truncate">{endereco.local}</span>
                    <span className="mt-0.5 text-[8px] font-bold normal-case tracking-normal opacity-80">
                      {retalho
                        ? `${areaDoRetalho(retalho)} · ${rotuloDoRetalho(retalho)}`
                        : `sem GPS · ${endereco.inventariados} ${endereco.inventariados === 1 ? 'item' : 'itens'}`}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Botão de Informações (Canto Inferior Direito) */}
      <div className="absolute bottom-10 right-6 z-[1001] flex flex-col items-end space-y-3">
        {avisoDoLaudo && (
          <div
            className={`max-w-[230px] rounded-xl border px-3 py-2 text-[9px] font-bold uppercase tracking-wide leading-snug shadow-2xl backdrop-blur-md ${
              avisoDoLaudo.erro
                ? 'bg-red-500/15 border-red-400/30 text-red-200'
                : 'bg-emerald-500/15 border-emerald-400/30 text-emerald-200'
            }`}
          >
            {avisoDoLaudo.texto}
          </div>
        )}
        {heatmapMode === 'ADDRESS' && resumoDoPerimetro.ativosNoPerimetro > 0 && (
          <button
            onClick={() => { void descarregarLaudo(); }}
            disabled={isExporting}
            title="Gravar o perímetro, o calor e o resumo em PNG (Documentos/GBR_KARDEK_DATA no aparelho)"
            className="h-12 pl-4 pr-5 bg-[#22D3EE] text-[#0F172A] rounded-2xl shadow-2xl flex items-center space-x-2 active:scale-90 transition-all hover:bg-[#67E8F9] disabled:opacity-60"
          >
            {isExporting
              ? <Loader2 size={18} strokeWidth={2.2} className="animate-spin" />
              : <Download size={18} strokeWidth={2.2} />}
            <span className="text-[10px] font-black uppercase tracking-widest">Laudo PNG</span>
          </button>
        )}
        {!showInfo && (
          <button 
            onClick={() => setShowInfo(true)}
            className="w-12 h-12 bg-[#3B82F6] rounded-2xl shadow-2xl flex items-center justify-center text-white active:scale-90 transition-all hover:bg-[#2563EB]"
          >
            <Info size={22} strokeWidth={1.5} />
          </button>
        )}
      </div>

      {/* Modal de Filtros (Glassmorphism) */}
      <AnimatePresence>
        {isFilterModalOpen && (
          <div className="fixed inset-0 z-[2000] flex items-center justify-center p-6">
            <motion.div 
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setIsFilterModalOpen(false)}
              className="absolute inset-0 bg-[#0F172A]/60 backdrop-blur-sm"
            />
            <motion.div 
              initial={{ scale: 0.9, opacity: 0, y: 20 }}
              animate={{ scale: 1, opacity: 1, y: 0 }}
              exit={{ scale: 0.9, opacity: 0, y: 20 }}
              className="relative w-full max-w-sm bg-[#1E293B]/95 backdrop-blur-xl border border-white/10 rounded-[2.5rem] p-8 shadow-2xl overflow-hidden"
            >
              <div className="absolute top-0 left-0 w-full h-1.5 bg-[#3B82F6]" />
              
              <div className="flex items-center justify-between mb-8">
                <div className="flex items-center space-x-3">
                  <div className="w-10 h-10 bg-[#3B82F6]/10 rounded-xl flex items-center justify-center text-[#3B82F6]">
                    <SlidersHorizontal size={20} />
                  </div>
                  <div>
                    <h2 className="text-sm font-bold text-white uppercase tracking-widest">Filtros de Mapa</h2>
                    <p className="text-[10px] text-white/40 font-medium uppercase tracking-widest">Refine sua auditoria</p>
                  </div>
                </div>
                <button 
                  onClick={() => setIsFilterModalOpen(false)}
                  className="p-2 text-white/20 hover:text-white transition-colors"
                >
                  <X size={20} />
                </button>
              </div>

              <div className="space-y-6">
                <div className="space-y-3">
                  <label className="text-[9px] font-black text-white/40 uppercase tracking-widest ml-1">Origem da última transação</label>
                  <div className="grid grid-cols-1 gap-2">
                    {originOptions.map(opt => (
                      <button
                        key={opt.value}
                        onClick={() => setSelectedOrigin(opt.value)}
                        className={`px-4 py-3 rounded-2xl text-[10px] font-bold uppercase tracking-widest transition-all text-left flex items-center justify-between ${
                          selectedOrigin === opt.value 
                            ? 'bg-[#3B82F6] text-white shadow-lg' 
                            : 'bg-white/5 text-white/60 hover:bg-white/10'
                        }`}
                      >
                        <span className="flex items-baseline gap-2">
                          {opt.label}
                          <span
                            className={`px-1.5 py-0.5 rounded-md text-[8px] font-black ${
                              selectedOrigin === opt.value ? 'bg-white/20 text-white' : 'bg-white/10 text-white/40'
                            }`}
                          >
                            {opt.quantidade}
                          </span>
                        </span>
                        {selectedOrigin === opt.value && <CheckCircle2 size={14} />}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-3">
                  <label className="text-[9px] font-black text-white/40 uppercase tracking-widest ml-1">Localidade Específica</label>
                  <div className="relative">
                    <select 
                      value={selectedLocation}
                      onChange={(e) => setSelectedLocation(e.target.value)}
                      className="w-full bg-white/5 border border-white/10 rounded-2xl px-4 py-3.5 text-[10px] font-bold text-white uppercase tracking-widest focus:ring-2 focus:ring-[#3B82F6] focus:border-transparent appearance-none cursor-pointer"
                    >
                      <option value="ALL" className="bg-[#1E293B]">TODAS AS LOCALIDADES</option>
                      {locaisPorFilial.map(grupo => (
                        <optgroup key={grupo.filial} label={grupo.filial}>
                          {grupo.locais.map(local => (
                            <option key={local.local} value={local.local} className="bg-[#1E293B]">
                              {local.local} · {local.comGps}/{local.inventariados} com GPS
                            </option>
                          ))}
                        </optgroup>
                      ))}
                    </select>
                    <ChevronDown size={14} className="absolute right-4 top-1/2 -translate-y-1/2 text-white/40 pointer-events-none" />
                  </div>
                  <p className="text-[9px] font-medium text-white/40 ml-1">
                    {totalConferidos} inventariado(s) de {sourceAssets.length} ativo(s) ·{' '}
                    {conferidosComGps} com GPS
                  </p>
                  {locaisPorFilial.length === 0 && (
                    <p className="text-[9px] font-medium text-amber-300/80 leading-snug ml-1">
                      {totalConferidos === 0
                        ? 'Nenhum ativo deste inventário tem conferência ou GPS de campo: o mapa de calor só desenha o que foi marcado no inventário. Confira um ativo para ver o perímetro e o calor.'
                        : 'Os ativos inventariados não têm endereço registado: o recorte por localidade só lista endereços já gravados.'}
                    </p>
                  )}
                </div>
              </div>

              <div className="mt-10 flex items-center space-x-3">
                <button 
                  onClick={() => {
                    setSelectedOrigin('ALL');
                    setSelectedLocation('ALL');
                  }}
                  className="flex-1 py-4 bg-white/5 text-white/60 rounded-2xl text-[10px] font-bold uppercase tracking-widest hover:bg-white/10 transition-all"
                >
                  Limpar
                </button>
                <button 
                  onClick={() => setIsFilterModalOpen(false)}
                  className="flex-[2] py-4 bg-[#3B82F6] text-white rounded-2xl text-[10px] font-bold uppercase tracking-widest shadow-lg shadow-[#3B82F6]/20 active:scale-95 transition-all"
                >
                  Aplicar Filtros
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Painel de Informações (Bottom Sheet Style) */}
      <AnimatePresence>
        {showInfo && (
          <motion.div 
            initial={{ y: '100%' }}
            animate={{ y: 0 }}
            exit={{ y: '100%' }}
            className="absolute bottom-0 left-0 right-0 z-[1002] p-4 pointer-events-none"
          >
            <div className="pointer-events-auto bg-[#0F172A] backdrop-blur-xl border border-slate-800 rounded-xl p-6 pb-10 shadow-2xl relative overflow-hidden">
              {/* Glow Effect sutil */}
              <div className="absolute -top-12 -left-12 w-32 h-32 bg-[#3B82F6]/5 blur-[60px] rounded-full" />
              
              <div className={`absolute top-0 left-0 w-full h-1 ${
                heatmapMode === 'ADDRESS' ? 'bg-cyan-400' :
                heatmapMode === 'VALUE' ? 'bg-[#3B82F6]' : 
                heatmapMode === 'AREA' ? 'bg-emerald-500' : 
                heatmapMode === 'DENSITY' ? 'bg-orange-500' :
                'bg-blue-500'
              }`} />
              
              <button 
                onClick={() => setShowInfo(false)}
                className="absolute top-4 right-4 p-1.5 text-ink-muted hover:text-white transition-colors"
              >
                <X size={18} />
              </button>

              <div className="flex items-center space-x-3 mb-4">
                <div className={`w-10 h-10 rounded-lg flex items-center justify-center ${
                  heatmapMode === 'ADDRESS' ? 'bg-cyan-400/20 text-cyan-300' :
                  heatmapMode === 'VALUE' ? 'bg-[#3B82F6]/20 text-[#3B82F6]' : 
                  heatmapMode === 'AREA' ? 'bg-emerald-500/20 text-emerald-400' :
                  heatmapMode === 'DENSITY' ? 'bg-orange-500/20 text-orange-400' :
                  'bg-blue-500/20 text-blue-400'
                }`}>
                  {heatmapMode === 'ADDRESS' ? <Hexagon size={20} strokeWidth={2} /> :
                   heatmapMode === 'VALUE' ? <Activity size={20} strokeWidth={2} /> : 
                   heatmapMode === 'AREA' ? <MapIcon size={20} strokeWidth={2} /> :
                   heatmapMode === 'DENSITY' ? <Flame size={20} strokeWidth={2} /> :
                   <Layers size={20} strokeWidth={2} />}
                </div>
                <div className="flex flex-col">
                  <h3 className="text-lg font-semibold text-white tracking-tight leading-none">
                    {heatmapMode === 'ADDRESS' ? 'Colcha de Retalhos' :
                     heatmapMode === 'VALUE' ? 'Concentração Financeira' : 
                     heatmapMode === 'AREA' ? 'Área Ocupada por Localidade' :
                     heatmapMode === 'DENSITY' ? 'Mapa de Calor (Densidade)' :
                     'Densidade de Ativos'}
                  </h3>
                  <p className="text-xs text-ink-muted mt-1">
                    {heatmapMode === 'ADDRESS' ? 'Perímetro por endereço' : 'Visão Global de Auditoria'}
                  </p>
                </div>
              </div>

              <div className="flex flex-row gap-3 mb-6">
                <div className="bg-slate-800/40 border border-slate-700 p-3 rounded-xl flex-1 flex flex-col">
                  <span className="text-[10px] font-medium text-ink-muted uppercase tracking-wider mb-1">Ativos</span>
                  <span className="text-xl font-bold text-white">
                    {heatmapMode === 'ADDRESS'
                      ? resumoDoPerimetro.ativosNoPerimetro
                      : filteredAssets.filter(hasMapCoords).length}
                  </span>
                </div>
                <div className="bg-slate-800/40 border border-slate-700 p-3 rounded-xl flex-[1.5] flex flex-col">
                  <span className="text-[10px] font-medium text-ink-muted uppercase tracking-wider mb-1">Valor Total</span>
                  <span className="text-xl font-bold text-[#3B82F6]">
                    {(heatmapMode === 'ADDRESS' ? resumoDoPerimetro.valor : totalValue)
                      .toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 })}
                  </span>
                </div>
                <div className="bg-slate-800/40 border border-slate-700 p-3 rounded-xl flex-1 flex flex-col">
                  <span className="text-[10px] font-medium text-ink-muted uppercase tracking-wider mb-1">Locais</span>
                  <span className="text-xl font-bold text-emerald-400">
                    {heatmapMode === 'ADDRESS' ? resumoDoPerimetro.enderecos : geojsonArea.features.length}
                  </span>
                </div>
              </div>

              {heatmapMode === 'ADDRESS' && (
                <div className="flex items-center justify-between mb-6 px-1 text-[9px] font-bold text-slate-400 uppercase tracking-widest">
                  <span>
                    Inventariados no endereço{' '}
                    <span className="text-white">{resumoDoPerimetro.inventariados}</span>
                  </span>
                  <span>
                    Área do perímetro{' '}
                    <span className="text-cyan-300">{formatarArea(resumoDoPerimetro.area)}</span>
                  </span>
                </div>
              )}

              {heatmapMode === 'ADDRESS' && retalhos.length > 0 && (
                <div className="mb-6 space-y-2">
                  <p className="text-[8px] font-black text-white/30 uppercase tracking-widest">
                    Retalhos visíveis
                  </p>
                  {retalhos.slice(0, 6).map(retalho => (
                    <div key={retalho.local} className="flex items-center justify-between gap-3">
                      <span className="flex min-w-0 items-center gap-2">
                        <span
                          className="h-2.5 w-2.5 shrink-0 rounded-full"
                          style={{ background: coresDosLocais.get(retalho.local) ?? PALETA_DA_COLCHA[0] }}
                        />
                        <span className="truncate text-[10px] font-bold uppercase tracking-wider text-white/80">
                          {retalho.local}
                        </span>
                      </span>
                      <span className="shrink-0 text-[9px] font-bold text-white/50">
                        {areaDoRetalho(retalho)} · {rotuloDoRetalho(retalho)}
                      </span>
                    </div>
                  ))}
                  {retalhos.length > 6 && (
                    <p className="text-[9px] font-bold uppercase tracking-widest text-white/30">
                      +{retalhos.length - 6} outros retalhos
                    </p>
                  )}
                </div>
              )}

              <div className="flex items-center justify-between pt-4 border-t border-slate-800">
                <p className="text-xs text-ink-muted leading-tight opacity-70 max-w-[70%]">
                  {heatmapMode === 'ADDRESS'
                    ? 'Perímetro do endereço: nuvem convexa dos pontos lidos no campo, com folga de 10 m (círculo quando há menos de 3 leituras). O calor mostra a densidade dos ativos inventariados dentro dele.'
                    : heatmapMode === 'VALUE' 
                    ? 'Calor representa o valor acumulado. Áreas vermelhas indicam concentração de capital.'
                    : heatmapMode === 'AREA'
                    ? 'Polígonos de ocupação baseados na dispersão física dos ativos.'
                    : heatmapMode === 'DENSITY'
                    ? 'Densidade física de ativos por m². Áreas quentes indicam maior volume.'
                    : 'Quantidade de ativos por m².'}
                </p>
                <div className="flex items-center space-x-2">
                  {databaseMode === DatabaseMode.INTERNAL ? (
                    <div className="flex items-center space-x-1.5 bg-amber-500/10 px-2 py-1 rounded-lg border border-amber-500/20">
                      <Database size={12} className="text-amber-500" />
                      <span className="text-[9px] font-bold text-amber-500 uppercase">Local</span>
                    </div>
                  ) : (
                    <div className="flex items-center space-x-1.5 bg-emerald-500/10 px-2 py-1 rounded-lg border border-emerald-500/20">
                      <Cloud size={12} className="text-emerald-500" />
                      <span className="text-[9px] font-bold text-emerald-500 uppercase">Nuvem</span>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

export default AssetMap;
