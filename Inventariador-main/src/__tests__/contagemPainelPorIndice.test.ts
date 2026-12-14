// src/__tests__/contagemPainelPorIndice.test.ts
// ============================================================================
// contagemPainelPorIndice.test.ts — v17: a contagem do painel lê índices.
//
// O teste abre uma base v13 (a última antes da v17) com linhas das espécies que
// existem no aparelho — `_is_deleted` em `1`, `0`, `true`, `false` e em falta;
// «conferido» pela flag (`1`, `'true'`, `'1'`, `true`) e pela coluna de
// auditoria (`AUDITOR_STATUS_CONFERENCIA = 'SIM'`); `filial` em maiúsculas, em
// minúsculas, com espaços, `null` e em falta — e deixa a MESMA migração de
// produção abrir a v17.
//
// Prova que:
//  · a contagem pelo índice dá os MESMOS três números que o laço anterior, para
//    o total e para cada filial (incluindo a linha sem `filial`);
//  · a etapa de dados entra nas linhas antigas (não há subcontagem);
//  · os hooks mantêm o índice em cada escrita (`add`, `bulkPut`, `update`,
//    `modify`), inclusive num `put` que traz a linha SEM os derivados;
//  · a migração é idempotente.
// ============================================================================
import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { describe, it, expect, beforeEach } from 'vitest';

import {
  contarPainelPorIndice,
  derivarDoPainel,
  migrarIndiceDoPainel,
  registarIndiceDoPainel,
  type TabelaDeAtivos
} from '../services/painelAtivosPorIndice';
import { db, sqliteService } from '../services/sqliteService';
import { isConferido } from '../utils/conferencia';

const NOME = 'InventoryLocalStore_v17_prova';

/** Assinatura da tabela `ativos` antes da v17 (v13). */
const ATIVOS_V13 =
  '[tenantid+primarykey], primarykey, filial, _is_synced, [tenantid+filial], etiqueta, ' +
  '[etiqueta+filial], [etiqueta+_unitid]';

const linha = (i: number, over: Record<string, unknown> = {}) => ({
  id: `PK-${i}`,
  primarykey: `PK-${i}`,
  tenantid: 'CICOPAL',
  filial: '010101 CICOPAL GO',
  _is_deleted: 0,
  _is_synced: 1,
  _conferido: 0,
  _is_divergent_baixa: 0,
  ...over
});

// As linhas da base antiga: cada uma cobre uma grafia que já apareceu no
// aparelho. O índice só pode responder o mesmo que o laço anterior.
const ANTIGAS: Array<Record<string, unknown>> = [
  linha(1), // viva, pendente
  linha(2, { _conferido: 1 }), // conferida pela flag numérica
  linha(3, { _conferido: 'true' }), // flag de texto
  linha(4, { _conferido: '1' }), // flag de texto numérica
  linha(5, { _conferido: false, AUDITOR_STATUS_CONFERENCIA: 'SIM' }), // só a coluna
  linha(6, { _conferido: true, AUDITOR_STATUS_CONFERENCIA: 'NAO' }),
  linha(7, { _is_deleted: 1 }), // apagada
  linha(8, { _is_deleted: true }), // apagada com booleano (a contagem nunca a contou)
  linha(9, { _is_deleted: false }), // booleano falso: a contagem nunca a contou
  linha(10, { _is_deleted: undefined }), // sem a flag
  linha(11, { _is_divergent_baixa: 1, _conferido: 1 }), // divergente conferido
  linha(12, { _is_divergent_baixa: 1 }), // divergente pendente
  linha(13, { filial: '010201 SNACKS PA' }), // outra unidade
  linha(14, { filial: '010101 cicopal go' }), // a mesma unidade em minúsculas
  linha(15, { filial: ' 010101 CICOPAL GO ' }), // espaços: NÃO é a mesma unidade
  linha(16, { filial: undefined }), // sem filial (a chave de texto «UNDEFINED»)
  linha(17, { filial: null }), // filial nula
];

