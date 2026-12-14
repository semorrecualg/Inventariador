/**
 * BENCHMARK LOCAL — leitura antiga (`toArray()` + filtro em memória) contra a
 * leitura nova (índice para as unidades, para os eventos e para a contagem do
 * painel, na v17) nas funções que mudaram.
 *
 * Onde isto corre: `fake-indexeddb` dentro do Node. NÃO é um Android, nem o
 * WebView do aparelho: os milissegundos absolutos não são os do aparelho. O que
 * esta medição prova é a diferença de trabalho entre as duas leituras com os
 * mesmos dados — quantas linhas e quantos campos cada uma materializa.
 *
 * Cada linha compara o resultado antigo com o novo e falha se forem diferentes:
 * um ganho que perde linhas não conta.
 *
 * Correr: `npx vitest run --config vitest.bench.config.ts`
 * Tamanho: `BENCH_ROWS=100000 npx vitest run --config vitest.bench.config.ts`
 */
import 'fake-indexeddb/auto';
import { describe, it, expect, beforeAll } from 'vitest';
import { performance } from 'node:perf_hooks';

import {
  db,
  sqliteService,
  TENANT_CASE_MARKER,
  type DexieAsset,
} from '../src/services/sqliteService';
import { linhasDoContrato, type TabelaPorContrato } from '../src/services/leituraDoContrato';
import { isConferido } from '../src/utils/conferencia';
import { unitContextKey, splitUnitContextKey, filterPhantomConfigKeys } from '../src/utils/unitContextUtils';
import { uniqueAssetsForDisplay } from '../src/utils/dedupAssets';

// ---------------------------------------------------------------------------
// Dados: as mesmas linhas para as duas leituras.
// ---------------------------------------------------------------------------
const LINHAS = Number(process.env.BENCH_ROWS || 50_000);
const TRILHA = Number(process.env.BENCH_LOGS || 30_000);
const REPETICOES = Number(process.env.BENCH_REPS || 3);

const CONTRATOS = ['CICOPAL', 'OUTRO', 'TERCEIRO', 'QUARTO'];
const UNIDADES = 12;

const linha = (i: number, tabela: 'local_assets' | 'ativos'): DexieAsset => {
  // 70% das linhas no contrato CICOPAL; o resto reparte-se pelos outros três.
  const indiceContrato = i % 100 < 70 ? 0 : 1 + (i % 3);
  const contrato = CONTRATOS[indiceContrato];
  const unidade = i % UNIDADES;
  // 2% de carga antiga sem contrato: a leitura nova tem de a mostrar.
  const tenantid = i % 50 === 0 ? '' : contrato;
  const filial = `${100_000 + indiceContrato * 100 + unidade} ${contrato} GO`;
  return {
    id: `PK-${tabela}-${i}`,
    primarykey: `PK-${i}`,
    tenantid,
    filial,
    filial_raw: filial,
    status: 'ATIVO',
    etiqueta: `ETQ-${String(i).padStart(7, '0')}`,
    tag: `TAG-${i}`,
    qt: 1,
    descricaodoativo: `Ativo numero ${i} do inventario`,
    serial: `SER-${i}`,
    dataaqusic: '2020-01-01',
    cnpj: '00.000.000/0001-00',
    nomefornecedor: 'FORNECEDOR',
    notafiscal: `NF-${i}`,
    endereco: 'Rua Um, 100',
    registro: `REG-${i}`,
    subreg: null,
    databaixa: null,
    contacontabil: '1234',
    centrodecusto: 'CC-1',
    vlraquisic: 1000 + (i % 900),
    sn1_recno: null,
    sn3_recno: null,
    _is_synced: 1,
    _is_deleted: i % 100 === 99 ? 1 : 0,
    _conferido: i % 3 === 0 ? 1 : 0,
    _is_divergent_baixa: i % 97 === 0 ? 1 : 0,
  } as DexieAsset;
};

