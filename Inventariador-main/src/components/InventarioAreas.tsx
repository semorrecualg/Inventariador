/**
 * INVENTÁRIO POR ÁREA — cartão e mapa (colcha hexagonal + micropontos)
 * ============================================================================
 * O operador escolhe a área ANTES de ler. A área escolhida dá a cor, o
 * perímetro e a colcha; cada ativo lido é um microponto da cor da área, por
 * cima de tudo. A matemática vive em `utils/areasInventario.ts` — aqui só há
 * ecrã e as quatro camadas do MapLibre, de baixo para cima:
 *
 *   1. `areas-colcha`  — FillLayer, cor da área, costura branca entre hexágonos;
 *   2. `areas-perimetro` — LineLayer, sólida na área ativa, tracejada nas outras;
 *   3. `areas-rotulo`  — SymbolLayer com o nome da área em caixa alta e halo;
 *   4. `areas-pontos`  — CircleLayer de 3 px, a camada MAIS ALTA.
 *
 * Sem WebGL (jsdom, aparelho antigo) o cartão continua a mostrar as métricas e
 * diz que o mapa não desenhou — nunca finge um desenho que não existe.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import maplibregl from 'maplibre-gl';
import { Layers, MapPin } from 'lucide-react';
import { logger } from '../utils/logger';
import { formatarAreaInventariada, type AssetScanPoint } from '../utils/h3InventoryProcessor';
import {
  PADROES_DAS_AREAS,
  ajustarMaxEdgeKm,
  agruparLeiturasPorArea,
  colecaoDeCelulas,
  colecaoDeMicropontos,
  colecaoDePerimetros,
  colecaoDeRotulos,
  guardarAreaNoCache,
  novoCacheDeAreas,
  processarArea,
  type AreaProcessada,
  type InventoriedAsset
} from '../utils/areasInventario';

interface InventarioAreasProps {
  /** Leituras reais do inventário (`enderecoId` é a área, `enderecoNome` o nome). */
  pontos: AssetScanPoint[];
  /** Título do cartão. */
  titulo?: string;
}

/** Mapa limpo, sem token: o mesmo estilo público do cartão de calor. */
const ESTILO_MAPA = 'https://tiles.openfreemap.org/styles/positron';

/** Centro inicial: Goiânia, onde a operação da GBR KARDEK corre. */
const CENTRO_INICIAL: [number, number] = [-49.2602, -16.6798];

/** Debounce do recálculo pedido pela spec: 400 ms a cada leitura nova. */
const ESPERA_DO_RECALCULO_MS = 400;

/** Leitura do inventário → ativo preso à área (o `enderecoId` é a área). */
const paraAtivo = (ponto: AssetScanPoint): InventoriedAsset => ({
  id: ponto.id,
  areaId: ponto.enderecoId,
  lat: Number(ponto.lat),
  lng: Number(ponto.lng),
  accuracy: Number(ponto.accuracy ?? NaN),
  // Sem carimbo legível o salto entre leituras não é medido (NaN), em vez de
  // um «instante 0» que finge saber quando a leitura aconteceu.
  timestamp: Number(ponto.timestamp ?? NaN)
});

