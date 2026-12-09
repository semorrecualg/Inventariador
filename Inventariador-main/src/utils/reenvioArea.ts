/**
 * REENVIO ÚNICO DA ÁREA DO INVENTÁRIO QUE JÁ ESTÁ NO APARELHO
 * ============================================================================
 * A coluna `area_id` nasceu depois de a tabela `assets` estar cheia (sem
 * backfill: 0 de 12 088 linhas na CICOPAL) e o envio só leva o que está
 * pendente (`_is_synced = 0`). Os ativos sincronizados antes de a coluna
 * existir nunca voltam a subir sozinhos: a área fica no Dexie do aparelho e a
 * nuvem continua sem ela, ativo após ativo.
 *
 * A regra é a mesma do reenvio dos locais encontrados
 * (`utils/reenvioLocais`), com uma diferença de fundo: a área é o endereço
 * escolhido antes da leitura, não uma prova de campo, por isso NÃO se exige
 * GPS nem status inventariado. O que se exige é que a área exista no aparelho.
 *
 * Aqui vive a regra do reenvio — quem entra e quem fica de fora:
 * - sem `areaId` não há nada a afirmar (não se inventa uma área);
 * - apagado neste aparelho não sobe (a exclusão vence a edição pendente);
 * - de outro contrato/filial não é da sessão (o envio é trancado por sessão);
 * - sem chave não há linha para casar no `ON CONFLICT`.
 */
import { normalizeFlag } from './normalize';
import { matchUnitKeys } from './schema';
import {
  chaveDaLinha,
  tenantDaLinha,
  type LinhaDeReenvio,
  type SessaoDeReenvio
} from './reenvioLocais';
import type { FeedbackEnvioManual } from './resultadoEnvioManual';

/** A linha do Dexie vista pelo reenvio da área. */
export type LinhaDeReenvioArea = LinhaDeReenvio & {
  areaId?: unknown;
  area_id?: unknown;
  areaName?: unknown;
};

/** A área gravada no aparelho, como texto (vazio = «---»). */
export const areaDaLinha = (linha: LinhaDeReenvioArea | null | undefined): string => {
  if (!linha || typeof linha !== 'object') return '';
  const registo = linha as Record<string, unknown>;
  return String(registo.areaId ?? registo.area_id ?? registo.areaName ?? '').trim();
};

/** O que a acção fez, em números que o operador consegue ler. */
export type ResultadoReenvioArea = {
  /** Ativos do contrato/filial com área gravada que entraram no reenvio. */
  alvos: number;
  /** Quantos desses continuam pendentes no fim (recusados ou em recuo). */
  restantes: number;
  /** Quantos voltaram a «sincronizado» porque o ciclo não chegou a correr. */
  devolvidos: number;
  /** Com área gravada, mas de outro contrato/filial, apagados ou sem chave. */
  fora?: number;
  erro?: string;
};

/**
 * Porque é que a linha entra (ou não) no reenvio da área.
 *
 * A ordem das recusas é a ordem em que o operador as pode corrigir:
 * 1. `semArea` — não há área a afirmar (não se inventa uma);
 * 2. `outro` — apagado neste aparelho, de outro contrato/filial, sem chave ou
 *    sessão sem contrato: o envio não é para este ativo;
 * 3. `entra` — área gravada no aparelho, contrato e filial da sessão.
 */
export type MotivoDoReenvioArea = 'entra' | 'semArea' | 'outro';

/** Contagem por motivo — o resumo que a leitura e o feedback mostram. */
export type ResumoDoReenvioArea = Record<MotivoDoReenvioArea, number>;

export const classificarReenvioArea = (
  linha: LinhaDeReenvioArea | null | undefined,
  sessao: SessaoDeReenvio
): MotivoDoReenvioArea => {
  if (!linha || typeof linha !== 'object') return 'semArea';
  if (!areaDaLinha(linha)) return 'semArea';
  if (normalizeFlag(linha._is_deleted)) return 'outro';
  if (!chaveDaLinha(linha)) return 'outro';

  const tenant = String(sessao?.tenantid ?? '').trim().toUpperCase();
  if (!tenant || tenantDaLinha(linha) !== tenant) return 'outro';

  if (!matchUnitKeys(
    String(linha.filial ?? linha._unitid ?? ''),
    String(sessao?.filial ?? '').trim()
  )) {
    return 'outro';
  }

  return 'entra';
};

/**
 * A linha entra no reenvio da área?
 *
 * Entra só quem tem a área gravada no aparelho E é do contrato/filial da
 * sessão. GPS e status não entram nesta conta: a área não é prova de campo, é
 * o endereço onde o inventário foi aberto.
 */
export const deveReenviarArea = (
  linha: LinhaDeReenvioArea | null | undefined,
  sessao: SessaoDeReenvio
): boolean => classificarReenvioArea(linha, sessao) === 'entra';

