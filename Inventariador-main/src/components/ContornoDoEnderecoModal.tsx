import React, { useCallback, useEffect, useRef, useState } from 'react';
import maplibregl from 'maplibre-gl';
import { Check, Crosshair, Loader2, MousePointerClick, RotateCcw, Undo2, X } from 'lucide-react';
import { getCurrentLocation } from '../utils/gpsUtils';
import { logger } from '../utils/logger';
import {
  MINIMO_DE_CANTOS,
  cantosUtilizaveis,
  contornoDeCantos,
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

/** Mapa limpo, sem token: o mesmo estilo público do cartão de calor. */
const ESTILO_MAPA = 'https://tiles.openfreemap.org/styles/positron';

/** Centro inicial: Goiânia, onde a operação da GBR KARDEK corre. */
const CENTRO_INICIAL: [number, number] = [-49.2602, -16.6798];

const FONTE_CANTOS = 'contorno-cantos-source';
const FONTE_DESENHO = 'contorno-desenho-source';

/**
 * MARCAR OS CANTOS DO ENDEREÇO
 * ============================================================================
 * O GPS dentro da sala não desenha paredes. Aqui o operador marca os cantos,
 * um a um, no mapa: cada toque grava a coordenada daquele canto. Quem prefere
 * o sensor pode usar «MARCAR COM GPS» parado no canto.
 *
 * O ecrã diz qual é o canto seguinte (porta, parede da direita, fundo…) e só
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
  const [mapaPronto, setMapaPronto] = useState(false);
  const [cantos, setCantos] = useState<CantoMarcado[]>([]);
  const [erro, setErro] = useState<string | null>(null);
  const [aLerGps, setALerGps] = useState(false);

  // Cada abertura recomeça do contorno gravado (ou vazio).
  useEffect(() => {
    if (!aberto) return;
    setCantos(contornoExistente?.cantos ?? []);
    setErro(null);
  }, [aberto, endereco, contornoExistente]);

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
      const local = await getCurrentLocation(true);
      if (!local) {
        setErro('Sem leitura de GPS. Marque o canto com um toque no mapa.');
        return;
      }
      adicionarCanto({
        lat: Number(local.lat),
        lng: Number(local.lng),
        accuracy: Number(local.accuracy),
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
        style: ESTILO_MAPA,
        center: CENTRO_INICIAL,
        zoom: 18
      });

      mapa.on('error', (evento) => {
        logger.warn('>>> [CONTORNO] Erro não-fatal do MapLibre:', evento?.error?.message);
      });

      mapa.on('load', () => {
        if (cancelado) return;
        mapaRef.current = mapa;
        setMapaPronto(true);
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
      getCurrentLocation(false)
        .then((local) => {
          if (cancelado || !local || !mapa) return;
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
      if (mapaRef.current) {
        mapaRef.current.remove();
        mapaRef.current = null;
      }
      setMapaPronto(false);
    };
  }, [aberto, adicionarCanto]);

  // Desenho: pontos numerados + linha/polígono entre os cantos marcados.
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

    const fonteDesenho = mapa.getSource(FONTE_DESENHO) as maplibregl.GeoJSONSource | undefined;
    const dadosDesenho = {
      type: 'FeatureCollection' as const,
      features: desenho ? [desenho] : []
    } as unknown as maplibregl.GeoJSONSourceSpecification['data'];
    if (fonteDesenho) fonteDesenho.setData(dadosDesenho);
    else mapa.addSource(FONTE_DESENHO, { type: 'geojson', data: dadosDesenho });

    const dadosCantos = {
      type: 'FeatureCollection' as const,
      features: cantos.map((canto, indice) => ({
        type: 'Feature' as const,
        properties: { ordem: indice + 1 },
        geometry: { type: 'Point' as const, coordinates: [canto.lng, canto.lat] }
      }))
    } as unknown as maplibregl.GeoJSONSourceSpecification['data'];
    const fonteCantos = mapa.getSource(FONTE_CANTOS) as maplibregl.GeoJSONSource | undefined;
    if (fonteCantos) fonteCantos.setData(dadosCantos);
    else mapa.addSource(FONTE_CANTOS, { type: 'geojson', data: dadosCantos });

    try {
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
      if (!mapa.getLayer('contorno-ponto')) {
        mapa.addLayer({
          id: 'contorno-ponto',
          type: 'circle',
          source: FONTE_CANTOS,
          paint: {
            'circle-radius': 9,
            'circle-color': '#2563EB',
            'circle-stroke-color': '#FFFFFF',
            'circle-stroke-width': 2
          }
        });
      }
      if (!mapa.getLayer('contorno-numero')) {
        mapa.addLayer({
          id: 'contorno-numero',
          type: 'symbol',
          source: FONTE_CANTOS,
          layout: {
            'text-field': ['to-string', ['get', 'ordem']] as unknown as maplibregl.ExpressionSpecification,
            'text-size': 11,
            'text-allow-overlap': true
          },
          paint: { 'text-color': '#FFFFFF' }
        });
      }
    } catch (falha) {
      logger.warn('>>> [CONTORNO] Falha ao desenhar os cantos:', falha);
    }
  }, [cantos, mapaPronto]);

  if (!aberto) return null;

  const proximo = rotuloDoCanto(cantos.length);
  const contorno = contornoDeCantos(endereco, unidade, cantos);

  const gravar = async () => {
    if (!contorno) {
      setErro(
        `Marque pelo menos ${MINIMO_DE_CANTOS} cantos, em ordem, sem cruzar paredes.`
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

        <div className="flex-1 min-h-0 relative bg-slate-200">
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
            <div className="bg-surface/95 border border-border rounded-2xl px-4 py-3 shadow-lg">
              <p className="text-[8px] font-black text-ink-muted uppercase tracking-widest">
                Canto {cantos.length + 1}
              </p>
              <p className="text-[11px] font-black text-ink uppercase tracking-wide mt-0.5">
                {proximo}
              </p>
              <p className="text-[9px] font-bold text-ink-muted uppercase leading-snug mt-1 flex items-center gap-1.5">
                <MousePointerClick size={12} className="shrink-0" />
                Toque no mapa em cima do canto. Siga os ponteiros do relógio.
              </p>
              {corrigir && (
                <p className="text-[9px] font-bold text-amber-600 uppercase leading-snug mt-1">
                  Contorno atual no mapa. Use «Recomeçar» para marcar tudo de novo;
                  o desenho gravado substitui o antigo.
                </p>
              )}
            </div>
          </div>
        </div>

        <div className="shrink-0 bg-surface border-t border-border px-4 pt-3 pb-4 space-y-2.5">
          <div className="flex items-center gap-2 text-[9px] font-mono font-bold text-ink-muted uppercase">
            <span>{cantos.length} canto(s) marcado(s)</span>
            {contorno && <span className="text-emerald-600">{contorno.areaM2} m²</span>}
          </div>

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
