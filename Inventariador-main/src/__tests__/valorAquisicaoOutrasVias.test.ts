// @vitest-environment jsdom
// ============================================================================
// valorAquisicaoOutrasVias.test.ts — as três vias que ainda gravavam sem a
// regra única do valor de aquisição:
//
//   1. a carga da planilha (`DatabaseLoaderService`, três vias) gravava com
//      `bulkPut` direto: uma linha com `vlraquisic` vazio/zero apagava o valor
//      que o aparelho já tinha no mesmo ativo;
//   2. o evento em tempo real de um ativo desconhecido entrava como vinha da
//      nuvem, sem o helper;
//   3. as edições locais (`App.tsx` e o buffer de escrita do `localDbService`)
//      também não passavam pelo helper.
// ============================================================================
import 'fake-indexeddb/auto';
import * as XLSX from 'xlsx';
import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { db } from '../services/sqliteService';
import type { DexieAsset } from '../services/sqliteService';
import { DatabaseLoaderService } from '../services/DatabaseLoaderService';
import { localDb } from '../services/localDbService';
import { indiceDoAtivoLocal, mesclarEventoDeAtivo } from '../utils/realtimeAtivos';
import type { Asset } from '../types';

const TENANT = 'CICOPAL';
const PK = 'PK-1';
const VALOR = 6542.64;

const base = (over: Record<string, unknown> = {}) =>
  ({
    id: PK,
    tenantid: TENANT,
    filial: 'UNIT1',
    primarykey: PK,
    etiqueta: 'ETQ-1',
    status: 'Em uso',
    qt: 1,
    descricaodoativo: 'NIVELADOR DOCA',
    vlraquisic: VALOR,
    _sourceRow: { vlraquisic: '6542.64' },
    _is_synced: 1,
    _is_deleted: 0,
    ...over
  }) as unknown as Record<string, unknown>;

const limparBase = async (): Promise<void> => {
  await db.local_assets.clear();
  await db.ativos.clear();
  await db.audit_logs.clear();
};

const semear = async (row: Record<string, unknown> = base()): Promise<void> => {
  await db.ativos.put(row as never);
  await db.local_assets.put(row as never);
};

const CABECALHO = [
  'tenantid', 'filial', 'status', 'etiqueta', 'qt', 'descricaodoativo', 'serial',
  'dataaqusic', 'cnpj', 'nomefornecedor', 'notafiscal', 'endereco', 'registro',
  'subreg', 'databaixa', 'contacontabil', 'primarykey', 'centrodecusto',
  'vlraquisic', 'sn1_recno', 'sn3_recno'
];

const planilha = (vlraquisic: string | number): File => {
  const linha = [
    TENANT, 'UNIT1', 'Em uso', 'ETQ-1', 1, 'NIVELADOR DOCA', '', '', '', '', '',
    '', '', '', '', '', PK, '', vlraquisic, 0, 0
  ];
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([CABECALHO, linha]), 'CICOPAL');
  const bytes = XLSX.write(workbook, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
  return new File([bytes], 'carga.xlsx', {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  });
};

const guardado = async (): Promise<DexieAsset> =>
  (await db.ativos.where('primarykey').equals(PK).first()) as DexieAsset;

