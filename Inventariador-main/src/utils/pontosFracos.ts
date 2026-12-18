/**
 * PONTOS FRACOS DO MAPA DE CALOR
 * ============================================================================
 * Lista, para o auditor, os ativos que precisam de nova medição de posição:
 *   - ponto com pino manual (`_gps_source = 'manual'`), sem precisão de sensor;
 *   - ponto de GPS com precisão acima de 25 m (`GPS_QUALITY.MEDIA`), ou seja,
 *     «fraca» (25–50 m) ou pior (acima de 50 m até ao limite do mapa).
 *
 * A lista lê a MESMA população e os MESMOS filtros do mapa (origem e
 * localidade). O ponto tem de estar no mapa: sintético e ruído acima de 150 m
 * ficam de fora, excepto em endereço com contorno marcado à mão, onde o
 * desenho decide (o `pontoNoMapa` do mapa já aplica essa regra).
 *
 * O módulo é puro (sem React, sem storage) para ser testado sem o ecrã.
 */
import type { Asset } from '../types';
import { mapPointOf, temPontoManual } from './assetGps';
import { GPS_QUALITY } from './gpsCore';

/** Acima desta precisão (m) o ponto de GPS entra na lista de pontos fracos. */
export const LIMITE_DE_PRECISAO_FRACA_M = GPS_QUALITY.MEDIA;

export type MotivoDoPontoFraco = 'pino_manual' | 'precisao_fraca';

export interface PontoFraco {
  chave: string;
  id: string;
  etiqueta: string;
  descricao: string;
  local: string;
  motivo: MotivoDoPontoFraco;
  /** Precisão do sensor em metros; `null` no pino manual. */
  accuracy: number | null;
  lat: number;
  lng: number;
}

export interface MotivoDePontoFraco {
  motivo: MotivoDoPontoFraco;
  accuracy: number | null;
}

/**
 * Classifica um ativo como ponto fraco, ou `null` quando o ponto é bom, não
 * existe ou não é do sensor (sintético).
 */
export const motivoDoPontoFraco = (asset: unknown): MotivoDePontoFraco | null => {
  if (!asset || typeof asset !== 'object') return null;
  // Lê o ponto sem o corte de 150 m: o chamador já filtrou o que entra no mapa.
  if (!mapPointOf(asset, { limitarPrecisao: false })) return null;
  if (temPontoManual(asset)) return { motivo: 'pino_manual', accuracy: null };

  const row = asset as Record<string, unknown>;
  const raw = row._gps_accuracy;
  if (raw === null || raw === undefined || raw === '') return null;
  const accuracy = Number(raw);
  if (!Number.isFinite(accuracy) || accuracy <= 0) return null;
  if (accuracy <= LIMITE_DE_PRECISAO_FRACA_M) return null;
  return { motivo: 'precisao_fraca', accuracy };
};

export interface OpcoesDosPontosFracos {
  /** Nome do endereço/local, a mesma grafia usada no mapa. */
  localDoAtivo: (asset: Asset) => string;
  /** Ponto do ativo no mapa, ou `null` quando não entra no desenho. */
  pontoNoMapa: (asset: Asset) => { lat: number; lng: number } | null;
  /** População do mapa (conferidos + pontos de campo, com contorno). */
  participa?: (asset: Asset) => boolean;
  origemDoAtivo?: (asset: Asset) => string;
  /** Código de origem escolhido no filtro; `'ALL'` ou omisso não recorta. */
  origemSelecionada?: string;
  /** Localidade escolhida no filtro; `'ALL'` ou omisso não recorta. */
  localSelecionado?: string;
}

/**
 * Lista os pontos fracos da vista, ordenados por localidade e, dentro dela,
 * pela pior precisão primeiro (o pino manual, sem precisão, fica no fim).
 */
export const listarPontosFracos = (
  assets: Asset[],
  opcoes: OpcoesDosPontosFracos
): PontoFraco[] => {
  const lista: PontoFraco[] = [];
  assets.forEach((asset, indice) => {
    if (opcoes.participa && !opcoes.participa(asset)) return;
    const motivo = motivoDoPontoFraco(asset);
    if (!motivo) return;
    const ponto = opcoes.pontoNoMapa(asset);
    if (!ponto) return;
    const local = opcoes.localDoAtivo(asset);
    if (
      opcoes.localSelecionado &&
      opcoes.localSelecionado !== 'ALL' &&
      local !== opcoes.localSelecionado
    ) {
      return;
    }
    if (
      opcoes.origemSelecionada &&
      opcoes.origemSelecionada !== 'ALL' &&
      opcoes.origemDoAtivo &&
      opcoes.origemDoAtivo(asset) !== opcoes.origemSelecionada
    ) {
      return;
    }
    const id = String(asset.id ?? asset.primarykey ?? '').trim();
    lista.push({
      chave: id || `${local}#${indice}`,
      id,
      etiqueta: String(asset.etiqueta ?? '').trim(),
      descricao: String(asset.descricaodoativo ?? '').trim(),
      local,
      motivo: motivo.motivo,
      accuracy: motivo.accuracy,
      lat: ponto.lat,
      lng: ponto.lng
    });
  });
  return lista.sort(
    (a, b) =>
      a.local.localeCompare(b.local) ||
      (b.accuracy ?? -1) - (a.accuracy ?? -1) ||
      a.chave.localeCompare(b.chave)
  );
};
