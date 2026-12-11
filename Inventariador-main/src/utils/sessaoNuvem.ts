/**
 * «O ENVIO CHEGOU COMO `anon`» — 42501 com o utilizador autenticado na app
 * ============================================================================
 * O app tem sessões que NÃO têm token do Supabase. Os ecrãs de login aceitam a
 * credencial local (Dexie, «Barreira Local», biometria) e regressam ANTES do
 * `signInWithPassword` — a sessão fica com a marca APP (`markAppManagedSession`)
 * e sem token. É o desenho offline-first, e está certo para trabalhar sem rede;
 * o que não pode acontecer é esse estado continuar a enviar para a nuvem.
 *
 * O portão do envio (`canPushToCloud`) só olha para o aparelho, para o modo de
 * base e para a blindagem — nunca para a sessão. Sem token, o supabase-js envia
 * apenas a `apikey` e o PostgREST resolve o pedido com o papel `anon`.
 * Depois do endurecimento de RLS (assets só para `authenticated`), esse pedido
 * recebe `42501 permission denied for table assets` — a mensagem que o cartão
 * mostrava como se fosse falta de GRANT na nuvem.
 *
 * Aqui vive a leitura dessa recusa: `estadoDaSessaoNuvem` (em
 * `services/supabaseService`) diz se há sessão e `mensagemDeRecusa42501`
 * transforma o código no que o operador precisa de fazer — entrar de novo com a
 * senha da nuvem, e não abrir a tabela a `anon` outra vez.
 */

/**
 * `autenticada` — há um access token (o pedido chegou como `authenticated`);
 * `ausente` — não há sessão (o pedido chegou como `anon`);
 * `indeterminado` — não foi possível perguntar (cliente stub, tempo esgotado).
 */
export type EstadoSessaoNuvem = 'autenticada' | 'ausente' | 'indeterminado';

/** Limite do motivo curto guardado no registo (`utils/syncFalha`). */
export const MOTIVO_CURTO_MAX = 90;

/**
 * FLAGS DE AUTENTICAÇÃO DO CLIENTE — INDEPENDENTES DO MODO DE BASE
 * ============================================================================
 * O token da nuvem tem de sobreviver a fechar a app e a instalar/atualizar o
 * APK. Estas flags já derivaram de `getDatabaseMode()` no momento em que o
 * módulo `supabaseService` era avaliado: quem arrancava a app em BASE LOCAL
 * criava o cliente com `persistSession: false` e `autoRefreshToken: false`.
 * Nesse processo, a entrada com a senha da nuvem (feita ao mudar para BASE
 * OFICIAL) ficava só em memória — o arranque seguinte já não tinha token, o
 * pedido chegava como `anon` e `assets` respondia 42501. O token também
 * expirava ao fim de ~1 h sem refresh, dentro da mesma sessão.
 *
 * O modo de base decide para onde vão os DADOS (`canPushToCloud`), não se existe
 * sessão: o cliente de autenticação é o mesmo nos dois modos. Só um build SEM
 * credenciais (não há nuvem a que pedir token) desliga as três.
 */
export const flagsDeAuthDoCliente = (opcoes: {
  temCredenciaisDoBuild: boolean;
}): { persistSession: boolean; autoRefreshToken: boolean; detectSessionInUrl: boolean } => ({
  persistSession: opcoes.temCredenciaisDoBuild,
  autoRefreshToken: opcoes.temCredenciaisDoBuild,
  detectSessionInUrl: opcoes.temCredenciaisDoBuild
});

/**
 * Chave onde o supabase-js guarda a sessão (`sb-<ref>-auth-token`). É a única
 * prova, no `localStorage`, de que o token sobreviveu ao arranque.
 */
export const ehChaveDeSessaoSupabase = (chave: string): boolean => {
  const nome = String(chave ?? '');
  return nome.startsWith('sb-') && nome.includes('auth-token');
};

/**
 * Limpeza de caches que NÃO desloga da nuvem.
 *
 * Os failsafes de arranque/decifra faziam `localStorage.clear()`: a base e o
 * resto do estado saíam, mas com eles ia o `sb-<ref>-auth-token` — e o operador
 * voltava a enviar como `anon` logo a seguir a uma atualização que correu mal.
 * Uma purga de cache apaga tudo excepto a sessão da nuvem; sair da conta
 * continua a ser `signOut()` (que a apaga de propósito).
 *
 * Devolve as chaves preservadas (útil para o registo).
 */
export function limparLocalStoragePreservandoSessaoNuvem(
  storage: Pick<Storage, 'key' | 'length' | 'removeItem'> | null = null
): string[] {
  const alvo =
    storage ?? (typeof localStorage !== 'undefined' ? localStorage : null);
  if (!alvo) return [];

  const preservadas: string[] = [];
  try {
    const chaves: string[] = [];
    for (let i = 0; i < alvo.length; i++) {
      const chave = alvo.key(i);
      if (chave) chaves.push(chave);
    }
    for (const chave of chaves) {
      if (ehChaveDeSessaoSupabase(chave)) preservadas.push(chave);
      else alvo.removeItem(chave);
    }
  } catch {
    /* storage indisponível: a purga fica incompleta, mas não rebenta */
  }
  return preservadas;
}

