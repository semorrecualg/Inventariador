// ============================================================================
// sessionPersistence.ts — a sessão sobrevive a FECHAR o separador.
//
// O login do app vive em `sessionStorage` (`app_current_user`), que morre com o
// separador. Aqui fica uma cópia em `localStorage` com prazo, reposta no arranque
// — e apagada em qualquer logout explícito. É o suficiente para «fechar e
// reabrir o app» sem voltar ao ecrã de entrada.
//
// Só o PERFIL é guardado (email, papel, contrato, filial) — nunca senha nem
// token. O perfil já vivia no aparelho em `app_users`; isto não acrescenta
// segredos, só evita que o utilizador tenha de repetir o login a cada sessão.
// ============================================================================
import { ADMIN_EMAIL, isAppManagedSession, isLocalSessionProfile } from './authUtils';
import { falhaDeRede, sondarNuvem } from './redeNuvem';
import { stripUserSecrets } from './passwordHash';
import { AppScreen } from '../types';
import type { User } from '../types';
import { historicoDeAncoragem } from './navegacaoHash';

/**
 * Fim da verificação da nuvem no arranque: a sessão do aparelho fica ou é
 * purgada?
 *
 * `sessaoLidaAntesDoAwait` é o que o boot leu ANTES de esperar pelo
 * `getSession()`. Essa verificação pode terminar DEPOIS de um login local
 * (SQLite a inicializar, rede lenta): o cache já tem então um perfil novo.
 * Reler o cache aqui é o que impede apagar um login recém-concluído e deixar o
 * contrato sem utilizador (ecrã em branco).
 *
 * Purga (remove `app_current_user`) só quando não há sessão local: um perfil da
 * nuvem sem token válido é fantasma. `falhaDeRede` preserva o comportamento do
 * ramo de erro — sem nuvem, a sessão lida mantém-se.
 */
export function resolveSessionAfterCloudCheck(
  sessaoLidaAntesDoAwait: string | null,
  opcoes: { adminEmail?: string; falhaDeRede?: boolean } = {}
): { manter: boolean; sessao: string | null } {
  const adminEmail = opcoes.adminEmail ?? ADMIN_EMAIL;

  let sessao = sessaoLidaAntesDoAwait;
  try {
    sessao = sessionStorage.getItem(SESSION_CACHE_KEY) || sessaoLidaAntesDoAwait;
  } catch {
    /* storage indisponível: vale o que o boot leu */
  }

  let isLocal = isAppManagedSession();
  if (sessao) {
    try {
      if (isLocalSessionProfile(JSON.parse(sessao), adminEmail)) isLocal = true;
    } catch {
      /* perfil ilegível não vale como sessão */
    }
  }

  if (!isLocal && !opcoes.falhaDeRede) {
    try {
      sessionStorage.removeItem(SESSION_CACHE_KEY);
    } catch {
      /* nada a purgar */
    }
    return { manter: false, sessao };
  }

  return { manter: true, sessao };
}

/**
 * A sessão do aparelho fica ou é purgada quando a nuvem não respondeu?
 *
 * É a decisão única dos três pontos que antes expulsavam o operador para o
 * login: o arranque, a falha da verificação da nuvem e os eventos de
 * autenticação. `navigator.onLine` sozinho não serve — Wi-Fi sem internet
 * deixa-o a `true` e o pedido ao Supabase falha com `Failed to fetch`. Por
 * isso, sem erro de canal, há uma sondagem curta à nuvem: só com resposta
 * HTTP a sessão é purgada (token revogado a sério). Sem resposta, fica.
 *
 * Sondar tem alternativa injectável (`sondarNuvem`) para os testes não irem à
 * rede.
 */
export async function manterSessaoDoAparelhoSemNuvem(
  erro?: unknown,
  opcoes: { adminEmail?: string; sondarNuvem?: () => Promise<boolean> } = {}
): Promise<{ manter: boolean; sessao: string | null }> {
  let sessao: string | null = null;
  try {
    sessao = sessionStorage.getItem(SESSION_CACHE_KEY);
  } catch {
    return { manter: false, sessao: null };
  }
  // Sem sessão guardada não há nada a proteger: o login resolve.
  if (!sessao) return { manter: false, sessao: null };

  // O erro de canal já prova a falha: sem ele, a sondagem decide. Só com
  // resposta HTTP da nuvem é que a sessão pode ser purgada.
  const sondar = opcoes.sondarNuvem ?? sondarNuvem;
  const haNuvem = !falhaDeRede(erro) && (await sondar());
  return resolveSessionAfterCloudCheck(sessao, {
    adminEmail: opcoes.adminEmail,
    falhaDeRede: !haNuvem
  });
}

