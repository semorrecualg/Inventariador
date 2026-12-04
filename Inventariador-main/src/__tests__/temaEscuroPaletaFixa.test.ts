// Padronização do tema (PR #291): a paleta do «Ajustes de Campo» (tokens
// `--color-*` do Tailwind v4) tem de valer em TODO o app. Componentes que
// continuam a usar classes fixas da paleta (`bg-white`, `text-slate-900`,
// `border-slate-200`, ...) ficam brancos no modo escuro e o texto `text-ink`
// (claro) desaparece — foi o sintoma do ecrã «Sair», com os cartões brancos e
// os títulos quase invisíveis. Este teste falha se a paleta fixa voltar.
//
// Isentos (branco por necessidade física, não por tema):
// - `Scanner.tsx`: flash e sobreposições da câmara;
// - `AssetPrintView.tsx`: documento impresso em papel.
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const raizApp = new URL('../../', import.meta.url);
const raizSrc = fileURLToPath(new URL('src', raizApp));
const css = readFileSync(fileURLToPath(new URL('src/index.css', raizApp)), 'utf8');

const PASTAS_IGNORADAS = new Set(['__tests__', '__prova__', 'node_modules']);
const FICHEIROS_ISENTOS = new Set(['Scanner.tsx', 'AssetPrintView.tsx']);

/** Classes fixas que o tema escuro tem de substituir pelos tokens. */
const PALETA_FIXA: { nome: string; padrao: RegExp }[] = [
  // `bg-white/5…/30` é vidro sobre fundos escuros (câmara, cabeçalhos) e fica.
  { nome: 'bg-white', padrao: /\bbg-white(?!\/(?:5|10|20|30)(?![\d]))/ },
  { nome: 'bg-slate-50|100|200', padrao: /\bbg-slate-(?:50|100|200)\b/ },
  { nome: 'bg-gray-50|200', padrao: /\bbg-gray-(?:50|200)\b/ },
  { nome: 'text-slate-500…900', padrao: /\btext-slate-(?:500|600|700|800|900)\b/ },
  { nome: 'text-gray-400|500|900', padrao: /\btext-gray-(?:400|500|900)\b/ },
  { nome: 'border-slate-100|200', padrao: /\bborder-slate-(?:100|200)\b/ },
  { nome: 'border-gray-50|100', padrao: /\bborder-gray-(?:50|100)\b/ }
];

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

const ficheirosDaApp: string[] = [];
const andar = (pasta: string) => {
  for (const nome of readdirSync(pasta)) {
    const caminho = `${pasta}/${nome}`;
    if (statSync(caminho).isDirectory()) {
      if (!PASTAS_IGNORADAS.has(nome)) andar(caminho);
      continue;
    }
    if (!/\.(tsx|ts)$/.test(nome) || FICHEIROS_ISENTOS.has(nome)) continue;
    ficheirosDaApp.push(caminho);
  }
};
andar(raizSrc);

describe('tema escuro · paleta do «Ajustes de Campo» em todo o app', () => {
  it('nenhum componente fora do papel/flash usa a paleta fixa do Tailwind', () => {
    const violacoes: string[] = [];

    for (const caminho of ficheirosDaApp) {
      const linhas = readFileSync(caminho, 'utf8').split('\n');
      linhas.forEach((linha, indice) => {
        for (const { nome, padrao } of PALETA_FIXA) {
          if (padrao.test(linha)) {
            const relativo = caminho.slice(raizSrc.length + 1);
            violacoes.push(`${relativo}:${indice + 1} usa ${nome}`);
          }
        }
      });
    }

    expect(violacoes, `classes fixas fora do tema:\n${violacoes.join('\n')}`).toEqual([]);
  });

  it('o papel do QR fica branco em qualquer tema (a câmara não lê superfície escura)', () => {
    const papel = corpoDoBloco(css, '.qr-paper');
    expect(papel, 'sem a classe .qr-paper em src/index.css').not.toBeNull();
    expect(papel).toMatch(/background-color:\s*#FFFFFF/i);
  });
});
