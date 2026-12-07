/**
 * CARTÃO DA COLCHA DE RETALHOS — o levantamento de campo, lido de uma vez
 * ============================================================================
 * Recebe a área planejada e as leituras GPS do dia e mostra quatro coisas no
 * mesmo sítio:
 *
 *   1. o perímetro PLANEJADO (tracejado cinza);
 *   2. a colcha de retalhos interpolada (IDW), recortada pelo contorno real;
 *   3. o perímetro REAL que as leituras fecharam (linha sólida);
 *   4. os pontos brutos (opcional, para conferir o que entrou).
 *
 * A matemática vive em `utils/spatialProcessor.ts` e o levantamento de exemplo
 * em `utils/spatialMock.ts`; aqui só se decide o que mostrar. O cartão não lê
 * nem grava na base: as leituras entram por props (ou pelo mock, quando o
 * utilizador ainda não tem um levantamento em mãos).
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import maplibregl from 'maplibre-gl';
import type { Feature, FeatureCollection, GeoJSON, Geometry, Polygon } from 'geojson';
import { Crosshair, Eye, EyeOff, RotateCcw, Ruler, Sparkles } from 'lucide-react';
import { logger } from '../utils/logger';
import {
  areaEmHectares,
  clipPatchworkToBoundary,
  colecaoDeCelulas,
  computeBoundaryPolygon,
  filterGpsOutliers,
  generatePatchworkHeatmap,
  gradienteDaEscala,
  PADROES_DO_PROCESSADOR,
  type PontoGps
} from '../utils/spatialProcessor';
import {
  AREA_DE_REFERENCIA,
  LEITURAS_INICIAIS,
  LEITURAS_POR_SIMULACAO,
  PONTOS_GPS_DE_TESTE
} from '../utils/spatialMock';

interface SpatialHeatmapCardProps {
  /** Título da área levantada. */
  titulo?: string;
  /** Perímetro planejado. Sem ele, usa o talhão de teste. */
  referencia?: Feature<Polygon>;
  /** Leituras do levantamento. Sem elas, usa o mock determinístico. */
  pontos?: PontoGps[];
}

const VAZIO: FeatureCollection<Geometry> = { type: 'FeatureCollection', features: [] };

/** Faixa de latitudes que o mapa enquadra no arranque (área planejada). */
const caixaDoPoligono = (poligono: Feature<Polygon>): [[number, number], [number, number]] => {
  let minLng = Infinity;
  let minLat = Infinity;
  let maxLng = -Infinity;
  let maxLat = -Infinity;
  for (const anel of poligono.geometry.coordinates) {
    for (const [lng, lat] of anel) {
      minLng = Math.min(minLng, lng);
      minLat = Math.min(minLat, lat);
      maxLng = Math.max(maxLng, lng);
      maxLat = Math.max(maxLat, lat);
    }
  }
  return [
    [minLng, minLat],
    [maxLng, maxLat]
  ];
};

const areaLegivel = (poligono: Feature<Polygon>): string => {
  const hectares = areaEmHectares(poligono);
  return hectares >= 1
    ? `${hectares.toLocaleString('pt-BR', { maximumFractionDigits: 2 })} ha`
    : `${Math.round(hectares * 10_000).toLocaleString('pt-BR')} m²`;
};

