/**
 * v20 — DIÁRIO DE BORDO (agenda, item 1): tabela `diario`.
 *
 * Uma falha no campo morria no registo da consola. Esta tabela guarda o que
 * aconteceu — hora, ação, ativo, mensagem e a versão do app — para o operador
 * exportar num toque e o suporte ler.
 *
 * Tabela NOVA. Nenhuma tabela existente muda de chave nem de índices. O módulo
 * fica separado de `utils/diarioDeBordo` para o `sqliteService` registar a
 * versão sem criar um ciclo de imports (o diário lê o `db`).
 */
import type Dexie from 'dexie';

export interface EntradaDoDiario {
  /** Auto-incremento: a ordem das entradas é a ordem dos ids. */
  id?: number;
  /** ISO: quando a entrada foi escrita. */
  hora: string;
  acao: string;
  ativo: string | null;
  mensagem: string;
  /** Contrato e filial, quando quem escreve os conhece. */
  tenantid?: string | null;
  filial?: string | null;
  /** Versão do app que escreveu a entrada (a mesma de `appVersion`). */
  versao: string;
}

/** Declaração Dexie da tabela nova (`id` é a chave primária). */
export const SPEC_DIARIO = '++id, hora';

/** Regista a `version(20)` com a tabela `diario`. */
export const registarDiario = (database: Dexie): void => {
  database.version(20).stores({
    diario: SPEC_DIARIO
  });
};
