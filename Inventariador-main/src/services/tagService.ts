import { TagInventario, Asset } from '../types';
import { normalizeFlag } from '../utils/normalize';
import { isConferido } from '../utils/conferencia';
import { ehCopiaDeOutraFilial } from '../utils/copiaDeOutraFilial';
import { 
  AlertCircle, 
  CheckCircle2, 
  Clock, 
  MapPin, 
  PlusCircle, 
  AlertTriangle, 
  ExternalLink,
  Tag,
  Check,
  RefreshCw
} from 'lucide-react';

export interface TagMetadata {
  id: TagInventario;
  label: string;
  description: string;
  color: {
    bg: string;
    text: string;
    border: string;
    badge: string;
    button: string;
    icon: string;
    /** Fundo claro para estados já resolvidos (✓ na cor da TAG). */
    softBg: string;
  };
  icon: React.ElementType;
  priority: number;
}

/**
 * Contrato de cores das TAGS DE AUDITORIA (tema claro).
 * Cada tag é um bloco sólido de alta legibilidade: `bg` + `text` + `border`.
 * As cores seguem a Matriz de Tags e Condições de Auditoria (docs/TELA_INVENTARIO.md § 2.5)
 * e são as MESMAS usadas em `AccountReconciliation`:
 *   BAIXADO        → Vermelho crítico (permanente e imutável)
 *   DIVERGÊNCIA    → Rose/vermelho (etiqueta física ≠ lógica)
 *   ADOTADO EXTERNO→ Preto com destaque âmbar (outra empresa) — ênfase intencional
 *   ADOTADO DE OUTRA FILIAL→ Ciano (copiado de outra filial, com vínculo nos dois lados)
 *   NOVO ITEM      → Laranja (não consta na base mestre)
 *   ADOTADO        → Indigo/azul (endereço diferente do original)
 *   RE-ADOTADO     → Fúcsia (movimentação dentro da sessão)
 *   CONFERIDO      → Verde esmeralda (endereço exato da base)
 *   PENDENTE       → Cinza aço (disponível para inventariar)
 *   FALTA ETIQUETAR→ Âmbar/amarelo (plaqueta mestre = "ETIQUETAR")
 *   ETIQUETADO     → Violeta (emplaquetamento confirmado)
 */
