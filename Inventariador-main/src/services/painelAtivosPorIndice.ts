/**
 * v17 — A CONTAGEM DO PAINEL PASSA A LER UM ÍNDICE, NÃO A TABELA.
 *
 * O QUE ERA: `getOperationalStats` lia `db.ativos.toArray()` (a tabela inteira,
 * com todos os campos) e contava em memória. A medição
 * (`bench/leituraBarata.bench.ts`, 50 000 linhas) deu ~579 ms. O cursor com
 * `filter()` era pior (2 800–3 100 ms), por isso veio a leitura em bloco.
 *
 * O QUE MUDA: a tabela `ativos` passa a guardar quatro campos derivados — os
 * mesmos que a contagem decide — e dois índices compostos sobre eles:
 *
 *   `_pVivo`   = 1 quando `_is_deleted === 0` (a linha que a contagem conta);
 *   `_pConf`   = 1 quando `isConferido(linha)` (a regra única da conferência);
 *   `_pDiv`    = 1 quando `_is_divergent_baixa === 1`;
 *   `_pFilial` = `String(filial).toUpperCase()` (a comparação do filtro).
 *
 * A contagem passa a ser `count()` sobre intervalos do índice: o motor percorre
 * as chaves e não deserializa um único registo. Nada é decidido em memória, por
 * isso o tempo deixa de crescer com o tamanho da linha (fotos, histórico,
 * `_sourceRow`).
 *
 * SEM PERDER LINHAS ANTIGAS: um índice só vê linhas que têm a chave. A etapa de
 * dados da v17 carimba todas as linhas existentes antes de o índice ser usado, e
 * os hooks da tabela derivam os campos em cada escrita (`creating`/`updating`
 * cobrem `add`, `put`, `bulkPut`, `update` e `modify`). Uma linha antiga
 * importada de um pacote passa pelo hook e entra no índice.
 *
 * A ORDEM DOS 5 EVENTOS NÃO MUDA: os eventos continuam a sair da trilha, pelo
 * índice `id`, com o mesmo `localeCompare` descendente. Esta migração só toca
 * nos ativos.
 *
 * PORQUE OS CAMPOS SÃO DERIVADOS E NÃO OS PRÓPRIOS: `_is_deleted` aparece como
 * `1`/`0`, `true`/`false` e em falta, e «conferido» tem três provas (`_conferido`
 * em várias grafias, `AUDITOR_STATUS_CONFERENCIA = 'SIM'`). Um índice sobre esses
 * campos crus responde só a uma grafia — contava a menos. Os derivados guardam a
 * DECISÃO já tomada, uma vez.
 */
import Dexie from 'dexie';
import type { Table, Transaction } from 'dexie';

import { isConferido } from '../utils/conferencia';

/** Campos da linha que a decisão do painel lê. */
export interface CamposDoPainel {
  filial?: unknown;
  _is_deleted?: unknown;
  _conferido?: unknown;
  AUDITOR_STATUS_CONFERENCIA?: unknown;
  _is_divergent_baixa?: unknown;
}

/** Campos derivados: são as chaves dos índices da v17. */
export interface DerivadosDoPainel {
  _pVivo: number;
  _pConf: number;
  _pDiv: number;
  _pFilial: string;
}

/**
 * A decisão do painel, campo a campo.
 *
 * As comparações são ESTRITAS de propósito: a contagem anterior só contava a
 * linha com `_is_deleted === 0` e `_is_divergent_baixa === 1`, e uma linha com
 * `true`/`false` (escrita antiga) ficava de fora. Aqui fica igual.
 *
 * `String(filial)` sem `?? ''` também é de propósito: o filtro anterior fazia
 * `String(a.filial).toUpperCase()`, por isso uma linha sem `filial` era a
 * unidade de texto «UNDEFINED». A contagem por filial tem de responder o mesmo.
 */
export const derivarDoPainel = (linha: CamposDoPainel): DerivadosDoPainel => ({
  _pVivo: linha._is_deleted === 0 ? 1 : 0,
  _pConf: isConferido(linha) ? 1 : 0,
  _pDiv: linha._is_divergent_baixa === 1 ? 1 : 0,
  _pFilial: String(linha.filial).toUpperCase(),
});

/** Acima de qualquer derivado (só `0` e `1`): fecha o intervalo no fim. */
const FIM = 2;

const mesmoDerivado = (linha: Partial<DerivadosDoPainel>, d: DerivadosDoPainel): boolean =>
  linha._pVivo === d._pVivo &&
  linha._pConf === d._pConf &&
  linha._pDiv === d._pDiv &&
  linha._pFilial === d._pFilial;

/** Índices da v17: global (sem filial) e por filial. */
export const INDICE_PAINEL_GLOBAL = '[_pVivo+_pConf+_pDiv]';
export const INDICE_PAINEL_FILIAL = '[_pFilial+_pVivo+_pConf+_pDiv]';

