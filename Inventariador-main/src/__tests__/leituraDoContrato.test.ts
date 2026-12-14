// @vitest-environment jsdom
// ============================================================================
// leituraDoContrato.test.ts — as pantalhas leem o contrato pelo índice.
//
// O `App` (contagem + lista da unidade) e o painel master liam
// `db.ativos.toArray()` / `db.local_assets.toArray()` e filtravam o contrato em
// memória. A leitura passa a descer pela chave primária `[tenantid+primarykey]`,
// com duas faixas: o contrato e as linhas SEM contrato (`tenantid` vazio), que
// são a carga antiga. Nenhuma linha que o filtro antigo mostrava se perde — nem
// a linha gravada sem `filial`, que o índice `[tenantid+filial]` não indexa.
// ============================================================================
import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach, vi } from 'vitest';

import { db } from '../services/sqliteService';
import { linhasDoContrato } from '../services/leituraDoContrato';
import { getMasterDashboardStats } from '../services/dashboardService';

const linha = (over: Record<string, unknown> = {}) => ({
  id: 'PK-1',
  primarykey: 'PK-1',
  tenantid: 'CICOPAL',
  filial: '010101',
  etiqueta: '004229',
  status: 'ATIVO',
  _is_deleted: 0,
  _is_synced: 0,
  ...over,
});

describe('linhasDoContrato — chave [tenantid+primarykey], sem perder a carga antiga', () => {
  beforeEach(async () => {
    await db.local_assets.clear();
    await db.ativos.clear();
    vi.restoreAllMocks();
  });

  it('devolve o contrato e as linhas sem contrato, e deixa de fora outro contrato', async () => {
    await db.local_assets.bulkPut([
      linha({ id: 'A', primarykey: 'A' }),
      linha({ id: 'B', primarykey: 'B', filial: '010101 CICOPAL GO' }),
      // Carga antiga: gravada sem contrato. O filtro antigo mostrava-a.
      linha({ id: 'C', primarykey: 'C', tenantid: '' }),
      linha({ id: 'D', primarykey: 'D', tenantid: 'OUTRO' }),
      linha({ id: 'E', primarykey: 'E', filial: 'MATRIZ' }),
    ] as never[]);

    const linhas = await linhasDoContrato(db.local_assets, 'cicopal');

    expect(linhas.map((l) => l.id).sort()).toEqual(['A', 'B', 'C', 'E']);
  });

  it('traz a linha do contrato gravada sem `filial`, que o índice por filial perdia', async () => {
    await db.local_assets.bulkPut([
      linha({ id: 'A', primarykey: 'A' }),
      // Sem a chave `filial`: a Dexie não a indexa em `[tenantid+filial]`.
      linha({ id: 'SEM-FILIAL', primarykey: 'SEM-FILIAL', filial: undefined }),
      // Chave numérica: a faixa cobre-a, uma faixa de texto não.
      linha({ id: 7, primarykey: 7 }),
      // A carga antiga sem contrato e a de outro contrato continuam iguais.
      linha({ id: 'C', primarykey: 'C', tenantid: '' }),
      linha({ id: 'D', primarykey: 'D', tenantid: 'OUTRO', filial: undefined }),
    ] as never[]);

    const linhas = await linhasDoContrato(db.local_assets, 'CICOPAL');

    expect(linhas.map((l) => String(l.id)).sort()).toEqual(['7', 'A', 'C', 'SEM-FILIAL']);
  });

  it('lê pelo índice, sem trazer a tabela inteira', async () => {
    await db.local_assets.put(linha() as never);
    const toArraySpy = vi.spyOn(db.local_assets, 'toArray');

    await expect(linhasDoContrato(db.local_assets, 'CICOPAL')).resolves.toHaveLength(1);
    expect(toArraySpy).not.toHaveBeenCalled();
  });

  it('sem contrato resolvido devolve só as linhas sem contrato (quem chama decide)', async () => {
    await db.local_assets.bulkPut([
      linha({ id: 'A', primarykey: 'A' }),
      linha({ id: 'C', primarykey: 'C', tenantid: '' }),
    ] as never[]);

    const linhas = await linhasDoContrato(db.local_assets, '');

    expect(linhas.map((l) => l.id)).toEqual(['C']);
  });

  it('não repete a mesma linha lida nas duas faixas', async () => {
    await db.local_assets.bulkPut([linha({ id: 'A', primarykey: 'A' })] as never[]);

    const linhas = await linhasDoContrato(db.local_assets, 'CICOPAL');

    expect(linhas).toHaveLength(1);
  });
});

describe('painel master — mesma contagem, agora pelo índice', () => {
  beforeEach(async () => {
    await db.ativos.clear();
  });

  it('conta o contrato e ignora a linha sem contrato, como o filtro antigo', async () => {
    await db.ativos.bulkPut([
      linha({ id: 'A', primarykey: 'A', _conferido: 1 }),
      linha({ id: 'B', primarykey: 'B', filial: '010101 CICOPAL GO' }),
      linha({ id: 'C', primarykey: 'C', tenantid: '' }),
      linha({ id: 'D', primarykey: 'D', tenantid: 'OUTRO', _conferido: 1 }),
    ] as never);

    const stats = await getMasterDashboardStats('CICOPAL', 'auditor@empresa.com');

    expect(stats).toMatchObject({
      tenantid: 'CICOPAL',
      totalAtivos: 2,
      conferidoAtivos: 1,
      pendentesAtivos: 1,
      avancoPercent: 50,
    });
  });
});
