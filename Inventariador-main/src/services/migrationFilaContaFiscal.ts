// ============================================================================
// migrationFilaContaFiscal.ts — reparação ÚNICA da fila da conta 131105001.
//
// A antiga regra fiscal marcava estes ativos como sincronizados (`_is_synced =
// 1`) sem os enviar à nuvem. O envio já não tem essa exceção, mas o carimbo
// errado ficou no disco: esses registos nunca voltariam à fila sozinhos e
// continuariam inventariados no aparelho e ausentes na nuvem.
//
// Esta migração (`version(12)`, uma vez por aparelho) repõe os ativos vivos
// dessa conta como pendentes, para subirem no ciclo seguinte — sem nova carga
// da base. Não é uma exceção de envio: nenhum caminho de sincronização lê a
// conta; é só a limpeza do carimbo que a exceção deixou para trás.
//
// Um ativo que já exista na nuvem não corre perigo: o upsert é idempotente e a
// comparação de conflito preserva a conferência/GPS mais recente da nuvem.
// ============================================================================
import type Dexie from 'dexie';
import { logger } from '../utils/logger';
import { marcarAlteracaoLocal } from '../utils/pendencia';
import { normalizeFlag } from '../utils/normalize';

/** Conta cujos ativos a regra fiscal antiga carimbava sem envio. */
export const CONTA_DA_REPARACAO = '131105001';

/** Os dois espelhos que a app lê: a fila usa `local_assets`, a UI também `ativos`. */
export const TABELAS_REPARADAS = ['local_assets', 'ativos'] as const;

type Linha = Record<string, unknown>;

/**
 * Superfície mínima da transacção usada pela reparação. Permite que o teste
 * corra a MESMA função do upgrade de produção.
 */
export interface TxDaReparacao {
  table(nome: string): {
    toCollection(): {
      modify(fn: (linha: Linha) => boolean | void): Promise<number>;
    };
  };
}

const contaDa = (linha: Linha): string =>
  String(linha.contacontabil ?? linha.conta_contabil ?? '').trim();

/**
 * O carimbo a corrigir: sincronizado (pelo caminho antigo, sem envio), vivo e
 * da conta da reparação. Um ativo pendente ou apagado fica como está — não há
 * envio a repor, e a exclusão não se desfaz.
 */
const precisaVoltarAFila = (linha: Linha): boolean =>
  normalizeFlag(linha._is_synced) &&
  !normalizeFlag(linha._is_deleted) &&
  contaDa(linha) === CONTA_DA_REPARACAO;

/**
 * Repõe os ativos da conta na fila de envio. Idempotente: um registo já
 * pendente não é tocado, e a data da pendência que o registo já tinha é
 * preservada (`marcarAlteracaoLocal`). Devolve quantas linhas foram escritas.
 */
export const repararFilaDaContaFiscal = async (tx: TxDaReparacao): Promise<number> => {
  let repostas = 0;

  for (const tabela of TABELAS_REPARADAS) {
    await tx.table(tabela).toCollection().modify((linha) => {
      if (!precisaVoltarAFila(linha)) return false;
      Object.assign(
        linha,
        marcarAlteracaoLocal(linha._lastUpdated as string | undefined)
      );
      // O `modify` do Dexie devolve as chaves VISITADAS, não as alteradas:
      // contar aqui é o único número que o log pode afirmar.
      repostas += 1;
      return true;
    });
  }

  if (repostas > 0) {
    logger.warn(
      `[MigrationV12] ${repostas} linha(s) da conta ${CONTA_DA_REPARACAO} repostas na fila de envio (estavam marcadas como sincronizadas sem ter subido).`
    );
  }

  return repostas;
};

/**
 * Declara a versão da reparação. Chamada pelo construtor de
 * `InventoryDexieDatabase` e pelo teste de migração — a mesma função, para o
 * teste proteger o upgrade real.
 */
export const registarReparacaoDaFilaContaFiscal = (db: Dexie): void => {
  db.version(12)
    .stores({}) // sem mudança estrutural: só a etapa de dados desta versão
    .upgrade((tx) => repararFilaDaContaFiscal(tx as unknown as TxDaReparacao));
};
