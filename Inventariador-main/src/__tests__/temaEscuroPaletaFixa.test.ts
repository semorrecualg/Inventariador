// Padronização do tema (PR #291): a paleta do «Ajustes de Campo» (tokens
// `--color-*` do Tailwind v4) tem de valer em TODO o app. Componentes que
// continuam a usar classes fixas da paleta (`bg-white`, `text-slate-900`,
// `border-slate-200`, ...) ficam brancos no modo escuro e o texto `text-ink`
// (claro) desaparece — foi o sintoma do ecrã «Sair», com os cartões brancos e
// os títulos quase invisíveis. Este teste falha se a paleta fixa voltar.
//
// O guarda de CLASSES não via os HEXES: o cartão do inventário continuou com
// `text-[#1E293B]`/`text-[#475569]`/`bg-[#F1F5F9]` e, com o modo escuro, o
// título e a descrição do ativo ficaram escuros sobre o cartão escuro. O segundo
// teste fecha essa porta: os hexes do tema CLARO não podem aparecer dentro dos
// utilitários `text-[#…]`, `bg-[#…]` e `border-[#…]`.
//
// Fora do alcance, por construir, não por tema (não são utilitários de cor):
// - desenho em canvas/SVG do mapa (`ctx.fillStyle`, `fill="#…"`);
// - documento impresso (`AssetPrintView`), assinatura (`Signature`) e o papel do
//   QR (`.qr-paper`), que a câmara/papel exigem branco;
// - painéis de vidro escuros fixos (`bg-[#0F172A]`, `bg-[#1E293B]`) — não são a
//   paleta clara;
// - `ThemePalette.tsx` mostra a paleta e por isso lista os hexes de propósito.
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

/**
 * Hexes do tema CLARO dentro dos utilitários de cor. O equivalente escuro
 * (`--color-ink` = #F1F5F9, `--color-ink-muted` = #94A3B8) só é correto em
 * `index.css`, dentro dos tokens; num componente é sempre o modo claro fixo.
 */
