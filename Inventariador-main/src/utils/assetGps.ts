/**
 * Ponte única entre a grafia do app e a da nuvem para o ponto do ativo.
 *
 * O app grava a posição da conferência em `latitude`/`longitude` (ver
 * `docs/GPS_ANCORA_E_MAPA_DE_CALOR.md` § 3.2), mas a tabela `assets` do
 * Supabase guarda o mesmo par nas colunas `gps_lat`/`gps_lng`. Sem esta
 * conversão o envio subia o ativo sem coordenada, o pull descia a linha com
 * `gps_lat` e a ficha/mapa de calor liam `latitude` vazia.
 *
 * A ordem de leitura é a da canónica para a legada: `latitude`/`longitude`
 * primeiro, `gps_lat`/`gps_lng` como contingência (carga de planilha antiga).
 */

import { GPS_ACCURACY, isValidCoordinate } from './gpsCore';

export interface AssetGpsPair {
  lat: number;
  lng: number;
}

/**
 * Converte um valor vindo do Dexie/Postgres num número finito, sem os atalhos
 * do `Number()`: `null`, `undefined` e `''` são ausência de leitura, e não 0 —
 * um `Number(null)` silencioso colocaria o ativo na latitude do Equador.
 */
const toCoordinate = (value: unknown): number | null => {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
};

/**
 * Devolve o par utilizável do ativo, ou `null` quando não há leitura válida.
 * Valida com `isValidCoordinate` (faixas geográficas e rejeição do par 0,0).
 */
export const assetGpsPair = (asset: unknown): AssetGpsPair | null => {
  if (!asset || typeof asset !== 'object') return null;
  const row = asset as Record<string, unknown>;

  const candidates: Array<[unknown, unknown]> = [
    [row.latitude, row.longitude],
    [row.gps_lat, row.gps_lng],
  ];

  for (const [rawLat, rawLng] of candidates) {
    const lat = toCoordinate(rawLat);
    const lng = toCoordinate(rawLng);
    if (lat === null || lng === null) continue;
    if (isValidCoordinate(lat, lng)) return { lat, lng };
  }

  return null;
};

/**
 * Colunas de GPS para o upsert da nuvem: o par e a qualidade do ponto.
 *
 * Leva `gps_lat`/`gps_lng` e, quando existem no registo, `gps_accuracy`,
 * `gps_source` e `gps_at`. Sem leitura válida devolve `{}` — e não
 * `{ gps_lat: null, gps_lng: null }`. No `ON CONFLICT DO UPDATE` a coluna
 * ausente do payload fica como está, por isso um ativo conferido sem GPS (ou
 * com a leitura descartada) não pode apagar a coordenada que outro aparelho
 * já gravou na nuvem.
 *
 * Um ponto manual (`_gps_accuracy = null`) envia `gps_accuracy: null` para
 * limpar a precisão de sensor que a nuvem tinha; `gps_source` diz `manual`.
 */
export const assetGpsColumns = (asset: unknown): Record<string, unknown> => {
  const gps = assetGpsPair(asset);
  if (!gps) return {};
  const row = (asset && typeof asset === 'object' ? asset : {}) as Record<string, unknown>;
  const colunas: Record<string, unknown> = { gps_lat: gps.lat, gps_lng: gps.lng };

  if (row._gps_accuracy !== undefined) {
    if (row._gps_accuracy === null || row._gps_accuracy === '') {
      colunas.gps_accuracy = null;
    } else {
      const acc = Number(row._gps_accuracy);
      if (Number.isFinite(acc)) colunas.gps_accuracy = acc;
    }
  }
  const fonte = row._gps_source;
  if (typeof fonte === 'string' && fonte.trim()) {
    colunas.gps_source = fonte.trim().toLowerCase();
  }
  const quando = row._gps_at;
  if (typeof quando === 'string' && quando.trim()) {
    colunas.gps_at = quando.trim();
  }
  return colunas;
};

/**
 * Colunas de qualidade da nuvem → trio do app (`_gps_accuracy`, `_gps_source`,
 * `_gps_at`). Usada no pull (`mapCloudAssetRow`) e na adoção do ponto quando a
 * nuvem vence o conflito de subida.
 */
