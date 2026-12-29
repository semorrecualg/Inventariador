
import React, { useMemo, useState, useEffect, useRef, useCallback } from 'react';
import maplibregl from 'maplibre-gl';
import * as turf from '@turf/turf';
import { Asset, TransactionOrigin, DatabaseMode, type MapHeatmapMode } from '../types';
import { motion, AnimatePresence } from 'motion/react';
import { Layers, Info, Download, X, Activity, Database, Map as MapIcon, Box, Cloud, ArrowLeft, Flame, ShieldCheck, SlidersHorizontal, ChevronDown, CheckCircle2, WifiOff, Loader2, Hexagon, Eye } from 'lucide-react';
import { db } from '../services/sqliteService';
import { useLeituraLocal } from '../hooks/useLeituraLocal';
import { logger } from '../utils/logger';
import { hasMapCoords, mapPointOf } from '../utils/assetGps';
import { listarPontosFracos, type PontoFraco } from '../utils/pontosFracos';
import {
  alternarMarcaDeRevisita,
  construirRotaDeRetorno,
  formatarDistanciaDaRota,
  gravarMarcasDeRevisita,
  lerMarcasDeRevisita
} from '../utils/rotaDeRetorno';
import { APP_VERSION_LABEL } from '../utils/appVersion';
import { isConferido } from '../utils/conferencia';
import { areaDoPerimetroM2, perimetroDoEndereco } from '../utils/perimetroEndereco';
import {
  areaDoContornoM2,
  contornoDoLocal,
  contornoParaFeature,
  contornosDaUnidade,
  normalizarTexto,
  pontoDentroDoContorno,
  type ContornoDoEndereco
} from '../utils/contornoDoEndereco';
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
  resumoDaColcha,
  rotuloDoRetalho,
  type RetalhoDoMapa
} from '../utils/colchaRetalhos';
import { CALOR_DO_MAPA } from '../utils/calorDoMapa';
import {
  PRECISAO_MAXIMA_M,
  RESOLUCAO_PADRAO,
  avisoDeLeiturasForaDoLimite,
  aceitarPontosDoContorno,
  filtrarPontosDoInventario,
  formatarAreaInventariada,
  processarInventarioH3,
  qualidadeDoGps,
  type AssetScanPoint,
  type ResolucaoDoRetalho
} from '../utils/h3InventoryProcessor';
import {
  PADROES_DAS_AREAS,
  ajustarMaxEdgeKm,
  colecaoDeCelulas,
  colecaoDeMicropontos,
  colecaoDePerimetros,
  getUniqueAreaColor,
  processarArea,
  processarAreaComContorno,
  type AreaProcessada,
  type InventoriedAsset
} from '../utils/areasInventario';
import { ORIGEM_SEM_REGISTO, origemDaConferencia } from '../utils/origemConferencia';
import { ancoraDaFilial, centroDosPontos } from '../utils/centroDoMapa';

interface AssetMapProps {
  assets: Asset[];
  tenantid?: string;
  filial?: string;
  onBack: () => void;
  databaseMode: DatabaseMode;
  onSelectLocation?: (location: string) => void;
  /**
   * Endereço escolhido antes de abrir o mapa. A vista abre recortada nele — e,
   * com contorno marcado à mão, enquadrada no desenho, em vez de no país
   * inteiro. O hub (só leitura) não passa este valor: ali a vista abre em todas
   * as localidades da unidade.
   */
  initialLocation?: string;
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

type FiltroDeOrigem = TransactionOrigin | 'ALL' | typeof ORIGEM_SEM_REGISTO;

/**
 * Origem do ativo no inventário: a tela que o CONFERIU (carimbo), ou a última
 * transação nos registos antigos, ou INVENTÁRIO para o conferido sem código.
 * A regra (e a razão de cada contingência) vive em
 * `utils/origemConferencia.ts`; aqui só se lê.
 */
const origemDoAtivo = (asset: Asset): string => origemDaConferencia(asset);

/** Guarda Defensiva: converte para numero finito ou NaN (para descartar). */
const asFiniteCoord = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : NaN;
};

/**
 * PRECISÃO DECLARADA DA LEITURA (m), quando o registo a traz.
 *
 * Sem este valor a colcha H3 não conseguia aplicar o próprio limite: o pipeline
 * recebia o par `lat`/`lng` e mais nada, e a leitura a 40 m de erro — que o
 * contrato do módulo manda descartar — entrava no desenho e afastava os
 * hexágonos da sala onde o ativo foi bipado. `null`, `''` e `'n/d'` são
 * ausência de leitura (não um `0` que passaria como precisão perfeita).
 */
const precisaoDoAtivo = (asset: Asset): number | undefined => {
  const raw = (asset as unknown as Record<string, unknown>)._gps_accuracy;
  if (raw === null || raw === undefined || raw === '') return undefined;
  const precisao = Number(raw);
  return Number.isFinite(precisao) && precisao > 0 ? precisao : undefined;
};

/**
 * INSTANTE REAL DA LEITURA (ms), quando o registo o guarda.
 *
 * A colcha por área mede o salto entre leituras consecutivas para recusar um
 * pico de GPS. O mapa mandava o ÍNDICE do ativo como se fosse um relógio: dois
 * bipes seguidos ficavam a «1 segundo» um do outro e qualquer leitura a mais de
 * 15 m da anterior era descartada como salto impossível — num arquivo, 46 de 48
 * leituras caíam e a área ficava com 2 pontos e sem contorno. Sem carimbo
 * legível o salto não é medido (contrato de `filtrarLeiturasDaArea`).
 */
