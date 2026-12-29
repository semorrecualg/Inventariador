/**
 * TIPO DE BIOMETRIA — nome legível do que o aparelho verifica
 *
 * O plugin devolve um nome técnico (`faceId`, `fingerprintAuthentication`,
 * `irisAuthentication`, …). Este módulo traduz esse nome para o que o
 * utilizador lê no ecrã. É puro: não fala com o plugin, não toca no browser,
 * por isso é testável sem jsdom.
 *
 * Regra do produto: o app diz o que o aparelho REALMENTE verifica. Nunca
 * promete rosto onde o sistema só aceita digital, e nunca pede «toque» a quem
 * tem o rosto inscrito.
 */

export type BiometriaKind = 'face' | 'finger' | 'iris' | 'unknown';

export interface BiometriaTipo {
  kind: BiometriaKind;
  /** Nome curto para o ecrã: Rosto, Digital, Íris ou Biometria. */
  label: string;
  /** Nome do sistema, quando existe: Face ID, Touch ID, … */
  detail: string;
  /** Instrução do gesto, no imperativo. */
  gesture: string;
}

const BY_NAME: Record<string, BiometriaKind> = {
  // iOS
  faceid: 'face',
  touchid: 'finger',
  // Android
  faceauthentication: 'face',
  fingerprintauthentication: 'finger',
  irisauthentication: 'iris',
  // Nomes curtos que outras fontes usam
  face: 'face',
  fingerprint: 'finger',
  iris: 'iris'
};

/** Nome técnico do plugin → tipo do ecrã. */
export const biometriaKind = (biometryType?: string): BiometriaKind => {
  const key = String(biometryType ?? '')
    .trim()
    .toLowerCase();
  return BY_NAME[key] ?? 'unknown';
};

const TIPOS: Record<BiometriaKind, BiometriaTipo> = {
  face: {
    kind: 'face',
    label: 'Rosto',
    detail: 'Reconhecimento facial',
    gesture: 'Olhe para o ecrã'
  },
  finger: {
    kind: 'finger',
    label: 'Digital',
    detail: 'Impressão digital',
    gesture: 'Toque no sensor'
  },
  iris: {
    kind: 'iris',
    label: 'Íris',
    detail: 'Leitura da íris',
    gesture: 'Olhe para o sensor'
  },
  unknown: {
    kind: 'unknown',
    label: 'Biometria',
    detail: 'Biometria do aparelho',
    gesture: 'Confirme no aparelho'
  }
};

/** Texto do tipo detetado. Sem tipo conhecido, devolve o texto genérico. */
export const describeBiometria = (biometryType?: string): BiometriaTipo =>
  TIPOS[biometriaKind(biometryType)];

export type PlataformaAparelho = 'ios' | 'android' | 'other';

/**
 * Passos para inscrever o rosto nas definições do sistema.
 *
 * O plugin de biometria não abre o ecrã de inscrição: este texto é o caminho
 * que o utilizador segue à mão. A tela mostra-os e verifica de novo quando o
 * utilizador volta.
 */
export const passosInscreverRosto = (plataforma: PlataformaAparelho): string[] => {
  if (plataforma === 'ios') {
    return [
      'Abra Ajustes no iPhone.',
      'Toque em Face ID e código.',
      'Toque em Configurar Face ID e siga as instruções.'
    ];
  }
  if (plataforma === 'android') {
    return [
      'Abra Definições no telemóvel.',
      'Toque em Segurança, ou em Segurança e privacidade.',
      'Toque em Biometria, ou em Desbloqueio do ecrã, e escolha Rosto.',
      'Siga as instruções do sistema.'
    ];
  }
  return [
    'Abra as definições do aparelho.',
    'Procure a entrada de biometria ou de desbloqueio.',
    'Inscreva o rosto e siga as instruções do sistema.'
  ];
};

/** Frase de apoio quando o aparelho não mostra rosto. */
export const avisoRostoAusente = (tipo: BiometriaTipo): string =>
  tipo.kind === 'face'
    ? 'O aparelho já usa o rosto. Confirme e o cadastro segue pelo rosto.'
    : `Este aparelho usa ${tipo.label.toLowerCase()}. Se preferir o rosto, inscreva-o nas definições do sistema.`;
