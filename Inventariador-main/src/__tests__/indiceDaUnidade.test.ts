// @vitest-environment jsdom
// ============================================================================
// indiceDaUnidade.test.ts — v18: a tela da unidade lê um índice.
//
// O `App` lia as linhas do contrato (ou a tabela toda) e decidia a unidade em
// memória com `includes` e `_unitid`. A leitura passou a descer por `_pUnid` e
// `_pCod`, derivados da MESMA regra canónica (`getAssetUnit` + `normalizeKey`).
//
// Prova que:
//  · só as linhas da unidade descem (nenhum `toArray`);
//  · a regra é a canónica — maiúsculas, acentos, `_`/`-`, espaços, código;
//  · a lista de linhas é a mesma que `pertenceAUnidade` escolhe na tabela;
//  · os hooks mantêm o índice em cada escrita, inclusive num `put` antigo;
//  · a etapa de dados carimba as linhas que já existiam e é idempotente.
// ============================================================================
import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { describe, it, expect, beforeEach, vi } from 'vitest';

import { db, type DexieAsset } from '../services/sqliteService';
import {
  INDICE_CODIGO,
  INDICE_UNIDADE,
  SPEC_ATIVOS_ANTES_DA_V18,
  SPEC_LOCAL_ASSETS_ANTES_DA_V18,
  derivarDaUnidade,
  linhasDaUnidade,
  migrarIndiceDaUnidade,
  registarIndiceDaUnidade,
  type TabelaPorUnidade,
} from '../services/indiceDaUnidade';

const ALVO = '010101 CICOPAL GO';

const linha = (id: string, over: Record<string, unknown> = {}) =>
  ({
    id,
    primarykey: id,
    tenantid: 'CICOPAL',
    filial: ALVO,
    status: 'ATIVO',
    _is_deleted: 0,
    _is_synced: 0,
    ...over,
  }) as unknown as DexieAsset;

const tabela = () => db.ativos as unknown as TabelaPorUnidade<DexieAsset>;
const ids = (linhas: DexieAsset[]) => linhas.map((l) => String(l.id)).sort();

describe('v18 — a unidade desce pelo índice, com a regra canónica', () => {
  beforeEach(async () => {
    await db.ativos.clear();
    await db.local_assets.clear();
    vi.restoreAllMocks();
  });

  it('lê pelo índice, sem trazer a tabela nem o contrato', async () => {
    await db.ativos.bulkPut([linha('A'), linha('B', { filial: '010201 SNACKS PA' })]);
    const toArray = vi.spyOn(db.ativos, 'toArray');

    const linhas = await linhasDaUnidade(tabela(), ALVO);

    expect(ids(linhas)).toEqual(['A']);
    expect(toArray).not.toHaveBeenCalled();
  });

  it('trata maiúsculas, acentos, `_`/`-` e espaços como a mesma unidade', async () => {
    await db.ativos.bulkPut([
      linha('A'),
      linha('B', { filial: '010101 cicopal go' }),
      linha('C', { filial: '010101_CICOPAL_GO' }),
      linha('D', { filial: ' 010101  cicopal  go ' }),
      linha('E', { filial: '010201 SNACKS PA' }),
      linha('F', { filial: '010101' }), // só o código: a regra do código apanha-a
    ]);

    expect(ids(await linhasDaUnidade(tabela(), '010101 CICOPAL GO'))).toEqual([
      'A',
      'B',
      'C',
      'D',
      'F',
    ]);
  });

  it('usa a filial canónica: `UNIDADE_OPERACIONAL` conta, `_unitid` não', async () => {
    await db.ativos.bulkPut([
      linha('A'),
      // Sem filial: a unidade vem de `UNIDADE_OPERACIONAL` (regra canónica).
      linha('B', { filial: undefined, UNIDADE_OPERACIONAL: ALVO }),
      // Só `_unitid`: nunca identifica a unidade (teste de `pertenceAUnidade`).
      linha('C', { filial: undefined, _unitid: ALVO }),
    ]);

    expect(ids(await linhasDaUnidade(tabela(), ALVO))).toEqual(['A', 'B']);
  });

  it('um alvo que é só o código encontra a unidade completa', async () => {
    await db.ativos.bulkPut([
      linha('A'),
      linha('B', { filial: '010201 SNACKS PA' }),
      linha('C', { filial: '01010' }), // prefixo diferente: não entra
    ]);

    expect(ids(await linhasDaUnidade(tabela(), '010101'))).toEqual(['A']);
  });

  it('devolve as linhas apagadas também: quem chama decide o filtro', async () => {
    await db.ativos.bulkPut([linha('A'), linha('APAGADA', { _is_deleted: 1 })]);

    expect(ids(await linhasDaUnidade(tabela(), ALVO))).toEqual(['A', 'APAGADA']);
  });

  it('a regra é filial exata OU código, e nada mais', async () => {
    await db.ativos.bulkPut([
      linha('A'),
      linha('B', { filial: '010101_cicopal_go' }), // exata depois de normalizar
      linha('C', { filial: '010101 CICOPAL MG' }), // mesmo código «010101»
      linha('D', { tenantid: 'OUTRO', filial: ALVO }), // outro contrato, mesma unidade
      linha('E', { filial: undefined }), // sem unidade
      linha('F', { filial: 'MATRIZ' }), // unidade sem código
      linha('G', { filial: '010102 OUTRA' }), // outro código
    ]);

    expect(ids(await linhasDaUnidade(tabela(), ALVO))).toEqual(['A', 'B', 'C', 'D']);
  });

  it('a linha é indexada nos dois índices na escrita', async () => {
    await db.ativos.put(linha('A'));

    const gravada = (await db.ativos
      .where('[tenantid+primarykey]')
      .equals(['CICOPAL', 'A'])
      .first()) as unknown as Record<string, unknown>;
    expect(gravada[INDICE_UNIDADE]).toBe(ALVO);
    expect(gravada[INDICE_CODIGO]).toBe('010101');
  });

  it('um `put` com a linha antiga (sem os derivados) não a tira do índice', async () => {
    await db.ativos.bulkPut([linha('A')]);
    // Restauro de um pacote antigo: a linha volta sem `_pUnid`/`_pCod`.
    await db.ativos.bulkPut([linha('A')]);

    expect(ids(await linhasDaUnidade(tabela(), ALVO))).toEqual(['A']);
  });

  it('a mudança de unidade move a linha de índice', async () => {
    await db.ativos.put(linha('A'));
    await db.ativos.where('[tenantid+primarykey]').equals(['CICOPAL', 'A']).modify({
      filial: '010201 SNACKS PA',
    });

    expect(await linhasDaUnidade(tabela(), ALVO)).toHaveLength(0);
    expect(ids(await linhasDaUnidade(tabela(), '010201 SNACKS PA'))).toEqual(['A']);
  });
});

