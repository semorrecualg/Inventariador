/**
 * CARTÃO DA COLCHA DE RETALHOS — o levantamento de campo, lido de uma vez
 * ============================================================================
 * Recebe a área planejada e as leituras GPS do dia e mostra quatro coisas no
 * mesmo sítio:
 *
 *   1. o perímetro PLANEJADO (tracejado cinza), quando existe;
 *   2. a colcha de retalhos interpolada (IDW), recortada pelo contorno real;
 *   3. o perímetro REAL que as leituras fecharam (linha sólida);
 *   4. os pontos brutos (opcional, para conferir o que entrou).
 *
 * A matemática vive em `utils/spatialProcessor.ts` e a ponte com o inventário
 * (ativo conferido + GPS + `_dataLeitura` → leitura) em `utils/leiturasDoDia.ts`.
 * O cartão não lê nem grava na base: as leituras entram por props.
 *
 * QUANDO NÃO HÁ PROPS, É DEMONSTRAÇÃO — E DIZ-SE. O talhão em «L» do
 * `utils/spatialMock.ts` continua a servir de exemplo para o cartão aparecer
 * sozinho, mas o cabeçalho leva o selo «Demonstração» e diz que o desenho é
 * fictício: um talhão de teste não pode passar por levantamento a sério.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import maplibregl from 'maplibre-gl';
import type { Feature, FeatureCollection, GeoJSON, Geometry, Polygon } from 'geojson';
import { Crosshair, Eye, EyeOff, FlaskConical, RotateCcw, Ruler, Sparkles } from 'lucide-react';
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
  /**
   * Perímetro planejado. Sem ele — o normal no inventário, que não guarda
   * geometria de talhão — a colcha nasce só do contorno das leituras.
   */
  referencia?: Feature<Polygon> | null;
  /**
   * Leituras do levantamento. **Omitir a prop** põe o cartão em demonstração
   * (talhão de teste); passar uma lista, mesmo vazia, é sempre dado real.
   */
  pontos?: PontoGps[];
}

const VAZIO: FeatureCollection<Geometry> = { type: 'FeatureCollection', features: [] };