const semear = async (): Promise<void> => {
  await db.local_assets.clear();
  await db.ativos.clear();
  await db.audit_logs.clear();
  await db.unit_configs.clear();
  await db.SYSTEM_CONTEXT.clear();

  const lote = 5000;
  for (let inicio = 0; inicio < LINHAS; inicio += lote) {
    const fim = Math.min(inicio + lote, LINHAS);
    const linhas: DexieAsset[] = [];
    for (let i = inicio; i < fim; i++) linhas.push(linha(i, 'local_assets'));
    await db.local_assets.bulkPut(linhas);
  }
  for (let inicio = 0; inicio < LINHAS; inicio += lote) {
    const fim = Math.min(inicio + lote, LINHAS);
    const linhas: DexieAsset[] = [];
    for (let i = inicio; i < fim; i++) linhas.push(linha(i, 'ativos'));
    await db.ativos.bulkPut(linhas);
  }
  for (let inicio = 0; inicio < TRILHA; inicio += lote) {
    const fim = Math.min(inicio + lote, TRILHA);
    const logs = [];
    for (let i = inicio; i < fim; i++) {
      logs.push({
        id: `LOG_${1_700_000_000_000 + i}_${String(i).padStart(7, '0')}`,
        acao: 'CONFERIR',
        updated_at: new Date(2024, 0, 1).toISOString(),
        detalhe: `evento ${i}`,
      });
    }
    await db.audit_logs.bulkPut(logs as never[]);
  }

  // Duas unidades configuradas sem ativos: a leitura nova também as mostra.
  await db.unit_configs.bulkPut([
    { id: 'CFG-1', tenantid: 'CICOPAL', filial: '999001 CICOPAL SEM ATIVO', nome: 'Sem ativo' },
    { id: 'CFG-2', tenantid: 'OUTRO', filial: '999002 OUTRO SEM ATIVO', nome: 'Sem ativo' },
  ] as never[]);

  // Marcador da migração de casing: a contagem nova usa a faixa do índice.
  await db.SYSTEM_CONTEXT.put({
    key: TENANT_CASE_MARKER,
    value: '1',
    updated_at: new Date().toISOString(),
  });
};

// ---------------------------------------------------------------------------
// Leitura ANTIGA — copiada das versões anteriores ao merge (#378/#380).
// ---------------------------------------------------------------------------
const criarLeiturasAntigas = (): {
  getOperationalUnits: () => Promise<string[]>;
  getOperationalUnitsWithStats: (tenantid?: string) => Promise<unknown[]>;
  getOperationalStats: (filial?: string) => Promise<unknown>;
  countAtivosByTenant: (tenantid?: string | null) => Promise<number>;
  linhasDaUnidade: (filial: string) => Promise<number>;
} => {
  const getOperationalUnits = async (): Promise<string[]> => {
    const list = (await db.local_assets.toArray()) as DexieAsset[];
    const nonDeleted = list.filter(a => a._is_deleted === 0);
    const filiais = Array.from(
      new Set(nonDeleted.map(a => String(a.filial)).filter(f => f && f.trim() !== ''))
    );
    return filiais.sort();
  };

  const getOperationalUnitsWithStats = async (
    tenantid?: string
  ): Promise<Array<{ filial: string; displayName: string; total: number; checked: number; tenantid: string }>> => {
    const list = (await db.local_assets.toArray()) as DexieAsset[];
    const tenantScope = String(tenantid || '').trim().toUpperCase();
    const scoped = list
      .filter(a => a._is_deleted === 0)
      .filter(
        a =>
          !tenantScope ||
          !String(a.tenantid || '').trim() ||
          String(a.tenantid || '').trim().toUpperCase() === tenantScope
      );
    const nonDeleted = tenantScope ? uniqueAssetsForDisplay(scoped, tenantScope) : scoped;

    const filiaisAssets = Array.from(
      new Set(
        nonDeleted
          .map(a => unitContextKey(String(a.tenantid || ''), String(a.filial || '')))
          .filter(k => splitUnitContextKey(k).filial !== '')
      )
    );

    const configList = (await db.unit_configs.toArray()) as Array<{ tenantid?: string; filial?: string; nome?: string }>;
    const filiaisConfigs = configList
      .map(c => unitContextKey(String(c.tenantid || ''), String(c.filial || c.nome || '')))
      .filter(k => splitUnitContextKey(k).filial !== '');

    const allKeys = Array.from(
      new Set([...filiaisAssets, ...filterPhantomConfigKeys(filiaisAssets, filiaisConfigs)])
    );

    return allKeys.map(k => {
      const { tenantid: t, filial: f } = splitUnitContextKey(k);
      const filialAssets = nonDeleted.filter(
        a =>
          String(a.filial || '').toUpperCase().trim() === f &&
          String(a.tenantid || '').toUpperCase().trim() === t
      );
      const checkedAssets = filialAssets.filter(a => isConferido(a));
      const rotulo = filialAssets.find(a => String(a.filial || '').trim() !== '');
      const displayName = rotulo ? String(rotulo.filial_raw || rotulo.filial) : f;
      return {
        filial: displayName,
        displayName,
        tenantid: t,
        total: filialAssets.length,
        checked: checkedAssets.length,
      };
    });
  };

  const getOperationalStats = async (filial?: string): Promise<unknown> => {
    let assets = (await db.ativos.toArray()) as DexieAsset[];
    assets = assets.filter(a => a._is_deleted === 0);
    if (filial) {
      assets = assets.filter(a => String(a.filial).toUpperCase() === String(filial).toUpperCase());
    }
    const totalAssets = assets.length;
    const checkedAssets = assets.filter(a => isConferido(a)).length;
    const pendingAssets = totalAssets - checkedAssets;
    const discrepancyCount = assets.filter(a => a._is_divergent_baixa === 1).length;

    const logs = (await db.audit_logs.toArray()) as Array<{ id: string }>;
    logs.sort((a, b) => b.id.localeCompare(a.id));
    const recentLogs = logs.slice(0, 5);
    return { totalAssets, checkedAssets, pendingAssets, discrepancyCount, recentLogs };
  };

  const countAtivosByTenant = async (tenantid?: string | null): Promise<number> => {
    const t = String(tenantid || '').trim().toUpperCase();
    if (!t) return await db.ativos.count();
    const [localAssets, ativos] = await Promise.all([db.local_assets.toArray(), db.ativos.toArray()]);
    const countOf = (list: Array<{ tenantid?: unknown }>) =>
      list.filter(a => String(a.tenantid || '').trim().toUpperCase() === t).length;
    return Math.max(
      countOf(localAssets as Array<{ tenantid?: unknown }>),
      countOf(ativos as Array<{ tenantid?: unknown }>)
    );
  };

  // Leitura da tela (App/painel master) antes do #378: `toArray` + filtro da
  // unidade em memória. A nova faz a mesma escolha de linhas, mas parte só das
  // linhas do contrato (+ a carga antiga sem contrato).
  const linhasDaUnidade = async (filial: string): Promise<number> => {
    const list = (await db.ativos.toArray()) as DexieAsset[];
    const alvo = filial.trim().toUpperCase();
    return list.filter(a => String(a.filial || '').trim().toUpperCase() === alvo).length;
  };

  return { getOperationalUnits, getOperationalUnitsWithStats, getOperationalStats, countAtivosByTenant, linhasDaUnidade };
};

