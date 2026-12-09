// @vitest-environment jsdom
// ============================================================================
// reenvioArea.test.ts — a área já gravada no aparelho sobe de uma só vez para
// `assets.area_id`.
//
// Depois de a coluna `area_id` existir, os ativos já sincronizados antes dela
// continuam com `_is_synced = 1` e a fila só envia `_is_synced = 0`: a área
// fica no Dexie e a nuvem mostra 0 de 12 088 linhas com área.
//
// A regra do reenvio vive em `utils/reenvioArea` (quem entra, quando a
// marcação é desfeita e o que dizer); `services/syncService` marca, chama a
// fila normal e conta o que sobrou; `components/SyncManager` liga o botão.
// ============================================================================
import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  areaDaLinha,
  classificarReenvioArea,
  confirmacaoDoReenvioDeAreas,
  contarMotivosDoReenvioArea,
  deveReenviarArea,
  feedbackDoReenvioDeAreas,
  numeroLegivel,
  type LinhaDeReenvioArea,
  type ResultadoReenvioArea
} from '../utils/reenvioArea';
import { db } from '../services/sqliteService';
import { prepararMarcacaoDoReenvioArea } from '../services/syncService';

const srcRoot = join(process.cwd(), 'src');
const fonte = (rel: string): string => readFileSync(join(srcRoot, rel), 'utf8');

/** Código sem comentários: um comentário pode citar o padrão antigo. */
const semComentarios = (codigo: string): string =>
  codigo.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');

const SESSAO = { tenantid: 'CICOPAL', filial: '010101' };

const ativo = (extra: Partial<LinhaDeReenvioArea> = {}): LinhaDeReenvioArea => ({
  primarykey: 'AT-1',
  tenantid: 'CICOPAL',
  filial: '010101',
  areaId: 'SALA 1',
  _is_synced: 1,
  ...extra
});

describe('deveReenviarArea — quem entra no reenvio', () => {
  it('entra o ativo do contrato/filial da sessão que tem área gravada', () => {
    expect(deveReenviarArea(ativo(), SESSAO)).toBe(true);
  });

  it('sem área não há nada a afirmar (não se inventa uma área)', () => {
    expect(deveReenviarArea(ativo({ areaId: undefined }), SESSAO)).toBe(false);
    expect(deveReenviarArea(ativo({ areaId: '   ' }), SESSAO)).toBe(false);
    expect(deveReenviarArea(ativo({ areaId: null }), SESSAO)).toBe(false);
    // O `endereco` da base não é a área escolhida: não serve de recuo.
    const comEndereco = { ...ativo({ areaId: '' }), endereco: 'ALMOX CENTRAL' } as unknown as LinhaDeReenvioArea;
    expect(deveReenviarArea(comEndereco, SESSAO)).toBe(false);
  });

  it('a área pode vir de `area_id` e não exige GPS nem status (não é prova de campo)', () => {
    expect(deveReenviarArea(ativo({ areaId: undefined, area_id: 'PÁTIO EXTERNO' }), SESSAO)).toBe(true);
    expect(deveReenviarArea(ativo({ latitude: undefined, longitude: undefined, status: 'PENDENTE' }), SESSAO)).toBe(true);
  });

  it('outro contrato fica de fora; sessão sem contrato não deixa passar ninguém', () => {
    expect(deveReenviarArea(ativo({ tenantid: 'OUTRO' }), SESSAO)).toBe(false);
    expect(deveReenviarArea(ativo(), { tenantid: '', filial: '010101' })).toBe(false);
  });

  it('aceita as grafias legadas do contrato e da filial que o pull antigo deixou', () => {
    const legado = { primarykey: 'AT-2', _tenantid: 'cicopal', _unitid: '010101 CICOPAL GO', areaId: 'SALA 1' };
    expect(deveReenviarArea(legado, SESSAO)).toBe(true);
  });

  it('ativo de outra filial fica de fora', () => {
    expect(deveReenviarArea(ativo({ filial: '020202' }), SESSAO)).toBe(false);
  });

  it('apagado neste aparelho não sobe (a exclusão vence a edição pendente)', () => {
    expect(deveReenviarArea(ativo({ _is_deleted: true }), SESSAO)).toBe(false);
    expect(deveReenviarArea(ativo({ _is_deleted: 1 }), SESSAO)).toBe(false);
  });

  it('sem chave não há linha para casar no ON CONFLICT', () => {
    expect(deveReenviarArea(ativo({ primarykey: '', id: '' }), SESSAO)).toBe(false);
  });
});