export const camposGpsDaNuvem = (row: unknown): Record<string, unknown> => {
  if (!row || typeof row !== 'object') return {};
  const r = row as Record<string, unknown>;
  const campos: Record<string, unknown> = {};

  if ('gps_accuracy' in r) {
    if (r.gps_accuracy === null || r.gps_accuracy === undefined || r.gps_accuracy === '') {
      campos._gps_accuracy = null;
    } else {
      const acc = Number(r.gps_accuracy);
      if (Number.isFinite(acc)) campos._gps_accuracy = acc;
    }
  }
  if ('gps_source' in r) {
    const fonte = typeof r.gps_source === 'string' ? r.gps_source.trim() : '';
    campos._gps_source = fonte || null;
  }
  if ('gps_at' in r) {
    const quando = typeof r.gps_at === 'string' ? r.gps_at.trim() : '';
    campos._gps_at = quando || null;
  }
  return campos;
};

/**
 * O PONTO DA LEITURA DE CAMPO MAIS RECENTE VENCE O PULL
 * ============================================================================
 * O pull remontava a linha do ativo a partir da nuvem, e o ponto descia com
 * ela. Um aparelho que já tinha lido o GPS no campo recebia de volta a
 * coordenada antiga que a nuvem ainda guardava (envio anterior, outro aparelho,
 * coluna `gps_lat` que só agora existe) e o mapa de calor voltava ao ponto
 * errado — sem que ninguém tivesse tocado no ativo outra vez.
 *
 * A regra é por TEMPO, como a decisão da conferência (ver `utils/conferencia`):
 *   1. sem ponto local válido, não há nada a defender — a nuvem fica;
 *   2. a nuvem sem ponto não apaga a leitura local (a coluna ausente do upsert
 *      já não limpa a coordenada do outro lado, ver `assetGpsColumns`);
 *   3. com ponto dos dois lados, vence o mais recente; sem data de nenhum dos
 *      lados, a nuvem fica. Nunca se inventa uma data para o carimbo local.
 *
 * Devolve só o par a repor (vazio quando a nuvem vence), para o merge fazer
 * `{ ...linhaDaNuvem, ...preservarGpsMaisRecente(local, linhaDaNuvem) }`.
 */

/** Data legível do ponto: a do GPS quando existir, senão a da leitura/toque. */
const dataDoPonto = (asset: unknown): string | null => {
  if (!asset || typeof asset !== 'object') return null;
  const row = asset as Record<string, unknown>;
  const candidatos = [row._gps_at, row._dataLeitura, row._lastUpdated, row.updated_at];
  for (const valor of candidatos) {
    if (valor === null || valor === undefined) continue;
    const texto = String(valor).trim();
    if (texto) return texto;
  }
  return null;
};

const instanteDoPonto = (asset: unknown): number | null => {
  const data = dataDoPonto(asset);
  if (!data) return null;
  const instante = new Date(data).getTime();
  return Number.isFinite(instante) ? instante : null;
};

export const preservarGpsMaisRecente = (
  local: unknown,
  nuvem: unknown
): { latitude?: number; longitude?: number; gps_lat?: number; gps_lng?: number } => {
  const gpsLocal = assetGpsPair(local);
  if (!gpsLocal) return {};
  const gpsNuvem = assetGpsPair(nuvem);
  const repor = () => ({
    latitude: gpsLocal.lat,
    longitude: gpsLocal.lng,
    gps_lat: gpsLocal.lat,
    gps_lng: gpsLocal.lng,
  });
  if (!gpsNuvem) return repor();

  const tLocal = instanteDoPonto(local);
  if (tLocal === null) return {}; // sem data local, não se afirma que é mais nova
  const tNuvem = instanteDoPonto(nuvem);
  if (tNuvem !== null && tNuvem >= tLocal) return {};
  return repor();
};

/**
 * O PONTO DA LINHA ACTUAL NÃO PODE SER APAGADO POR UM SNAPSHOT ATRASADO
 * ============================================================================
 * O GPS é o único campo que chega DEPOIS do commit: a conferência grava o
 * registo primeiro e `enrichAssetWithGps` só faz o patch da posição quando o
 * sensor entrega a leitura. Quem grava por buffer (`localDb.assets.flush`,
 * `sqliteService.flushFieldChanges`) escreve o snapshot tirado antes da
 * leitura e a linha ficava com o par vazio — a ficha voltava a `LATITUDE ---`.
 *
 * A regra é a mesma do pull (`preservarGpsMaisRecente`), agora aplicada dentro
 * do aparelho: com ponto dos dois lados vence o mais recente; snapshot sem
 * ponto nunca apaga o da linha. A proveniência (`_gps_*`, altitude, andar)
 * viaja junto com o par — coordenadas de uma leitura não podem ficar com a
 * precisão/fonte de outra.
 *
 * Devolve só o que há a repor (vazio quando o snapshot já traz o ponto certo).
 */
