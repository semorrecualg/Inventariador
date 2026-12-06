/**
 * CONTA CONTÁBIL — uma só regra para todos os ecrãs.
 *
 * O contrato da base é `contacontabil` (coluna 15 da planilha e do Dexie);
 * `conta_contabil` é o alias de leitura do sync e de alguns consumidores
 * antigos. Ler só o alias devolvia vazio com o canónico preenchido — foi o que
 * mandou a base local inteira para «SEM CONTA» na conciliação e o que apagava
 * a conta no papel.
 *
 * A leitura das linhas do Dexie já normaliza os dois campos n'`um` ponto único
 * (`toReactAsset`), mas há dados que não vêm dessa leitura — snapshots de
 * campanha já congelados (JSON), rascunhos e objetos antigos em memória — e
 * continuam a trazer apenas o canónico. Esta função resolve os dois casos,
 * sem inventar conta: devolve `''` quando não há nenhuma.
 */
export const contaContabilDoAtivo = (
  asset: { contacontabil?: unknown; conta_contabil?: unknown } | null | undefined
): string => {
  const canonico = String(asset?.contacontabil ?? '').trim();
  const alias = String(asset?.conta_contabil ?? '').trim();
  // Vazio explícito no canónico não é conta: nesse caso vale o alias.
  const conta = canonico !== '' ? canonico : alias;
  // `NULL` é o literal que o sync grava quando a coluna vem nula.
  return conta.toUpperCase() === 'NULL' ? '' : conta;
};

/**
 * A MESMA regra aplicada à linha que se vai GRAVAR (Dexie ou JSONB do laudo).
 *
 * Escrever só o campo que a origem trazia deixava o documento dependente de
 * quem o lesse resolver o par canónico/alias — e a impressão acabava a fazer
 * esse trabalho por fallback. Normalizar no momento da gravação garante que
 * qualquer leitor (impressão, exportação, auditoria) encontre a conta no campo
 * que consultar.
 *
 * Não mexe em mais nada da linha: dentro de um laudo fechado a identidade é
 * artefacto fiscal e fica como estava.
 */
export const comContaContabilNormalizada = <T extends { contacontabil?: unknown; conta_contabil?: unknown }>(row: T): T => {
  const conta = contaContabilDoAtivo(row);
  return { ...row, contacontabil: conta, conta_contabil: conta };
};
