// ============================================================================
// pendentesRelatorio.test.ts — a lista nominal dos `_is_synced = 0`
//
// Sintoma de campo: o cartão diz «2.357 ativos para a Base Oficial» e o botão
// «Enviar» não muda nada. Sem a lista nominal não se sabe se falta enviar, se
// a nuvem recusou (e porquê) ou se o registo já lá está e falta só o selo.
// Estes testes fixam a classificação (mesma regra da fila), o CSV e o contrato
// de «só leitura» — e que o botão Enviar drena a fila real.
// ============================================================================
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  PENDENTES_CSV_COLUMNS,
  classificarPendentes,
  pendentesCsvFileName,
  pendentesParaCsv,
  type EnvelopeParaRelatorio,
  type PendenteParaRelatorio
} from '../utils/pendentesRelatorio';

const AGORA = Date.parse('2026-11-29T12:00:00.000Z');

const pendentes: PendenteParaRelatorio[] = [
  {
    primarykey: 'A-1',
    tenantid: 'CICOPAL',
    filial: '010101',
    etiqueta: 'ETQ 1',
    descricaodoativo: 'CADEIRA; AZUL',
    _syncFailAt: '2026-11-29T10:00:00.000Z',
    _syncFailReason: 'Erro Supabase: [42501] permission denied'
  },
  {
    primarykey: 'a 2',
    tenantid: 'CICOPAL',
    filial: '010101 CICOPAL GO'
  },
  { primarykey: 'B-3', tenantid: 'OUTRO', filial: '010101' },
  { primarykey: '', tenantid: 'CICOPAL', filial: '010101' },
  { primarykey: 'C-4', tenantid: 'CICOPAL', filial: '999999' }
];

const outbox: EnvelopeParaRelatorio[] = [
  {
    primarykey: 'A-1',
    tenantid: 'CICOPAL',
    attempts: 2,
    next_attempt_at: AGORA + 60_000,
    last_error: 'motivo antigo da outbox'
  },
  {
    primarykey: 'A2',
    tenantid: 'CICOPAL',
    attempts: 1,
    next_attempt_at: 0,
    last_error: 'tempo esgotado na fila de ativos'
  }
];

describe('classificarPendentes — quem está na sessão, por que e com que recuo', () => {
  const sessao = { tenantid: 'cicopal', filial: '010101' };

  it('usa a mesma regra de filial da fila e canonicaliza a chave', () => {
    const resultado = classificarPendentes({ pendentes, outbox, sessao, agora: AGORA });

    expect(resultado.total).toBe(5);
    expect(resultado.naSessao).toBe(2);
    expect(resultado.foraDaSessao).toBe(2);
    expect(resultado.semChave).toBe(1);
    expect(resultado.semSessao).toBe(false);
    // 'a 2' sobe como 'A2' (sanitizeAssetKey) — é a chave que o upsert usa.
    expect(resultado.linhas.map((linha) => linha.primarykey)).toEqual(['A-1', 'A2']);
  });

  it('prefere o carimbo da recusa ao last_error e conta tentativas e recuo', () => {
    const resultado = classificarPendentes({ pendentes, outbox, sessao, agora: AGORA });
    const [primeira, segunda] = resultado.linhas;

    expect(primeira.motivo).toContain('42501');
    expect(primeira.tentativas).toBe(2);
    expect(primeira.recuoAte).toBe(new Date(AGORA + 60_000).toISOString());
    expect(primeira.ultimaFalha).toBe('2026-11-29T10:00:00.000Z');

    expect(segunda.motivo).toBe('tempo esgotado na fila de ativos');
    expect(segunda.tentativas).toBe(1);
    expect(segunda.recuoAte).toBeNull();
    expect(segunda.ultimaFalha).toBeNull();

    expect(resultado.recusados).toBe(2);
    expect(resultado.emRecuo).toBe(1);
  });

  it('sem sessão resolvida lista tudo o que tem chave e diz porquê', () => {
    const resultado = classificarPendentes({
      pendentes,
      outbox,
      sessao: { tenantid: '', filial: '' },
      agora: AGORA
    });

    expect(resultado.semSessao).toBe(true);
    expect(resultado.naSessao).toBe(4);
    expect(resultado.foraDaSessao).toBe(0);
    expect(resultado.semChave).toBe(1);
  });

  it('lista também quem fica fora da sessão, com o motivo, para o selo não ficar sem lista', () => {
    const resultado = classificarPendentes({ pendentes, outbox, sessao, agora: AGORA });

    // O selo do cabeçalho conta todo o aparelho: os 2 de outro contrato/filial e
    // o sem chave têm de aparecer com a chave e o motivo de ficarem parados.
    expect(resultado.outras.map((linha) => linha.primarykey)).toEqual(['', 'B-3', 'C-4']);
    expect(resultado.outras).toHaveLength(resultado.foraDaSessao + resultado.semChave);
    expect(resultado.outras.every((linha) => linha.naSessao === false)).toBe(true);
    expect(resultado.linhas.every((linha) => linha.naSessao === true)).toBe(true);

    const outroContrato = resultado.outras.find((linha) => linha.primarykey === 'B-3');
    expect(outroContrato?.motivo).toContain('outro contrato/filial');
    expect(outroContrato?.motivo).toContain('CICOPAL / 010101');

    const semChave = resultado.outras.find((linha) => linha.primarykey === '');
    expect(semChave?.motivo).toContain('sem chave');
  });
});

