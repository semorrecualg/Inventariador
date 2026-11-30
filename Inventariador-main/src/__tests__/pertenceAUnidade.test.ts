// ============================================================================
// pertenceAUnidade.test.ts — a unidade do ativo é a filial; o tenantid é o
// contrato. O predicado é o mesmo da lista da unidade em `App.tsx` e usa
// `getAssetUnit` como regra única de extração.
// ============================================================================
import { describe, it, expect } from 'vitest';
import type { Asset } from '../types';
import { pertenceAUnidade } from '../utils/schema';

const ativo = (patch: Record<string, unknown> = {}): Asset =>
  ({
    id: 'a1',
    etiqueta: '000123',
    descricaodoativo: 'CADEIRA',
    filial: '010101 CICOPAL GO',
    tenantid: 'CICOPAL',
    ...patch
  }) as unknown as Asset;

describe('pertenceAUnidade — a unidade é a filial, nunca o contrato', () => {
  it('reconhece a filial ignorando caixa, acentos e espaços repetidos', () => {
    expect(pertenceAUnidade(ativo(), '010101 CICOPAL GO')).toBe(true);
    expect(pertenceAUnidade(ativo({ filial: '010101  cicopal   go' }), '010101 CICOPAL GO')).toBe(true);
    expect(pertenceAUnidade(ativo({ filial: '010101_CICOPAL_GO' }), '010101 CICOPAL GO')).toBe(true);
  });

  it('só emite `UNIT_UNDEFINED` — nunca reconhece um ativo só pelo `_unitid`', () => {
    // Depois do PR #265, `getAssetUnit` não lê `_unitid`: um ativo sem filial/
    // UNIDADE* só tem o contrato, e o contrato não identifica uma unidade.
    expect(pertenceAUnidade(ativo({ filial: '', _unitid: '010101 CICOPAL GO' }), '010101 CICOPAL GO')).toBe(false);
    expect(pertenceAUnidade(ativo({ filial: '', unit_id: '010101 CICOPAL GO' }), '010101 CICOPAL GO')).toBe(false);
  });

  it('reconhece as grafias UNIDADE/UNIDADE_OPERACIONAL', () => {
    expect(pertenceAUnidade(ativo({ filial: '', UNIDADE_OPERACIONAL: '010102 CICOPAL MG' }), '010102 CICOPAL MG')).toBe(true);
  });

  it('o tenantid NÃO é a unidade: contrato igual não faz o ativo pertencer', () => {
    const soContrato = ativo({ filial: '', tenantid: 'CICOPAL' });
    expect(pertenceAUnidade(soContrato, 'CICOPAL')).toBe(false);
    expect(pertenceAUnidade(soContrato, '010101 CICOPAL GO')).toBe(false);
  });

  it('ativo de outra filial do mesmo contrato não pertence a esta unidade', () => {
    expect(pertenceAUnidade(ativo({ filial: '010102 CICOPAL MG' }), '010101 CICOPAL GO')).toBe(false);
  });

  it('sem unidade alvo não há pertença', () => {
    expect(pertenceAUnidade(ativo(), '')).toBe(false);
    expect(pertenceAUnidade(ativo(), null)).toBe(false);
  });
});