describe('classificarReenvioArea — porque é que o ativo fica de fora', () => {
  it('entra quando tem área', () => {
    expect(classificarReenvioArea(ativo(), SESSAO)).toBe('entra');
  });

  it('sem área é `semArea`; o resto é `outro`', () => {
    expect(classificarReenvioArea(ativo({ areaId: undefined }), SESSAO)).toBe('semArea');
    expect(classificarReenvioArea(null, SESSAO)).toBe('semArea');
    expect(classificarReenvioArea(ativo({ _is_deleted: 1 }), SESSAO)).toBe('outro');
    expect(classificarReenvioArea(ativo({ tenantid: 'OUTRO' }), SESSAO)).toBe('outro');
  });
});

describe('areaDaLinha — a área como texto', () => {
  it('lê `areaId`, `area_id` e `areaName`, já aparados', () => {
    expect(areaDaLinha({ areaId: '  SALA 1 ' })).toBe('SALA 1');
    expect(areaDaLinha({ area_id: 'PÁTIO' })).toBe('PÁTIO');
    expect(areaDaLinha({ areaName: 'ALMOX' })).toBe('ALMOX');
    expect(areaDaLinha({})).toBe('');
    expect(areaDaLinha(null)).toBe('');
  });
});

describe('numeroLegivel — a grandeza do reenvio', () => {
  it('separa os milhares e não inventa negativos', () => {
    expect(numeroLegivel(12088)).toBe('12 088');
    expect(numeroLegivel(1000)).toBe('1 000');
    expect(numeroLegivel(999)).toBe('999');
    expect(numeroLegivel(0)).toBe('0');
    expect(numeroLegivel(-5)).toBe('0');
    expect(numeroLegivel('2500')).toBe('2 500');
    expect(numeroLegivel(undefined)).toBe('0');
  });
});

describe('contarMotivosDoReenvioArea — uma contagem por motivo', () => {
  it('conta cada motivo, sem depender da ordem', () => {
    expect(
      contarMotivosDoReenvioArea(['entra', 'outro', 'entra', 'semArea', 'entra'])
    ).toEqual({ entra: 3, semArea: 1, outro: 1 });
  });

  it('sem linhas, tudo a zero', () => {
    expect(contarMotivosDoReenvioArea([])).toEqual({ entra: 0, semArea: 0, outro: 0 });
  });
});

describe('confirmacaoDoReenvioDeAreas — o número vem antes do envio', () => {
  it('diz quantos ativos entram, com o número legível e no botão', () => {
    const confirmacao = confirmacaoDoReenvioDeAreas({ entra: 12088, semArea: 400, outro: 0 });
    expect(confirmacao.title).toBe('Reenviar a área?');
    expect(confirmacao.message).toContain('12 088 ativo(s)');
    expect(confirmacao.confirmText).toBe('Reenviar 12 088');
    // O aviso diz o que vai acontecer e quanto tempo pode levar.
    expect(confirmacao.message).toContain('Pendente Nuvem');
  });

  it('diz quantos ficam de fora', () => {
    const confirmacao = confirmacaoDoReenvioDeAreas({ entra: 10, semArea: 0, outro: 3 });
    expect(confirmacao.message).toContain('Ficam de fora 3 ativo(s)');
  });

  it('sem alvos não se pede confirmação de envio nenhum', () => {
    const confirmacao = confirmacaoDoReenvioDeAreas({ entra: 0, semArea: 12088, outro: 0 });
    expect(confirmacao.title).toBe('Nada a enviar');
    expect(confirmacao.message).toContain('Nenhum ativo');
    expect(confirmacao.confirmText).toBe('Fechar');
  });
});

