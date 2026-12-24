/**
 * A PENDÊNCIA QUE O PULL CONFIA É A DO DISCO
 * ============================================================================
 * O envio aceite marca `_is_synced = 1` no Dexie (`markAssetsSynced`) e só
 * depois o estado em memória acompanha (`flushCloudQueue` → `setInventory`).
 * Entre as duas coisas há uma janela real: a transação do disco terminou, o
 * `setInventory` ainda não correu — e um pull que comece nessa janela lê
 * `prev.assets` com `_is_synced = 0`.
 *
 * O pull confiava nessa cópia: `preservarPendenciaLocal`/`mesclarConflitoPorCampo`
 * repunham `_is_synced = 0` na linha e `persistAssetsBatch` regravava a
 * pendência por cima da linha que a nuvem já tinha aceitado. O mesmo lote de
 * ativos voltava a contar na caixa amarela «N ativos para a Base Oficial» logo
 * depois de o envio terminar em «BASE SINCRONIZADA», e sem ninguém os tocar.
 *
 * A regra passa a ser uma só: uma linha local só conta como pendente para o
 * merge se o DISCO ainda a tiver por enviar. Uma linha que já não está na fila
 * do disco entra no merge como sincronizada — o pull fica com a versão da
 * nuvem, que é o que o envio aceitou, e não a regrava.
 *
 * `null` (leitura do disco falhou) mantém o comportamento antigo: melhor
 * defender uma pendência a mais do que apagar trabalho de campo por engano.
 */

/** Linha com a flag que decide se o pull a defende. */
type ComSelo = { id?: unknown; _is_synced?: unknown };

/**
 * Cópia do estado em memória para os merges do pull, com a pendência que o
 * disco confirma. Linha fora da fila do disco fica marcada como sincronizada.
 */
export const estadoComPendenciaDoDisco = <T extends ComSelo>(
  ativos: readonly T[],
  chavesPendentes: Iterable<string> | null | undefined
): T[] => {
  if (!chavesPendentes) return [...ativos];
  const pendentes = new Set(Array.from(chavesPendentes, String));
  return ativos.map(ativo =>
    pendentes.has(String(ativo.id)) ? ativo : ({ ...ativo, _is_synced: 1 } as T)
  );
};

/**
 * Ids tocados que o disco ainda tem por enviar — a lista `dirtyIds` que o
 * merge pode reaplicar. Um toque de sessão já aceite pela nuvem sai da lista.
 */
export const idsPendentesNoDisco = (
  ids: Iterable<string>,
  chavesPendentes: Iterable<string> | null | undefined
): string[] => {
  const todos = Array.from(ids, String);
  if (!chavesPendentes) return todos;
  const pendentes = new Set(Array.from(chavesPendentes, String));
  return todos.filter(id => pendentes.has(id));
};
