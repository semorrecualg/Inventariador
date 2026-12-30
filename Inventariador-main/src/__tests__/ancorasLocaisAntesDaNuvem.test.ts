// @vitest-environment jsdom
// ============================================================================
// ancorasLocaisAntesDaNuvem.test.ts — a tela recebe as âncoras locais ANTES da
// nuvem e as consultas à nuvem têm prazo.
//
// Antes: o `fetchUnitConfigs` esperava por `inventory_config` e `unit_configs`
// sem prazo. Com a ligação pendurada, a tela do contrato ficava com o estado
// vazio («AGUARDANDO LIBERAÇÃO · FALTA ÂNCORA») apesar de a âncora estar no
// aparelho.
// ============================================================================
import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { fetchUnitConfigs, supabase } from '../services/supabaseService';
import type { UnitConfig } from '../types';

vi.stubEnv('VITE_SUPABASE_URL', 'https://fake.supabase.co');
vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'fake-anon-key');

const estado = vi.hoisted(() => ({ nuvemSemResposta: false }));

vi.mock('../utils/comTecto', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../utils/comTecto')>();
  return {
    ...actual,
    // Com a bandeira ligada, as consultas à nuvem com prazo (6 s) rebentam já,
    // como se a rede não respondesse. As restantes correm normalmente.
    comTecto: vi.fn(async (promessa: PromiseLike<unknown>, ms: number, etiqueta = 'operação') => {
      if (estado.nuvemSemResposta && ms >= 5000) {
        throw new actual.TempoEsgotadoError(etiqueta, ms);
      }
      return actual.comTecto(promessa, ms, etiqueta);
    })
  };
});

const ancoraLocal = (): UnitConfig => ({
  tenantid: 'CICOPAL',
  filial: '010101 CICOPAL GO',
  unit_id: '010101 CICOPAL GO',
  lat: -16.706719,
  lng: -49.106422,
  radius_meters: 500,
  is_active: true
});

/** Stub PostgREST mínimo: `select().eq()` devolve `resultado` (ou pendura). */
const stubNuvem = (
  resultado: (table: string) => { data: unknown[]; error: null } | 'pendura'
): string[] => {
  const tabelas: string[] = [];
  vi.spyOn(supabase as unknown as { from: (table: string) => unknown }, 'from')
    .mockImplementation((table: string) => {
      tabelas.push(table);
      const chain = {
        select: () => chain,
        eq: () => chain,
        then: (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) => {
          const r = resultado(table);
          if (r === 'pendura') return new Promise(() => {});
          return Promise.resolve(r).then(resolve, reject);
        }
      };
      return chain;
    });
  return tabelas;
};

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  localStorage.setItem('app_database_mode', 'SUPABASE');
  localStorage.setItem('local_unit_configs', JSON.stringify({
    'CICOPAL_010101 CICOPAL GO': ancoraLocal()
  }));
  estado.nuvemSemResposta = false;
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('fetchUnitConfigs — âncoras locais primeiro, nuvem com prazo', () => {
  it('entrega as âncoras locais antes de consultar a nuvem e devolve-as quando a nuvem não responde', async () => {
    estado.nuvemSemResposta = true;
    const eventos: string[] = [];
    stubNuvem((table) => {
      eventos.push(`nuvem:${table}`);
      return 'pendura';
    });

    const recebidas: UnitConfig[][] = [];
    const res = await fetchUnitConfigs('CICOPAL', {
      aoCarregarLocais: (configs) => {
        eventos.push('locais');
        recebidas.push(configs);
      }
    });

    // A tela recebeu as âncoras locais antes de qualquer pedido à nuvem.
    expect(eventos[0]).toBe('locais');
    expect(recebidas[0].some(c => c.filial === '010101 CICOPAL GO')).toBe(true);
    expect(recebidas[0].find(c => c.filial === '010101 CICOPAL GO')?.lat).toBeCloseTo(-16.706719);
    // A nuvem não respondeu, mas o resultado mantém a âncora local.
    expect(res.some(c => c.filial === '010101 CICOPAL GO')).toBe(true);
  });

  it('quando a nuvem responde a tempo, junta a âncora da nuvem às locais', async () => {
    const tabelas = stubNuvem((table) => {
      if (table === 'inventory_config') {
        return {
          data: [{
            tenantid: 'CICOPAL',
            filial: '010201 SNACKS PA',
            updated_at: '2026-12-30T00:00:00Z',
            data: {
              tenantid: 'CICOPAL',
              filial: '010201 SNACKS PA',
              lat: -1.3555577,
              lng: -48.252235,
              radius_meters: 300
            }
          }],
          error: null
        };
      }
      return { data: [], error: null };
    });

    const res = await fetchUnitConfigs('CICOPAL');

    expect(tabelas).toContain('inventory_config');
    expect(res.some(c => c.filial === '010101 CICOPAL GO')).toBe(true);
    expect(res.some(c => c.filial === '010201 SNACKS PA')).toBe(true);
  });
});
