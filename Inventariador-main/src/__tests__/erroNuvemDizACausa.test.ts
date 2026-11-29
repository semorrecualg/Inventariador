// @vitest-environment jsdom
// ============================================================================
// erroNuvemDizACausa.test.ts — o Gestor de Base anunciava só «Erro de esquema.»
// quando o HEAD da contagem era recusado sem corpo. A leitura passa a mostrar o
// código do PostgREST (ou o texto devolvido pela sonda GET), que é o que diz o
// que corrigir: tabela ausente, RLS, projeto pausado, chave inválida.
// ============================================================================
import 'fake-indexeddb/auto';
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.stubEnv('VITE_SUPABASE_URL', 'https://fake.supabase.co');
vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'fake-anon-key');

const { createClientMock } = vi.hoisted(() => ({ createClientMock: vi.fn() }));
vi.mock('@supabase/supabase-js', () => ({ createClient: createClientMock }));

type ErroNuvem = { message: string; code?: string; details?: string; hint?: string } | null;
type Resultado = { data: unknown; count?: number | null; error: ErroNuvem };

// O cliente é criado UMA vez, na avaliação do módulo: o comportamento por
// teste vem destas duas respostas mutáveis (HEAD da contagem e sonda GET).
let respostaHead: Resultado = { data: null, count: 0, error: null };
let respostaGet: Resultado = { data: null, count: null, error: null };

createClientMock.mockReturnValue({
  from: () => {
    const q: Record<string, unknown> = {};
    let usaHead = false;
    q.select = (_cols: string, opts?: { head?: boolean }) => {
      usaHead = !!opts?.head;
      return q;
    };
    q.eq = () => q;
    q.limit = () => q;
    q.then = (resolve: (v: unknown) => void) =>
      Promise.resolve(usaHead ? respostaHead : respostaGet).then(resolve);
    return q;
  }
});

const { countCloudAssets } = await import('../services/supabaseService');

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  localStorage.setItem('app_database_mode', 'SUPABASE');
  respostaHead = { data: null, count: 0, error: null };
  respostaGet = { data: null, count: null, error: null };
});

describe('contagem da nuvem — a causa chega ao operador', () => {
  it('HEAD recusado sem mensagem: a sonda GET revela o erro real', async () => {
    respostaHead = { data: null, count: null, error: { message: '', code: '' } };
    respostaGet = {
      data: null,
      count: null,
      error: { message: 'relation "public.assets" does not exist', code: '42P01' }
    };

    await expect(countCloudAssets('CICOPAL')).rejects.toThrow(/42P01/);
    await expect(countCloudAssets('CICOPAL')).rejects.toThrow(/does not exist/);
  });

  it('código do PostgREST entra na mensagem mesmo sem texto', async () => {
    respostaHead = { data: null, count: null, error: { message: '', code: 'PGRST301' } };
    respostaGet = { data: null, count: null, error: null };

    await expect(countCloudAssets('CICOPAL')).rejects.toThrow(/código PGRST301/);
  });

  it('sem erro, devolve a contagem do contrato', async () => {
    respostaHead = { data: null, count: 2488, error: null };
    await expect(countCloudAssets('CICOPAL')).resolves.toBe(2488);
  });
});
