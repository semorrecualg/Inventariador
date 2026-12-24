// @vitest-environment jsdom
// ============================================================================
// pullPendenciaDoDisco.test.ts — o pull não regrava a pendência que a nuvem já
// aceitou.
//
// A caixa amarela «N ativos para a Base Oficial» voltava com os mesmos 23
// ativos logo depois de o envio terminar em «BASE SINCRONIZADA». O envio marca
// `_is_synced = 1` no Dexie (`markAssetsSynced`) e só depois o estado em memória
// acompanha (`setInventory`). Um pull que corra nessa janela lia `prev.assets`
// com `_is_synced = 0`, o merge defendia essa pendência e `persistAssetsBatch`
// regravava `_is_synced = 0` por cima da linha aceite.
//
// Este ficheiro fixa a regra (a pendência é a do disco) e o disco (depois do
// pull, a linha aceite continua sincronizada e a fila só tem os ainda por
// enviar).
// ============================================================================
import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

vi.stubEnv('VITE_SUPABASE_URL', 'https://fake.supabase.co');
vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'fake-anon-key');
vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: vi.fn(() => false) } }));

import { db, sqliteService } from '../services/sqliteService';
import type { DexieAsset } from '../services/sqliteService';
import { mergeDeltaPull } from '../utils/mergeDeltaPull';
import { mesclarLinhaDoPull } from '../utils/mergePullCompleto';
import { estadoComPendenciaDoDisco, idsPendentesNoDisco } from '../utils/pendenciaDoDisco';
import type { Asset } from '../types';

const ativo = (over: Record<string, unknown> = {}): Asset =>
  ({
    id: 'PK-1',
    primarykey: 'PK-1',
    tenantid: 'CICOPAL',
    filial: '010101 CICOPAL GO',
    etiqueta: '007222',
    status: 'P',
    _is_synced: 1,
    ...over
  }) as unknown as Asset;

const guardado = async (key: string): Promise<DexieAsset | undefined> =>
  (await db.local_assets.where('primarykey').equals(key).first()) as DexieAsset | undefined;

describe('regressão da caixa amarela — o pull confia na pendência do disco', () => {
  beforeEach(async () => {
    for (const tabela of [db.ativos, db.local_assets]) await tabela.clear();
  });

  it('linha que o push aceitou não volta a `_is_synced = 0` no delta seguinte', async () => {
    // O disco já reflecte o envio: PK-1 aceite (1), PK-2 ainda por enviar (0).
    await db.local_assets.put(ativo({ id: 'PK-1', primarykey: 'PK-1', _is_synced: 1 }) as never);
    await db.local_assets.put(ativo({ id: 'PK-2', primarykey: 'PK-2', _is_synced: 0 }) as never);

    // O estado em memória ainda está atrás do envio: as duas linhas com 0, e o
    // toque da sessão ainda aponta para PK-1.
    const estadoDesatualizado = [
      ativo({ id: 'PK-1', primarykey: 'PK-1', _is_synced: 0, descricaodoativo: 'versão do aparelho' }),
      ativo({ id: 'PK-2', primarykey: 'PK-2', _is_synced: 0, descricaodoativo: 'versão do aparelho' })
    ];

    const chavesPendentesNoDisco = await sqliteService.lerChavesPendentes();
    expect(chavesPendentesNoDisco).not.toBeNull();
    expect(Array.from(chavesPendentesNoDisco || [])).toEqual(['PK-2']);

    const estadoParaMerge = estadoComPendenciaDoDisco(estadoDesatualizado, chavesPendentesNoDisco);
    const dirtyIds = idsPendentesNoDisco(['PK-1', 'PK-2'], chavesPendentesNoDisco);
    expect(dirtyIds).toEqual(['PK-2']);

    const nuvem = [
      ativo({ id: 'PK-1', primarykey: 'PK-1', descricaodoativo: 'versão do aparelho' }),
      ativo({ id: 'PK-2', primarykey: 'PK-2', descricaodoativo: 'versão da nuvem' })
    ];

    const { assets, decisaoLocal } = mergeDeltaPull({
      prevAssets: estadoParaMerge,
      cloudAssets: nuvem,
      dirtyIds
    });

    // PK-1 fica igual à nuvem e não volta ao disco; PK-2 continua pendente.
    expect(decisaoLocal.map(a => a.id)).toEqual(['PK-2']);
    expect(Number(assets.find(a => a.id === 'PK-1')?._is_synced)).toBe(1);

    await sqliteService.persistAssetsBatch(decisaoLocal as unknown as Record<string, unknown>[]);

    expect(Number((await guardado('PK-1'))?._is_synced)).toBe(1);
    expect(Number((await guardado('PK-2'))?._is_synced)).toBe(0);
    // A fila do disco só tem o ativo que ainda falta enviar: a caixa amarela
    // conta 1, não 2.
    expect(await db.local_assets.where('_is_synced').equals(0).count()).toBe(1);
  });

  it('pull completo: cópia do estado já sincronizada no disco não regrava a pendência', async () => {
    await db.local_assets.put(ativo({ id: 'PK-1', primarykey: 'PK-1', _is_synced: 1 }) as never);
    const chavesPendentesNoDisco = await sqliteService.lerChavesPendentes();

    const [local] = estadoComPendenciaDoDisco(
      [ativo({ id: 'PK-1', primarykey: 'PK-1', _is_synced: 0, descricaodoativo: 'editado' })],
      chavesPendentesNoDisco
    );
    const nuvem = ativo({ id: 'PK-1', primarykey: 'PK-1', descricaodoativo: 'editado' });

    const { registo, decisaoLocal } = mesclarLinhaDoPull(nuvem, local);

    expect(Number(registo._is_synced)).toBe(1);
    expect(decisaoLocal).toBe(false);
  });

  it('sem leitura do disco o merge mantém a defesa antiga da pendência', () => {
    const estado = [ativo({ _is_synced: 0 })];

    const [local] = estadoComPendenciaDoDisco(estado, null);

    expect(Number(local._is_synced)).toBe(0);
    expect(idsPendentesNoDisco(['PK-1', 'PK-2'], null)).toEqual(['PK-1', 'PK-2']);
    const { registo, decisaoLocal } = mesclarLinhaDoPull(ativo(), local);
    expect(Number(registo._is_synced)).toBe(0);
    expect(decisaoLocal).toBe(true);
  });
});

describe('pull — o contrato do App', () => {
  it('lê as chaves pendentes do disco antes de montar o estado', () => {
    const fonte = readFileSync(join(process.cwd(), 'src', 'App.tsx'), 'utf8');
    const leitura = fonte.indexOf('await sqliteService.lerChavesPendentes()');
    const merge = fonte.indexOf('estadoComPendenciaDoDisco(prev.assets, chavesPendentesNoDisco)');
    expect(leitura).toBeGreaterThan(-1);
    expect(merge).toBeGreaterThan(leitura);
    // O merge dos dois caminhos (delta e completo) usa a cópia do disco.
    expect(fonte).toContain('prevAssets: estadoParaMerge');
    expect(fonte).toContain('new Map(estadoParaMerge.map(');
    expect(fonte).toContain('idsPendentesNoDisco(dirtyAssetsRef.current, chavesPendentesNoDisco)');
  });
});
