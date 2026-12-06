// @vitest-environment node
// ============================================================================
// avaliacaoOrigemHistorico.test.ts — a avaliação pura, com dados sintéticos
//
// É a regra que o painel de diagnóstico (Gestor de Base) e o script
// `scripts/avaliar-origem-historico.mjs` aplicam: dos conferidos sem carimbo,
// quem tem prova do ecrã no `_history`, quem é ambíguo e quem não tem prova.
// ============================================================================
import { describe, it, expect } from 'vitest';
import {
  avaliarOrigemNoHistorico,
  formatarRelatorioOrigem
} from '../utils/avaliacaoOrigemHistorico';

const entrada = (ecra: string, origin: string) => ({
  action: ecra === 'ACCOUNT_RECONCILIATION' ? 'BULK_UPDATE' : 'UPDATE',
  details: `Item atualizado no local SALA 1 via ${ecra}`,
  origin
});

const conferido = (primarykey: string, extra: Record<string, unknown> = {}) => ({
  primarykey,
  etiqueta: primarykey,
  _conferido: 1,
  _history: [],
  ...extra
});

/**
 * 8 ativos: 1 carimbado, 2 com prova 600, 1 com prova 200, 1 com prova 800,
 * 1 ambíguo (200 e 600), 1 sem prova, 1 ilegível e 1 por conferir.
 */
const AMOSTRA = [
  conferido('A1', { _origemConferencia: '600' }),
  conferido('A2', { _history: [entrada('ACCOUNT_RECONCILIATION', '600')] }),
  conferido('A3', { _origemTransacao: '600', _history: [entrada('INVENTORY', '200')] }),
  conferido('A4', {
    _history: [entrada('ACCOUNT_RECONCILIATION', '600'), entrada('INVENTORY', '200')]
  }),
  conferido('A5', {
    // O `_history` também chega serializado (linha de Dexie/planilha).
    _conferido: '1',
    _history: JSON.stringify([entrada('ACCOUNT_RECONCILIATION', '600')])
  }),
  conferido('A6', { _history: [entrada('IMPAIRMENT_AUTOMATION', '800')] }),
  { primarykey: 'A7', etiqueta: 'A7', _conferido: 1, _history: 'texto-solto' },
  { primarykey: 'A8', etiqueta: 'A8', AUDITOR_STATUS_CONFERENCIA: 'SIM', _history: [] },
  { primarykey: 'A9', etiqueta: 'A9', _conferido: 0, status: 'EM USO', _history: [] }
];

describe('avaliarOrigemNoHistorico — baldes da prova', () => {
  it('separa carimbo, prova única por código, ambíguo, sem prova e ilegível', () => {
    const relatorio = avaliarOrigemNoHistorico(AMOSTRA);

    expect(relatorio.ativos).toBe(9);
    expect(relatorio.idsRepetidos).toBe(0);
    expect(relatorio.conferidos).toBe(8); // A9 fica de fora
    expect(relatorio.naoConferidos).toBe(1);
    expect(relatorio.carimbados).toBe(1);
    expect(relatorio.candidatos).toBe(7);
    expect(relatorio.provaUnica).toEqual({ '200': 1, '400': 0, '600': 2, '800': 1 });
    expect(relatorio.ambiguos).toBe(1);
    expect(relatorio.semProva).toBe(1);
    expect(relatorio.historicoIlegivel).toBe(1);
    expect(relatorio.contradicoes).toBe(1);
    expect(relatorio.exemplos.ambiguos).toEqual(['A4[200/600]']);
    expect(relatorio.exemplos.contradicoes).toEqual(['A3[200≠600]']);
    expect(relatorio.exemplos.semProva).toEqual(['A8']);
  });

  it('conta ids repetidos e não altera a lista recebida', () => {
    const antes = JSON.stringify(AMOSTRA);

    const relatorio = avaliarOrigemNoHistorico([...AMOSTRA, conferido('A1')]);

    expect(relatorio.idsRepetidos).toBe(1);
    expect(JSON.stringify(AMOSTRA)).toBe(antes);
  });

  it('formata o relatório com os totais e o aviso de «sem prova»', () => {
    const linhas = formatarRelatorioOrigem(avaliarOrigemNoHistorico(AMOSTRA)).join('\n');

    expect(linhas).toContain('Ativos no aparelho: 9');
    expect(linhas).toContain('Conferidos: 8 · sem conferência: 1');
    expect(linhas).toContain('Já com carimbo de ecrã: 1');
    expect(linhas).toContain('Candidatos a backfill: 7');
    expect(linhas).toContain('Prova única 200 (inventário): 1');
    expect(linhas).toContain('Prova única 600 (conciliação): 2');
    expect(linhas).toContain('Prova única 800 (impairment): 1');
    expect(linhas).toContain('Ambíguo (dois ecrãs ou mais): 1');
    expect(linhas).toContain('Sem prova nenhuma no histórico: 1');
    expect(linhas).toContain('Histórico presente mas ilegível: 1');
    expect(linhas).toContain('Prova a contradizer a última transação: 1');
  });
});
