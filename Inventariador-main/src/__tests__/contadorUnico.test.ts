// @vitest-environment jsdom
// ============================================================================
// contadorUnico.test.ts — um só contador e verde só com prova da Nuvem
//
// Dois defeitos de campo:
// (1) o selo do cabeçalho contava TODAS as unidades e contratos do aparelho
//     (`contarPendentesDoAparelho`) e o cartão e o Gestor contavam só o contrato
//     e a filial da sessão (`getUnsyncedAssetsCount`). No mesmo ecrã havia dois
//     números para a mesma fila.
// (2) a caixa verde «Tudo na Base Oficial» aparecia quando a contagem local
//     dava zero, sem ninguém verificar se a Nuvem aceitou alguma linha.
//
// Agora há um contador só — `contarAtivosPorSubir` — e o cartão só fica verde
// com as chaves aceites pelo envio (`aceitesNoUltimoEnvio`).
// ============================================================================
import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { db } from '../services/sqliteService';
import { contarAtivosPorSubir, getUnsyncedAssetsCount } from '../services/syncService';

const linha = (over: Record<string, unknown> = {}) => ({
  id: 'PK-1',
  primarykey: 'PK-1',
  tenantid: 'CICOPAL',
  filial: '010101',
  _is_synced: 0,
  _is_deleted: 0,
  ...over
});

const sessao = (filial = '010101') => {
  localStorage.setItem(
    'gbr_user_session',
    JSON.stringify({ id: 'u-1', email: 'a@b.c', tenantid: 'CICOPAL' })
  );
  sessionStorage.setItem('filial', filial);
  localStorage.setItem('filial', filial);
};

describe('contarAtivosPorSubir — a fila do contrato e da filial da sessão', () => {
  beforeEach(async () => {
    await db.local_assets.clear();
    await db.ativos.clear();
    localStorage.clear();
    sessionStorage.clear();
  });

  afterEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    vi.restoreAllMocks();
  });

  it('conta só o contrato e a filial da sessão', async () => {
    sessao();
    await db.local_assets.bulkPut([
      linha() as never,
      linha({ id: 'PK-2', primarykey: 'PK-2' }) as never,
      linha({ id: 'OUTRA-FILIAL', primarykey: 'OUTRA-FILIAL', filial: '010105' }) as never,
      linha({ id: 'OUTRO-CONTRATO', primarykey: 'OUTRO-CONTRATO', tenantid: 'GRUPOCISCO' }) as never,
      linha({ id: 'JA-SUBIU', primarykey: 'JA-SUBIU', _is_synced: 1 }) as never
    ]);

    await expect(contarAtivosPorSubir()).resolves.toEqual({ pendentes: 2, falhas: 0 });
  });

  it('conta a exclusão que ainda não subiu (`_is_deleted = 1`, `_is_synced = 0`)', async () => {
    sessao();
    await db.local_assets.put(
      linha({ id: 'APAGADO', primarykey: 'APAGADO', _is_deleted: 1, _is_synced: 0 }) as never
    );

    await expect(contarAtivosPorSubir()).resolves.toEqual({ pendentes: 1, falhas: 0 });
  });

  it('a exclusão sai da contagem depois de a Nuvem aceitar (`_is_synced = 1`)', async () => {
    sessao();
    await db.local_assets.bulkPut([
      linha({ id: 'APAGADO', primarykey: 'APAGADO', _is_deleted: 1, _is_synced: 0 }) as never,
      linha({ id: 'APAGADO-SUBIU', primarykey: 'APAGADO-SUBIU', _is_deleted: 1, _is_synced: 1 }) as never
    ]);

    await expect(contarAtivosPorSubir()).resolves.toEqual({ pendentes: 1, falhas: 0 });
  });

  it('conta as falhas de envio sem mudar o número de pendentes', async () => {
    sessao();
    await db.local_assets.bulkPut([
      linha({ id: 'PK-1', primarykey: 'PK-1', _syncFailAt: '2026-12-22T10:00:00Z' }) as never,
      linha({ id: 'PK-2', primarykey: 'PK-2' }) as never
    ]);

    await expect(contarAtivosPorSubir()).resolves.toEqual({ pendentes: 2, falhas: 1 });
  });

  it('sem sessão conta o aparelho inteiro, incluindo as exclusões por subir', async () => {
    await db.local_assets.bulkPut([
      linha() as never,
      linha({ id: 'OUTRO-CONTRATO', primarykey: 'OUTRO-CONTRATO', tenantid: 'GRUPOCISCO' }) as never,
      linha({ id: 'APAGADO', primarykey: 'APAGADO', _is_deleted: 1, _is_synced: 0 }) as never
    ]);

    await expect(contarAtivosPorSubir()).resolves.toEqual({ pendentes: 3, falhas: 0 });
  });

  it('`getUnsyncedAssetsCount` devolve o mesmo número do contador único', async () => {
    sessao();
    await db.local_assets.bulkPut([
      linha() as never,
      linha({ id: 'PK-2', primarykey: 'PK-2' }) as never,
      linha({ id: 'OUTRA-FILIAL', primarykey: 'OUTRA-FILIAL', filial: '010105' }) as never
    ]);

    const { pendentes } = await contarAtivosPorSubir();
    await expect(getUnsyncedAssetsCount()).resolves.toBe(pendentes);
  });
});

describe('ligação real — o selo, o cartão e o Gestor leem o mesmo contador', () => {
  const raiz = process.cwd();
  const ler = (caminho: string): string => readFileSync(join(raiz, 'src', caminho), 'utf8');

  it('o selo do cabeçalho usa `contarAtivosPorSubir` e não o contador antigo', () => {
    const selo = ler('components/SyncBadge.tsx');
    expect(selo).toContain('contarAtivosPorSubir');
    expect(selo).not.toContain('contarPendentesDoAparelho');
  });

  it('o cartão lê pendentes e falhas do contador único numa só passagem', () => {
    const cartao = ler('components/NuvemPendentesCard.tsx');
    expect(cartao).toContain('contarAtivosPorSubir()');
    // Duas leituras davam duas passagens pela tabela para a mesma fila.
    expect(cartao).not.toContain('getUnsyncedAssetsCount');
  });

  it('o Gestor usa `getUnsyncedAssetsCount`, que é o mesmo contador', () => {
    expect(ler('components/SyncManager.tsx')).toContain('getUnsyncedAssetsCount');
  });

  it('o cartão recebe as chaves aceites pelo envio', () => {
    const app = ler('App.tsx');
    expect(app).toContain('aceitesNoUltimoEnvio={aceitesNoUltimoEnvio}');
    // O número vive na loja: o ciclo de fundo também tem de o poder escrever.
    expect(app).toContain('estado.aceitesNoUltimoEnvio');
  });

  it('as chaves aceites do `pushLocalChanges` contam para a caixa verde', () => {
    const app = ler('App.tsx');
    // O push devolve o que a Nuvem aceitou, em vez de nada.
    expect(app).toContain('const pushLocalChanges = useCallback(async (skipLoadingState = false): Promise<number>');
    expect(app).toContain('return syncedIds.length;');
    // A conta do envio soma o push à fila da nuvem.
    expect(app).toContain(
      "aceitesNoPush = await comTecto(pushLocalChanges(true), 60_000, 'envio das alterações locais');"
    );
    expect(app).toContain('registarAceitesDoEnvio(aceitesNoPush, filaDeAtivos);');
    // E o envio começa sempre do zero, para não arrastar o número anterior.
    expect(app).toContain('zerarAceitesDoEnvio();');
  });
});
