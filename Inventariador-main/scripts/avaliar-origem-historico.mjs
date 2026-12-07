#!/usr/bin/env node
/**
 * AVALIAR O BACKFILL DA ORIGEM PELO `_history` — SÓ LEITURA
 * ============================================================================
 * Responde a uma pergunta antes de mexer em registos: dos ativos já conferidos
 * e ainda sem carimbo `_origemConferencia`, quantos têm no `_history` a prova
 * do ecrã que os conferiu — e quantos não têm prova nenhuma?
 *
 * Uso:
 *   node Inventariador-main/scripts/avaliar-origem-historico.mjs <backup.json> [--json]
 *
 * `--json` imprime só as contagens, num objeto estável (`ativos`,
 * `idsRepetidos`, `conferidos`, `carimbados`, `candidatos`, `provaUnica` por
 * código, `ambiguos`, `semProva`, `historicoIlegivel`, `naoConferidos`,
 * `contradicoes`, `ambiguosPorPar`, `candidatosComTransacao`,
 * `alinhadasComDataLeitura`, `provaAlinhadaPorCodigo`). É essa a superfície do teste de paridade com
 * `src/utils/avaliacaoOrigemHistorico.ts`: mudar o relatório em texto não
 * quebra a prova.
 *
 * Aceita os formatos que o app exporta:
 *   - lista de ativos (GBR_BACKUP_INVENTARIO.json / db_backup_inventario.json);
 *   - `{ assets: [...], config, mode, ... }` (o `.db` do Gestor de Base).
 *
 * NÃO escreve nada: não abre base, não altera ficheiros, não envia nada.
 *
 * A prova é lida de cada entrada de `_history`:
 *   - `origin` = código fixo de 4 dígitos (200 inventário, 400 etiquetar,
 *     600 conciliação, 800 impairment);
 *   - `details` com «via <ECRÃ>» (é o texto que o `commitAssetUpdate` grava).
 * Quando as duas coisas aparecem no mesmo histórico com códigos diferentes, o
 * ativo entra no balde «ambíguo»: um item conferido na conciliação e depois
 * aberto no inventário tem as duas marcas, e escolher uma seria inventar.
 *
 * O app tem a mesma avaliação em `src/utils/avaliacaoOrigemHistorico.ts` (o
 * Node não importa TypeScript). As duas estão presas por um teste de paridade
 * (`src/__tests__/avaliarOrigemHistorico.test.ts`): mesmo fixture, mesmos
 * números. Mudar uma regra aqui sem mudar lá faz esse teste falhar.
 */
import { readFileSync } from 'node:fs';
import process from 'node:process';

const CODIGOS = {
  200: 'INVENTÁRIO',
  400: 'ETIQUETAR',
  600: 'CONCILIAÇÃO',
  800: 'IMPAIRMENT'
};

const ECRA_PARA_CODIGO = {
  INVENTORY: '200',
  LABELING: '400',
  ACCOUNT_RECONCILIATION: '600',
  IMPAIRMENT_AUTOMATION: '800'
};

const conferido = (a) =>
  Boolean(a?._conferido === true || a?._conferido === 1 || a?._conferido === '1' || a?._conferido === 'true') ||
  String(a?.AUDITOR_STATUS_CONFERENCIA || '').toUpperCase() === 'SIM';

const historico = (a) => {
  const bruto = a?._history;
  if (Array.isArray(bruto)) return bruto;
  if (typeof bruto === 'string' && bruto.trim().startsWith('[')) {
    try {
      const lido = JSON.parse(bruto);
      return Array.isArray(lido) ? lido : [];
    } catch {
      return [];
    }
  }
  return [];
};

/** Códigos de ecrã que o histórico de um ativo prova. */
const codigosDoHistorico = (entradas) => {
  const codigos = new Set();
  for (const entrada of entradas) {
    if (!entrada || typeof entrada !== 'object') continue;
    const origin = String(entrada.origin ?? '').trim();
    if (CODIGOS[origin]) codigos.add(origin);
    const details = String(entrada.details ?? '');
    const via = details.match(/via\s+([A-Z_]+)/i);
    if (via) {
      const codigo = ECRA_PARA_CODIGO[via[1].toUpperCase()];
      if (codigo) codigos.add(codigo);
    }
  }
  return codigos;
};