export const TAG_POLICY: Record<TagInventario, TagMetadata> = {
  [TagInventario.BAIXADO]: {
    id: TagInventario.BAIXADO,
    label: 'BAIXADO',
    description: 'Ativo com status de baixa ou data de baixa preenchida. Status permanente e imutável.',
    color: {
      bg: 'bg-red-600',
      text: 'text-white',
      border: 'border-red-700',
      badge: 'bg-red-600 text-white border-red-700',
      button: 'bg-red-600 hover:bg-red-700 text-white',
      icon: 'text-red-700 dark:text-red-300',
      softBg: 'bg-red-500/10'
    },
    icon: AlertCircle,
    priority: 1
  },
  [TagInventario.DIVERGENCIA]: {
    id: TagInventario.DIVERGENCIA,
    label: 'DIVERGÊNCIA',
    description: 'Etiqueta física encontrada difere do registro mestre no sistema.',
    color: {
      bg: 'bg-rose-600',
      text: 'text-white',
      border: 'border-rose-700',
      badge: 'bg-rose-600 text-white border-rose-700',
      button: 'bg-rose-600 hover:bg-rose-700 text-white',
      icon: 'text-rose-700 dark:text-rose-300',
      softBg: 'bg-rose-500/10'
    },
    icon: AlertTriangle,
    priority: 2
  },
  [TagInventario.ADOTADO_EXTERNO]: {
    id: TagInventario.ADOTADO_EXTERNO,
    label: 'ADOTADO EXTERNO',
    description: 'Ativo pertencente a outra empresa encontrado nesta auditoria.',
    color: {
      bg: 'bg-slate-950',
      text: 'text-amber-300',
      border: 'border-amber-400',
      badge: 'bg-slate-950 text-amber-300 border-amber-400',
      button: 'bg-slate-950 hover:bg-slate-800 text-amber-300',
      icon: 'text-amber-700 dark:text-amber-300',
      softBg: 'bg-amber-400/15'
    },
    icon: ExternalLink,
    priority: 3
  },
  [TagInventario.ADOTADO_OUTRA_FILIAL]: {
    id: TagInventario.ADOTADO_OUTRA_FILIAL,
    label: 'ADOTADO DE OUTRA FILIAL',
    description: 'Bem localizado em outra filial e copiado para a filial de contrato (CMD_R_<FILIAL>_*).',
    color: {
      bg: 'bg-cyan-600',
      text: 'text-white',
      border: 'border-cyan-700',
      badge: 'bg-cyan-600 text-white border-cyan-700',
      button: 'bg-cyan-600 hover:bg-cyan-700 text-white',
      icon: 'text-cyan-700 dark:text-cyan-300',
      softBg: 'bg-cyan-500/10'
    },
    icon: ExternalLink,
    priority: 3
  },
  [TagInventario.NOVO_ITEM]: {
    id: TagInventario.NOVO_ITEM,
    label: 'NOVO ITEM',
    description: 'Ativo não encontrado na base mestre, cadastrado durante o inventário.',
    color: {
      bg: 'bg-orange-600',
      text: 'text-white',
      border: 'border-orange-700',
      badge: 'bg-orange-600 text-white border-orange-700',
      button: 'bg-orange-600 hover:bg-orange-700 text-white',
      icon: 'text-orange-700 dark:text-orange-300',
      softBg: 'bg-orange-500/10'
    },
    icon: PlusCircle,
    priority: 4
  },
  [TagInventario.ADOTADO]: {
    id: TagInventario.ADOTADO,
    label: 'ADOTADO',
    description: 'Ativo encontrado em endereço diferente do registro original.',
    color: {
      bg: 'bg-indigo-600',
      text: 'text-white',
      border: 'border-indigo-700',
      badge: 'bg-indigo-600 text-white border-indigo-700',
      button: 'bg-indigo-600 hover:bg-indigo-700 text-white',
      icon: 'text-indigo-700 dark:text-indigo-300',
      softBg: 'bg-indigo-500/10'
    },
    icon: MapPin,
    priority: 5
  },
  [TagInventario.RE_ADOTADO]: {
    id: TagInventario.RE_ADOTADO,
    label: 'RE-ADOTADO',
    description: 'Ativo já conferido anteriormente em um local e agora encontrado em outro local.',
    color: {
      bg: 'bg-fuchsia-600',
      text: 'text-white',
      border: 'border-fuchsia-700',
      badge: 'bg-fuchsia-600 text-white border-fuchsia-700',
      button: 'bg-fuchsia-600 hover:bg-fuchsia-700 text-white',
      icon: 'text-fuchsia-700 dark:text-fuchsia-300',
      softBg: 'bg-fuchsia-500/10'
    },
    icon: RefreshCw,
    priority: 5.5
  },
  [TagInventario.CONFERIDO]: {
    id: TagInventario.CONFERIDO,
    label: 'CONFERIDO',
    description: 'Ativo encontrado exatamente no endereço original da base mestre.',
    color: {
      bg: 'bg-emerald-600',
      text: 'text-white',
      border: 'border-emerald-700',
      badge: 'bg-emerald-600 text-white border-emerald-700',
      button: 'bg-emerald-600 hover:bg-emerald-700 text-white',
      icon: 'text-emerald-700 dark:text-emerald-300',
      softBg: 'bg-emerald-500/10'
    },
    icon: CheckCircle2,
    priority: 6
  },
  [TagInventario.PENDENTE]: {
    id: TagInventario.PENDENTE,
    label: 'PENDENTE',
    description: 'Ativo disponível para ser inventariado (STATUS = ATIVO) no endereço original da base mestre.',
    color: {
      bg: 'bg-slate-600',
      text: 'text-white',
      border: 'border-slate-700',
      badge: 'bg-slate-600 text-white border-slate-700',
      button: 'bg-slate-700 hover:bg-slate-600 text-white',
      icon: 'text-ink-muted',
      softBg: 'bg-slate-500/10'
    },
    icon: Clock,
    priority: 7
  },
  [TagInventario.FALTA_ETIQUETAR]: {
    id: TagInventario.FALTA_ETIQUETAR,
    label: 'FALTA ETIQUETAR',
    description: 'Ativo com a instrução "ETIQUETAR" no campo plaqueta da base mestre: falta fixar a plaqueta física.',
    color: {
      bg: 'bg-amber-400',
      text: 'text-amber-950',
      border: 'border-amber-500',
      badge: 'bg-amber-400 text-amber-950 border-amber-500',
      button: 'bg-amber-400 hover:bg-amber-300 text-amber-950',
      icon: 'text-amber-700 dark:text-amber-300',
      softBg: 'bg-amber-400/15'
    },
    icon: Tag,
    priority: 8
  },
  [TagInventario.ETIQUETADO]: {
    id: TagInventario.ETIQUETADO,
    label: 'ETIQUETADO',
    description: 'Ativo que estava em FALTA ETIQUETAR e teve o emplaquetamento confirmado pelo auditor.',
    color: {
      bg: 'bg-violet-600',
      text: 'text-white',
      border: 'border-violet-700',
      badge: 'bg-violet-600 text-white border-violet-700',
      button: 'bg-violet-600 hover:bg-violet-700 text-white',
      icon: 'text-violet-700 dark:text-violet-300',
      softBg: 'bg-violet-500/10'
    },
    icon: Check,
    priority: 9
  }
};

