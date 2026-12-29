// @vitest-environment jsdom
// ============================================================================
// arranqueSessaoRegra.test.ts — a regra única do arranque, provada de ponta a
// ponta nas decisões que o `App` usa.
//
// A regra:
//   1. um perfil da nuvem guardado no aparelho FICA, para o app abrir sem rede
//      (modo avião) e o operador continuar a trabalhar;
//   2. quando a nuvem responde e já não há token (sessão revogada), o perfil é
//      purgado e o arranque volta ao LOGIN;
//   3. uma cópia guardada fora do prazo de 7 dias não reabre sessão nenhuma,
//      mesmo sem rede.
//
// O arranque corre `InitializeBootPipeline()` e, a seguir, a verificação da
// nuvem `manterSessaoDoAparelhoSemNuvem()` — os mesmos dois passos do `App`.
// A sondagem à nuvem é injetada: o teste não vai à rede.
// ============================================================================
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { InitializeBootPipeline } from '../App';
import {
  manterSessaoDoAparelhoSemNuvem,
  writePersistedSession,
  PERSISTED_SESSION_TTL_MS
} from '../utils/sessionPersistence';

const CLOUD_AUDITOR = {
  username: 'auditor',
  email: 'auditor@example.com',
  name: 'Auditor',
  role: 'AUDITOR',
  tenantid: 'CICOPAL',
  filial: '010101 CICOPAL GO'
};

const cache = (): { email?: string } =>
  JSON.parse(sessionStorage.getItem('app_current_user') || '{}');

const historico = (): string[] => {
  const raw = localStorage.getItem('gbr_kardek_history');
  return raw ? (JSON.parse(raw) as string[]) : [];
};

/**
 * Um arranque do app: repõe o que está no aparelho, decide a tela e depois
 * verifica a sessão na nuvem, como o `App` faz.
 */
const arrancar = async (opcoes: { nuvemResponde: boolean; perfil?: boolean }) => {
  if (opcoes.perfil) {
    sessionStorage.setItem('app_current_user', JSON.stringify(CLOUD_AUDITOR));
  }
  InitializeBootPipeline();
  const telaDepoisDoBoot = historico();

  // Verificação da nuvem: só com resposta HTTP a sessão pode ser purgada.
  const { manter } = await manterSessaoDoAparelhoSemNuvem(undefined, {
    sondarNuvem: async () => opcoes.nuvemResponde
  });

  return { manter, telaDepoisDoBoot };
};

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
  sessionStorage.clear();
  localStorage.clear();
});

describe('arranque: perfil no aparelho, rede, revogação e prazo', () => {
  it('sem rede, mantém o perfil da nuvem e abre no contrato de trabalho', async () => {
    const { manter, telaDepoisDoBoot } = await arrancar({ nuvemResponde: false, perfil: true });

    expect(manter).toBe(true);
    expect(cache().email).toBe('auditor@example.com');
    // O arranque não manda o operador para o login: a rota fica para a tela
    // seguinte (contrato de trabalho), não é reescrita como LOGIN.
    expect(telaDepoisDoBoot).not.toEqual(['LOGIN']);
  });

  it('com rede e sessão revogada, purga o perfil e o arranque seguinte volta ao LOGIN', async () => {
    const { manter } = await arrancar({ nuvemResponde: true, perfil: true });

    expect(manter).toBe(false);
    expect(sessionStorage.getItem('app_current_user')).toBeNull();

    // O operador reabre o app: sem perfil no aparelho, o arranque é o login.
    InitializeBootPipeline();
    expect(historico()).toEqual(['LOGIN']);
  });

  it('a cópia guardada há mais de 7 dias não reabre sessão, mesmo sem rede', async () => {
    writePersistedSession(CLOUD_AUDITOR as never, Date.now() - PERSISTED_SESSION_TTL_MS - 1000);

    InitializeBootPipeline();

    expect(sessionStorage.getItem('app_current_user')).toBeNull();
    expect(historico()).toEqual(['LOGIN']);
  });

  it('a cópia guardada dentro do prazo reabre a sessão sem rede', async () => {
    writePersistedSession(CLOUD_AUDITOR as never, Date.now() - 60_000);

    InitializeBootPipeline();
    const { manter } = await manterSessaoDoAparelhoSemNuvem(undefined, {
      sondarNuvem: async () => false
    });

    expect(manter).toBe(true);
    expect(cache().email).toBe('auditor@example.com');
    expect(historico()).not.toEqual(['LOGIN']);
  });
});
