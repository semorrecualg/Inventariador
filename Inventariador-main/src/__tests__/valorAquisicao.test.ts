import { describe, it, expect } from 'vitest';
import { parseValorAquisicao, valorDeAquisicao } from '../utils/valorAquisicao';

describe('parseValorAquisicao — leitura do valor de aquisição', () => {
  it('aceita número e texto nos formatos da planilha', () => {
    expect(parseValorAquisicao(1500.5)).toBe(1500.5);
    expect(parseValorAquisicao('1.234,56')).toBeCloseTo(1234.56, 2);
    expect(parseValorAquisicao('R$ 1.234,56')).toBeCloseTo(1234.56, 2);
    expect(parseValorAquisicao('1234,56')).toBeCloseTo(1234.56, 2);
    expect(parseValorAquisicao('1234.56')).toBeCloseTo(1234.56, 2);
    expect(parseValorAquisicao('1.234')).toBe(1234);
    expect(parseValorAquisicao('1,234.56')).toBeCloseTo(1234.56, 2);
    expect(parseValorAquisicao('R$ 1.234')).toBe(1234);
    expect(parseValorAquisicao('1 234,56')).toBeCloseTo(1234.56, 2);
    expect(parseValorAquisicao('1,234,567')).toBe(1234567);
  });

  it('lê o número dentro de texto numérico da planilha', () => {
    expect(parseValorAquisicao('Valor: R$ 1.234,56')).toBeCloseTo(1234.56, 2);
    expect(parseValorAquisicao('1.234,56/unid')).toBeCloseTo(1234.56, 2);
  });

  it('não inventa número para célula vazia ou inválida', () => {
    expect(parseValorAquisicao(null)).toBeNull();
    expect(parseValorAquisicao(undefined)).toBeNull();
    expect(parseValorAquisicao('')).toBeNull();
    expect(parseValorAquisicao('---')).toBeNull();
    expect(parseValorAquisicao('abc')).toBeNull();
  });
});

describe('valorDeAquisicao — a coluna numérica manda, o texto literal responde', () => {
  it('lê a coluna numérica', () => {
    expect(valorDeAquisicao({ vlraquisic: 900 })).toBe(900);
  });

  it('usa o texto literal da planilha quando a coluna está a zero', () => {
    const ativo = {
      vlraquisic: 0,
      _sourceRow: { vlraquisic: '1.234,56' }
    };
    expect(valorDeAquisicao(ativo)).toBeCloseTo(1234.56, 2);
  });

  it('usa a grafia UPPER do contrato quando não há canónica', () => {
    expect(valorDeAquisicao({ VLRAQUISIC: '987,65' })).toBeCloseTo(987.65, 2);
  });

  it('devolve zero só quando não há valor em nenhum sítio', () => {
    expect(valorDeAquisicao({ vlraquisic: 0, _sourceRow: { vlraquisic: '' } })).toBe(0);
    expect(valorDeAquisicao(null)).toBe(0);
    expect(valorDeAquisicao({})).toBe(0);
  });
});