/**
 * A ação que resolve o 42501 de sessão ausente. É a mesma no aviso da barra de
 * sincronização e no `SessaoNuvemAusenteError`: sair e entrar com a credencial
 * da nuvem — nunca abrir a tabela a `anon`.
 */
export const MENSAGEM_SESSAO_AUSENTE =
  'Sem sessão da nuvem neste aparelho — saia e entre com e-mail e senha para enviar.';

/**
 * O login do app tem de abrir também a sessão do Supabase?
 *
 * Sim sempre que o build tem credenciais da nuvem e há rede — em QUALQUER modo
 * de base. O operador escreve e-mail e senha no login; essa é a única entrada
 * que o app tem, e é dela que sai o token do envio automático.
 *
 * Em Base Local a sessão fica marcada como gerida pelo app (`markAppManagedSession`)
 * para o evento `SIGNED_IN` não trocar o modo nem disparar um pull: a base
 * continua hermética e nada sobe (`canPushToCloud` fecha o portão). O token
 * fica guardado para quando o modo passar a Base Oficial.
 */
export const deveAbrirSessaoNuvemNoLogin = (opcoes: {
  temCredenciaisDoBuild: boolean;
  online: boolean;
}): boolean => opcoes.temCredenciaisDoBuild && opcoes.online;

/**
 * `true` quando a sessão é a do APARELHO (anónima, sem e-mail).
 *
 * O sync abre esta sessão sozinho (`garantirSessaoDoAparelho`) e ela vive no
 * cliente partilhado. O login da app não pode ser trocado por ela: um evento
 * `SIGNED_IN` de uma sessão sem e-mail não é um operador a entrar.
 */
export const ehSessaoDeAparelho = (
  session: { user?: { email?: string | null } | null } | null | undefined
): boolean => Boolean(session?.user) && !String(session?.user?.email ?? '').trim();

/**
 * Classificação pura da sessão: o que interessa ao diagnóstico é existir um
 * access token. Um objecto de sessão sem token não autentica nada.
 */
export const classificarSessao = (
  session: { access_token?: string | null } | null | undefined
): EstadoSessaoNuvem => (session?.access_token ? 'autenticada' : 'ausente');

/**
 * Texto do carimbo para um `42501`, conforme o papel com que o pedido chegou.
 *
 * O Postgres usa o MESMO código para duas coisas diferentes:
 *  - «permission denied for table assets» → falta de privilégio de tabela para
 *    o papel do pedido (`anon` quando não há sessão);
 *  - «new row violates row-level security policy» → a política recusou a linha
 *    (há sessão, mas o contrato/perfil não alcança aquela linha).
 * O motivo antigo juntava as duas e mandava o operador abrir a tabela a `anon`.
 *
 * `original` é a mensagem do PostgREST e vai no fim do detalhe (a trilha guarda
 * o texto completo; o selo do cartão corta aos 90 caracteres).
 */
export const mensagemDeRecusa42501 = (
  estado: EstadoSessaoNuvem,
  original?: string | null
): string => {
  const texto = String(original ?? '').trim();

  // A política recusou a linha: o problema é de dados/contrato, não de papel.
  // O «row-level security» fica no texto (é o que distingue o erro na trilha e
  // no cartão); só a leitura muda conforme haja ou não sessão.
  if (/row-level security/i.test(texto)) {
    return estado === 'ausente'
      ? 'Erro Supabase: [42501] RLS sem sessão — entre de novo · row-level security'
      : 'Erro Supabase: [42501] política de RLS recusou a linha · row-level security';
  }

  const detalhe = texto ? ` · ${texto}` : '';

  if (estado === 'ausente') {
    return `Erro Supabase: [42501] pedido chegou como anon (sem sessão) — entre de novo${detalhe}`;
  }
  if (estado === 'autenticada') {
    return `Erro Supabase: [42501] sessão válida — falta o GRANT em assets${detalhe}`;
  }
  return `Erro Supabase: [42501] recusa de privilégio — confirme a sessão da nuvem${detalhe}`;
};

/**
 * `true` quando o motivo já explica o papel do pedido — o cartão não volta a
 * ler «permission denied» como se fosse só uma permissão em falta na nuvem.
 */
export const explicaPapelAnon = (motivo: string): boolean =>
  /pedido chegou como anon|RLS sem sessão/i.test(String(motivo ?? ''));

/** Texto curto do cartão e do aviso quando o envio aguarda uma sessão. */
export const MENSAGEM_ESPERA_SESSAO =
  'À espera de sessão — entre com e-mail e senha para enviar.';

/**
 * O MOTIVO É FALTA DE SESSÃO, NÃO UMA RECUSA DE DADOS
 * ============================================================================
 * Sem token do Supabase o pedido chega como `anon` e o PostgREST responde
 * 42501 — não é a política a recusar a linha nem o registo a estar errado: é o
 * aparelho que ainda não tem sessão. Esses registos continuam pendentes (nada
 * se perdeu) e o cartão deve dizê-lo assim, em vez de pintar uma «Falha de
 * envio» que sugere dados recusados. O motivo guardado por ciclos anteriores é
 * reconhecido aqui para o selo antigo também passar a ler-se como espera.
 */
export const pareceFaltaDeSessao = (motivo: string | null | undefined): boolean =>
  /sem sessão|chegou como anon|rls sem sessão/i.test(String(motivo ?? ''));
