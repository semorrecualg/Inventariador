// @vitest-environment jsdom
// ============================================================================
// valorAquisicaoNaNuvem.test.ts — o valor da planilha não se perde no envio
// nem no pull.
//
// A nuvem não guarda `_sourceRow` e pode ainda ter `vlraquisic = 0` (carga
// antiga). Estes testes fixam a regra única também na saída (projeção do envio
// e `vlraquisic` da fila) e na entrada (pull não apaga a prova literal nem o
// valor que só o aparelho tem).
// ============================================================================
import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { db, sqliteService } from '../services/sqliteService';
import type { DexieAsset } from '../services/sqliteService';
import { ativoJaNaNuvem, projecaoDoEnvio } from '../utils/ativoJaNaNuvem';
import { preservarValorDeAquisicaoLocal } from '../utils/valorAquisicao';
import { mergeDeltaPull } from '../utils/mergeDeltaPull';
import { mesclarLinhaDoPull } from '../utils/mergePullCompleto';
import { mesclarEventoDeAtivo } from '../utils/realtimeAtivos';
import type { Asset } from '../types';

const TENANT = 'CICOPAL';
const PK = '01010100000021610002';

const local = (over: Record<string, unknown> = {}) =>
  ({
    id: PK,
    tenantid: TENANT,
    filial: '010101 CICOPAL GO',
    primarykey: PK,
    etiqueta: '005169',
    status: 'EM USO',
    qt: 1,
    descricaodoativo: 'NIVELADOR DOCA',
    vlraquisic: 0,
    _sourceRow: { vlraquisic: '6542.64' },
    _is_synced: 0,
    _is_deleted: 0,
    ...over
  }) as unknown as Record<string, unknown>;

const nuvem = (over: Record<string, unknown> = {}) =>
  ({
    id: PK,
    tenantid: TENANT,
    filial: '010101 CICOPAL GO',
    primarykey: PK,
    etiqueta: '005169',
    status: 'EM USO',
    qt: 1,
    descricaodoativo: 'NIVELADOR DOCA',
    vlraquisic: 0,
    _is_synced: 1,
    _is_deleted: 0,
    ...over
  }) as unknown as Record<string, unknown>;

describe('projeção do envio — valor da planilha quando a coluna está a zero', () => {
  it('leva o número do texto literal', () => {
    expect(projecaoDoEnvio(local()).vlraquisic).toBe(6542.64);
  });

  it('a nuvem com zero continua a pedir envio; com o valor já lá, não', () => {
    const registo = local();
    expect(ativoJaNaNuvem(registo, nuvem())).toBe(false);
    expect(ativoJaNaNuvem(registo, nuvem({ vlraquisic: 6542.64 }))).toBe(true);
  });
});

describe('preservarValorDeAquisicaoLocal — o pull não zera o valor', () => {
  it('mantém o valor e a prova literal quando a nuvem não os traz', () => {
    const preservado = preservarValorDeAquisicaoLocal(nuvem(), local());
    expect(preservado.vlraquisic).toBe(6542.64);
    expect(preservado._sourceRow).toEqual({ vlraquisic: '6542.64' });
    expect(preservado._is_synced).toBe(0);
  });

  it('quando a nuvem já tem valor, só guarda a prova literal se faltar', () => {
    const preservado = preservarValorDeAquisicaoLocal(nuvem({ vlraquisic: 7000 }), local());
    expect(preservado.vlraquisic).toBeUndefined();
    expect(preservado._sourceRow).toEqual({ vlraquisic: '6542.64' });
  });

  it('sem linha local ou com valor dito pela nuvem não inventa nada', () => {
    expect(preservarValorDeAquisicaoLocal(nuvem(), null)).toEqual({});
    const semValor = preservarValorDeAquisicaoLocal(nuvem(), local({ _sourceRow: { vlraquisic: '' } }));
    expect(semValor.vlraquisic).toBeUndefined();
    expect(semValor._is_synced).toBeUndefined();
  });
});

describe('mergeDeltaPull — a linha da nuvem a zero não apaga o valor do aparelho', () => {
  it('devolve o valor e a prova local na decisão a regravar', () => {
    const { assets, decisaoLocal } = mergeDeltaPull({
      prevAssets: [local() as unknown as Asset],
      cloudAssets: [nuvem() as unknown as Asset],
      dirtyIds: []
    });

    expect(assets[0].vlraquisic).toBe(6542.64);
    expect((assets[0] as unknown as Record<string, unknown>)._sourceRow).toEqual({ vlraquisic: '6542.64' });
    expect(decisaoLocal).toHaveLength(1);
    expect(Number(decisaoLocal[0]._is_synced)).toBe(0);
  });
});

