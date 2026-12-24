/**
 * v18 — A LEITURA DE UMA UNIDADE PASSA A DESCER POR UM ÍNDICE.
 *
 * O QUE ERA: `App.tsx` lia as linhas do contrato (`linhasDoContrato`) ou a
 * tabela inteira (`toArray`) e depois comparava a unidade em memória, com
 * `includes` nos dois sentidos e o `_unitid`. Medido no browser
 * (`bench/browser/`, 50 000 linhas): 322 ms só para ler as linhas do contrato e
 * mais o filtro em memória. Uma unidade tem poucas milhares de linhas num
 * universo de dezenas de milhares.
 *
 * O QUE MUDA: a tabela guarda a DECISÃO de unidade já tomada — a mesma regra
 * canónica que `pertenceAUnidade` usa (`getAssetUnit` + `normalizeKey`) — em
 * dois campos derivados, e dois índices simples sobre eles:
 *
 *   `_pUnid` = chave canónica da unidade (`''` quando não há unidade);
 *   `_pCod`  = os dígitos iniciais dessa chave (o «código» da unidade).
 *
 * A leitura passa a ser UMA consulta de igualdade: `_pCod` igual ao código da
 * unidade quando ela tem código (a chave canónica é o código mais o nome, por
 * isso o código apanha as duas grafias) e `_pUnid` igual à chave canónica
 * quando não tem (`MATRIZ`). Descem só as linhas da unidade, não o contrato,
 * não a tabela. Os índices são de UM campo de propósito: um índice composto com
 * uma componente em falta não indexa a linha (a Dexie salta-a), e
 * `local_assets` não tem os campos do painel da v17.
 *
 * A REGRA É EXATA: «filial exata ou código», decidida por `normalizeKey`
 * (maiúsculas, sem acentos, `_`/`-` como espaço, espaços colapsados). O
 * `includes` e o `_unitid` do ecrã saem: não são a regra canónica e não cabem
 * num índice. `_pCod` cobre o caso do código: a unidade «100000» encontra
 * «100000 CICOPAL GO» pelo mesmo prefixo numérico — e, como no filtro antigo
 * (`parseInt` igual), «010101 CICOPAL GO» e «010101 CICOPAL MG» são o mesmo
 * código de unidade.
 *
 * SEM PERDER LINHAS ANTIGAS: a etapa de dados da v18 carimba as linhas que já
 * existiam nas duas tabelas, e os hooks (`creating`/`updating`) derivam os
 * campos em cada escrita — `add`, `put`, `bulkPut`, `update` e `modify`.
 */
import Dexie from 'dexie';
import type { Table, Transaction } from 'dexie';

import { getAssetUnit, normalizeKey } from '../utils/schema';
import { chaveDoContrato } from './leituraDoContrato';

/** Campos derivados da unidade, iguais nas duas tabelas de ativos. */
export interface DerivadosDaUnidade {
  _pUnid: string;
  _pCod: string;
}

/** Índices da v18: um por campo, para nenhuma linha ficar fora deles. */
export const INDICE_UNIDADE = '_pUnid';
export const INDICE_CODIGO = '_pCod';

/** Chave canónica da unidade de texto; vazio quando não há unidade. */
export const chaveDaUnidade = (unidade: string | null | undefined): string => {
  const chave = normalizeKey(unidade);
  return chave === 'UNIT_UNDEFINED' ? '' : chave;
};

/** Código da unidade: os dígitos iniciais da chave canónica. */
export const codigoDaUnidade = (unidade: string | null | undefined): string =>
  chaveDaUnidade(unidade).match(/^\d+/)?.[0] || '';

/**
 * Deriva os campos da unidade a partir da linha.
 *
 * Usa `getAssetUnit`, a extração canónica (filial, `UNIDADE_*` e as grafias de
 * unidade), e `normalizeKey`, a comparação canónica. É a MESMA decisão de
 * `pertenceAUnidade`, tomada uma vez na escrita.
 */
export const derivarDaUnidade = (linha: Record<string, unknown>): DerivadosDaUnidade => {
  const unidade = chaveDaUnidade(getAssetUnit(linha));
  return { _pUnid: unidade, _pCod: codigoDaUnidade(unidade) };
};

/**
 * Especificação de `local_assets` antes da v18 (v13). O teste abre a base
 * antiga por esta constante, para não repetir a assinatura.
 */
export const SPEC_LOCAL_ASSETS_ANTES_DA_V18 =
  '[tenantid+primarykey], primarykey, filial, _is_synced, [tenantid+filial], etiqueta, ' +
  '[etiqueta+filial], [etiqueta+_unitid]';