export const SpatialHeatmapCard: React.FC<SpatialHeatmapCardProps> = ({
  titulo = 'Talhão de teste · Setor L',
  referencia = AREA_DE_REFERENCIA,
  pontos
}) => {
  const fonte = pontos ?? PONTOS_GPS_DE_TESTE;

  const [coletadas, setColetadas] = useState(() =>
    Math.min(pontos?.length ?? LEITURAS_INICIAIS, Math.max(1, fonte.length))
  );
  const [celulaM, setCelulaM] = useState<number>(PADROES_DO_PROCESSADOR.celulaM);
  const [maxEdgeKm, setMaxEdgeKm] = useState<number>(PADROES_DO_PROCESSADOR.maxEdgeKm);
  const [mostrarPontos, setMostrarPontos] = useState(true);
  const [mapaPronto, setMapaPronto] = useState(false);

  const contentorRef = useRef<HTMLDivElement | null>(null);
  const mapaRef = useRef<maplibregl.Map | null>(null);

  // --------------------------------------------------------------------------
  // Pipeline (só leitura, memoizado por entrada)
  // --------------------------------------------------------------------------
  const filtro = useMemo(
    () => filterGpsOutliers(fonte.slice(0, coletadas), referencia),
    [fonte, coletadas, referencia]
  );

  const limite = useMemo(
    () => computeBoundaryPolygon(filtro.validos, { maxEdgeKm }),
    [filtro, maxEdgeKm]
  );

  const colcha = useMemo(
    () =>
      limite.poligono
        ? generatePatchworkHeatmap(filtro.validos, limite.poligono, { celulaM })
        : { celulas: [], minimo: 0, maximo: 0, celulaM, celulasNaMalha: 0 },
    [filtro, limite, celulaM]
  );

  const recortadas = useMemo(
    () => (limite.poligono ? clipPatchworkToBoundary(colcha.celulas, limite.poligono) : []),
    [colcha, limite]
  );

  const dadosColcha = useMemo(() => colecaoDeCelulas(recortadas), [recortadas]);

  const dadosLimite = useMemo<FeatureCollection<Geometry>>(
    () => (limite.poligono ? { type: 'FeatureCollection', features: [limite.poligono] } : VAZIO),
    [limite]
  );

  const dadosReferencia = useMemo<FeatureCollection<Geometry>>(
    () => (referencia ? { type: 'FeatureCollection', features: [referencia] } : VAZIO),
    [referencia]
  );

  const dadosPontos = useMemo<FeatureCollection<Geometry>>(
    () => ({
      type: 'FeatureCollection',
      features: filtro.validos.map((ponto, indice) => ({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [ponto.lng, ponto.lat] },
        properties: { valor: ponto.value ?? 0, indice }
      }))
    }),
    [filtro]
  );

  const restantes = Math.max(0, fonte.length - coletadas);
  const fechado = limite.metodo !== 'insuficiente';
  const descartados = filtro.precisao + filtro.foraDaArea + filtro.invalidos;

  // --------------------------------------------------------------------------
  // Mapa: cria-se uma vez; as camadas recebem dados por `setData`
  // --------------------------------------------------------------------------
  useEffect(() => {
    if (!contentorRef.current || mapaRef.current) return;

    let mapa: maplibregl.Map;
    try {
      mapa = new maplibregl.Map({
        container: contentorRef.current,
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
          layers: [{ id: 'osm-layer', type: 'raster', source: 'osm-raster', minzoom: 0, maxzoom: 19 }]
        },
        bounds: caixaDoPoligono(referencia),
        fitBoundsOptions: { padding: 28 }
      });
    } catch (erro) {
      // Sem WebGL (jsdom, aparelho antigo) o cartão continua a mostrar números.
      logger.warn('>>> [Colcha] Mapa indisponível; o resumo continua a ser calculado:', erro);
      return;
    }

    mapaRef.current = mapa;
    mapa.on('error', (evento) => {
      logger.warn('>>> [Colcha] Erro não-fatal do MapLibre:', evento?.error?.message);
    });
    mapa.on('load', () => {
      mapa.addSource('referencia', { type: 'geojson', data: VAZIO });
      mapa.addSource('colcha', { type: 'geojson', data: VAZIO });
      mapa.addSource('limite', { type: 'geojson', data: VAZIO });
      mapa.addSource('pontos', { type: 'geojson', data: VAZIO });

      mapa.addLayer({
        id: 'referencia-linha',
        type: 'line',
        source: 'referencia',
        paint: { 'line-color': '#64748b', 'line-width': 1.5, 'line-dasharray': [2, 2] }
      });
      mapa.addLayer({
        id: 'colcha-fill',
        type: 'fill',
        source: 'colcha',
        paint: {
          'fill-color': ['get', 'cor'],
          'fill-opacity': 0.75,
          'fill-outline-color': 'rgba(15, 23, 42, 0.12)'
        }
      });
      mapa.addLayer({
        id: 'limite-linha',
        type: 'line',
        source: 'limite',
        paint: { 'line-color': '#f59e0b', 'line-width': 2 }
      });
      mapa.addLayer({
        id: 'pontos-circulos',
        type: 'circle',
        source: 'pontos',
        paint: {
          'circle-radius': 3,
          'circle-color': '#0f172a',
          'circle-stroke-color': '#ffffff',
          'circle-stroke-width': 1
        }
      });
      setMapaPronto(true);
    });

    return () => {
      mapa.remove();
      mapaRef.current = null;
      setMapaPronto(false);
    };
  }, [referencia]);

  useEffect(() => {
    const mapa = mapaRef.current;
    if (!mapa || !mapaPronto) return;

    const enviar = (fonte: string, dados: GeoJSON) => {
      const source = mapa.getSource(fonte) as maplibregl.GeoJSONSource | undefined;
      source?.setData(dados);
    };
    enviar('referencia', dadosReferencia);
    enviar('colcha', dadosColcha);
    enviar('limite', dadosLimite);
    enviar('pontos', dadosPontos);
    mapa.setLayoutProperty('pontos-circulos', 'visibility', mostrarPontos ? 'visible' : 'none');
  }, [mapaPronto, dadosReferencia, dadosColcha, dadosLimite, dadosPontos, mostrarPontos]);

  const simularLeitura = () => {
    setColetadas((atuais) => Math.min(fonte.length, atuais + LEITURAS_POR_SIMULACAO));
  };

  return (
    <section className="bg-surface border border-border rounded-[2rem] p-5 shadow-sm space-y-4">
      <header className="flex items-start justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-accent/10 text-accent flex items-center justify-center">
            <Sparkles size={18} />
          </div>
          <div>
            <h3 className="text-[10px] font-black uppercase tracking-widest text-ink">{titulo}</h3>
            <p className="text-[9px] font-bold uppercase tracking-wide text-ink-muted mt-1">
              Colcha de retalhos · interpolação IDW recortada pelo contorno levantado
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <span
            className={`px-2.5 py-1 rounded-full text-[8px] font-black uppercase tracking-widest border ${
              fechado
                ? 'bg-emerald-500/10 text-emerald-600 border-emerald-500/30'
                : 'bg-amber-500/10 text-amber-600 border-amber-500/30'
            }`}
          >
            {fechado ? (restantes === 0 ? 'Concluído' : 'Coletando') : 'Coletando'}
          </span>
          <span className="px-2.5 py-1 rounded-full text-[8px] font-black uppercase tracking-widest bg-bg-main text-ink-muted border border-border">
            {filtro.validos.length} pontos válidos
          </span>
          <span className="px-2.5 py-1 rounded-full text-[8px] font-black uppercase tracking-widest bg-bg-main text-ink-muted border border-border">
            {limite.poligono ? areaLegivel(limite.poligono) : 'área aberta'}
          </span>
        </div>
      </header>

      <div
        ref={contentorRef}
        className="w-full h-[320px] rounded-2xl overflow-hidden border border-border bg-bg-main"
        data-testid="colcha-mapa"
      />

      <div className="grid gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1 text-[9px] font-bold uppercase tracking-widest text-ink-muted">
          <span className="flex items-center gap-1">
            <Ruler size={11} /> Resolução da colcha · {celulaM.toFixed(1)} m
          </span>
          <input
            type="range"
            min={2}
            max={20}
            step={1}
            value={celulaM}
            onChange={(evento) => setCelulaM(Number(evento.target.value))}
            className="w-full accent-accent"
            aria-label="Resolução da colcha em metros"
          />
        </label>

        <label className="flex flex-col gap-1 text-[9px] font-bold uppercase tracking-widest text-ink-muted">
          <span className="flex items-center gap-1">
            <Crosshair size={11} /> Raio do côncavo · {(maxEdgeKm * 1000).toFixed(0)} m
          </span>
          <input
            type="range"
            min={10}
            max={200}
            step={10}
            value={Math.round(maxEdgeKm * 1000)}
            onChange={(evento) => setMaxEdgeKm(Number(evento.target.value) / 1000)}
            className="w-full accent-accent"
            aria-label="Aresta máxima do contorno côncavo em metros"
          />
        </label>
      </div>

      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={simularLeitura}
            disabled={restantes === 0}
            className="px-3 py-2 rounded-xl bg-accent text-white text-[9px] font-black uppercase tracking-widest disabled:bg-bg-main disabled:text-ink-muted border border-transparent disabled:border-border"
          >
            Simular leitura GPS
          </button>
          <button
            type="button"
            onClick={() => setColetadas(Math.min(pontos?.length ?? LEITURAS_INICIAIS, fonte.length))}
            className="px-3 py-2 rounded-xl bg-bg-main text-ink-muted text-[9px] font-black uppercase tracking-widest border border-border flex items-center gap-1"
          >
            <RotateCcw size={11} /> Reiniciar
          </button>
          <button
            type="button"
            onClick={() => setMostrarPontos((atual) => !atual)}
            aria-pressed={mostrarPontos}
            className="px-3 py-2 rounded-xl bg-bg-main text-ink-muted text-[9px] font-black uppercase tracking-widest border border-border flex items-center gap-1"
          >
            {mostrarPontos ? <Eye size={11} /> : <EyeOff size={11} />} Pontos GPS
          </button>
        </div>

        <div className="min-w-[150px] flex-1 max-w-[220px]">
          <div className="h-2 rounded-full" style={{ background: gradienteDaEscala() }} />
          <div className="flex justify-between text-[8px] font-bold uppercase tracking-widest text-ink-muted mt-1">
            <span>{colcha.minimo.toFixed(1)}</span>
            <span>valor</span>
            <span>{colcha.maximo.toFixed(1)}</span>
          </div>
        </div>
      </div>

      <footer className="flex flex-wrap gap-x-4 gap-y-1 text-[8px] font-bold uppercase tracking-widest text-ink-muted">
        <span>
          Malha: {colcha.celulasNaMalha} células · recortadas {recortadas.length} · lado{' '}
          {colcha.celulaM.toFixed(1)} m
        </span>
        <span>
          Descartados: {descartados} ({filtro.precisao} HDOP · {filtro.foraDaArea} fora da área
          {filtro.invalidos ? ` · ${filtro.invalidos} inválidos` : ''})
        </span>
        <span>
          Contorno: {limite.metodo === 'insuficiente' ? 'à espera de 3 pontos' : limite.metodo} ·
          leituras {coletadas}/{fonte.length}
        </span>
      </footer>
    </section>
  );
};

export default SpatialHeatmapCard;
