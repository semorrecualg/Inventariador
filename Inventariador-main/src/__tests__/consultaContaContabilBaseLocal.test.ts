// @vitest-environment jsdom
/**
 * Consulta — lista de contas do filtro a partir da base local.
 *
 * Regressão: quando o array recebido por prop vinha vazio, a Consulta lia a
 * tabela `ativos` crua e derivava a lista de contas de `conta_contabil`. As
 * linhas da base trazem o canónico `contacontabil`, pelo que o operador ficava
 * sem nenhuma conta para escolher no filtro.
 */
import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach, vi } from 'vitest';

vi.mock('../utils/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }
}));

vi.mock('../services/supabaseService', () => ({
  syncAssetsToCloudAndMark: vi.fn(),
  syncConfigToCloud: vi.fn()
}));

import { db } from '../services/sqliteService';
import { carregarAtivosDaBaseLocal } from '../services/consultationLocalSource';

const T = 'CICOPAL';
const F = '010101 CICOPAL GO';

const linhaCrua = (primarykey: string, contacontabil: unknown): Record<string, unknown> => ({
  id: primarykey,
  primarykey,
  tenantid: T,
  filial: F,
  status: 'ATIVO',
  etiqueta: primarykey,
  contacontabil
});

describe('Consulta — conta contábil a partir da base local', () => {
  beforeEach(async () => {
    await db.ativos.clear();
  });

  it('a linha crua do Dexie só tem o canónico; a leitura entrega a conta', async () => {
    await db.ativos.put(linhaCrua('A-1', '1.02.01.01.03') as never);

    // A linha como está gravada: sem o alias que a Consulta lia.
    const crua = (await db.ativos.where('[tenantid+filial]').equals([T, F]).toArray()) as unknown as Record<string, unknown>[];
    expect(crua[0].conta_contabil).toBeUndefined();
    expect(crua[0].contacontabil).toBe('1.02.01.01.03');

    const ativos = await carregarAtivosDaBaseLocal(T, F);

    expect(ativos).toHaveLength(1);
    expect(ativos[0].conta_contabil).toBe('1.02.01.01.03');
    expect(ativos[0].contacontabil).toBe('1.02.01.01.03');
  });

  it('não inventa conta para a linha sem conta em nenhum campo', async () => {
    await db.ativos.put(linhaCrua('A-2', '') as never);

    const ativos = await carregarAtivosDaBaseLocal(T, F);

    expect(ativos[0].conta_contabil).toBe('');
    expect(ativos[0].contacontabil).toBe('');
  });
});
