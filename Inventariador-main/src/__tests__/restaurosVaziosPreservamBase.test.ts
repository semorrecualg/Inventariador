// @vitest-environment jsdom
// Restauros que NÃO são o de arranque: pacote seguro do telemóvel, backup
// físico em lista (Gestor de Base) e importação de planilha. Prova que um
// pacote/ficheiro vazio não consegue esvaziar a base local em nenhum deles.
import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import Dexie from 'dexie';
import { db, sqliteService, type DexieAsset } from '../services/sqliteService';
import { substituirBaseLocalPorArray } from '../services/localDbService';
import { DatabaseLoaderService } from '../services/DatabaseLoaderService';
import { buildSecurityExport, restoreSecurityExport } from '../services/securityExportService';

// persistenceService/localDbService importam o cliente Supabase; nada disto é usado.
vi.mock('../services/supabaseService', () => ({
  syncAssetsToCloudAndMark: vi.fn(),
  syncConfigToCloud: vi.fn()
}));

const row = (primarykey: string): DexieAsset =>
  ({ id: primarykey, primarykey, tenantid: 'CICOPAL', etiqueta: primarykey } as unknown as DexieAsset);

let counter = 0;
function makePackageDb(): Dexie {
  const d = new Dexie(`RestaurosVazios_${++counter}`);
  d.version(1).stores({ assets_test: 'primarykey', config_test: 'key' });
  return d;
}

/** XLSX mínimo: só o cabeçalho do contrato, sem nenhuma linha de dados. */
function planilhaSemLinhas(): File {
  const headers = [
    'tenantid', 'filial', 'status', 'etiqueta', 'qt',
    'descricaodoativo', 'serial', 'dataaqusic', 'cnpj',
    'nomefornecedor', 'notafiscal', 'endereco', 'registro',
    'subreg', 'databaixa', 'contacontabil', 'primarykey',
    'centrodecusto', 'vlraquisic', 'sn1_recno', 'sn3_recno'
  ];
  const headerRow = headers.map(h => `<Cell><Data ss:Type="String">${h}</Data></Cell>`).join('');
  const xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"' +
    ' xmlns:o="urn:schemas-microsoft-com:office:office"' +
    ' xmlns:x="urn:schemas-microsoft-com:office:excel"' +
    ' xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">' +
    '<Worksheet ss:Name="Planilha1"><Table><Row>' + headerRow + '</Row></Table></Worksheet>' +
    '</Workbook>';
  return new File([xml], 'vazia.xlsx', { type: 'application/vnd.ms-excel' });
}

describe('pacote seguro do telemóvel: pacote vazio não esvazia a base', () => {
  it('recusa o restauro de um pacote exportado de uma base vazia', async () => {
    const src = makePackageDb();
    const dst = makePackageDb();
    await src.open();
    await dst.open();
    try {
      await dst.table('assets_test').put({ primarykey: 'INTACTO' });
      const manifest = await buildSecurityExport(src);
      // O pacote vazio (0 registos em todas as tabelas) passa a verificação.
      expect(Object.values(manifest.tables).every(t => t.count === 0)).toBe(true);

      await expect(restoreSecurityExport(manifest, dst)).rejects.toThrow(/sem registos/i);

      expect((await dst.table('assets_test').toArray()).map(r => r.primarykey)).toEqual(['INTACTO']);
    } finally {
      await src.delete();
      await dst.delete();
    }
  });

  it('preserva a tabela que vem vazia e restaura só a que traz registos', async () => {
    const src = makePackageDb();
    const dst = makePackageDb();
    await src.open();
    await dst.open();
    try {
      await src.table('assets_test').bulkAdd([{ primarykey: 'A-001' }]);
      // config_test fica vazia na origem e tem conteúdo no destino.
      await dst.table('config_test').put({ key: 'k', value: 'guardar' });

      const manifest = await buildSecurityExport(src);
      const result = await restoreSecurityExport(manifest, dst);

      expect(result.restored).toEqual({ assets_test: 1 });
      expect(result.preserved).toEqual(['config_test']);
      expect(await dst.table('config_test').toArray()).toEqual([{ key: 'k', value: 'guardar' }]);
    } finally {
      await src.delete();
      await dst.delete();
    }
  });
});

describe('pacote seguro antigo: evento da trilha sem `_synced` continua na fila', () => {
  it('carimba `_synced = 0` no restauro, para o índice da v15 contar o evento', async () => {
    const src = new Dexie(`RestaurosTrilha_src_${++counter}`);
    src.version(1).stores({ audit_logs: 'id' });
    const dst = new Dexie(`RestaurosTrilha_dst_${++counter}`);
    dst.version(1).stores({ audit_logs: 'id' });
    await src.open();
    await dst.open();
    try {
      // Evento gravado antes de a coluna existir: sem carimbo não era indexado.
      await src.table('audit_logs').put({ id: 'LOG_ANTIGO', acao: 'CONFERENCIA' });

      const manifest = await buildSecurityExport(src);
      await restoreSecurityExport(manifest, dst);

      expect((await dst.table('audit_logs').get('LOG_ANTIGO'))?._synced).toBe(0);
    } finally {
      await src.delete();
      await dst.delete();
    }
  });
});

describe('backup físico em lista (Gestor de Base): lista vazia não esvazia a base', () => {
  beforeEach(async () => {
    await db.local_assets.clear();
    await db.ativos.clear();
    await db.SYSTEM_CONTEXT.clear();
  });

  it('recusa a lista vazia e deixa a base local intacta', async () => {
    await db.local_assets.bulkPut([row('a'), row('b')]);
    await db.ativos.bulkPut([row('a'), row('b')]);

    await expect(substituirBaseLocalPorArray([])).rejects.toThrow(/sem ativos/i);

    await expect(db.local_assets.count()).resolves.toBe(2);
    await expect(db.ativos.count()).resolves.toBe(2);
  });

  it('substitui a base quando a lista traz ativos', async () => {
    await db.local_assets.bulkPut([row('velho')]);

    await expect(substituirBaseLocalPorArray([row('x'), row('y')])).resolves.toBe(2);

    const pks = (await db.local_assets.toArray()).map(a => a.primarykey).sort();
    expect(pks).toEqual(['x', 'y']);
    await expect(db.ativos.count()).resolves.toBe(2);
  });
});

describe('importação de planilha: ficheiro vazio não esvazia a base', () => {
  beforeEach(async () => {
    await db.local_assets.clear();
    await db.ativos.clear();
    await db.SYSTEM_CONTEXT.clear();
    await sqliteService.migrateLegacyTenantids();
  });

  it('importExcelBulkData recusa a planilha só com cabeçalho sem tocar na base', async () => {
    await db.local_assets.bulkPut([row('a')]);

    await expect(
      new DatabaseLoaderService().importExcelBulkData(planilhaSemLinhas(), 'CICOPAL', 'UNIT1', () => {})
    ).rejects.toThrow(/vazia ou corrompida/i);

    await expect(db.local_assets.count()).resolves.toBe(1);
    await expect(db.local_assets.get(['CICOPAL', 'a'])).resolves.toBeDefined();
  });

  it('injetarDadosEmLotes com lista vazia não apaga nem grava nada', async () => {
    await db.local_assets.bulkPut([row('a')]);

    // A carga só faz bulkPut (nunca clear): zero linhas = zero escritas.
    await expect(DatabaseLoaderService.injetarDadosEmLotes([])).resolves.toBe(0);

    await expect(db.local_assets.count()).resolves.toBe(1);
  });
});