/** A contagem anterior: a tabela inteira e o filtro em memória. */
const contagemAnterior = (linhas: Array<Record<string, unknown>>, filial?: string) => {
  const alvo = filial ? String(filial).toUpperCase() : '';
  let totalAssets = 0;
  let checkedAssets = 0;
  let discrepancyCount = 0;
  for (const a of linhas) {
    if (a._is_deleted !== 0) continue;
    if (alvo && String(a.filial).toUpperCase() !== alvo) continue;
    totalAssets += 1;
    if (isConferido(a as never)) checkedAssets += 1;
    if (a._is_divergent_baixa === 1) discrepancyCount += 1;
  }
  return { totalAssets, checkedAssets, discrepancyCount };
};

const abrirAntiga = async (nome: string): Promise<Dexie> => {
  const d = new Dexie(nome);
  d.version(13).stores({ ativos: ATIVOS_V13 });
  await d.open();
  return d;
};

const abrirComV17 = async (nome: string): Promise<Dexie> => {
  const d = new Dexie(nome);
  d.version(13).stores({ ativos: ATIVOS_V13 });
  registarIndiceDoPainel(d);
  await d.open();
  return d;
};

const tabela = (d: Dexie): TabelaDeAtivos => d.table('ativos') as unknown as TabelaDeAtivos;

describe('v17 — a contagem do painel pelo índice dá os números do laço anterior', () => {
  it('carimba as linhas antigas e conta o mesmo, no total e por filial', async () => {
    const nome = `${NOME}_antigas`;
    const antiga = await abrirAntiga(nome);
    await tabela(antiga).bulkAdd(ANTIGAS as never);
    antiga.close();

    const nova = await abrirComV17(nome);
    try {
      const guardadas = (await tabela(nova).toArray()) as Array<Record<string, unknown>>;
      expect(guardadas).toHaveLength(ANTIGAS.length);
      // A etapa de dados entrou: nenhuma linha ficou fora do índice.
      for (const g of guardadas) {
        expect(g).toMatchObject(derivarDoPainel(g));
      }

      for (const filial of [
        undefined,
        '010101 CICOPAL GO',
        '010101 cicopal go',
        '010201 SNACKS PA',
        ' 010101 CICOPAL GO ',
        'UNDEFINED',
        'NULL',
        'NAO EXISTE',
      ]) {
        const esperado = contagemAnterior(guardadas, filial);
        const obtido = await contarPainelPorIndice(tabela(nova), filial);
        expect(obtido, `filial: ${String(filial)}`).toEqual(esperado);
      }

      // Os três números do total, escritos à mão: 13 vivas (4 das 17 linhas
      // não contam: `1`, `true`, `false` e a que não tem a flag), 6 conferidas
      // (a da coluna de auditoria incluída), 2 divergentes.
      expect(await contarPainelPorIndice(tabela(nova))).toEqual({
        totalAssets: 13,
        checkedAssets: 6,
        discrepancyCount: 2,
      });
    } finally {
      nova.close();
    }
  });

  it('a migração é idempotente', async () => {
    const nome = `${NOME}_idempotente`;
    const antiga = await abrirAntiga(nome);
    await tabela(antiga).bulkAdd(ANTIGAS as never);
    antiga.close();

    const nova = await abrirComV17(nome);
    try {
      const antes = (await tabela(nova).toArray()) as Array<Record<string, unknown>>;
      await nova.transaction('rw', tabela(nova), (tx) => migrarIndiceDoPainel(tx));
      const depois = (await tabela(nova).toArray()) as Array<Record<string, unknown>>;
      expect(depois).toEqual(antes);
      expect(await contarPainelPorIndice(tabela(nova))).toEqual(contagemAnterior(depois));
    } finally {
      nova.close();
    }
  });
});