describe('feedbackDoReenvioDeAreas — o que o operador lê', () => {
  const resultado = (extra: Partial<ResultadoReenvioArea> = {}): ResultadoReenvioArea => ({
    alvos: 10,
    restantes: 0,
    devolvidos: 0,
    ...extra
  });

  it('tudo subiu: sucesso com o número de ativos', () => {
    const feedback = feedbackDoReenvioDeAreas(resultado());
    expect(feedback.type).toBe('success');
    expect(feedback.title).toBe('Áreas enviadas');
    expect(feedback.message).toContain('10 ativo(s)');
  });

  it('parte subiu e parte ficou pendente: aviso com os dois números', () => {
    const feedback = feedbackDoReenvioDeAreas(resultado({ restantes: 4 }));
    expect(feedback.type).toBe('warning');
    expect(feedback.message).toContain('6 de 10');
    expect(feedback.message).toContain('4 continuam pendentes');
  });

  it('o ciclo não correu: nada subiu e a marcação foi desfeita', () => {
    const feedback = feedbackDoReenvioDeAreas(
      resultado({ restantes: 0, devolvidos: 10, erro: 'Sistema blindado (Pronto para Campo).' })
    );
    expect(feedback.type).toBe('error');
    expect(feedback.message).toContain('Sistema blindado');
    expect(feedback.message).toContain('voltaram a «sincronizado»');
  });

  it('nenhum ativo com área no aparelho: não se promete envio', () => {
    const feedback = feedbackDoReenvioDeAreas(resultado({ alvos: 0 }));
    expect(feedback.type).toBe('warning');
    expect(feedback.message).toContain('Nenhum ativo');
  });

  it('os que ficam de fora aparecem no detalhe', () => {
    const feedback = feedbackDoReenvioDeAreas(resultado({ fora: 3 }));
    expect(feedback.message).toContain('3 ativo(s) com área');
  });
});

describe('prepararMarcacaoDoReenvioArea — uma passagem, sem escrever', () => {
  const linha = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({
    tenantid: 'CICOPAL',
    primarykey: 'AT-1',
    filial: '010101',
    areaId: 'SALA 1',
    _is_synced: 1,
    ...extra
  });

  beforeEach(async () => {
    await db.open();
    await db.local_assets.clear();
  });

  it('classifica, conta e separa o que marcar sem tocar no disco', async () => {
    await db.local_assets.bulkPut([
      linha({ primarykey: 'AT-1' }) as never,
      linha({ primarykey: 'AT-2', _is_synced: 0 }) as never,
      linha({ primarykey: 'AT-3', areaId: '' }) as never,
      linha({ primarykey: 'AT-4', filial: '020202' }) as never
    ]);

    const preparacao = await prepararMarcacaoDoReenvioArea(SESSAO);

    expect(preparacao.resumo).toEqual({ entra: 2, semArea: 1, outro: 1 });
    expect(Array.from(preparacao.alvos).sort()).toEqual(['AT-1', 'AT-2']);
    // Quem já ia subir não é desfeito depois: fica registado à parte.
    expect(Array.from(preparacao.jaPendentes)).toEqual(['AT-2']);
    expect(preparacao.paraMarcar.map((r) => r.primarykey)).toEqual(['AT-1']);
    expect(Number(preparacao.paraMarcar[0]._is_synced)).toBe(0);

    // Nada foi escrito: AT-1 continua sincronizado no Dexie.
    const guardado = await db.local_assets.get(['CICOPAL', 'AT-1']);
    expect(Number(guardado?._is_synced)).toBe(1);
  });

  it('a cópia guarda a chave e a área: o bulkPut mantém a mesma linha', async () => {
    await db.local_assets.put(linha({ primarykey: 'AT-9' }) as never);

    const preparacao = await prepararMarcacaoDoReenvioArea(SESSAO);
    await db.local_assets.bulkPut(preparacao.paraMarcar as never);

    // Uma linha, não duas: o `bulkPut` casou pela chave composta.
    expect(await db.local_assets.count()).toBe(1);
    const guardado = (await db.local_assets.get(['CICOPAL', 'AT-9'])) as unknown as
      | Record<string, unknown>
      | undefined;
    expect(Number(guardado?._is_synced)).toBe(0);
    expect(String(guardado?.areaId)).toBe('SALA 1');
  });

  it('nada a reenviar: resumo com os de fora e nenhuma linha para marcar', async () => {
    await db.local_assets.bulkPut([
      linha({ primarykey: 'AT-3', areaId: undefined }) as never,
      linha({ primarykey: 'AT-4', _is_deleted: 1 }) as never
    ]);

    const preparacao = await prepararMarcacaoDoReenvioArea(SESSAO);

    expect(preparacao.resumo).toEqual({ entra: 0, semArea: 1, outro: 1 });
    expect(preparacao.alvos.size).toBe(0);
    expect(preparacao.paraMarcar).toHaveLength(0);
  });
});