export const normalizeString = (s: string): string => {
  return s.toString().toUpperCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Z0-9]/g, '')
    .trim();
};

export const isAssetBaixado = (asset: Asset): boolean => {
  const statusUpper = String(asset.status || '').toUpperCase();
  return statusUpper.includes('BAIXA') || !!asset.databaixa;
};

/**
 * O ativo foi encontrado no MESMO endereço da base (ou nunca saiu de lá)?
 *
 * Compara o local auditado (`_localMaster`) com o endereço original, com a
 * mesma tolerância de `normalizeString`. O bem SÓ mudou quando a auditoria
 * gravou outro endereço: `_localMaster` vazio é um bem ainda não lido, que
 * continua onde a base diz. Sem esta tolerância, todo o registo pendente de
 * outra filial aparecia como «ADOTADO EXTERNO» sem nunca ter sido encontrado
 * noutro lugar (o ecrã marcava 150 itens com a legenda de adoção).
 */
const encontradoNoLocalDaBase = (asset: Asset): boolean => {
  const base = normalizeString(asset.endereco || '');
  if (base === '') return false;
  const achado = normalizeString(asset._localMaster || '');
  return achado === '' || achado === base;
};

export const determineAssetTag = (asset: Asset, targetLocation: string, selectedUnit: string | null): TagInventario => {
  const statusUpper = String(asset.status || '').toUpperCase();
  const isBaixado = isAssetBaixado(asset);
  const conferido = isConferido(asset);
  
  // REGRA DE OURO: Divergência Crítica (Ativo mas com Baixa)
  const isGoldenRuleDivergent = !statusUpper.includes('BAIXA') && !!asset.databaixa;
  if (isGoldenRuleDivergent) return TagInventario.DIVERGENCIA;

  // REGRA DE OURO: BAIXADO é permanente e imutável — permanece BAIXADO mesmo
  // que o item seja localizado fisicamente e conferido neste inventário.
  if (isBaixado) return TagInventario.BAIXADO;

  // 1. ETIQUETAGEM (Workflow Soberano v24)
  // "ETIQUETAR" na plaqueta mestre é pendência de emplaquetamento. Concluí-la
  // exige a confirmação EXPLÍCITA da etiquetagem (`_plaquetado`, gravado em
  // Labeling/edição) — conferir a presença do bem não cola etiqueta nenhuma,
  // então `_conferido` sozinho mantém FALTA ETIQUETAR.
  const masterEtq = normalizeString(asset._plaquetaMaster || '');
  // Candidato: instrução na plaqueta mestre OU plaqueta física ainda "ETIQUETAR"
  // (linhas da base em que só o campo da etiqueta traz a instrução).
  const isLabelingCandidate =
    masterEtq === 'ETIQUETAR' ||
    normalizeString(asset.etiqueta || '') === 'ETIQUETAR';
  if (isLabelingCandidate) {
    const isEtiquetado =
      normalizeFlag(asset._plaquetado) ||
      asset.TAG_INVENTARIO === TagInventario.ETIQUETADO;
    return isEtiquetado ? TagInventario.ETIQUETADO : TagInventario.FALTA_ETIQUETAR;
  }

  // 1.5 ADOTADO EXTERNO pela CÓPIA confirmada de outra filial (`CMD_R_…`): é o
  // ÚNICO registo que recebe esta legenda — o bem que o utilizador mandou
  // pesquisar noutra filial, foi localizado e confirmado, e por isso entrou no
  // contrato em andamento como registro adotado. A etiqueta é a prova DURÁVEL
  // do vínculo: `TAG_INVENTARIO` não é coluna da nuvem e o pull remonta a linha;
  // derivar do prefixo mantém a tag certa depois de sincronizar ou reinstalar.
  if (ehCopiaDeOutraFilial(asset.etiqueta)) return TagInventario.ADOTADO_EXTERNO;

  // 2. ADOTADO EXTERNO de dado antigo (outra unidade, «de → para» provado)
  // A adoção externa pressupõe que o bem foi ENCONTRADO noutro local: sem marca
  // de auditoria (`_localMaster`) ou no MESMO endereço da base, o registo nunca
  // saiu de onde a base diz e segue a regra normal (CONFERIDO/PENDENTE).
  if (selectedUnit) {
    const assetCompKey = normalizeString(asset.filial || asset._unitid || asset.GRUPO_EMPRESARIAL || '');
    const currentCompKey = normalizeString(selectedUnit);
    if (assetCompKey !== "" && assetCompKey !== currentCompKey && !encontradoNoLocalDaBase(asset)) {
      return TagInventario.ADOTADO_EXTERNO;
    }
  }
  
  // 3. NOVO ITEM
  if (asset._isNew || asset.TAG_INVENTARIO === TagInventario.NOVO_ITEM) return TagInventario.NOVO_ITEM;

  // 4. DIVERGÊNCIA (Plaqueta física != lógica)
  const currentEtq = normalizeString(asset.etiqueta || "");
  if (masterEtq !== "" && currentEtq !== masterEtq) {
    return TagInventario.DIVERGENCIA;
  }

  // Se não foi conferido ainda, é PENDENTE
  if (!conferido) return TagInventario.PENDENTE;

  // 5. CONFERIDO vs ADOTADO vs RE-ADOTADO
  const targetLocKey = normalizeString(targetLocation);
  const originalLocKey = normalizeString(asset.endereco || ""); 
  const currentAuditLocKey = asset._localMaster ? normalizeString(asset._localMaster) : "";

  // RE-ADOTADO: já conferido em OUTRO local durante este inventário (movimentação em tempo real)
  if (currentAuditLocKey !== "" && targetLocKey !== "" && currentAuditLocKey !== targetLocKey) {
    return TagInventario.RE_ADOTADO;
  }

  if (originalLocKey === targetLocKey) {
    return TagInventario.CONFERIDO;
  }

  return TagInventario.ADOTADO;
};

