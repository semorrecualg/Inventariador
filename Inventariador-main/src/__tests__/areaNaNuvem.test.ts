// ============================================================================
// areaNaNuvem.test.ts — o `areaId` sobrevive à sincronização com a Supabase.
//
// O `areaId`/`areaName` nasciam no aparelho e não existiam em nenhuma coluna da
// nuvem: a projeção do envio leva as 21 colunas do contrato e as pontes
// conhecidas (`local_master`, `gps_lat`/`gps_lng`, `conferido`), e a área não
// estava em nenhuma. O pull/restauro devolvia o ativo conferido sem a área.
//
// A ponte passa a viver em `utils/assetAddress` (`assetAreaColumns` no envio,
// `areaDaNuvem` no pull), e o mapeamento do Dexie (`mapAssetToDexie`) tem de
// guardar os dois campos: o `bulkPut` da carga substitui o registo inteiro.
// ============================================================================
// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { beforeEach, describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { areaDaNuvem, assetAreaColumns } from '../utils/assetAddress';
import { mapCloudAssetRow } from '../services/supabaseService';
import { db, sqliteService } from '../services/sqliteService';

// jsdom não tem `import.meta.url` de ficheiro: a raiz vem do cwd do vitest.
const srcRoot = join(process.cwd(), 'src');
const fonte = (rel: string): string => readFileSync(join(srcRoot, rel), 'utf8');

/** Código sem comentários: um comentário pode citar o padrão antigo. */
const semComentarios = (codigo: string): string =>
  codigo.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');

describe('assetAreaColumns — a área sobe como `area_id`', () => {
  it('leva a área escolhida, sem espaços a mais', () => {
    expect(assetAreaColumns({ areaId: '  SALA 1 ', areaName: 'SALA 1' })).toEqual({
      area_id: 'SALA 1'
    });
  });

  it('sem área não envia coluna nenhuma (não apaga a da nuvem)', () => {
    expect(assetAreaColumns({ areaId: '   ', endereco: 'ALMOX CENTRAL' })).toEqual({});
    expect(assetAreaColumns({})).toEqual({});
    expect(assetAreaColumns(null)).toEqual({});
  });
});

describe('areaDaNuvem — a área desce no pull', () => {
  it('traz `area_id` para `areaId` e `areaName`', () => {
    expect(areaDaNuvem({ area_id: 'SALA 1' })).toEqual({
      areaId: 'SALA 1',
      areaName: 'SALA 1'
    });
  });

  it('linha sem a coluna não apaga a área do aparelho', () => {
    expect(areaDaNuvem({})).toEqual({});
    expect(areaDaNuvem({ area_id: '  ' })).toEqual({});
  });

  it('`mapCloudAssetRow` devolve a área ao ativo', () => {
    const asset = mapCloudAssetRow({
      id: 'AT-1',
      tenantid: 'T',
      filial: 'F',
      endereco: 'ALMOX CENTRAL',
      area_id: 'SALA 1'
    } as Record<string, unknown>);
    expect(asset.areaId).toBe('SALA 1');
    expect(asset.areaName).toBe('SALA 1');
  });

  it('a área não se lê do `local_master`: são valores diferentes', () => {
    // `local_master` é o endereço ABERTO no inventário (`selectedLocation`); a
    // área é a que o operador escolheu. Derivar uma da outra trocava a área.
    const asset = mapCloudAssetRow({
      id: 'AT-3',
      tenantid: 'T',
      filial: 'F',
      endereco: 'ALMOX CENTRAL',
      local_master: 'SALA 1',
      area_id: 'PÁTIO EXTERNO'
    } as Record<string, unknown>);
    expect(asset._localMaster).toBe('SALA 1');
    expect(asset.areaId).toBe('PÁTIO EXTERNO');
  });

  it('linha sem `area_id` não inventa área', () => {
    const asset = mapCloudAssetRow({
      id: 'AT-2',
      tenantid: 'T',
      filial: 'F',
      endereco: 'ALMOX CENTRAL'
    } as Record<string, unknown>);
    expect(asset.areaId).toBeUndefined();
  });
});

describe('as pontas da sincronização usam a ponte da área', () => {
  it('o envio leva `area_id` nos dois caminhos', () => {
    for (const rel of ['services/syncService.ts', 'services/supabaseService.ts']) {
      const bloco = semComentarios(fonte(rel));
      expect(bloco, `${rel} deixou de enviar a área`).toContain('assetAreaColumns(');
    }
  });

  it('o pull e a descarga da base trazem a área', () => {
    const nuvem = semComentarios(fonte('services/supabaseService.ts'));
    expect(nuvem, 'o pull deixou de trazer a área').toContain('areaDaNuvem(');
    expect(nuvem, 'a descarga da base não pede `area_id`').toContain("'area_id'");
  });

  it('o mapeamento do Dexie guarda a área (o bulkPut substitui o registo)', () => {
    const dexie = semComentarios(fonte('services/sqliteService.ts'));
    expect(dexie, 'o mapeamento do lote perde a área').toMatch(/areaId:\s*asset\.areaId/);
    expect(dexie, 'a área deixou de ser campo do aparelho no pull')
      .toMatch(/CAMPOS_DO_APARELHO[\s\S]*'areaId'[\s\S]*'areaName'/);
  });
});
describe('a área do aparelho sobrevive à descarga da base', () => {
  const KEY = '001288';
  const TENANT = 'CICOPAL';
  const baseRow = (extra: Record<string, unknown> = {}) => ({
    id: KEY,
    primarykey: KEY,
    tenantid: TENANT,
    filial: '010101 CICOPAL GO',
    status: 'CONFERIDO',
    etiqueta: 'ETQ-1',
    qt: 1,
    descricaodoativo: 'ATIVO',
    endereco: 'ALMOX CENTRAL',
    ...extra
  });

  beforeEach(async () => {
    await db.local_assets.clear();
    await db.ativos.clear();
  });

  it('linha da nuvem sem `area_id` não apaga a área gravada no aparelho', async () => {
    // O caso real: `area_id` foi criada depois, com a tabela já cheia (0 de
    // 12088 com área). O primeiro pull traz estas linhas sem área.
    await sqliteService.bulkInsertAssetsOfflineFirst([
      baseRow({ areaId: 'SALA 1', areaName: 'SALA 1' })
    ]);
    await sqliteService.bulkInsertAssetsOfflineFirst(
      [mapCloudAssetRow(baseRow()) as unknown as Record<string, unknown>],
      undefined,
      { markSynced: true }
    );

    const row = await db.local_assets.get([TENANT, KEY]);
    expect(row?.areaId).toBe('SALA 1');
    expect(row?.areaName).toBe('SALA 1');
    expect(row?._is_synced).toBe(1);
  });

  it('linha da nuvem com `area_id` substitui a área do aparelho', async () => {
    await sqliteService.bulkInsertAssetsOfflineFirst([
      baseRow({ areaId: 'SALA 1', areaName: 'SALA 1' })
    ]);
    await sqliteService.bulkInsertAssetsOfflineFirst(
      [mapCloudAssetRow(baseRow({ area_id: 'PÁTIO EXTERNO' })) as unknown as Record<string, unknown>],
      undefined,
      { markSynced: true }
    );

    const row = await db.local_assets.get([TENANT, KEY]);
    expect(row?.areaId).toBe('PÁTIO EXTERNO');
    expect(row?.areaName).toBe('PÁTIO EXTERNO');
  });
});