/** Caixa que o mapa enquadra no arranque: a área planejada ou os pontos. */
const caixaDosPontos = (pontos: PontoGps[]): [[number, number], [number, number]] | null => {
  let minLng = Infinity;
  let minLat = Infinity;
  let maxLng = -Infinity;
  let maxLat = -Infinity;
  for (const ponto of pontos) {
    if (!Number.isFinite(ponto.lat) || !Number.isFinite(ponto.lng)) continue;
    minLng = Math.min(minLng, ponto.lng);
    minLat = Math.min(minLat, ponto.lat);
    maxLng = Math.max(maxLng, ponto.lng);
    maxLat = Math.max(maxLat, ponto.lat);
  }
  if (!Number.isFinite(minLng) || !Number.isFinite(minLat)) return null;
  return [
    [minLng, minLat],
    [maxLng, maxLat]
  ];
};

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
  titulo,
  referencia,
  pontos
}) => {
  // Sem a prop `pontos` o cartão é uma demonstração — e é isso que o ecrã diz.
  const demonstracao = pontos === undefined;
  const fonte = useMemo(() => pontos ?? PONTOS_GPS_DE_TESTE, [pontos]);
  const areaPlanejada = demonstracao ? AREA_DE_REFERENCIA : (referencia ?? null);

  const [coletadas, setColetadas] = useState(() =>
    demonstracao
      ? Math.min(LEITURAS_INICIAIS, Math.max(1, PONTOS_GPS_DE_TESTE.length))
      : fonte.length
  );
  const [celulaM, setCelulaM] = useState<number>(PADROES_DO_PROCESSADOR.celulaM);
  const [maxEdgeKm, setMaxEdgeKm] = useState<number>(PADROES_DO_PROCESSADOR.maxEdgeKm);
  const [mostrarPontos, setMostrarPontos] = useState(true);
  const [mapaPronto, setMapaPronto] = useState(false);

  const contentorRef = useRef<HTMLDivElement | null>(null);
  const mapaRef = useRef<maplibregl.Map | null>(null);
  const enquadrouRef = useRef(false);

  // O dia real chega de forma assíncrona (Dexie); quando chega, mostra-se todo.
  useEffect(() => {
    if (demonstracao) return;
    setColetadas(fonte.length);
  }, [demonstracao, fonte.length]);

  const visiveis = useMemo(
    () => (demonstracao ? fonte.slice(0, coletadas) : fonte),
    [demonstracao, fonte, coletadas]
  );
  const temDados = visiveis.length > 0;

  // --------------------------------------------------------------------------
  // Pipeline (só leitura, memoizado por entrada)
  // --------------------------------------------------------------------------
  const filtro = useMemo(
    () => filterGpsOutliers(visiveis, areaPlanejada),
    [visiveis, areaPlanejada]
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
    () => (areaPlanejada ? { type: 'FeatureCollection', features: [areaPlanejada] } : VAZIO),
    [areaPlanejada]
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
  // Na demonstração o estado é o da coleta simulada; com dado real é o do
  // contorno (fechado ou à espera de leituras).
  const estado =
    demonstracao && fechado && restantes === 0
      ? 'Concluído'
      : fechado && !demonstracao
        ? 'Concluído'
        : demonstracao
          ? 'Coletando'
          : 'Aguardando leituras';
  const descartados = filtro.precisao + filtro.foraDaArea + filtro.invalidos;

  // --------------------------------------------------------------------------
  // Mapa: cria-se uma vez; as camadas recebem dados por `setData`
  // --------------------------------------------------------------------------
  useEffect(() => {
    if (!temDados || !contentorRef.current || mapaRef.current) return;

    // Sem perímetro planejado começa-se largo; o efeito de enquadramento
    // seguinte aproxima-se do contorno assim que as leituras o fecham.
    const caixa =
      (areaPlanejada ? caixaDoPoligono(areaPlanejada) : null) ??
      ([[-74, -34], [-34, 6]] as [[number, number], [number, number]]);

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
        bounds: caixa,
        fitBoundsOptions: { padding: 28 }
      });
    } catch (erro) {
      // Sem WebGL (jsdom, aparelho antigo) o cartão continua a mostrar números.
      logger.warn('>>> [Colcha] Mapa indisponível; o resumo continua a ser calculado:', erro);
      return;
    }

    mapaRef.current = mapa;
    enquadrouRef.current = Boolean(areaPlanejada);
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
    // `temDados` entra para o mapa nascer quando as leituras reais chegam; o
    // enquadramento e o `setData` tratam do resto sem recriar o mapa.
  }, [areaPlanejada, temDados]);

  useEffect(() => {
    const mapa = mapaRef.current;
    if (!mapa || !mapaPronto) return;

    const enviar = (fonteDoMapa: string, dados: GeoJSON) => {
      const source = mapa.getSource(fonteDoMapa) as maplibregl.GeoJSONSource | undefined;
      source?.setData(dados);
    };
    enviar('referencia', dadosReferencia);
    enviar('colcha', dadosColcha);
    enviar('limite', dadosLimite);
    enviar('pontos', dadosPontos);
    mapa.setLayoutProperty('pontos-circulos', 'visibility', mostrarPontos ? 'visible' : 'none');
  }, [mapaPronto, dadosReferencia, dadosColcha, dadosLimite, dadosPontos, mostrarPontos]);

  // Sem perímetro planejado não há caixa à partida: enquadra-se o contorno
  // uma vez, quando ele existe (nunca a cada mexida nos sliders).
  useEffect(() => {
    const mapa = mapaRef.current;
    if (!mapa || !mapaPronto || enquadrouRef.current || areaPlanejada) return;
    const caixa = limite.poligono ? caixaDoPoligono(limite.poligono) : caixaDosPontos(filtro.validos);
    if (!caixa) return;
    enquadrouRef.current = true;
    mapa.fitBounds(caixa, { padding: 28, maxZoom: 18 });
  }, [mapaPronto, areaPlanejada, limite, filtro]);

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
            <h3 className="text-[10px] font-black uppercase tracking-widest text-ink">
              {titulo ?? (demonstracao ? 'Talhão de teste · Setor L' : 'Levantamento de campo')}
            </h3>
            <p className="text-[9px] font-bold uppercase tracking-wide text-ink-muted mt-1">
              {demonstracao
                ? 'Demonstração · talhão fictício em «L» com ruído de GPS — não é um levantamento real'
                : 'Leituras GPS de ativos conferidos · interpolação IDW recortada pelo contorno levantado'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {demonstracao && (
            <span
              data-testid="colcha-demonstracao"
              className="px-2.5 py-1 rounded-full text-[8px] font-black uppercase tracking-widest border bg-amber-500/15 text-amber-700 border-amber-500/40 flex items-center gap-1"
            >
              <FlaskConical size={10} /> Demonstração
            </span>
          )}
          <span
            className={`px-2.5 py-1 rounded-full text-[8px] font-black uppercase tracking-widest border ${
              fechado
                ? 'bg-emerald-500/10 text-emerald-600 border-emerald-500/30'
                : 'bg-amber-500/10 text-amber-600 border-amber-500/30'
            }`}
          >
            {estado}
          </span>
          <span className="px-2.5 py-1 rounded-full text-[8px] font-black uppercase tracking-widest bg-bg-main text-ink-muted border border-border">
            {filtro.validos.length} pontos válidos
          </span>
          <span className="px-2.5 py-1 rounded-full text-[8px] font-black uppercase tracking-widest bg-bg-main text-ink-muted border border-border">
            {limite.poligono ? areaLegivel(limite.poligono) : 'área aberta'}
          </span>
        </div>
      </header>

      {temDados ? (
        <div
          ref={contentorRef}
          className="w-full h-[320px] rounded-2xl overflow-hidden border border-border bg-bg-main"
          data-testid="colcha-mapa"
        />
      ) : (
        <div
          data-testid="colcha-vazia"
          className="w-full h-[180px] rounded-2xl border border-dashed border-border bg-bg-main flex flex-col items-center justify-center gap-2 px-6 text-center"
        >
          <p className="text-[10px] font-black uppercase tracking-widest text-ink">
            Sem leituras GPS neste dia
          </p>
          <p className="text-[9px] font-bold text-ink-muted max-w-md leading-relaxed">
            A colcha nasce dos ativos conferidos que têm ponto utilizável e o carimbo de leitura
            (`_dataLeitura` ou, na falta dela, `_gps_at`). Confira um ativo com o GPS ligado
            para o desenho aparecer.
          </p>
        </div>
      )}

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
          {demonstracao && (
            <>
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
                onClick={() =>
                  setColetadas(Math.min(LEITURAS_INICIAIS, Math.max(1, fonte.length)))
                }
                className="px-3 py-2 rounded-xl bg-bg-main text-ink-muted text-[9px] font-black uppercase tracking-widest border border-border flex items-center gap-1"
              >
                <RotateCcw size={11} /> Reiniciar
              </button>
            </>
          )}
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
          Contorno: {limite.metodo === 'insuficiente' ? 'à espera de 3 pontos' : limite.metodo} ·{' '}
          {demonstracao ? `leituras ${coletadas}/${fonte.length}` : `leituras ${fonte.length}`}
        </span>
        {demonstracao && <span>Dados fictícios de exemplo</span>}
      </footer>
    </section>
  );
};

export default SpatialHeatmapCard;
