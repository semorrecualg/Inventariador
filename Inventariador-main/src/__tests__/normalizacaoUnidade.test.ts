// src/__tests__/normalizacaoUnidade.test.ts
// A chave da UNIDADE tem de ser a MESMA na lista do inventário
// (`normalizeKey`) e na leitura da base local (`normalizeUnitMatchKey`).
//
// Bug real: eram duas implementações. `normalizeKey` fazia trim ANTES de trocar
// `_`/`-` por espaço, e `_010101_CICOPAL_GO_` ficava `" 010101 CICOPAL GO "`
// (espaço nas pontas), enquanto a leitura do Dexie devolvia
// `"010101 CICOPAL GO"`. A mesma filial deixava de casar entre a lista e a
// base local — a leitura passava a dizer «não consta» e o duplicado escapava.
import { describe, it, expect } from 'vitest';
import { matchUnitKeys, normalizeKey } from '../utils/schema';
import { normalizeUnitMatchKey } from '../services/localDbService';

/** Grafias da MESMA filial: caixa, acentos, separadores, espaços e pontas. */
const grafiasDaMesmaUnidade = [
  '010101 CICOPAL GO',
  '010101_CICOPAL_GO',
  '010101-CICOPAL-GO',
  '  010101   CICOPAL   GO  ',
  '010101 CICÓPAL GO',
  '_010101_CICOPAL_GO_',
  '010101_-_CICOPAL GO',
  '010101 CICOPAL GO\n',
  '010101\tCICOPAL GO'
];

describe('normalização de unidade — lista e base local', () => {
  it('as duas chaves concordam em todas as grafias da mesma unidade', () => {
    for (const grafia of grafiasDaMesmaUnidade) {
      expect(normalizeUnitMatchKey(grafia), `grafia: ${JSON.stringify(grafia)}`)
        .toBe(normalizeKey(grafia));
    }
  });

  it('todas as grafias caem na mesma chave, de um lado e do outro', () => {
    const chave = '010101 CICOPAL GO';
    for (const grafia of grafiasDaMesmaUnidade) {
      expect(normalizeKey(grafia), `lista: ${JSON.stringify(grafia)}`).toBe(chave);
      expect(normalizeUnitMatchKey(grafia), `base: ${JSON.stringify(grafia)}`).toBe(chave);
      expect(matchUnitKeys(grafia, chave)).toBe(true);
    }
  });

  it('separador nas pontas não deixa espaço na chave', () => {
    expect(normalizeKey('_010101_CICOPAL_GO_')).toBe('010101 CICOPAL GO');
    expect(normalizeUnitMatchKey('_010101_CICOPAL_GO_')).toBe('010101 CICOPAL GO');
    expect(normalizeKey('010101-')).toBe('010101');
    expect(normalizeUnitMatchKey('-010101')).toBe('010101');
  });

  it('unidade só de separadores não é uma chave', () => {
    expect(normalizeKey('_-_')).toBe('');
    expect(normalizeUnitMatchKey('_-_')).toBe('');
    expect(normalizeKey('   ')).toBe('');
  });

  it('unidades diferentes continuam distintas', () => {
    const chave = normalizeKey('010101 CICOPAL GO');
    expect(normalizeUnitMatchKey('010201 SNACKS PA')).not.toBe(chave);
    expect(normalizeKey('010201 SNACKS PA')).not.toBe(chave);
    expect(matchUnitKeys('010201 SNACKS PA', '010101 CICOPAL GO')).toBe(false);
  });
});