describe('ligação real — serviço e botão usam a mesma regra', () => {
  it('`syncService` marca, chama a fila normal e conta os pendentes', () => {
    const codigo = semComentarios(fonte('services/syncService.ts'));
    expect(codigo).toContain('export const reenviarAreasGravadas');
    expect(codigo).toContain('deveReenviarArea(');
    expect(codigo).toContain('processDataSyncQueue()');
    expect(codigo).toContain('contarPendentesDoReenvio(');
  });

  it('`SyncManager` liga o botão ao reenvio e ao feedback', () => {
    const codigo = semComentarios(fonte('components/SyncManager.tsx'));
    expect(codigo).toContain('reenviarAreasGravadas');
    expect(codigo).toContain('feedbackDoReenvioDeAreas');
    expect(codigo).toContain('handleReenviarAreas');
  });

  it('o botão conta primeiro e só envia depois de confirmar', () => {
    const codigo = semComentarios(fonte('components/SyncManager.tsx'));
    // O clique abre a contagem; a confirmação é que chama o reenvio.
    expect(codigo).toContain('onClick={handlePedirReenvioAreas}');
    expect(codigo).toContain('onConfirm={handleReenviarAreas}');
    expect(codigo).toContain('contarAreasGravadasNoAparelho');
    expect(codigo).toContain('confirmacaoDoReenvioDeAreas');
    expect(codigo).toContain('confirmacaoAreas');
  });

  it('a contagem é só leitura: não marca nem chama a fila', () => {
    const codigo = semComentarios(fonte('services/syncService.ts'));
    const de = codigo.indexOf('export const contarAreasGravadasNoAparelho');
    const ate = codigo.indexOf('export const prepararMarcacaoDoReenvioArea', de);
    expect(de, 'a contagem desapareceu do serviço').toBeGreaterThan(-1);
    expect(ate).toBeGreaterThan(de);
    const contagem = codigo.slice(de, ate);
    expect(contagem).toContain('classificarReenvioArea');
    expect(contagem).not.toContain('bulkPut(');
    expect(contagem).not.toContain('.modify(');
    expect(contagem).not.toContain('processDataSyncQueue');
  });

  it('o envio continua a levar `area_id` — o reenvio só marca pendente', () => {
    const codigo = semComentarios(fonte('services/syncService.ts'));
    expect(codigo).toContain('assetAreaColumns(');
  });
});