describe('importação (DatabaseLoaderService) — planilha sem valor não zera o valor do aparelho', () => {
  beforeEach(limparBase);

  it('injetarDadosEmLotes mantém o valor e a pendência de envio', async () => {
    await semear();

    await DatabaseLoaderService.injetarDadosEmLotes([
      { tenantid: TENANT, filial: 'UNIT1', primarykey: PK, etiqueta: 'ETQ-1', vlraquisic: '' }
    ]);

    const linha = await guardado();
    expect(linha.vlraquisic).toBe(VALOR);
    expect(Number(linha._is_synced)).toBe(0);
    const espelho = await db.local_assets.where('primarykey').equals(PK).first();
    expect(espelho?.vlraquisic).toBe(VALOR);
  });

  it('uma planilha com o valor preenchido substitui o antigo', async () => {
    await semear();

    await DatabaseLoaderService.injetarDadosEmLotes([
      { tenantid: TENANT, filial: 'UNIT1', primarykey: PK, etiqueta: 'ETQ-1', vlraquisic: 7000 }
    ]);

    expect((await guardado()).vlraquisic).toBe(7000);
  });

  it('processExcelFile preserva o valor quando a coluna vem vazia', async () => {
    await semear();

    await new DatabaseLoaderService().processExcelFile(planilha(''), TENANT, 'UNIT1', () => {});

    expect((await guardado()).vlraquisic).toBe(VALOR);
  });

  it('importExcelBulkData preserva o valor quando a coluna vem vazia', async () => {
    await semear();

    await new DatabaseLoaderService().importExcelBulkData(planilha(''), TENANT, 'UNIT1', () => {});

    expect((await guardado()).vlraquisic).toBe(VALOR);
  });

  it('um ativo novo com a coluna vazia entra a zero (não inventa valor)', async () => {
    await DatabaseLoaderService.injetarDadosEmLotes([
      { tenantid: TENANT, filial: 'UNIT1', primarykey: 'PK-NOVO', etiqueta: 'ETQ-NOVA', vlraquisic: '' }
    ]);

    const linha = (await db.ativos.where('primarykey').equals('PK-NOVO').first()) as DexieAsset;
    expect(linha.vlraquisic).toBe(0);
  });

  it('a importação grava o número de qualquer texto numérico da planilha', async () => {
    await DatabaseLoaderService.injetarDadosEmLotes([
      { tenantid: TENANT, filial: 'UNIT1', primarykey: 'PK-TXT-1', etiqueta: 'ETQ-T1', vlraquisic: 'R$ 1.234,56' },
      { tenantid: TENANT, filial: 'UNIT1', primarykey: 'PK-TXT-2', etiqueta: 'ETQ-T2', vlraquisic: 'Valor: 1.234,56/unid' }
    ]);
    expect((await db.ativos.where('primarykey').equals('PK-TXT-1').first())?.vlraquisic).toBeCloseTo(1234.56, 2);
    expect((await db.ativos.where('primarykey').equals('PK-TXT-2').first())?.vlraquisic).toBeCloseTo(1234.56, 2);

    await new DatabaseLoaderService().processExcelFile(planilha('1.234'), TENANT, 'UNIT1', () => {});
    expect((await guardado()).vlraquisic).toBe(1234);

    await new DatabaseLoaderService().importExcelBulkData(planilha('1,234.56'), TENANT, 'UNIT1', () => {});
    expect((await guardado()).vlraquisic).toBeCloseTo(1234.56, 2);
  });

  it('a importação não duplica a regra de leitura do valor', () => {
    const fonte = readFileSync(join(process.cwd(), 'src', 'services', 'DatabaseLoaderService.ts'), 'utf8');
    expect(fonte).toContain('parseAssetValue(');
    expect(fonte).not.toContain("replace(/,/g, '.')");
  });
});

