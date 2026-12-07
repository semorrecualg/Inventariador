// @vitest-environment node
// ============================================================================
// origemDiagnosticoSomenteLeitura.test.ts — a guarda do «só leitura»
//
// O diagnóstico da origem pode correr sobre a base de campo e sobre qualquer
// backup. Se um dia passar a escrever — no ficheiro, no Dexie, na nuvem — o
// utilizador perde a única cópia que tem do histórico sem ter pedido nada.
//
// Esta guarda falha nos dois lados do diagnóstico:
//  - o script `scripts/avaliar-origem-historico.mjs` não pode importar nada
//    que escreva (só `readFileSync`/`process`), não pode tocar em base nem em
//    rede, e uma execução não pode criar, apagar ou alterar um único byte;
//  - a avaliação do app (`utils/avaliacaoOrigemHistorico.ts`) não pode importar
//    serviços e tem de sobreviver a uma lista congelada — escrever no ativo
//    lançaria (modo estrito) em vez de passar em silêncio;
//  - o cartão do Gestor de Base (`components/OrigemHistoricoDiagnostico.tsx`)
//    só pode ler a base por `localDb.assets.toArray()`.
//
// Não é um teste do formato do relatório (esses vivem em
// `avaliarOrigemHistorico.test.ts`): é a cerca que impede o relatório de virar
// escrita.
// ============================================================================
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { avaliarOrigemNoHistorico } from '../utils/avaliacaoOrigemHistorico';

const SCRIPT = fileURLToPath(new URL('../../scripts/avaliar-origem-historico.mjs', import.meta.url));
const AVALIACAO = fileURLToPath(new URL('../utils/avaliacaoOrigemHistorico.ts', import.meta.url));
const CARTAO = fileURLToPath(new URL('../components/OrigemHistoricoDiagnostico.tsx', import.meta.url));

const fonte = (caminho: string): string => readFileSync(caminho, 'utf8');

/** Especificadores de todos os `import … from '…'` do ficheiro. */
const importados = (codigo: string): string[] =>
  [...codigo.matchAll(/from\s+'([^']+)'/g)].map((m) => m[1]);

/** Escritas em ficheiro: nenhuma pode existir no diagnóstico. */
const ESCRITAS_EM_FICHEIRO =
  /\b(writeFile|writeFileSync|appendFile|appendFileSync|createWriteStream|openSync|open|unlink|unlinkSync|rm|rmSync|rmdir|rmdirSync|rename|renameSync|mkdir|mkdirSync|copyFile|copyFileSync|cpSync|truncate|truncateSync|chmod|chmodSync)\b/;

