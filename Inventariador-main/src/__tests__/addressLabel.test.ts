// src/__tests__/addressLabel.test.ts
// O cartão do ENDEREÇO FÍSICO perdia o fim do endereço no `truncate`, e é o fim
// que distingue as localidades. O rótulo passa a ser lido em partes: código,
// hierarquia e o nível final (o que o auditor procura a pé).
import { describe, it, expect } from 'vitest';
import { separarRotuloDeEndereco } from '../utils/addressLabel';

describe('separarRotuloDeEndereco — o nível final é o que distingue', () => {
  it('separa código, hierarquia e nível final de um endereço completo', () => {
    expect(separarRotuloDeEndereco('151100 PRODUCAO - PV1 MILHO - ENVASAMENTO')).toEqual({
      code: '151100',
      path: ['PRODUCAO', 'PV1 MILHO'],
      leaf: 'ENVASAMENTO'
    });
  });

  it('duas localidades da mesma hierarquia ficam com níveis finais diferentes', () => {
    const a = separarRotuloDeEndereco('151100 PRODUCAO - PV1 MILHO - ENVASAMENTO');
    const b = separarRotuloDeEndereco('151100 PRODUCAO - PV1 MILHO - PREPARACAO DE SEMENTES');
    expect(a.path).toEqual(b.path);
    expect(a.code).toBe(b.code);
    expect(a.leaf).not.toBe(b.leaf);
  });

  it('sem hierarquia, o rótulo inteiro é o nível final', () => {
    expect(separarRotuloDeEndereco('CORREDOR A')).toEqual({ code: null, path: [], leaf: 'CORREDOR A' });
    expect(separarRotuloDeEndereco('SEM LOCAL')).toEqual({ code: null, path: [], leaf: 'SEM LOCAL' });
  });

  it('o código sozinho não deixa o nível final vazio', () => {
    expect(separarRotuloDeEndereco('151100')).toEqual({ code: null, path: [], leaf: '151100' });
  });

  it('só o primeiro bloco numérico é código (a filial também começa por número)', () => {
    expect(separarRotuloDeEndereco('010101 CICOPAL GO')).toEqual({
      code: '010101',
      path: [],
      leaf: 'CICOPAL GO'
    });
  });

  it('hífen colado ao texto não é separador de nível', () => {
    expect(separarRotuloDeEndereco('ALMOXARIFADO CENTRAL-2')).toEqual({
      code: null,
      path: [],
      leaf: 'ALMOXARIFADO CENTRAL-2'
    });
  });

  it('travessão serve de separador e os espaços repetidos são colapsados', () => {
    expect(separarRotuloDeEndereco('  151180   PRODUCAO – PV1 BATATA - HEAD C ')).toEqual({
      code: '151180',
      path: ['PRODUCAO', 'PV1 BATATA'],
      leaf: 'HEAD C'
    });
  });

  it('rótulo vazio não rebenta', () => {
    expect(separarRotuloDeEndereco(undefined)).toEqual({ code: null, path: [], leaf: '' });
    expect(separarRotuloDeEndereco('   ')).toEqual({ code: null, path: [], leaf: '' });
  });
});
