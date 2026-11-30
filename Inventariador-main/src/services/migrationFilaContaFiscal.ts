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
import { sanitizeAssetKey } from '../utils/assetKey';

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
    where(campo: string): {
      anyOf(chaves: readonly string[]): { delete(): Promise<number> };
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
 * Chave da outbox — a MESMA regra de `chaveOutbox` (`services/syncOutbox`):
 * contrato em caixa alta + chave do ativo. Repetida aqui para a migração não
 * importar o serviço de envio (que importa a base — ciclo de imports).
 */
const chaveDaOutbox = (linha: Linha): string =>
  `${String(linha.tenantid ?? '').trim().toUpperCase()}|${sanitizeAssetKey(
    String(linha.primarykey ?? linha.id ?? '')
  )}`;

/**
 * Carimbo de recusa do registo anterior (`_syncFailAt`/`_syncFailReason`).
 * Sem isto o diagnóstico continuaria a mostrá-lo como «recusado» mesmo depois
 * de voltar à fila.
 */
const limparCarimboDeRecusa = (linha: Linha): void => {
  delete linha._syncFailAt;
  delete linha._syncFailReason;
};

/**
 * Repõe os ativos da conta na fila de envio. Idempotente: um registo já
 * pendente não é tocado, e a data da pendência que o registo já tinha é
 * preservada (`marcarAlteracaoLocal`). Devolve quantas linhas foram escritas.
 */
export const repararFilaDaContaFiscal = async (tx: TxDaReparacao): Promise<number> => {
  let repostas = 0;
  const chavesRepostas = new Set<string>();

  for (const tabela of TABELAS_REPARADAS) {
    await tx.table(tabela).toCollection().modify((linha) => {
      if (!precisaVoltarAFila(linha)) return false;
      Object.assign(
        linha,
        marcarAlteracaoLocal(linha._lastUpdated as string | undefined)
      );
      limparCarimboDeRecusa(linha);
      const chave = chaveDaOutbox(linha);
      if (chave !== '|') chavesRepostas.add(chave);
      // O `modify` do Dexie devolve as chaves VISITADAS, não as alteradas:
      // contar aqui é o único número que o log pode afirmar.
      repostas += 1;
      return true;
    });
  }

  // SEM RECUO NA OUTBOX: uma entrada em `FALHA` empurrava a próxima tentativa
  // (até 30 min) e o diagnóstico lia o `last_error` como recusa. O envelope é
  // removido; a primeira tentativa recria-o se voltar a falhar.
  let recuosRemovidos = 0;
  if (chavesRepostas.size > 0) {
    // `Table.delete` do Dexie 4 não devolve contagem; a colecção devolve.
    recuosRemovidos = Number(
      await tx.table('sync_outbox').where('key').anyOf(Array.from(chavesRepostas)).delete()
    ) || 0;
  }

  if (repostas > 0) {
    logger.warn(
      `[MigrationV12] ${repostas} linha(s) da conta ${CONTA_DA_REPARACAO} repostas na fila de envio`
      + ` (estavam marcadas como sincronizadas sem ter subido; carimbo de recusa limpo;`
      + ` ${recuosRemovidos} entrada(s) de recuo da outbox removida(s)).`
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
