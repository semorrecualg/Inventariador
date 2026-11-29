// filaEnvioDiagnostico.test.ts — «N por enviar» sem dizer o que prende cada um.
// O diagnóstico tem de separar os grupos que o operador pode resolver (outro
// contrato/filial, recusa, recuo, regra fiscal, sem chave) e dizer quando o que
// falta não são dados na nuvem, mas o selo local.
import { describe, expect, it } from 'vitest';
import {
  diagnosticarPendentes,
  formatarDiagnosticoFila,
  type EntradaDaOutbox,
  type PendenteDaFila
} from '../utils/filaEnvioDiagnostico';

const SESSAO = { tenantid: 'CICOPAL', filial: '010101' };
const AGORA = Date.parse('2026-11-29T23:10:00Z');

const pendente = (over: Partial<PendenteDaFila> = {}): PendenteDaFila => ({
  primarykey: 'PK-1',
  tenantid: 'CICOPAL',
  filial: '010101',
  ...over
});

const entrada = (over: Partial<EntradaDaOutbox> = {}): EntradaDaOutbox => ({
  primarykey: 'PK-1',
  tenantid: 'CICOPAL',
  status: 'PENDENTE',
  attempts: 0,
  next_attempt_at: 0,
  last_error: null,
  ...over
});

describe('diagnosticarPendentes — os grupos que explicam a fila', () => {
  const pendentes: PendenteDaFila[] = [
    pendente({ primarykey: 'PK-NUNCA' }),                                    // sem outbox
    pendente({ primarykey: 'PK-RECUO' }),
    pendente({
      primarykey: 'PK-RECUSA',
      _syncFailReason: 'Erro Supabase: [42501] sessão válida — falta o GRANT em assets',
      _syncFailAt: '2026-11-29T22:00:00.000Z'
    }),
    pendente({ primarykey: 'PK-PRONTO' }),
    pendente({ primarykey: 'PK-FISCAL', contacontabil: '131105001' }),
    pendente({ primarykey: '', id: '' }),                                     // sem chave
    pendente({ primarykey: 'PK-OUTRO-CONTRATO', tenantid: 'OUTRA' }),
    pendente({ primarykey: 'PK-OUTRA-FILIAL', filial: '020202' }),
    // A filial da sessão pode vir escrita por extenso: o prefixo numérico vale.
    pendente({ primarykey: 'PK-FILIAL-EXTENSO', filial: '010101 CICOPAL GO' })
  ];
  const outbox: EntradaDaOutbox[] = [
    entrada({ primarykey: 'PK-RECUO', status: 'FALHA', attempts: 3, next_attempt_at: AGORA + 60_000, last_error: 'tempo esgotado' }),
    entrada({ primarykey: 'PK-RECUSA', status: 'FALHA', attempts: 1, next_attempt_at: 0 }),
    entrada({ primarykey: 'PK-PRONTO' }),
    entrada({ primarykey: 'PK-FISCAL' }),
    entrada({ primarykey: 'PK-FILIAL-EXTENSO' })
  ];

  const diag = diagnosticarPendentes({ pendentes, outbox, sessao: SESSAO, agora: AGORA });

  it('conta a fila inteira e separa a sessão do resto', () => {
    expect(diag.total).toBe(9);
    expect(diag.naSessao).toBe(6);
    expect(diag.foraDaSessao).toBe(2);
    expect(diag.semChave).toBe(1);
    expect(diag.origensForaDaSessao).toEqual([
      { origem: 'CICOPAL / 020202', total: 1 },
      { origem: 'OUTRA / 010101', total: 1 }
    ]);
  });

  it('reconhece a filial da sessão escrita por extenso', () => {
    expect(diag.chavesDaSessao).toContain('PK-FILIAL-EXTENSO');
  });

  it('classifica recuo, recusa, regra fiscal, nunca tentado e pronto', () => {
    expect(diag.emRecuo).toBe(1);
    expect(diag.proximaTentativaEm).toBe(AGORA + 60_000);
    expect(diag.regraFiscal).toBe(1);
    expect(diag.nuncaTentados).toBe(1);
    expect(diag.recusados).toBe(2); // carimbo no registo + last_error da outbox
    expect(diag.prontos).toBe(3);   // PRONTO, FILIAL-EXTENSO e RECUSA (recuo já passou)
  });

  it('agrupa as recusas por motivo, com a data da mais recente', () => {
    expect(diag.motivos.map((m) => m.motivo).sort()).toEqual([
      'Erro Supabase: [42501] sessão válida — falta o GRANT em assets',
      'tempo esgotado'
    ]);
    const carimbada = diag.motivos.find((m) => m.motivo.includes('42501'));
    expect(carimbada).toMatchObject({
      total: 1,
      ultimaEm: '2026-11-29T22:00:00.000Z'
    });
    expect(diag.motivos.every((m) => m.total === 1)).toBe(true);
  });

  it('resume a outbox', () => {
    expect(diag.outbox).toEqual({ total: 5, pendentes: 3, falhas: 2 });
  });

  it('não inventa comparação com a nuvem quando ela não foi feita', () => {
    expect(diag.naNuvem).toBeNull();
    expect(diag.ausentesNaNuvem).toBeNull();
  });
});

