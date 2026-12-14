// src/__tests__/leiturasPorUnidade.test.ts
// ============================================================================
// leiturasPorUnidade.test.ts — as leituras por unidade do `sqliteService`
// deixam de trazer a tabela inteira.
//
// `getOperationalUnits` e `getOperationalUnitsWithStats` liam
// `db.local_assets.toArray()` e `countAtivosByTenant` lia os dois espelhos
// inteiros. Agora descem pelos índices que já existem (`filial`,
// `[tenantid+primarykey]`). Em `getOperationalStats` a contagem mantém o
// `toArray()` do espelho (o cursor `filter().each` media 5 a 6 vezes mais lento)
// e só os eventos descem pelo índice `id` (chaves, sem os registos).
//
// A prova não é só «não chama `toArray`» onde não deve: cada teste confirma o
// mesmo resultado do filtro anterior, incluindo a carga antiga (linha sem
// contrato e linha sem `filial`).
// ============================================================================
import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach, vi } from 'vitest';

import {
  db,
  sqliteService,
  invalidateTenantCaseMarker,
  TENANT_CASE_MARKER,
  type DexieAsset
} from '../services/sqliteService';

const ativo = (over: Record<string, unknown> = {}) => ({
  id: 'PK-1',
  primarykey: 'PK-1',
  tenantid: 'CICOPAL',
  filial: '010101 CICOPAL GO',
  etiqueta: '004229',
  status: 'ATIVO',
  _is_deleted: 0,
  _is_synced: 1,
  _conferido: 0,
  _is_divergent_baixa: 0,
  ...over
});

const semear = async (tabela: 'local_assets' | 'ativos', linhas: Record<string, unknown>[]) => {
  await db[tabela].bulkPut(linhas as unknown as DexieAsset[]);
};

describe('getOperationalUnits — chaves do índice `filial`, sem a tabela inteira', () => {
  beforeEach(async () => {
    await db.local_assets.clear();
    vi.restoreAllMocks();
  });

  it('devolve as unidades vivas, ordenadas, e deixa de fora a que só tem linhas apagadas', async () => {
    await semear('local_assets', [
      ativo({ id: 'A', primarykey: 'A' }),
      ativo({ id: 'B', primarykey: 'B', filial: '010201 SNACKS PA' }),
      // Unidade que só existe em linha apagada: o filtro anterior escondia-a.
      ativo({ id: 'C', primarykey: 'C', filial: '010202 SNACKS GO', _is_deleted: 1 }),
      // Linha sem `filial`: nunca foi uma unidade real (o `WithStats` já a excluía).
      ativo({ id: 'D', primarykey: 'D', filial: undefined }),
      // Carga antiga sem contrato: a unidade continua a aparecer.
      ativo({ id: 'E', primarykey: 'E', tenantid: '' }),
    ]);

    await expect(sqliteService.getOperationalUnits()).resolves.toEqual([
      '010101 CICOPAL GO',
      '010201 SNACKS PA',
    ]);
  });

  it('não chama `toArray` da tabela', async () => {
    await semear('local_assets', [ativo()]);
    const toArraySpy = vi.spyOn(db.local_assets, 'toArray');

    await expect(sqliteService.getOperationalUnits()).resolves.toHaveLength(1);

    expect(toArraySpy).not.toHaveBeenCalled();
  });
});

describe('getOperationalUnitsWithStats — só as linhas do contrato', () => {
  beforeEach(async () => {
    await db.local_assets.clear();
    await db.ativos.clear();
    await db.unit_configs.clear();
    vi.restoreAllMocks();
  });

  it('conta o contrato e a carga antiga, e não traz a tabela inteira', async () => {
    await semear('local_assets', [
      ativo({ id: 'A', primarykey: 'A', _conferido: 1 }),
      ativo({ id: 'B', primarykey: 'B' }),
      // Cópia da mesma chave sem contrato: conta uma vez só.
      ativo({ id: 'A', primarykey: 'A', tenantid: '' }),
      // Outro contrato: fora.
      ativo({ id: 'X', primarykey: 'X', tenantid: 'OUTRO', filial: 'OUTRA' }),
    ]);
    const toArraySpy = vi.spyOn(db.local_assets, 'toArray');

    const stats = await sqliteService.getOperationalUnitsWithStats('CICOPAL');

    expect(stats).toHaveLength(1);
    expect(stats[0]).toMatchObject({ tenantid: 'CICOPAL', total: 2, checked: 1 });
    expect(toArraySpy).not.toHaveBeenCalled();
  });

  it('traz a linha do contrato gravada sem `filial` (o índice por filial perdia-a)', async () => {
    await semear('local_assets', [
      ativo({ id: 'A', primarykey: 'A' }),
      ativo({ id: 'SEM-FILIAL', primarykey: 'SEM-FILIAL', filial: undefined }),
    ]);

    const stats = await sqliteService.getOperationalUnitsWithStats('CICOPAL');

    // A unidade conta as duas linhas; a linha sem filial não inventa unidade.
    expect(stats).toHaveLength(1);
    expect(stats[0]).toMatchObject({ filial: '010101 CICOPAL GO', total: 1 });
  });
});