/**
 * Evento de autenticação com a nuvem sem resposta: manter a sessão do aparelho?
 *
 * `SIGNED_OUT` explícito é uma saída pedida (botão «Sair») e nunca retém — num
 * sítio sem cobertura o operador tem de conseguir sair. Sem sessão guardada
 * não há o que reter nem que sondar.
 */
export async function reterSessaoNoEventoDeAuth(
  evento: string | null | undefined,
  opcoes: { temSessaoGuardada: boolean; sondarNuvem?: () => Promise<boolean> }
): Promise<boolean> {
  if (!opcoes.temSessaoGuardada || evento === 'SIGNED_OUT') return false;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  const sondar = opcoes.sondarNuvem ?? sondarNuvem;
  return !(await sondar());
}

export const PERSISTED_SESSION_KEY = 'gbr_persisted_session';

/** Prazo da sessão guardada: 7 dias. Depois disto volta a pedir login. */
export const PERSISTED_SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const SESSION_CACHE_KEY = 'app_current_user';
const SESSION_ORIGIN_KEY = 'gbr_session_origin';

interface PersistedSession {
  user: User;
  savedAt: number;
}

/**
 * Guarda o perfil para o próximo arranque — o do MODO AVIÃO.
 *
 * Qualquer login concluído (credencial local ou nuvem) fica guardado: o
 * operador tem de poder fechar e reabrir o app sem rede e continuar a
 * trabalhar. O token do Supabase, quando existe, continua a ser a prova para
 * o envio; sem ele a sessão serve a base local. DEMO nunca é guardado
 * («experimentar grátis» não reabre sozinho).
 */
export function writePersistedSession(user: User | null | undefined, now: number = Date.now()): void {
  if (!user || typeof user.email !== 'string' || !user.email.trim()) return;
  if (String(user.role || '').toUpperCase() === 'DEMO') return;
  try {
    // O perfil nunca leva senha: a cópia persistida é lida como credencial.
    localStorage.setItem(
      PERSISTED_SESSION_KEY,
      JSON.stringify({ user: stripUserSecrets(user), savedAt: now })
    );
  } catch {
    /* sem cota: a sessão do separador continua a valer */
  }
}

/**
 * Lê o perfil guardado. Descarta lixo, carimbo no futuro, mais velho que o
 * prazo e registos sem email.
 */
export function readPersistedSession(
  now: number = Date.now(),
  ttl: number = PERSISTED_SESSION_TTL_MS
): User | null {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(PERSISTED_SESSION_KEY);
  } catch {
    return null;
  }
  if (!raw) return null;

  let parsed: Partial<PersistedSession> | null = null;
  try {
    parsed = JSON.parse(raw) as Partial<PersistedSession> | null;
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object') return null;
  if (typeof parsed.savedAt !== 'number' || !Number.isFinite(parsed.savedAt)) return null;

  const idade = now - parsed.savedAt;
  if (idade < 0 || idade > ttl) return null;

  const user = parsed.user as User | undefined;
  if (!user || typeof user.email !== 'string' || !user.email.trim()) return null;
  // Cópias antigas podem ter `password` em claro: sai já sem ela.
  return stripUserSecrets(user) as User;
}

/**
 * Repõe a sessão guardada no cache do separador — é o que o resto do `App` lê
 * no arranque (`app_current_user` + marca `APP`, para não ser tratada como
 * fantasma da nuvem).
 */