describe('formatarDiagnosticoFila — o que o Gestor escreve no log', () => {
  const base = diagnosticarPendentes({
    pendentes: [
      pendente({ primarykey: 'PK-1' }),
      pendente({ primarykey: 'PK-2' }),
      pendente({ primarykey: 'PK-3', tenantid: 'OUTRA' })
    ],
    outbox: [entrada({ primarykey: 'PK-1' }), entrada({ primarykey: 'PK-2', next_attempt_at: AGORA + 3_600_000 })],
    sessao: SESSAO,
    agora: AGORA
  });

  it('explica a fila e a sessão em linhas [SRE_FILA]', () => {
    const linhas = formatarDiagnosticoFila({ ...base, naNuvem: 1, ausentesNaNuvem: 1 }).linhas;
    const texto = linhas.join('\n');

    expect(texto).toContain('[SRE_FILA] 3 ativo(s) com _is_synced=0 · sessão CICOPAL / 010101');
    expect(texto).toContain('2 desta sessão · 1 de outro contrato/filial: OUTRA / 010101 (1)');
    expect(texto).toContain('1 em recuo');
    expect(texto).toContain('[SRE_FILA] Nuvem: 1 de 2 já têm linha · 1 continuam ausentes lá.');
    expect(texto).toContain('[SRE_FILA] Outbox: 2 entrada(s)');
  });

  it('diz que não há dados em falta quando tudo já está na nuvem', () => {
    const diag = formatarDiagnosticoFila({ ...base, naNuvem: 2, ausentesNaNuvem: 0 });
    expect(diag.linhas.join('\n')).toContain('falta o selo local');
    expect(diag.resumo).toContain('todos já existem na nuvem');
  });

  it('explica quando a nuvem não foi comparada', () => {
    const diag = formatarDiagnosticoFila({ ...base, naNuvem: null, ausentesNaNuvem: null });
    expect(diag.linhas.join('\n')).toContain('Nuvem não comparada');
  });

  it('fila vazia não inventa grupos', () => {
    const vazio = formatarDiagnosticoFila(
      diagnosticarPendentes({ pendentes: [], outbox: [], sessao: SESSAO, agora: AGORA })
    );
    expect(vazio.linhas).toEqual([
      '[SRE_FILA] 0 ativo(s) com _is_synced=0 · sessão CICOPAL / 010101',
      '[SRE_FILA] Nada por enviar neste aparelho.'
    ]);
    expect(vazio.resumo).toContain('A fila está vazia');
  });

  it('a recusa mais frequente vai para o resumo', () => {
    const diag = formatarDiagnosticoFila(
      diagnosticarPendentes({
        pendentes: [pendente({ primarykey: 'PK-1', _syncFailReason: 'Erro Supabase: [42P10] falta o índice único' })],
        outbox: [entrada({ primarykey: 'PK-1', status: 'FALHA' })],
        sessao: SESSAO,
        agora: AGORA
      })
    );
    expect(diag.resumo).toContain('1 com recusa');
    expect(diag.resumo).toContain('42P10');
  });
});
