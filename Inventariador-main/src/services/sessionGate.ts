/**
 * PORTÃO DE SESSÃO DAS FILAS DE FOTOS E CAMPANHAS
 * ============================================================================
 * `processDataSyncQueue` já exigia token do Supabase antes de enviar. As filas
 * de fotos e de campanhas só consultavam `canPushToCloud()` (modo de base e
 * blindagem) e seguiam com a sessão ausente:
 *
 *  - fotos: cada upload chegava como `anon`, o Storage respondia 42501 e a
 *    tentativa contava. À terceira o item era expurgado — a foto perdia-se;
 *  - campanhas: o DELETE/UPDATE falhava dentro do `try` do item e ficava só no
 *    log, sem aviso ao operador.
 *
 * Este portão é a única entrada de sessão das duas filas. Sem sessão lança
 * `SessaoNuvemAusenteError` (o mesmo portão do envio de ativos, que já dispara
 * o aviso «sem sessão · entrar»), e a fila para antes de tocar na nuvem.
 */
import { garantirSessaoNuvemParaEnvio } from './supabaseService';

/**
 * Devolve quando há sessão de nuvem para enviar. Lança
 * `SessaoNuvemAusenteError` quando o pedido iria chegar como `anon`.
 * `indeterminado` (cliente stub) deixa passar, como no portão dos ativos.
 */
export const exigirSessaoParaUpload = async (): Promise<void> => {
  await garantirSessaoNuvemParaEnvio();
};
