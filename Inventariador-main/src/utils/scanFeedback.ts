import { Capacitor } from '@capacitor/core';
import { ScanFeedbackMode } from '../types';
import { logger } from './logger';

/**
 * Um único AudioContext por sessão, suspenso entre bips.
 *
 * Antes cada bip criava um `AudioContext` novo e nunca o fechava. Com o leitor
 * a descodificar o mesmo código várias vezes por segundo, isso acumulava
 * contextos, mantinha o hardware de áudio acordado e consumia CPU — um dos
 * motivos do aquecimento durante o inventário. O contexto é reutilizado e
 * suspenso assim que o tom termina, devolvendo o dispositivo ao repouso.
 */
let sharedAudioContext: AudioContext | null = null;

const getAudioContext = (AudioContextClass: typeof AudioContext): AudioContext | null => {
  try {
    if (!sharedAudioContext || sharedAudioContext.state === 'closed') {
      sharedAudioContext = new AudioContextClass();
    }
    const ctx = sharedAudioContext;
    if (ctx.state === 'suspended') {
      // Retoma antes de agendar o oscilador; sem gesto do utilizador o
      // navegador pode recusar e o bip simplesmente não toca.
      void ctx.resume().catch(() => {});
    }
    return ctx;
  } catch (e) {
    logger.error('AudioContext creation failed', e);
    return null;
  }
};

/**
 * O desfecho que o estímulo representa. `read` é a leitura gravada e
 * `alreadyChecked` é a etiqueta já conferida (etapa 7); `refused` é a leitura
 * que a base NÃO gravou.
 *
 * Os falhanços têm padrões próprios porque pedem gestos opostos: `decodeFailed`
 * é pontaria (aproximar, mudar de ângulo) e `noRegion` é o pipeline sem imagem
 * (parar de insistir no mesmo sítio).
 */
export type ScanFeedbackKind =
  | 'read'
  | 'alreadyChecked'
  | 'refused'
  | 'unsaved'
  | 'noRegion'
  | 'decodeFailed';

/**
 * Canal do estímulo. A etapa 4 da agenda do leitor fixa um sinal só por
 * desfecho: com «som e vibração», o sucesso usa o som; em economia de bateria
 * usa o toque, que é o estímulo barato. Dois estímulos ao mesmo tempo pareciam
 * dois acontecimentos e não ajudavam a distinguir sucesso de recusa.
 */
export type ScanFeedbackChannel = 'sound' | 'vibrate' | 'none';

export const resolveFeedbackChannel = (
  mode: ScanFeedbackMode,
  batterySaver = false
): ScanFeedbackChannel => {
  if (mode === ScanFeedbackMode.NONE) return 'none';
  if (mode === ScanFeedbackMode.SOUND) return 'sound';
  if (mode === ScanFeedbackMode.VIBRATE) return 'vibrate';
  return batterySaver ? 'vibrate' : 'sound';
};

type FeedbackPattern = {
  frequency: number;
  toneSeconds: number;
  gain: number;
  vibration: number | number[];
};

/**
 * Um padrão por desfecho, num só sítio: o timbre e o toque distinguem-se sem
 * olhar para o ecrã. `read` mantém o que já existia (880 Hz, 100 ms, uma
 * vibração) e é o sinal suave da leitura gravada. A etapa 4 acrescenta
 * `alreadyChecked` (médio: um tom mais alto, toque duplo) e `refused` (grave e
 * curto: 220 Hz, um toque seco), para a recusa não se confundir com o sucesso.
 * Os falhanços continuam curtos e graves.
 */
const FEEDBACK_PATTERNS: Record<ScanFeedbackKind, FeedbackPattern> = {
  read: { frequency: 880, toneSeconds: 0.1, gain: 0.1, vibration: 100 },
  alreadyChecked: { frequency: 1040, toneSeconds: 0.12, gain: 0.09, vibration: [50, 60, 50] },
  refused: { frequency: 220, toneSeconds: 0.12, gain: 0.09, vibration: 70 },
  // `unsaved` é neutro: nada falhou, a base só não gravou (consulta, rotulagem).
  // Tom médio e curto, entre o gravado (880 Hz) e a recusa (220 Hz), sem o
  // aspeto de aviso da recusa.
  unsaved: { frequency: 660, toneSeconds: 0.06, gain: 0.06, vibration: 40 },
  decodeFailed: { frequency: 620, toneSeconds: 0.06, gain: 0.07, vibration: 25 },
  noRegion: { frequency: 300, toneSeconds: 0.18, gain: 0.08, vibration: [40, 70, 40] }
};

/** Em economia de bateria o estímulo encurta para metade, mas mantém o formato. */
const vibrationPattern = (
  pattern: FeedbackPattern['vibration'],
  batterySaver: boolean
): number | number[] => {
  if (!batterySaver) return pattern;
  // `navigator.vibrate` conta milissegundos inteiros: 25/2 é 13, não 12,5.
  return typeof pattern === 'number'
    ? Math.round(pattern / 2)
    : pattern.map((v) => Math.round(v / 2));
};