// ---------------------------------------------------------------------------
// Medição
// ---------------------------------------------------------------------------
interface Medida {
  nome: string;
  antigoMs: number;
  novoMs: number;
  antigoMinMs: number;
  novoMinMs: number;
}

const medir = async <A, B>(
  nome: string,
  antigo: () => Promise<A>,
  novo: () => Promise<B>
): Promise<{ medida: Medida; resultadoAntigo: A; resultadoNovo: B }> => {
  // Aquecimento: a primeira leitura paga a abertura das tabelas.
  await antigo();
  await novo();

  const vezesAntigo: number[] = [];
  const vezesNovo: number[] = [];
  let resultadoAntigo: A | undefined;
  let resultadoNovo: B | undefined;
  // Alternar as duas leituras para o aquecimento da cache repartir-se.
  for (let r = 0; r < REPETICOES; r++) {
    const t0 = performance.now();
    resultadoAntigo = await antigo();
    vezesAntigo.push(performance.now() - t0);

    const t1 = performance.now();
    resultadoNovo = await novo();
    vezesNovo.push(performance.now() - t1);
  }
  const mediana = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
  return {
    medida: {
      nome,
      antigoMs: mediana(vezesAntigo),
      novoMs: mediana(vezesNovo),
      antigoMinMs: Math.min(...vezesAntigo),
      novoMinMs: Math.min(...vezesNovo),
    },
    resultadoAntigo: resultadoAntigo as A,
    resultadoNovo: resultadoNovo as B,
  };
};

const ms = (v: number) => `${v.toFixed(1)} ms`;

