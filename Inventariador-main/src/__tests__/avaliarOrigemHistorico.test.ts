// @vitest-environment node
// ============================================================================
// avaliarOrigemHistorico.test.ts — o script só-leitura, com dados sintéticos
//
// O script decide se um backfill da origem é possível: dos conferidos sem
// carimbo, quantos têm prova do ecrã no `_history`. Estes casos fixam os
// baldes (prova única 200/600, ambíguo, sem prova), o formato `{ assets: [] }`
// e as saídas de erro — e provam que ele NÃO escreve no ficheiro.
//
// O último caso é o TESTE DE PARIDADE: o script e a avaliação do app
// (`utils/avaliacaoOrigemHistorico.ts`) são duas implementações das mesmas
// regras; sobre o MESMO fixture têm de dar exatamente os mesmos números.
// ============================================================================
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { avaliarOrigemNoHistorico } from '../utils/avaliacaoOrigemHistorico';

const SCRIPT = fileURLToPath(new URL('../../scripts/avaliar-origem-historico.mjs', import.meta.url));

/** Histórico mínimo no formato que o `commitAssetUpdate` grava. */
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
 * 8 ativos: 1 carimbado, 2 com prova 600, 1 com prova 200, 1 ambíguo
 * (200 e 600), 2 sem prova, 1 por conferir.
 */
const AMOSTRA = [
  conferido('A1', { _origemConferencia: '600' }),
  conferido('A2', { _history: [entrada('ACCOUNT_RECONCILIATION', '600')] }),
  conferido('A3', { _origemTransacao: '600', _history: [entrada('INVENTORY', '200')] }),
  conferido('A4', {
    _history: [entrada('ACCOUNT_RECONCILIATION', '600'), entrada('INVENTORY', '200')]
  }),
  conferido('A5'),
  { primarykey: 'A6', etiqueta: 'A6', AUDITOR_STATUS_CONFERENCIA: 'SIM' },
  { primarykey: 'A7', etiqueta: 'A7', _conferido: 0, status: 'EM USO', _history: [] },
  conferido('A8', {
    _conferido: '1',
    // O `_history` também pode chegar serializado (linha de Dexie/planilha).
    _history: JSON.stringify([entrada('ACCOUNT_RECONCILIATION', '600')])
  })
];

/**
 * Fixture da paridade: cobre carimbo, 200/400/600/800, histórico serializado,
 * ilegível, id repetido, contradição e não conferido.
 */
const PARIDADE = [
  conferido('P1', { _origemConferencia: '600' }),
  conferido('P2', { _history: [entrada('ACCOUNT_RECONCILIATION', '600')] }),
  conferido('P3', { _history: [{ details: 'Item atualizado no local SALA 1 via INVENTORY' }] }),
  conferido('P4', { _history: [entrada('LABELING', '400')] }),
  conferido('P5', { _history: [entrada('IMPAIRMENT_AUTOMATION', '800')] }),
  conferido('P6', {
    _history: [entrada('ACCOUNT_RECONCILIATION', '600'), entrada('INVENTORY', '200')]
  }),
  conferido('P7'),
  conferido('P8', { _history: JSON.stringify([entrada('ACCOUNT_RECONCILIATION', '600')]) }),
  { primarykey: 'P9', etiqueta: 'P9', _conferido: 1, _history: 'historico-antigo' },
  { primarykey: 'P10', etiqueta: 'P10', _conferido: 0, _history: [] },
  conferido('P11', { _origemTransacao: '600', _history: [entrada('INVENTORY', '200')] }),
  conferido('P1', { _origemConferencia: '600' })
];

let pasta = '';

const escrever = (nome: string, conteudo: unknown): string => {
  const caminho = join(pasta, nome);
  writeFileSync(caminho, JSON.stringify(conteudo));
  return caminho;
};

const correr = (...args: string[]) => {
  const resultado = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });
  return { status: resultado.status, stdout: resultado.stdout || '', stderr: resultado.stderr || '' };
};

beforeEach(() => {
  pasta = mkdtempSync(join(tmpdir(), 'origem-historico-'));
});

afterEach(() => {
  rmSync(pasta, { recursive: true, force: true });
});