const instanteDaLeitura = (asset: Asset): number | undefined => {
  const row = asset as unknown as Record<string, unknown>;
  for (const valor of [row._gps_at, row._dataLeitura, row._lastUpdated, row.updated_at]) {
    if (valor === null || valor === undefined || valor === '') continue;
    const instante = new Date(String(valor)).getTime();
    if (Number.isFinite(instante)) return instante;
  }
  return undefined;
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

/**
 * Todos os pares `[lng, lat]` de uma geometria (Polygon ou MultiPolygon).
 *
 * O enquadramento da vista lê as duas formas: o contorno H3 sai em
 * MultiPolygon (um bloco por conjunto contíguo de células) e a nuvem convexa em
 * Polygon. Um só percurso serve as duas, sem depender da profundidade.
 */
const paresDaGeometria = (geometry: unknown): number[][] => {
  const pares: number[][] = [];
  const visitar = (valor: unknown): void => {
    if (!Array.isArray(valor)) return;
    if (typeof valor[0] === 'number' && typeof valor[1] === 'number') {
      pares.push(valor as number[]);
      return;
    }
    valor.forEach(visitar);
  };
  visitar((geometry as { coordinates?: unknown } | null | undefined)?.coordinates);
  return pares;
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

/** Raio da malha hexagonal: 3 m (dentro da faixa pedida, 2–4 m). */
const RAIO_DA_COLCHA_KM = 0.003;

/** Cor fixa do tipo de área; um nome fora dos tipos recebe a cor do id. */
const CORES_DAS_AREAS: Array<{ padrao: RegExp; cor: string }> = [
  { padrao: /GALP/i, cor: '#2563EB' },
  { padrao: /SALA/i, cor: '#059669' },
  { padrao: /P[ÁA]TIO/i, cor: '#D97706' }
];

const corDaArea = (id: string, nome: string): string => {
  const tipo = CORES_DAS_AREAS.find(({ padrao }) => padrao.test(nome));
  return tipo?.cor ?? getUniqueAreaColor(id);
};

const AssetMap: React.FC<AssetMapProps> = ({ assets, onBack, databaseMode, tenantid, filial, initialMode, initialLocation, readOnly = false, filiaisConhecidas }) => {
  const mapRef = useRef<HTMLDivElement>(null);
  const mapInstance = useRef<maplibregl.Map | null>(null);
  
  const [showInfo, setShowInfo] = useState(false);
  /** Chaves dos pontos fracos marcados para nova leitura (fica no aparelho). */
  const [marcasDeRevisita, setMarcasDeRevisita] = useState<string[]>(() => lerMarcasDeRevisita());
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
  /** Resolução H3 do retalho: 14 sala (~6 m²), 13 galpão (~43 m²), 12 pátio (~307 m²). */
  const [resolucaoH3, setResolucaoH3] = useState<ResolucaoDoRetalho>(RESOLUCAO_PADRAO);
  /** Aresta máxima do contorno côncavo (km) e área em foco no cartão resumo. */
  const [maxEdgeKm, setMaxEdgeKm] = useState<number>(PADROES_DAS_AREAS.maxEdgeKm);
  const [areaEmFoco, setAreaEmFoco] = useState('');
  const [mapReady, setMapReady] = useState(false);
  
  // Dexie fallback: carrega ativos do IndexedDB se a prop estiver vazia.
  // A regra de ouro também vale no mapa: a leitura local tem prazo, o ativo
  // em memória nunca é apagado por uma leitura má, e a falha é dita.
  const leituraDaBase = useLeituraLocal<Asset[]>(
    assets.length === 0 && tenantid && filial ? `${tenantid}|${filial}` : '',
    () => db.ativos.where('[tenantid+filial]').equals([String(tenantid), String(filial)]).toArray() as unknown as Promise<Asset[]>,
    'a leitura dos ativos do mapa'
  );
  const dexieAssets = leituraDaBase.dados ?? [];
  const isDexieLoading = leituraDaBase.isLoading;

  const sourceAssets = dexieAssets.length > 0 ? dexieAssets : assets;

  /**
   * ÂNCORA GPS DA FILIAL — onde a base diz que o contrato fica.
   *
   * Sem âncora o mapa abria no literal de São Paulo e a filial do CICOPAL
   * aparecia a 900 km do sítio. A ordem é: leituras do inventário → âncora da
   * filial → centro do país (e aí o mapa avisa que não está posicionado).
   */
  const ancoraDaFilialDoContrato = useMemo(
    () => ancoraDaFilial(filial ?? ''),
    [filial]
  );

  /**
   * CONTORNOS MARCADOS À MÃO — a autoridade do endereço.
   *
   * Lê o desenho por unidade + endereço (chave exata) e pelo nome normalizado
   * dentro da mesma filial, para o endereço do ativo com outra grafia receber
   * o contorno certo. Contorno só com desenho (sem ativos) também entra.
   */
  const contornosSalvos = useMemo(() => {
    const mapa = new Map<string, ContornoDoEndereco>();
    const locaisDosAtivos: string[] = [];
    sourceAssets.forEach((a) => {
      // Todos os endereços dos ativos entram, mesmo que o único ponto do
      // ativo esteja acima de 150 m: o contorno desse endereço tem de ser
      // encontrado antes de decidir se a leitura conta.
      const local = localDoAtivo(a);
      if (!locaisDosAtivos.includes(local)) locaisDosAtivos.push(local);
    });
    const unidade = filial ?? '';
    locaisDosAtivos.forEach((local) => {
      const contorno = contornoDoLocal(unidade, local);
      if (contorno) mapa.set(local, contorno);
    });
    contornosDaUnidade(unidade).forEach((contorno) => {
      const nomeNormalizado = normalizarTexto(contorno.nome);
      const local = locaisDosAtivos.find((l) => normalizarTexto(l) === nomeNormalizado) ?? contorno.nome;
      if (!mapa.has(local)) mapa.set(local, contorno);
    });
    return mapa;
  }, [sourceAssets, filial]);

  /**
   * PONTO DO ATIVO NO MAPA — o corte de 150 m não vale em endereço com
   * contorno marcado à mão. Sem contorno, mantém-se a regra única de
   * `mapPointOf` (sintético recusado e corte de 150 m aplicado).
   */
  const pontoDoMapa = useCallback(
    (a: Asset) => {
      if (contornosSalvos.has(localDoAtivo(a))) {
        return mapPointOf(a, { limitarPrecisao: false });
      }
      return mapPointOf(a);
    },
    [contornosSalvos]
  );

  const temPontoNoMapa = useCallback((a: Asset) => pontoDoMapa(a) !== null, [pontoDoMapa]);

  const participaComContorno = useCallback(
    (a: Asset) => participaDoInventario(a) || temPontoNoMapa(a),
    [temPontoNoMapa]
  );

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
      {
        inventariados: number;
        /** Inventariados que passam o filtro de origem activo. */
        inventariadosDaOrigem: number;
        valorNoPerimetro: number;
        pontos: PontoDoMapa[];
        /** Pontos que a colcha aceita (precisão até `PRECISAO_MAXIMA_M`). */
        pontosNoRetalho: PontoDoMapa[];
        valorNoRetalho: number;
        /** O endereço tem contorno marcado à mão: é ele que decide dentro/fora. */
        temContorno: boolean;
        /** Ativos com GPS dentro do contorno (ou dentro do erro declarado). */
        dentroDoContorno: number;
        /** Ativos com GPS fora do contorno. */
        foraDoContorno: number;
        /** Ativos do endereço sem leitura de GPS válida. */
        semGps: number;
      }
    >();
    const vazio = () => ({
      inventariados: 0,
      inventariadosDaOrigem: 0,
      valorNoPerimetro: 0,
      pontos: [] as PontoDoMapa[],
      pontosNoRetalho: [] as PontoDoMapa[],
      valorNoRetalho: 0,
      temContorno: false,
      dentroDoContorno: 0,
      foraDoContorno: 0,
      semGps: 0
    });
    sourceAssets.forEach(a => {
      if (!participaComContorno(a)) return;
      const local = localDoAtivo(a);
      const atual = resumo.get(local) ?? vazio();
      const contorno = contornosSalvos.get(local) ?? null;
      atual.temContorno = Boolean(contorno);
      atual.inventariados += 1;
      if (selectedOrigin === 'ALL' || origemDoAtivo(a) === selectedOrigin) {
        atual.inventariadosDaOrigem += 1;
        // Com contorno marcado, o desenho decide sozinho: a leitura entra
        // mesmo acima do limite de descarte de 150 m.
        const gps = pontoDoMapa(a);
        if (gps) {
          const precisao = precisaoDoAtivo(a);
          const valor = valorDoAtivo(a);
          const ponto = {
            lat: gps.lat,
            lng: gps.lng,
            accuracy: precisao,
            timestamp: instanteDaLeitura(a)
          };
          atual.pontos.push(ponto);
          atual.valorNoPerimetro += valor;
          if (contorno) {
            // O contorno é a autoridade: o ativo inventariado no endereço conta
            // no perímetro quando o ponto cai dentro do desenho. A precisão
            // declarada (acima de 20 m ou de 150 m) não muda a classe.
            if (pontoDentroDoContorno(contorno, { lat: gps.lat, lng: gps.lng })) {
              atual.dentroDoContorno += 1;
              atual.pontosNoRetalho.push(ponto);
              atual.valorNoRetalho += valor;
            } else {
              atual.foraDoContorno += 1;
            }
          } else if (precisao === undefined || precisao <= PRECISAO_MAXIMA_M) {
            // Sem contorno, mantém-se o limite de precisão na colcha de retalhos.
            atual.pontosNoRetalho.push(ponto);
            atual.valorNoRetalho += valor;
          }
        } else if (contorno) {
          atual.semGps += 1;
        }
      }
      resumo.set(local, atual);
    });
    return resumo;
  }, [sourceAssets, selectedOrigin, contornosSalvos, participaComContorno, pontoDoMapa]);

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
              // Sem `maxzoom` na CAMADA: a fonte já limita a z19 e o MapLibre
              // amplia o último tile. Com `maxzoom: 19` aqui, o mapa base
              // desaparecia (fundo escuro) exactamente ao ampliar para o nível
              // de rua onde os hexágonos da colcha se lêem.
              id: 'osm-layer',
              type: 'raster',
              source: 'osm-raster',
              minzoom: 0
            }
          ]
        },
        center: safeCenter,
        zoom: initialZoom
      });

      // Erros de estilo/tile/geojson sao nao-fatais: loga e segue (previne crash da esteira)
      map.on('error', (evt) => {
        logger.warn('>>> [MAP] Evento de erro nao-fatal do MapLibre (AssetMap):', evt?.error?.message);
      });

      map.on('zoom', () => {
        const zoom = typeof map.getZoom === 'function' ? map.getZoom() : 13;
        // Resolução automática do retalho: 13 (zoom < 18) para galpões/pátios
        // maiores e 14 (zoom >= 18) para salas e detalhe de rua, sem botão.
        if (Number.isFinite(zoom)) {
          setResolucaoH3(zoom < 18 ? 13 : 14);
        }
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
    let filtered = sourceAssets.filter(participaComContorno);
    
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
  }, [sourceAssets, selectedOrigin, selectedLocation, selectedFloor, participaComContorno]);

  /** Ativos com ponto para o cartão «Ativos» das vistas globais. */
  const ativosComPontoDaVista = useMemo(() => {
    // Regra base (corte de 150 m) mais os ativos de endereço com contorno que
    // esse corte deixava de fora.
    const base = filteredAssets.filter(hasMapCoords);
    const doContorno = filteredAssets.filter(
      a => !base.includes(a) && participaComContorno(a) && temPontoNoMapa(a)
    );
    return [...base, ...doContorno];
  }, [filteredAssets, participaComContorno, temPontoNoMapa]);

  const gridData = useMemo(() => {
    if (heatmapMode !== 'GRID' || filteredAssets.length === 0) return [];

    const validAssets = filteredAssets.filter(temPontoNoMapa);
    if (validAssets.length === 0) return [];

    // Otimização: Binning por coordenadas em vez de interseção de polígonos Turf (O(N) vs O(N*M))
    // 0.0002 graus é aproximadamente 20 metros
    const cellSizeDegrees = 0.0002;
    const bins: Record<string, { count: number, value: number, assets: Asset[], lat: number, lng: number }> = {};

    validAssets.forEach(a => {
      const gps = pontoDoMapa(a) as { lat: number; lng: number };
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
  }, [filteredAssets, heatmapMode, pontoDoMapa, temPontoNoMapa]);

  const geojsonAssets = useMemo(() => {
    // GBR v25: a GPU filtra piso/origem/local, mas só sobre a população do mapa
    // (`participaDoInventario`), a mesma regra dos chips, do perímetro e do
    // resumo. Antes exigia `isConferido` e um inventário com GPS de campo mas
    // sem o carimbo de conferência desenhava uma mancha vazia.
    const porRegraUnica = sourceAssets
      .filter(participaDoInventario)
      .filter(hasMapCoords);
    // Endereço com contorno marcado à mão: o corte de 150 m não tira o ativo
    // do mapa.
    const doContorno = sourceAssets.filter(
      a => !porRegraUnica.includes(a) && participaComContorno(a) && temPontoNoMapa(a)
    );
    const features = [...porRegraUnica, ...doContorno]
      .map(a => {
        const val = Number(a.vlraquisic) || 0;
        const gps = pontoDoMapa(a) as { lat: number; lng: number };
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
  }, [sourceAssets, pontoDoMapa, temPontoNoMapa, participaComContorno]);

  // Perímetros de Auditoria (Turf.js) Otimizados via Reduce e Cache por Piso
  const geojsonArea = useMemo(() => {
    // Agrupamento Otimizado via Reduce (GBR v25 Pipeline)
    const groups = filteredAssets.reduce((acc, a) => {
      const gps = pontoDoMapa(a);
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
  }, [filteredAssets, selectedFloor, pontoDoMapa]);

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
      if (!participaComContorno(a)) return;
      participantes += 1;
      if (temPontoNoMapa(a)) comPonto += 1;
    });
    return { participantes, comPonto };
  }, [sourceAssets, participaComContorno, temPontoNoMapa]);

  const semGpsNoInventario =
    leiturasNoInventario.participantes > 0 && leiturasNoInventario.comPonto === 0;

  // A origem escolhida é que esvaziou os pontos: há GPS no inventário, mas
  // nenhum ativo dessa origem tem leitura. O aviso diz isso, com o nome da
  // origem, em vez de acusar o inventário inteiro.
  const semGpsComOrigemAtiva =
    enderecos.length > 0 &&
    !semGpsNoInventario &&
    enderecos.every(endereco => endereco.comGps === 0);

  /**
   * CONTORNO MARCADO À MÃO por endereço (AddressSelector).
   *
   * Dentro da sala as leituras de GPS ficam juntas e a nuvem não dá paredes. O
   * desenho do operador é a ÚNICA fonte da forma: colcha, contorno, área em m²,
   * cartões e laudo leem este mapa.
   */
  const contornoPorLocal = useMemo(() => {
    const mapa = new Map<
      string,
      {
        poligono: NonNullable<AreaProcessada['poligono']>;
        areaM2: number;
      }
    >();
    contornosSalvos.forEach((contorno, local) => {
      const poligono = contornoParaFeature(contorno);
      if (!poligono) return;
      mapa.set(local, { poligono, areaM2: areaDoContornoM2(contorno) });
    });
    return mapa;
  }, [contornosSalvos]);

  /**
   * ÁREAS DA VISTA — o desenho real de cada localidade.
   *
   * Com contorno marcado à mão, a área É esse contorno: a colcha hexagonal é
   * recortada dentro dele e a área em m² é a do desenho. Sem contorno, mantém-se
   * `processarArea` (côncavo com a aresta pedida, convexo como contingência,
   * folga de 1,5 m e malha recortada dentro do contorno dos pontos).
   */
  const areasDaVista = useMemo<AreaProcessada[]>(() => {
    const lista: AreaProcessada[] = [];
    // A união cobre os dois casos: endereço com leituras e endereço que só tem
    // o contorno marcado à mão.
    const locais = new Set<string>([...resumoPorEndereco.keys(), ...contornoPorLocal.keys()]);
    locais.forEach((local) => {
      if (selectedLocation !== 'ALL' && local !== selectedLocation) return;
      const dados = resumoPorEndereco.get(local);
      const manual = contornoPorLocal.get(local);
      const pontosNoRetalho = dados?.pontosNoRetalho ?? [];
      // Endereço marcado à mão aparece mesmo sem nenhuma leitura: o desenho
      // existe e é dele que sai a área em m².
      if (!manual && pontosNoRetalho.length === 0) return;
      const ativos: InventoriedAsset[] = pontosNoRetalho.map((ponto, indice) => ({
        id: `${local}#${indice}`,
        areaId: local,
        lat: ponto.lat,
        lng: ponto.lng,
        accuracy: Number(ponto.accuracy ?? NaN),
        // Relógio REAL da leitura: sem ele o salto não é medido (NaN).
        timestamp: Number(ponto.timestamp ?? NaN)
      }));
      const processada = manual
        ? processarAreaComContorno({ id: local, name: local }, manual.poligono, ativos, {
            raioKm: RAIO_DA_COLCHA_KM
          })
        : processarArea({ id: local, name: local }, ativos, {
            maxEdgeKm,
            raioKm: RAIO_DA_COLCHA_KM
          });
      lista.push({ ...processada, cor: corDaArea(local, local) });
    });
    return lista.sort(
      (a, b) => b.ativos.length - a.ativos.length || a.area.id.localeCompare(b.area.id)
    );
  }, [resumoPorEndereco, selectedLocation, maxEdgeKm, contornoPorLocal]);

  // Endereço escolhido no inventário: a vista abre recortada nele, uma só vez.
  // Sem isto o mapa abria em «Todos os endereços» e o contorno marcado à mão
  // ficava fora do enquadramento — a vista mostrava a cidade, não a sala.
  const localInicialAplicado = useRef(false);
  useEffect(() => {
    if (localInicialAplicado.current) return;
    const alvo = String(initialLocation ?? '').trim();
    if (!alvo) return;
    if (!resumoPorEndereco.has(alvo) && !contornoPorLocal.has(alvo)) return;
    localInicialAplicado.current = true;
    setSelectedLocation(alvo);
  }, [initialLocation, resumoPorEndereco, contornoPorLocal]);

  /** Contorno fechado de cada área — o mesmo que a tela desenha em `area-perimetro`. */
  const perimetroPorLocal = useMemo(() => {
    const mapa = new Map<string, { poligono: NonNullable<AreaProcessada['poligono']>; areaM2: number }>();
    areasDaVista.forEach((area) => {
      if (area.poligono) mapa.set(area.area.id, { poligono: area.poligono, areaM2: area.areaM2 });
    });
    return mapa;
  }, [areasDaVista]);

  // O perímetro do laudo é o MESMO contorno da tela: côncavo com a aresta
  // pedida, convexo como contingência e folga de 1,5 m. Antes usava
  // `perimetroDoEndereco` (convexo + 10 m, ou círculo), por isso a imagem saía
  // mais larga do que o desenho e a área em m² não batia com o cartão.
  //
  // Só com menos de 3 leituras não há contorno (`poligono` nulo): aí mantém-se
  // o círculo de contingência do endereço, para o retalho continuar a ter área.
  //
  // Lê `pontosNoRetalho`: a leitura que a colcha recusa por precisão não pode
  // aparecer no perímetro, na lista «Retalhos visíveis» nem no laudo.
  const geojsonPerimetro = useMemo(() => {
    const features: maplibregl.GeoJSONFeature[] = [];
    // A união cobre os dois casos: endereço com leituras e endereço que só tem
    // o contorno marcado à mão. Sem esta união o desenho à mão aparecia na
    // camada do mapa mas faltava ao cartão, à colcha e ao laudo.
    const locais = new Set<string>([
      ...resumoPorEndereco.keys(),
      ...perimetroPorLocal.keys()
    ]);
    locais.forEach((local) => {
      if (selectedLocation !== 'ALL' && local !== selectedLocation) return;
      const dados = resumoPorEndereco.get(local);
      const pontos = dados?.pontosNoRetalho ?? [];
      const fechado = perimetroPorLocal.get(local);
      const poligono = fechado?.poligono ?? perimetroDoEndereco(pontos);
      if (!poligono) return;
      features.push({
        type: 'Feature',
        geometry: poligono.geometry,
        properties: {
          location: local,
          area: fechado?.areaM2 ?? areaDoPerimetroM2(poligono),
          // Com contorno marcado, quem está no perímetro é quem está dentro do
          // desenho (classificado ponto a ponto), e não a contagem de pontos
          // que passam o filtro de precisão de 20 m.
          count: dados?.temContorno ? dados.dentroDoContorno : pontos.length,
          value: dados?.valorNoRetalho ?? 0
        }
      } as unknown as maplibregl.GeoJSONFeature);
    });

    return { type: 'FeatureCollection', features };
  }, [resumoPorEndereco, selectedLocation, perimetroPorLocal]);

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

  /** Classificação dos ativos da vista contra o contorno marcado à mão. */
  const contornoDaVista = useMemo(() => {
    let temContorno = false;
    let dentro = 0;
    let fora = 0;
    let semGps = 0;
    let inventariadosDaOrigem = 0;
    resumoPorEndereco.forEach((dados, local) => {
      if (selectedLocation !== 'ALL' && local !== selectedLocation) return;
      if (dados.temContorno) temContorno = true;
      dentro += dados.dentroDoContorno;
      fora += dados.foraDoContorno;
      semGps += dados.semGps;
      inventariadosDaOrigem += dados.inventariadosDaOrigem;
    });
    return { temContorno, dentro, fora, semGps, inventariadosDaOrigem };
  }, [resumoPorEndereco, selectedLocation]);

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
        // Contorno marcado à mão é medido, não estimado, mesmo com poucas leituras.
        estimado: itens < 3 && !contornoPorLocal.has(local)
      });
    });
    return lista.sort((a, b) => b.area - a.area || a.local.localeCompare(b.local));
  }, [geojsonPerimetro, resumoPorEndereco, contornoPorLocal]);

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

  /**
   * PONTOS FRACOS DA VISTA — ativos com GPS acima de 25 m ou pino manual.
   *
   * Usa a mesma população, os mesmos filtros e o mesmo `pontoDoMapa` do desenho:
   * o auditor vê na lista exactamente os pontos que estão no mapa e precisam de
   * nova medição. Sintético e ruído acima de 150 m continuam de fora (salvo
   * endereço com contorno, onde o desenho manda).
   */
  const pontosFracos = useMemo(
    () =>
      listarPontosFracos(sourceAssets, {
        localDoAtivo,
        pontoNoMapa: pontoDoMapa,
        participa: participaComContorno,
        origemDoAtivo,
        origemSelecionada: selectedOrigin,
        localSelecionado: selectedLocation
      }),
    [sourceAssets, pontoDoMapa, participaComContorno, selectedOrigin, selectedLocation]
  );

  const centrarNoPontoFraco = useCallback((ponto: PontoFraco) => {
    const map = mapInstance.current;
    if (!map) return;
    try {
      const zoom = typeof map.getZoom === 'function' ? Number(map.getZoom()) : 17;
      map.flyTo({
        center: [ponto.lng, ponto.lat],
        zoom: Math.max(Number.isFinite(zoom) ? zoom : 17, 18),
        duration: 600
      });
    } catch (falha) {
      logger.warn('>>> [MAP] Falha ao centrar o ponto fraco:', falha);
    }
  }, []);

  /**
   * ROTA DE RETORNO — pontos fracos agrupados por endereço e ordenados por
   * proximidade a partir do centro do mapa. As marcas «revisitar» vêm do
   * armazenamento local do aparelho e sobrevivem ao fecho do mapa.
   */
  const rotaDeRetorno = useMemo(() => {
    let referencia: { lat: number; lng: number } | null = null;
    const map = mapInstance.current;
    if (showInfo && map && typeof map.getCenter === 'function') {
      try {
        const centro = map.getCenter();
        const lat = Number(centro?.lat);
        const lng = Number(centro?.lng);
        if (Number.isFinite(lat) && Number.isFinite(lng)) referencia = { lat, lng };
      } catch {
        referencia = null;
      }
    }
    return construirRotaDeRetorno(pontosFracos, {
      referencia,
      marcados: marcasDeRevisita
    });
  }, [showInfo, pontosFracos, marcasDeRevisita]);

  const alternarRevisita = useCallback((ponto: PontoFraco) => {
    setMarcasDeRevisita((atual) => {
      const proximo = alternarMarcaDeRevisita(atual, ponto.chave);
      gravarMarcasDeRevisita(proximo);
      return proximo;
    });
  }, []);

  /**
   * COLCHA HEXAGONAL H3 — um retalho por célula ocupada.
   *
   * As leituras do perímetro (as mesmas que desenham o contorno do endereço)
   * viram células da rede Uber H3: a cor mede a QUANTIDADE de ativos da célula,
   * o contorno de `cellsToMultiPolygon` é o perímetro real e a área sai de
   * `cellArea` em m². Substitui a malha quadrada desenhada à mão no MapLibre.
   */
  const pontosDaColchaH3 = useMemo<AssetScanPoint[]>(() => {
    const pontos: AssetScanPoint[] = [];
    resumoPorEndereco.forEach((dados, local) => {
      if (selectedLocation !== 'ALL' && local !== selectedLocation) return;
      dados.pontos.forEach((ponto, indice) => {
        pontos.push({
          id: `${local}#${indice}`,
          enderecoId: local,
          enderecoNome: local,
          lat: ponto.lat,
          lng: ponto.lng,
          accuracy: ponto.accuracy
        });
      });
    });
    return pontos;
  }, [resumoPorEndereco, selectedLocation]);

  /**
   * Os pontos que a colcha ACEITOU — a camada de pontos desenha estes, e não a
   * lista crua: um ponto recusado não pode aparecer sozinho no mapa, senão o
   * ecrã mostra um ativo que não conta para a área (e foi assim que duas
   * leituras com erro grande ficaram a dezenas de metros do retalho).
   *
   * Endereço com contorno marcado à mão: o desenho decide sozinho. O corte de
   * 20 m não tira o ativo que está dentro do polígono, e o ativo fora do
   * polígono sai mesmo que a precisão seja boa.
   */
  const pontosAceitosH3 = useMemo(
    () =>
      aceitarPontosDoContorno(
        filtrarPontosDoInventario(pontosDaColchaH3).validos,
        pontosDaColchaH3,
        contornosSalvos
      ),
    [pontosDaColchaH3, contornosSalvos]
  );

  // O pipeline H3 recebe os pontos JÁ aceites: assim o corte de 20 m não volta
  // a descartar o ativo que o contorno marcou como dentro.
  const inventarioH3 = useMemo(
    () => processarInventarioH3(pontosAceitosH3, { resolution: resolucaoH3 }),
    [pontosAceitosH3, resolucaoH3]
  );

  /** Qualidade do GPS da vista: mediana da precisão e leituras descartadas. */
  const qualidadeDoGpsDaVista = useMemo(
    () => qualidadeDoGps(pontosDaColchaH3),
    [pontosDaColchaH3]
  );

  /**
   * Todas as leituras do endereço acima do limite de precisão: a colcha fica
   * vazia e o ecrã tem de dizer PORQUÊ, em vez de aparecer limpo.
   */
  const avisoDePrecisaoDaColcha =
    inventarioH3.retalhos.length === 0
      ? avisoDeLeiturasForaDoLimite(qualidadeDoGpsDaVista)
      : null;

  /** As células herdam a cor fixa da área (GALPÃO, SALA, PÁTIO ou cor do id). */
  const colecaoDaColcha = useMemo(
    () =>
      colecaoDeCelulas(
        areasDaVista.flatMap((area) =>
          area.celulas.map((celula) => ({
            ...celula,
            properties: { ...celula.properties, areaColor: area.cor }
          }))
        )
      ),
    [areasDaVista]
  );

  /** Área que o cartão resumo mostra: a escolhida nos chips ou a maior. */
  const areaFoco =
    areasDaVista.find((area) => area.area.id === areaEmFoco) ?? areasDaVista[0] ?? null;

  /**
   * LEITURAS DA VISTA — contadas no recorte que o cartão descreve.
   *
   * Sem contorno fechado o cartão mostrava «0 ativos», mesmo com leituras no
   * endereço: o zero vinha da área (que só existe com leitura no retalho) e não
   * da vista. Estes números respondem à pergunta «quantas faltam».
   */
  const leiturasDaVista = useMemo(() => {
    let noRetalho = 0;
    let foraDoLimite = 0;
    resumoPorEndereco.forEach((dados, local) => {
      if (selectedLocation !== 'ALL' && local !== selectedLocation) return;
      noRetalho += dados.pontosNoRetalho.length;
      foraDoLimite += dados.pontos.length - dados.pontosNoRetalho.length;
    });
    return { noRetalho, foraDoLimite };
  }, [resumoPorEndereco, selectedLocation]);

  // Contorno marcado à mão já fecha a área: não se pedem leituras para a
  // fechar, mesmo que o endereço ainda tenha poucas.
  const leiturasParaFechar =
    areaFoco?.metodo === 'manual'
      ? 0
      : Math.max(
          0,
          PADROES_DAS_AREAS.minimoDeAtivos - (areaFoco?.ativos.length ?? leiturasDaVista.noRetalho)
        );

  const areaAtivaId = areaFoco?.area.id ?? '';

  /**
   * AS TRÊS CAMADAS DA VISTA DE ENDEREÇO, de baixo para cima:
   *   1. `area-colcha`    — colcha hexagonal RECORTADA dentro do contorno;
   *   2. `area-perimetro` — contorno real (côncavo; convexo como contingência),
   *      sólido a 2,5 px e com a cor única da área;
   *   3. `area-pontos`    — círculo preto de 3,5 px, com borda branca, no topo.
   * Nenhuma célula vazia fica fora dos pontos: a malha nasce recortada.
   */
  useEffect(() => {
    const map = mapInstance.current;
    if (!mapReady || !map) return;
    const visivel = heatmapMode === 'ADDRESS';
    const fontes: Array<[string, unknown]> = [
      ['areas-colcha-source', colecaoDaColcha],
      ['areas-perimetro-source', colecaoDePerimetros(areasDaVista)],
      ['areas-pontos-source', colecaoDeMicropontos(areasDaVista)]
    ];

    try {
      for (const [id, dados] of fontes) {
        const payload = dados as maplibregl.GeoJSONSourceSpecification['data'];
        const existente = map.getSource(id) as maplibregl.GeoJSONSource | undefined;
        if (existente) existente.setData(payload);
        else map.addSource(id, { type: 'geojson', data: payload });
      }

      if (!map.getLayer('area-colcha')) {
        map.addLayer({
          id: 'area-colcha',
          type: 'fill',
          source: 'areas-colcha-source',
          paint: {
            'fill-color': ['get', 'areaColor'] as unknown as maplibregl.ExpressionSpecification,
            'fill-opacity': 0.25,
            'fill-outline-color': 'rgba(255,255,255,0.6)'
          }
        });
      }
      if (!map.getLayer('area-perimetro')) {
        map.addLayer({
          id: 'area-perimetro',
          type: 'line',
          source: 'areas-perimetro-source',
          paint: {
            'line-color': ['get', 'areaColor'] as unknown as maplibregl.ExpressionSpecification,
            'line-width': 2.5,
            'line-opacity': 1
          }
        });
      }
      if (!map.getLayer('area-pontos')) {
        map.addLayer({
          id: 'area-pontos',
          type: 'circle',
          source: 'areas-pontos-source',
          paint: {
            'circle-radius': 3.5,
            'circle-color': '#000000',
            'circle-stroke-color': '#FFFFFF',
            'circle-stroke-width': 1
          }
        });
      }

      for (const id of ['area-colcha', 'area-perimetro', 'area-pontos']) {
        if (!map.getLayer(id)) continue;
        map.setLayoutProperty(id, 'visibility', visivel ? 'visible' : 'none');
        map.moveLayer(id);
      }
    } catch (erro) {
      logger.warn('>>> [MAP] Falha ao desenhar o perímetro real das áreas:', erro);
    }
  }, [mapReady, heatmapMode, areasDaVista, colecaoDaColcha]);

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
  }, [mapReady, heatmapMode, geojsonAssets, geojsonArea, geojsonGrid]);

  // Enquadrar a colcha do endereço escolhido (ou todos, em «TODOS»).
  //
  // Em ADDRESS o que está desenhado é o contorno H3, não a nuvem convexa: usar
  // a nuvem voltava a incluir a leitura que a colcha recusou por precisão e o
  // zoom afastava-se da sala que se quer ler (duas leituras más bastavam para
  // afastar tudo). A nuvem fica como contingência para quando não há células.
  const enquadramentoRef = useRef('');
  useEffect(() => {
    const map = mapInstance.current;
    if (!mapReady || !map || heatmapMode !== 'ADDRESS') return;

    const geometrias = areasDaVista
      .filter(
        (area): area is AreaProcessada & { poligono: NonNullable<AreaProcessada['poligono']> } =>
          !!area.poligono
      )
      .map(area => area.poligono.geometry);

    // CONTORNO FECHADO → enquadra a área. SEM CONTORNO → enquadra as leituras
    // aceites: com 1 ou 2 leituras o operador via o mapa no centro do país e o
    // cartão «sem área desenhada», sem forma de saber que o mapa não estava
    // onde ele bipou.
    const pares: number[][] = [];
    geometrias.forEach(geometria => {
      paresDaGeometria(geometria).forEach(pair => pares.push(pair));
    });
    if (geometrias.length === 0) {
      pontosAceitosH3.forEach(ponto => pares.push([ponto.lng, ponto.lat]));
    }

    const chave = `${selectedLocation}|${maxEdgeKm}|${areasDaVista.length}|${sourceAssets.length}|${pares.length}`;
    if (enquadramentoRef.current === chave) return;

    if (pares.length === 0) {
      // Sem uma única leitura: fica na âncora da filial, uma só vez.
      if (ancoraDaFilialDoContrato) {
        try {
          map.jumpTo({
            center: [ancoraDaFilialDoContrato.lng, ancoraDaFilialDoContrato.lat],
            zoom: 16
          });
          enquadramentoRef.current = chave;
        } catch (err) {
          logger.warn('>>> [MAP] Falha ao posicionar na âncora da filial:', err);
        }
      }
      return;
    }

    let minLng = Infinity;
    let minLat = Infinity;
    let maxLng = -Infinity;
    let maxLat = -Infinity;
    pares.forEach(([lng, lat]) => {
      if (!Number.isFinite(lng) || !Number.isFinite(lat)) return;
      minLng = Math.min(minLng, lng);
      minLat = Math.min(minLat, lat);
      maxLng = Math.max(maxLng, lng);
      maxLat = Math.max(maxLat, lat);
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
  }, [mapReady, heatmapMode, selectedLocation, maxEdgeKm, areasDaVista, sourceAssets, pontosAceitosH3, ancoraDaFilialDoContrato]);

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

      // A colcha e o seu perímetro vivem no overlay Deck.gl, não em fontes
      // MapLibre: não há malha quadrada nem GeoJSON de retalhos nesta vista.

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

      // 2-B. AS TRÊS CAMADAS DA VISTA (vista de Endereço) são MapLibre e são
      // aplicadas pelo efeito de `areasDaVista`; aqui só resta o mapa base.

      // 3. Gerenciar Camadas de Calor / Grade (SOBREPOSIÇÃO)
      const overlayLayers = ['heatmap-layer', 'grid-layer'];
      overlayLayers.forEach(lyr => {
        if (map.getLayer(lyr)) map.setLayoutProperty(lyr, 'visibility', 'none');
      });

      // A vista de Endereço NÃO desenha o heatmap radial: o calor é a malha de
      // retalhos acima (contagem por célula), não uma mancha genérica.
      if (heatmapMode === 'DENSITY' || heatmapMode === 'VALUE') {
        const gpuFilter = [
          'all',
          ['==', ['get', 'id_andar'], selectedFloor],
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
      if (!participaComContorno(a)) return;
      const local = localDoAtivo(a);
      if (filialDoLocal.has(local)) return;
      const nome = String(a.filial || filial || '').trim();
      if (nome) filialDoLocal.set(local, nome);
    });

    const grupos = new Map<string, { local: string; inventariados: number; comGps: number }[]>();
    const adicionar = (local: string, inventariados: number, comGps: number) => {
      const grupo = filialDoLocal.get(local) || String(filial ?? '').trim() || 'SEM FILIAL';
      const lista = grupos.get(grupo) ?? [];
      lista.push({ local, inventariados, comGps });
      grupos.set(grupo, lista);
    };
    resumoPorEndereco.forEach((dados, local) =>
      adicionar(local, dados.inventariados, dados.pontos.length)
    );
    // Endereço só com contorno à mão continua escolhível: é o desenho que o
    // operador quer ver enquadrado, mesmo sem ativos lidos no local.
    contornoPorLocal.forEach((_contorno, local) => {
      if (!resumoPorEndereco.has(local)) adicionar(local, 0, 0);
    });

    return Array.from(grupos.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([grupo, locais]) => ({
        filial: grupo,
        locais: locais.sort((x, y) => y.comGps - x.comGps || x.local.localeCompare(y.local))
      }));
  }, [sourceAssets, resumoPorEndereco, contornoPorLocal, filial, participaComContorno]);

  // Contagem REAL por origem entre os conferidos. Os números nas etiquetas
  // (200/400/600) eram códigos de movimento do ERP e liam-se como quantidade de
  // ativos; o 800 (automação de impairment) não tinha opção nenhuma.
  const origensContadas = useMemo(() => {
    const contagem = new Map<string, number>();
    sourceAssets.forEach(a => {
      if (!participaComContorno(a)) return;
      const chave = origemDoAtivo(a);
      contagem.set(chave, (contagem.get(chave) ?? 0) + 1);
    });
    return contagem;
  }, [sourceAssets, participaComContorno]);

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
      if (participaComContorno(a) && temPontoNoMapa(a)) total += 1;
    });
    return total;
  }, [sourceAssets, participaComContorno, temPontoNoMapa]);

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
    const pontos = sourceAssets
      .filter(participaComContorno)
      .map(a => pontoDoMapa(a))
      .filter(Boolean) as Array<{ lat: number; lng: number }>;
    const centro = centroDosPontos(pontos);
    if (centro) return [centro.lat, centro.lng] as [number, number];
    if (ancoraDaFilialDoContrato) {
      return [ancoraDaFilialDoContrato.lat, ancoraDaFilialDoContrato.lng] as [number, number];
    }
    return [-15.7939, -47.8828] as [number, number];
  }, [sourceAssets, ancoraDaFilialDoContrato, participaComContorno, pontoDoMapa]);

  /** Zoom de abertura: rua quando o centro é a âncora, cidade quando há leituras. */
  const initialZoom = useMemo(() => {
    const pontos = sourceAssets.filter(participaComContorno).map(a => pontoDoMapa(a)).filter(Boolean);
    if (pontos.length > 0) return 15;
    return ancoraDaFilialDoContrato ? 16 : 4;
  }, [sourceAssets, ancoraDaFilialDoContrato, participaComContorno, pontoDoMapa]);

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

      // As leituras do laudo são as MESMAS que o ecrã desenha: `pontosAceitosH3`
      // (sem as leituras fora do contorno e, nos endereços sem contorno, sem as
      // leituras acima de 20 m) e, quando o laudo é de um endereço só,
      // recortadas a esse endereço. Antes vinha `resumoPorEndereco`, que ainda
      // inclui leituras que o mapa não mostrava.
      const pontosDosAtivos: PontoDoMapa[] = recortado
        ? pontosAceitosH3.filter(ponto => ponto.enderecoNome === localDoLaudo)
        : pontosAceitosH3;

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

      // Com contorno marcado à mão, a contagem de «fora» sai da classificação
      // ponto-no-polígono (sem folga de precisão), não da diferença contra o
      // filtro de precisão de 20 m.
      const foraDoPerimetro = doEndereco
        ? doEndereco.temContorno
          ? doEndereco.foraDoContorno
          : Math.max(0, doEndereco.inventariadosDaOrigem - resumo.ativosNoPerimetro)
        : 0;
      let rodapeDoLaudo: string;
      if (doEndereco?.temContorno) {
        const partes: string[] = [];
        if (foraDoPerimetro > 0) partes.push(`${foraDoPerimetro} com GPS fora do contorno`);
        if (doEndereco.semGps > 0) partes.push(`${doEndereco.semGps} sem GPS`);
        rodapeDoLaudo =
          partes.length === 0
            ? 'Todos os inventariados do endereço estão dentro do contorno marcado.'
            : `${partes.join(' e ')} de ${doEndereco.inventariadosDaOrigem} inventariado(s); os restantes estão dentro do contorno.`;
      } else {
        rodapeDoLaudo =
          foraDoPerimetro > 0
            ? `${foraDoPerimetro} conferido(s) deste endereço ficaram fora do perímetro (sem GPS, precisão acima de ${PRECISAO_MAXIMA_M} m ou excluídos pelos filtros activos).`
            : 'Todos os conferidos do endereço entram no perímetro com os filtros activos.';
      }
      ctx.fillStyle = '#64748B';
      ctx.font = '500 15px system-ui, -apple-system, sans-serif';
      ctx.fillText(
        truncarNoCanvas(
          ctx,
          'Colcha: contorno marcado à mão (ou nuvem convexa + folga; círculo com menos de 3 leituras, marcado ≈). Calor = densidade dos ativos inventariados.',
          LAUDO.largura - LAUDO.margem * 2
        ),
        LAUDO.margem,
        LAUDO.altura - 58
      );
      ctx.fillText(
        truncarNoCanvas(ctx, rodapeDoLaudo, LAUDO.largura - LAUDO.margem * 2),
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
        ) : leituraDaBase.erro && sourceAssets.length === 0 ? (
          <div id="mapa-read-error" role="alert" className="absolute inset-0 flex flex-col items-center justify-center bg-slate-950/85 backdrop-blur-sm p-10 text-center z-10">
            <div className="w-16 h-16 bg-amber-500/10 rounded-2xl flex items-center justify-center border border-amber-500/30 mb-5">
              <MapIcon size={26} className="text-amber-400" />
            </div>
            <p className="text-[10px] font-black uppercase tracking-widest text-amber-300">Falha ao Ler a Base Local</p>
            <p className="mt-2 text-[10px] font-bold text-white/60 leading-relaxed max-w-[260px]">
              {leituraDaBase.erro}
            </p>
            <button
              id="mapa-read-retry"
              onClick={leituraDaBase.recarregar}
              className="mt-5 px-5 py-3 rounded-xl bg-cyan-400 text-slate-950 text-[10px] font-black uppercase tracking-widest active:scale-95 transition-all"
            >
              Tentar novamente
            </button>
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

        {/* CARD RESUMO DA ÁREA — acima do chip «N por enviar».
            O chip fica em `5.5rem` da base e cresce até ~100 px (com o botão).
            O card parte do mesmo `5.5rem` e soma 7.5rem, por isso nunca entra
            na faixa do chip, com ou sem safe-area. */}
        {heatmapMode === 'ADDRESS' && (
          <div
            data-testid="card-resumo-area"
            className="absolute z-[1001] rounded-2xl border border-border bg-surface px-3 py-2.5 text-ink shadow-xl"
            style={{
              bottom: 'calc(env(safe-area-inset-bottom, 0px) + 5.5rem + 7.5rem)',
              left: 16,
              right: 16
            }}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <span
                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ background: areaFoco?.cor ?? '#64748B' }}
                  aria-hidden
                />
                <span className="truncate text-[11px] font-black uppercase tracking-tight">
                  {areaFoco?.area.name ?? 'Sem área desenhada'}
                </span>
              </div>
              <span className="shrink-0 text-[9px] font-bold text-ink-muted">
                {areasDaVista.length} área(s)
              </span>
            </div>

            <div className="mt-1.5 flex items-center justify-between gap-2">
              <div className="flex items-center gap-3 text-[9px] font-bold uppercase tracking-wider text-ink-muted">
                <span>{areaFoco?.ativos.length ?? leiturasDaVista.noRetalho} ativos</span>
                {/* Área ainda aberta não tem 0 m²: não tem contorno fechado. */}
                <span>{areaFoco && !areaFoco.poligono
                  ? 'sem contorno'
                  : areaFoco
                    ? formatarAreaInventariada(areaFoco.areaM2)
                    : `${PADROES_DAS_AREAS.minimoDeAtivos} leituras para fechar`}</span>
              </div>
              <div className="flex items-center gap-1">
                <span className="mr-1 text-[8px] font-black uppercase tracking-widest text-ink-muted">
                  {(maxEdgeKm * 1000).toFixed(0)} m
                </span>
                <button
                  type="button"
                  aria-label="Diminuir aresta do contorno"
                  onClick={() => setMaxEdgeKm((atual) => ajustarMaxEdgeKm(atual, -1))}
                  className="h-7 w-7 rounded-lg border border-border text-sm font-black leading-none active:scale-95"
                >
                  −
                </button>
                <button
                  type="button"
                  aria-label="Aumentar aresta do contorno"
                  onClick={() => setMaxEdgeKm((atual) => ajustarMaxEdgeKm(atual, 1))}
                  className="h-7 w-7 rounded-lg border border-border text-sm font-black leading-none active:scale-95"
                >
                  +
                </button>
              </div>
            </div>

            {(!areaFoco || !areaFoco.poligono) && (
              <p className="mt-1.5 text-[9px] font-bold uppercase leading-snug tracking-wide text-ink-muted">
                {leiturasParaFechar > 0
                  ? `Faltam ${leiturasParaFechar} ${leiturasParaFechar === 1 ? 'leitura' : 'leituras'} com GPS para fechar o contorno${leiturasDaVista.foraDoLimite > 0 ? ` · ${leiturasDaVista.foraDoLimite} fora do limite de precisão` : ''}`
                  : 'As leituras não fecham contorno: repita parado, com melhor sinal, antes de bipar.'}
              </p>
            )}

            {areasDaVista.length > 1 && (
              <div className="mt-1.5 flex gap-1.5 overflow-x-auto pb-0.5">
                {areasDaVista.map((area) => (
                  <button
                    key={area.area.id}
                    type="button"
                    onClick={() => setAreaEmFoco(area.area.id)}
                    aria-pressed={area.area.id === areaAtivaId}
                    className={`flex shrink-0 items-center gap-1 rounded-full border px-2 py-1 text-[8px] font-black uppercase tracking-wider ${
                      area.area.id === areaAtivaId
                        ? 'border-ink text-ink'
                        : 'border-border text-ink-muted'
                    }`}
                  >
                    <span
                      className="h-2 w-2 rounded-full"
                      style={{ background: area.cor }}
                      aria-hidden
                    />
                    {area.area.name}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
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
                
                {filial && (
                  <div className="flex items-center space-x-1 bg-cyan-500/20 px-2 py-0.5 rounded-full border border-cyan-400/30" title="Filial activa do contrato de trabalho">
                    <MapIcon size={10} className="text-cyan-300" />
                    <span className="text-[8px] font-bold text-cyan-300 uppercase tracking-widest">Filial {filial}</span>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Segmented Control (ENDEREÇO, CALOR, GRADE, ÁREA, VALOR).
              Cada botão leva o seu «hint»: em ecrã pequeno o rótulo está
              escondido e o ícone sozinho não diz o que o modo desenha. */}
          <div className="bg-[#1E293B]/90 backdrop-blur-md p-1 rounded-xl shadow-2xl border border-white/5 flex items-center ml-2">
            {[
              {
                id: 'ADDRESS',
                label: 'Endereço',
                icon: Hexagon,
                hint: 'Perímetro real de cada área a partir do GPS dos ativos (côncavo; convexo quando o côncavo não fecha), com malha hexagonal de 3 m recortada dentro do contorno.'
              },
              {
                id: 'DENSITY',
                label: 'Calor',
                icon: Flame,
                hint: 'Mancha de calor radial: quanto mais ativos lidos no mesmo ponto, mais quente a área.'
              },
              {
                id: 'GRID',
                label: 'Grade',
                icon: Box,
                hint: 'Malha fixa de ~20 m: cada quadrado mostra quantos ativos foram lidos dentro dele.'
              },
              {
                id: 'AREA',
                label: 'Área',
                icon: MapIcon,
                hint: 'Contorno convexo da área ocupada por cada localidade — precisa de 3 ou mais leituras GPS.'
              },
              {
                id: 'VALUE',
                label: 'Valor',
                icon: Activity,
                hint: 'Mancha de calor ponderada pelo valor de aquisição: mostra onde o capital está concentrado.'
              }
            ].map((mode) => (
              <button
                key={mode.id}
                onClick={() => setHeatmapMode(mode.id as MapHeatmapMode)}
                title={mode.hint}
                aria-label={`${mode.label}: ${mode.hint}`}
                aria-pressed={heatmapMode === mode.id}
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

      {/* Botão de Filtros Flutuante (ilhas) */}
      <div className="absolute top-32 left-6 z-[1001]">
        <button
          onClick={() => setIsFilterModalOpen(true)}
          className="bg-surface/95 text-ink shadow-md border border-ink-muted px-4 py-2.5 rounded-2xl flex items-center space-x-3 active:scale-95 transition-all group"
        >
          <div className="relative">
            <SlidersHorizontal size={16} className="text-[#3B82F6] group-hover:rotate-12 transition-transform" />
            {activeFiltersCount > 0 && (
              <div className="absolute -top-2 -right-2 w-4 h-4 bg-[#3B82F6] rounded-full flex items-center justify-center border-2 border-[#0F172A]">
                <span className="text-[8px] font-black text-white">{activeFiltersCount}</span>
              </div>
            )}
          </div>
          <span className="text-[10px] font-bold text-ink uppercase tracking-widest">Filtros</span>
          <ChevronDown size={12} className="text-ink-muted" />
        </button>
      </div>

      {/* Resolução do retalho: automática — 13 (zoom < 18) ou 14 (zoom >= 18),
          sem botão manual. O valor inicial (RESOLUCAO_PADRAO = 13) só é usado antes
          da primeira leitura do zoom, quando o mapa ainda não reports seu nível. */}

      {/* Endereços do inventário em andamento: a vista de calor é recortada
          pelo perímetro do endereço escolhido. */}
      {heatmapMode === 'ADDRESS' && avisoDePrecisaoDaColcha && (
        <div className="absolute bottom-80 left-0 right-0 z-[1001] px-5 pointer-events-none">
          <div className="pointer-events-auto rounded-2xl border border-amber-400/30 bg-[#1E293B]/95 backdrop-blur-md px-4 py-3 shadow-2xl">
            <p className="text-[9px] font-black uppercase tracking-widest text-amber-300">
              Leituras fora do limite de precisão
            </p>
            <p className="mt-1 text-[10px] font-medium text-white/60 leading-snug">
              {avisoDePrecisaoDaColcha}
            </p>
          </div>
        </div>
      )}

      {heatmapMode === 'ADDRESS' && semGpsNoInventario && (
        <div className="absolute bottom-80 left-0 right-0 z-[1001] px-5 pointer-events-none">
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
        <div className="absolute bottom-80 left-0 right-0 z-[1001] px-5 pointer-events-none">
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
        <div className="absolute bottom-80 left-0 right-0 z-[1001] px-5 pointer-events-none">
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

      {/* Contorno marcado à mão não é «sem leitura»: o desenho existe e é desenhado. */}
      {heatmapMode === 'ADDRESS' && enderecoEscolhidoSemLeitura && !semGpsNoInventario && !contornoPorLocal.has(selectedLocation) && (
        <div className="absolute bottom-96 left-0 right-0 z-[1001] px-5 pointer-events-none">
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

      {/* Os cartões de filtro por endereço saíram: com milhares de endereços
          (7063 ativos, 2393 sem GPS) a barra rolava sem fim e não se usava. O
          recorte por endereço continua no modal de Filtros («Localidade»); a
          selecção actual segue a desenhar o perímetro e o laudo. */}

      {/* Botão de Informações (Canto Inferior Direito) — único controlo
          flutuante: o «Laudo PNG» passou para dentro do painel. */}
      <div className="absolute bottom-10 right-6 z-[1001] flex flex-col items-end space-y-3">
        {!showInfo && (
          <button 
            onClick={() => setShowInfo(true)}
            aria-label="Informações do mapa"
            title="Informações do mapa — retalhos, área e laudo PNG"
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
                  <label className="text-[9px] font-black text-white/40 uppercase tracking-widest ml-1">Origem dos itens inventariados</label>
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
                  <p className="text-[9px] font-medium text-white/40 ml-1 leading-snug">
                    A tela que conferiu o item — INVENTÁRIO ou CONCILIAÇÃO POR CONTAS. Edições
                    posteriores noutra tela não mudam esta origem.
                  </p>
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
                      : ativosComPontoDaVista.length}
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
                <div className="mb-6 flex flex-wrap items-center justify-between gap-2 px-1 text-[9px] font-bold text-slate-400 uppercase tracking-widest">
                  <span>
                    Inventariados no endereço{' '}
                    <span className="text-white">{resumoDoPerimetro.inventariados}</span>
                  </span>
                  <span>
                    Hexágonos{' '}
                    <span className="text-white">
                      {areasDaVista.reduce((soma, area) => soma + area.celulas.length, 0)}
                    </span>
                  </span>
                  <span>
                    Área real{' '}
                    <span className="text-cyan-300">
                      {formatarAreaInventariada(
                        areasDaVista.reduce((soma, area) => soma + area.areaM2, 0)
                      )}
                    </span>
                  </span>
                  {/* Qualidade do GPS que desenhou a colcha: a mediana mostra o
                      erro típico da leitura e o descarte explica a diferença
                      entre «inventariados» e «no retalho». */}
                  <span>
                    GPS{' '}
                    <span className="text-white">
                      {qualidadeDoGpsDaVista.precisaoMedianaM === null
                        ? 'sem precisão'
                        : `±${qualidadeDoGpsDaVista.precisaoMedianaM} m`}
                    </span>
                  </span>
                  {qualidadeDoGpsDaVista.descartadas > 0 && !contornoDaVista.temContorno && (
                    <span className="text-amber-300">
                      {qualidadeDoGpsDaVista.descartadas}{' '}
                      {qualidadeDoGpsDaVista.descartadas === 1 ? 'leitura' : 'leituras'} acima de 20 m
                    </span>
                  )}
                </div>
              )}

              {heatmapMode === 'ADDRESS' && contornoDaVista.temContorno && (
                <div className="mb-6 flex flex-wrap items-center justify-between gap-2 px-1 text-[9px] font-bold text-slate-400 uppercase tracking-widest">
                  <span>
                    Dentro do contorno{' '}
                    <span className="text-white">{contornoDaVista.dentro}</span> de{' '}
                    {contornoDaVista.inventariadosDaOrigem}
                  </span>
                  {contornoDaVista.fora > 0 && (
                    <span className="text-amber-300">
                      {contornoDaVista.fora} fora do contorno
                    </span>
                  )}
                  {contornoDaVista.semGps > 0 && (
                    <span className="text-amber-300">{contornoDaVista.semGps} sem GPS</span>
                  )}
                </div>
              )}

              {pontosFracos.length > 0 && (
                <div className="mb-6 space-y-2" data-testid="pontos-fracos">
                  <div className="flex items-center justify-between gap-3">
                    <p className="text-[8px] font-black text-amber-300 uppercase tracking-widest">
                      Pontos fracos · {pontosFracos.length}
                    </p>
                    <span className="text-[8px] font-bold text-white/30 uppercase tracking-widest">
                      Rota de retorno
                    </span>
                  </div>
                  <p className="text-[9px] font-medium text-white/50 leading-snug">
                    Agrupado por endereço e ordenado por proximidade. Toque num item para centrar o
                    mapa; use «Revisitar» para marcar o ponto para nova leitura.
                  </p>
                  <div className="max-h-64 space-y-3 overflow-y-auto pr-1">
                    {rotaDeRetorno.map(grupo => (
                      <div
                        key={grupo.local}
                        data-testid={`grupo-pontos-fracos-${grupo.local}`}
                        className="space-y-1"
                      >
                        <div className="flex items-center justify-between gap-2 border-b border-white/10 pb-1">
                          <p className="truncate text-[9px] font-black uppercase tracking-widest text-white/60">
                            {grupo.ordem}. {grupo.local}
                          </p>
                          <span className="shrink-0 text-[8px] font-bold uppercase tracking-wider text-white/30">
                            {grupo.pontos.length}{' '}
                            {grupo.pontos.length === 1 ? 'ponto' : 'pontos'}
                            {grupo.distanciaM > 0 ? ` · ${formatarDistanciaDaRota(grupo.distanciaM)}` : ''}
                          </span>
                        </div>
                        {grupo.pontos.map(({ ponto, ordem, distanciaAnteriorM, revisitar }) => (
                          <div
                            key={ponto.chave}
                            data-testid={`ponto-fraco-${ponto.chave}`}
                            className={`flex items-center gap-1.5 rounded-lg px-1.5 py-1 transition-all ${
                              revisitar ? 'bg-amber-400/10 ring-1 ring-amber-400/30' : 'bg-white/5'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => centrarNoPontoFraco(ponto)}
                              title={`Centrar no ponto de ${ponto.etiqueta || ponto.local}`}
                              className="min-w-0 flex-1 text-left flex items-center justify-between gap-2 hover:bg-white/10 active:scale-[0.99] rounded-md px-1 py-0.5 transition-all"
                            >
                              <span className="min-w-0 flex flex-col">
                                <span className="truncate text-[10px] font-bold uppercase tracking-wider text-white/80">
                                  {ordem}. {ponto.etiqueta || 'Sem etiqueta'}
                                  {distanciaAnteriorM > 0 && (
                                    <span className="text-white/35">
                                      {' '}· {formatarDistanciaDaRota(distanciaAnteriorM)}
                                    </span>
                                  )}
                                </span>
                                {ponto.descricao && (
                                  <span className="truncate text-[9px] text-white/40">
                                    {ponto.descricao}
                                  </span>
                                )}
                              </span>
                              <span
                                className={`shrink-0 text-[9px] font-black uppercase tracking-wider ${
                                  ponto.motivo === 'pino_manual' ? 'text-cyan-300' : 'text-amber-300'
                                }`}
                              >
                                {ponto.motivo === 'pino_manual'
                                  ? 'Pino manual'
                                  : `GPS ±${Math.round(ponto.accuracy ?? 0)} m`}
                              </span>
                            </button>
                            <button
                              type="button"
                              onClick={() => alternarRevisita(ponto)}
                              aria-pressed={revisitar}
                              aria-label={revisitar ? 'Retirar marca de revisita' : 'Marcar ponto para revisita'}
                              title={revisitar ? 'Marcado para nova leitura' : 'Marcar para nova leitura'}
                              className={`shrink-0 rounded-md px-1.5 py-1 text-[8px] font-black uppercase tracking-wider transition-all active:scale-95 ${
                                revisitar
                                  ? 'bg-amber-400 text-[#0F172A]'
                                  : 'bg-white/5 text-white/50 hover:bg-white/10 hover:text-white'
                              }`}
                            >
                              {revisitar ? '✓ Revisitar' : 'Revisitar'}
                            </button>
                          </div>
                        ))}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {heatmapMode === 'ADDRESS' && (retalhos.length > 0 || resumoDoPerimetro.ativosNoPerimetro > 0) && (
                <div className="mb-6 space-y-2">
                  <div className="flex items-center justify-between gap-3">
                    <p className="text-[8px] font-black text-white/30 uppercase tracking-widest">
                      Retalhos visíveis
                    </p>
                    {resumoDoPerimetro.ativosNoPerimetro > 0 && (
                      <button
                        onClick={() => { void descarregarLaudo(); }}
                        disabled={isExporting}
                        title="Gravar o perímetro, o calor e o resumo em PNG (Documentos/GBR_KARDEK_DATA no aparelho)"
                        className="shrink-0 h-9 pl-3 pr-3.5 bg-[#22D3EE] text-[#0F172A] rounded-xl flex items-center space-x-2 active:scale-95 transition-all hover:bg-[#67E8F9] disabled:opacity-60"
                      >
                        {isExporting
                          ? <Loader2 size={14} strokeWidth={2.4} className="animate-spin" />
                          : <Download size={14} strokeWidth={2.4} />}
                        <span className="text-[9px] font-black uppercase tracking-widest">Laudo PNG</span>
                      </button>
                    )}
                  </div>
                  {avisoDoLaudo && (
                    <p
                      className={`text-[9px] font-bold uppercase tracking-wide leading-snug ${
                        avisoDoLaudo.erro ? 'text-red-300' : 'text-emerald-300'
                      }`}
                    >
                      {avisoDoLaudo.texto}
                    </p>
                  )}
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
                        {areaDoRetalho(retalho)} · {retalho.inventariados}{' '}
                        {retalho.inventariados === 1 ? 'ativo' : 'ativos'}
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
                    ? 'Cada área tem o seu contorno real (côncavo; convexo quando o côncavo não fecha) e uma malha hexagonal de 3 m recortada dentro dele. Os pontos pretos são as leituras aceites.'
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