/**
 * TAGs que resultam de uma decisão explícita do auditor e que, por isso, são
 * gravadas e preservadas — não podem ser recalculadas para um valor neutro
 * (ex.: RE-ADOTADO viraria CONFERIDO assim que `_localMaster` fosse atualizado).
 */
const DECISIVE_TAGS: TagInventario[] = [
  TagInventario.ADOTADO_EXTERNO,
  TagInventario.ADOTADO_OUTRA_FILIAL,
  TagInventario.NOVO_ITEM,
  TagInventario.RE_ADOTADO
];

export const resolvePersistedTag = (
  asset: Asset,
  targetLocation: string,
  selectedUnit: string | null
): TagInventario => {
  const calculated = determineAssetTag(asset, targetLocation, selectedUnit);
  const stored = asset.TAG_INVENTARIO as TagInventario | undefined;
  // Cópia `CMD_R_` gravada antes de a legenda voltar a «ADOTADO EXTERNO»: o
  // vínculo é o mesmo, e o cartão do destino passa a mostrar a legenda da
  // adoção (a de origem continua «ADOTADO DE OUTRA FILIAL»).
  if (stored === TagInventario.ADOTADO_OUTRA_FILIAL && ehCopiaDeOutraFilial(asset)) {
    return TagInventario.ADOTADO_EXTERNO;
  }
  if (stored && DECISIVE_TAGS.includes(stored)) {
    // `ADOTADO EXTERNO` é dado legado: só sobrevive enquanto a regra ainda o
    // produz. Um ativo no mesmo endereço da base deixa de ser externo e passa
    // a CONFERIDO/PENDENTE — o ecrã e o valor gravado não podem divergir.
    if (stored !== TagInventario.ADOTADO_EXTERNO || calculated === TagInventario.ADOTADO_EXTERNO) {
      return stored;
    }
  }
  return calculated;
};

/**
 * Tag que sai nos relatórios (exportação, BOOK PDF, fichas e impressão).
 *
 * Lê a tag gravada — a exportação é prova do que foi registado — e corrige
 * apenas o legado `ADOTADO EXTERNO` que deixou de ser verdade: ativo
 * encontrado no próprio endereço da base. Não depende da unidade em
 * auditoria, por isso o mesmo valor sai em qualquer relatório.
 */
export const tagParaSaida = (asset: Asset): TagInventario => {
  const stored = asset.TAG_INVENTARIO as TagInventario | undefined;
  if (stored === TagInventario.ADOTADO_EXTERNO && encontradoNoLocalDaBase(asset)) {
    // Sem unidade: a adoção externa está fora de causa (mesmo endereço), e a
    // regra normal decide entre CONFERIDO/PENDENTE/BAIXADO/…
    return determineAssetTag(asset, asset._localMaster || asset.endereco || '', null);
  }
  return stored || TagInventario.PENDENTE;
};

export const getTagMetadata = (tag: TagInventario | undefined): TagMetadata => {
  return TAG_POLICY[tag || TagInventario.PENDENTE] || TAG_POLICY[TagInventario.PENDENTE];
};
