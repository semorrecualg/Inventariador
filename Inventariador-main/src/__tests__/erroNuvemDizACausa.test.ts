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
// Sessão da nuvem lida por `estadoDaSessaoNuvem` (auth.getSession): sem token, o
// pedido chega ao PostgREST como `anon`.
let sessaoAtual: { access_token?: string } | null = null;

createClientMock.mockReturnValue({
  auth: {
    getSession: async () => ({ data: { session: sessaoAtual } })
  },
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

const { countCloudAssets, SessaoNuvemAusenteError } = await import('../services/supabaseService');

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  localStorage.setItem('app_database_mode', 'SUPABASE');
  respostaHead = { data: null, count: 0, error: null };
  respostaGet = { data: null, count: null, error: null };
  sessaoAtual = null;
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

  // O log do telemóvel mostrou «42501 permission denied for table assets · dica:
  // GRANT SELECT ON public.assets TO anon». Sem token, a dica está errada: a
  // tabela não abre a `anon` (docs/SESSAO-ANON-42501); o que falta é a sessão.
  const RECUSA_ANON = {
    message: 'permission denied for table assets',
    code: '42501',
    hint: 'Grant the required privileges to the current role with: GRANT SELECT ON public.assets TO anon;'
  };

  it('42501 sem sessão: pede entrada na nuvem e nunca manda abrir a tabela a anon', async () => {
    respostaHead = { data: null, count: null, error: RECUSA_ANON };

    const erro = await countCloudAssets('CICOPAL').then(
      () => null,
      (e: unknown) => e as Error
    );

    expect(erro).toBeInstanceOf(SessaoNuvemAusenteError);
    expect(String(erro?.message)).toMatch(/sem sessão/i);
    expect(String(erro?.message)).not.toMatch(/TO anon/i);
  });

  it('42501 com sessão: a recusa é de privilégio e a dica para anon continua fora', async () => {
    sessaoAtual = { access_token: 'token-valido' };
    respostaHead = { data: null, count: null, error: RECUSA_ANON };

    const erro = await countCloudAssets('CICOPAL').then(
      () => null,
      (e: unknown) => e as Error
    );

    expect(erro).toBeInstanceOf(Error);
    expect(String(erro?.message)).toMatch(/falta o GRANT em assets/i);
    expect(String(erro?.message)).not.toMatch(/TO anon/i);
  });
});
