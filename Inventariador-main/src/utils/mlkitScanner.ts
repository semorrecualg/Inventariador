// src/utils/mlkitScanner.ts
// Leitor nativo Android (ML Kit) — leitor por omissão desde a fase 8 da agenda.
//
// A partir da fase 8, no Android o leitor nativo ML Kit abre por omissão. O
// leitor web (html5-qrcode + ZXing) passa a ser o recuo: abre quando o leitor
// nativo falha e volta a poder ser o leitor principal com uma marca local no
// aparelho (Gestor de Base → Diagnóstico de Leitura). Nada aqui toca na rede.

export const MLKIT_READER_FLAG_KEY = 'gbr_scanner_nativo_mlkit';

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

const defaultStorage = (): StorageLike | null => {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
};

/**
 * Marca local: só guarda a recusa. Sem marca (ou sem armazenamento) o leitor
 * nativo ML Kit está ligado e é ele que abre no Android.
 */
export const isMlKitReaderEnabled = (storage: StorageLike | null = defaultStorage()): boolean => {
  try {
    return storage?.getItem(MLKIT_READER_FLAG_KEY) !== '0';
  } catch {
    return true;
  }
};

export const setMlKitReaderEnabled = (
  enabled: boolean,
  storage: StorageLike | null = defaultStorage()
): void => {
  try {
    if (!storage) return;
    if (enabled) storage.removeItem(MLKIT_READER_FLAG_KEY);
    else storage.setItem(MLKIT_READER_FLAG_KEY, '0');
  } catch {
    // Sem armazenamento a marca não persiste; o leitor nativo continua a abrir.
  }
};

/**
 * Regra única de escolha do leitor. O nativo só existe no Android (Capacitor)
 * e só quando a marca local não guarda a recusa; qualquer outro caso usa o
 * leitor web, que também é o recuo quando o nativo falha.
 */
export const shouldUseNativeReader = (params: {
  isNative: boolean;
  platform: string;
  enabled: boolean;
}): boolean => params.isNative && params.platform === 'android' && params.enabled;

export type MlKitFormat = 'CODE_128' | 'EAN_13' | 'EAN_8' | 'CODE_39' | 'UPC_A' | 'UPC_E' | 'QR_CODE';

/**
 * Os mesmos formatos do leitor web, pelos nomes que o plugin ML Kit usa
 * (enum `BarcodeFormat`). Mantidos em texto para a app web e os testes não
 * carregarem o módulo nativo.
 */
export const mlkitFormatsFor = (mode: 'BARCODE' | 'QRCODE'): MlKitFormat[] =>
  mode === 'QRCODE'
    ? ['QR_CODE']
    : ['CODE_128', 'EAN_13', 'EAN_8', 'CODE_39', 'UPC_A', 'UPC_E'];

export type MlKitModuleState = 'ok' | 'ausente' | 'erro' | null;

export type MlKitDiagnostic = {
  ativo: boolean;
  modulo: MlKitModuleState;
  permissao: string | null;
  lanterna: boolean | null;
  zoomMin: number | null;
  zoomMax: number | null;
  /** Etapa 3 — valor pedido ao plugin ao abrir o leitor (zoom do aparelho). */
  zoomArranque: number | null;
  ultimoErro: string | null;
  /** Total de eventos `barcodesScanned` recebidos do plugin. */
  leituras: number;
  /** Último texto devolvido pelo plugin (mesmo que a app o tenha recusado). */
  ultimoTexto: string | null;
  /**
   * Etapa 7 — leituras em que o plugin não deu `rawValue` e o texto veio de
   * `displayValue`. Um número alto diz que se está a ler um valor formatado,
   * não o conteúdo do código.
   */
  displayValue: number;
};

let diagnostico: MlKitDiagnostic | null = null;

export const recordMlKitDiagnostic = (patch: Partial<MlKitDiagnostic>): void => {
  diagnostico = {
    ativo: false,
    modulo: null,
    permissao: null,
    lanterna: null,
    zoomMin: null,
    zoomMax: null,
    zoomArranque: null,
    ultimoErro: null,
    leituras: 0,
    ultimoTexto: null,
    displayValue: 0,
    ...diagnostico,
    ...patch
  };
};

export const getMlKitDiagnostic = (): MlKitDiagnostic | null => diagnostico;

export const resetMlKitDiagnostic = (): void => {
  diagnostico = null;
};

const numberToText = (value: number | null): string =>
  value === null ? 'n/d' : `${Number.isInteger(value) ? value : value.toFixed(1)}x`;

/** O texto lido pode ser longo: cabe na linha só o início. */
const shortText = (value: string | null): string => {
  if (!value) return 'nenhum';
  return value.length > 22 ? `${value.slice(0, 22)}…` : value;
};

/** Linha de diagnóstico de câmara do leitor nativo, para o painel e o export. */
export const formatMlKitDiagnostic = (diag: MlKitDiagnostic | null = diagnostico): string => {
  if (!diag) return 'Leitor nativo ML Kit: ainda não usado · leitor web (ZXing) ativo';
  const partes = [
    `Leitor nativo ML Kit: ${diag.ativo ? 'ativo' : 'parado'}`,
    `módulo ${diag.modulo === 'ok' ? 'ok' : diag.modulo === 'ausente' ? 'ausente' : diag.modulo === 'erro' ? 'erro' : 'n/d'}`,
    `permissão ${diag.permissao ?? 'n/d'}`,
    `lanterna ${diag.lanterna === null ? 'n/d' : diag.lanterna ? 'sim' : 'não'}`,
    `zoom ${numberToText(diag.zoomMin)}–${numberToText(diag.zoomMax)}`,
    // O intervalo real do aparelho é a medida da etapa 3: sem ele não se sabe se
    // um arranque a 1,5x no QR foi mesmo aplicado ou ficou no mínimo.
    ...(diag.zoomArranque === null || diag.zoomArranque === undefined
      ? []
      : [`arranque ${numberToText(diag.zoomArranque)}`]),
    `leituras ${diag.leituras ?? 0}`,
    // Só aparece quando aconteceu: o texto veio de `displayValue`.
    ...(diag.displayValue ? [`displayValue ${diag.displayValue}`] : []),
    `último: ${shortText(diag.ultimoTexto ?? null)}`
  ];
  if (diag.ultimoErro) partes.push(`erro: ${diag.ultimoErro}`);
  return partes.join(' · ');
};
