/**
 * v19 — RECIBO DE SINCRONIZAÇÃO (F2): tabela `sync_sessions`.
 *
 * Guarda cada sessão de sincronização: o passo do contrato, as contagens do
 * recibo (enviados, aceitos, rejeitados, recebidos, faltantes), os lotes com a
 * sua chave de idempotência e as rejeições com motivo.
 *
 * Tabela NOVA. Nenhuma tabela existente muda de chave nem de índices. O módulo
 * fica separado do serviço para o `sqliteService` poder registar a versão sem
 * criar um ciclo de imports (`syncSessionService` lê o `db`).
 */
import type Dexie from 'dexie';

export interface RejeicaoDaSessao {
  chave: string;
  motivo: string;
}

export type EstadoDoLote = 'ENVIADO' | 'CONFIRMADO' | 'APLICADO';

export interface LoteDaSessao {
  /** Chave estável do lote (contrato + índice + chaves): dá a idempotência. */
  chave: string;
  chaves: string[];
  aceitos: number;
  rejeitados: number;
  rejeicoes: RejeicaoDaSessao[];
  estado: EstadoDoLote;
}

export type PassoDaSessao = 'ABERTA' | 'CONFIRMADA' | 'PUXADA' | 'APLICADA' | 'FECHADA' | 'FALHOU';

export interface DexieSessaoDeSync {
  id: string;
  tenantid: string;
  /** ISO: quando a sessão abriu (índice para a retenção de 90 dias). */
  abertaEm: string;
  fechadaEm: string | null;
  passo: PassoDaSessao;
  enviados: number;
  aceitos: number;
  rejeitados: number;
  recebidos: number;
  faltantes: number;
  /** `false` quando o ciclo não leu a nuvem (o recibo diz «não correu»). */
  puxou: boolean;
  lotes: LoteDaSessao[];
  rejeicoes: RejeicaoDaSessao[];
  /** Impressão do recibo (FNV-1a dos campos). */
  hash: string;
  erro?: string | null;
}

/** Declaração Dexie da tabela nova (`id` é a chave primária). */
export const SPEC_SYNC_SESSIONS = 'id, tenantid, abertaEm';

/** Regista a `version(19)` com a tabela `sync_sessions`. */
export const registarSessaoDeSync = (database: Dexie): void => {
  database.version(19).stores({
    sync_sessions: SPEC_SYNC_SESSIONS,
  });
};
