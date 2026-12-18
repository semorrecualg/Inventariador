import React, { useCallback, useEffect, useRef, useState } from 'react';
import maplibregl, { type StyleSpecification } from 'maplibre-gl';
import {
  Check,
  Crosshair,
  Loader2,
  Map as MapIcon,
  MousePointerClick,
  RotateCcw,
  Satellite,
  Undo2,
  X
} from 'lucide-react';
import { getAveragedLocation, getCurrentLocation } from '../utils/gpsUtils';
import { logger } from '../utils/logger';
import {
  MINIMO_DE_CANTOS,
  PRECISAO_MAXIMA_DO_CANTO_M,
  cantosComPrecisaoAcimaDeMetadeDoMenorLado,
  cantosUtilizaveis,
  contornoDeCantos,
  precisaoDoCantoAceitavel,
  rotuloDoCanto,
  type CantoMarcado,
  type ContornoDoEndereco
} from '../utils/contornoDoEndereco';

interface ContornoDoEnderecoModalProps {
  aberto: boolean;
  /** Filial/unidade do inventário — separa os contornos de duas unidades. */
  unidade: string;
  /** Endereço que vai ser mapeado. */
  endereco: string;
  /** Contorno já gravado, quando o operador volta a mapear. */
  contornoExistente?: ContornoDoEndereco | null;
  /** Correção de um contorno existente: grava e fica na lista de endereços. */
  corrigir?: boolean;
  onFechar: () => void;
  /** Recebe o contorno fechado para gravar e seguir para o inventário. */
  onGravar: (contorno: ContornoDoEndereco) => void | Promise<void>;
}

type BaseDoMapa = 'satelite' | 'ruas';

/** Mapa de ruas, sem token: o mesmo estilo público do cartão de calor. */
const ESTILO_RUAS = 'https://tiles.openfreemap.org/styles/positron';

/** Imagens reais da superfície (Esri World Imagery) — o auditor vê o telhado. */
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

/** Centro inicial: Goiânia, onde a operação da GBR KARDEK corre. */
const CENTRO_INICIAL: [number, number] = [-49.2602, -16.6798];

const FONTE_DESENHO = 'contorno-desenho-source';

const CHAVE_BASE_DO_MAPA = 'gbr_contorno_basemapa_v1';

const lerBaseDoMapa = (): BaseDoMapa => {
  if (typeof window === 'undefined' || !window.localStorage) return 'satelite';
  try {
    return window.localStorage.getItem(CHAVE_BASE_DO_MAPA) === 'ruas' ? 'ruas' : 'satelite';
  } catch {
    return 'satelite';
  }
};

const gravarBaseDoMapa = (base: BaseDoMapa): void => {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(CHAVE_BASE_DO_MAPA, base);
  } catch {
    /* sem armazenamento a escolha vale só nesta sessão */
  }
};

const estiloDaBase = (base: BaseDoMapa): StyleSpecification | string =>
  base === 'satelite' ? ESTILO_SATELITE : ESTILO_RUAS;

const BASES_DO_MAPA: Array<{ base: BaseDoMapa; rotulo: string; aria: string; Icone: typeof Satellite }> = [
  { base: 'satelite', rotulo: 'Satélite', aria: 'Mapa de satélite', Icone: Satellite },
  { base: 'ruas', rotulo: 'Ruas', aria: 'Mapa de ruas', Icone: MapIcon }
];

/**
 * ROTEIRO DE LEITURA
 * ============================================================================
 * Mostra a ordem e a direção: começa na porta (1), segue para a direita (2),
 * sobe para o fundo (3) e volta pela esquerda (4). As setas mostram o caminho
 * e o número azul mostra o canto que falta marcar.
 */
