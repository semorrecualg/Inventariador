// ============================================================================
// redeNuvem.ts — «há internet?» não é o mesmo que `navigator.onLine`.
//
// `navigator.onLine` responde «há uma interface de rede ligada», não «chego ao
// Supabase». Wi-Fi de hotel sem saída, portal por autenticar ou dados móveis
// sem pacote deixam-no a `true` — e o pedido ao Supabase falha com
// `TypeError: Failed to fetch`. O arranque acreditava no `navigator.onLine` e
// apagava a sessão do aparelho: o operador voltava ao login, sem rede para
// entrar.
//
// Aqui ficam as duas provas que o app usa: o erro do pedido (sinal de canal) e
// uma sondagem curta ao endpoint de saúde do Auth. Sem resposta, é sem rede.
// ============================================================================
import { pareceFalhaDeCanal } from './erroNuvem';

/**
 * O erro é falta de caminho até à nuvem (e não uma recusa dela)?
 *
 * Sem erro, vale só o `navigator.onLine`: um `SIGNED_OUT` legítimo não tem
 * erro e não pode ser confundido com falha de rede.
 */
export const falhaDeRede = (erro?: unknown): boolean => {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  if (erro === undefined || erro === null) return false;
  return pareceFalhaDeCanal(erro);
};

/**
 * Sondagem curta à nuvem: `true` só quando houve resposta HTTP, mesmo que seja
 * um erro (401/404 provam que há caminho). Tempo esgotado, DNS falhado ou
 * `fetch` recusado devolvem `false`.
 *
 * Sem `VITE_SUPABASE_URL` configurado não há alvo para sondar: vale o
 * `navigator.onLine`, porque não existe nuvem em uso.
 */
export const sondarNuvem = async (timeoutMs: number = 4000): Promise<boolean> => {
  const base = String((import.meta.env?.VITE_SUPABASE_URL as string | undefined) || '')
    .trim()
    .replace(/\/+$/, '');
  if (!base) return typeof navigator === 'undefined' || navigator.onLine !== false;

  const controlador = typeof AbortController === 'function' ? new AbortController() : null;
  const relogio = controlador ? setTimeout(() => controlador.abort(), timeoutMs) : null;

  try {
    const resposta = await fetch(`${base}/auth/v1/health`, {
      method: 'GET',
      cache: 'no-store',
      signal: controlador?.signal
    });
    return typeof resposta?.status === 'number';
  } catch {
    return false;
  } finally {
    if (relogio) clearTimeout(relogio);
  }
};
