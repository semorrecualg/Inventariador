/**
 * LEITURAS DO DIA — o que o levantamento de campo entrega à colcha de retalhos
 * ============================================================================
 * O cartão da colcha (IDW + contorno) recebe `{ lat, lng, value, accuracy }`.
 * O inventário não guarda «leituras»: guarda ATIVOS, e um ativo só é leitura de
 * campo quando as três coisas são verdadeiras ao mesmo tempo:
 *
 *   1. está CONFERIDO (`isConferido`: flag local ou coluna de auditoria);
 *   2. tem PONTO utilizável (`mapPointOf`: coordenada válida, sem
 *      `_gps_source = 'synthetic'`, sem precisão acima do limite de descarte);
 *   3. tem carimbo de leitura (`_dataLeitura`; na falta dele, `_gps_at`).
 *      O GPS pode chegar DEPOIS da conferência (`enrichAssetWithGps` faz o patch
 *      da posição) e nesse caminho só `_gps_at` é carimbado: exigir
 *      `_dataLeitura` fazia o ativo desaparecer da colcha do dia.
 *
 * A regra vive aqui, fora do React, porque é fácil de escrever mal e difícil de
 * ver no ecrã: um `_conferido` lido à mão deixava de fora as escritas legadas, e
 * um `Number(latitude)` silencioso punha o ativo no Equador.
 *
 * O DIA. O cartão começa pelo dia local de hoje; se hoje ainda não houver
 * leituras, mostra o dia mais recente que tem (e diz qual é), para o painel não
 * aparecer vazio só porque o levantamento foi ontem. Nunca mistura dois dias
 * numa colcha: a interpolação juntaria leituras de dias diferentes como se
 * fossem o mesmo momento do campo.
 *
 * O QUE A COLCHA PINTA. O `value` de cada ponto é o valor de aquisição
 * (`vlraquisic`) do ativo conferido — o número que o painel já usa nos cartões
 * financeiros. Sem valor legível o ponto entra na mesma (o processador assume
 * 1); o que não se faz é inventar uma coordenada ou um dia.
 */
import { effectiveAssetAddress, type AssetAddressFields } from './assetAddress';
import { mapPointOf } from './assetGps';
import { isConferido } from './conferencia';
import type { PontoGps } from './spatialProcessor';

export interface ResumoDasLeituras {
  /** Leituras do dia escolhido, prontas para o cartão. */
  pontos: PontoGps[];
  /** Dia escolhido, em `AAAA-MM-DD` local — `null` sem nenhuma leitura. */
  dia: string | null;
  /** `true` quando o dia escolhido é o de hoje. */
  ehHoje: boolean;
  /** Dia escolhido no formato do ecrã (`DD/MM/AAAA`) — `null` sem leituras. */
  rotuloDia: string | null;
  /** Ativos recebidos, incluindo os que não entram. */
  total: number;
  /** Ativos conferidos com ponto utilizável (qualquer dia). */
  conferidosComGps: number;
  /** Ativos conferidos e com ponto, mas de outro dia. */
  outroDia: number;
  /** Ativos conferidos e com ponto, sem `_dataLeitura` nem `_gps_at` legíveis. */
  semData: number;
  /** Ativos conferidos mas com ponto recusado (synthetic, ruído, `(0,0)`). */
  semPonto: number;
  /** Ativos sem marca de conferência. */
  naoConferidos: number;
}

/** Dia local (`AAAA-MM-DD`) de um carimbo; `null` quando não é uma data. */
export const diaLocal = (valor: unknown): string | null => {
  if (valor === null || valor === undefined || valor === '') return null;
  const data = new Date(String(valor));
  if (!Number.isFinite(data.getTime())) return null;
  const ano = data.getFullYear();
  const mes = String(data.getMonth() + 1).padStart(2, '0');
  const dia = String(data.getDate()).padStart(2, '0');
  return `${ano}-${mes}-${dia}`;
};

/**
 * Carimbo do dia da leitura: `_dataLeitura` manda; `_gps_at` é o recurso para a
 * leitura que só gravou a posição (o GPS chega depois da decisão de
 * conferência), e o instante acompanha o carimbo que o dia usou.
 */