describe('v18 — a etapa de dados entra nas linhas antigas', () => {
  const NOME = 'InventoryLocalStore_v18_prova';

  const antigas = (): DexieAsset[] =>
    [
      linha('A'),
      linha('B', { filial: '010101_cicopal_go' }),
      linha('C', { filial: undefined, UNIDADE_OPERACIONAL: ALVO }),
      linha('D', { filial: '010201 SNACKS PA' }),
    ] as unknown as DexieAsset[];

  it('carimba as linhas sem os derivados e é idempotente', async () => {
    const v17 = new Dexie(`${NOME}_carimbo`);
    v17.version(17).stores({
      ativos: SPEC_ATIVOS_ANTES_DA_V18,
      local_assets: SPEC_LOCAL_ASSETS_ANTES_DA_V18,
    });
    await v17.open();
    await v17.table('ativos').bulkAdd(antigas() as never);
    await v17.table('local_assets').bulkAdd(antigas() as never);
    v17.close();

    const v18 = new Dexie(`${NOME}_carimbo`);
    v18.version(17).stores({
      ativos: SPEC_ATIVOS_ANTES_DA_V18,
      local_assets: SPEC_LOCAL_ASSETS_ANTES_DA_V18,
    });
    registarIndiceDaUnidade(v18);
    await v18.open();
    try {
      for (const nome of ['ativos', 'local_assets']) {
        const guardadas = (await v18.table(nome).toArray()) as Array<Record<string, unknown>>;
        expect(guardadas).toHaveLength(4);
        for (const g of guardadas) expect(g).toMatchObject(derivarDaUnidade(g));
      }

      const ativos = v18.table('ativos') as unknown as TabelaPorUnidade<DexieAsset>;
      expect(ids(await linhasDaUnidade(ativos, ALVO))).toEqual(['A', 'B', 'C']);
      const locais = v18.table('local_assets') as unknown as TabelaPorUnidade<DexieAsset>;
      expect(ids(await linhasDaUnidade(locais, ALVO))).toEqual(['A', 'B', 'C']);

      const antes = (await v18.table('ativos').toArray()) as Array<Record<string, unknown>>;
      await v18.transaction('rw', v18.table('ativos'), v18.table('local_assets'), (tx) =>
        migrarIndiceDaUnidade(tx)
      );
      expect(await v18.table('ativos').toArray()).toEqual(antes);
    } finally {
      v18.close();
    }
  });
});