export const InventarioAreas: React.FC<InventarioAreasProps> = ({ pontos, titulo }) => {
  const mapaRef = useRef<HTMLDivElement | null>(null);
  const instanciaRef = useRef<maplibregl.Map | null>(null);
  const cacheRef = useRef(novoCacheDeAreas());
  const [mapaPronto, setMapaPronto] = useState(false);
  const [mapaFalhou, setMapaFalhou] = useState(false);
  const [areaEscolhida, setAreaEscolhida] = useState<string>('');
  const [maxEdgeKm, setMaxEdgeKm] = useState<number>(PADROES_DAS_AREAS.maxEdgeKm);
  const [desenhos, setDesenhos] = useState<AreaProcessada[]>([]);

  const ativos = useMemo(() => pontos.map(paraAtivo), [pontos]);

  // Nome legível da área vem do endereço da leitura; sem ele o id serve.
  const nomes = useMemo(() => {
    const mapa = new Map<string, string>();
    for (const ponto of pontos) {
      const id = String(ponto.enderecoId ?? '').trim();
      const nome = String(ponto.enderecoNome ?? '').trim();
      if (id && nome) mapa.set(id, nome);
    }
    return mapa;
  }, [pontos]);

  const grupos = useMemo(() => agruparLeiturasPorArea(ativos, nomes), [ativos, nomes]);

  // Sem escolha do operador, a primeira área com leitura fica só PRÉ-selecionada
  // no seletor: a trava do botão continua fechada até ele confirmar.
  const areaAtiva = areaEscolhida || '';

  // Recalcular só a área ativa; as outras vêm do cache e não custam Turf.js.
  useEffect(() => {
    const temporizador = setTimeout(() => {
      const processadas: AreaProcessada[] = [];
      for (const grupo of grupos) {
        if (grupo.area.id === areaAtiva) {
          const fresca = processarArea(grupo.area, grupo.ativos, { maxEdgeKm });
          guardarAreaNoCache(cacheRef.current, fresca);
          processadas.push(fresca);
          continue;
        }
        const guardada = cacheRef.current.get(grupo.area.id);
        processadas.push(guardada ?? processarArea(grupo.area, grupo.ativos, { maxEdgeKm }));
      }
      setDesenhos(processadas);
    }, ESPERA_DO_RECALCULO_MS);
    return () => clearTimeout(temporizador);
  }, [grupos, areaAtiva, maxEdgeKm]);

  // A área ativa muda de contorno: o cache dela é o único que envelhece.
  useEffect(() => {
    if (areaAtiva) cacheRef.current.delete(areaAtiva);
  }, [areaAtiva, maxEdgeKm]);

  useEffect(() => {
    if (!mapaRef.current || instanciaRef.current) return;
    try {
      const mapa = new maplibregl.Map({
        container: mapaRef.current,
        style: ESTILO_MAPA,
        center: CENTRO_INICIAL,
        zoom: 16
      });

      mapa.on('error', (evento) => {
        logger.warn('>>> [AREAS] Erro não-fatal do MapLibre:', evento?.error?.message);
      });
      mapa.on('load', () => {
        instanciaRef.current = mapa;
        setMapaPronto(true);
      });
    } catch (erro) {
      logger.warn('>>> [AREAS] MapLibre indisponível; a colcha não foi desenhada:', erro);
      setMapaFalhou(true);
    }
    return () => {
      if (instanciaRef.current) {
        instanciaRef.current.remove();
        instanciaRef.current = null;
      }
    };
  }, []);

  // Fontes, camadas e ordem de desenho (de baixo para cima).
  useEffect(() => {
    if (!mapaPronto || !instanciaRef.current) return;
    const mapa = instanciaRef.current;
    const fontes: Array<[string, GeoJSON.FeatureCollection]> = [
      ['areas-colcha-source', colecaoDeCelulas(desenhos.flatMap((desenho) => desenho.celulas))],
      ['areas-perimetro-source', colecaoDePerimetros(desenhos)],
      ['areas-rotulo-source', colecaoDeRotulos(desenhos)],
      ['areas-pontos-source', colecaoDeMicropontos(desenhos)]
    ];

    try {
      for (const [id, dados] of fontes) {
        const existente = mapa.getSource(id) as maplibregl.GeoJSONSource | undefined;
        const payload = dados as unknown as maplibregl.GeoJSONSourceSpecification['data'];
        if (existente) existente.setData(payload);
        else mapa.addSource(id, { type: 'geojson', data: payload });
      }

      if (!mapa.getLayer('areas-colcha')) {
        mapa.addLayer({
          id: 'areas-colcha',
          type: 'fill',
          source: 'areas-colcha-source',
          paint: {
            'fill-color': ['get', 'areaColor'] as unknown as maplibregl.ExpressionSpecification,
            'fill-opacity': 0.28,
            'fill-outline-color': 'rgba(255, 255, 255, 0.55)'
          }
        });
      }

      // A área ativa é sólida; as já inventariadas ficam tracejadas. Duas
      // camadas porque `line-dasharray` não aceita expressão de dados.
      const sombra: maplibregl.FilterSpecification = areaAtiva
        ? ['!=', ['get', 'areaId'], areaAtiva]
        : ['==', ['get', 'areaId'], ''];
      const destaque: maplibregl.FilterSpecification = ['==', ['get', 'areaId'], areaAtiva || ''];

      if (!mapa.getLayer('areas-perimetro')) {
        mapa.addLayer({
          id: 'areas-perimetro',
          type: 'line',
          source: 'areas-perimetro-source',
          paint: {
            'line-color': ['get', 'areaColor'] as unknown as maplibregl.ExpressionSpecification,
            'line-width': 2.2,
            'line-dasharray': [3, 2]
          }
        });
      }
      if (!mapa.getLayer('areas-perimetro-ativo')) {
        mapa.addLayer({
          id: 'areas-perimetro-ativo',
          type: 'line',
          source: 'areas-perimetro-source',
          paint: {
            'line-color': ['get', 'areaColor'] as unknown as maplibregl.ExpressionSpecification,
            'line-width': 2.2
          }
        });
      }
      mapa.setFilter('areas-perimetro', sombra);
      mapa.setFilter('areas-perimetro-ativo', destaque);

      if (!mapa.getLayer('areas-rotulo')) {
        mapa.addLayer({
          id: 'areas-rotulo',
          type: 'symbol',
          source: 'areas-rotulo-source',
          layout: {
            'text-field': ['get', 'areaName'] as unknown as maplibregl.ExpressionSpecification,
            'text-size': 13,
            'text-letter-spacing': 0.08,
            'text-transform': 'uppercase',
            'text-allow-overlap': true
          },
          paint: {
            'text-color': ['get', 'areaColor'] as unknown as maplibregl.ExpressionSpecification,
            'text-halo-color': '#FFFFFF',
            'text-halo-width': 2
          }
        });
      }

      if (!mapa.getLayer('areas-pontos')) {
        mapa.addLayer({
          id: 'areas-pontos',
          type: 'circle',
          source: 'areas-pontos-source',
          paint: {
            'circle-radius': 3,
            'circle-color': '#0F172A',
            'circle-stroke-color': '#FFFFFF',
            'circle-stroke-width': 1
          }
        });
      }

      // Ordem fixa: colcha, perímetro, rótulo e, no topo, os micropontos.
      for (const id of [
        'areas-colcha',
        'areas-perimetro',
        'areas-perimetro-ativo',
        'areas-rotulo',
        'areas-pontos'
      ]) {
        if (mapa.getLayer(id)) mapa.moveLayer(id);
      }
    } catch (erro) {
      logger.warn('>>> [AREAS] Falha ao desenhar a colcha das áreas:', erro);
    }
  }, [desenhos, mapaPronto, areaAtiva]);

  const desenhoAtivo = desenhos.find((desenho) => desenho.area.id === areaAtiva) ?? null;
  const areasComLeitura = grupos.length;
  const totalDePontos = desenhos.reduce((soma, desenho) => soma + desenho.ativos.length, 0);

  return (
    <section className="bg-surface border border-border rounded-[2rem] shadow-sm overflow-hidden">
      <header className="flex items-center justify-between gap-3 px-5 pt-5 pb-3">
        <div className="flex items-center gap-2">
          <Layers size={18} className="text-accent" />
          <h3 className="text-[11px] font-black uppercase tracking-[0.2em] text-ink-muted">
            {titulo ?? 'Inventário por Área'}
          </h3>
        </div>
        <span className="text-[10px] font-bold text-ink-muted">
          {areasComLeitura} área(s) · {totalDePontos} microponto(s)
        </span>
      </header>

      <div className="relative">
        <div ref={mapaRef} className="w-full h-[420px] bg-accent-soft" data-testid="mapa-das-areas" />
        {mapaFalhou && (
          <p className="absolute top-3 left-3 right-3 rounded-xl bg-warning/10 border border-warning/30 px-3 py-2 text-[11px] font-semibold text-amber-800 dark:text-amber-300">
            O mapa não abriu neste aparelho. As contagens e a área continuam válidas.
          </p>
        )}

        {/* Cartão flutuante, acima dos badges de status. */}
        <div className="absolute inset-x-3 bottom-3 rounded-2xl bg-surface shadow-lg border border-ink-muted p-4">
          {!areaAtiva ? (
            <>
              <label
                htmlFor="area-do-inventario"
                className="block text-[10px] font-black uppercase tracking-widest text-ink-muted mb-2"
              >
                Selecione uma Área para Iniciar o Inventário
              </label>
              <div className="flex gap-2">
                <select
                  id="area-do-inventario"
                  value={areaEscolhida}
                  onChange={(evento) => setAreaEscolhida(evento.target.value)}
                  className="flex-1 rounded-xl border border-ink-muted bg-surface px-3 py-2 text-sm font-semibold text-ink"
                >
                  <option value="">— escolher área —</option>
                  {grupos.map((grupo) => (
                    <option key={grupo.area.id} value={grupo.area.id}>
                      {grupo.area.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled
                  className="rounded-xl bg-accent-soft px-4 py-2 text-[11px] font-black uppercase tracking-widest text-ink-muted"
                >
                  Iniciar
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className="h-3 w-3 rounded-full shrink-0"
                    style={{ backgroundColor: desenhoAtivo?.cor ?? '#0F172A' }}
                    aria-hidden
                  />
                  <span className="truncate text-sm font-black text-ink">
                    {desenhoAtivo?.area.name ?? areaAtiva}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setAreaEscolhida('')}
                  className="rounded-xl border border-border px-3 py-1.5 text-[10px] font-black uppercase tracking-widest text-ink-muted"
                >
                  Trocar área
                </button>
              </div>

              <div className="mt-3 grid grid-cols-2 gap-3">
                <div>
                  <p className="text-[9px] font-black uppercase tracking-widest text-ink-muted">Ativos lidos</p>
                  <p className="text-lg font-black text-ink">{desenhoAtivo?.ativos.length ?? 0}</p>
                </div>
                <div>
                  <p className="text-[9px] font-black uppercase tracking-widest text-ink-muted">Área física</p>
                  <p className="text-lg font-black text-ink">
                    {formatarAreaInventariada(desenhoAtivo?.areaM2 ?? 0)}
                  </p>
                </div>
              </div>

              <div className="mt-3 flex items-center justify-between gap-3">
                <span className="text-[9px] font-black uppercase tracking-widest text-ink-muted">
                  Fechar bordas: {(maxEdgeKm * 1000).toFixed(0)} m
                </span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    aria-label="Diminuir aresta do contorno"
                    onClick={() => setMaxEdgeKm((atual) => ajustarMaxEdgeKm(atual, -1))}
                    className="h-8 w-8 rounded-lg border border-border text-base font-black text-ink"
                  >
                    −
                  </button>
                  <button
                    type="button"
                    aria-label="Aumentar aresta do contorno"
                    onClick={() => setMaxEdgeKm((atual) => ajustarMaxEdgeKm(atual, 1))}
                    className="h-8 w-8 rounded-lg border border-border text-base font-black text-ink"
                  >
                    +
                  </button>
                </div>
              </div>

              {desenhoAtivo && !desenhoAtivo.poligono && (
                <p className="mt-2 flex items-center gap-1 text-[10px] font-semibold text-amber-800 dark:text-amber-300">
                  <MapPin size={12} /> Faltam leituras para fechar a área (mínimo {PADROES_DAS_AREAS.minimoDeAtivos}).
                </p>
              )}
            </>
          )}
        </div>
      </div>
    </section>
  );
};

export default InventarioAreas;
