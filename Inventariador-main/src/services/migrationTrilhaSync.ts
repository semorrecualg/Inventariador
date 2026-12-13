// src/services/migrationTrilhaSync.ts
// v15 — índice do ESTADO DE SINCRONIZAÇÃO na trilha de auditoria.
//
// `contarAuditoriaPendente` filtrava a `audit_logs` inteira. Com `_synced`
// indexado lê só os eventos que ainda estão na fila.
//
// A coluna não era obrigatória antes desta versão. Um índice só vê valores
// presentes, por isso um evento antigo sem `_synced` ficava fora da contagem.
// A etapa de dados carimba essas linhas com o estado que a fila já lhes dava
// (`_synced !== 1` = pendente). Nenhuma chave e nenhum outro campo mudam.
import type Dexie from 'dexie';
import type { Transaction } from 'dexie';

/**
 * Estado de sincronização que a fila já dava ao evento: só `1` é confirmado.
 *
 * Vale para o carimbo da v15 e para o restauro de um pacote antigo.
 */
export const estadoSyncDoEvento = (valor: unknown): number => (valor === 1 ? 1 : 0);

/**
 * Etapa de dados da v15: os eventos antigos entram no índice como pendentes.
 *
 * O `modify` do Dexie só grava a linha quando o callback não devolve `false`,
 * por isso uma linha já carimbada não é reescrita.
 */
export const normalizarEstadoSyncDaTrilha = async (tx: Transaction): Promise<void> => {
  await tx.table('audit_logs').toCollection().modify((linha: { _synced?: unknown }) => {
    const estado = estadoSyncDoEvento(linha._synced);
    if (linha._synced === estado) return false;
    linha._synced = estado;
  });
};

/**
 * Declara a v15 no banco. O teste abre a mesma versão por esta função, para
 * exercitar a migração de produção em vez de uma cópia dela.
 */
export const registarIndiceEstadoSyncDaTrilha = (banco: Dexie): void => {
  banco
    .version(15)
    .stores({ audit_logs: 'id, updated_at, _syncPaused, _synced' })
    .upgrade(normalizarEstadoSyncDaTrilha);
};