const ativosDoFicheiro = (conteudo) => {
  if (Array.isArray(conteudo)) return conteudo;
  if (Array.isArray(conteudo?.assets)) return conteudo.assets;
  if (Array.isArray(conteudo?.inventory?.assets)) return conteudo.inventory.assets;
  throw new Error('Não encontrei uma lista de ativos no ficheiro (esperava [...] ou { assets: [...] }).');
};

const argumentos = process.argv.slice(2);
const saidaJson = argumentos.includes('--json');
const caminho = argumentos.find((arg) => !arg.startsWith('--'));
if (!caminho) {
  console.error('Uso: node scripts/avaliar-origem-historico.mjs <backup.json> [--json]');
  process.exit(2);
}

const conteudo = JSON.parse(readFileSync(caminho, 'utf8'));
const ativos = ativosDoFicheiro(conteudo);

const balde = {
  carimbados: [],
  semCarimbo: {
    provaUnica: {},   // código → [ids]
    ambiguo: [],      // { id, codigos }
    semProva: [],
    historicoIlegivel: []
  },
  naoConferidos: 0
};
const contradicoes = [];
const ambiguosPorPar = {};
let candidatosComTransacao = 0;
let alinhadasComDataLeitura = 0;
const provaAlinhadaPorCodigo = { '200': 0, '400': 0, '600': 0, '800': 0 };

const idsVistos = new Set();
let duplicados = 0;

for (const ativo of ativos) {
  if (!ativo || typeof ativo !== 'object') continue;
  const id = String(ativo.primarykey || ativo.id || ativo.etiqueta || '(sem id)');
  if (idsVistos.has(id)) duplicados++;
  idsVistos.add(id);

  if (!conferido(ativo)) {
    balde.naoConferidos++;
    continue;
  }

  const carimbo = String(ativo._origemConferencia ?? '').trim();
  if (carimbo) {
    balde.carimbados.push(id);
    continue;
  }

  const bruto = ativo._history;
  if (typeof bruto === 'string' && bruto.trim() !== '' && !bruto.trim().startsWith('[')) {
    balde.semCarimbo.historicoIlegivel.push(id);
    continue;
  }

  const codigoECraDeOrigem = codigosDoHistorico(historico(ativo));
  if (codigoECraDeOrigem.size === 0) {
    balde.semCarimbo.semProva.push(id);
    continue;
  }
  if (codigoECraDeOrigem.size === 1) {
    const [codigo] = [...codigoECraDeOrigem];
    (balde.semCarimbo.provaUnica[codigo] ||= []).push(id);
    const transacao = String(ativo._origemTransacao ?? '').trim();
    if (transacao) candidatosComTransacao++;
    if (transacao && transacao !== codigo) {
      contradicoes.push({ id, prova: codigo, transacao });
    }
    const dataLeitura = String(ativo._dataLeitura ?? '').trim();
    if (dataLeitura && codigoECraDeOrigem.size === 1) {
      const [codigo] = [...codigoECraDeOrigem];
      const entradas = historico(ativo);
      const entradasAlinhadas = entradas.filter((e) => {
        const ts = String(e?.timestamp ?? '').trim();
        return ts.length && Math.abs(Date.parse(dataLeitura) - Date.parse(ts)) <= 60_000;
      });
      const alinhadas = entradasAlinhadas.length;
      if (alinhadas > 0) {
        // Regra de escolha do código: entra em prova alinhada só quando a única
        // entrada alinhada no raio tem esse código (única -> escolha sem inventar);
        // múltiplas entradas no raio com o mesmo código -> confirmação; códigos
        // diferentes no raio -> não decide (deixa o candidato sem carimbo).
        const codigosNoRaio = new Set(entradasAlinhadas.map((e) => {
          const origin = String(e?.origin ?? '').trim();
          if (CODIGOS[origin]) return origin;
          const via = String(e?.details ?? '').match(/via\s+([A-Z_]+)/i);
          return via ? ECRA_PARA_CODIGO[via[1].toUpperCase()] : undefined;
        }).filter((c) => c != null));
        if (codigosNoRaio.size === 1) provaAlinhadaPorCodigo[codigo]++;
        alinhadasComDataLeitura++;
      }
    }
    continue;
  }
  const par = [...codigoECraDeOrigem].sort().join('/');
  ambiguosPorPar[par] = (ambiguosPorPar[par] || 0) + 1;
  balde.semCarimbo.ambiguo.push({ id, codigos: [...codigoECraDeOrigem].sort() });
}

