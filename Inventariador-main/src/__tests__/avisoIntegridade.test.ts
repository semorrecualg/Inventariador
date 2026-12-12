// O checksum gravado é o do último salvamento COMPLETO. Depois de conferências,
// importações incrementais ou envios, o conjunto muda sem reescrever o hash: a
// diferença é esperada e o aviso não pode gritar «Falha de Integridade». Este
// teste trava os quatro estados usados pelo App, pela Gestão e Manutenção e
// pelo Painel Administrativo.
import { describe, it, expect } from 'vitest';
import { avisoDaVerificacaoDeIntegridade } from '../utils/avisoIntegridade';

describe('aviso da verificação de integridade', () => {
  it('diz «Integridade Confirmada» quando o checksum confere', () => {
    expect(avisoDaVerificacaoDeIntegridade({ success: true, estado: 'confere' })).toEqual({
      titulo: 'Integridade Confirmada',
      tipo: 'success'
    });
  });

  it('diz «Diferença Esperada», e não «Falha de Integridade», depois de conferências ou envios', () => {
    const aviso = avisoDaVerificacaoDeIntegridade({ success: false, estado: 'esperado' });

    expect(aviso.titulo).toBe('Diferença Esperada');
    expect(aviso.tipo).toBe('warning');
    expect(aviso.titulo).not.toContain('Falha');
  });

  it('reserva «Falha de Integridade» para a divergência sem explicação', () => {
    expect(avisoDaVerificacaoDeIntegridade({ success: false, estado: 'falha' })).toEqual({
      titulo: 'Falha de Integridade',
      tipo: 'error'
    });
  });

  it('mostra um aviso informativo quando ainda não há hash gravado', () => {
    expect(avisoDaVerificacaoDeIntegridade({ success: false, estado: 'sem-registo' }).tipo).toBe(
      'info'
    );
  });

  it('mostra um aviso informativo quando não consegue calcular o hash', () => {
    expect(avisoDaVerificacaoDeIntegridade({ success: false, estado: 'indisponivel' })).toEqual({
      titulo: 'Verificação Indisponível',
      tipo: 'info'
    });
  });

  it('cai em confere/falha quando o resultado não traz estado', () => {
    expect(avisoDaVerificacaoDeIntegridade({ success: true }).titulo).toBe('Integridade Confirmada');
    expect(avisoDaVerificacaoDeIntegridade({ success: false }).titulo).toBe('Falha de Integridade');
  });
});
