// Regressão do tema escuro (PR #291): no Tailwind v4 as utilities
// (`bg-bg-main`, `bg-surface`, `text-ink`, `border-border`, ...) leem os tokens
// `--color-*` do bloco `@theme`. Se `.theme-dark` só redefinir os tokens antigos
// (`--accent`, `--bg-main`, `--ink`, ...), o interruptor grava o modo e o ecrã
// continua com as cores do tema claro — foi o sintoma que chegou ao campo.
// Este teste falha se o bloco deixar de definir os tokens `--color-*`.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const raizApp = new URL('../../', import.meta.url);
const css = readFileSync(fileURLToPath(new URL('src/index.css', raizApp)), 'utf8');

/** Corpo de um bloco de declarações CSS, contando as chavetas (sem regex frágil). */
const corpoDoBloco = (fonte: string, seletor: string): string | null => {
  const abre = fonte.indexOf(seletor);
  if (abre === -1) return null;

  const inicio = fonte.indexOf('{', abre);
  if (inicio === -1) return null;

  let profundidade = 0;
  for (let i = inicio; i < fonte.length; i += 1) {
    const c = fonte.charAt(i);
    if (c === '{') profundidade += 1;
    if (c === '}') {
      profundidade -= 1;
      if (profundidade === 0) return fonte.slice(inicio + 1, i);
    }
  }
  return null;
};

// Os tokens que os temas já redefinem e que as utilities do Tailwind v4 leem.
const TOKENS_COLOR = [
  '--color-bg-main',
  '--color-surface',
  '--color-ink',
  '--color-ink-muted',
  '--color-accent',
  '--color-accent-soft',
  '--color-border'
];

const TOKENS_V3 = ['--accent', '--bg-main', '--ink', '--ink-muted', '--surface', '--border'];

const temaEscuro = corpoDoBloco(css, '.theme-dark');

describe('tema escuro — tokens --color-* do Tailwind v4', () => {
  it('o src/index.css tem o bloco .theme-dark', () => {
    expect(temaEscuro, 'sem bloco .theme-dark em src/index.css').not.toBeNull();
  });

  it('o .theme-dark define cada token --color-* que as utilities leem', () => {
    const corpo = temaEscuro ?? '';
    for (const token of TOKENS_COLOR) {
      // O `:` logo a seguir ao nome impede que `--color-accent` case com
      // `--color-accent-soft` (e vice-versa).
      expect(corpo, `o .theme-dark tem de definir ${token}`).toMatch(
        new RegExp(`${token}\\s*:`)
      );
    }
  });

  it('o .theme-dark não volta a definir só os tokens antigos (v3)', () => {
    const corpo = temaEscuro ?? '';
    const soAntigos =
      TOKENS_V3.every((token) => new RegExp(`${token}\\s*:`).test(corpo)) &&
      !/--color-/.test(corpo);

    // Só `--accent`/`--bg-main`/`--ink` não muda o ecrã: o teste falha nesse
    // estado para o tema escuro não voltar a ficar claro em silêncio.
    expect(soAntigos, 'o .theme-dark voltou a definir só tokens v3').toBe(false);
  });
});