/**
 * Especificação da tabela `ativos` na v17.
 *
 * É a da v13 mais os dois índices compostos. Nenhuma chave muda e nenhum índice
 * antigo sai.
 */
export const SPEC_ATIVOS_V17 =
  '[tenantid+primarykey], primarykey, filial, _is_synced, [tenantid+filial], etiqueta, ' +
  `[etiqueta+filial], [etiqueta+_unitid], ${INDICE_PAINEL_GLOBAL}, ${INDICE_PAINEL_FILIAL}`;

export type LinhaGravada = CamposDoPainel & Partial<DerivadosDoPainel> & Record<string, unknown>;
export type TabelaDeAtivos = Table<LinhaGravada, string>;

/**
 * Etapa de dados da v17: carimba os derivados nas linhas que já existiam.
 *
 * `modify` só grava a linha quando o callback não devolve `false`, por isso uma
 * segunda execução não escreve nada (idempotente).
 */
export const migrarIndiceDoPainel = async (tx: Transaction): Promise<void> => {
  await tx
    .table('ativos')
    .toCollection()
    .modify((linha: LinhaGravada) => {
      const d = derivarDoPainel(linha);
      if (mesmoDerivado(linha, d)) return false;
      Object.assign(linha, d);
    });
};

/**
 * Declara a v17 no banco. O teste abre a mesma versão por esta função, para
 * exercitar a migração de produção em vez de uma cópia dela.
 */
export const registarIndiceDoPainel = (banco: Dexie): void => {
  banco.version(17).stores({ ativos: SPEC_ATIVOS_V17 }).upgrade(migrarIndiceDoPainel);
};

/**
 * Deriva os campos em cada escrita da tabela.
 *
 * `creating` cobre a linha nova. `updating` recebe as alterações E a linha que
 * está gravada: a decisão é tomada sobre o resultado (`{...antiga, ...alterações}`)
 * e devolvida SEMPRE — inclusive quando os derivados não mudam. Se devolvesse
 * `undefined`, um `put` com uma linha antiga (sem os derivados) apagava-os do
 * registo e a linha saía do índice sem ninguém dar por isso.
 */
export const registarHooksDoPainel = (tabela: TabelaDeAtivos): void => {
  tabela.hook('creating', (_chave, obj) => {
    Object.assign(obj, derivarDoPainel(obj));
  });

  tabela.hook('updating', (alteracoes, _chave, gravada) => {
    const depois: LinhaGravada = { ...gravada, ...alteracoes };
    return derivarDoPainel(depois);
  });
};

export interface ContagemDoPainel {
  totalAssets: number;
  checkedAssets: number;
  discrepancyCount: number;
}

/**
 * Conta pelo índice: quatro `count()` de intervalos. Nenhum registo desce.
 *
 * Intervalos:
 *  · vivos   → de `(1,0,0)` até ao fim das combinações de vivo;
 *  · conferidos → de `(1,1,0)` até ao fim das combinações conferidas;
 *  · divergentes → de `(1,1,1)` até ao fim, mais de `(1,0,1)` até ao fim: `_pDiv`
 *    é o ÚLTIMO componente, por isso os dois casos não são um intervalo só.
 *
 * O limite superior é o número `2` — acima de qualquer derivado, que só toma os
 * valores `0` e `1` — em vez de `(1,1,1)`: medido, um limite superior IGUAL à
 * chave da linha não a apanha (a faixa fica vazia). `Dexie.maxKey` dentro de uma
 * chave composta levanta erro, por isso o valor é numérico.
 *
 * Com filial, o prefixo é `_pFilial` e o índice por filial é usado. A filial é
 * comparada em UPPER, como na leitura anterior (`String(filial).toUpperCase()`).
 */
export const contarPainelPorIndice = async (
  tabela: TabelaDeAtivos,
  filial?: string
): Promise<ContagemDoPainel> => {
  const alvo = filial ? String(filial).toUpperCase() : '';
  const indice = alvo ? INDICE_PAINEL_FILIAL : INDICE_PAINEL_GLOBAL;
  const prefixo: unknown[] = alvo ? [alvo] : [];

  const contar = (inferior: unknown[], superior: unknown[]): Promise<number> =>
    tabela.where(indice).between([...prefixo, ...inferior], [...prefixo, ...superior]).count();

  const totalAssets = await contar([1, 0, 0], [1, FIM, FIM]);
  const checkedAssets = await contar([1, 1, 0], [1, 1, FIM]);
  const divergentesConferidos = await contar([1, 1, 1], [1, 1, FIM]);
  const divergentesNaoConferidos = await contar([1, 0, 1], [1, 0, FIM]);

  return {
    totalAssets,
    checkedAssets,
    discrepancyCount: divergentesConferidos + divergentesNaoConferidos,
  };
};
