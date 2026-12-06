/**
 * ORIGEM DOS ITENS INVENTARIADOS
 * ============================================================================
 * Um ativo entra no inventário por duas portas principais — a tela de
 * INVENTÁRIO e a CONCILIAÇÃO POR CONTAS — e o mapa precisa de o separar.
 *
 * `_origemTransacao` é a ÚLTIMA transação que gravou o ativo: quem confere no
 * inventário e depois toca no item na conciliação fica com 600, e quem toca
 * outra vez no inventário volta a 200. Serve para o filtro de transação, não
 * para dizer quem conferiu.
 *
 * `_origemConferencia` é carimbada **no momento em que o item passa a
 * conferido** e não é reescrita por edições posteriores. É esta que responde a
 * «de onde veio este inventariado?».
 *
 * Registos antigos não têm o carimbo (o campo passou a ser gravado depois, e a
 * base sincronizada nunca o teve). Para eles a leitura desce para
 * `_origemTransacao` e, sem código nenhum, um conferido conta como INVENTÁRIO
 * — foi o caminho que sempre existiu. Quem entra no mapa só por GPS fica «sem
 * origem», porque não houve conferência nenhuma.
 */
import { TransactionOrigin } from '../types';
import { isConferido, type CamposDeConferencia } from './conferencia';

/** Chave do filtro para o ativo que está no mapa sem conferência registada. */
export const ORIGEM_SEM_REGISTO = 'SEM_ORIGEM' as const;

export type CamposDeOrigem = CamposDeConferencia & {
  _origemConferencia?: unknown;
  _origemTransacao?: unknown;
};

/**
 * A origem do inventário do ativo: carimbo da conferência → última transação →
 * INVENTÁRIO (se conferido) → «sem origem».
 *
 * A chave é sempre texto: uma planilha pode trazer `200` como número e a
 * comparação com as opções do filtro (`'200'`) falhava em silêncio.
 */
export const origemDaConferencia = (asset: CamposDeOrigem): string => {
  const carimbo = String(asset._origemConferencia ?? '').trim();
  if (carimbo) return carimbo;

  const transacao = String(asset._origemTransacao ?? '').trim();
  if (transacao) return transacao;

  return isConferido(asset) ? TransactionOrigin.INVENTORY : ORIGEM_SEM_REGISTO;
};

/**
 * Patch do carimbo, ou vazio quando não há o que carimbar.
 *
 * Só marca a PASSAGEM para conferido: um item que já estava conferido e é
 * editado noutra tela mantém a origem da conferência (senão o inventariado da
 * conciliação passava a dizer INVENTÁRIO só por ter sido aberto no inventário).
 * Sem `origem` conhecida também não se inventa carimbo.
 */
export const origemAoConferir = (
  antes: CamposDeOrigem | null | undefined,
  depois: CamposDeOrigem,
  origem?: string
): { _origemConferencia?: string } => {
  if (!origem) return {};
  if (!isConferido(depois)) return {};
  if (antes && isConferido(antes)) return {};
  return { _origemConferencia: origem };
};
