// src/__tests__/motivoDaLeitura.test.ts
// O botão «Repetir gravação» dizia sempre «A gravação não chegou a ser
// tentada». Com o painel «ITEM JÁ CONFERIDO» aberto, o toque não podia
// funcionar e o operador não sabia porquê. Agora quem recusa escreve o motivo
// e o leitor mostra-o.
import { describe, it, expect, beforeEach } from 'vitest';
import {
  MOTIVO_FICHA_ABERTA,
  MOTIVO_LEITOR_PARADO,
  MOTIVO_LEITURA_REPETIDA,
  MOTIVO_PAINEL_ABERTO,
  MOTIVO_RECUSA,
  MOTIVO_SEM_GRAVACAO,
  MOTIVO_TEXTO_FIXO,
  limparMotivoDaLeitura,
  motivoDaNaoGravacao,
  motivoDaUltimaLeitura,
  registarMotivoDaLeitura
} from '../utils/motivoDaLeitura';

beforeEach(() => {
  limparMotivoDaLeitura();
});

describe('motivoDaLeitura — o motivo real da recusa', () => {
  it('sem recusa não há motivo', () => {
    expect(motivoDaUltimaLeitura()).toBeNull();
  });

  it('guarda o motivo que o inventário escreveu', () => {
    registarMotivoDaLeitura(MOTIVO_PAINEL_ABERTO);
    expect(motivoDaUltimaLeitura()).toBe(MOTIVO_PAINEL_ABERTO);
  });

  it('a recusa mais recente substitui a anterior', () => {
    registarMotivoDaLeitura(MOTIVO_PAINEL_ABERTO);
    registarMotivoDaLeitura(MOTIVO_LEITURA_REPETIDA);
    expect(motivoDaUltimaLeitura()).toBe(MOTIVO_LEITURA_REPETIDA);
  });

  it('cada motivo diz o que fazer, e o texto fixo não promete o que não se sabe', () => {
    for (const motivo of [
      MOTIVO_PAINEL_ABERTO,
      MOTIVO_LEITURA_REPETIDA,
      MOTIVO_FICHA_ABERTA,
      MOTIVO_LEITOR_PARADO,
      MOTIVO_RECUSA,
      MOTIVO_SEM_GRAVACAO
    ]) {
      expect(motivo.length).toBeGreaterThan(0);
    }
    expect(MOTIVO_TEXTO_FIXO).not.toContain('instante');
  });

  it('a leitura sem gravação mostra o motivo de quem recusou, ou o texto próprio', () => {
    expect(motivoDaNaoGravacao('refused')).toBe(MOTIVO_RECUSA);
    registarMotivoDaLeitura(MOTIVO_FICHA_ABERTA);
    expect(motivoDaNaoGravacao('refused')).toBe(MOTIVO_FICHA_ABERTA);
    expect(motivoDaNaoGravacao('unsaved')).toBe(MOTIVO_SEM_GRAVACAO);
  });

  it('o leitor parado por calor pede espera, não pede para abrir a câmara', () => {
    // A câmara volta sozinha abaixo dos 45 °C; mandar abri-la era uma ordem
    // que não resolve nada. O motivo repete a palavra do aviso vermelho.
    expect(MOTIVO_LEITOR_PARADO).not.toMatch(/abra/i);
    expect(MOTIVO_LEITOR_PARADO).toContain('Resfriamento Necessário');
  });
});
