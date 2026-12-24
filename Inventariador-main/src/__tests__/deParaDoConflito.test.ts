// ============================================================================
// deParaDoConflito.test.ts — «DE → PARA» no aviso de conflito de localização
//
// O aviso de duplicado mostrava o local cru (`_localMaster || endereco`): com
// os dois vazios ficava em branco, e a conferência em lote gravava o `DE_PARA`
// a partir do ativo JÁ alterado — o endereço efetivo já era o do inventário e
// a conta dizia sempre «SEM ALTERAÇÃO».
// ============================================================================
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { deParaDaConferencia, deParaDoConflito } from '../utils/assetAddress';

const fonte = (rel: string) =>
  readFileSync(fileURLToPath(new URL(`../${rel}`, import.meta.url)), 'utf8');

describe('deParaDaConferencia — o que a conferência em lote grava em DE_PARA', () => {
  it('mesmo local e nada alterado fica «SEM ALTERAÇÃO»', () => {
    expect(deParaDaConferencia({ _localMaster: 'A-01', endereco: 'A-01' }, 'A-01', false))
      .toBe('SEM ALTERAÇÃO');
  });

  it('conferido noutro endereço grava «COM ALTERAÇÃO»', () => {
    expect(deParaDaConferencia({ _localMaster: 'A-02', endereco: 'A-02' }, 'A-01', false))
      .toBe('COM ALTERAÇÃO');
    // Endereço só na base, nunca auditado: também é mudança.
    expect(deParaDaConferencia({ endereco: 'A-02' }, 'A-01', false))
      .toBe('COM ALTERAÇÃO');
  });

  it('campos alterados vencem a comparação de local', () => {
    expect(deParaDaConferencia({ _localMaster: 'A-01', endereco: 'A-01' }, 'A-01', true))
      .toBe('COM ALTERAÇÃO');
  });

  it('o DE_PARA já registado fica como está quando nada mudou', () => {
    expect(deParaDaConferencia(
      { _localMaster: 'A-01', endereco: 'A-01', DE_PARA: 'COM ALTERAÇÃO' },
      'A-01',
      false
    )).toBe('COM ALTERAÇÃO');
  });

  it('compara com a tolerância de normalizeKey', () => {
    expect(deParaDaConferencia({ _localMaster: 'almox central' }, 'ALMOX-CENTRAL', false))
      .toBe('SEM ALTERAÇÃO');
  });
});

describe('deParaDoConflito — as duas pontas do aviso', () => {
  it('mostra o local auditado e o local do inventário aberto', () => {
    expect(deParaDoConflito(
      { _localMaster: 'A-02', endereco: 'A-01' },
      'A-01'
    )).toEqual({ de: 'A-02', para: 'A-01' });
  });

  it('sem local de um dos lados usa «SEM LOCAL», nunca vazio', () => {
    expect(deParaDoConflito({}, '')).toEqual({
      de: 'SEM LOCAL',
      para: 'SEM LOCAL'
    });
  });
});

describe('o aviso e a gravação usam os mesmos auxiliares', () => {
  it('Inventory mostra o bloco «De / Para (Inventário)»', () => {
    const bloco = fonte('components/Inventory.tsx');
    expect(bloco).toContain('De / Para (Inventário)');
    expect(bloco).toContain('deParaDoConflito(duplicateAsset, selectedLocation)');
    expect(bloco).toContain('effectiveAssetAddress(duplicateAsset)');
  });

  it('App grava DE_PARA pelo auxiliar, com o ativo anterior ao patch', () => {
    const bloco = fonte('App.tsx');
    expect(bloco).toContain('deParaDaConferencia(a, targetLoc, hasChanges)');
  });
});