/** Rede e clientes remotos — o diagnóstico não fala com nenhum. */
const REDE =
  /\b(indexedDB|IDBFactory|supabase|sqliteService|fetch\s*\(|XMLHttpRequest|WebSocket|navigator\.serviceWorker)\b/;

/** Inclui a base local: é a porta que só o cartão pode abrir, e só para ler. */
const ACESSO_A_BASE_OU_REDE = /\b(Dexie|localDb)\b/;

/** Métodos de escrita de um store Dexie/IndexedDB. */
const ESCRITA_NO_STORE = /\.(put|add|update|delete|bulkPut|bulkAdd|bulkDelete|clear|transaction)\s*\(/;

/** Congela objetos e listas recursivamente: escrita lança em modo estrito. */
const congelar = <T>(valor: T): T => {
  if (valor && typeof valor === 'object') {
    Object.values(valor as Record<string, unknown>).forEach(congelar);
    Object.freeze(valor);
  }
  return valor;
};

const entrada = (origin: string, timestamp = '2025-01-10T10:00:00.000Z') => ({
  action: 'UPDATE',
  details: 'Item atualizado no local SALA 1',
  origin,
  timestamp
});

/** 1 carimbo, 1 prova 600 alinhada, 1 ambíguo, 1 sem prova. */
const AMOSTRA = [
  { primarykey: 'G1', etiqueta: 'G1', _conferido: 1, _origemConferencia: '600', _history: [] },
  {
    primarykey: 'G2',
    etiqueta: 'G2',
    _conferido: 1,
    _dataLeitura: '2025-01-10T10:00:00.000Z',
    _history: [entrada('600')]
  },
  {
    primarykey: 'G3',
    etiqueta: 'G3',
    _conferido: 1,
    _history: [entrada('600'), entrada('200')]
  },
  { primarykey: 'G4', etiqueta: 'G4', _conferido: 1, _history: [] }
];

let pasta = '';

beforeEach(() => {
  pasta = mkdtempSync(join(tmpdir(), 'origem-guarda-'));
});

afterEach(() => {
  rmSync(pasta, { recursive: true, force: true });
});

describe('guarda — o diagnóstico de origem não escreve', () => {
  it('o script só importa leitura de ficheiro e processo, e não conhece base nem rede', () => {
    const codigo = fonte(SCRIPT);

    expect(importados(codigo).sort()).toEqual(['node:fs', 'node:process']);
    // Exatamente `readFileSync`: nem `writeFileSync`, nem `open` de escrita.
    expect(codigo.match(/\breadFileSync\b/g)?.length ?? 0).toBeGreaterThan(0);
    expect(codigo).not.toMatch(ESCRITAS_EM_FICHEIRO);
    expect(codigo).not.toMatch(ACESSO_A_BASE_OU_REDE);
    expect(codigo).not.toMatch(REDE);
  });

  it('a avaliação do app não importa serviços: só a regra da conferência', () => {
    const codigo = fonte(AVALIACAO);

    expect(importados(codigo)).toEqual(['./conferencia']);
    expect(codigo).not.toMatch(ESCRITAS_EM_FICHEIRO);
    expect(codigo).not.toMatch(ACESSO_A_BASE_OU_REDE);
    expect(codigo).not.toMatch(REDE);
  });

  it('o cartão do Gestor de Base lê a base só por `localDb.assets.toArray()`', () => {
    const codigo = fonte(CARTAO);

    expect(codigo).toContain('localDb.assets.toArray()');
    // Nenhuma outra porta da base: nada de `localDb.auditLogs`, `localDb.config`…
    const acessos = [...codigo.matchAll(/localDb\.([A-Za-z_]+)/g)].map((m) => m[1]);
    expect([...new Set(acessos)]).toEqual(['assets']);
    expect(codigo).not.toMatch(ESCRITA_NO_STORE);
    expect(codigo).not.toMatch(REDE);
  });

  it('uma execução não cria, apaga nem altera um único ficheiro', () => {
    const ficheiro = join(pasta, 'backup.json');
    writeFileSync(ficheiro, JSON.stringify(AMOSTRA));
    const antes = readFileSync(ficheiro, 'utf8');
    const mtimeAntes = statSync(ficheiro).mtimeMs;
    // O script corre numa pasta de trabalho vazia: uma escrita por caminho
    // relativo (um relatório, um `.log`) aparecia aqui.
    const cwd = mkdtempSync(join(pasta, 'cwd-'));

    const texto = spawnSync(process.execPath, [SCRIPT, ficheiro], { cwd, encoding: 'utf8' });
    const json = spawnSync(process.execPath, [SCRIPT, ficheiro, '--json'], { cwd, encoding: 'utf8' });

    expect(texto.status).toBe(0);
    expect(json.status).toBe(0);
    expect(texto.stdout).toContain('Nada foi alterado');
    expect(readdirSync(cwd)).toEqual([]);
    expect(readdirSync(pasta).filter((nome) => nome.endsWith('.json'))).toEqual(['backup.json']);
    expect(readFileSync(ficheiro, 'utf8')).toBe(antes);
    expect(statSync(ficheiro).mtimeMs).toBe(mtimeAntes);
  });

  it('a avaliação do app não altera a lista que recebe (sobrevive a uma lista congelada)', () => {
    const congelada = congelar(JSON.parse(JSON.stringify(AMOSTRA)) as unknown[]);
    const copia = JSON.parse(JSON.stringify(AMOSTRA));

    const primeiro = avaliarOrigemNoHistorico(congelada);
    const segundo = avaliarOrigemNoHistorico(congelada);

    expect(primeiro).toEqual(segundo);
    expect(primeiro.provaUnica).toEqual({ '200': 0, '400': 0, '600': 1, '800': 0 });
    expect(primeiro.carimbados).toBe(1);
    expect(congelada).toEqual(copia);
  });
});
