// ============================================================================
// deParaDaConferencia.test.ts — o que a conferência grava em `DE_PARA`
//
// O aviso de duplicado mostrava o local cru (`_localMaster || endereco`): com
// os dois vazios ficava em branco. Na conferência, o `DE_PARA` era calculado a
// partir do ativo JÁ alterado — o endereço efetivo já era o do inventário e a
// conta dizia sempre «SEM ALTERAÇÃO».
// ============================================================================
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { deParaDaConferencia } from '../utils/assetAddress';

const fonte = (rel: string) =>
  readFileSync(fileURLToPath(new URL(`../${rel}`, import.meta.url)), 'utf8');

describe('deParaDaConferencia — o valor a gravar em DE_PARA', () => {
  it('mesmo endereço e sem registo fica «SEM ALTERAÇÃO»', () => {
    expect(deParaDaConferencia({ _localMaster: 'A-01', endereco: 'A-01' }, 'A-01'))
      .toBe('SEM ALTERAÇÃO');
  });

  it('conferido noutro endereço grava «COM ALTERAÇÃO»', () => {
    expect(deParaDaConferencia({ _localMaster: 'A-02', endereco: 'A-02' }, 'A-01'))
      .toBe('COM ALTERAÇÃO');
    // Endereço só na base, nunca auditado: também é mudança.
    expect(deParaDaConferencia({ endereco: 'A-02' }, 'A-01')).toBe('COM ALTERAÇÃO');
  });

  it('o DE_PARA já registado fica como está quando o endereço não mudou', () => {
    expect(deParaDaConferencia(
      { _localMaster: 'A-01', endereco: 'A-01', DE_PARA: 'COM ALTERAÇÃO' },
      'A-01'
    )).toBe('COM ALTERAÇÃO');
  });

  it('endereço diferente vence o DE_PARA já registado', () => {
    expect(deParaDaConferencia(
      { _localMaster: 'A-02', endereco: 'A-02', DE_PARA: 'SEM ALTERAÇÃO' },
      'A-01'
    )).toBe('COM ALTERAÇÃO');
  });

  it('compara com a tolerância de normalizeKey', () => {
    expect(deParaDaConferencia({ _localMaster: 'almox central' }, 'ALMOX-CENTRAL'))
      .toBe('SEM ALTERAÇÃO');
  });
});

// Guarda de fonte: o aviso e a gravação não podem voltar a ter regras próprias.
// Procura só os nomes — mexer nos argumentos ou na indentação não parte o teste.
describe('o aviso e a gravação usam o mesmo caminho', () => {
  it('Inventory mostra «De / Para (Inventário)» com o rótulo partilhado', () => {
    const aviso = fonte('components/Inventory.tsx');
    expect(aviso).toContain('De / Para (Inventário)');
    expect(aviso).toContain('SEM_LOCAL_LABEL');
    expect(aviso).toContain('rotuloDePara(');
  });

  it('App grava DE_PARA pelo auxiliar único', () => {
    expect(fonte('App.tsx')).toContain('deParaDaConferencia(');
  });
});
