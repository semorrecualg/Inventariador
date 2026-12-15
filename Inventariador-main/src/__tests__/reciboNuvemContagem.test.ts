// @vitest-environment jsdom
// ============================================================================
// reciboNuvemContagem.test.ts — a contagem da nuvem do recibo F2.
//
// `countCloudAssetsSince` é a leitura só-por-contagem que a porta real usa no
// passo «puxar»: linhas do contrato com `updated_at > checkpoint` (ou o total
// do contrato quando não há checkpoint). Falha devolve `null`, nunca zero.
// ============================================================================
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import type * as SupabaseService from '../services/supabaseService';

vi.stubEnv('VITE_SUPABASE_URL', 'https://fake.supabase.co');
vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'fake-anon-key');

type Filtro = { coluna: string; valor: unknown };

let countCloudAssetsSince: typeof SupabaseService.countCloudAssetsSince;
let supabaseStub: { from: (table: string) => unknown };
let filtros: Filtro[];
let resposta: { count?: number | null; error?: unknown };

function stubContagem() {
  return vi.spyOn(supabaseStub, 'from').mockImplementation((tabela: string) => {
    filtros.push({ coluna: `from:${tabela}`, valor: tabela });
    const consulta = Object.assign(Promise.resolve(resposta), {
      eq: vi.fn((coluna: string, valor: unknown) => {
        filtros.push({ coluna: `eq:${coluna}`, valor });
        return consulta;
      }),
      gt: vi.fn((coluna: string, valor: unknown) => {
        filtros.push({ coluna: `gt:${coluna}`, valor });
        return consulta;
      })
    });
    return {
      select: vi.fn((colunas: string, opcoes: unknown) => {
        filtros.push({ coluna: 'select', valor: { colunas, opcoes } });
        return consulta;
      })
    };
  });
}

describe('countCloudAssetsSince — contagem da nuvem do recibo', () => {
  beforeAll(async () => {
    const mod = await import('../services/supabaseService');
    countCloudAssetsSince = mod.countCloudAssetsSince;
    supabaseStub = mod.supabase as unknown as { from: (table: string) => unknown };
  });

  beforeEach(() => {
    filtros = [];
    resposta = { count: 7 };
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('conta o contrato depois do checkpoint, só por contagem', async () => {
    stubContagem();

    const total = await countCloudAssetsSince('cicopal', '2026-12-14T10:00:00.000Z');

    expect(total).toBe(7);
    expect(filtros).toContainEqual({ coluna: 'from:assets', valor: 'assets' });
    expect(filtros).toContainEqual({
      coluna: 'select',
      valor: { colunas: 'id', opcoes: { count: 'exact', head: true } }
    });
    expect(filtros).toContainEqual({ coluna: 'eq:tenantid', valor: 'CICOPAL' });
    expect(filtros).toContainEqual({ coluna: 'gt:updated_at', valor: '2026-12-14T10:00:00.000Z' });
  });

  it('sem checkpoint conta o contrato inteiro (sem filtro de data)', async () => {
    stubContagem();

    const total = await countCloudAssetsSince('CICOPAL');

    expect(total).toBe(7);
    expect(filtros.some((f) => f.coluna === 'gt:updated_at')).toBe(false);
    expect(filtros).toContainEqual({ coluna: 'eq:tenantid', valor: 'CICOPAL' });
  });

  it('devolve null quando a leitura falha (o recibo diz «não lida»)', async () => {
    resposta = { count: null, error: { message: 'rede em baixo' } };
    stubContagem();

    await expect(countCloudAssetsSince('CICOPAL')).resolves.toBeNull();
  });

  it('sem contrato não vai à nuvem', async () => {
    const spy = stubContagem();

    await expect(countCloudAssetsSince('   ')).resolves.toBeNull();
    expect(spy).not.toHaveBeenCalled();
  });
});
