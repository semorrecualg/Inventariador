// @vitest-environment jsdom
// ============================================================================
// marcacaoEmLotes.test.ts — o reenvio da área marca em lotes pequenos e mostra
// o progresso.
//
// Um só `bulkPut` com 12 mil linhas segurava o IndexedDB e não deixava o ecrã
// pintar. A lista vai agora em lotes (`utils/marcacaoEmLotes`), o serviço grava
// cada lote, entrega o ecrã e chama `aoProgresso`; o botão pinta a barra.
// ============================================================================
import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  LOTE_DE_MARCACAO,
  dividirEmLotes,
  percentagemDaMarcacao,
  textoDaMarcacao,
  type ProgressoDaMarcacao
} from '../utils/marcacaoEmLotes';
import { db } from '../services/sqliteService';
import {
  marcarPendentesEmLotes,
  prepararMarcacaoDoReenvio,
  prepararMarcacaoDoReenvioArea
} from '../services/syncService';

const srcRoot = join(process.cwd(), 'src');
const fonte = (rel: string): string => readFileSync(join(srcRoot, rel), 'utf8');

/** Código sem comentários: um comentário pode citar o padrão antigo. */
const semComentarios = (codigo: string): string =>
  codigo.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');

const SESSAO = { tenantid: 'CICOPAL', filial: '010101' };

const ativo = (indice: number): Record<string, unknown> => ({
  tenantid: 'CICOPAL',
  primarykey: `AT-${indice}`,
  filial: '010101',
  areaId: 'SALA 1',
  _is_synced: 1
});

describe('dividirEmLotes — a lista vai em pedaços pequenos', () => {
  it('parte em lotes do tamanho pedido, com o resto no último', () => {
    const itens = Array.from({ length: 1201 }, (_, i) => i);
    const lotes = dividirEmLotes(itens, 500);
    expect(lotes.map((lote) => lote.length)).toEqual([500, 500, 201]);
    expect(lotes.flat()).toEqual(itens);
  });

  it('usa lotes pequenos por omissão', () => {
    expect(LOTE_DE_MARCACAO).toBeLessThanOrEqual(500);
    const lotes = dividirEmLotes(Array.from({ length: 12088 }, (_, i) => i));
    expect(lotes).toHaveLength(Math.ceil(12088 / LOTE_DE_MARCACAO));
    expect(Math.max(...lotes.map((lote) => lote.length))).toBeLessThanOrEqual(500);
  });

  it('lista vazia dá zero lotes; tamanho inválido não parte o lote', () => {
    expect(dividirEmLotes([])).toEqual([]);
    expect(dividirEmLotes([1, 2, 3], 0)).toEqual([[1, 2, 3]]);
    expect(dividirEmLotes([1, 2, 3], -10)).toEqual([[1, 2, 3]]);
  });

  it('não altera a lista de origem', () => {
    const itens = [1, 2, 3];
    dividirEmLotes(itens, 2);
    expect(itens).toEqual([1, 2, 3]);
  });
});

describe('progresso da marcação — o que o operador vê', () => {
  it('a percentagem fica entre 0 e 100', () => {
    expect(percentagemDaMarcacao({ gravados: 0, total: 0 })).toBe(0);
    expect(percentagemDaMarcacao({ gravados: 0, total: 12088 })).toBe(0);
    expect(percentagemDaMarcacao({ gravados: 3022, total: 12088 })).toBe(25);
    expect(percentagemDaMarcacao({ gravados: 12088, total: 12088 })).toBe(100);
    expect(percentagemDaMarcacao({ gravados: 13000, total: 12088 })).toBe(100);
    expect(percentagemDaMarcacao({ gravados: -5, total: 12088 })).toBe(0);
  });

  it('o texto diz quantas linhas já foram marcadas, com milhares legíveis', () => {
    expect(textoDaMarcacao({ gravados: 3000, total: 12088 })).toBe(
      'A marcar 3 000 de 12 088…'
    );
  });
});

