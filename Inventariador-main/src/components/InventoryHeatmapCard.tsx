/**
 * MAPA DE CALOR — ENDEREÇOS INVENTARIADOS (colcha hexagonal H3)
 * ============================================================================
 * O mapa deixa de ser uma malha quadrada desenhada à mão no MapLibre e passa a
 * ser uma rede hexagonal Uber H3 renderizada em WebGL pelo Deck.gl, sobre o
 * MapLibre:
 *
 *   - Camada 1 `inventory-patchwork-layer` — H3HexagonLayer: um retalho por
 *     célula ocupada, cor pela QUANTIDADE de ativos e costura branca nítida;
 *     em 3D a altura é `assetCount * 2` metros.
 *   - Camada 2 `address-boundary-layer` — GeoJsonLayer: o contorno externo do
 *     endereço que `cellsToMultiPolygon` fechou (nada de nuvem convexa).
 *   - Camada 3 `asset-points-layer` — ScatterplotLayer: os pontos GPS exatos,
 *     só a partir do zoom 17, para não poluir a leitura da colcha.
 *
 * A matemática está em `utils/h3InventoryProcessor.ts`; aqui só há ecrã. Sem
 * WebGL (jsdom, aparelho antigo) o cartão continua a mostrar os totais e diz
 * que o mapa não desenhou — nunca finge uma colcha que não existe.
 *
 * Nada de valores financeiros: o calor mede ativos, não R$.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import maplibregl from 'maplibre-gl';
import type { StyleSpecification } from 'maplibre-gl';
import { MapboxOverlay } from '@deck.gl/mapbox';
import { H3HexagonLayer } from '@deck.gl/geo-layers';
import { GeoJsonLayer, ScatterplotLayer } from '@deck.gl/layers';
import type { Layer, PickingInfo } from '@deck.gl/core';
import { Box, Layers, Map as MapIcon, Satellite, Square, X } from 'lucide-react';
import { logger } from '../utils/logger';
import { DISTRITO_INDUSTRIAL_DEMO } from '../utils/h3Demo';
import {
  CORES_DO_CALOR,
  avisoDeLeiturasForaDoLimite,
  formatarAreaInventariada,
  processarInventarioH3,
  qualidadeDoGps,
  RESOLUCOES_DO_RETALHO,
  RESOLUCAO_PADRAO,
  corDoRetalho,
  filtrarPontosDoInventario,
  type AssetScanPoint,
  type ResolucaoDoRetalho,
  type RetalhoH3
} from '../utils/h3InventoryProcessor';

interface InventoryHeatmapCardProps {
  /** Título do cartão. */
  titulo?: string;
  /**
   * Leituras reais (`_localMaster`/endereço + GPS). Omitir a prop deixa o
   * cartão vazio à espera do botão de demonstração; passar uma lista, mesmo
   * vazia, é sempre dado real.
   */
  pontos?: AssetScanPoint[];
}

interface DicaDoRetalho {
  x: number;
  y: number;
  retalho: RetalhoH3;
}

/**
 * ENDEREÇO TOCADO — o que o cartão do rodapé mostra.
 *
 * Em ecrã touch não existe hover contínuo: sem este estado, tocar num hexágono
 * não dava informação nenhuma. `ativosNoRetalho` é `null` quando o toque caiu no
 * contorno do endereço (aí não há um retalho específico).
 */
interface EnderecoTocado {
  enderecoId: string;
  enderecoNome: string;
  totalAtivosNoEndereco: number;
  ativosNoRetalho: number | null;
  areaM2: number;
}

/** Propriedades que o `GeoJsonLayer` do perímetro devolve no `pick`. */
interface PropriedadesDoPerimetro {
  enderecoId: string;
  enderecoNome: string;
  areaTotalM2: number;
  totalAtivos: number;
}

/** Mapa limpo, sem token: estilos vetoriais públicos do OpenFreeMap. */
const ESTILO_MAPA = 'https://tiles.openfreemap.org/styles/positron';

