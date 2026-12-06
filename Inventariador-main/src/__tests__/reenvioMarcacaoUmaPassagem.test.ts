// @vitest-environment jsdom
// ============================================================================
// reenvioMarcacaoUmaPassagem.test.ts — a leitura do reenvio é só leitura.
//
// `prepararMarcacaoDoReenvio` é a única passagem pela tabela: classifica cada
// ativo (`classificarReenvioLocal`), conta os motivos e separa o que precisa de
// ser marcado como pendente. Quem escreve é o `reenviarLocaisEncontrados`, de
// forma explícita — se a contagem voltar para dentro de um predicado de
// `filter`, deixa de haver uma função pura de leitura para provar.
//
// A prova corre no Dexie real (fake-indexeddb), porque o ponto frágil é a
// forma da linha que o `each` entrega: um objecto com os campos da chave
// composta (`tenantid` + `primarykey`) que o `bulkPut` volta a casar.
// ============================================================================
import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach } from 'vitest';

import { db } from '../services/sqliteService';
import { prepararMarcacaoDoReenvio } from '../services/syncService';

const SESSAO = { tenantid: 'CICOPAL', filial: '010101' };

const linha = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  tenantid: 'CICOPAL',
  primarykey: 'AT-1',
  filial: '010101',
  _localMaster: 'CORREDOR B',
  latitude: -15.79,
  longitude: -47.88,
  status: 'CONFERIDO',
  _is_synced: 1,
  ...extra
});

describe('prepararMarcacaoDoReenvio — uma passagem, sem escrever', () => {
  beforeEach(async () => {
    await db.open();
    await db.local_assets.clear();
  });

  it('classifica, conta e separa o que marcar sem tocar no disco', async () => {
    await db.local_assets.bulkPut([
      linha({ primarykey: 'AT-1' }) as never,
      linha({ primarykey: 'AT-2', _is_synced: 0 }) as never,
      linha({ primarykey: 'AT-3', latitude: null, longitude: null }) as never,
      linha({ primarykey: 'AT-4', status: 'PENDENTE' }) as never
    ]);

    const preparacao = await prepararMarcacaoDoReenvio(SESSAO);

    expect(preparacao.resumo).toEqual({
      entra: 2,
      semLocal: 0,
      semGps: 1,
      semStatus: 1,
      outro: 0
    });
    expect(Array.from(preparacao.alvos).sort()).toEqual(['AT-1', 'AT-2']);
    // Quem já ia subir não é desfeito depois: fica registado à parte.
    expect(Array.from(preparacao.jaPendentes)).toEqual(['AT-2']);
    expect(preparacao.paraMarcar.map((r) => r.primarykey)).toEqual(['AT-1']);
    expect(Number(preparacao.paraMarcar[0]._is_synced)).toBe(0);

    // Nada foi escrito: AT-1 continua sincronizado no Dexie.
    const guardado = await db.local_assets.get(['CICOPAL', 'AT-1']);
    expect(Number(guardado?._is_synced)).toBe(1);
  });

  it('a cópia guarda os campos da chave: o bulkPut mantém a mesma linha', async () => {
    await db.local_assets.put(linha({ primarykey: 'AT-9' }) as never);

    const preparacao = await prepararMarcacaoDoReenvio(SESSAO);
    await db.local_assets.bulkPut(preparacao.paraMarcar as never);

    // Uma linha, não duas: o `bulkPut` casou pela chave composta.
    expect(await db.local_assets.count()).toBe(1);
    const guardado = (await db.local_assets.get(['CICOPAL', 'AT-9'])) as unknown as
      | Record<string, unknown>
      | undefined;
    expect(Number(guardado?._is_synced)).toBe(0);
    expect(String(guardado?._localMaster)).toBe('CORREDOR B');
    expect(Number(guardado?.latitude)).toBeCloseTo(-15.79);
  });

  it('nada a reenviar: resumo com os bloqueados e nenhuma linha para marcar', async () => {
    await db.local_assets.bulkPut([
      linha({ primarykey: 'AT-3', latitude: 91 }) as never,
      linha({ primarykey: 'AT-4', status: 'BAIXADO' }) as never
    ]);

    const preparacao = await prepararMarcacaoDoReenvio(SESSAO);

    expect(preparacao.resumo).toEqual({
      entra: 0,
      semLocal: 0,
      semGps: 1,
      semStatus: 1,
      outro: 0
    });
    expect(preparacao.alvos.size).toBe(0);
    expect(preparacao.paraMarcar).toHaveLength(0);
  });
});