describe('avaliar-origem-historico — números com dados sintéticos', () => {
  it('separa prova única, ambígua e sem prova, e não conta os não conferidos', () => {
    const ficheiro = escrever('amostra.json', AMOSTRA);
    const antes = readFileSync(ficheiro, 'utf8');

    const { status, stdout } = correr(ficheiro);

    expect(status).toBe(0);
    expect(stdout).toContain('Ativos lidos: 8');
    expect(stdout).toContain('Conferidos: 7');
    expect(stdout).toContain('já com _origemConferencia (não precisam de backfill): 1');
    expect(stdout).toContain('sem carimbo (candidatos): 6');
    expect(stdout).toContain('prova única 200 INVENTÁRIO: 1');
    expect(stdout).toContain('prova única 600 CONCILIAÇÃO: 2');
    expect(stdout).toContain('prova única 400 ETIQUETAR: 0');
    expect(stdout).toContain('ambíguo (dois ecrãs ou mais no histórico): 1');
    expect(stdout).toContain('A4[200/600]');
    expect(stdout).toContain('sem prova nenhuma no _history: 2');
    expect(stdout).toContain('Não conferidos no ficheiro: 1');
    expect(stdout).toContain('Prova única a contradizer _origemTransacao: 1');
    expect(stdout).toContain('A3[200≠600]');
    expect(stdout).toContain('Nada foi alterado');
    // «só leitura» é literal: o ficheiro fica byte a byte igual.
    expect(readFileSync(ficheiro, 'utf8')).toBe(antes);
  });

  it('lê também o backup do Gestor de Base (`{ assets: [...] }`)', () => {
    const ficheiro = escrever('backup.json', { version: 'v24.50', mode: 'INTERNAL', assets: AMOSTRA });

    const { status, stdout } = correr(ficheiro);

    expect(status).toBe(0);
    expect(stdout).toContain('Conferidos: 7');
    expect(stdout).toContain('prova única 600 CONCILIAÇÃO: 2');
    expect(stdout).toContain('sem prova nenhuma no _history: 2');
  });

  it('sem argumento explica o uso e sai com código 2', () => {
    const { status, stderr } = correr();

    expect(status).toBe(2);
    expect(stderr).toContain('Uso: node scripts/avaliar-origem-historico.mjs <backup.json>');
  });

  it('ficheiro sem lista de ativos falha com mensagem, sem inventar contagens', () => {
    const ficheiro = escrever('vazio.json', { config: {} });

    const { status, stderr, stdout } = correr(ficheiro);

    expect(status).not.toBe(0);
    expect(stderr).toContain('Não encontrei uma lista de ativos no ficheiro');
    expect(stdout).not.toContain('Conferidos:');
  });

  it('paridade: script e avaliação do app dão os mesmos números no mesmo fixture', () => {
    const ficheiro = escrever('paridade.json', PARIDADE);
    const { status, stdout } = correr(ficheiro);
    expect(status).toBe(0);

    /** Número da linha do script (ou `undefined` quando não a imprime). */
    const numero = (padrao: RegExp): number | undefined => {
      const achado = stdout.match(padrao);
      return achado ? Number(achado[1]) : undefined;
    };

    const doScript = {
      ativos: numero(/^Ativos lidos: (\d+)/m),
      idsRepetidos: numero(/Ativos lidos: \d+ · (\d+) id\(s\) repetido\(s\)/),
      conferidos: numero(/^Conferidos: (\d+)/m),
      carimbados: numero(/já com _origemConferencia \(não precisam de backfill\): (\d+)/),
      candidatos: numero(/sem carimbo \(candidatos\): (\d+)/),
      prova200: numero(/prova única 200 INVENTÁRIO: (\d+)/),
      prova400: numero(/prova única 400 ETIQUETAR: (\d+)/),
      prova600: numero(/prova única 600 CONCILIAÇÃO: (\d+)/),
      prova800: numero(/prova única 800 IMPAIRMENT: (\d+)/),
      ambiguos: numero(/ambíguo \(dois ecrãs ou mais no histórico\): (\d+)/),
      semProva: numero(/sem prova nenhuma no _history: (\d+)/),
      ilegivel: numero(/_history presente mas ilegível: (\d+)/),
      naoConferidos: numero(/^Não conferidos no ficheiro: (\d+)/m),
      contradicoes: numero(/Prova única a contradizer _origemTransacao: (\d+)/)
    };

    const doApp = avaliarOrigemNoHistorico(PARIDADE);

    expect(doScript).toEqual({
      ativos: doApp.ativos,
      idsRepetidos: doApp.idsRepetidos || undefined,
      conferidos: doApp.conferidos,
      carimbados: doApp.carimbados,
      candidatos: doApp.candidatos,
      prova200: doApp.provaUnica['200'],
      prova400: doApp.provaUnica['400'],
      prova600: doApp.provaUnica['600'],
      prova800: doApp.provaUnica['800'],
      ambiguos: doApp.ambiguos,
      semProva: doApp.semProva,
      ilegivel: doApp.historicoIlegivel || undefined,
      naoConferidos: doApp.naoConferidos,
      contradicoes: doApp.contradicoes
    });
  });
});