const RoteiroDeLeitura: React.FC<{ marcados: number }> = ({ marcados }) => {
  const cantos = [
    { n: 1, x: 16, y: 80 },
    { n: 2, x: 80, y: 80 },
    { n: 3, x: 80, y: 16 },
    { n: 4, x: 16, y: 16 }
  ];
  return (
    <svg
      viewBox="0 0 96 96"
      className="w-[84px] h-[84px] shrink-0"
      role="img"
      aria-label="Roteiro de leitura: canto 1 porta, canto 2 parede da direita, canto 3 fundo à direita, canto 4 fundo à esquerda"
    >
      <defs>
        <marker
          id="seta-do-roteiro"
          viewBox="0 0 10 10"
          refX="8"
          refY="5"
          markerWidth="5"
          markerHeight="5"
          orient="auto-start-reverse"
        >
          <path d="M 0 0 L 10 5 L 0 10 z" fill="#64748B" />
        </marker>
      </defs>
      {/* Setas no sentido do roteiro: 1 → 2 → 3 → 4 → 1. */}
      <line x1="29" y1="80" x2="66" y2="80" stroke="#64748B" strokeWidth="2.5" markerEnd="url(#seta-do-roteiro)" />
      <line x1="80" y1="67" x2="80" y2="30" stroke="#64748B" strokeWidth="2.5" markerEnd="url(#seta-do-roteiro)" />
      <line x1="67" y1="16" x2="30" y2="16" stroke="#64748B" strokeWidth="2.5" markerEnd="url(#seta-do-roteiro)" />
      <line x1="16" y1="29" x2="16" y2="66" stroke="#64748B" strokeWidth="2.5" markerEnd="url(#seta-do-roteiro)" />
      {cantos.map((canto) => {
        const feito = canto.n <= marcados;
        const proximo = canto.n === marcados + 1;
        const preenchimento = feito ? '#10B981' : proximo ? '#2563EB' : '#F1F5F9';
        const corDoTexto = feito || proximo ? '#FFFFFF' : '#334155';
        const corDaBorda = feito ? '#059669' : proximo ? '#1D4ED8' : '#94A3B8';
        return (
          <g key={canto.n}>
            <circle
              cx={canto.x}
              cy={canto.y}
              r="10.5"
              fill={preenchimento}
              stroke={corDaBorda}
              strokeWidth="1.5"
            />
            <text
              x={canto.x}
              y={canto.y}
              dy="0.35em"
              textAnchor="middle"
              fontSize="11"
              fontWeight="800"
              fill={corDoTexto}
            >
              {canto.n}
            </text>
          </g>
        );
      })}
    </svg>
  );
};

/**
 * MARCAR OS CANTOS DO ENDEREÇO
 * ============================================================================
 * O GPS dentro da sala não desenha paredes. Aqui o operador marca os cantos,
 * um a um, no mapa, sobre a imagem de satélite: cada toque grava a coordenada
 * daquele canto. Quem prefere o sensor pode usar «MARCAR COM GPS» parado no
 * canto — mas a leitura só entra com precisão de até 25 m.
 *
 * O ecrã mostra o roteiro (1 porta → 2 direita → 3 fundo → 4 esquerda) e só
 * deixa gravar com 3 cantos que fechem área. A matemática vive em
 * `utils/contornoDoEndereco.ts`.
 */
