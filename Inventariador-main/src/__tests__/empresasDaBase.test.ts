// ============================================================================
// empresasDaBase.test.ts — a lista de empresas do estado é sempre um array
//
// O estado saía de `loadInventory` com `companies: undefined` quando a
// configuração gravada não trazia a lista (pull do arranque, base vazia). O
// App percorre essa lista com `.map` no memo das unidades, por isso o ecrã
// aberto — painel, Auditoria ou outro — rebentava com
// «Cannot read properties of undefined (reading 'map')».
// ============================================================================
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Asset } from '../types';
import { empresasDaBase } from '../utils/empresasDaBase';

const ativo = (over: Record<string, unknown>): Asset =>
  ({ id: over.id, primarykey: over.id, etiqueta: over.id, ...over }) as unknown as Asset;

describe('empresasDaBase — a lista nunca é undefined', () => {
  it('sem lista guardada extrai as filiais dos ativos', () => {
    const assets = [
      ativo({ id: 'A1', filial: '010101 CICOPAL GO' }),
      ativo({ id: 'A2', filial: '010101 CICOPAL GO' }),
      ativo({ id: 'A3', filial: 'OFICINA' })
    ];

    expect(empresasDaBase({}, assets)).toEqual(['010101 CICOPAL GO', 'OFICINA']);
  });

  it('sem ativos devolve lista vazia, não undefined', () => {
    expect(empresasDaBase({}, [])).toEqual([]);
    expect(empresasDaBase(null, [])).toEqual([]);
    expect(empresasDaBase({ companies: undefined }, [])).toEqual([]);
  });

  it('a lista guardada manda, sem vazios nem repetidos', () => {
    const assets = [ativo({ id: 'A1', filial: 'OUTRA' })];

    expect(empresasDaBase({ companies: [' CICOPAL ', '', 'cicopal', 'OFICINA'] }, assets)).toEqual([
      'CICOPAL',
      'OFICINA'
    ]);
  });

  it('lista guardada vazia cai para os ativos (base repovoada por download)', () => {
    const assets = [ativo({ id: 'A1', filial: 'CICOPAL' })];

    expect(empresasDaBase({ companies: [] }, assets)).toEqual(['CICOPAL']);
  });

  it('o ativo sem filial usa a unidade gravada na linha', () => {
    const assets = [ativo({ id: 'A1', _unitid: '010101' })];

    expect(empresasDaBase({}, assets)).toEqual(['010101']);
  });

  it('`loadInventory` devolve `companies` a partir do helper', () => {
    const fonte = readFileSync(join(process.cwd(), 'src', 'services', 'persistenceService.ts'), 'utf8');

    expect(fonte).toContain('empresasDaBase(config, normalizedAssets)');
    expect(fonte).toContain('companies: empresas,');
  });
});