export function restorePersistedSession(
  now: number = Date.now(),
  ttl: number = PERSISTED_SESSION_TTL_MS
): User | null {
  // Repor a sessão passa por aqui: a cópia que estiver no disco fica limpa
  // antes de ser usada.
  sanitizePersistedSession();
  const user = readPersistedSession(now, ttl);
  // Qualquer perfil guardado veio de um login concluído: vale como sessão do
  // aparelho. A marca APP abaixo é o que impede a checagem da nuvem de o
  // tratar como fantasma enquanto não houver rede.
  if (!user || !user.email) return null;

  try {
    sessionStorage.setItem(SESSION_CACHE_KEY, JSON.stringify(user));
    sessionStorage.setItem(SESSION_ORIGIN_KEY, 'APP');
    if (user.tenantid) sessionStorage.setItem('tenantid', user.tenantid);
    if (user.filial) {
      sessionStorage.setItem('filial', user.filial);
      sessionStorage.setItem('selectedUnit', user.filial);
    }
  } catch {
    /* sem sessionStorage a sessão não pode ser reposta */
  }
  return user;
}

/**
 * `true` quando o cache do separador tem um perfil de sessão local válido
 * (incluindo um reposto a partir da cópia persistida). Usado pelos pontos de
 * boot para não ancorarem no login nem limparem uma sessão legítima.
 */
export function hasLocalSessionInCache(): boolean {
  try {
    const guardado = sessionStorage.getItem(SESSION_CACHE_KEY);
    if (!guardado || guardado === 'null') return false;
    const perfil = JSON.parse(guardado) as { email?: unknown };
    return typeof perfil?.email === 'string' && !!perfil.email.trim();
  } catch {
    return false;
  }
}

/**
 * Regra de arranque do ecrã inicial: com sessão local no cache começa no
 * CONTRATO DE TRABALHO; sem sessão, no login. É esta decisão que impede um
 * separador novo de parar no ecrã de entrada.
 */
export function resolveInitialScreenHistory(): AppScreen[] {
  if (!hasLocalSessionInCache()) return [AppScreen.LOGIN];
  // Com sessão, a URL manda quando pede uma tela: é isto que faz um F5 em
  // `#/audit-logs` abrir a trilha em vez de voltar sempre ao contrato.
  return historicoDeAncoragem(AppScreen.WORK_CONTEXT_SELECTION);
}

/**
 * Limpa a senha antiga do cache de sessão do separador (`app_current_user`).
 * Versões anteriores gravavam o perfil inteiro, com `password` em texto, e esse
 * valor sobrevive ao login até alguém o reescrever. Devolve `true` se limpou.
 */
export function sanitizeSessionUserCache(): boolean {
  try {
    const raw = sessionStorage.getItem(SESSION_CACHE_KEY);
    if (!raw || raw === 'null') return false;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || !('password' in (parsed as Record<string, unknown>))) {
      return false;
    }
    sessionStorage.setItem(SESSION_CACHE_KEY, JSON.stringify(stripUserSecrets(parsed as User)));
    return true;
  } catch {
    return false;
  }
}

/**
 * Limpa e REGRAVA a cópia persistida sem a senha.
 *
 * `readPersistedSession` já devolve o perfil limpo, mas o valor antigo — com
 * `password` em texto — continuava no disco até alguém gravar por cima: um
 * backup do telemóvel lia-o. Aqui a entrada é reescrita no lugar, mantendo o
 * `savedAt` (o prazo da sessão não muda). Devolve `true` se reescreveu.
 */
export function sanitizePersistedSession(): boolean {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(PERSISTED_SESSION_KEY);
  } catch {
    return false;
  }
  if (!raw) return false;

  let parsed: Partial<PersistedSession> | null = null;
  try {
    parsed = JSON.parse(raw) as Partial<PersistedSession> | null;
  } catch {
    return false;
  }
  if (!parsed || typeof parsed !== 'object') return false;

  const user = parsed.user as User | undefined;
  if (!user || typeof user !== 'object' || !('password' in user)) return false;

  try {
    localStorage.setItem(
      PERSISTED_SESSION_KEY,
      JSON.stringify({ ...parsed, user: stripUserSecrets(user) })
    );
    return true;
  } catch {
    return false;
  }
}

/** Logout explícito: o próximo arranque tem de pedir credenciais. */
export function clearPersistedSession(): void {
  try {
    localStorage.removeItem(PERSISTED_SESSION_KEY);
  } catch {
    /* nada a limpar */
  }
}
