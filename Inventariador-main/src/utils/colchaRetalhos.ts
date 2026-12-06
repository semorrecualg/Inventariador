/**
 * COLCHA DE RETALHOS — um retalho por localidade
 * ============================================================================
 * O inventário é feito por ENDEREÇO: cada localidade é uma pegada (o
 * perímetro que `perimetroEndereco` desenha) e o conjunto das pegadas é a
 * «colcha de retalhos». O nome vivia só num comentário do `AssetMap` («Retalhos
 * de Auditoria»); aqui fica a regra, fora do React e testável:
 *
 *   - cada retalho tem identidade própria (cor estável por nome);
 *   - cada retalho leva os três números que o tornam útil — área, contagem e
 *     valor — sem uma segunda derivação que possa divergir do mapa;
 *   - a área é a PEGADA DESENHADA (nuvem convexa + folga, ou círculo de
 *     contingência), não uma medição de edifício: com menos de 3 leituras o
 *     retalho é assinalado como estimado (`≈`) e o ecrã não afirma o contrário.
 *
 * Nada aqui inventa posições nem lê ativos: recebe o resumo que a vista já
 * calculou. Quem desenha é o `AssetMap` (ecrã e laudo).
 */
import { formatarArea } from './laudoEndereco';

/**
 * Paleta dos retalhos. Cores distinguem-se entre si e do calor (azul→vermelho)
 * e do perímetro antigo (ciano): o retalho é da cor dele, não da camada.
 */
export const PALETA_DA_COLCHA = [
  '#22D3EE', // ciano
  '#F59E0B', // âmbar
  '#A78BFA', // violeta
  '#34D399', // verde
  '#F472B6', // rosa
  '#60A5FA', // azul
  '#FB7185', // coral
  '#FACC15', // amarelo
  '#2DD4BF', // turquesa
  '#C084FC' // lilás
] as const;

export interface RetalhoDoMapa {
  /** Chave do endereço, a mesma dos chips e do perímetro (`localDoAtivo`). */
  local: string;
  /** Área da pegada desenhada, em m². */
  area: number;
  /** Pontos que desenham o perímetro (ativos com leitura válida). */
  itens: number;
  /** Inventariados do endereço (inclui os que ficaram sem GPS). */
  inventariados: number;
  /** Valor dos ativos que entram no perímetro. */
  valor: number;
  /** Menos de 3 leituras: o perímetro é um círculo de contingência. */
  estimado: boolean;
}

export interface ResumoDaColcha {
  retalhos: number;
  area: number;
  itens: number;
  valor: number;
  estimados: number;
}

/**
 * Cor estável de cada retalho. O nome manda (hash determinístico), por isso a
 * mesma localidade tem a mesma cor entre sessões e no laudo; nomes diferentes
 * recebem cores diferentes enquanto a paleta chegar — a atribuição percorre a
 * lista ordenada, para não depender da ordem de chegada dos ativos.
 */
export const coresDosRetalhos = (locais: string[]): Map<string, string> => {
  const cores = new Map<string, string>();
  const ordenados = [...new Set(locais)].sort((a, b) => a.localeCompare(b));
  const usadas = new Set<number>();

  for (const local of ordenados) {
    let indice = hashDoLocal(local) % PALETA_DA_COLCHA.length;
    let tentativas = 0;
    while (usadas.has(indice) && tentativas < PALETA_DA_COLCHA.length) {
      indice = (indice + 1) % PALETA_DA_COLCHA.length;
      tentativas += 1;
    }
    usadas.add(indice);
    cores.set(local, PALETA_DA_COLCHA[indice]);
  }

  return cores;
};

/** FNV-1a de 32 bits sobre o nome normalizado — barato e estável. */
const hashDoLocal = (local: string): number => {
  const texto = local.trim().toLowerCase();
  let hash = 0x811c9dc5;
  for (let i = 0; i < texto.length; i += 1) {
    hash ^= texto.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
};

/** Totais da colcha visível (os mesmos retalhos desenhados). */
export const resumoDaColcha = (retalhos: RetalhoDoMapa[]): ResumoDaColcha =>
  retalhos.reduce<ResumoDaColcha>(
    (total, retalho) => ({
      retalhos: total.retalhos + 1,
      area: total.area + (Number.isFinite(retalho.area) ? retalho.area : 0),
      itens: total.itens + (Number.isFinite(retalho.itens) ? retalho.itens : 0),
      valor: total.valor + (Number.isFinite(retalho.valor) ? retalho.valor : 0),
      estimados: total.estimados + (retalho.estimado ? 1 : 0)
    }),
    { retalhos: 0, area: 0, itens: 0, valor: 0, estimados: 0 }
  );

/**
 * Valor legível em cartão/etiqueta: «R$ 3,2 mi», «R$ 90 mil», «R$ 450».
 * `formatarMoeda` (do laudo) mostra o valor por extenso, o que não cabe num
 * chip de 150 px; aqui o número é o mesmo, só arredondado para leitura.
 */
export const formatarValorCompacto = (valor: number): string => {
  const numero = Number.isFinite(valor) ? valor : 0;
  const absoluto = Math.abs(numero);
  if (absoluto >= 1_000_000) {
    return `R$ ${(numero / 1_000_000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mi`;
  }
  if (absoluto >= 1_000) {
    // Uma casa decimal no milhar: 2.500 é «R$ 2,5 mil», não «R$ 3 mil».
    return `R$ ${(numero / 1_000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mil`;
  }
  return `R$ ${numero.toLocaleString('pt-BR', { maximumFractionDigits: 0 })}`;
};

/** Área do retalho com a marca de estimativa quando a pegada é de contingência. */
export const areaDoRetalho = (retalho: RetalhoDoMapa): string =>
  `${retalho.estimado ? '≈' : ''}${formatarArea(retalho.area)}`;

/** Linha de números do retalho: «45 itens · R$ 3,2 mi». */
export const rotuloDoRetalho = (retalho: RetalhoDoMapa): string =>
  `${retalho.itens} ${retalho.itens === 1 ? 'item' : 'itens'} · ${formatarValorCompacto(retalho.valor)}`;
