// ============================================================================
// biometriaTipo.test.ts — nome legível do tipo de biometria.
//
// O app tem de dizer o que o aparelho REALMENTE verifica: rosto, digital ou
// íris. Um nome desconhecido nunca inventa um tipo: cai no texto genérico.
// ============================================================================
import { describe, it, expect } from 'vitest';
import {
  biometriaKind,
  describeBiometria,
  passosInscreverRosto,
  avisoRostoAusente
} from '../utils/biometriaTipo';

describe('biometriaKind', () => {
  it('reconhece o rosto nos dois sistemas', () => {
    expect(biometriaKind('faceId')).toBe('face');
    expect(biometriaKind('faceAuthentication')).toBe('face');
    expect(biometriaKind(' FACE ')).toBe('face');
  });

  it('reconhece a digital e a íris', () => {
    expect(biometriaKind('fingerprintAuthentication')).toBe('finger');
    expect(biometriaKind('touchId')).toBe('finger');
    expect(biometriaKind('irisAuthentication')).toBe('iris');
  });

  it('não inventa tipo sem resposta do aparelho', () => {
    expect(biometriaKind(undefined)).toBe('unknown');
    expect(biometriaKind('')).toBe('unknown');
    expect(biometriaKind('none')).toBe('unknown');
    expect(biometriaKind('qualquer-coisa')).toBe('unknown');
  });
});

describe('describeBiometria', () => {
  it('dá nome e gesto ao rosto', () => {
    const tipo = describeBiometria('faceId');
    expect(tipo.label).toBe('Rosto');
    expect(tipo.detail).toBe('Reconhecimento facial');
    expect(tipo.gesture).toBe('Olhe para o ecrã');
  });

  it('dá nome e gesto à digital', () => {
    const tipo = describeBiometria('fingerprintAuthentication');
    expect(tipo.label).toBe('Digital');
    expect(tipo.gesture).toBe('Toque no sensor');
  });

  it('usa o texto genérico quando não há tipo', () => {
    const tipo = describeBiometria(undefined);
    expect(tipo.kind).toBe('unknown');
    expect(tipo.label).toBe('Biometria');
    expect(tipo.gesture).toBe('Confirme no aparelho');
  });
});

describe('passosInscreverRosto', () => {
  it('no iPhone aponta ao Face ID', () => {
    const passos = passosInscreverRosto('ios');
    expect(passos.length).toBe(3);
    expect(passos.join(' ')).toMatch(/Face ID/);
  });

  it('no Android aponta a Definições e ao Rosto', () => {
    const passos = passosInscreverRosto('android');
    expect(passos[0]).toMatch(/Definições/);
    expect(passos.join(' ')).toMatch(/Rosto/);
  });

  it('sem sistema conhecido dá passos neutros', () => {
    const passos = passosInscreverRosto('other');
    expect(passos.length).toBeGreaterThan(0);
    expect(passos.join(' ')).toMatch(/definições/);
  });
});

describe('avisoRostoAusente', () => {
  it('confirma o rosto quando o aparelho já o usa', () => {
    expect(avisoRostoAusente(describeBiometria('faceAuthentication'))).toMatch(
      /já usa o rosto/i
    );
  });

  it('ensina a inscrever o rosto quando o aparelho usa a digital', () => {
    expect(avisoRostoAusente(describeBiometria('fingerprintAuthentication'))).toMatch(
      /inscreva-o nas definições/i
    );
  });
});
