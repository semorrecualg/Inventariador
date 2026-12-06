// @vitest-environment jsdom
/**
 * Conta contábil no ponto ÚNICO de leitura da base local.
 *
 * Regressão: a linha do Dexie/planilha guarda o campo canónico `contacontabil`
 * (coluna 15); `conta_contabil` é só o alias de leitura do sync. Quem lia o
 * alias diretamente (ex.: a conciliação, através do mapeamento manual em
 * App.tsx) via a base inteira em «SEM CONTA». A normalização passa a viver em
 * `toReactAsset`, por onde passam todas as leituras da tabela de ativos.
 */
import 'fake-indexeddb/auto';
import { describe, it, expect, vi } from 'vitest';

vi.mock('../utils/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }
}));

import { toReactAsset } from '../services/localDbService';

// Linha como está gravada: sem o alias que a UI antiga esperava.
const linha = (campos: Record<string, unknown>): Record<string, unknown> => ({
  tenantid: 'CICOPAL',
  filial: '010101 CICOPAL GO',
  primarykey: 'PK-1',
  _is_deleted: 0,
  ...campos
});

describe('toReactAsset — conta contábil a partir do canónico', () => {
  it('preenche `conta_contabil` a partir de `contacontabil` quando o alias não existe', () => {
    const ativo = toReactAsset(linha({ contacontabil: '1.02.01.01.03' }));

    expect(ativo.contacontabil).toBe('1.02.01.01.03');
    expect(ativo.conta_contabil).toBe('1.02.01.01.03');
  });

  it('o canónico manda quando os dois campos divergem', () => {
    const ativo = toReactAsset(linha({
      contacontabil: '1.02.01.01.03',
      conta_contabil: '9.99.99.99.99'
    }));

    expect(ativo.contacontabil).toBe('1.02.01.01.03');
    expect(ativo.conta_contabil).toBe('1.02.01.01.03');
  });

  it('canónico vazio/espaços/`NULL` deixa valer o alias e limpa o espaço', () => {
    const vazio = toReactAsset(linha({ contacontabil: '', conta_contabil: '2.03.04.05' }));
    const espacos = toReactAsset(linha({ contacontabil: '   ', conta_contabil: '2.03.04.06' }));
    const nulo = toReactAsset(linha({ contacontabil: null, conta_contabil: '2.03.04.07' }));

    // Aliás literal `NULL` do sync não é conta; a UI decide «SEM CONTA».
    const textoNulo = toReactAsset(linha({ contacontabil: 'NULL' }));

    expect(vazio.conta_contabil).toBe('2.03.04.05');
    expect(espacos.contacontabil).toBe('2.03.04.06');
    expect(nulo.conta_contabil).toBe('2.03.04.07');
    expect(textoNulo.conta_contabil).toBe('NULL');
  });

  it('linha sem conta em nenhum dos campos fica vazia nos dois (não inventa conta)', () => {
    const ativo = toReactAsset(linha({ contacontabil: '', conta_contabil: undefined }));

    expect(ativo.contacontabil).toBe('');
    expect(ativo.conta_contabil).toBe('');
  });
});