/**
 * Toque tátil do aparelho.
 *
 * No APK o toque vai pelo Haptics NATIVO, não pela `navigator.vibrate`. A
 * WebView até expõe a API da Web, mas descarta a chamada sem um toque de
 * confiança do utilizador (Chrome 60+): o operador aponta a câmara e não toca
 * no ecrã, e «VIBRAR» ficava mudo — o modo era gravado, o bip tocava e o
 * aparelho não vibrava. O plugin chama o `Vibrator` do Android e não pede
 * gesto nenhum.
 *
 * O padrão de tempos é o mesmo nos dois caminhos: um número é um toque
 * contínuo e uma lista alterna vibrar/pausar, como na Vibration API.
 */
const vibrateDevice = (pattern: FeedbackPattern['vibration'], batterySaver: boolean): void => {
  const durationMs = vibrationPattern(pattern, batterySaver);

  if (Capacitor.isNativePlatform()) {
    void vibrateNative(durationMs);
    return;
  }

  // Navegador (PWA): só existe a Vibration API.
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    navigator.vibrate(durationMs);
    return;
  }

  // iOS (sem `navigator.vibrate`): o Haptics ainda toca, mesmo na web.
  void vibrateNative(durationMs);
};

/**
 * Toque no nativo, passo a passo.
 *
 * `Haptics.vibrate` não aceita um padrão: cada passo vibra ou espera a sua
 * vez. Um APK antigo (sem o plugin) recusa a chamada, e aí o toque tenta o
 * `impact` do próprio Haptics e, por fim, a API da WebView — o aparelho nunca
 * fica mudo por uma versão antiga do APK. O iOS não implementa `vibrate` (só
 * `impact`/`notification`), por isso o impacto é o segundo passo.
 */
const vibrateNative = async (durationMs: number | number[]): Promise<void> => {
  const steps = Array.isArray(durationMs) ? durationMs : [durationMs];

  try {
    const { Haptics } = await import('@capacitor/haptics');
    for (let passo = 0; passo < steps.length; passo += 1) {
      const ms = steps[passo] ?? 0;
      if (ms <= 0) continue;
      if (passo % 2 === 0) {
        await Haptics.vibrate({ duration: ms });
      } else {
        await new Promise<void>((resolve) => {
          setTimeout(resolve, ms);
        });
      }
    }
    return;
  } catch (e) {
    logger.warn('Native vibration unavailable; a tentar o impacto', e);
  }

  try {
    const { Haptics, ImpactStyle } = await import('@capacitor/haptics');
    const totalMs = steps.reduce((sum, ms) => sum + ms, 0);
    await Haptics.impact({ style: totalMs >= 60 ? ImpactStyle.Medium : ImpactStyle.Light });
  } catch (e) {
    logger.warn('Vibration unavailable on this device', e);
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(durationMs);
    }
  }
};

/**
 * Feedback de leitura do scanner: um sinal por desfecho, som OU vibração.
 *
 * Centralizado aqui para que o leitor e o painel de ajustes (botão "Testar")
 * produzam exatamente o mesmo estímulo. Em economia de bateria o estímulo é
 * reduzido e passa a ser o toque. O `kind` é opcional para os chamadores que
 * só querem o «lido».
 */
export const playScanFeedback = (
  mode: ScanFeedbackMode = ScanFeedbackMode.BOTH,
  batterySaver = false,
  kind: ScanFeedbackKind = 'read'
): void => {
  try {
    const canal = resolveFeedbackChannel(mode, batterySaver);
    if (canal === 'none') return;

    const pattern = FEEDBACK_PATTERNS[kind];
    const shouldSound = canal === 'sound';
    const shouldVibrate = canal === 'vibrate';

    if (shouldSound) {
      const AudioContextClass =
        window.AudioContext ||
        (window as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      const audioCtx = AudioContextClass ? getAudioContext(AudioContextClass) : null;

      if (audioCtx) {
        const oscillator = audioCtx.createOscillator();
        const gainNode = audioCtx.createGain();

        oscillator.connect(gainNode);
        gainNode.connect(audioCtx.destination);

        oscillator.type = 'sine';
        oscillator.frequency.setValueAtTime(pattern.frequency, audioCtx.currentTime);
        gainNode.gain.setValueAtTime(pattern.gain, audioCtx.currentTime);

        oscillator.onended = () => {
          if (audioCtx.state === 'running') {
            void audioCtx.suspend().catch(() => {});
          }
        };

        oscillator.start();
        oscillator.stop(audioCtx.currentTime + pattern.toneSeconds);
      }
    }

    if (shouldVibrate) {
      vibrateDevice(pattern.vibration, batterySaver);
    }
  } catch (e) {
    logger.error('Feedback failed', e);
  }
};