const ContornoDoEnderecoModal: React.FC<ContornoDoEnderecoModalProps> = ({
  aberto,
  unidade,
  endereco,
  contornoExistente = null,
  corrigir = false,
  onFechar,
  onGravar
}) => {
  const caixaDoMapa = useRef<HTMLDivElement | null>(null);
  const mapaRef = useRef<maplibregl.Map | null>(null);
  const marcadoresRef = useRef<maplibregl.Marker[]>([]);
  const qtdCantosRef = useRef(0);
  const [mapaPronto, setMapaPronto] = useState(false);
  const [versaoDoEstilo, setVersaoDoEstilo] = useState(0);
  const [baseMapa, setBaseMapa] = useState<BaseDoMapa>(lerBaseDoMapa);
  // Base que o mapa está a mostrar agora (para não repetir setStyle).
  const baseAtualRef = useRef<BaseDoMapa>(baseMapa);
  const [cantos, setCantos] = useState<CantoMarcado[]>([]);
  const [erro, setErro] = useState<string | null>(null);
  const [aLerGps, setALerGps] = useState(false);

  // Cada abertura recomeça do contorno gravado (ou vazio).
  useEffect(() => {
    if (!aberto) return;
    setCantos(contornoExistente?.cantos ?? []);
    setErro(null);
  }, [aberto, endereco, contornoExistente]);

  useEffect(() => {
    qtdCantosRef.current = cantos.length;
  }, [cantos]);

  const adicionarCanto = useCallback((canto: CantoMarcado) => {
    setCantos((anteriores) => cantosUtilizaveis([...anteriores, canto]));
    setErro(null);
  }, []);

  const desfazerUltimo = () => {
    setCantos((anteriores) => anteriores.slice(0, -1));
    setErro(null);
  };

  const recomecar = () => {
    setCantos([]);
    setErro(null);
  };

  const marcarComGps = async () => {
    if (aLerGps) return;
    setALerGps(true);
    setErro(null);
    try {
      // Média de 3 leituras frescas: cada leitura fraca é recusada dentro da
      // média e o canto só entra com precisão de até 25 m.
      const local = await getAveragedLocation({
        leituras: 3,
        minimoDeLeituras: 2,
        precisaoMaximaM: PRECISAO_MAXIMA_DO_CANTO_M,
        timeoutMs: 4000
      });
      if (!local) {
        setErro(
          `Sem leitura de GPS precisa (média de 3 leituras, até ${PRECISAO_MAXIMA_DO_CANTO_M} m). Aguarde o sinal ou marque o canto com um toque no mapa.`
        );
        return;
      }
      const precisao = Number(local.accuracy);
      if (!precisaoDoCantoAceitavel(precisao)) {
        setErro(
          Number.isFinite(precisao)
            ? `GPS com precisão de ${Math.round(precisao)} m. O canto precisa de até ${PRECISAO_MAXIMA_DO_CANTO_M} m. Aguarde o sinal ou toque no mapa.`
            : `GPS sem precisão declarada. O canto precisa de até ${PRECISAO_MAXIMA_DO_CANTO_M} m. Aguarde o sinal ou toque no mapa.`
        );
        return;
      }
      adicionarCanto({
        lat: Number(local.lat),
        lng: Number(local.lng),
        accuracy: precisao,
        origem: 'gps',
        lidoEm: new Date().toISOString()
      });
    } catch (falha) {
      logger.warn('>>> [CONTORNO] Falha ao ler o GPS para marcar o canto:', falha);
      setErro('Falha ao ler o GPS. Marque o canto com um toque no mapa.');
    } finally {
      setALerGps(false);
    }
  };

  // Mapa: nasce uma vez por abertura e é removido ao fechar.
  useEffect(() => {
    if (!aberto || !caixaDoMapa.current || mapaRef.current) return;
    let cancelado = false;
    try {
      const mapa = new maplibregl.Map({
        container: caixaDoMapa.current,
        style: estiloDaBase(baseAtualRef.current),
        center: CENTRO_INICIAL,
        zoom: 18,
        // Sem rotação nem duplo-toque: o mapa não pode girar nem saltar de
        // zoom por causa de dois toques rápidos em cantos vizinhos.
        dragRotate: false,
        pitchWithRotate: false,
        touchPitch: false,
        doubleClickZoom: false,
        attributionControl: { compact: true }
      });

      mapa.touchZoomRotate.disableRotation();

      mapa.on('error', (evento) => {
        logger.warn('>>> [CONTORNO] Erro não-fatal do MapLibre:', evento?.error?.message);
      });

      mapa.on('load', () => {
        if (cancelado) return;
        mapaRef.current = mapa;
        setMapaPronto(true);
      });

      // O estilo também recarrega quando o auditor troca satélite ↔ ruas:
      // o desenho dos cantos é reposto depois de cada troca.
      mapa.on('style.load', () => {
        if (!cancelado) setVersaoDoEstilo((versao) => versao + 1);
      });

      // Toque no mapa = posição daquele canto do endereço.
      mapa.on('click', (evento) => {
        adicionarCanto({
          lat: evento.lngLat.lat,
          lng: evento.lngLat.lng,
          origem: 'mapa',
          lidoEm: new Date().toISOString()
        });
      });

      // A vista abre onde o operador está, para ele reconhecer as paredes.
      // Só recentra se ainda não há canto marcado: mover o mapa depois do
      // primeiro toque deslocaria a referência visual do auditor.
      getCurrentLocation(false)
        .then((local) => {
          if (cancelado || !local || !mapa) return;
          if (qtdCantosRef.current > 0) return;
          const lat = Number(local.lat);
          const lng = Number(local.lng);
          if (Number.isFinite(lat) && Number.isFinite(lng)) {
            mapa.setCenter([lng, lat]);
          }
        })
        .catch(() => {
          /* sem sensor a vista fica no centro da operação */
        });
    } catch (falha) {
      logger.warn('>>> [CONTORNO] MapLibre indisponível; só o GPS marca cantos:', falha);
      setErro('O mapa não abriu neste aparelho. Use «MARCAR COM GPS» em cada canto.');
    }

    return () => {
      cancelado = true;
      for (const marcador of marcadoresRef.current) marcador.remove();
      marcadoresRef.current = [];
      if (mapaRef.current) {
        mapaRef.current.remove();
        mapaRef.current = null;
      }
      setMapaPronto(false);
    };
  }, [aberto, adicionarCanto]);

  // Troca a base do mapa: satélite (imagem real) ↔ ruas.
  useEffect(() => {
    const mapa = mapaRef.current;
    if (!mapaPronto || !mapa || baseAtualRef.current === baseMapa) return;
    baseAtualRef.current = baseMapa;
    try {
      mapa.setStyle(estiloDaBase(baseMapa));
    } catch (falha) {
      logger.warn('>>> [CONTORNO] Falha ao trocar a base do mapa:', falha);
    }
  }, [baseMapa, mapaPronto]);

  const escolherBase = (base: BaseDoMapa) => {
    setBaseMapa(base);
    gravarBaseDoMapa(base);
  };

  // Desenho: linha/polígono entre os cantos + número de cada canto.
  useEffect(() => {
    const mapa = mapaRef.current;
    if (!mapaPronto || !mapa) return;

    const anel: [number, number][] = cantos.map((canto) => [canto.lng, canto.lat]);
    const fechado: [number, number][] =
      anel.length >= MINIMO_DE_CANTOS ? [...anel, anel[0]] : anel;

    const desenho =
      fechado.length >= 3
        ? {
            type: 'Feature' as const,
            properties: {},
            geometry: {
              type: 'Polygon' as const,
              coordinates: [fechado]
            }
          }
        : fechado.length === 2
          ? {
              type: 'Feature' as const,
              properties: {},
              geometry: { type: 'LineString' as const, coordinates: fechado }
            }
          : null;

    const dadosDesenho = {
      type: 'FeatureCollection' as const,
      features: desenho ? [desenho] : []
    } as unknown as maplibregl.GeoJSONSourceSpecification['data'];
    try {
      const fonteDesenho = mapa.getSource(FONTE_DESENHO) as maplibregl.GeoJSONSource | undefined;
      if (fonteDesenho) fonteDesenho.setData(dadosDesenho);
      else mapa.addSource(FONTE_DESENHO, { type: 'geojson', data: dadosDesenho });

      if (!mapa.getLayer('contorno-area')) {
        mapa.addLayer({
          id: 'contorno-area',
          type: 'fill',
          source: FONTE_DESENHO,
          paint: { 'fill-color': '#2563EB', 'fill-opacity': 0.18 }
        });
      }
      if (!mapa.getLayer('contorno-borda')) {
        mapa.addLayer({
          id: 'contorno-borda',
          type: 'line',
          source: FONTE_DESENHO,
          paint: { 'line-color': '#2563EB', 'line-width': 3 }
        });
      }
    } catch (falha) {
      logger.warn('>>> [CONTORNO] Falha ao desenhar os cantos:', falha);
    }

    // Pontos numerados em HTML: não dependem das fontes do estilo (o satélite
    // é só imagem) e ficam nítidos em qualquer base.
    for (const marcador of marcadoresRef.current) marcador.remove();
    marcadoresRef.current = [];
    cantos.forEach((canto, indice) => {
      try {
        const elemento = document.createElement('div');
        elemento.textContent = String(indice + 1);
        elemento.style.cssText =
          'width:22px;height:22px;border-radius:9999px;background:#2563EB;border:2px solid #FFFFFF;' +
          'color:#FFFFFF;font:800 11px/18px system-ui,sans-serif;text-align:center;' +
          'box-shadow:0 1px 4px rgba(0,0,0,0.45);pointer-events:none;';
        const marcador = new maplibregl.Marker({ element: elemento, anchor: 'center' })
          .setLngLat([canto.lng, canto.lat])
          .addTo(mapa);
        marcadoresRef.current.push(marcador);
      } catch (falha) {
        logger.warn('>>> [CONTORNO] Falha ao marcar o número do canto:', falha);
      }
    });
  }, [cantos, mapaPronto, versaoDoEstilo]);

  if (!aberto) return null;

  const contorno = contornoDeCantos(endereco, unidade, cantos);
  const cruzou = cantos.length >= MINIMO_DE_CANTOS && contorno === null;
  const prontoParaFechar = cantos.length >= 4 && contorno !== null;
  const ultimoGps = [...cantos].reverse().find((canto) => canto.origem === 'gps');
  const avisosDePrecisao = cantosComPrecisaoAcimaDeMetadeDoMenorLado(cantos);
  const cartao = cruzou
    ? {
        titulo: 'CANTOS CRUZADOS',
        destaque: 'OS CANTOS CRUZAM AS PAREDES',
        dica: 'Desfaça o último canto e marque na ordem do roteiro: 1 → 2 → 3 → 4.'
      }
    : prontoParaFechar
      ? {
          titulo: 'CONTORNO PRONTO',
          destaque: 'TOQUE EM GRAVAR PARA FECHAR',
          dica: 'Local com mais cantos? Continue na mesma direção. Senão, grave.'
        }
      : {
          titulo: `CANTO ${cantos.length + 1}`,
          destaque: rotuloDoCanto(cantos.length),
          dica: 'Toque no mapa no canto físico, na ordem e direção do roteiro (1 → 2 → 3 → 4).'
        };

  const gravar = async () => {
    if (!contorno) {
      setErro(
        `Marque pelo menos ${MINIMO_DE_CANTOS} cantos, na ordem do roteiro (1 → 2 → 3 → 4), sem cruzar paredes.`
      );
      return;
    }
    try {
      await onGravar(contorno);
    } catch (falha) {
      logger.warn('>>> [CONTORNO] Falha ao gravar o contorno:', falha);
      setErro('Não foi possível gravar o contorno neste aparelho.');
    }
  };

  return (
    <div
      id="contorno-do-endereco-modal"
      className="fixed inset-0 z-[600] flex flex-col bg-slate-950/60 backdrop-blur-sm animate-fadeIn"
    >
      <div className="flex-1 min-h-0 flex flex-col bg-bg-main">
        <div className="shrink-0 bg-surface border-b border-border px-4 py-4 flex items-start gap-3">
          <div className="flex-1 min-w-0">
            <p className="text-[9px] font-black text-accent uppercase tracking-widest leading-none">
              {corrigir ? 'Corrigir contorno' : 'Mapear contorno'}
            </p>
            <h2 className="text-[12px] font-black text-ink uppercase tracking-wide leading-snug break-words mt-1">
              {endereco}
            </h2>
          </div>
          <button
            type="button"
            aria-label="Fechar"
            onClick={onFechar}
            className="shrink-0 h-10 w-10 rounded-xl bg-bg-main border border-border flex items-center justify-center text-ink-muted active:scale-95 transition-all"
          >
            <X size={18} />
          </button>
        </div>

        <div className="flex-1 min-h-0 relative bg-bg-main">
          {/* Posição e tamanho INLINE: o MapLibre põe `position: relative` no
              próprio contentor (`.maplibregl-map`) e, com a classe sozinha, a
              caixa ficava com 0 de altura — o mapa aparecia mas não recebia o
              toque. Inline vence a folha de estilos do MapLibre. */}
          <div
            ref={caixaDoMapa}
            className="absolute inset-0 h-full w-full"
            style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 }}
          />

          <div className="pointer-events-none absolute top-3 left-3 right-3">
            <div className="pointer-events-auto bg-surface/95 border border-border rounded-2xl px-4 py-3 shadow-lg">
              <div className="flex items-start gap-3">
                <RoteiroDeLeitura marcados={cantos.length} />
                <div className="flex-1 min-w-0">
                  <p className="text-[8px] font-black text-ink-muted uppercase tracking-widest">
                    {cartao.titulo}
                  </p>
                  <p className="text-[11px] font-black text-ink uppercase tracking-wide mt-0.5">
                    {cartao.destaque}
                  </p>
                  <p className="text-[9px] font-bold text-ink-muted uppercase leading-snug mt-1 flex items-start gap-1.5">
                    <MousePointerClick size={12} className="shrink-0 mt-0.5" />
                    {cartao.dica}
                  </p>
                  {corrigir && (
                    <p className="text-[9px] font-bold text-amber-600 uppercase leading-snug mt-1">
                      Contorno atual no mapa. Use «Recomeçar» para marcar tudo de novo;
                      o desenho gravado substitui o antigo.
                    </p>
                  )}
                  <button
                    type="button"
                    onClick={marcarComGps}
                    disabled={aLerGps}
                    aria-label={`Marcar canto ${cantos.length + 1} com GPS`}
                    className="mt-2 w-full min-h-[56px] rounded-xl bg-[#2563EB] text-white font-black uppercase text-[12px] tracking-widest flex items-center justify-center gap-2 shadow-lg shadow-accent/20 active:scale-95 transition-all disabled:opacity-50"
                  >
                    {aLerGps ? (
                      <Loader2 size={18} className="animate-spin" />
                    ) : (
                      <Crosshair size={18} />
                    )}
                    Marcar canto {cantos.length + 1}
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Base do mapa: satélite (imagem real) ou ruas. Fica acima da
              atribuição (canto inferior direito) para não se sobreporem. */}
          <div className="absolute bottom-10 left-3 flex rounded-xl overflow-hidden border border-border shadow-lg bg-surface/95">
            {BASES_DO_MAPA.map(({ base, rotulo, aria, Icone }) => (
              <button
                key={base}
                type="button"
                aria-label={aria}
                aria-pressed={baseMapa === base}
                onClick={() => escolherBase(base)}
                className={`px-3 py-2 text-[9px] font-black uppercase tracking-widest flex items-center gap-1.5 active:scale-95 transition-all ${
                  baseMapa === base ? 'bg-[#2563EB] text-white' : 'text-ink-muted bg-transparent'
                }`}
              >
                <Icone size={12} />
                {rotulo}
              </button>
            ))}
          </div>
        </div>

        <div className="shrink-0 bg-surface border-t border-border px-4 pt-3 pb-4 space-y-2.5">
          <div className="flex items-center gap-2 text-[9px] font-mono font-bold text-ink-muted uppercase flex-wrap">
            <span>{cantos.length} canto(s) marcado(s)</span>
            {contorno && <span className="text-emerald-600">{contorno.areaM2} m²</span>}
            {aLerGps && <span>A ler GPS · média de 3 leituras…</span>}
            {ultimoGps?.accuracy !== undefined && (
              <span>GPS ±{Math.round(Number(ultimoGps.accuracy))} m</span>
            )}
          </div>

          {avisosDePrecisao.map((aviso) => (
            <p
              key={aviso.indice}
              role="status"
              className="text-[9px] font-bold text-amber-600 uppercase leading-snug"
            >
              Canto {aviso.indice} com GPS ±{Math.round(aviso.accuracy)} m passa de metade do
              menor lado ({aviso.limiteM.toFixed(1).replace('.', ',')} m). Repita a leitura ou
              toque no canto sobre o satélite.
            </p>
          ))}

          {erro && (
            <p role="alert" className="text-[9px] font-bold text-red-600 uppercase leading-snug">
              {erro}
            </p>
          )}

          <div className="flex gap-2">
            <button
              type="button"
              onClick={marcarComGps}
              disabled={aLerGps}
              className="flex-1 py-3 rounded-xl border border-border bg-bg-main text-ink font-black uppercase text-[9px] tracking-widest flex items-center justify-center gap-2 active:scale-95 transition-all disabled:opacity-50"
            >
              {aLerGps ? <Loader2 size={14} className="animate-spin" /> : <Crosshair size={14} />}
              Marcar com GPS
            </button>
            <button
              type="button"
              onClick={desfazerUltimo}
              disabled={cantos.length === 0}
              className="px-4 py-3 rounded-xl border border-border bg-bg-main text-ink-muted active:scale-95 transition-all disabled:opacity-40"
              aria-label="Desfazer último canto"
            >
              <Undo2 size={16} />
            </button>
            <button
              type="button"
              onClick={recomecar}
              disabled={cantos.length === 0}
              className="px-4 py-3 rounded-xl border border-border bg-bg-main text-ink-muted active:scale-95 transition-all disabled:opacity-40"
              aria-label="Recomeçar contorno"
            >
              <RotateCcw size={16} />
            </button>
          </div>

          <button
            type="button"
            onClick={gravar}
            disabled={!contorno}
            className="w-full py-4 rounded-xl bg-[#2563EB] disabled:bg-slate-300 text-white font-black uppercase text-[11px] tracking-widest flex items-center justify-center gap-2 shadow-lg shadow-accent/20 active:scale-95 transition-all"
          >
            <Check size={16} />
            {!contorno
              ? 'Marque 3 cantos para gravar'
              : corrigir
                ? 'Gravar contorno corrigido'
                : 'Gravar contorno e abrir inventário'}
          </button>

          <button
            type="button"
            onClick={onFechar}
            className="w-full py-3 rounded-xl bg-bg-main text-ink-muted font-black uppercase text-[9px] tracking-widest active:scale-95 transition-all"
          >
            Agora não
          </button>
        </div>
      </div>
    </div>
  );
};

export default ContornoDoEnderecoModal;
