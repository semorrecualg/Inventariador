import React, { useEffect, useRef, useState } from 'react';
import maplibregl, { type StyleSpecification } from 'maplibre-gl';
import { Check, X } from 'lucide-react';
import { logger } from '../utils/logger';
import { distanceMeters, isValidCoordinate } from '../utils/gpsCore';

interface AjustarPosicaoModalProps {
  aberto: boolean;
  /** Identificação do ativo no cabeçalho (etiqueta). */
  etiqueta?: string;
  /** Ponto atual do ativo, quando existe. */
  pontoInicial?: { lat: number; lng: number } | null;
  onFechar: () => void;
  /** Recebe o pino escolhido no mapa de satélite. */
  onGravar: (ponto: { lat: number; lng: number }) => void;
}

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

/** Centro inicial quando o ativo ainda não tem ponto: Goiânia. */
const CENTRO_INICIAL: [number, number] = [-49.2602, -16.6798];

/**
 * AJUSTE MANUAL DO PINO DO ATIVO
 * ============================================================================
 * Dentro de um galpão o GPS do telemóvel erra mais do que a sala. O auditor vê
 * o ativo, mas o ponto cai longe. Este modal abre o mapa de satélite com um
 * pino arrastável: o auditor arrasta o pino (ou toca no lugar certo) e grava o
 * ponto manual. O ponto anterior fica no histórico do ativo.
 */
const AjustarPosicaoModal: React.FC<AjustarPosicaoModalProps> = ({
  aberto,
  etiqueta,
  pontoInicial,
  onFechar,
  onGravar
}) => {
  const latInicial = pontoInicial?.lat ?? null;
  const lngInicial = pontoInicial?.lng ?? null;
  const [ponto, setPonto] = useState<{ lat: number; lng: number } | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const mapaRef = useRef<maplibregl.Map | null>(null);
  const marcadorRef = useRef<maplibregl.Marker | null>(null);

  useEffect(() => {
    if (!aberto) return;
    const temInicial =
      latInicial !== null &&
      lngInicial !== null &&
      isValidCoordinate(latInicial, lngInicial);
    const inicial = temInicial ? { lat: latInicial as number, lng: lngInicial as number } : null;
    setPonto(inicial);

    if (!containerRef.current) return;
    let mapa: maplibregl.Map;
    try {
      mapa = new maplibregl.Map({
        container: containerRef.current,
        style: ESTILO_SATELITE,
        center: inicial ? [inicial.lng, inicial.lat] : CENTRO_INICIAL,
        zoom: inicial ? 19 : 16,
        attributionControl: { compact: true }
      });
      mapa.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
    } catch (falha) {
      logger.warn('>>> [GPS] Falha ao abrir o mapa de ajuste do pino:', falha);
      return;
    }
    mapaRef.current = mapa;

    const marcador = new maplibregl.Marker({ draggable: true, color: '#2563EB' });
    if (inicial) marcador.setLngLat([inicial.lng, inicial.lat]);
    marcador.addTo(mapa);
    marcadorRef.current = marcador;

    marcador.on('dragend', () => {
      const pos = marcador.getLngLat();
      if (isValidCoordinate(pos.lat, pos.lng)) setPonto({ lat: pos.lat, lng: pos.lng });
    });

    mapa.on('click', (evento) => {
      const { lat, lng } = evento.lngLat;
      if (!isValidCoordinate(lat, lng)) return;
      marcador.setLngLat([lng, lat]);
      setPonto({ lat, lng });
    });

    return () => {
      try {
        marcador.remove();
        mapa.remove();
      } catch (falha) {
        logger.warn('>>> [GPS] Falha ao fechar o mapa de ajuste do pino:', falha);
      }
      mapaRef.current = null;
      marcadorRef.current = null;
    };
  }, [aberto, latInicial, lngInicial]);

  if (!aberto) return null;

  const deslocamentoM =
    ponto && latInicial !== null && lngInicial !== null
      ? distanceMeters({ lat: latInicial, lng: lngInicial }, ponto)
      : null;

  const confirmar = () => {
    if (!ponto || !isValidCoordinate(ponto.lat, ponto.lng)) return;
    onGravar(ponto);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Ajustar posição do ativo no mapa de satélite"
      className="fixed inset-0 z-[620] flex items-end sm:items-center justify-center bg-slate-950/80 backdrop-blur-sm p-3 animate-fadeIn"
      onClick={onFechar}
    >
      <div
        className="bg-surface w-full max-w-lg rounded-3xl border border-border shadow-2xl overflow-hidden max-h-[92vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 px-5 pt-5 pb-3">
          <div className="min-w-0">
            <p className="text-[9px] font-black uppercase tracking-[0.2em] text-ink-muted">Ajustar no satélite</p>
            <p className="text-sm font-black uppercase text-ink truncate">{etiqueta || 'ATIVO'}</p>
          </div>
          <button
            type="button"
            onClick={onFechar}
            aria-label="Fechar ajuste de posição"
            className="w-9 h-9 rounded-xl bg-bg-main border border-border text-ink-muted flex items-center justify-center active:scale-90 transition-all"
          >
            <X size={18} />
          </button>
        </div>

        <p className="px-5 text-[10px] font-semibold text-ink-muted leading-snug">
          Arraste o pino ou toque no lugar físico do ativo. O ponto manual substitui o ponto do GPS e entra no mapa de calor. O ponto anterior fica no histórico.
        </p>

        <div className="px-5 pt-3">
          <div ref={containerRef} className="w-full h-72 rounded-2xl overflow-hidden border border-border bg-slate-800" />
        </div>

        <div className="px-5 py-3 space-y-1">
          <p className="text-[11px] font-bold font-mono text-ink">
            {ponto ? `${ponto.lat.toFixed(6)}, ${ponto.lng.toFixed(6)}` : 'Toque no mapa para marcar o ponto.'}
          </p>
          {deslocamentoM !== null && deslocamentoM > 0 && (
            <p className="text-[9px] font-bold uppercase tracking-wider text-ink-muted">
              Deslocamento em relação ao ponto atual: {Math.round(deslocamentoM)} m
            </p>
          )}
        </div>

        <div className="px-5 pb-5 flex items-center gap-2">
          <button
            type="button"
            onClick={onFechar}
            className="flex-1 py-3 rounded-xl border border-border bg-bg-main text-ink-muted text-[10px] font-black uppercase tracking-[0.15em] active:scale-95 transition-all"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={confirmar}
            disabled={!ponto}
            className="flex-1 py-3 rounded-xl bg-accent text-white text-[10px] font-black uppercase tracking-[0.15em] flex items-center justify-center gap-2 active:scale-95 transition-all disabled:opacity-50 disabled:active:scale-100"
          >
            <Check size={14} /> Gravar pino
          </button>
        </div>
      </div>
    </div>
  );
};

export default AjustarPosicaoModal;
