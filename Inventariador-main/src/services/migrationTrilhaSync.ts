// src/services/migrationTrilhaSync.ts
// v15 e v16 — índices da FILA da trilha de auditoria.
//
// v15: `contarAuditoriaPendente` filtrava a `audit_logs` inteira. Com `_synced`
// indexado lê só os eventos que ainda estão na fila. A coluna não era
// obrigatória antes, e um índice só vê valores presentes: a etapa de dados
// carimba os eventos antigos com o estado que a fila já lhes dava
// (`_synced !== 1` = pendente).
//
// v16: escolher o lote em `enviarFilaAuditoria` lia a tabela pela data, com um
// `filter` por cima. O índice composto `[_synced+updated_at]` dá os pendentes
// já por ordem de idade, sem varredura e sem ordenar em memória. Só entra um
// índice novo: a v15 já carimbou todas as linhas, por isso nenhuma fica fora.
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

/**
 * Declara a v16 no banco: o lote da fila lê por `[_synced+updated_at]`.
 *
 * A v15 já carimbou `_synced` em todas as linhas, por isso o índice composto vê
 * os eventos antigos. Nenhuma coluna nova e nenhuma escrita na migração.
 */
export const registarIndiceLoteDaTrilha = (banco: Dexie): void => {
  banco.version(16).stores({
    audit_logs: 'id, updated_at, _syncPaused, _synced, [_synced+updated_at]'
  });
};
