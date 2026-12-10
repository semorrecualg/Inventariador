import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import pkg from '../../package.json';

/**
 * A versão do app tem uma fonte só: `src/utils/appVersion.ts`, que lê o
 * `package.json`. Este teste existe para que ninguém volte a escrever o número à
 * mão num ecrã — foi assim que `GBR v2.6` ficou em várias telas enquanto o
 * `package.json` já estava noutra versão.
 *
 * O que conta como «escrita à mão»: o texto do código (JSX, strings, `title`,
 * `logger`) que junta a marca `GBR`/`Inventariador` a um número de versão. Linhas
 * que são só comentário não contam, porque não chegam ao ecrã.
 */

const RAIZ = resolve(process.cwd());
const EXTENSOES = ['.ts', '.tsx'];

/** Todos os ficheiros de código, menos os testes (os testes podem citar versões). */
function ficheirosDeCodigo(dir: string): string[] {
  const saida: string[] = [];
  for (const entrada of readdirSync(dir, { withFileTypes: true })) {
    const caminho = join(dir, entrada.name);
    if (entrada.isDirectory()) {
      if (entrada.name === '__tests__' || entrada.name === 'node_modules') continue;
      saida.push(...ficheirosDeCodigo(caminho));
      continue;
    }
    if (EXTENSOES.some((ext) => entrada.name.endsWith(ext))) saida.push(caminho);
  }
  return saida;
}

/** Só as linhas que podem ir para o ecrã: tira comentários de linha e de bloco. */
function linhasVisiveis(conteudo: string): string[] {
  return conteudo.split('\n').filter((linha) => {
    const t = linha.trim();
    return (
      t !== '' &&
      !t.startsWith('//') &&
      !t.startsWith('*') &&
      !t.startsWith('/*') &&
      !t.startsWith('{/*')
    );
  });
}

/** Marca + número de versão escrito no código, com o caminho e a linha. */
const PADRAO_VERSAO_A_MAO = /(GBR|Inventariador)\s+v?\d+(?:\.\d+)+/i;

function ofensas(ficheiros: string[], regra: (linha: string) => boolean): string[] {
  const encontrados: string[] = [];
  for (const ficheiro of ficheiros) {
    const linhas = linhasVisiveis(readFileSync(ficheiro, 'utf8'));
    linhas.forEach((linha, indice) => {
      if (regra(linha)) {
        encontrados.push(`${relative(RAIZ, ficheiro)}: ${linha.trim().slice(0, 120)} (linha visível ${indice + 1})`);
      }
    });
  }
  return encontrados;
}

const FICHEIROS = ficheirosDeCodigo(join(RAIZ, 'src'));

describe('versão — nunca escrita à mão no código', () => {
  it('vigia os ficheiros de código do app', () => {
    expect(FICHEIROS.length).toBeGreaterThan(100);
  });

  it('nenhum ficheiro junta a marca a um número de versão', () => {
    expect(ofensas(FICHEIROS, (linha) => PADRAO_VERSAO_A_MAO.test(linha))).toEqual([]);
  });

  it('nenhum ficheiro copia a versão atual do package.json como texto', () => {
    const literais = [String(pkg.version), `v${pkg.version}`];
    expect(
      ofensas(FICHEIROS, (linha) => literais.some((literal) => linha.includes(literal)))
    ).toEqual([]);
  });

  it('o cabeçalho do app mostra a etiqueta vinda do versionador', () => {
    const app = readFileSync(join(RAIZ, 'src/App.tsx'), 'utf8');
    expect(app).toContain("import { APP_VERSION_LABEL } from './utils/appVersion';");
    expect(app).toContain('GBR {APP_VERSION_LABEL}');
  });

  it('o selo de versão flutuante não volta', () => {
    const router = readFileSync(join(RAIZ, 'src/router/AppRouter.tsx'), 'utf8');
    expect(router).not.toContain('AppVersionStamp');
  });
});
