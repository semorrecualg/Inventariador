// src/__tests__/scanAsset.index.test.ts
// Latência da leitura: `scanAsset` fazia `db.ativos.toArray()` (a tabela toda) e
// o fallback do `handleScan` repetia a varredura 2 a 4 vezes por etiqueta. A
// v13 indexa `etiqueta`, `[etiqueta+filial]` e `[etiqueta+_unitid]`; a leitura
// passa a ser uma consulta de chave, com UMA varredura só como último recurso
// (etiquetas gravadas fora do índice — espaços/minúsculas antigas).
import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { db } from '../services/sqliteService';
import { localDb } from '../services/localDbService';
import type { DexieAsset } from '../services/sqliteService';

// Tenant de seed: valor arbitrário de dados (o produto não fixa tenant algum).
const TENANT = 'TENANT-A';

function seedAsset(over: Partial<DexieAsset>): DexieAsset {
  return {
    id: over.primarykey || 'PK-001',
    primarykey: over.primarykey || 'PK-001',
    tenantid: TENANT,
    filial: 'FILIAL-X',
    status: 'P',
    etiqueta: 'ABC-123',
    tag: 'ABC-123',
    qt: 1,
    descricaodoativo: 'Microcomputador',
    serial: null,
    dataaqusic: null,
    cnpj: null,
    nomefornecedor: null,
    notafiscal: null,
    endereco: null,
    registro: null,
    subreg: null,
    databaixa: null,
    contacontabil: null,
    centrodecusto: null,
    vlraquisic: 0,
    sn1_recno: null,
    sn3_recno: null,
    _is_synced: 1,
    _is_deleted: 0,
    _conferido: 0,
    _plaquetado: 0,
    _aprovado: 0,
    _isNew: 0,
    _is_unitized: 0,
    _is_divergent_baixa: 0,
    _history: null,
    DE_PARA: null,
    _photoUrl: null,
    gps_lat: null,
    gps_lng: null,
    ...over
  };
}

beforeEach(async () => {
  await db.open();
  await db.ativos.clear();
  await db.local_assets.clear();
});

afterEach(async () => {
  await db.ativos.clear();
  await db.local_assets.clear();
  await db.close();
});

