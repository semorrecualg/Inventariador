/**
 * REENVIO ÚNICO DOS LOCAIS ENCONTRADOS QUE JÁ ESTÃO NO APARELHO
 * ============================================================================
 * A coluna `local_master` nasceu vazia (sem backfill, para não repetir o
 * endereço da base como «onde foi encontrado») e o envio só leva o que está
 * pendente (`_is_synced = 0`). Os ativos sincronizados antes de a coluna
 * existir nunca voltam a subir sozinhos: o local encontrado fica no Dexie do
 * aparelho e a nuvem continua a mostrá-lo como «---», ativo após ativo.
 *
 * Aqui vive a regra do reenvio — quem entra e quem fica de fora:
 * - sem `_localMaster` não há nada a afirmar (não se inventa um local);
 * - apagado neste aparelho não sobe (a exclusão vence a edição pendente);
 * - de outro contrato/filial não é da sessão (o envio é trancado por sessão);
 * - sem chave não há linha para casar no `ON CONFLICT`.
 *
 * A grafia do contrato e da filial segue a mesma tolerância do envio
 * (`readLegacyRecordTenant` + `matchUnitKeys`): `010101`, `010101 CICOPAL GO`
 * e `010101-CICOPAL-GO` são a mesma filial.
 */
import { normalizeFlag } from './normalize';
import { matchUnitKeys } from './schema';
import { statusDeConferencia } from './conferencia';
import { isValidCoordinate } from './gpsCore';
import type { FeedbackEnvioManual } from './resultadoEnvioManual';

// Valores de TagInventario que são prova de inventário/conferência.
const STATUS_INVENTARIADO = [
  'CONFERIDO',
  'ADOTADO',
  'RE_ADOTADO',
  'ADOTADO EXTERNO',
  'NOVO ITEM',
  'ETIQUETADO',
];

export type LinhaDeReenvio = {
  _localMaster?: unknown;
  _localReenviadoEm?: unknown;
  _is_synced?: unknown;
  _is_deleted?: unknown;
  tenantId?: unknown;
  _tenantid?: unknown;
  tenantid?: unknown;
  filial?: unknown;
  _unitid?: unknown;
  primarykey?: unknown;
  id?: unknown;
  latitude?: unknown;
  longitude?: unknown;
  status?: unknown;
};

export type SessaoDeReenvio = {
  tenantid: string;
  filial: string;
};

/** O que a acção fez, em números que o operador consegue ler. */
export type ResultadoReenvioLocais = {
  /** Ativos do contrato/filial com local encontrado que entraram no reenvio. */
  alvos: number;
  /** Quantos desses continuam pendentes no fim (recusados ou em recuo). */
  restantes: number;
  /** Quantos voltaram a «sincronizado» porque o ciclo não chegou a correr. */
  devolvidos: number;
  /** Com local encontrado, mas sem posição GPS gravada (lido só, não alterado). */
  semGps?: number;
  /** Com local encontrado e GPS, mas sem status inventariado reconhecido. */
  semStatus?: number;
  /** Quantos já subiram numa passagem anterior e ficaram de fora desta. */
  jaEnviados?: number;
  erro?: string;
};

/** Carimbo local que diz «este local já subiu para a nuvem neste aparelho». */
export const MARCA_LOCAL_REENVIADO = '_localReenviadoEm';

/**
 * O LOCAL DESTE ATIVO JÁ SUBIU NESTE REENVIO?
 * ============================================================================
 * O envio só olha para `_is_synced = 0`: depois de o reenvio marcar, enviar e
 * ver a nuvem confirmar, a linha volta a `_is_synced = 1` — e o botão não
 * sabia distinguir «local já reenviado» de «local que nunca subiu». Cada toque
 * voltava a marcar e a reenviar os mesmos 73 ativos, e o operador via
 * «73 de 73» outra vez.
 *
 * O carimbo `_localReenviadoEm` (data do envio confirmado) responde a essa
 * pergunta. A linha só é dada como reenviada com os dois sinais: o carimbo e o
 * `_is_synced = 1`. Um ativo editado volta a `_is_synced = 0` e entra outra
 * vez — a fila normal leva a edição.
 */
export const localJaReenviado = (linha: LinhaDeReenvio | null | undefined): boolean => {
  if (!linha || typeof linha !== 'object') return false;
  const registo = linha as Record<string, unknown>;
  if (Number(registo._is_synced) !== 1) return false;
  return String(registo[MARCA_LOCAL_REENVIADO] ?? '').trim() !== '';
};

/** Contrato da linha, aceitando as grafias legadas que o pull antigo deixou. */
export const tenantDaLinha = (linha: LinhaDeReenvio | null | undefined): string => {
  if (!linha || typeof linha !== 'object') return '';
  const registo = linha as Record<string, unknown>;
  return String(registo.tenantId ?? registo._tenantid ?? registo.tenantid ?? '')
    .trim()
    .toUpperCase();
};

