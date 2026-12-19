/**
 * ROTA DE RETORNO PELOS PONTOS FRACOS
 * ============================================================================
 * Transforma a lista de pontos fracos do mapa de calor num roteiro de campo:
 *   1. agrupa os pontos pelo ENDEREÇO (`local`);
 *   2. ordena os endereços e os pontos por PROXIMIDADE: parte da referência
 *      (o centro do mapa, quando existe) e segue sempre para o ponto mais
 *      próximo ainda não visitado;
 *   3. leva a marca «revisitar» de cada ponto, guardada no aparelho para o
 *      auditor saber o que já assinalou para nova leitura.
 *
 * O módulo é puro na construção da rota (sem React, sem storage). As marcas
 * usam um armazenamento mínimo injetável (`localStorage` em produção).
 */
import type { PontoFraco } from './pontosFracos';

/** Chave do armazenamento local das marcas de «revisitar». */
export const CHAVE_DAS_MARCAS_DE_REVISITA = 'gbr_revisitar_pontos_v1';

export interface ReferenciaDaRota {
  lat: number;
  lng: number;
}

export interface PontoDaRota {
  ponto: PontoFraco;
  /** Paragem na rota (1..N), na ordem em que o auditor deve medir. */
  ordem: number;
  /** Distância em metros desde a referência ou da paragem anterior. */
  distanciaAnteriorM: number;
  /** O ponto está marcado para nova leitura. */
  revisitar: boolean;
}

export interface GrupoDaRota {
  local: string;
  /** Paragem do primeiro ponto do endereço (1..N). */
  ordem: number;
  /** Distância em metros da referência (ou do fim do grupo anterior) ao 1.º ponto. */
  distanciaM: number;
  pontos: PontoDaRota[];
}

export interface OpcoesDaRota {
  /** Ponto de partida (centro do mapa). Sem ele, a rota começa no 1.º ponto. */
  referencia?: ReferenciaDaRota | null;
  /** Chaves (`chave` do `PontoFraco`) marcadas para nova leitura. */
  marcados?: Iterable<string>;
}

const referenciaValida = (
  referencia: ReferenciaDaRota | null | undefined
): referencia is ReferenciaDaRota =>
  !!referencia &&
  Number.isFinite(referencia.lat) &&
  Number.isFinite(referencia.lng) &&
  Math.abs(referencia.lat) <= 90 &&
  Math.abs(referencia.lng) <= 180 &&
  !(referencia.lat === 0 && referencia.lng === 0);

/** Distância em metros entre dois pontos (Haversine). */
export const distanciaEmMetros = (
  a: { lat: number; lng: number },
  b: { lat: number; lng: number }
): number => {
  const raioDaTerraM = 6371000;
  const phi1 = (a.lat * Math.PI) / 180;
  const phi2 = (b.lat * Math.PI) / 180;
  const deltaPhi = ((b.lat - a.lat) * Math.PI) / 180;
  const deltaLambda = ((b.lng - a.lng) * Math.PI) / 180;
  const h =
    Math.sin(deltaPhi / 2) * Math.sin(deltaPhi / 2) +
    Math.cos(phi1) * Math.cos(phi2) * Math.sin(deltaLambda / 2) * Math.sin(deltaLambda / 2);
  return raioDaTerraM * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
};

/** Texto curto da distância: «45 m» até 1 km, «1,4 km» acima disso. */
export const formatarDistanciaDaRota = (metros: number): string => {
  if (!Number.isFinite(metros) || metros <= 0) return '0 m';
  if (metros < 1000) return `${Math.round(metros)} m`;
  return `${(metros / 1000).toFixed(1).replace('.', ',')} km`;
};

const pontoComDistancia = (
  ponto: PontoFraco,
  cursor: ReferenciaDaRota | null
): { distancia: number; proximo: ReferenciaDaRota } => {
  const atual = { lat: ponto.lat, lng: ponto.lng };
  return {
    distancia: cursor ? distanciaEmMetros(cursor, atual) : 0,
    proximo: atual
  };
};

/**
 * Constrói a rota de retorno agrupada por endereço e ordenada por proximidade.
 *
 * Grupos: pela distância da referência ao ponto mais próximo do endereço (ou
 * pelo nome do endereço, sem referência). Dentro de cada grupo: vizinho mais
 * próximo a partir da posição de partida. A distância do primeiro ponto de um
 * grupo sai do último ponto do grupo anterior, para o percurso ser contínuo.
 */
