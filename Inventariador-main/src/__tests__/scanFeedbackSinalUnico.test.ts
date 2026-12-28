// @vitest-environment jsdom
// src/__tests__/scanFeedbackSinalUnico.test.ts
//
// Etapa 4 da agenda do leitor — um sinal só por desfecho.
//
// Antes, «som e vibração» dava os dois estímulos ao mesmo tempo: pareciam dois
// acontecimentos e a recusa não se distinguia da gravação. Agora há um canal
// por desfecho (som, ou o toque em economia de bateria) e a recusa tem um
// padrão próprio — grave e curto.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { playScanFeedback, resolveFeedbackChannel } from '../utils/scanFeedback';
import {
  classifyReadingOutcome,
  feedbackForOutcome,
  LEITURA_ABRIU_PAINEL,
  LEITURA_PREENCHEU_CAMPO
} from '../utils/scanOutcome';
import { ScanFeedbackMode } from '../types';

const vibrate = vi.fn();
const startTone = vi.fn();
const frequency = vi.fn();

class FakeAudioContext {
  state = 'running';
  currentTime = 0;
  destination = {};
  createOscillator() {
    return {
      type: 'sine',
      frequency: { setValueAtTime: frequency },
      connect: vi.fn(),
      start: startTone,
      stop: vi.fn(),
      onended: null
    };
  }
  createGain() {
    return { gain: { setValueAtTime: vi.fn() }, connect: vi.fn() };
  }
  suspend() {
    return Promise.resolve();
  }
  resume() {
    return Promise.resolve();
  }
}

beforeEach(() => {
  vibrate.mockReset();
  startTone.mockReset();
  frequency.mockReset();
  Object.defineProperty(navigator, 'vibrate', { value: vibrate, configurable: true });
  Object.defineProperty(window, 'AudioContext', { value: FakeAudioContext, configurable: true });
});

describe('scanOutcome — a resposta da base em três casos (etapa 4)', () => {
  it('separa gravado, recusado e sem gravação', () => {
    expect(classifyReadingOutcome(true)).toBe('saved');
    expect(classifyReadingOutcome(false)).toBe('refused');
    expect(classifyReadingOutcome(undefined)).toBe('unsaved');
    expect(classifyReadingOutcome()).toBe('unsaved');
  });

  it('a leitura que abre um painel não é uma recusa', () => {
    expect(classifyReadingOutcome(LEITURA_ABRIU_PAINEL)).toBe('panel');
    // O cartão âmbar é o da recusa: um painel não o mostra. O sinal é neutro.
    expect(feedbackForOutcome('panel')).toBe('unsaved');
  });

  it('a leitura que só preenche um campo não é «não gravado»', () => {
    expect(classifyReadingOutcome(LEITURA_PREENCHEU_CAMPO)).toBe('field');
    // Nada falhou e não havia gravação a fazer: o sinal é o da leitura.
    expect(feedbackForOutcome('field')).toBe('read');
  });

  it('só a gravação leva sinal de sucesso, e a leitura sem gravação é neutra', () => {
    expect(feedbackForOutcome('saved')).toBe('read');
    expect(feedbackForOutcome('refused')).toBe('refused');
    expect(feedbackForOutcome('unsaved')).toBe('unsaved');
  });

});

describe('scanFeedback — um canal por desfecho (etapa 4)', () => {
  it('«som e vibração» escolhe o som; economia de bateria escolhe o toque', () => {
    expect(resolveFeedbackChannel(ScanFeedbackMode.BOTH)).toBe('sound');
    expect(resolveFeedbackChannel(ScanFeedbackMode.BOTH, true)).toBe('vibrate');
    expect(resolveFeedbackChannel(ScanFeedbackMode.SOUND, true)).toBe('sound');
    expect(resolveFeedbackChannel(ScanFeedbackMode.VIBRATE)).toBe('vibrate');
    expect(resolveFeedbackChannel(ScanFeedbackMode.NONE)).toBe('none');
  });

  it('com «som e vibração» a leitura gravada toca uma vez e não vibra', () => {
    playScanFeedback(ScanFeedbackMode.BOTH);

    expect(startTone).toHaveBeenCalledTimes(1);
    expect(vibrate).not.toHaveBeenCalled();
  });

  it('em economia de bateria vibra mais curto e não toca', () => {
    playScanFeedback(ScanFeedbackMode.BOTH, true);

    expect(vibrate).toHaveBeenCalledWith(50);
    expect(startTone).not.toHaveBeenCalled();
  });

  it('a recusa é grave (220 Hz) e o «já conferido» é médio (1040 Hz)', () => {
    playScanFeedback(ScanFeedbackMode.SOUND, false, 'read');
    const gravado = frequency.mock.calls[0][0] as number;

    playScanFeedback(ScanFeedbackMode.SOUND, false, 'alreadyChecked');
    const conferido = frequency.mock.calls[1][0] as number;

    playScanFeedback(ScanFeedbackMode.SOUND, false, 'refused');
    const recusa = frequency.mock.calls[2][0] as number;

    expect(gravado).toBe(880);
    expect(conferido).toBeGreaterThan(gravado);
    expect(recusa).toBeLessThan(gravado);
  });

  it('a leitura sem gravação tem tom neutro, entre o gravado e a recusa', () => {
    playScanFeedback(ScanFeedbackMode.SOUND, false, 'read');
    const gravado = frequency.mock.calls[0][0] as number;

    playScanFeedback(ScanFeedbackMode.SOUND, false, 'unsaved');
    const semGravacao = frequency.mock.calls[1][0] as number;

    playScanFeedback(ScanFeedbackMode.SOUND, false, 'refused');
    const recusa = frequency.mock.calls[2][0] as number;

    expect(semGravacao).toBeLessThan(gravado);
    expect(semGravacao).toBeGreaterThan(recusa);
  });

  it('a recusa vibra uma vez, curta e seca', () => {
    playScanFeedback(ScanFeedbackMode.VIBRATE, false, 'refused');

    expect(vibrate).toHaveBeenCalledWith(70);
  });

  it('«Silencioso» não dá canal nenhum, nem na recusa', () => {
    expect(resolveFeedbackChannel(ScanFeedbackMode.NONE)).toBe('none');

    playScanFeedback(ScanFeedbackMode.NONE, false, 'refused');

    expect(vibrate).not.toHaveBeenCalled();
    expect(startTone).not.toHaveBeenCalled();
  });
});