/** Especificação de `ativos` antes da v18 (v17). */
export const SPEC_ATIVOS_ANTES_DA_V18 =
  '[tenantid+primarykey], primarykey, filial, _is_synced, [tenantid+filial], etiqueta, ' +
  '[etiqueta+filial], [etiqueta+_unitid], [_pVivo+_pConf+_pDiv], [_pFilial+_pVivo+_pConf+_pDiv]';

export const SPEC_ATIVOS_V18 = `${SPEC_ATIVOS_ANTES_DA_V18}, ${INDICE_UNIDADE}, ${INDICE_CODIGO}`;
export const SPEC_LOCAL_ASSETS_V18 = `${SPEC_LOCAL_ASSETS_ANTES_DA_V18}, ${INDICE_UNIDADE}, ${INDICE_CODIGO}`;

const TABELAS_DA_UNIDADE = ['ativos', 'local_assets'] as const;

/**
 * Etapa de dados da v18: carimba `_pUnid`/`_pCod` nas linhas que já existiam.
 *
 * `modify` só grava a linha quando o callback não devolve `false`, por isso uma
 * segunda execução não escreve nada (idempotente).
 */
export const migrarIndiceDaUnidade = async (tx: Transaction): Promise<void> => {
  for (const nome of TABELAS_DA_UNIDADE) {
    await tx
      .table(nome)
      .toCollection()
      .modify((linha: Record<string, unknown>) => {
        const d = derivarDaUnidade(linha);
        if (linha._pUnid === d._pUnid && linha._pCod === d._pCod) return false;
        Object.assign(linha, d);
      });
  }
};

/** Declara a v18 no banco. O teste abre a mesma versão por esta função. */
export const registarIndiceDaUnidade = (banco: Dexie): void => {
  banco
    .version(18)
    .stores({ ativos: SPEC_ATIVOS_V18, local_assets: SPEC_LOCAL_ASSETS_V18 })
    .upgrade(migrarIndiceDaUnidade);
};

/**
 * Deriva os campos da unidade em cada escrita da tabela.
 *
 * A decisão é tomada sobre o resultado da escrita (`{...gravada, ...alterações}`)
 * e devolvida SEMPRE: se devolvesse `undefined`, um `put` com uma linha antiga
 * sem os derivados apagava-os e a linha saía do índice sem ninguém dar por isso.
 */
export const registarHooksDaUnidade = (tabela: Table): void => {
  tabela.hook('creating', (_chave, obj) => {
    Object.assign(obj as Record<string, unknown>, derivarDaUnidade(obj as Record<string, unknown>));
  });

  tabela.hook('updating', (alteracoes, _chave, gravada) =>
    derivarDaUnidade({
      ...(gravada as Record<string, unknown>),
      ...(alteracoes as Record<string, unknown>),
    })
  );
};

/** O que a leitura precisa da tabela: um índice por igualdade. */
export interface TabelaPorUnidade<T> {
  where: (indice: string) => {
    equals: (chave: string) => { toArray: () => Promise<T[]> };
  };
}

/**
 * Linhas de uma unidade, pela chave canónica ou pelo código.
 *
 * A unidade é comparada pela regra canónica: `_pUnid` igual ao alvo ou o mesmo
 * código. Se o alvo tem código, o índice `_pCod` responde às duas coisas — uma
 * chave com o código «010101» é o nome completo com esse código — e uma só
 * consulta basta. Sem código (`MATRIZ`), a consulta é por `_pUnid`.
 *
 * As linhas apagadas também descem: quem chama decide (o ecrã filtra
 * `_is_deleted`). O filtro é pequeno — só a unidade.
 */
export async function linhasDaUnidade<T extends { id?: unknown; primarykey?: unknown; tenantid?: unknown }>(
  tabela: TabelaPorUnidade<T>,
  unidade: string | null | undefined
): Promise<T[]> {
  const alvo = chaveDaUnidade(unidade);
  if (!alvo) return [];

  const porChave = new Map<string, T>();
  const ler = async (indice: string, chave: string) => {
    if (!chave) return;
    for (const linha of await tabela.where(indice).equals(chave).toArray()) {
      const k = chaveDoContrato(linha);
      if (!porChave.has(k)) porChave.set(k, linha);
    }
  };

  const codigo = codigoDaUnidade(alvo);
  await ler(codigo ? INDICE_CODIGO : INDICE_UNIDADE, codigo || alvo);
  return Array.from(porChave.values());
}