describe('CSV do relatório — abre no Excel e diz o que a nuvem já tem', () => {
  const base = classificarPendentes({
    pendentes,
    outbox,
    sessao: { tenantid: 'CICOPAL', filial: '010101' },
    agora: AGORA
  });
  base.linhas[0].naNuvem = true;
  base.linhas[1].naNuvem = null;

  it('tem as colunas pedidas, BOM e CRLF', () => {
    const csv = pendentesParaCsv(base.linhas);

    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv.split('\r\n')[0]).toBe(`\uFEFF${PENDENTES_CSV_COLUMNS.join(';')}`);
    expect(PENDENTES_CSV_COLUMNS).toEqual([
      'primarykey',
      'filial',
      'etiqueta',
      'descricao',
      'motivo',
      'tentativas',
      'recuo_ate',
      'ultima_falha',
      'na_nuvem',
      'na_sessao'
    ]);
  });

  it('leva as linhas de fora da sessão marcadas com na_sessao = NAO', () => {
    const todas = [...base.linhas, ...base.outras];
    const csv = pendentesParaCsv(todas);

    expect(csv).toContain('B-3;010101;');
    expect(csv).toContain(';NAO\r\n');
    expect(csv.split('\r\n').filter(Boolean)).toHaveLength(1 + todas.length);
    expect(todas.length).toBe(base.total);
  });

  it('escapa o separador e as aspas e marca SIM/NAO/?', () => {
    const csv = pendentesParaCsv(base.linhas);

    expect(csv).toContain('"CADEIRA; AZUL"');
    expect(csv).toContain('A-1;010101;ETQ 1;"CADEIRA; AZUL";');
    expect(csv).toContain(';SIM\r\n');
    expect(csv).toContain(';?;SIM\r\n');
  });

  it('o nome do ficheiro é um por dia', () => {
    expect(pendentesCsvFileName(new Date('2026-11-29T15:10:00.000Z')))
      .toBe('PENDENTES_NUVEM_20261129.csv');
  });
});

describe('contrato — relatório só lê e o botão Enviar drena a fila', () => {
  const raiz = process.cwd();
  const app = readFileSync(join(raiz, 'src', 'App.tsx'), 'utf8');
  const servico = readFileSync(join(raiz, 'src', 'services', 'syncService.ts'), 'utf8');
  const gestor = readFileSync(join(raiz, 'src', 'screens', 'DatabaseManagerScreen.tsx'), 'utf8');

  it('o relatório não escreve nem na nuvem nem no aparelho', () => {
    const inicio = servico.indexOf('export const relatorioPendentes = async ()');
    const fim = servico.indexOf('export const getUnsyncedAssetsCount', inicio);
    expect(inicio).toBeGreaterThan(-1);
    expect(fim).toBeGreaterThan(inicio);
    const corpo = servico.slice(inicio, fim);

    expect(corpo).not.toContain('.upsert(');
    expect(corpo).not.toContain('markAssets');
    expect(corpo).not.toContain('marcar');
    expect(corpo).not.toContain('.delete(');
    expect(corpo).not.toContain('.put(');
    expect(corpo).toContain("where('_is_synced')");
  });

  it('o Gestor de Base oferece o CSV na Fila de Envio', () => {
    expect(gestor).toContain('relatorioPendentes');
    expect(gestor).toContain('baixarCsvPendentes');
    expect(gestor).toContain('RELATÓRIO DOS PENDENTES (CSV)');
  });

  it('o syncFromCloud drena a fila real entre o push e as fotos', () => {
    const inicio = app.indexOf('const syncFromCloud = useCallback(');
    const fim = app.indexOf('}, [databaseMode, screen, isSyncing, pushLocalChanges, user]);');
    expect(inicio).toBeGreaterThan(-1);
    expect(fim).toBeGreaterThan(inicio);
    const corpo = app.slice(inicio, fim);

    const push = corpo.indexOf('comTecto(pushLocalChanges(true)');
    const fila = corpo.indexOf('comTecto(\n          processDataSyncQueue()');
    const fotos = corpo.indexOf('comTecto(processSyncQueue()');
    expect(push).toBeGreaterThan(-1);
    expect(fila).toBeGreaterThan(push);
    expect(fotos).toBeGreaterThan(fila);
    expect(app).toContain('import { getPendingSyncItems, processDataSyncQueue, processSyncQueue }');
  });
});
