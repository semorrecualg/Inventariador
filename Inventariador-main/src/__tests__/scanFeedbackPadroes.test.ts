// @vitest-environment jsdom
// src/__tests__/scanFeedbackPadroes.test.ts
//
// Captura 11 — o feedback de falha deixa de ser um só.
//
// O operador aponta e não olha para o rodapé: o estímulo tem de dizer, sem
// ecrã, se o problema é a pontaria (`decodeFailed`: o código está no recorte e
// o ZXing não o leu) ou o pipeline (`noRegion`: não há imagem nenhuma, apontar
// melhor não resolve). O contrato é só o estímulo — o modo «Silencioso» e a
// economia de bateria continuam a mandar, como no feedback de «lido».
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { playScanFeedback } from '../utils/scanFeedback';
import { ScanFeedbackMode } from '../types';

const vibrate = vi.fn();

beforeEach(() => {
  vibrate.mockReset();
  Object.defineProperty(navigator, 'vibrate', { value: vibrate, configurable: true });
});

describe('scanFeedback — um estímulo por desfecho (captura 11)', () => {
  it('«lido» vibra uma vez, longo — como sempre', () => {
    playScanFeedback(ScanFeedbackMode.VIBRATE);

    expect(vibrate).toHaveBeenCalledWith(100);
  });

  it('«não descodificou» vibra uma vez, curto', () => {
    playScanFeedback(ScanFeedbackMode.VIBRATE, false, 'decodeFailed');

    expect(vibrate).toHaveBeenCalledWith(25);
  });

  it('«sem recorte» vibra em três toques — o gesto é outro', () => {
    playScanFeedback(ScanFeedbackMode.VIBRATE, false, 'noRegion');

    expect(vibrate).toHaveBeenCalledWith([40, 70, 40]);
  });

  it('em economia de bateria o padrão encurta, mas mantém o formato', () => {
    playScanFeedback(ScanFeedbackMode.VIBRATE, true, 'noRegion');

    expect(vibrate).toHaveBeenCalledWith([20, 35, 20]);
  });

  it('«Silencioso» continua a não produzir estímulo nenhum', () => {
    playScanFeedback(ScanFeedbackMode.NONE, false, 'noRegion');

    expect(vibrate).not.toHaveBeenCalled();
  });
});
