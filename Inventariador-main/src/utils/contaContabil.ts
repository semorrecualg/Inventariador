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
