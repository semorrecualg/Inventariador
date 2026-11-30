// @vitest-environment jsdom
/**
 * O TOKEN DA NUVEM SOBREVIVE AO MODO E À LIMPEZA DE CACHE
 * ============================================================================
 * Sintoma no APK: depois de instalar/atualizar, o Gestor lia a base da nuvem
 * como `anon` (42501). A causa estava nas flags do cliente Supabase, avaliadas
 * no import com `getDatabaseMode()`: arrancar em BASE LOCAL criava o cliente com
 * `persistSession: false` / `autoRefreshToken: false`, a entrada com a senha da
 * nuvem ficava só em memória e o arranque seguinte já não tinha token.
 *
 * Estes testes fixam as duas regras que impedem a recaída:
 *  1. as flags de autenticação não olham para o modo de base;
 *  2. uma purga de cache apaga tudo menos a sessão da nuvem.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import {
  ehChaveDeSessaoSupabase,
  flagsDeAuthDoCliente,
  limparLocalStoragePreservandoSessaoNuvem
} from '../utils/sessaoNuvem';

const CHAVE_SESSAO = 'sb-mpulmonxbcpqjxouzvuc-auth-token';

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

describe('flagsDeAuthDoCliente — o modo de base não decide a sessão', () => {
  it('com credenciais no build persiste e renova o token mesmo em BASE LOCAL', () => {
    localStorage.setItem('app_database_mode', 'INTERNAL');

    expect(flagsDeAuthDoCliente({ temCredenciaisDoBuild: true })).toEqual({
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true
    });
  });

  it('sem credenciais no build não há nuvem: as três ficam desligadas', () => {
    localStorage.setItem('app_database_mode', 'SUPABASE');

    expect(flagsDeAuthDoCliente({ temCredenciaisDoBuild: false })).toEqual({
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false
    });
  });
});

describe('limparLocalStoragePreservandoSessaoNuvem — purga de cache não desloga', () => {
  it('mantém o token e apaga o resto do estado local', () => {
    localStorage.setItem(CHAVE_SESSAO, JSON.stringify({ access_token: 'abc' }));
    localStorage.setItem('app_current_user', '{"email":"a@b.c"}');
    localStorage.setItem('app_database_mode', 'SUPABASE');

    const preservadas = limparLocalStoragePreservandoSessaoNuvem();

    expect(preservadas).toEqual([CHAVE_SESSAO]);
    expect(localStorage.getItem(CHAVE_SESSAO)).toContain('access_token');
    expect(localStorage.getItem('app_current_user')).toBeNull();
    expect(localStorage.getItem('app_database_mode')).toBeNull();
  });

  it('sem chave de sessão apaga tudo (nada a preservar)', () => {
    localStorage.setItem('app_current_user', '{"email":"a@b.c"}');

    expect(limparLocalStoragePreservandoSessaoNuvem()).toEqual([]);
    expect(localStorage.getItem('app_current_user')).toBeNull();
  });
});

describe('ehChaveDeSessaoSupabase', () => {
  it('só a chave de auth-token conta como sessão', () => {
    expect(ehChaveDeSessaoSupabase(CHAVE_SESSAO)).toBe(true);
    expect(ehChaveDeSessaoSupabase('sb-mpulmonxbcpqjxouzvuc-theme')).toBe(false);
    expect(ehChaveDeSessaoSupabase('app_current_user')).toBe(false);
  });
});