/**
 * Um número com milhares separados («12 088»).
 *
 * O reenvio toca em milhares de ativos de uma vez: «12088 ativos» esconde a
 * grandeza de quem vai confirmar a acção.
 */
export const numeroLegivel = (valor: unknown): string => {
  const numero = Math.max(0, Math.trunc(Number(valor) || 0));
  return String(numero).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
};

/**
 * Conta os motivos de uma lista de linhas (o resumo da contagem).
 * Puro e sem base de dados, como `contarMotivosDoReenvio` para o local.
 */
export const contarMotivosDoReenvioArea = (
  motivos: Iterable<MotivoDoReenvioArea>
): ResumoDoReenvioArea => {
  const resumo: ResumoDoReenvioArea = { entra: 0, semArea: 0, outro: 0 };
  for (const motivo of motivos) resumo[motivo] += 1;
  return resumo;
};

/** O texto do diálogo que pede confirmação antes de marcar os ativos. */
export type ConfirmacaoDoReenvioArea = {
  title: string;
  message: string;
  confirmText: string;
};

/**
 * O QUE O OPERADOR LÊ ANTES DE CONFIRMAR
 * ============================================================================
 * A acção marca de uma vez milhares de ativos como pendentes («Pendente
 * Nuvem») e começa a subir para a nuvem. Sem o número à frente, o botão pedia
 * um acto grande às cegas. Aqui o resumo da leitura vira o texto do diálogo:
 * quantos entram, quantos ficam de fora e o que vai acontecer.
 */
export const confirmacaoDoReenvioDeAreas = (
  resumo: ResumoDoReenvioArea
): ConfirmacaoDoReenvioArea => {
  const alvos = Math.max(0, Math.trunc(resumo?.entra ?? 0) || 0);
  const fora = Math.max(0, Math.trunc(resumo?.outro ?? 0) || 0);
  const detalheFora =
    fora > 0
      ? `\n\nFicam de fora ${numeroLegivel(fora)} ativo(s): apagados neste aparelho, de outro contrato/filial ou sem chave.`
      : '';

  if (alvos === 0) {
    return {
      title: 'Nada a enviar',
      message:
        'Nenhum ativo deste contrato/filial tem a área do inventário gravada neste aparelho.' +
        detalheFora,
      confirmText: 'Fechar'
    };
  }

  return {
    title: 'Reenviar a área?',
    message:
      `${numeroLegivel(alvos)} ativo(s) deste contrato/filial têm a área gravada neste aparelho.\n\n` +
      'Eles passam a «Pendente Nuvem» e sobem para a Base Oficial nos próximos ciclos. ' +
      'Pode levar algum tempo: deixe o aparelho com rede e bateria.' +
      detalheFora,
    confirmText: `Reenviar ${numeroLegivel(alvos)}`
  };
};

/** O que dizer ao operador quando o reenvio da área termina. */
export const feedbackDoReenvioDeAreas = (
  resultado: ResultadoReenvioArea
): FeedbackEnvioManual => {
  const { alvos, restantes, devolvidos, erro } = resultado;
  const subidos = Math.max(0, alvos - restantes - devolvidos);

  const fora = Math.max(0, Math.trunc(Number(resultado.fora ?? 0) || 0));
  const detalhe =
    fora > 0
      ? ` Ficam no aparelho ${fora} ativo(s) com área: de outro contrato/filial, apagados ou sem chave.`
      : '';

  if (alvos === 0) {
    return {
      type: 'warning',
      title: 'Nada a reenviar',
      message:
        'Nenhum ativo deste contrato/filial tem a área do inventário gravada neste aparelho.' +
        detalhe
    };
  }

  if (subidos > 0 && restantes > 0) {
    return {
      type: 'warning',
      title: 'Reenvio parcial',
      message: `${subidos} de ${alvos} ativo(s) com área subiram para a Base Oficial; ${restantes} continuam pendentes neste aparelho (o ciclo volta a tentar).${erro ? ` Motivo: ${erro}` : ''}${detalhe}`
    };
  }

  if (subidos > 0) {
    return {
      type: 'success',
      title: 'Áreas enviadas',
      message: `${subidos} ativo(s) com área subiram para a Base Oficial. Nada ficou pendente por causa deste reenvio.${detalhe}`
    };
  }

  if (devolvidos > 0) {
    return {
      type: 'error',
      title: 'Nada foi enviado',
      message: `${erro || 'O envio não chegou a correr.'} Os ${devolvidos} ativo(s) marcados por esta acção voltaram a «sincronizado»: nada subiu e nada ficou pendente.${detalhe}`
    };
  }

  return {
    type: 'warning',
    title: 'Nada foi enviado',
    message: `${restantes} ativo(s) com área continuam pendentes neste aparelho.${erro ? ` Motivo: ${erro}` : ''}${detalhe}`
  };
};
