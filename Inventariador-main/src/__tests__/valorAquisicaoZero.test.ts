import { describe, it, expect } from 'vitest';
import {
  linhaDeValorZero,
  linhasDeValorZero,
  valorZeroParaCsv
} from '../utils/valorAquisicaoZero';

describe('linhaDeValorZero — distingue o ficheiro da leitura', () => {
  it('não lista um ativo com valor', () => {
    expect(linhaDeValorZero({ vlraquisic: 1500 })).toBeNull();
  });

  it('marca como FICHEIRO_SEM_VALOR quando a planilha não trazia número', () => {
    const linha = linhaDeValorZero({
      primarykey: 'K1',
      filial: '010101',
      etiqueta: '001020',
      descricaodoativo: 'ESTANTE',
      vlraquisic: 0,
      _sourceRow: { vlraquisic: '' }
    });
    expect(linha?.causa).toBe('FICHEIRO_SEM_VALOR');
    expect(linha?.textoPlanilha).toBe('');
  });

  it('marca como LEITURA_PERDEU_O_VALOR quando a planilha trazia o valor', () => {
    const linha = linhaDeValorZero({
      primarykey: 'K2',
      filial: '010101',
      etiqueta: '001021',
      descricaodoativo: 'ARMARIO',
      vlraquisic: 0,
      _sourceRow: { vlraquisic: '1.234,56' }
    });
    expect(linha?.causa).toBe('LEITURA_PERDEU_O_VALOR');
    expect(linha?.textoPlanilha).toBe('1.234,56');
    expect(linha?.coluna).toBe('0');
    // A regra única já mostra o valor da planilha na ficha.
    expect(linha?.valorExibido).toBeCloseTo(1234.56, 2);
  });
});

describe('linhasDeValorZero e CSV', () => {
  const ativos = [
    { primarykey: 'B', filial: '2', vlraquisic: 10 },
    { primarykey: 'A', filial: '1', vlraquisic: 0, _sourceRow: { vlraquisic: '50,00' } },
    { primarykey: 'C', filial: '1', vlraquisic: 0, _sourceRow: { vlraquisic: '' } }
  ];

  it('devolve só os zeros, ordenados por filial e chave', () => {
    expect(linhasDeValorZero(ativos).map((linha) => linha.primarykey)).toEqual(['A', 'C']);
  });

  it('escreve cabeçalho e uma linha por ativo', () => {
    const csv = valorZeroParaCsv(linhasDeValorZero(ativos));
    const linhas = csv.replace('\uFEFF', '').trim().split('\r\n');
    expect(linhas[0]).toBe('primarykey;filial;etiqueta;descricao;coluna;texto_planilha;valor_exibido;causa');
    expect(linhas[1]).toContain('A;1;;;0;50,00;50;LEITURA_PERDEU_O_VALOR');
    expect(linhas[2]).toContain('C;1;;;0;;0;FICHEIRO_SEM_VALOR');
  });
});