/** Chave canónica da linha (`primarykey`, com `id` como recuo). */
export const chaveDaLinha = (linha: LinhaDeReenvio | null | undefined): string => {
  if (!linha || typeof linha !== 'object') return '';
  const registo = linha as Record<string, unknown>;
  return String(registo.primarykey ?? registo.id ?? '').trim();
};

/**
 * Porque é que a linha entra (ou não) no reenvio dos locais encontrados.
 *
 * A ordem das recusas é a ordem em que o operador as pode corrigir:
 * 1. `semLocal` — não há local a afirmar (não se inventa um);
 * 2. `outro` — apagado neste aparelho, de outro contrato/filial, sem chave ou
 *    sessão sem contrato: o envio não é para este ativo, e nenhum toque o muda;
 * 3. `semGps` — falta a posição gravada, que se vai buscar ao campo;
 * 4. `semStatus` — o status não é de inventário: a conferência não ficou feita;
 * 5. `entra` — local, GPS e status inventariado, tudo afirmado.
 *
 * Um ativo sem GPS e sem status conta como `semGps`: é a posição que falta
 * primeiro, e só uma recusa por linha evita contar o mesmo ativo duas vezes.
 */
export type MotivoDoReenvio =
  | 'entra'
  | 'semLocal'
  | 'semGps'
  | 'semStatus'
  | 'outro';

/** Contagem por motivo — o resumo que o diagnóstico e o feedback mostram. */
export type ResumoDoReenvio = Record<MotivoDoReenvio, number>;

export const classificarReenvioLocal = (
  linha: LinhaDeReenvio | null | undefined,
  sessao: SessaoDeReenvio
): MotivoDoReenvio => {
  if (!linha || typeof linha !== 'object') return 'semLocal';
  if (!String(linha._localMaster ?? '').trim()) return 'semLocal';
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

  // Posição GPS gravada: a mesma regra do resto do app
  // (`isValidCoordinate`), que rejeita não numérico, NaN, infinito, fora das
  // faixas de latitude/longitude e o par (0,0).
  if (!isValidCoordinate(linha.latitude, linha.longitude)) {
    return 'semGps';
  }

  // Status inventariado reconhecido pelo app.
  const status = String(linha.status ?? '').trim().toUpperCase();
  const inventariado =
    STATUS_INVENTARIADO.includes(status) || statusDeConferencia(status);
  if (!inventariado) {
    return 'semStatus';
  }

  return 'entra';
};

/**
 * A linha entra no reenvio dos locais encontrados?
 *
 * Entra só quem já tem o local afirmado (`_localMaster`) E a posição GPS
 * gravada (coordenadas numéricas, finitas, não (0,0)) E um status inventariado
 * reconhecido pelo app. Sem GPS ou sem status inventariado não sobe: o reenvio
 * vale só o ativo confirmado no campo, com a posição gravada.
 *
 * GPS e status são condições adicionais, não substituem `_localMaster`/contrato/
 * filial/chave/ausência de exclusão.
 */
export const deveReenviarLocal = (
  linha: LinhaDeReenvio | null | undefined,
  sessao: SessaoDeReenvio
): boolean => classificarReenvioLocal(linha, sessao) === 'entra';

/** Um ativo que fica de fora do reenvio, com o que o operador precisa de ver. */
export type AtivoForaDoReenvio = {
  /** Chave canónica da linha (vazia quando a linha não tem chave). */
  chave: string;
  motivo: Exclude<MotivoDoReenvio, 'entra'>;
  /** «Local onde foi encontrado» gravado no aparelho (vazio = «---»). */
  localMaster: string;
  /** Status gravado, como está na base do aparelho. */
  status: string;
};

/** Quantos ativos fora do reenvio a lista mostra de cada vez. */
export const LIMITE_ATIVOS_FORA = 200;

/** Porque um ativo ficou de fora, pela ordem em que se corrige. */
export const ORDEM_DOS_MOTIVOS_FORA: Array<Exclude<MotivoDoReenvio, 'entra'>> = [
  'semLocal',
  'semGps',
  'semStatus',
  'outro'
];

/** O motivo em português, para a lista e para as contagens. */
export const ROTULO_DO_MOTIVO_FORA: Record<
  Exclude<MotivoDoReenvio, 'entra'>,
  string
> = {
  semLocal: 'Sem local encontrado',
  semGps: 'Sem GPS gravado',
  semStatus: 'Sem status inventariado',
  outro: 'Outro contrato/filial, apagado ou sem chave'
};

const ordemDoMotivo = (motivo: Exclude<MotivoDoReenvio, 'entra'>): number =>
  ORDEM_DOS_MOTIVOS_FORA.indexOf(motivo);

/**
 * Os ativos que o reenvio NÃO leva, com a chave e o motivo de cada um.
 *
 * Classifica cada linha com `classificarReenvioLocal` — a mesma regra do
 * reenvio, para a lista não dizer uma coisa e o botão fazer outra — e ordena
 * pela ordem em que o operador corrige: semLocal, semGps, semStatus, outro.
 * Puro: lê as linhas que recebe e não toca na base. `limite` corta a lista
 * depois de ordenada (o ecrã não desenha milhares de linhas); sem limite a
 * lista vem inteira.
 */