describe('evento em tempo real — o INSERT de ativo desconhecido usa o helper', () => {
  it('a linha da nuvem com texto literal e coluna a zero fecha o valor', () => {
    const nuvem = {
      id: 'UUID-NUVEM',
      tenantid: TENANT,
      primarykey: PK,
      vlraquisic: 0,
      _sourceRow: { vlraquisic: '6542.64' }
    } as unknown as Asset;

    const decisao = mesclarEventoDeAtivo(undefined, nuvem, false);

    expect(decisao.registo.vlraquisic).toBe(VALOR);
    expect(decisao.alterou).toBe(true);
  });

  it('um ativo mesmo desconhecido sem prova nenhuma entra como veio', () => {
    const nuvem = { id: 'UUID-NUVEM', tenantid: TENANT, primarykey: PK } as unknown as Asset;

    const decisao = mesclarEventoDeAtivo(undefined, nuvem, false);

    expect(decisao.registo).toBe(nuvem);
  });

  it('a linha da nuvem com a coluna em texto numérico fica com o número', () => {
    const nuvem = {
      id: 'UUID-NUVEM',
      tenantid: TENANT,
      primarykey: PK,
      vlraquisic: '1.234,56'
    } as unknown as Asset;

    const decisao = mesclarEventoDeAtivo(undefined, nuvem, false);

    expect(decisao.registo.vlraquisic).toBeCloseTo(1234.56, 2);
  });

  it('o registo local é encontrado pelo par contrato + primarykey quando o id não bate', () => {
    const local = base() as unknown as Asset;
    const nuvemOutroId = { id: 'UUID-NUVEM', tenantid: TENANT, primarykey: PK } as unknown as Asset;

    expect(indiceDoAtivoLocal([local], nuvemOutroId)).toBe(0);
    expect(indiceDoAtivoLocal([local], { ...nuvemOutroId, primarykey: 'OUTRA' } as unknown as Asset)).toBe(-1);
  });

  it('o ramo realtime do App.tsx passa INSERT e UPDATE por mesclarEventoDeAtivo', () => {
    const app = readFileSync(join(process.cwd(), 'src', 'App.tsx'), 'utf8');
    const inicio = app.indexOf("if (eventType === 'INSERT' || eventType === 'UPDATE')");
    expect(inicio).toBeGreaterThan(-1);
    const fim = app.indexOf("} else if (eventType === 'DELETE')", inicio);
    expect(fim).toBeGreaterThan(inicio);
    const bloco = app.slice(inicio, fim);

    expect(bloco).toContain('indiceDoAtivoLocal(');
    expect(bloco).toContain('mesclarEventoDeAtivo(');
    expect(bloco).not.toContain('updatedAssets.push(nuvem)');
  });
});

describe('edições locais — editar um ativo sem valor não o põe a zero', () => {
  beforeEach(limparBase);

  it('o buffer de escrita do localDbService preserva o valor do registo local', async () => {
    await semear();

    await localDb.assets.put(
      base({
        descricaodoativo: 'EDITADO',
        vlraquisic: 0,
        _sourceRow: undefined,
        _lastUpdated: '2026-12-16T12:00:00.000Z'
      }) as unknown as Asset
    );
    await localDb.assets.flush();

    const linha = await guardado();
    expect(linha.vlraquisic).toBe(VALOR);
    expect(linha.descricaodoativo).toBe('EDITADO');
    expect(Number(linha._is_synced)).toBe(0);
  });

  it('o put no buffer já marca pendência de nuvem antes do flush', async () => {
    await semear();

    await localDb.assets.put(
      base({
        descricaodoativo: 'SÓ DESCRIÇÃO',
        _is_synced: 1,
        _lastUpdated: '2026-01-01T00:00:00.000Z'
      }) as unknown as Asset
    );

    const emBuffer = localDb.assets._mutationBuffer[localDb.assets._mutationBuffer.length - 1]
      ?.asset as unknown as Record<string, unknown>;
    expect(Number(emBuffer._is_synced)).toBe(0);
    expect(typeof emBuffer._lastUpdated).toBe('string');
    expect(emBuffer._lastUpdated).not.toBe('2026-01-01T00:00:00.000Z');

    await localDb.assets.flush();
    const linha = await guardado();
    expect(linha.descricaodoativo).toBe('SÓ DESCRIÇÃO');
    expect(Number(linha._is_synced)).toBe(0);
  });

  it('localDbService.assets.update preserva o valor quando o patch o põe a zero', async () => {
    await semear();

    await localDb.assets.update(PK, { tenantid: TENANT, vlraquisic: 0 });

    expect((await guardado()).vlraquisic).toBe(VALOR);
  });

  it('o App.tsx aplica o helper na edição local e na edição em lote', () => {
    const app = readFileSync(join(process.cwd(), 'src', 'App.tsx'), 'utf8');

    const posEdicao = app.indexOf('const commitAssetUpdate');
    const blocoEdicao = app.slice(posEdicao, app.indexOf('\n  const ', posEdicao + 10));
    expect(blocoEdicao).toContain('preservarValorDeAquisicaoLocal(');

    const posLote = app.indexOf('const bulkUpdateAssets');
    const blocoLote = app.slice(posLote, app.indexOf('\n  const ', posLote + 10));
    expect(blocoLote).toContain('preservarValorDeAquisicaoLocal(');
  });
});
