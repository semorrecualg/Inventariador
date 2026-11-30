// @vitest-environment jsdom
// ============================================================================
// erroNuvemVisivel.test.ts — as leituras da nuvem dizem o código real.
//
// `countCloudAssets` (placar do Gestor) e `downloadBaseToLocal` engoliam o
// motivo com `error.message || 'Erro de esquema.'`. Uma resposta 42501 tem de
// chegar ao operador com `[42501]`; uma resposta sem campos, como «resposta sem
// código nem mensagem», e nunca como um diagnóstico inventado.
// ============================================================================
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import type * as SupabaseService from '../services/supabaseService';

vi.stubEnv('VITE_SUPABASE_URL', 'https://fake.supabase.co');
vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'fake-anon-key');

type Resposta = {
  count?: number | null;
  data?: unknown[] | null;
  error?: unknown;
};

let countCloudAssets: typeof SupabaseService.countCloudAssets;
let downloadBaseToLocal: typeof SupabaseService.downloadBaseToLocal;
let supabaseStub: { from: (table: string) => unknown; auth: { getSession: () => Promise<unknown> } };

/**
 * Builder mínimo do PostgREST: `from(...).select(...).eq(...)` é awaited e a
 * sonda GET do HEAD sem corpo chama `.limit(1)` no mesmo builder.
 */
function stubResposta(resposta: Resposta) {
  const consulta = Object.assign(Promise.resolve(resposta), {
    limit: vi.fn(async () => resposta)
  });
  const builder = {
    select: vi.fn(() => ({ eq: vi.fn(() => consulta) }))
  };
  return vi.spyOn(supabaseStub, 'from').mockImplementation(() => builder);
}

/**
 * Chama a leitura UMA vez e devolve a mensagem do erro lançado.
 *
 * Chamar a função duas vezes (uma por asserção) fazia dois pedidos à nuvem e
 * podia esconder uma diferença entre a primeira e a segunda resposta; com a
 * mensagem guardada, o que se afirma é exactamente o que a chamada devolveu.
 */
async function mensagemDoErro(chamada: () => Promise<unknown>): Promise<string> {
  try {
    await chamada();
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
  throw new Error('a chamada deveria ter falhado, mas resolveu');
}

describe('erros da nuvem visíveis nas leituras', () => {
  beforeAll(async () => {
    const mod = await import('../services/supabaseService');
    countCloudAssets = mod.countCloudAssets;
    downloadBaseToLocal = mod.downloadBaseToLocal;
    supabaseStub = mod.supabase as unknown as {
      from: (table: string) => unknown;
      auth: { getSession: () => Promise<unknown> };
    };
  });

  beforeEach(() => {
    Object.defineProperty(window.navigator, 'onLine', { configurable: true, value: true });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('contagem da base: 42501 chega com código, detalhe e dica', async () => {
    // Com sessão da nuvem, um 42501 é recusa de privilégio e o código, o
    // detalhe e a dica continuam a chegar ao operador. Sem sessão, o pedido
    // chegou como `anon` e o Gestor pede a entrada (ver sessaoNuvem.test.ts).
    vi.spyOn(supabaseStub.auth, 'getSession').mockResolvedValue({
      data: { session: { access_token: 'token-valido' } }
    });
    stubResposta({
      count: null,
      error: {
        code: '42501',
        message: 'permission denied for table assets',
        details: 'role anon',
        hint: 'entrar com e-mail e senha'
      }
    });

    const mensagem = await mensagemDoErro(() => countCloudAssets('CICOPAL'));

    expect(mensagem).toMatch(
      /\[42501\] permission denied for table assets · detalhe: role anon · dica: entrar com e-mail e senha/
    );
    expect(mensagem).not.toMatch(/Erro de esquema/);
  });

  it('contagem da base: resposta sem campos não vira «Erro de esquema.»', async () => {
    stubResposta({ count: null, error: {} });

    const mensagem = await mensagemDoErro(() => countCloudAssets('CICOPAL'));

    expect(mensagem).toMatch(/resposta sem código nem mensagem do servidor/);
    expect(mensagem).not.toMatch(/Erro de esquema/);
  });

  it('contagem da base: falha de rede conserva a mensagem original', async () => {
    stubResposta({ count: null, error: new TypeError('Failed to fetch') });

    const mensagem = await mensagemDoErro(() => countCloudAssets('CICOPAL'));

    expect(mensagem).toMatch(/TypeError: Failed to fetch/);
  });

  it('download da base: tabela ausente chega com o código do PostgREST', async () => {
    stubResposta({
      count: null,
      error: {
        code: 'PGRST205',
        message: "Could not find the table 'public.assets' in the schema cache"
      }
    });

    const mensagem = await mensagemDoErro(() => downloadBaseToLocal('CICOPAL'));

    expect(mensagem).toMatch(/\[PGRST205\] Could not find the table 'public\.assets'/);
    expect(mensagem).not.toMatch(/Erro de esquema/);
  });
});