/** Satélite gratuito (Esri World Imagery) — visão dos telhados e galpões. */
const ESTILO_SATELITE: StyleSpecification = {
  version: 8,
  sources: {
    'esri-imagery': {
      type: 'raster',
      tiles: [
        'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'
      ],
      tileSize: 256,
      maxzoom: 19,
      attribution: 'Esri, Maxar, Earthstar Geographics'
    }
  },
  layers: [{ id: 'esri-imagery', type: 'raster', source: 'esri-imagery' }]
};

/** Centro inicial: distrito industrial de Goiânia (onde o demo vive). */
const CENTRO_INICIAL: [number, number] = [-49.2602, -16.6798];

/**
 * Botão segmentado do cartão — um só estilo para toda a barra.
 *
 * O inativo leva fundo escuro translúcido com desfoque para ficar legível
 * tanto sobre o mapa limpo (claro) como sobre o satélite; o ativo mantém o
 * destaque azul com sombra.
 */
const BotaoSegmentado: React.FC<{
  ativo: boolean;
  onClick: () => void;
  rotulo: string;
  dica?: string;
  children: React.ReactNode;
}> = ({ ativo, onClick, rotulo, dica, children }) => (
  <button
    type="button"
    onClick={onClick}
    aria-pressed={ativo}
    aria-label={rotulo}
    title={dica ?? rotulo}
    className={`px-2.5 py-2 rounded-xl text-[9px] font-black uppercase tracking-widest border flex items-center gap-1 transition-colors ${
      ativo
        ? 'bg-blue-600 text-white border-transparent shadow-md'
        : 'bg-slate-900/75 text-white backdrop-blur-md border-white/15 hover:bg-slate-900/90'
    }`}
  >
    {children}
  </button>
);