describe('pull completo (App.tsx) e delta — a mesma linha dá o mesmo resultado', () => {
  it('nuvem a zero com prova local pendente: os dois caminhos coincidem', () => {
    const localPendente = local() as unknown as Asset;
    const nuvemZero = nuvem() as unknown as Asset;

    const completo = mesclarLinhaDoPull(nuvemZero, localPendente);
    const delta = mergeDeltaPull({ prevAssets: [localPendente], cloudAssets: [nuvemZero], dirtyIds: [] });

    expect(completo.decisaoLocal).toBe(true);
    expect(completo.registo.vlraquisic).toBe(6542.64);
    expect(delta.assets[0]).toEqual(completo.registo);
    expect(delta.decisaoLocal).toEqual([completo.registo]);
  });

  it('sem pendência local os dois caminhos também coincidem', () => {
    const localSincronizado = local({ _is_synced: 1 }) as unknown as Asset;
    const nuvemZero = nuvem() as unknown as Asset;

    const completo = mesclarLinhaDoPull(nuvemZero, localSincronizado);
    const delta = mergeDeltaPull({ prevAssets: [localSincronizado], cloudAssets: [nuvemZero], dirtyIds: [] });

    expect(delta.assets[0]).toEqual(completo.registo);
    expect(delta.decisaoLocal).toEqual([completo.registo]);
  });

  it('o delta chama preservarValorDeAquisicaoLocal em vez de copiar a regra', () => {
    const delta = readFileSync(join(process.cwd(), 'src', 'utils', 'mergeDeltaPull.ts'), 'utf8');
    expect(delta).toContain('preservarValorDeAquisicaoLocal(');
    expect(delta).not.toContain('_sourceRow =');
    const app = readFileSync(join(process.cwd(), 'src', 'App.tsx'), 'utf8');
    expect(app).toContain('mesclarLinhaDoPull(cloudAsset, local)');
  });

  it('a escrita dos espelhos e o evento em tempo real usam o mesmo helper', () => {
    const raiz = process.cwd();
    expect(readFileSync(join(raiz, 'src', 'services', 'sqliteService.ts'), 'utf8'))
      .toContain('preservarValorDeAquisicaoNoLote(');
    expect(readFileSync(join(raiz, 'src', 'utils', 'realtimeAtivos.ts'), 'utf8'))
      .toContain('preservarValorDeAquisicaoLocal(');
  });
});

describe('evento em tempo real — a linha da nuvem a zero não apaga o valor do aparelho', () => {
  it('sem pendência local, o valor e a prova da planilha ficam no registo', () => {
    const localSincronizado = local({ _is_synced: 1 }) as unknown as Asset;
    const decisao = mesclarEventoDeAtivo(localSincronizado, nuvem() as unknown as Asset, false);

    expect(decisao.registo.vlraquisic).toBe(6542.64);
    expect((decisao.registo as unknown as Record<string, unknown>)._sourceRow).toEqual({ vlraquisic: '6542.64' });
  });

  it('com pendência local, o valor também não volta a zero', () => {
    const localPendente = local() as unknown as Asset;
    const decisao = mesclarEventoDeAtivo(localPendente, nuvem({ status: 'OUTRO' }) as unknown as Asset, true);

    expect(decisao.registo.vlraquisic).toBe(6542.64);
    expect((decisao.registo as unknown as Record<string, unknown>)._sourceRow).toEqual({ vlraquisic: '6542.64' });
  });
});

describe('sqliteService — o pull não apaga a prova da planilha no disco', () => {
  beforeEach(async () => {
    await db.local_assets.clear();
    await db.ativos.clear();
  });

  it('persistAssetsBatch mantém o valor e o texto literal do registo local', async () => {
    await db.local_assets.put(local() as never);
    await db.ativos.put(local() as never);

    await sqliteService.persistAssetsBatch([nuvem()]);

    const guardado = (await db.ativos.where('primarykey').equals(PK).first()) as DexieAsset;
    expect(guardado.vlraquisic).toBe(6542.64);
    expect(guardado._sourceRow).toEqual({ vlraquisic: '6542.64' });
    expect(Number(guardado._is_synced)).toBe(0);
  });

  it('bulkInsertAssetsOfflineFirst também preserva a prova local quando a nuvem não a tem', async () => {
    await db.local_assets.put(local() as never);
    await db.ativos.put(local() as never);

    await sqliteService.bulkInsertAssetsOfflineFirst([nuvem()], undefined, { markSynced: true });

    const guardado = (await db.ativos.where('primarykey').equals(PK).first()) as DexieAsset;
    expect(guardado.vlraquisic).toBe(6542.64);
    expect(guardado._sourceRow).toEqual({ vlraquisic: '6542.64' });
  });

  it('o valor numérico local sem prova literal também sobrevive à linha da nuvem a zero', async () => {
    await db.local_assets.put(local({ _sourceRow: undefined, vlraquisic: 812200.7, _is_synced: 1 }) as never);
    await db.ativos.put(local({ _sourceRow: undefined, vlraquisic: 812200.7, _is_synced: 1 }) as never);

    await sqliteService.persistAssetsBatch([nuvem()]);

    const guardado = (await db.ativos.where('primarykey').equals(PK).first()) as DexieAsset;
    expect(guardado.vlraquisic).toBe(812200.7);
    expect(Number(guardado._is_synced)).toBe(0);
  });
});