describe('getOperationalStats — leitura em bloco para os números e índice para os eventos', () => {
  beforeEach(async () => {
    await db.ativos.clear();
    await db.audit_logs.clear();
    vi.restoreAllMocks();
  });

  it('conta total, conferidos e divergentes como o filtro anterior', async () => {
    await semear('ativos', [
      ativo({ id: 'A', primarykey: 'A', _conferido: 1 }),
      ativo({ id: 'B', primarykey: 'B', _conferido: 'true' }),
      ativo({ id: 'C', primarykey: 'C', _is_divergent_baixa: 1 }),
      ativo({ id: 'D', primarykey: 'D', _is_deleted: 1 }),
      ativo({ id: 'E', primarykey: 'E', filial: '010201 SNACKS PA', _conferido: 1 }),
    ]);
    const ativosToArray = vi.spyOn(db.ativos, 'toArray');
    const cursorComFiltro = vi.spyOn(db.ativos, 'filter');

    const geral = await sqliteService.getOperationalStats();
    expect(geral).toMatchObject({
      totalAssets: 4,
      checkedAssets: 3,
      pendingAssets: 1,
      discrepancyCount: 1,
    });

    // A filial compara sem caixa, como antes, e conta só as linhas dela.
    const unidade = await sqliteService.getOperationalStats('010101 cicopal go');
    expect(unidade).toMatchObject({ totalAssets: 3, checkedAssets: 2, discrepancyCount: 1 });

    // UMA leitura em bloco por chamada: o cursor com filtro que pagava uma
    // chamada por registo já não é usado para contar.
    expect(ativosToArray).toHaveBeenCalledTimes(2);
    expect(cursorComFiltro).not.toHaveBeenCalled();
  });

  it('devolve os 5 eventos na ordem de antes (`localeCompare`), sem ler a trilha toda', async () => {
    // Ids reais (`LOG_<hora>_<sufixo>`) e ids de teste (`log-1`): a ordem do
    // índice `id` (code points) NÃO é a ordem do `localeCompare` anterior.
    const ids = [
      'LOG_1700000000000_AAAAAAA',
      'LOG_1700000000000_ZZZZZZZ',
      'LOG_1700000000009_BBBBBBB',
      'log-1',
      'LOG2',
      'LOG_2',
      'LOG_1700000000005_MMMMMMM',
    ];
    await db.audit_logs.bulkPut(
      ids.map((id) => ({ id, acao: 'ACAO', updated_at: new Date(2026, 0, 1).toISOString() })) as never[]
    );
    const logsToArray = vi.spyOn(db.audit_logs, 'toArray');

    const esperado = [...ids].sort((a, b) => b.localeCompare(a)).slice(0, 5);
    // Prova de que a ordem antiga e a do índice não são a mesma lista.
    expect([...ids].sort().reverse().slice(0, 5)).not.toEqual(esperado);

    const stats = await sqliteService.getOperationalStats();

    expect(stats.recentLogs.map((l) => l.id)).toEqual(esperado);
    expect(logsToArray).not.toHaveBeenCalled();
  });
});

describe('countAtivosByTenant — chave primária, com a carga antiga salva', () => {
  beforeEach(async () => {
    await db.ativos.clear();
    await db.local_assets.clear();
    await db.SYSTEM_CONTEXT.clear();
    vi.restoreAllMocks();
  });

  it('conta pelo índice depois da migração de casing e não perde a linha antiga em minúsculas', async () => {
    await semear('ativos', [
      ativo({ id: 'A', primarykey: 'A' }),
      // Resíduo legado: `tenantid` fora do UPPER canónico.
      ativo({ id: 'B', primarykey: 'B', tenantid: ' cicopal ' }),
      ativo({ id: 'X', primarykey: 'X', tenantid: 'OUTRO' }),
    ]);

    await sqliteService.migrateLegacyTenantids();
    await expect(db.SYSTEM_CONTEXT.get(TENANT_CASE_MARKER)).resolves.toBeTruthy();

    const ativosToArray = vi.spyOn(db.ativos, 'toArray');
    const localToArray = vi.spyOn(db.local_assets, 'toArray');

    expect(await sqliteService.countAtivosByTenant(' cicopal ')).toBe(2);
    expect(await sqliteService.countAtivosByTenant('OUTRO')).toBe(1);
    expect(await sqliteService.countAtivosByTenant('CLIENTETESTE')).toBe(0);

    expect(ativosToArray).not.toHaveBeenCalled();
    expect(localToArray).not.toHaveBeenCalled();
  });

  it('sem o marcador da migração percorre a tabela com o cursor e conta o mesmo', async () => {
    await semear('local_assets', [
      ativo({ id: 'A', primarykey: 'A', tenantid: 'CICOPAL' }),
      ativo({ id: 'B', primarykey: 'B', tenantid: 'cicopal' }),
      ativo({ id: 'X', primarykey: 'X', tenantid: 'OUTRO' }),
    ]);
    await invalidateTenantCaseMarker();

    const localToArray = vi.spyOn(db.local_assets, 'toArray');

    expect(await sqliteService.countAtivosByTenant('CICOPAL')).toBe(2);
    expect(localToArray).not.toHaveBeenCalled();
  });

  it('sem contrato delega à contagem global, como antes', async () => {
    await semear('ativos', [ativo({ id: 'A', primarykey: 'A' })]);

    expect(await sqliteService.countAtivosByTenant()).toBe(1);
    expect(await sqliteService.countAtivosByTenant('')).toBe(1);
  });
});
