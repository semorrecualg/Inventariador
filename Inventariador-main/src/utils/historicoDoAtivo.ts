/**
 * HISTÓRICO DO ATIVO (`_history`) — leitura e escrita com uma só regra.
 *
 * A coluna é **TEXT** no SQLite (`sqliteService`) e texto no Postgres, por isso
 * a linha chega ao app como string JSON, enquanto a ficha e o envio trabalham
 * com um array de entradas. O ecrã da ficha fazia `_history.slice().reverse()`
 * directo no valor: com a string vinda da base o `slice` devolve string e o
 * `.reverse` não existe — a ficha caía com «`.slice(...).reverse is not a
 * function`» e o app registava `APP_CRASH`. Na escrita oposta, `String(array)`
 * gravava `[object Object]` na coluna.
 *
 * Duas grafias de entrada existem no repositório, e o util as normaliza para
 * uma forma comum (`action`, `details`, `timestamp`, `user`, e campos extras):
 *
 * 1. AssetDetail (ficha do ativo) grava:
 *    - `action`:tipo da ação de auditoria
 *    - `details`:detalhes da ação (podem ser objeto ou texto)
 *    - `timestamp`:data da ação
 *    - `user`:utilizador que realizou a ação
 *
 * 2. InventoryCard (conferência de campo) grava:
 *    - `novo_status`:novo status do ativo
 *    - `obs`:observação da ação
 *    - `data`:data da ação
 *    - `auditor`:utilizador que realizou a ação
 *
 * O util mapeia os campos da grafia 2 para os da grafia 1, preservando
 * campos extras (como `status_anterior`) que não são sobrescritos.
 *
 * NOTA: dados existentes com `_history` contendo `[object Object]` (devido à
 * gravação antiga `String(array)`) precisam ser purgados ou migrados para que
 * o util funcione corretamente em todos os registros. Isso é uma tarefa
 * separada de limpeza de dados.
 *
 * ### Campos extras preservados
 *
 * O util preserva campos extras que não são mapeados explicitamente, como
 * `status_anterior`. Isso é feito através do spread `...entrada` em
 * `normalizarEntrada`, que inclui todos os campos do objeto original antes de
 * aplicar os mapeamentos específicos. Campos como `status_anterior` não são
 * sobrescritos, portanto são mantidos na entrada normalizada.
 */
import { textoDoDetails } from './auditDetails';

/** Entrada já normalizada: o ecrã pode ler todos os campos sem guardas. */
export interface EntradaDoHistorico {
  action: string;
  details: string;
  timestamp: string;
  user: string;
  [key: string]: unknown;
}

/** Objeto simples (nem array, nem nulo) — o que é uma entrada de histórico. */
const comoObjeto = (valor: unknown): valor is Record<string, unknown> =>
  typeof valor === 'object' && valor !== null && !Array.isArray(valor);

const normalizarEntrada = (entrada: Record<string, unknown>): EntradaDoHistorico => ({
  ...entrada,
  action: String(entrada.action ?? entrada.novo_status ?? 'ALTERAÇÃO'),
  // `details` nasce objeto na nuvem (coluna json) e texto no aparelho.
  details: textoDoDetails(entrada.details ?? entrada.obs),
  timestamp: String(entrada.timestamp ?? entrada.data ?? ''),
  user: String(entrada.user ?? entrada.auditor ?? '')
});

/**
 * Devolve sempre um array de entradas, venha o valor como array (app), string
 * JSON (coluna TEXT / Postgres) ou objeto isolado. Lixo devolve `[]` — a ficha
 * abre vazia, nunca rebenta.
 */
export const entradasDoHistorico = (valor: unknown, profundidade = 0): EntradaDoHistorico[] => {
  if (valor === null || valor === undefined || valor === '') return [];
  if (Array.isArray(valor)) {
    return valor.flatMap((item) => entradasDoHistorico(item, profundidade));
  }
  if (typeof valor === 'string') {
    const texto = valor.trim();
    // `[object Object]` é o carimbo que a coluna TEXT guardava de um array.
    if (!texto || texto === '[object Object]' || profundidade >= 2) return [];
    if (texto.startsWith('[') || texto.startsWith('{')) {
      try {
        return entradasDoHistorico(JSON.parse(texto), profundidade + 1);
      } catch {
        // Texto livre antigo: não há entradas para mostrar.
        return [];
      }
    }
    return [];
  }
  return comoObjeto(valor) ? [normalizarEntrada(valor)] : [];
};

/** Acrescenta uma entrada ao fim, mesmo quando o valor atual é string JSON. */
export const adicionarAoHistorico = (valor: unknown, entrada: unknown): EntradaDoHistorico[] => {
  const entradas = entradasDoHistorico(valor);
  return comoObjeto(entrada) ? [...entradas, normalizarEntrada(entrada)] : entradas;
};

/**
 * Valor da coluna TEXT: array → JSON; string já gravada → mantém-se tal e qual;
 * `[object Object]` e vazio → `null` (nada para guardar).
 */
export const serializarHistorico = (valor: unknown): string | null => {
  if (valor === null || valor === undefined || valor === '') return null;
  if (typeof valor === 'string') {
    const texto = valor.trim();
    return !texto || texto === '[object Object]' ? null : texto;
  }
  const entradas = entradasDoHistorico(valor);
  return entradas.length > 0 ? JSON.stringify(entradas) : null;
};
