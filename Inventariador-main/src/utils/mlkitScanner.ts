// src/utils/mlkitScanner.ts
// Leitor nativo Android (ML Kit) — opção de teste em campo (agenda, fases 6–8).
//
// O leitor web (html5-qrcode + ZXing) continua a ser o leitor por omissão: a
// fase 8 só substitui o leitor antigo se o teste no aparelho mostrar ganho
// real. Até lá, o leitor nativo liga-se por uma marca local no aparelho
// (Gestor de Base → Diagnóstico de Leitura). Nada aqui toca na rede.

export const MLKIT_READER_FLAG_KEY = 'gbr_scanner_nativo_mlkit';

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

const defaultStorage = (): StorageLike | null => {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
};

/** Marca local: o leitor nativo ML Kit só corre quando está ligada. */
export const isMlKitReaderEnabled = (storage: StorageLike | null = defaultStorage()): boolean => {
  try {
    return storage?.getItem(MLKIT_READER_FLAG_KEY) === '1';
  } catch {
    return false;
  }
};

export const setMlKitReaderEnabled = (
  enabled: boolean,
  storage: StorageLike | null = defaultStorage()
): void => {
  try {
    if (!storage) return;
    if (enabled) storage.setItem(MLKIT_READER_FLAG_KEY, '1');
    else storage.removeItem(MLKIT_READER_FLAG_KEY);
  } catch {
    // Sem armazenamento a marca não persiste; o leitor web continua a abrir.
  }
};

/**
 * Regra única de escolha do leitor. O nativo só existe no Android (Capacitor)
 * e só quando a marca local está ligada; qualquer outro caso usa o leitor web.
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
  ultimoErro: string | null;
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
    ultimoErro: null,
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

/** Linha de diagnóstico de câmara do leitor nativo, para o painel e o export. */
export const formatMlKitDiagnostic = (diag: MlKitDiagnostic | null = diagnostico): string => {
  if (!diag) return 'Leitor nativo ML Kit: ainda não usado · leitor web (ZXing) ativo';
  const partes = [
    `Leitor nativo ML Kit: ${diag.ativo ? 'ativo' : 'parado'}`,
    `módulo ${diag.modulo === 'ok' ? 'ok' : diag.modulo === 'ausente' ? 'ausente' : diag.modulo === 'erro' ? 'erro' : 'n/d'}`,
    `permissão ${diag.permissao ?? 'n/d'}`,
    `lanterna ${diag.lanterna === null ? 'n/d' : diag.lanterna ? 'sim' : 'não'}`,
    `zoom ${numberToText(diag.zoomMin)}–${numberToText(diag.zoomMax)}`
  ];
  if (diag.ultimoErro) partes.push(`erro: ${diag.ultimoErro}`);
  return partes.join(' · ');
};