describe('leitura barata — antiga (toArray + filtro) contra nova (índice + leitura em bloco)', () => {
  beforeAll(async () => {
    await semear();
  }, 600_000);

  it('mede as cinco leituras com os mesmos dados', async () => {
    const antigas = criarLeiturasAntigas();
    const medidas: Medida[] = [];
    let ordemDasUnidades = 'igual';

    const unidades = await medir(
      'getOperationalUnits',
      () => antigas.getOperationalUnits(),
      () => sqliteService.getOperationalUnits()
    );
    expect(unidades.resultadoNovo).toEqual(unidades.resultadoAntigo);
    medidas.push(unidades.medida);

    const stats = await medir(
      'getOperationalUnitsWithStats(CICOPAL)',
      () => antigas.getOperationalUnitsWithStats('CICOPAL'),
      () => sqliteService.getOperationalUnitsWithStats('CICOPAL')
    );
    // A ORDEM DIFERE: a leitura nova desce primeiro as linhas do contrato e só
    // depois as sem contrato, por isso as unidades do contrato vêm à frente das
    // antigas. As duas listas têm as mesmas unidades com os mesmos números — a
    // comparação é por conteúdo, e a diferença de ordem vai para o relatório.
    const ordenar = (lista: Array<{ tenantid?: string; filial?: string }>) =>
      [...lista].sort((a, b) =>
        `${a.tenantid}|${a.filial}`.localeCompare(`${b.tenantid}|${b.filial}`)
      );
    const statsAntigas = stats.resultadoAntigo as Array<{ tenantid?: string; filial?: string }>;
    const statsNovas = stats.resultadoNovo as Array<{ tenantid?: string; filial?: string }>;
    ordemDasUnidades = JSON.stringify(statsAntigas) === JSON.stringify(statsNovas)
      ? 'igual'
      : 'diferente (contrato primeiro, carga antiga depois)';
    expect(ordenar(statsNovas)).toEqual(ordenar(statsAntigas));
    medidas.push(stats.medida);

    const geral = await medir(
      'getOperationalStats()',
      () => antigas.getOperationalStats(),
      () => sqliteService.getOperationalStats()
    );
    expect(geral.resultadoNovo).toEqual(geral.resultadoAntigo);
    medidas.push(geral.medida);

    // A mesma contagem com o filtro da unidade: a v17 tem índice com a filial
    // à frente, para esta chamada também não ler a tabela.
    const daUnidade = await medir(
      'getOperationalStats(100000 CICOPAL GO)',
      () => antigas.getOperationalStats('100000 CICOPAL GO'),
      () => sqliteService.getOperationalStats('100000 CICOPAL GO')
    );
    expect(daUnidade.resultadoNovo).toEqual(daUnidade.resultadoAntigo);
    medidas.push(daUnidade.medida);

    const contagem = await medir(
      'countAtivosByTenant(CICOPAL)',
      () => antigas.countAtivosByTenant('CICOPAL'),
      () => sqliteService.countAtivosByTenant('CICOPAL')
    );
    expect(contagem.resultadoNovo).toEqual(contagem.resultadoAntigo);
    medidas.push(contagem.medida);

    const unidade = '100000 CICOPAL GO';
    const tela = await medir(
      'linhas da unidade 100000',
      () => antigas.linhasDaUnidade(unidade),
      async () =>
        (
          await linhasDoContrato<DexieAsset>(
            db.ativos as unknown as TabelaPorContrato<DexieAsset>,
            'CICOPAL'
          )
        ).filter(a => String(a.filial || '').trim().toUpperCase() === unidade).length
    );
    expect(tela.resultadoNovo).toEqual(tela.resultadoAntigo);
    medidas.push(tela.medida);

    const largura = 34;
    const linhas: string[] = [];
    linhas.push(
      `dados: ${LINHAS.toLocaleString('pt-PT')} linhas em local_assets e em ativos, ` +
        `${TRILHA.toLocaleString('pt-PT')} eventos em audit_logs, ${REPETICOES} repetições (mediana)`
    );
    linhas.push('');
    linhas.push(
      'leitura'.padEnd(largura) + 'antes'.padStart(12) + 'depois'.padStart(12) + 'ganho'.padStart(22)
    );
    for (const m of medidas) {
      const ganho = m.antigoMs / m.novoMs;
      const texto = ganho >= 1 ? `${ganho.toFixed(2)}x mais rapido` : `${(1 / ganho).toFixed(2)}x mais lento`;
      linhas.push(
        m.nome.padEnd(largura) + ms(m.antigoMs).padStart(12) + ms(m.novoMs).padStart(12) + texto.padStart(22)
      );
    }
    linhas.push('');
    linhas.push(`ordem da lista de unidades: ${ordemDasUnidades}`);
    linhas.push(
      'atenção: fake-indexeddb em Node, não é o aparelho. Os tempos mostram o trabalho relativo.'
    );
    console.log('\n' + linhas.join('\n'));

    expect(medidas).toHaveLength(6);
  });
});