export const InventoryHeatmapCard: React.FC<InventoryHeatmapCardProps> = ({
  titulo,
  pontos
}) => {
  const [resolucao, setResolucao] = useState<ResolucaoDoRetalho>(RESOLUCAO_PADRAO);
  const [satelite, setSatelite] = useState(false);
  const [tresD, setTresD] = useState(false);
  const [dados, setDados] = useState<AssetScanPoint[]>(() => pontos ?? []);
  const [pronto, setPronto] = useState(false);
  const [mostrarPontos, setMostrarPontos] = useState(false);
  const [dica, setDica] = useState<DicaDoRetalho | null>(null);
  const [enderecoTocado, setEnderecoTocado] = useState<EnderecoTocado | null>(null);

  const contentorRef = useRef<HTMLDivElement | null>(null);
  const mapaRef = useRef<maplibregl.Map | null>(null);
  const overlayRef = useRef<MapboxOverlay | null>(null);
  const estiloAplicadoRef = useRef(false);

  // Leitura real que chega depois (Dexie é assíncrono) substitui o estado.
  useEffect(() => {
    if (pontos) setDados(pontos);
  }, [pontos]);

  // ── Pipeline espacial (memoizado pela entrada) ─────────────────────────
  const inventario = useMemo(
    () => processarInventarioH3(dados, { resolution: resolucao }),
    [dados, resolucao]
  );

  const enderecoPorId = useMemo(
    () => new Map(inventario.enderecos.map(endereco => [endereco.enderecoId, endereco])),
    [inventario]
  );

  const pontosFiltrados = useMemo(() => filtrarPontosDoInventario(dados).validos, [dados]);
  const qualidade = useMemo(() => qualidadeDoGps(dados), [dados]);

  /**
   * Todas as leituras acima do limite de precisão: o cartão fica sem colcha e
   * tem de dizer porquê. Sem isto, o mapa vazio lia-se como «não há dados».
   */
  const avisoDePrecisao =
    inventario.retalhos.length === 0 ? avisoDeLeiturasForaDoLimite(qualidade) : null;

  // ── Mapa + overlay Deck.gl (cria-se uma vez) ───────────────────────────
  useEffect(() => {
    const contentor = contentorRef.current;
    if (!contentor) return;

    let mapa: maplibregl.Map;
    try {
      mapa = new maplibregl.Map({
        container: contentor,
        style: ESTILO_MAPA,
        center: CENTRO_INICIAL,
        zoom: 14,
        attributionControl: { compact: true }
      });
    } catch (erro) {
      // Sem WebGL o cartão continua a mostrar os números.
      logger.warn('>>> [H3] MapLibre indisponível; o resumo continua a ser calculado:', erro);
      return;
    }

    mapaRef.current = mapa;
    try {
      mapa.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
    } catch {
      /* controlo opcional: sem ele o mapa continua a desenhar */
    }

    mapa.on('load', () => {
      try {
        const overlay = new MapboxOverlay({ interleaved: false, layers: [] });
        mapa.addControl(overlay);
        overlayRef.current = overlay;
        setPronto(true);
      } catch (erro) {
        logger.warn('>>> [H3] Deck.gl indisponível; a colcha não foi desenhada:', erro);
      }
    });

    mapa.on('zoom', () => setMostrarPontos(mapa.getZoom() > 17));
    mapa.on('error', evento => {
      logger.warn('>>> [H3] Erro não-fatal do MapLibre:', evento?.error?.message);
    });

    return () => {
      setPronto(false);
      overlayRef.current = null;
      mapaRef.current = null;
      mapa.remove();
    };
  }, []);

  // ── Base mapa ↔ satélite ───────────────────────────────────────────────
  useEffect(() => {
    const mapa = mapaRef.current;
    if (!mapa || !pronto) return;
    // O primeiro `pronto` não troca de estilo: o mapa já nasceu no limpo.
    if (!estiloAplicadoRef.current) {
      estiloAplicadoRef.current = true;
      return;
    }
    mapa.setStyle(satelite ? ESTILO_SATELITE : ESTILO_MAPA);
  }, [satelite, pronto]);

  // ── Enquadramento automático nos endereços carregados ──────────────────
  useEffect(() => {
    const mapa = mapaRef.current;
    if (!mapa || !pronto || dados.length === 0) return;

    let minLng = Infinity;
    let minLat = Infinity;
    let maxLng = -Infinity;
    let maxLat = -Infinity;
    for (const ponto of dados) {
      if (!Number.isFinite(ponto.lat) || !Number.isFinite(ponto.lng)) continue;
      minLng = Math.min(minLng, ponto.lng);
      minLat = Math.min(minLat, ponto.lat);
      maxLng = Math.max(maxLng, ponto.lng);
      maxLat = Math.max(maxLat, ponto.lat);
    }
    if (![minLng, minLat, maxLng, maxLat].every(Number.isFinite)) return;

    try {
      mapa.fitBounds(
        [
          [minLng, minLat],
          [maxLng, maxLat]
        ],
        { padding: 48, maxZoom: 18, duration: 600 }
      );
    } catch (erro) {
      logger.warn('>>> [H3] fitBounds falhou (mapa ainda sem dimensão?):', erro);
    }
  }, [pronto, dados]);

  // ── Camadas do Deck.gl ─────────────────────────────────────────────────
  const camadas = useMemo<Layer[]>(() => {
    const colcha = new H3HexagonLayer<RetalhoH3>({
      id: 'inventory-patchwork-layer',
      data: inventario.retalhos,
      getHexagon: (retalho: RetalhoH3) => retalho.h3Index,
      filled: true,
      extruded: tresD,
      getElevation: (retalho: RetalhoH3) => (tresD ? retalho.assetCount * 2 : 0),
      getFillColor: (retalho: RetalhoH3) => corDoRetalho(retalho.assetCount),
      stroked: true,
      getLineColor: [255, 255, 255, 140],
      lineWidthMinPixels: 1,
      pickable: true,
      autoHighlight: true,
      highlightColor: [255, 255, 255, 90],
      onHover: (info: PickingInfo<RetalhoH3>) => {
        if (!info.object) {
          setDica(null);
          return;
        }
        setDica({ x: info.x, y: info.y, retalho: info.object });
      },
      // Touch não tem hover: o toque no hexágono abre o mini-card do rodapé.
      onClick: (info: PickingInfo<RetalhoH3>) => {
        const retalho = info.object;
        if (!retalho) return;
        const endereco = enderecoPorId.get(retalho.enderecoId);
        setEnderecoTocado({
          enderecoId: retalho.enderecoId,
          enderecoNome: retalho.enderecoNome,
          totalAtivosNoEndereco: endereco?.totalAtivos ?? retalho.assetCount,
          ativosNoRetalho: retalho.assetCount,
          areaM2: retalho.areaM2
        });
      },
      updateTriggers: {
        getFillColor: [inventario],
        getElevation: [tresD]
      }
    });

    const perimetro = new GeoJsonLayer<PropriedadesDoPerimetro>({
      id: 'address-boundary-layer',
      data: inventario.perimetros,
      filled: false,
      stroked: true,
      getLineColor: [15, 23, 42, 255],
      lineWidthMinPixels: 2.5,
      // Tocável: no telemóvel o toque no contorno do endereço dá o mesmo card,
      // ainda que sem um retalho específico.
      pickable: true,
      onClick: (info: PickingInfo) => {
        const atributos = (
          info.object as { properties?: PropriedadesDoPerimetro } | undefined
        )?.properties;
        if (!atributos) return;
        setEnderecoTocado({
          enderecoId: atributos.enderecoId,
          enderecoNome: atributos.enderecoNome,
          totalAtivosNoEndereco: atributos.totalAtivos,
          ativosNoRetalho: null,
          areaM2: atributos.areaTotalM2
        });
      }
    });

    // Micropontos discretos, sem borda: numa sala de 10 m² com 146 ativos os
    // pontos sobrepõem-se numa nuvem sutil e a cor do hexágono continua a ler-se
    // por baixo. Antes o ponto branco de 6 px escondia o retalho.
    const pontosDosAtivos = new ScatterplotLayer<AssetScanPoint>({
      id: 'asset-points-layer',
      data: pontosFiltrados,
      visible: mostrarPontos,
      getPosition: (ponto: AssetScanPoint) => [ponto.lng, ponto.lat],
      getRadius: 0.15,
      radiusMinPixels: 1.5,
      radiusMaxPixels: 2.5,
      getFillColor: [15, 23, 42, 130],
      stroked: false,
      lineWidthMinPixels: 0,
      pickable: false
    });

    return [colcha, perimetro, pontosDosAtivos];
  }, [inventario, enderecoPorId, tresD, mostrarPontos, pontosFiltrados]);

  useEffect(() => {
    if (!pronto) return;
    overlayRef.current?.setProps({
      layers: camadas,
      // Toque numa área vazia do mapa (fora de qualquer hexágono ou contorno)
      // fecha o mini-card do rodapé.
      onClick: (info: PickingInfo) => {
        if (!info.object) setEnderecoTocado(null);
      }
    });
  }, [pronto, camadas]);

  // Limpa a dica e o endereço tocado quando a colcha é recalculada (o objeto
  // antigo já não vale para o desenho novo).
  useEffect(() => {
    setDica(null);
    setEnderecoTocado(null);
  }, [inventario, tresD]);

  const enderecoDaDica = dica ? enderecoPorId.get(dica.retalho.enderecoId) : undefined;

  return (
    <section className="bg-surface border border-border rounded-[2rem] p-5 shadow-sm space-y-4">
      <header className="flex items-start justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-accent/10 text-accent flex items-center justify-center">
            <Layers size={18} />
          </div>
          <div>
            <h3 className="text-[10px] font-black uppercase tracking-widest text-ink">
              {titulo ?? 'Mapa de Calor — Endereços Inventariados'}
            </h3>
            <p className="text-[9px] font-bold uppercase tracking-wide text-ink-muted mt-1">
              Colcha hexagonal H3 · resolução {resolucao} · perímetro fechado pelas leituras
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <span className="px-2.5 py-1 rounded-full text-[8px] font-black uppercase tracking-widest bg-bg-main text-ink-muted border border-border">
            Endereços mapeados {inventario.totalEnderecos}
          </span>
          <span className="px-2.5 py-1 rounded-full text-[8px] font-black uppercase tracking-widest bg-bg-main text-ink-muted border border-border">
            Ativos bipados {inventario.totalAtivos}
          </span>
          <span className="px-2.5 py-1 rounded-full text-[8px] font-black uppercase tracking-widest bg-accent/10 text-accent border border-accent/30">
            Área total {formatarAreaInventariada(inventario.areaTotalM2)}
          </span>
        </div>
      </header>

      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-1.5 flex-wrap">
          {RESOLUCOES_DO_RETALHO.map(opcao => (
            <BotaoSegmentado
              key={opcao.valor}
              ativo={resolucao === opcao.valor}
              onClick={() => setResolucao(opcao.valor)}
              rotulo={`${opcao.rotulo} (${opcao.areaMediaM2}m²)`}
              dica={`Retalho de ${opcao.areaMediaM2} m² — resolução H3 ${opcao.valor}`}
            >
              <Square size={10} /> {opcao.rotulo} ({opcao.areaMediaM2}m²)
            </BotaoSegmentado>
          ))}
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          <BotaoSegmentado
            ativo={!satelite}
            onClick={() => setSatelite(false)}
            rotulo="Mapa"
            dica="Mapa limpo (OpenFreeMap Positron)"
          >
            <MapIcon size={10} /> Mapa
          </BotaoSegmentado>
          <BotaoSegmentado
            ativo={satelite}
            onClick={() => setSatelite(true)}
            rotulo="Satélite"
            dica="Satélite gratuito (Esri World Imagery)"
          >
            <Satellite size={10} /> Satélite
          </BotaoSegmentado>
          <BotaoSegmentado
            ativo={tresD}
            onClick={() => setTresD(atual => !atual)}
            rotulo={tresD ? '3D' : '2D'}
            dica="Altura dos hexágonos pela densidade de ativos"
          >
            <Box size={10} /> {tresD ? '3D' : '2D'}
          </BotaoSegmentado>
          <button
            type="button"
            onClick={() => setDados(DISTRITO_INDUSTRIAL_DEMO)}
            className="px-2.5 py-2 rounded-xl bg-bg-main text-ink-muted text-[9px] font-black uppercase tracking-widest border border-border"
          >
            Carregar dados demo (distrito industrial)
          </button>
        </div>
      </div>

      <div className="relative">
        <div
          ref={contentorRef}
          data-testid="h3-mapa"
          className="w-full h-[380px] rounded-2xl overflow-hidden border border-border bg-bg-main"
        />

        {dica && (
          <div
            className="pointer-events-none absolute z-20"
            style={{
              left: dica.x,
              top: dica.y,
              transform: 'translate(-50%, -125%)'
            }}
            data-testid="h3-tooltip"
          >
            <div className="rounded-xl border border-border bg-surface/95 px-3 py-2 shadow-lg leading-relaxed">
              <p className="text-[9px] font-black uppercase tracking-widest text-ink line-clamp-2">
                {dica.retalho.enderecoNome}
              </p>
              <p className="text-[10px] font-black uppercase tracking-widest text-accent">
                Total de ativos no endereço: {enderecoDaDica?.totalAtivos ?? 0}
              </p>
              <p className="text-[8px] font-bold uppercase tracking-wide text-ink-muted">
                Ativos neste retalho: {dica.retalho.assetCount}
              </p>
              <p className="text-[8px] font-bold uppercase tracking-wide text-ink-muted">
                Área do endereço: {formatarAreaInventariada(enderecoDaDica?.areaTotalM2 ?? 0)}
              </p>
            </div>
          </div>
        )}

        {/* Mini-card do endereço tocado — em ecrã touch é isto (e não a dica
            de hover) que dá nome, contagens e área do que foi tocado. */}
        {enderecoTocado && (
          <div
            data-testid="card-endereco-tocado"
            className="absolute bottom-3 left-3 right-3 z-30 rounded-2xl border border-border bg-surface/95 backdrop-blur-md px-3 py-2.5 shadow-lg"
          >
            <div className="flex items-start justify-between gap-2">
              <p className="min-w-0 truncate text-[9px] font-black uppercase tracking-widest text-ink">
                {enderecoTocado.enderecoNome}
              </p>
              <button
                type="button"
                aria-label="Fechar cartão do endereço"
                onClick={() => setEnderecoTocado(null)}
                className="shrink-0 rounded-lg border border-border bg-bg-main p-1 text-ink-muted active:scale-95 transition-transform"
              >
                <X size={12} />
              </button>
            </div>

            <div className="mt-1.5 grid grid-cols-3 gap-1.5">
              <div className="min-w-0">
                <span className="block text-[7px] font-black uppercase tracking-widest text-ink-muted">
                  Ativos no endereço
                </span>
                <span className="text-[10px] font-black text-ink">
                  {enderecoTocado.totalAtivosNoEndereco}
                </span>
              </div>
              <div className="min-w-0">
                <span className="block text-[7px] font-black uppercase tracking-widest text-ink-muted">
                  Neste retalho
                </span>
                <span className="text-[10px] font-black text-ink">
                  {enderecoTocado.ativosNoRetalho ?? '—'}
                </span>
              </div>
              <div className="min-w-0">
                <span className="block text-[7px] font-black uppercase tracking-widest text-ink-muted">
                  Área dimensionada
                </span>
                <span className="text-[10px] font-black text-ink">
                  {formatarAreaInventariada(enderecoTocado.areaM2)}
                </span>
              </div>
            </div>
          </div>
        )}

        {inventario.retalhos.length === 0 && (
          <div className="absolute inset-0 flex items-center justify-center px-6 text-center pointer-events-none">
            <p
              className={`text-[9px] font-bold uppercase tracking-widest max-w-sm leading-relaxed rounded-xl px-4 py-3 border ${
                avisoDePrecisao
                  ? 'text-amber-300 border-amber-400/40 bg-[#1E293B]/95'
                  : 'text-ink-muted border-border bg-surface/90'
              }`}
            >
              {avisoDePrecisao ??
                'Sem leituras para desenhar. Confira ativos com GPS ou carregue os dados demo do distrito industrial.'}
            </p>
          </div>
        )}
      </div>

      <footer className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          {CORES_DO_CALOR.map(item => (
            <span
              key={item.rotulo}
              className="flex items-center gap-1 text-[8px] font-bold uppercase tracking-widest text-ink-muted"
            >
              <span
                className="w-3 h-3 rounded-sm border border-border"
                style={{
                  backgroundColor: `rgba(${item.cor[0]}, ${item.cor[1]}, ${item.cor[2]}, ${
                    item.cor[3] / 255
                  })`
                }}
              />
              {item.rotulo}
            </span>
          ))}
        </div>

        <span className="text-[8px] font-bold uppercase tracking-widest text-ink-muted">
          {inventario.retalhos.length} retalhos · {pontosFiltrados.length} pontos
          {inventario.descartadosPorPrecisao + inventario.descartadosPorCoordenada > 0
            ? ` · ${inventario.descartadosPorPrecisao + inventario.descartadosPorCoordenada} descartados`
            : ''}
        </span>
      </footer>
    </section>
  );
};

export default InventoryHeatmapCard;
