// @vitest-environment jsdom
// ============================================================================
// sessaoFalhaDeFetch.test.ts — Wi-Fi sem internet não é rede.
//
// `navigator.onLine` responde «há interface de rede ligada». Num Wi-Fi de hotel
// sem saída (ou dados móveis sem pacote) fica `true` e o pedido ao Supabase
// falha com `TypeError: Failed to fetch`. O arranque acreditava no
// `navigator.onLine`, purgava `app_current_user` e expulsava o operador para um
// login que, sem caminho até à nuvem, não podia concluir — o ciclo do vídeo.
//
// Aqui fixa-se a decisão usada pelo arranque, pela falha do `getSession` e
// pelos eventos de autenticação: `manterSessaoDoAparelhoSemNuvem`.
// ============================================================================
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  manterSessaoDoAparelhoSemNuvem,
  resolveSessionAfterCloudCheck
} from '../utils/sessionPersistence';
import { falhaDeRede, sondarNuvem } from '../utils/redeNuvem';

const CLOUD_AUDITOR = {
  username: 'auditor',
  name: 'Auditor',
  email: 'auditor@example.com',
  role: 'AUDITOR',
  tenantid: 'CICOPAL',
  filial: 'FILIAL A'
};

const guardarSessao = (perfil: Record<string, unknown>) =>
  sessionStorage.setItem('app_current_user', JSON.stringify(perfil));

const cache = (): { email?: string } =>
  JSON.parse(sessionStorage.getItem('app_current_user') || '{}');

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  try {
    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
  } catch {
    /* ambiente sem `onLine` configurável */
  }
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('manterSessaoDoAparelhoSemNuvem — sessão com Wi-Fi sem internet', () => {
  it('mantém o perfil da nuvem quando o pedido falha com «Failed to fetch»', async () => {
    expect(navigator.onLine).toBe(true); // o engano que causava o logout
    guardarSessao(CLOUD_AUDITOR);
    const sondar = vi.fn(async () => true);

    const resultado = await manterSessaoDoAparelhoSemNuvem(
      new TypeError('Failed to fetch'),
      { sondarNuvem: sondar }
    );

    expect(resultado.manter).toBe(true);
    expect(cache().email).toBe('auditor@example.com');
    // O erro de canal já prova a falha: não gasta uma sondagem.
    expect(sondar).not.toHaveBeenCalled();
  });

  it('mantém a sessão quando a nuvem não responde à sondagem (tempo esgotado)', async () => {
    guardarSessao(CLOUD_AUDITOR);

    const resultado = await manterSessaoDoAparelhoSemNuvem(undefined, {
      sondarNuvem: async () => false
    });

    expect(resultado.manter).toBe(true);
    expect(cache().email).toBe('auditor@example.com');
  });

  it('purga a sessão quando a nuvem responde e já não há token (sessão revogada)', async () => {
    guardarSessao(CLOUD_AUDITOR);

    const resultado = await manterSessaoDoAparelhoSemNuvem(undefined, {
      sondarNuvem: async () => true
    });

    expect(resultado.manter).toBe(false);
    expect(sessionStorage.getItem('app_current_user')).toBeNull();
  });

  it('sem sessão guardada não sonda a nuvem nem retém nada', async () => {
    const sondar = vi.fn(async () => false);

    const resultado = await manterSessaoDoAparelhoSemNuvem(new TypeError('Failed to fetch'), {
      sondarNuvem: sondar
    });

    expect(resultado.manter).toBe(false);
    expect(sondar).not.toHaveBeenCalled();
  });
});

describe('falhaDeRede — o que conta como caminho cortado', () => {
  it('reconhece «Failed to fetch» e as variantes do canal', () => {
    expect(falhaDeRede(new TypeError('Failed to fetch'))).toBe(true);
    expect(falhaDeRede({ message: 'fetch failed' })).toBe(true);
    expect(falhaDeRede({ message: 'TypeError: Load failed' })).toBe(true);
  });

  it('não confunde uma recusa da nuvem com falha de rede', () => {
    // 42501 («permission denied») já foi tratado como tráfego por conter «io».
    expect(falhaDeRede({ code: '42501', message: 'permission denied for table assets' })).toBe(false);
    expect(falhaDeRede({ message: 'Invalid login credentials' })).toBe(false);
    expect(falhaDeRede(undefined)).toBe(false);
  });
});

describe('sondarNuvem — prova real de caminho até à nuvem', () => {
  it('devolve false quando o fetch é recusado (sem internet)', async () => {
    vi.stubEnv('VITE_SUPABASE_URL', 'https://exemplo.supabase.co');
    const fetchFalso = vi.fn(async (_url: string) => {
      throw new TypeError('Failed to fetch');
    });
    vi.stubGlobal('fetch', fetchFalso);

    await expect(sondarNuvem(200)).resolves.toBe(false);
    expect(fetchFalso).toHaveBeenCalledTimes(1);
    expect(String(fetchFalso.mock.calls[0][0])).toBe('https://exemplo.supabase.co/auth/v1/health');
  });

  it('devolve true com qualquer resposta HTTP, mesmo um 401', async () => {
    vi.stubEnv('VITE_SUPABASE_URL', 'https://exemplo.supabase.co');
    vi.stubGlobal('fetch', vi.fn(async () => ({ status: 401 })));

    await expect(sondarNuvem(200)).resolves.toBe(true);
  });

  it('devolve false quando a resposta não chega dentro do prazo', async () => {
    vi.stubEnv('VITE_SUPABASE_URL', 'https://exemplo.supabase.co');
    // `fetch` fica pendurado até o `AbortController` cortar.
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (_url: string, init?: { signal?: AbortSignal }) =>
          new Promise((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
          })
      )
    );

    await expect(sondarNuvem(50)).resolves.toBe(false);
  });
});

describe('resolveSessionAfterCloudCheck — a flag de falha de rede continua a valer', () => {
  it('retenção por falha de rede mantém um perfil da nuvem que seria fantasma', () => {
    guardarSessao(CLOUD_AUDITOR);

    const resultado = resolveSessionAfterCloudCheck(sessionStorage.getItem('app_current_user'), {
      falhaDeRede: true
    });

    expect(resultado.manter).toBe(true);
    expect(cache().email).toBe('auditor@example.com');
  });
});