describe('marcarPendentesEmLotes — escreve em lotes, com progresso', () => {
  // O Dexie de teste abre e grava devagar: os testes deste bloco levam mais de
  // 5 s só com poucas centenas de linhas.
  beforeEach(async () => {
    await db.open();
    await db.local_assets.clear();
  }, 120_000);

  // Medido nesta máquina: 18 s sozinho. O `fake-indexeddb` gasta ~25 ms por
  // linha já existente a manter os índices do esquema (8 índices, 4 deles
  // compostos); 601 linhas passam por essa escrita duas vezes. Numa corrida
  // completa com 4 processos a ocupar os núcleos o mesmo trabalho passou de
  // 120 s e o Vitest cortou o teste. O tecto de 300 s dá ~16x a medida, sem
  // mexer nas asserções.
  it('as linhas vão em lotes de 500, cada lote avisa o progresso', async () => {
    // 601 chega para provar dois lotes; 12 mil tornariam o teste lento.
    await db.local_assets.bulkPut(
      Array.from({ length: 601 }, (_, i) => ativo(i)) as never
    );
    const { paraMarcar } = await prepararMarcacaoDoReenvioArea(SESSAO);
    expect(paraMarcar).toHaveLength(601);

    // Conta o tamanho de cada escrita real: quantas linhas vão de cada vez.
    const tamanhos: number[] = [];
    const tabela = db.local_assets as unknown as {
      bulkPut: (itens: readonly unknown[]) => Promise<unknown>;
    };
    const original = tabela.bulkPut.bind(tabela);
    tabela.bulkPut = async (itens) => {
      tamanhos.push(itens.length);
      return original(itens);
    };

    const progressos: ProgressoDaMarcacao[] = [];
    const marcadas = await marcarPendentesEmLotes(paraMarcar, (progresso) =>
      progressos.push(progresso)
    );

    tabela.bulkPut = original;

    // Lotes pequenos, nunca um só `bulkPut` com a lista toda.
    expect(tamanhos).toEqual([500, 101]);
    expect(Math.max(...tamanhos)).toBeLessThanOrEqual(LOTE_DE_MARCACAO);
    // Um aviso por lote, sempre a crescer, e o último fecha o total.
    expect(progressos.map((p) => p.gravados)).toEqual([500, 601]);
    expect(progressos.every((p) => p.total === 601)).toBe(true);
    expect(marcadas).toHaveLength(601);

    // Todas ficaram pendentes no disco, com a área intacta.
    const pendentes = await db.local_assets.filter((l) => Number(l._is_synced) === 0).toArray();
    expect(pendentes).toHaveLength(601);
    expect(pendentes.every((l) => String(l.areaId) === 'SALA 1')).toBe(true);
  }, 300_000);

  it('lista vazia não escreve nada nem avisa progresso', async () => {
    const progressos: ProgressoDaMarcacao[] = [];
    const marcadas = await marcarPendentesEmLotes([], (progresso) => progressos.push(progresso));
    expect(marcadas).toEqual([]);
    expect(progressos).toEqual([]);
  }, 120_000);

  it('os locais encontrados usam a mesma escrita: local intacto no disco', async () => {
    await db.local_assets.bulkPut(
      [1, 2, 3].map((i) => ({
        tenantid: 'CICOPAL',
        primarykey: `AT-${i}`,
        filial: '010101',
        _localMaster: 'CORREDOR A',
        latitude: -8.5,
        longitude: 13.2,
        status: 'CONFERIDO',
        _is_synced: 1
      })) as never
    );

    const { paraMarcar } = await prepararMarcacaoDoReenvio(SESSAO);
    expect(paraMarcar).toHaveLength(3);

    const progressos: ProgressoDaMarcacao[] = [];
    const marcadas = await marcarPendentesEmLotes(paraMarcar, (progresso) =>
      progressos.push(progresso)
    );

    expect(marcadas).toHaveLength(3);
    expect(progressos).toEqual([{ gravados: 3, total: 3 }]);
    const pendentes = await db.local_assets.filter((l) => Number(l._is_synced) === 0).toArray();
    expect(pendentes).toHaveLength(3);
    // O lote mantém a linha inteira: o local onde foi encontrado não se perde.
    expect(pendentes.every((l) => String(l._localMaster) === 'CORREDOR A')).toBe(true);
  }, 120_000);
});

describe('ligação ao serviço e ao botão', () => {
  it('o reenvio da área grava por lotes, não num `bulkPut` único', () => {
    const codigo = semComentarios(fonte('services/syncService.ts'));
    const de = codigo.indexOf('export const reenviarAreasGravadas');
    const ate = codigo.indexOf('export const addToSyncQueue', de);
    expect(de).toBeGreaterThan(-1);
    expect(ate).toBeGreaterThan(de);
    const reenvio = codigo.slice(de, ate);
    expect(reenvio).toContain('marcarPendentesEmLotes(');
    expect(reenvio).toContain('aoProgresso');
    // O padrão antigo — a lista inteira de uma vez — desapareceu.
    expect(reenvio).not.toContain('bulkPut(paraMarcar');
  });

  it('o laço usa `dividirEmLotes` e entrega o ecrã entre lotes', () => {
    const codigo = semComentarios(fonte('services/syncService.ts'));
    const de = codigo.indexOf('export const marcarPendentesEmLotes');
    const ate = codigo.indexOf('export const prepararMarcacaoDoReenvioArea', de);
    expect(de).toBeGreaterThan(-1);
    expect(ate).toBeGreaterThan(de);
    const laco = codigo.slice(de, ate);
    expect(laco).toContain('dividirEmLotes(');
    expect(laco).toContain('cederAoEcra');
    // O `cederAoEcra` entrega mesmo o ecrã ao browser.
    const espera = codigo.slice(
      codigo.indexOf('const cederAoEcra'),
      codigo.indexOf('export const marcarPendentesEmLotes')
    );
    expect(espera).toContain('setTimeout');
  });

  it('o botão mostra a barra e o texto do progresso', () => {
    const codigo = semComentarios(fonte('components/SyncManager.tsx'));
    expect(codigo).toContain('reenviarAreasGravadas(setProgressoAreas)');
    expect(codigo).toContain('percentagemDaMarcacao(');
    expect(codigo).toContain('textoDaMarcacao(');
    expect(codigo).toContain('progressoAreas');
  });

  it('o reenvio dos locais encontrados também grava por lotes', () => {
    const codigo = semComentarios(fonte('services/syncService.ts'));
    const de = codigo.indexOf('export const reenviarLocaisEncontrados');
    const ate = codigo.indexOf('export type PreparacaoDoReenvioArea', de);
    expect(de).toBeGreaterThan(-1);
    expect(ate).toBeGreaterThan(de);
    const reenvio = codigo.slice(de, ate);
    expect(reenvio).toContain('marcarPendentesEmLotes(paraMarcar, aoProgresso)');
    expect(reenvio).toContain('aoProgresso');
    // O padrão antigo — a lista inteira de uma vez — desapareceu também aqui.
    expect(reenvio).not.toContain('bulkPut(');
  });

  it('o botão dos locais passa o progresso ao reenvio e pinta-o', () => {
    const codigo = semComentarios(fonte('components/SyncManager.tsx'));
    expect(codigo).toContain('reenviarLocaisEncontrados(setProgressoLocais)');
    expect(codigo).toContain('progressoLocais');
  });
});
