/**
 * Dados e leituras do benchmark de leitura, partilhados por dois runners:
 *
 * - `bench/leituraBarata.bench.ts` — `fake-indexeddb` dentro do Node.
 * - `bench/browser/leituraBarata.ts` — Chromium, com o IndexedDB real.
 *
 * Cada linha compara o resultado antigo com o novo e marca `igual: false` se
 * forem diferentes: um ganho que perde linhas não conta.
 *
 * Aqui não entra `fake-indexeddb` nem `vitest`: este módulo corre nos dois
 * lados e usa só o `db` do app.
 */
import { db, sqliteService, TENANT_CASE_MARKER, type DexieAsset } from '../src/services/sqliteService';
import { linhasDaUnidade, type TabelaPorUnidade } from '../src/services/indiceDaUnidade';
import { isConferido } from '../src/utils/conferencia';
import {
  unitContextKey,
  splitUnitContextKey,
  filterPhantomConfigKeys,
} from '../src/utils/unitContextUtils';
import { uniqueAssetsForDisplay } from '../src/utils/dedupAssets';

export interface Tamanhos {
  linhas: number;
  trilha: number;
  repeticoes: number;
}

export const TAMANHOS_PADRAO: Tamanhos = { linhas: 50_000, trilha: 30_000, repeticoes: 3 };

export interface Medida {
  nome: string;
  antigoMs: number;
  novoMs: number;
  antigoMinMs: number;
  novoMinMs: number;
}

export interface Conferencia {
  nome: string;
  igual: boolean;
}

export interface ResultadoDoBench {
  tamanhos: Tamanhos;
  medidas: Medida[];
  conferencias: Conferencia[];
  ordemDasUnidades: string;
}

const CONTRATOS = ['CICOPAL', 'OUTRO', 'TERCEIRO', 'QUARTO'];
const UNIDADES = 12;

