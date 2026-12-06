// ============================================================================
// origemConferencia.test.ts — a origem do item inventariado
//
// Duas portas conferem o ativo: INVENTÁRIO (200) e CONCILIAÇÃO POR CONTAS
// (600). O carimbo `_origemConferencia` diz qual delas; `_origemTransacao` diz
// qual foi a última transação (e pode mudar depois). Este teste fixa a
// precedência, a contingência dos registos antigos e o momento do carimbo.
// ============================================================================
import { describe, expect, it } from 'vitest';
import { TransactionOrigin } from '../types';
import { ORIGEM_SEM_REGISTO, origemAoConferir, origemDaConferencia } from '../utils/origemConferencia';

const conferido = (extra: Record<string, unknown> = {}) => ({
  _conferido: true,
  ...extra
});

describe('origemDaConferencia — de onde veio o inventariado', () => {
  it('o carimbo da conferência manda sobre a última transação', () => {
    // Conferido na conciliação e depois tocado no impairment: continua 600.
    expect(
      origemDaConferencia(conferido({ _origemConferencia: '600', _origemTransacao: '800' }))
    ).toBe('600');
  });

  it('sem carimbo, vale a última transação (registos antigos)', () => {
    expect(origemDaConferencia(conferido({ _origemTransacao: '400' }))).toBe('400');
  });

  it('conferido sem código nenhum conta como INVENTÁRIO', () => {
    expect(origemDaConferencia(conferido())).toBe(TransactionOrigin.INVENTORY);
    expect(origemDaConferencia({ AUDITOR_STATUS_CONFERENCIA: 'SIM' })).toBe(
      TransactionOrigin.INVENTORY
    );
  });

  it('quem está no mapa só por GPS fica sem origem', () => {
    // Entra em `participaDoInventario` pela posição, não pela conferência.
    expect(origemDaConferencia({ _conferido: false })).toBe(ORIGEM_SEM_REGISTO);
    expect(origemDaConferencia({})).toBe(ORIGEM_SEM_REGISTO);
  });

  it('um código numérico vindo de planilha conta na opção certa', () => {
    expect(origemDaConferencia(conferido({ _origemTransacao: 600 }))).toBe('600');
    expect(origemDaConferencia(conferido({ _origemConferencia: 400 }))).toBe('400');
  });

  it('carimbo vazio não tapa a transação', () => {
    expect(
      origemDaConferencia(conferido({ _origemConferencia: '   ', _origemTransacao: '600' }))
    ).toBe('600');
  });
});

describe('origemAoConferir — o carimbo só nasce na conferência', () => {
  it('carimba o ecrã que conferiu um item que ainda não estava conferido', () => {
    expect(origemAoConferir({ _conferido: false }, conferido(), '600')).toEqual({
      _origemConferencia: '600'
    });
    expect(origemAoConferir(null, conferido(), '200')).toEqual({ _origemConferencia: '200' });
  });

  it('não reescreve a origem de um item que já estava conferido', () => {
    // Aberto no inventário depois de conferido na conciliação: continua 600.
    expect(origemAoConferir(conferido({ _origemConferencia: '600' }), conferido(), '200')).toEqual({});
  });

  it('não carimba desmarcação nem ecrã sem origem', () => {
    expect(origemAoConferir({ _conferido: false }, { _conferido: false }, '600')).toEqual({});
    expect(origemAoConferir(null, conferido(), undefined)).toEqual({});
  });
});