const HEXES_FIXOS: { nome: string; padrao: RegExp }[] = [
  { nome: 'text-[#1E293B]', padrao: /\btext-\[#1E293B\]/i },
  { nome: 'text-[#475569]', padrao: /\btext-\[#475569\]/i },
  { nome: 'text-[#64748B]', padrao: /\btext-\[#64748B\]/i },
  { nome: 'text-[#94A3B8]', padrao: /\btext-\[#94A3B8\]/i },
  { nome: 'bg-[#F8FAFC]', padrao: /\bbg-\[#F8FAFC\]/i },
  { nome: 'bg-[#F1F5F9]', padrao: /\bbg-\[#F1F5F9\]/i },
  { nome: 'bg-[#E2E8F0]', padrao: /\bbg-\[#E2E8F0\]/i },
  { nome: 'border-[#F1F5F9]', padrao: /\bborder-\[#F1F5F9\]/i },
  { nome: 'border-[#E2E8F0]', padrao: /\bborder-\[#E2E8F0\]/i },
  { nome: 'border-[#CBD5E1]', padrao: /\bborder-\[#CBD5E1\]/i }
];

/**
 * Fundos claros TRANSLÚCIDOS (`bg-*-50/60`): é o idioma do selo suave
 * (sincronização, adoção, aviso) — um fundo claro com opacidade por cima do
 * cartão. No tema escuro fica uma nuvem clara com texto claro por cima; a
 * versão certa é o token da mesma cor com a mesma opacidade (`bg-success/10`,
 * `bg-warning/10`, `bg-danger/10`, `bg-accent/10`). Um fundo claro OPACO
 * (`bg-amber-50` sem `/`) é outro caso, fora deste guarda.
 */
const FUNDOS_SUAVES: { nome: string; padrao: RegExp }[] = [
  {
    nome: 'bg-<cor>-50/opacidade',
    padrao: /\bbg-(?:red|rose|amber|emerald|sky|blue|green|indigo|violet|orange|fuchsia|slate|gray)-50\/\d+/
  }
];

/**
 * Selo ✓ do ativo já processado (`softBg`/`icon` das tags). Cada tag MANTÉM o
 * próprio tom — BAIXADO continua vermelho e DIVERGÊNCIA rosa, não colapsam num
 * token genérico — mas o fundo é esse tom translúcido (`bg-red-500/10`), o
 * mesmo sobre fundo claro ou escuro, e o ✓ é o mesmo matiz com variante
 * escura (`text-red-700 dark:text-red-300`). Sem a variante, o ✓ fica escuro
 * sobre o cartão escuro; com um tom claro fixo, fica escuro sobre uma caixa
 * clara. Só os tokens de tinta (`text-ink`/`text-ink-muted`) dispensam a
 * variante, porque já mudam com o tema.
 */
const SOFTBG_FORMATO = /^bg-(?:red|rose|amber|emerald|sky|blue|green|indigo|violet|orange|fuchsia|cyan|teal|slate|gray)-(?:400|500|600|700)\/\d{1,3}$/;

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

/** Procura as cores proibidas linha a linha e devolve `ficheiro:linha usa X`. */
const violacoesDe = (cores: { nome: string; padrao: RegExp }[]): string[] => {
  const violacoes: string[] = [];

  for (const caminho of ficheirosDaApp) {
    const linhas = readFileSync(caminho, 'utf8').split('\n');
    linhas.forEach((linha, indice) => {
      for (const { nome, padrao } of cores) {
        if (padrao.test(linha)) {
          const relativo = caminho.slice(raizSrc.length + 1);
          violacoes.push(`${relativo}:${indice + 1} usa ${nome}`);
        }
      }
    });
  }

  return violacoes;
};

describe('tema escuro · paleta do «Ajustes de Campo» em todo o app', () => {
  it('nenhum componente fora do papel/flash usa a paleta fixa do Tailwind', () => {
    const violacoes = violacoesDe(PALETA_FIXA);
    expect(violacoes, `classes fixas fora do tema:\n${violacoes.join('\n')}`).toEqual([]);
  });

  it('nenhum componente usa os hexes do tema claro nos utilitários de cor', () => {
    const violacoes = violacoesDe(HEXES_FIXOS);
    expect(
      violacoes,
      'hexes do tema claro fora dos tokens (use text-ink/text-ink-muted/bg-bg-main/border-border):\n' +
        violacoes.join('\n')
    ).toEqual([]);
  });

  it('nenhum selo suave (sincronização/adoção) usa o fundo claro translúcido', () => {
    const violacoes = violacoesDe(FUNDOS_SUAVES);
    expect(
      violacoes,
      'selos suaves com fundo do tema claro (use bg-success/10, bg-warning/10, bg-danger/10 ou bg-accent/10):\n' +
        violacoes.join('\n')
    ).toEqual([]);
  });

  it('o selo ✓ de cada tag mantém o próprio tom e a variante escura', () => {
    const violacoes: string[] = [];

    for (const caminho of ficheirosDaApp) {
      const fonte = readFileSync(caminho, 'utf8');
      // Só os ficheiros que declaram o selo das tags (`softBg`) têm este formato.
      if (!/\bsoftBg:/.test(fonte)) continue;
      const relativo = caminho.slice(raizSrc.length + 1);

      fonte.split('\n').forEach((linha, indice) => {
        const selo = linha.match(/\bsoftBg:\s*'([^']+)'/);
        if (selo && !SOFTBG_FORMATO.test(selo[1])) {
          violacoes.push(`${relativo}:${indice + 1} softBg não mantém o tom da tag: ${selo[1]}`);
        }

        const icone = linha.match(/\bicon:\s*'(text-[^']+)'/);
        const tinta = icone ? /\btext-(?:ink|ink-muted)\b/.test(icone[1]) : false;
        if (icone && !tinta && !icone[1].includes('dark:')) {
          violacoes.push(`${relativo}:${indice + 1} ✓ sem variante escura: ${icone[1]}`);
        }
      });
    }

    expect(violacoes, `selo ✓ fora do formato:
${violacoes.join('\n')}`).toEqual([]);
  });

  it('o papel do QR fica branco em qualquer tema (a câmara não lê superfície escura)', () => {
    const papel = corpoDoBloco(css, '.qr-paper');
    expect(papel, 'sem a classe .qr-paper em src/index.css').not.toBeNull();
    expect(papel).toMatch(/background-color:\s*#FFFFFF/i);
  });
});