export const linha = (i: number, tabela: 'local_assets' | 'ativos'): DexieAsset => {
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

export const semear = async (tamanhos: Tamanhos): Promise<void> => {
  await db.local_assets.clear();
  await db.ativos.clear();
  await db.audit_logs.clear();
  await db.unit_configs.clear();
  await db.SYSTEM_CONTEXT.clear();

  const lote = 5000;
  for (let inicio = 0; inicio < tamanhos.linhas; inicio += lote) {
    const fim = Math.min(inicio + lote, tamanhos.linhas);
    const linhas: DexieAsset[] = [];
    for (let i = inicio; i < fim; i++) linhas.push(linha(i, 'local_assets'));
    await db.local_assets.bulkPut(linhas);
  }
  for (let inicio = 0; inicio < tamanhos.linhas; inicio += lote) {
    const fim = Math.min(inicio + lote, tamanhos.linhas);
    const linhas: DexieAsset[] = [];
    for (let i = inicio; i < fim; i++) linhas.push(linha(i, 'ativos'));
    await db.ativos.bulkPut(linhas);
  }
  for (let inicio = 0; inicio < tamanhos.trilha; inicio += lote) {
    const fim = Math.min(inicio + lote, tamanhos.trilha);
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
export const criarLeiturasAntigas = (): {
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

  return {
    getOperationalUnits,
    getOperationalUnitsWithStats,
    getOperationalStats,
    countAtivosByTenant,
    linhasDaUnidade,
  };
};

// ---------------------------------------------------------------------------
// Medição
// ---------------------------------------------------------------------------
const medir = async <A, B>(
  nome: string,
  antigo: () => Promise<A>,
  novo: () => Promise<B>,
  repeticoes: number
): Promise<{ medida: Medida; resultadoAntigo: A; resultadoNovo: B }> => {
  // Aquecimento: a primeira leitura paga a abertura das tabelas.
  await antigo();
  await novo();

  const vezesAntigo: number[] = [];
  const vezesNovo: number[] = [];
  let resultadoAntigo: A | undefined;
  let resultadoNovo: B | undefined;
  // Alternar as duas leituras para o aquecimento da cache repartir-se.
  for (let r = 0; r < repeticoes; r++) {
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

/** Compara por conteúdo; a lista de unidades muda de ordem de propósito. */
const mesmoConteudo = (ordenar: boolean, antigo: unknown, novo: unknown): boolean => {
  if (!ordenar) return JSON.stringify(novo) === JSON.stringify(antigo);
  const chave = (x: unknown) => {
    const item = x as { tenantid?: string; filial?: string };
    return `${item.tenantid}|${item.filial}`;
  };
  const ordenado = (lista: unknown) =>
    (lista as unknown[])
      .slice()
      .sort((a, b) => chave(a).localeCompare(chave(b)));
  return JSON.stringify(ordenado(novo)) === JSON.stringify(ordenado(antigo));
};

/**
 * Corre as seis leituras e devolve os tempos e a conferência de cada uma.
 *
 * `aCadaPasso` recebe texto de progresso (o browser escreve-o na página).
 */
export const correrMedicoes = async (
  tamanhos: Tamanhos,
  aCadaPasso?: (mensagem: string) => void
): Promise<ResultadoDoBench> => {
  const antigas = criarLeiturasAntigas();
  const medidas: Medida[] = [];
  const conferencias: Conferencia[] = [];
  let ordemDasUnidades = 'igual';
  const repeticoes = tamanhos.repeticoes;

  const publicar = async <A, B>(
    nome: string,
    antigo: () => Promise<A>,
    novo: () => Promise<B>,
    ordenar = false
  ) => {
    aCadaPasso?.(`a medir ${nome}…`);
    const r = await medir(nome, antigo, novo, repeticoes);
    medidas.push(r.medida);
    conferencias.push({ nome, igual: mesmoConteudo(ordenar, r.resultadoAntigo, r.resultadoNovo) });
    return r;
  };

  await publicar(
    'getOperationalUnits',
    () => antigas.getOperationalUnits(),
    () => sqliteService.getOperationalUnits()
  );

  const stats = await publicar(
    'getOperationalUnitsWithStats(CICOPAL)',
    () => antigas.getOperationalUnitsWithStats('CICOPAL'),
    () => sqliteService.getOperationalUnitsWithStats('CICOPAL'),
    true
  );
  // A ORDEM DIFERE: a leitura nova desce primeiro as linhas do contrato e só
  // depois as sem contrato, por isso as unidades do contrato vêm à frente das
  // antigas. As duas listas têm as mesmas unidades com os mesmos números — a
  // comparação é por conteúdo, e a diferença de ordem vai para o relatório.
  ordemDasUnidades =
    JSON.stringify(stats.resultadoAntigo) === JSON.stringify(stats.resultadoNovo)
      ? 'igual'
      : 'diferente (contrato primeiro, carga antiga depois)';

  await publicar(
    'getOperationalStats()',
    () => antigas.getOperationalStats(),
    () => sqliteService.getOperationalStats()
  );

  // A mesma contagem com o filtro da unidade: a v17 tem índice com a filial
  // à frente, para esta chamada também não ler a tabela.
  await publicar(
    'getOperationalStats(100000 CICOPAL GO)',
    () => antigas.getOperationalStats('100000 CICOPAL GO'),
    () => sqliteService.getOperationalStats('100000 CICOPAL GO')
  );

  await publicar(
    'countAtivosByTenant(CICOPAL)',
    () => antigas.countAtivosByTenant('CICOPAL'),
    () => sqliteService.countAtivosByTenant('CICOPAL')
  );

  // A leitura da tela (v18): desce só a unidade, pelo índice canónico
  // `_pUnid`/`_pCod`. Antes desciam as linhas do contrato e o filtro corria em
  // memória. A comparação é a canónica (`pertenceAUnidade`), por isso a lista
  // de linhas é a mesma.
  const unidade = '100000 CICOPAL GO';
  await publicar(
    'linhas da unidade 100000',
    () => antigas.linhasDaUnidade(unidade),
    async () =>
      (await linhasDaUnidade(db.ativos as unknown as TabelaPorUnidade<DexieAsset>, unidade)).length
  );

  return { tamanhos, medidas, conferencias, ordemDasUnidades };
};

const ms = (v: number) => `${v.toFixed(1)} ms`;

/** Tabela de texto igual nos dois runners. */
export const formatarTabela = (r: ResultadoDoBench): string => {
  const largura = 34;
  const linhas: string[] = [];
  linhas.push(
    `dados: ${r.tamanhos.linhas.toLocaleString('pt-PT')} linhas em local_assets e em ativos, ` +
      `${r.tamanhos.trilha.toLocaleString('pt-PT')} eventos em audit_logs, ${r.tamanhos.repeticoes} repetições (mediana)`
  );
  linhas.push('');
  linhas.push(
    'leitura'.padEnd(largura) + 'antes'.padStart(12) + 'depois'.padStart(12) + 'ganho'.padStart(22)
  );
  for (const m of r.medidas) {
    const ganho = m.antigoMs / m.novoMs;
    const texto =
      ganho >= 1 ? `${ganho.toFixed(2)}x mais rapido` : `${(1 / ganho).toFixed(2)}x mais lento`;
    linhas.push(
      m.nome.padEnd(largura) + ms(m.antigoMs).padStart(12) + ms(m.novoMs).padStart(12) + texto.padStart(22)
    );
  }
  linhas.push('');
  linhas.push(`ordem da lista de unidades: ${r.ordemDasUnidades}`);
  const perdidas = r.conferencias.filter(c => !c.igual).map(c => c.nome);
  linhas.push(
    perdidas.length === 0
      ? 'mesmos números nas duas leituras: sim, nas seis'
      : `mesmos números nas duas leituras: NÃO (${perdidas.join(', ')})`
  );
  return linhas.join('\n');
};
