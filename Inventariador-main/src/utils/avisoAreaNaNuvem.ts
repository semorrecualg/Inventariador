/**
 * AVISO VISÍVEL — A ÁREA NÃO SUBIU PARA A NUVEM
 * ============================================================================
 * Quando `area_id` ainda não existe na tabela `assets`, o envio retira a coluna
 * do lote e o ativo sobe sem a área (ver `scripts/assets-area-id.sql`). O recuo
 * está certo — o ativo não pode perder-se por causa de uma coluna —, mas o
 * operador ficava a acreditar que a área tinha sido gravada na nuvem.
 *
 * O aviso viaja pelo mesmo caminho dos outros bloqueios de envio
 * (`gbr_cloud_push_blocked` e `gbr_base_generation_blocked`): um evento global
 * que a barra do App escuta. O sinal fica também no `localStorage`, porque o
 * envio corre em segundo plano e o aviso tem de sobreviver à mudança de ecrã e
 * a um reinício do App.
 */

/** Texto do aviso. Uma frase diz o que aconteceu e o que resolve. */
export const AVISO_AREA_NAO_SUBIU =
  'Os ativos subiram sem a área. Peça ao responsável para executar scripts/assets-area-id.sql na base.';

export const EVENTO_AREA_NAO_SINCRONIZOU = 'gbr_area_nao_sincronizou';

/** Marca local: um envio já retirou `area_id` do lote. */
const CHAVE_AVISO = 'gbr_area_nao_subiu';

/** `true` quando um envio já retirou `area_id` do lote. */
export const lerAvisoAreaNaNuvem = (): boolean => {
  if (typeof localStorage === 'undefined') return false;
  return localStorage.getItem(CHAVE_AVISO) === '1';
};

/** O aviso foi lido e fechado (ou a coluna passou a existir). */
export const limparAvisoAreaNaNuvem = (): void => {
  if (typeof localStorage === 'undefined') return;
  localStorage.removeItem(CHAVE_AVISO);
};

/**
 * Chamado pelo envio quando a nuvem recusa uma coluna do payload.
 *
 * Só a área levanta aviso. As outras colunas ausentes (`conferido`,
 * `gps_lat`/`gps_lng`, `origem_conferencia`) já têm o seu recuo e não mudam o
 * que o operador lê no inventário; avisar por todas enchia o ecrã de ruído.
 *
 * Devolve `true` quando a coluna retirada foi `area_id`.
 */
export const avisarColunaEmFalta = (coluna: string): boolean => {
  if (String(coluna || '').trim() !== 'area_id') return false;
  if (typeof localStorage !== 'undefined') localStorage.setItem(CHAVE_AVISO, '1');
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(EVENTO_AREA_NAO_SINCRONIZOU));
  }
  return true;
};
