/**
 * CORREÇÃO DO DESVIO FIXO DO GPS, GUARDADA POR ENDEREÇO
 * ============================================================================
 * Medido em campo (modo avião, só satélite, área livre): a app declarava ±7 m e
 * o pino ficava 17 m fora. Um desvio constante não sai com média nenhuma — a
 * média baixa o ruído, não o erro de sistema. O que corrige é medir o desvio
 * uma vez, contra um ponto que o operador conhece, e somar essa diferença a
 * cada leitura.
 *
 * A medição já existe no ecrã do contorno: um toque no canto da laje que o
 * operador vê na imagem, e a diferença até ao pino vira o desvio
 * (`desvioAteReferencia`). Este módulo guarda esse desvio para o endereço, para
 * o ponto do ativo o receber também.
 *
 * Regras de honestidade:
 *  - a calibração é sempre uma medição real, com data; nada é inventado;
 *  - vale por `VALIDADE_DA_CALIBRACAO_MS`: a geometria dos satélites muda com o
 *    tempo e um desvio velho desloca o pino em vez de o acertar;
 *  - um desvio de metros deixa de valer perto de 50 m: isso é dedo a escorregar
 *    ou mapa arrastado, não GPS;
 *  - apaga-se quando o operador retira a correção («Sem correção»).
 */
import {
  DESVIO_MAXIMO_DO_PONTO_DE_REFERENCIA_M,
  normalizarTexto,
  type DesvioDoPontoDeReferencia
} from './contornoDoEndereco';

/** Chave do armazenamento local das calibrações por endereço. */
export const CHAVE_DA_CALIBRACAO = 'gbr_calibracao_gps_v1';

/**
 * Validade de uma calibração (ms).
 *
 * Duas horas cobrem uma sessão de inventário no mesmo sítio. Acima disto o
 * desvio medido já não descreve o céu do momento e é ignorado.
 */
export const VALIDADE_DA_CALIBRACAO_MS = 2 * 60 * 60 * 1000;

/** Abaixo disto não há desvio a corrigir: o pino já estava no ponto (m). */
export const DESVIO_MINIMO_DA_CALIBRACAO_M = 1;

/** Desvio medido guardado para um endereço. */
export interface CalibracaoGps {
  /** Graus a somar à latitude de cada leitura. */
  dLat: number;
  /** Graus a somar à longitude de cada leitura. */
  dLng: number;
  /** Tamanho do desvio medido (m). */
  distanciaM: number;
  /** Instante da medição (ISO). */
  medidoEm: string;
}

const podeGuardar = (): boolean =>
  typeof window !== 'undefined' && !!window.localStorage;

const chaveDoEndereco = (endereco: string): string => normalizarTexto(endereco);

const desvioValido = (valor: unknown): valor is DesvioDoPontoDeReferencia => {
  const desvio = valor as DesvioDoPontoDeReferencia | null | undefined;
  return (
    !!desvio &&
    Number.isFinite(desvio.dLat) &&
    Number.isFinite(desvio.dLng) &&
    Number.isFinite(desvio.distanciaM) &&
    desvio.distanciaM > 0 &&
    desvio.distanciaM <= DESVIO_MAXIMO_DO_PONTO_DE_REFERENCIA_M
  );
};

/**
 * A calibração ainda serve para corrigir leituras?
 *
 * Exige desvio medido dentro do limite, acima do mínimo e dentro da validade.
 * Tudo o resto é ignorado — melhor sem correção do que com uma correção velha.
 */
export const calibracaoAplicavel = (
  calibracao: CalibracaoGps | null | undefined,
  agora: Date = new Date()
): boolean => {
  if (!calibracao) return false;
  if (!Number.isFinite(calibracao.dLat) || !Number.isFinite(calibracao.dLng)) return false;
  const distancia = Number(calibracao.distanciaM);
  if (!Number.isFinite(distancia)) return false;
  if (distancia < DESVIO_MINIMO_DA_CALIBRACAO_M) return false;
  if (distancia > DESVIO_MAXIMO_DO_PONTO_DE_REFERENCIA_M) return false;
  const medido = new Date(calibracao.medidoEm).getTime();
  if (!Number.isFinite(medido)) return false;
  const idade = agora.getTime() - medido;
  return idade >= 0 && idade <= VALIDADE_DA_CALIBRACAO_MS;
};

/**
 * Guarda o desvio medido para o endereço.
 *
 * Um desvio pequeno demais (ou fora do limite) apaga a calibração anterior em
 * vez de a manter: o operador acabou de dizer que o pino está no sítio.
 */
export const guardarCalibracao = (
  endereco: string,
  desvio: DesvioDoPontoDeReferencia | null | undefined,
  agora: Date = new Date()
): boolean => {
  if (!podeGuardar() || !chaveDoEndereco(endereco)) return false;
  if (!desvioValido(desvio) || Number(desvio.distanciaM) < DESVIO_MINIMO_DA_CALIBRACAO_M) {
    apagarCalibracao(endereco);
    return false;
  }
  const calibracao: CalibracaoGps = {
    dLat: Number(desvio.dLat),
    dLng: Number(desvio.dLng),
    distanciaM: Number(desvio.distanciaM),
    medidoEm: agora.toISOString()
  };
  try {
    const todas = lerTodas();
    todas[chaveDoEndereco(endereco)] = calibracao;
    window.localStorage.setItem(CHAVE_DA_CALIBRACAO, JSON.stringify(todas));
    return true;
  } catch {
    return false;
  }
};

/** Calibração aplicável do endereço, ou `null` quando não há (ou já passou). */
export const lerCalibracao = (
  endereco: string,
  agora: Date = new Date()
): CalibracaoGps | null => {
  if (!podeGuardar() || !chaveDoEndereco(endereco)) return null;
  const calibracao = lerTodas()[chaveDoEndereco(endereco)] ?? null;
  return calibracaoAplicavel(calibracao, agora) ? calibracao : null;
};

/** Apaga a calibração do endereço (correção retirada). */
export const apagarCalibracao = (endereco: string): void => {
  if (!podeGuardar() || !chaveDoEndereco(endereco)) return;
  try {
    const todas = lerTodas();
    if (!(chaveDoEndereco(endereco) in todas)) return;
    delete todas[chaveDoEndereco(endereco)];
    window.localStorage.setItem(CHAVE_DA_CALIBRACAO, JSON.stringify(todas));
  } catch {
    /* sem armazenamento não há nada a apagar */
  }
};

/** Registo completo do armazenamento local, já sem lixo. */
const lerTodas = (): Record<string, CalibracaoGps> => {
  if (!podeGuardar()) return {};
  try {
    const bruto = window.localStorage.getItem(CHAVE_DA_CALIBRACAO);
    if (!bruto) return {};
    const dados = JSON.parse(bruto) as unknown;
    if (!dados || typeof dados !== 'object') return {};
    const mapa: Record<string, CalibracaoGps> = {};
    for (const [chave, valor] of Object.entries(dados as Record<string, unknown>)) {
      const calibracao = valor as CalibracaoGps;
      if (!calibracao || typeof calibracao !== 'object') continue;
      if (!desvioValido(calibracao)) continue;
      if (!Number.isFinite(new Date(calibracao.medidoEm).getTime())) continue;
      mapa[chave] = {
        dLat: Number(calibracao.dLat),
        dLng: Number(calibracao.dLng),
        distanciaM: Number(calibracao.distanciaM),
        medidoEm: calibracao.medidoEm
      };
    }
    return mapa;
  } catch {
    return {};
  }
};
