// ============================================================================
// estadoInventario.test.ts — `assets` e `companies` nunca entram indefinidos
//
// Cinco entradas de estado vinham de fora sem garantir as duas listas: o pull
// do arranque, a verificação secundária da nuvem, o JSON legado do
// `localStorage`, o backup restaurado e o estado lido do SQLite. O App
// percorre-as com `.map`, por isso qualquer uma delas podia rebentar o ecrã
// aberto com «Cannot read properties of undefined (reading 'map')».
// Um teste por entrada, mais os casos do helper.
// ============================================================================
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Asset } from '../types';
import { listasDoEstado } from '../utils/estadoInventario';

const ativo = (over: Record<string, unknown>): Asset =>
  ({ id: over.id, primarykey: over.id, etiqueta: over.id, ...over }) as unknown as Asset;

const fonte = (relativo: string) => readFileSync(join(process.cwd(), 'src', relativo), 'utf8');

describe('listasDoEstado — as duas listas são sempre arrays', () => {
  it('payload sem `companies` reconstrói a lista a partir dos ativos', () => {
    const listas = listasDoEstado({
      assets: [ativo({ id: 'A1', filial: 'CICOPAL GO' }), ativo({ id: 'A2', filial: 'OFICINA' })]
    });

    expect(listas.assets).toHaveLength(2);
    expect(listas.companies).toEqual(['CICOPAL GO', 'OFICINA']);
  });

  it('`companies: null` cai para a base atual, não para o `undefined`', () => {
    const listas = listasDoEstado({ assets: [ativo({ id: 'A1', filial: 'OUTRA' })], companies: null }, {
      assets: [],
      companies: ['CICOPAL GO']
    });

    expect(listas.companies).toEqual(['CICOPAL GO']);
  });

  it('payload sem `assets` usa a base e devolve lista vazia quando não há nada', () => {
    expect(listasDoEstado({}, { assets: [ativo({ id: 'A1', filial: 'X' })] }).assets).toHaveLength(1);
    expect(listasDoEstado({}, null)).toEqual({ assets: [], companies: [] });
    expect(listasDoEstado({ assets: 'lixo' as unknown as Asset[] })).toEqual({ assets: [], companies: [] });
  });
});

describe('entradas do estado — cada uma passa pelas listas seguras', () => {
  it('pull do arranque (nuvem) normaliza as listas antes do `setInventory`', () => {
    const codigo = fonte('App.tsx');
    const bloco = codigo.slice(codigo.indexOf('// A config da nuvem pode vir sem `companies`'));

    expect(bloco).toContain('...listasDoEstado(novoEstado, inventoryRef.current)');
    expect(bloco.indexOf('...listasDoEstado(novoEstado, inventoryRef.current)'))
      .toBeLessThan(bloco.indexOf('setInventory(newState);'));
  });

  it('verificação secundária da nuvem normaliza as listas', () => {
    const codigo = fonte('App.tsx');

    expect(codigo).toContain('// Mesma regra do arranque principal: nenhuma lista indefinida.');
    expect(codigo).toContain('...listasDoEstado(novoEstado, inventoryRef.current)');
  });

  it('JSON legado do `localStorage` normaliza as listas antes de gravar', () => {
    const codigo = fonte('App.tsx');

    expect(codigo).toContain('const legado = { ...parsed, ...listasDoEstado(parsed) };');
    expect(codigo).toContain('await saveInventory(legado);');
    // A normalização das leituras continua no mesmo sítio.
    expect(codigo).toContain('normalizarLeiturasDeConferencia(parsed.assets)');
  });

  it('backup restaurado devolve `companies` e o save grava a lista', () => {
    const codigo = fonte('services/persistenceService.ts');

    expect(codigo).toContain('...listasDoEstado({ ...(data.config || {}), assets: data.assets }),');
    expect(codigo).toContain('if (!Array.isArray(config.companies)) config.companies = empresasDaBase(data, assets);');
  });

  it('estado do SQLite (`loadStateCompleto`) devolve `companies`', () => {
    const codigo = fonte('services/sqliteService.ts');

    expect(codigo).toContain('...listasDoEstado({ assets }),');
  });

  it('`updateConfig` não deixa um `updates` parcial apagar as listas', () => {
    const codigo = fonte('App.tsx');
    const bloco = codigo.slice(codigo.indexOf('const updateConfig = useCallback'));

    expect(bloco).toContain('...listasDoEstado(merged, prev)');
    expect(bloco.indexOf('...listasDoEstado(merged, prev)'))
      .toBeLessThan(bloco.indexOf('}, []);'));
  });

  it('a subscrição de configuração em tempo real normaliza as listas', () => {
    const codigo = fonte('App.tsx');

    expect(codigo).toContain('const newConfig = { ...payload, ...listasDoEstado(payload, inventoryRef.current) };');
  });
});
