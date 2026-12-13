// src/services/migrationTrilhaSync.ts
// v15 — índice do ESTADO DE SINCRONIZAÇÃO na trilha de auditoria.
//
// `contarAuditoriaPendente` filtrava a `audit_logs` inteira para achar os
// eventos por subir. O cartão global de pendentes repete essa contagem em todos
// os ecrãs, e a tabela cresce com cada ação de campo. Com `_synced` indexado, a
// contagem lê só os eventos que ainda estão na fila.
//
// A coluna `_synced` não era obrigatória antes desta versão: um evento antigo
// pode não a ter. Um índice só vê valores presentes, por isso essas linhas
// ficavam fora da contagem e a fila era subcontada. A etapa de dados carimba
// `_synced = 0` nelas — é o mesmo estado que a fila já lhes dava
// (`_synced !== 1` = pendente). Nada mais muda: nenhuma chave, nenhum outro
// campo.
import type Dexie from 'dexie';
import type { Transaction } from 'dexie';

export interface LinhaDaTrilha {
  _synced?: unknown;
  [campo: string]: unknown;
}

/**
 * Carimba o estado de sincronização que a linha já tinha na fila.
 *
 * Devolve `true` quando a linha mudou. Uma linha já carimbada (`0` ou `1`) fica
 * como está — a repetição do upgrade não reescreve nada. Qualquer outro valor
 * (ausente, `null`, texto) conta como pendente, a mesma leitura de
 * `_synced !== 1` que a fila sempre fez.
 */
export const carimbarEstadoSyncDoEvento = (linha: LinhaDaTrilha): boolean => {
  if (linha._synced === 0 || linha._synced === 1) return false;
  linha._synced = 0;
  return true;
};

/**
 * Etapa de dados da v15: os eventos antigos entram no índice como pendentes.
 *
 * O `modify` do Dexie só grava a linha quando o callback não devolve `false`.
 */
export const normalizarEstadoSyncDaTrilha = async (tx: Transaction): Promise<void> => {
  await tx.table('audit_logs').toCollection().modify((linha: LinhaDaTrilha) => {
    if (!carimbarEstadoSyncDoEvento(linha)) return false;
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