const carimboDoAtivo = (
  ativo: Record<string, unknown>
): { dia: string; instante: string } | null => {
  for (const valor of [ativo._dataLeitura, ativo._gps_at]) {
    const dia = diaLocal(valor);
    if (dia) return { dia, instante: String(valor) };
  }
  return null;
};

const rotuloDoDia = (dia: string): string => {
  const [ano, mes, diaDoMes] = dia.split('-');
  return `${diaDoMes}/${mes}/${ano}`;
};

/** Valor pintado no ponto: o de aquisição, quando é um número legível. */
const valorDoAtivo = (ativo: Record<string, unknown>): number | undefined => {
  const bruto = ativo.vlraquisic;
  if (bruto === null || bruto === undefined || bruto === '') return undefined;
  const numero = Number(bruto);
  return Number.isFinite(numero) ? numero : undefined;
};

/** Precisão declarada do ponto (HDOP); ausente não é precisão má. */
const precisaoDoAtivo = (ativo: Record<string, unknown>): number | undefined => {
  const bruto = ativo._gps_accuracy;
  if (bruto === null || bruto === undefined || bruto === '') return undefined;
  const numero = Number(bruto);
  return Number.isFinite(numero) ? numero : undefined;
};

/**
 * Converte os ativos do painel nas leituras de um dia.
 *
 * @param ativos  Ativos como vêm do Dexie/memória (qualquer grafia aceita).
 * @param dia     Dia pretendido em `AAAA-MM-DD` local; por omissão, hoje.
 */
export const leiturasDoDia = (
  ativos: unknown[] | null | undefined,
  dia: string = diaLocal(new Date()) ?? ''
): ResumoDasLeituras => {
  const resumo: ResumoDasLeituras = {
    pontos: [],
    dia: null,
    ehHoje: false,
    rotuloDia: null,
    total: 0,
    conferidosComGps: 0,
    outroDia: 0,
    semData: 0,
    semPonto: 0,
    naoConferidos: 0
  };

  const porDia = new Map<string, PontoGps[]>();
  const linhas = Array.isArray(ativos) ? ativos : [];

  for (const ativo of linhas) {
    resumo.total += 1;
    if (!ativo || typeof ativo !== 'object') {
      resumo.naoConferidos += 1;
      continue;
    }
    const row = ativo as Record<string, unknown>;

    if (!isConferido(row as never)) {
      resumo.naoConferidos += 1;
      continue;
    }

    const ponto = mapPointOf(row);
    if (!ponto) {
      resumo.semPonto += 1;
      continue;
    }
    resumo.conferidosComGps += 1;

    const carimbo = carimboDoAtivo(row);
    if (!carimbo) {
      resumo.semData += 1;
      continue;
    }

    const lista = porDia.get(carimbo.dia) ?? [];
    // O endereço acompanha a leitura: é ele que separa uma colcha H3 da outra
    // no mapa de calor (sem endereço, todas as leituras cairiam na mesma).
    const endereco = effectiveAssetAddress(row as AssetAddressFields).trim();
    lista.push({
      lat: ponto.lat,
      lng: ponto.lng,
      value: valorDoAtivo(row),
      accuracy: precisaoDoAtivo(row),
      timestamp: carimbo.instante,
      endereco: endereco || undefined
    });
    porDia.set(carimbo.dia, lista);
  }

  // Dia pedido quando existe; senão o mais recente que tem leitura (chaves ISO
  // ordenam-se como datas, por isso a ordem lexicográfica basta).
  const dias = [...porDia.keys()].sort();
  const escolhido = porDia.has(dia) ? dia : (dias[dias.length - 1] ?? null);

  if (escolhido) {
    resumo.dia = escolhido;
    resumo.ehHoje = escolhido === dia;
    resumo.rotuloDia = rotuloDoDia(escolhido);
    resumo.pontos = [...(porDia.get(escolhido) ?? [])].sort((a, b) => {
      const ta = a.timestamp ? new Date(a.timestamp).getTime() : 0;
      const tb = b.timestamp ? new Date(b.timestamp).getTime() : 0;
      return ta - tb || a.lat - b.lat || a.lng - b.lng;
    });
    for (const [outro, lista] of porDia) {
      if (outro !== escolhido) resumo.outroDia += lista.length;
    }
  }

  return resumo;
};