export const construirRotaDeRetorno = (
  pontos: PontoFraco[],
  opcoes: OpcoesDaRota = {}
): GrupoDaRota[] => {
  const referencia = referenciaValida(opcoes.referencia) ? opcoes.referencia : null;
  const marcados = new Set(opcoes.marcados ?? []);

  const gruposPorLocal = new Map<string, PontoFraco[]>();
  pontos.forEach((ponto) => {
    const local = ponto.local || 'SEM LOCAL';
    const atual = gruposPorLocal.get(local);
    if (atual) atual.push(ponto);
    else gruposPorLocal.set(local, [ponto]);
  });

  const entradas = Array.from(gruposPorLocal.entries()).map(([local, itens]) => {
    const maisProximo = itens.reduce<number>((menor, ponto) => {
      if (!referencia) return Number.POSITIVE_INFINITY;
      const distancia = distanciaEmMetros(referencia, ponto);
      return Math.min(menor, distancia);
    }, Number.POSITIVE_INFINITY);
    return { local, itens, maisProximo };
  });

  entradas.sort((a, b) => {
    if (referencia) {
      const porDistancia = a.maisProximo - b.maisProximo;
      if (porDistancia !== 0) return porDistancia;
    }
    return a.local.localeCompare(b.local);
  });

  let cursor: ReferenciaDaRota | null = referencia;
  let proximaOrdem = 1;
  const rota: GrupoDaRota[] = [];

  entradas.forEach(({ local, itens }) => {
    const restantes = [...itens];
    const pontosDoGrupo: PontoDaRota[] = [];
    let distanciaDoGrupo = 0;

    while (restantes.length > 0) {
      let escolhido = 0;
      let distanciaEscolhida = Number.POSITIVE_INFINITY;
      for (let i = 0; i < restantes.length; i += 1) {
        const { distancia } = pontoComDistancia(restantes[i], cursor);
        if (
          distancia < distanciaEscolhida ||
          (distancia === distanciaEscolhida && restantes[i].chave < restantes[escolhido].chave)
        ) {
          escolhido = i;
          distanciaEscolhida = distancia;
        }
      }
      const [proximo] = restantes.splice(escolhido, 1);
      const { distancia, proximo: comoCursor } = pontoComDistancia(proximo, cursor);
      if (pontosDoGrupo.length === 0) distanciaDoGrupo = distancia;
      pontosDoGrupo.push({
        ponto: proximo,
        ordem: proximaOrdem,
        distanciaAnteriorM: distancia,
        revisitar: marcados.has(proximo.chave)
      });
      proximaOrdem += 1;
      cursor = comoCursor;
    }

    rota.push({
      local,
      ordem: pontosDoGrupo[0]?.ordem ?? proximaOrdem,
      distanciaM: distanciaDoGrupo,
      pontos: pontosDoGrupo
    });
  });

  return rota;
};

type ArmazenamentoDeMarcas = Pick<Storage, 'getItem' | 'setItem'> | null | undefined;

const armazenamentoPadrao = (): ArmazenamentoDeMarcas =>
  typeof localStorage === 'undefined' ? null : localStorage;

/** Lê as chaves marcadas para nova leitura; ignora lixo e repetidos. */
export const lerMarcasDeRevisita = (
  storage: ArmazenamentoDeMarcas = armazenamentoPadrao()
): string[] => {
  if (!storage) return [];
  try {
    const bruto = storage.getItem(CHAVE_DAS_MARCAS_DE_REVISITA);
    if (!bruto) return [];
    const lista = JSON.parse(bruto) as unknown;
    if (!Array.isArray(lista)) return [];
    const unicas: string[] = [];
    lista.forEach((item) => {
      const chave = typeof item === 'string' ? item.trim() : '';
      if (chave && !unicas.includes(chave)) unicas.push(chave);
    });
    return unicas;
  } catch {
    return [];
  }
};

/** Grava a lista de chaves marcadas para nova leitura. */
export const gravarMarcasDeRevisita = (
  marcas: Iterable<string>,
  storage: ArmazenamentoDeMarcas = armazenamentoPadrao()
): void => {
  if (!storage) return;
  try {
    const unicas = Array.from(new Set(Array.from(marcas).filter((m) => typeof m === 'string' && m.trim())));
    storage.setItem(CHAVE_DAS_MARCAS_DE_REVISITA, JSON.stringify(unicas));
  } catch {
    /* sem armazenamento: a marca fica só na memória do ecrã */
  }
};

/** Alterna a marca de uma chave e devolve a lista nova (pura). */
export const alternarMarcaDeRevisita = (marcas: Iterable<string>, chave: string): string[] => {
  const alvo = String(chave ?? '').trim();
  const atual = Array.from(new Set(Array.from(marcas).filter((m) => typeof m === 'string' && m.trim())));
  if (!alvo) return atual;
  if (atual.includes(alvo)) return atual.filter((m) => m !== alvo);
  return [...atual, alvo];
};