describe('localDb.assets.scanAsset — leitura indexada da etiqueta', () => {
  it('encontra por etiqueta + filial no índice [etiqueta+filial]', async () => {
    await db.ativos.put(seedAsset({ primarykey: 'PK-001', etiqueta: 'ABC-123', filial: 'FILIAL-X' }));

    const found = await localDb.assets.scanAsset('ABC-123', 'FILIAL-X');
    expect(found?.primarykey).toBe('PK-001');
  });

  it('encontra no espelho `local_assets`', async () => {
    await db.local_assets.put(seedAsset({ primarykey: 'PK-001', etiqueta: 'ABC-123', filial: 'FILIAL-X' }));

    const found = await localDb.assets.scanAsset('ABC-123', 'FILIAL-X');
    expect(found?.primarykey).toBe('PK-001');
  });

  it('aplica padding de 6 zeros (leitura `123` ↔ etiqueta `000123`)', async () => {
    await db.ativos.put(seedAsset({ primarykey: 'PK-001', etiqueta: '000123', filial: 'FILIAL-X' }));

    const found = await localDb.assets.scanAsset('123', 'FILIAL-X');
    expect(found?.primarykey).toBe('PK-001');
  });

  it('aceita a filial com `_` quando o contexto usa espaço', async () => {
    await db.ativos.put(seedAsset({ primarykey: 'PK-001', etiqueta: 'ABC-123', filial: '010101_CICOPAL_GO' }));

    const found = await localDb.assets.scanAsset('ABC-123', '010101 CICOPAL GO');
    expect(found?.primarykey).toBe('PK-001');
  });

  it('encontra a filial com `_` mesmo quando o contexto foi digitado com `_`', async () => {
    await db.ativos.put(seedAsset({ primarykey: 'PK-001', etiqueta: 'ABC-123', filial: '010101_CICOPAL_GO' }));

    // O contexto foi digitado com `_`; antes do `unitSpellings` normalizado,
    // só as grafias de caixa (`010101_CICOPAL_GO` e `010101_CICOPAL_GO`.toUpperCase())
    // eram passadas nas consultas indexadas — mas o índice da base guarda a
    // grafia _com_ o `_` e os índices `[etiqueta+filial]`/`[etiqueta+_unitid]`
    // carimbam a filial tal como foi gravada. Com a normalização, essa mesma
    // filial (caixas diferentes, `_` nas pontas) entra no `unitSpellings` e
    // casa no índice.
    const found = await localDb.assets.scanAsset('ABC-123', '010101_CICOPAL_GO');
    expect(found?.primarykey).toBe('PK-001');
  });

  it('encontra a filial acentuada e com separador `-` escrita pelo contexto', async () => {
    await db.ativos.put(seedAsset({ primarykey: 'PK-001', etiqueta: 'ABC-123', filial: '010101_CICOPAL_GO' }));

    // O normalizador partiu a unidade em separadores; o que a base guarda é
    // `010101_CICOPAL_GO` e o contexto foi digitado de outra forma — com `-`
    // e acento. Antes, só as grafias de caixa não casavam; agora o
    // `unitSpellings` inclui a versão normalizada, que o índice carimba.
    const found = await localDb.assets.scanAsset('ABC-123', '010101-CICÓPAL-GO');
    expect(found?.primarykey).toBe('PK-001');
  });

  it('a mesma filial não casa quando nenhuma das grafias do contexto bate no índice', async () => {
    await db.ativos.put(seedAsset({ primarykey: 'PK-001', etiqueta: 'ABC-123', filial: '010101_CICOPAL_GO' }));

    // O contexto foi digitado de outra filial — `OUTRA-U`; nenhuma das grafias
    // do `unitSpellings` casa com a grafia indexada (`010101_CICOPAL_GO`),
    // e a consulta só pode encontrar pelo `etiqueta` sozinho (etapa 3) ou
    // pela varredura (etapa 4). E o `pick` aplica `sameUnit`, que filtra.
    const found = await localDb.assets.scanAsset('ABC-123', 'OUTRA-U');
    expect(found).toBeNull();
  });

  it('encontra pelo índice `primarykey` quando o código é a chave de origem', async () => {
    await db.ativos.put(seedAsset({ primarykey: 'PK-9F2A', etiqueta: 'ABC-123', filial: 'FILIAL-X' }));

    const found = await localDb.assets.scanAsset('pk-9f2a', 'FILIAL-X');
    expect(found?.etiqueta).toBe('ABC-123');
  });

  it('cai na última varredura para etiqueta fora do índice (minúsculas gravadas)', async () => {
    await db.ativos.put(seedAsset({ primarykey: 'PK-001', etiqueta: 'abc-123', filial: 'FILIAL-X' }));

    const found = await localDb.assets.scanAsset('ABC-123', 'FILIAL-X');
    expect(found?.primarykey).toBe('PK-001');
  });

  it('ignora registros deletados', async () => {
    await db.ativos.put(seedAsset({ primarykey: 'PK-001', etiqueta: 'ABC-123', filial: 'FILIAL-X', _is_deleted: 1 }));

    const found = await localDb.assets.scanAsset('ABC-123', 'FILIAL-X');
    expect(found).toBeNull();
  });

  it('não devolve ativo de outra unidade', async () => {
    await db.ativos.put(seedAsset({ primarykey: 'PK-001', etiqueta: 'ABC-123', filial: 'OUTRA-U' }));

    const found = await localDb.assets.scanAsset('ABC-123', 'FILIAL-X');
    expect(found).toBeNull();
  });

  it('sem unidade no contexto não casa nenhum ativo', async () => {
    await db.ativos.put(seedAsset({ primarykey: 'PK-001', etiqueta: 'ABC-123', filial: 'FILIAL-X' }));

    const found = await localDb.assets.scanAsset('ABC-123', '');
    expect(found).toBeNull();
  });
});