export const listarForaDoReenvio = (
  linhas: Iterable<LinhaDeReenvio | null | undefined>,
  sessao: SessaoDeReenvio,
  limite?: number
): AtivoForaDoReenvio[] => {
  const fora: AtivoForaDoReenvio[] = [];

  for (const linha of linhas) {
    const motivo = classificarReenvioLocal(linha, sessao);
    if (motivo === 'entra') continue;
    const registo = (linha ?? {}) as Record<string, unknown>;
    fora.push({
      chave: chaveDaLinha(linha),
      motivo,
      localMaster: String(registo._localMaster ?? '').trim(),
      status: String(registo.status ?? '').trim()
    });
  }

  fora.sort((a, b) => {
    const porMotivo = ordemDoMotivo(a.motivo) - ordemDoMotivo(b.motivo);
    if (porMotivo !== 0) return porMotivo;
    return a.chave.localeCompare(b.chave);
  });

  return typeof limite === 'number' ? fora.slice(0, Math.max(0, limite)) : fora;
};

/**
 * Conta os motivos de uma lista de linhas (o resumo do diagnóstico).
 *
 * Puro e sem base de dados: quem tiver as linhas conta-as aqui, e o resumo não
 * depende do Dexie para ser provado.
 */
export const contarMotivosDoReenvio = (
  motivos: Iterable<MotivoDoReenvio>
): ResumoDoReenvio => {
  const resumo: ResumoDoReenvio = {
    entra: 0,
    semLocal: 0,
    semGps: 0,
    semStatus: 0,
    outro: 0
  };
  for (const motivo of motivos) resumo[motivo] += 1;
  return resumo;
};

/**
 * O ciclo da fila chegou a tentar enviar alguma coisa?
 *
 * Sem tentativa (portão fechado, offline, sem sessão na nuvem, importação em
 * curso, tudo em recuo) a marcação de pendente tem de ser desfeita: um reenvio
 * que não correu não pode deixar o aparelho todo pintado de «Pendente Nuvem».
 */
export const cicloTentouEnviar = (resultado: {
  processedCount?: number;
  failedCount?: number;
}): boolean => (resultado.processedCount ?? 0) > 0 || (resultado.failedCount ?? 0) > 0;

/** O que dizer ao operador quando o reenvio termina. */
export const feedbackDoReenvioDeLocais = (
  resultado: ResultadoReenvioLocais
): FeedbackEnvioManual => {
  const { alvos, restantes, devolvidos, erro } = resultado;
  const subidos = Math.max(0, alvos - restantes - devolvidos);
  const jaEnviados = Math.max(0, Math.trunc(Number(resultado.jaEnviados ?? 0) || 0));

  // Os bloqueados são a razão que o operador consegue corrigir hoje: sem GPS o
  // ativo tem de voltar ao campo; sem status, a conferência não ficou feita.
  // Sem estes números o botão só diria «ficou pendente».
  const semGps = Math.max(0, Math.trunc(Number(resultado.semGps ?? 0) || 0));
  const semStatus = Math.max(0, Math.trunc(Number(resultado.semStatus ?? 0) || 0));
  const bloqueados = semGps + semStatus;
  const detalhe =
    bloqueados > 0
      ? ` Ficam no aparelho ${bloqueados} ativo(s) com local encontrado: ${semGps} sem GPS gravado e ${semStatus} sem status inventariado.`
      : '';

  if (alvos === 0 && jaEnviados > 0) {
    return {
      type: 'success',
      title: 'Reenvio já feito',
      message:
        `Os ${jaEnviados} ativo(s) com local encontrado já subiram para a Base Oficial numa passagem anterior. Nada foi reenviado agora.` +
        detalhe
    };
  }

  if (alvos === 0) {
    return {
      type: 'warning',
      title: 'Nada a reenviar',
      message:
        'Nenhum ativo deste contrato/filial tem «local onde foi encontrado» com local, GPS e status inventariado prontos para subir.' +
        detalhe
    };
  }

  if (subidos > 0 && restantes > 0) {
    return {
      type: 'warning',
      title: 'Reenvio parcial',
      message: `${subidos} de ${alvos} ativo(s) com local encontrado subiram para a Base Oficial; ${restantes} continuam pendentes neste aparelho (o ciclo volta a tentar).${erro ? ` Motivo: ${erro}` : ''}${detalhe}`
    };
  }

  if (subidos > 0) {
    return {
      type: 'success',
      title: 'Locais enviados',
      message: `${subidos} ativo(s) com local encontrado subiram para a Base Oficial. Nada ficou pendente por causa deste reenvio.${detalhe}`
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
    message: `${restantes} ativo(s) com local encontrado continuam pendentes neste aparelho.${erro ? ` Motivo: ${erro}` : ''}${detalhe}`
  };
};
