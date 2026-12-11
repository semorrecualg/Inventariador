/**
 * CENTRO DO MAPA — onde a vista abre
 * ============================================================================
 * O mapa de calor abria sempre em São Paulo quando ainda não havia leitura
 * carregada (`initialCenter` caía no literal -23,55/-46,63) e ficava lá mesmo
 * depois de os ativos chegarem: o `initMap` corre uma só vez, no mount.
 *
 * Aqui fica a decisão do centro, fora do React e testável:
 *   1. a média das leituras do inventário (`centroDosPontos`);
 *   2. a âncora GPS da filial do contrato, quando não há leitura nenhuma;
 *   3. nada — o chamador decide (o mapa usa o centro do país e diz que não
 *      está posicionado; nunca finge que a filial fica noutro sítio).
 *
 * A âncora é lida das mesmas chaves que o `UnitConfigurator` grava
 * (`utils/gpsAnchors`): `kardek_gps_ancora_<unidade>` no localStorage e o par
 * `gps_lat_/gps_lng_<unidade>` no sessionStorage, aceite só com
 * `unit_gps_config_<unidade>` (rascunho de clique no mapa não conta).
 */

export interface CentroDoMapa {
  lat: number;
  lng: number;
}

const pontoUtilizavel = (lat: number, lng: number): boolean =>
  Number.isFinite(lat) &&
  Number.isFinite(lng) &&
  Math.abs(lat) <= 90 &&
  Math.abs(lng) <= 180 &&
  !(lat === 0 && lng === 0);

/** Média das leituras válidas; `null` sem nenhuma. */
export const centroDosPontos = (
  pontos: ReadonlyArray<{ lat: number; lng: number }> | null | undefined
): CentroDoMapa | null => {
  const validos = (Array.isArray(pontos) ? pontos : []).filter(
    (ponto) => !!ponto && pontoUtilizavel(Number(ponto.lat), Number(ponto.lng))
  );
  if (validos.length === 0) return null;
  const soma = validos.reduce(
    (acc, ponto) => ({ lat: acc.lat + Number(ponto.lat), lng: acc.lng + Number(ponto.lng) }),
    { lat: 0, lng: 0 }
  );
  return { lat: soma.lat / validos.length, lng: soma.lng / validos.length };
};

/** Chave comparável: caixa, acento, hífen e espaço não separam a mesma filial. */
const chave = (valor: unknown): string =>
  String(valor ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');

const lerRegisto = (texto: string | null): CentroDoMapa | null => {
  if (!texto) return null;
  try {
    const parsed = JSON.parse(texto) as { lat?: unknown; lng?: unknown; latitude?: unknown; longitude?: unknown };
    const lat = Number(parsed?.lat ?? parsed?.latitude);
    const lng = Number(parsed?.lng ?? parsed?.longitude);
    return pontoUtilizavel(lat, lng) ? { lat, lng } : null;
  } catch {
    return null;
  }
};

type LeitorDeStorage = Pick<Storage, 'length' | 'key' | 'getItem'> | null | undefined;

/**
 * Âncora GPS da filial, quando a base a tem guardada no aparelho.
 * Devolve `null` sem âncora, com âncora inválida ou com storage indisponível.
 */
export const ancoraDaFilial = (
  filial: string | null | undefined,
  local: LeitorDeStorage = typeof localStorage !== 'undefined' ? localStorage : null,
  session: LeitorDeStorage = typeof sessionStorage !== 'undefined' ? sessionStorage : null
): CentroDoMapa | null => {
  const alvo = chave(filial);
  if (!alvo) return null;

  try {
    if (local) {
      for (let i = 0; i < local.length; i++) {
        const nome = local.key(i);
        if (!nome || !nome.startsWith('kardek_gps_ancora_')) continue;
        if (chave(nome.slice('kardek_gps_ancora_'.length)) !== alvo) continue;
        const ancora = lerRegisto(local.getItem(nome));
        if (ancora) return ancora;
      }
    }
  } catch {
    /* storage indisponível — tenta o sessionStorage */
  }

  try {
    if (session) {
      for (let i = 0; i < session.length; i++) {
        const nome = session.key(i);
        if (!nome || !nome.startsWith('gps_lat_')) continue;
        const unidade = nome.slice('gps_lat_'.length);
        if (chave(unidade) !== alvo) continue;
        // Sem config salva é rascunho de clique no mapa: não é a âncora.
        if (!session.getItem(`unit_gps_config_${unidade}`)) continue;
        const lat = Number(session.getItem(nome));
        const lng = Number(session.getItem(`gps_lng_${unidade}`));
        if (pontoUtilizavel(lat, lng)) return { lat, lng };
      }
    }
  } catch {
    /* storage indisponível */
  }

  return null;
};
