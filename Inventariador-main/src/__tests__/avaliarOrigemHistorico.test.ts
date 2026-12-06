// @vitest-environment node
// ============================================================================
// avaliarOrigemHistorico.test.ts — o script só-leitura, com dados sintéticos
//
// O script decide se um backfill da origem é possível: dos conferidos sem
// carimbo, quantos têm prova do ecrã no `_history`. Estes casos fixam os
// baldes (prova única 200/600, ambíguo, sem prova), o formato `{ assets: [] }`
// e as saídas de erro — e provam que ele NÃO escreve no ficheiro.
// ============================================================================
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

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
});
