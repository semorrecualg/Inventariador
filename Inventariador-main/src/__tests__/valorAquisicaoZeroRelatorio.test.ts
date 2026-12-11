import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { db } from '../services/sqliteService';
import { relatorioValorZero, resumoDoRelatorio } from '../services/valorAquisicaoZeroRelatorio';

/**
 * A tabela real tem milhares de ativos. Carregá-la com `toArray()` enchia a
 * memória do telemóvel. Estes testes garantem a leitura pelo cursor e o
 * resultado correto numa base grande.
 */

const FONTE = readFileSync('src/services/valorAquisicaoZeroRelatorio.ts', 'utf8');

const linha = (
  indice: number,
  valorDaColuna: number,
  textoPlanilha: string
): Record<string, unknown> => ({
  tenantid: 'CICOPAL',
  primarykey: `PK-${String(indice).padStart(5, '0')}`,
  id: `PK-${String(indice).padStart(5, '0')}`,
  filial: '010101_CICOPAL_GO',
  etiqueta: `000${indice}`,
  descricaodoativo: `ATIVO ${indice}`,
  vlraquisic: valorDaColuna,
  _sourceRow: { vlraquisic: textoPlanilha },
  _is_deleted: 0
});

const gravar = (linhas: Array<Record<string, unknown>>) =>
  db.ativos.bulkPut(linhas as unknown as Parameters<typeof db.ativos.bulkPut>[0]);

describe('relatorioValorZero — leitura por cursor', () => {
  beforeEach(async () => {
    await db.ativos.clear();
  });

  it('não carrega a tabela inteira para memória', () => {
    expect(FONTE).not.toContain('db.ativos.toArray()');
    expect(FONTE).toContain('db.ativos.toCollection().each(');
  });

  it('lê 1200 ativos e separa o ficheiro da leitura', async () => {
    const linhas: Array<Record<string, unknown>> = [];
    for (let i = 0; i < 900; i += 1) linhas.push(linha(i, 1500, '1.500,00'));
    for (let i = 900; i < 1000; i += 1) linhas.push(linha(i, 0, '1.234,56'));
    for (let i = 1000; i < 1200; i += 1) linhas.push(linha(i, 0, ''));
    await gravar(linhas);

    const relatorio = await relatorioValorZero();

    expect(relatorio.totalLidos).toBe(1200);
    expect(relatorio.linhas).toHaveLength(300);
    expect(resumoDoRelatorio(relatorio)).toEqual({ total: 300, ficheiro: 200, leitura: 100 });
    expect(relatorio.linhasDeLog[0]).toContain('1200 registo(s) lido(s)');
    // Ordenado por filial e chave, mesmo lido fora de ordem.
    expect(relatorio.linhas[0].primarykey).toBe('PK-00900');
  });

  it('uma base vazia devolve relatório vazio', async () => {
    const relatorio = await relatorioValorZero();
    expect(relatorio.totalLidos).toBe(0);
    expect(relatorio.linhas).toEqual([]);
    expect(resumoDoRelatorio(relatorio)).toEqual({ total: 0, ficheiro: 0, leitura: 0 });
  });
});
