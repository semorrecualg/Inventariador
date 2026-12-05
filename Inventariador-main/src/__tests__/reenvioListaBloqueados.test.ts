// @vitest-environment jsdom
// ============================================================================
// reenvioListaBloqueados.test.ts — quem fica de fora, com nome e motivo.
//
// O feedback do reenvio dá números; o operador tem de saber *quais* ativos
// ficaram presos para os corrigir em campo. A lista sai da mesma passagem de
// leitura do `prepararMarcacaoDoReenvio` (sem escrever e sem chamar a fila):
// ver não é enviar.
// ============================================================================
import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach } from 'vitest';

import { db } from '../services/sqliteService';
import { listarBloqueadosDoReenvio, prepararMarcacaoDoReenvio } from '../services/syncService';
import { bloqueadoDoReenvio } from '../utils/reenvioLocais';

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

describe('bloqueadoDoReenvio — o ativo preso, com o que tem gravado', () => {
  it('leva a chave, o motivo, o local e o status, sem inventar nada', () => {
    const bloqueado = bloqueadoDoReenvio(
      linha({ primarykey: 'AT-7', _localMaster: '  DEPOSITO  ', status: ' PENDENTE ' }),
      'semStatus'
    );
    expect(bloqueado).toEqual({
      chave: 'AT-7',
      motivo: 'semStatus',
      localMaster: 'DEPOSITO',
      status: 'PENDENTE'
    });
  });

  it('linha vazia não inventa local nem status', () => {
    expect(bloqueadoDoReenvio(undefined, 'semLocal')).toEqual({
      chave: '',
      motivo: 'semLocal',
      localMaster: '',
      status: ''
    });
  });
});

describe('prepararMarcacaoDoReenvio — os presos saem na mesma passagem', () => {
  beforeEach(async () => {
    await db.open();
    await db.local_assets.clear();
  });

  it('lista os bloqueados com o motivo e o local gravado', async () => {
    await db.local_assets.bulkPut([
      linha({ primarykey: 'AT-1' }) as never,
      linha({ primarykey: 'AT-3', latitude: null, longitude: null, _localMaster: 'CORREDOR C' }) as never,
      linha({ primarykey: 'AT-4', status: 'PENDENTE' }) as never,
      linha({ primarykey: 'AT-5' }) as never
    ]);

    const preparacao = await prepararMarcacaoDoReenvio(SESSAO);
    const porChave = [...preparacao.bloqueados].sort((a, b) => a.chave.localeCompare(b.chave));

    // Os que entram não aparecem na lista: o operador só vê o que tem de
    // corrigir, não «nada a fazer».
    expect(porChave).toEqual([
      { chave: 'AT-3', motivo: 'semGps', localMaster: 'CORREDOR C', status: 'CONFERIDO' },
      { chave: 'AT-4', motivo: 'semStatus', localMaster: 'CORREDOR B', status: 'PENDENTE' }
    ]);
    // Continua a ser só leitura: nada mudou no disco.
    const guardado = await db.local_assets.get(['CICOPAL', 'AT-1']);
    expect(Number(guardado?._is_synced)).toBe(1);
  });
});

describe('listarBloqueadosDoReenvio — ver não é enviar', () => {
  it('sem sessão diz o que falta e não devolve ativos', async () => {
    localStorage.clear();
    const lista = await listarBloqueadosDoReenvio();
    expect(lista.sessao).toBeNull();
    expect(lista.bloqueados).toEqual([]);
    expect(lista.erro).toContain('Sessão sem contrato/filial');
  });
});