export const reporPontoMaisRecente = (
  linhaAtual: unknown,
  snapshot: unknown
): Record<string, unknown> => {
  if (!assetGpsPair(linhaAtual)) return {};
  const ponto = preservarGpsMaisRecente(linhaAtual, snapshot);
  if (Object.keys(ponto).length === 0) return {};
  const row = linhaAtual as Record<string, unknown>;
  return {
    ...ponto,
    _gps_accuracy: row._gps_accuracy ?? null,
    _gps_source: row._gps_source ?? null,
    _gps_at: row._gps_at ?? null,
    _altitude_metros: row._altitude_metros ?? null,
  };
};

/**
 * O PONTO QUE PODE ENTRAR NO MAPA DE CALOR
 * ============================================================================
 * O mapa filtrava só por `isValidCoordinate` — o que já barra o par `(0,0)` e as
 * coordenadas fora de faixa, mas deixava passar duas coisas que não são
 * leitura de campo:
 *
 *   - `_gps_source = 'synthetic'` (âncora/admin/sandbox): coordenada de
 *     contingência, nunca do sensor — plotá-la no mapa dá um ponto que ninguém
 *     leu;
 *   - precisão acima de `GPS_ACCURACY.DISCARD` (150 m): ruído de rede/célula.
 *
 * Registo legado (sem `_gps_source`, sem `_gps_accuracy`) continua a entrar se
 * o par for válido — é o caso das cargas antigas de planilha. O ponto pode
 * estar em `latitude`/`longitude` ou na grafia da nuvem (`gps_lat`/`gps_lng`);
 * ambos passam por `assetGpsPair`.
 *
 * `limitarPrecisao: false` desliga só o corte dos 150 m. O endereço com
 * contorno marcado usa-o: o polígono do auditor decide dentro/fora, e a
 * precisão declarada da leitura não tira o ativo do endereço.
 *
 * @see docs/GPS_ANCORA_E_MAPA_DE_CALOR.md §2 (item 8) e §3.3
 */
export const mapPointOf = (
  asset: unknown,
  opcoes: { limitarPrecisao?: boolean } = {}
): AssetGpsPair | null => {
  const ponto = assetGpsPair(asset);
  if (!ponto) return null;
  const row = asset as Record<string, unknown>;

  if (String(row._gps_source ?? '').trim().toLowerCase() === 'synthetic') return null;

  const limitarPrecisao = opcoes.limitarPrecisao !== false;
  const precisao = row._gps_accuracy;
  if (limitarPrecisao && precisao !== null && precisao !== undefined && precisao !== '') {
    const acc = Number(precisao);
    // Precisão declarada e utilizável: acima do limite é ruído de rede.
    if (Number.isFinite(acc) && acc > GPS_ACCURACY.DISCARD) return null;
  }

  return ponto;
};

/** Atalho booleano para os filtros do mapa. */
export const hasMapCoords = (asset: unknown): boolean => mapPointOf(asset) !== null;

/**
 * O PONTO FOI COLOCADO À MÃO NO MAPA DE SATÉLITE
 * ============================================================================
 * `_gps_source = 'manual'` é o pino que o auditor arrasta no mapa de satélite
 * (ficha do ativo). Não tem precisão de sensor (`_gps_accuracy = null`) e
 * entra no mapa de calor como qualquer ponto real — a origem `synthetic` é que
 * continua barrada. Enquanto o ponto for manual, editar a ficha não volta a
 * pedir GPS ao sensor: o ajuste feito à mão prevalece.
 */
export const temPontoManual = (asset: unknown): boolean => {
  if (!asset || typeof asset !== 'object') return false;
  return String((asset as Record<string, unknown>)._gps_source ?? '').trim().toLowerCase() === 'manual';
};