const totalConferidos = balde.carimbados.length +
  Object.values(balde.semCarimbo.provaUnica).reduce((soma, lista) => soma + lista.length, 0) +
  balde.semCarimbo.ambiguo.length +
  balde.semCarimbo.semProva.length +
  balde.semCarimbo.historicoIlegivel.length;

/** Contagens puras — a única superfície que o teste de paridade compara. */
const resumo = {
  ativos: ativos.length,
  idsRepetidos: duplicados,
  conferidos: totalConferidos,
  carimbados: balde.carimbados.length,
  candidatos: totalConferidos - balde.carimbados.length,
  provaUnica: Object.fromEntries(
    Object.keys(CODIGOS).map((codigo) => [codigo, (balde.semCarimbo.provaUnica[codigo] || []).length])
  ),
  ambiguos: balde.semCarimbo.ambiguo.length,
  semProva: balde.semCarimbo.semProva.length,
  historicoIlegivel: balde.semCarimbo.historicoIlegivel.length,
  naoConferidos: balde.naoConferidos,
  contradicoes: contradicoes.length,
  candidatosComTransacao,
  ambiguosPorPar,
  alinhadasComDataLeitura,
  provaAlinhadaPorCodigo
};

if (saidaJson) {
  process.stdout.write(`${JSON.stringify(resumo)}\n`);
  process.exit(0);
}

const pct = (n, base) => (base === 0 ? '0%' : `${((n / base) * 100).toFixed(1)}%`);
const exemplos = (lista, max = 5) => lista.slice(0, max).join(', ') + (lista.length > max ? ` … (+${lista.length - max})` : '');

console.log(`Ficheiro: ${caminho}`);
console.log(`Ativos lidos: ${ativos.length}${duplicados ? ` · ${duplicados} id(s) repetido(s)` : ''}`);
console.log(`Conferidos: ${totalConferidos}`);
console.log(`  já com _origemConferencia (não precisam de backfill): ${balde.carimbados.length}`);
console.log(`  sem carimbo (candidatos): ${totalConferidos - balde.carimbados.length}`);
console.log('');
console.log('Prova do ecrã no _history (candidatos sem carimbo):');
for (const codigo of Object.keys(CODIGOS)) {
  const lista = balde.semCarimbo.provaUnica[codigo] || [];
  console.log(
    `  prova única ${codigo} ${CODIGOS[codigo]}: ${lista.length} (${pct(lista.length, totalConferidos - balde.carimbados.length)})` +
      (lista.length ? `  ex.: ${exemplos(lista)}` : '')
  );
}
console.log(
  `  ambíguo (dois ecrãs ou mais no histórico): ${balde.semCarimbo.ambiguo.length}` +
    (balde.semCarimbo.ambiguo.length
      ? `  ex.: ${balde.semCarimbo.ambiguo.slice(0, 5).map((a) => `${a.id}[${a.codigos.join('/')}]`).join(', ')}`
      : '')
);
console.log(
  `  sem prova nenhuma no _history: ${balde.semCarimbo.semProva.length}` +
    (balde.semCarimbo.semProva.length ? `  ex.: ${exemplos(balde.semCarimbo.semProva)}` : '')
);
if (balde.semCarimbo.historicoIlegivel.length) {
  console.log(`  _history presente mas ilegível: ${balde.semCarimbo.historicoIlegivel.length}`);
}
console.log('');
console.log(`Não conferidos no ficheiro: ${balde.naoConferidos}`);
console.log(
  `Prova única a contradizer _origemTransacao: ${contradicoes.length}` +
    (contradicoes.length ? `  ex.: ${contradicoes.slice(0, 5).map((c) => `${c.id}[${c.prova}≠${c.transacao}]`).join(', ')}` : '')
);
console.log('');
console.log('Nada foi alterado: este script só lê o ficheiro.');