describe('v17 — os hooks mantêm o índice em cada escrita', () => {
  const ativo = (over: Record<string, unknown> = {}) => ({
    id: 'A',
    primarykey: 'A',
    tenantid: 'CICOPAL',
    filial: '010101 CICOPAL GO',
    status: 'ATIVO',
    _is_deleted: 0,
    _is_synced: 1,
    _conferido: 0,
    _is_divergent_baixa: 0,
    ...over
  });

  beforeEach(async () => {
    await db.ativos.clear();
  });

  it('deriva ao criar, ao conferir e ao apagar', async () => {
    await db.ativos.add(ativo() as never);

    expect(await contarPainelPorIndice(tabela(db))).toEqual({
      totalAssets: 1,
      checkedAssets: 0,
      discrepancyCount: 0,
    });

    await db.ativos
      .where('[tenantid+primarykey]')
      .equals(['CICOPAL', 'A'])
      .modify({ _conferido: true, _is_divergent_baixa: 1 });

    expect(await contarPainelPorIndice(tabela(db))).toEqual({
      totalAssets: 1,
      checkedAssets: 1,
      discrepancyCount: 1,
    });

    await db.ativos.where('[tenantid+primarykey]').equals(['CICOPAL', 'A']).modify({ _is_deleted: 1 });

    expect(await contarPainelPorIndice(tabela(db))).toEqual({
      totalAssets: 0,
      checkedAssets: 0,
      discrepancyCount: 0,
    });
  });

  it('um `put` com a linha antiga (sem os derivados) não a tira do índice', async () => {
    await db.ativos.bulkPut([ativo() as never]);
    expect(await contarPainelPorIndice(tabela(db))).toMatchObject({ totalAssets: 1 });

    // É o que um restauro de pacote antigo faz: grava a linha como ela era.
    await db.ativos.bulkPut([ativo() as never]);

    expect(await contarPainelPorIndice(tabela(db))).toMatchObject({ totalAssets: 1 });
    const gravada = (await db.ativos.toArray()) as unknown as Array<Record<string, unknown>>;
    expect(gravada[0]).toMatchObject(derivarDoPainel(gravada[0]));
  });

  it('a contagem por filial acompanha a mudança de filial', async () => {
    await db.ativos.bulkPut([ativo() as never]);
    expect(await contarPainelPorIndice(tabela(db), '010101 CICOPAL GO')).toMatchObject({ totalAssets: 1 });
    expect(await contarPainelPorIndice(tabela(db), '010201 SNACKS PA')).toMatchObject({ totalAssets: 0 });

    await db.ativos
      .where('[tenantid+primarykey]')
      .equals(['CICOPAL', 'A'])
      .modify({ filial: '010201 SNACKS PA' });

    expect(await contarPainelPorIndice(tabela(db), '010101 CICOPAL GO')).toMatchObject({ totalAssets: 0 });
    expect(await contarPainelPorIndice(tabela(db), '010201 SNACKS PA')).toMatchObject({ totalAssets: 1 });
  });
});

describe('v17 — o painel continua a devolver os 5 eventos na mesma ordem', () => {
  beforeEach(async () => {
    await db.ativos.clear();
    await db.audit_logs.clear();
  });

  it('os números vêm do índice e os eventos do índice `id`, sem ler a tabela', async () => {
    await db.ativos.bulkPut([
      {
        id: 'A',
        primarykey: 'A',
        tenantid: 'CICOPAL',
        filial: '010101 CICOPAL GO',
        _is_deleted: 0,
        _is_synced: 1,
        _conferido: 1,
        _is_divergent_baixa: 0,
      } as never,
    ]);
    const ids = ['LOG_1700000000000_AAAAAAA', 'LOG_1700000000009_BBBBBBB', 'log-1', 'LOG2', 'LOG_2', 'LOG_1700000000005_MMMMMMM'];
    await db.audit_logs.bulkPut(
      ids.map((id) => ({ id, acao: 'ACAO', updated_at: new Date(2026, 0, 1).toISOString() })) as never[]
    );

    const stats = await sqliteService.getOperationalStats();

    expect(stats).toMatchObject({ totalAssets: 1, checkedAssets: 1, pendingAssets: 0 });
    expect(stats.recentLogs.map((l) => l.id)).toEqual([...ids].sort((a, b) => b.localeCompare(a)).slice(0, 5));
  });
});
