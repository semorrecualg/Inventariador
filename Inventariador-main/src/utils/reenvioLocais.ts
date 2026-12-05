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
  erro?: string;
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
): boolean => {
  if (!linha || typeof linha !== 'object') return false;
  if (!String(linha._localMaster ?? '').trim()) return false;
  if (normalizeFlag(linha._is_deleted)) return false;
  if (!chaveDaLinha(linha)) return false;

  const tenant = String(sessao?.tenantid ?? '').trim().toUpperCase();
  if (!tenant || tenantDaLinha(linha) !== tenant) return false;

  if (!matchUnitKeys(
    String(linha.filial ?? linha._unitid ?? ''),
    String(sessao?.filial ?? '').trim()
  )) {
    return false;
  }

  // Posição GPS gravada: latitude/longitude numéricos, finitos, não (0,0).
  const lat = Number(linha.latitude);
  const lng = Number(linha.longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || (lat === 0 && lng === 0)) {
    return false;
  }

  // Status inventariado reconhecido pelo app.
  const status = String(linha.status ?? '').trim().toUpperCase();
  const inventariado =
    STATUS_INVENTARIADO.includes(status) || statusDeConferencia(status);
  if (!inventariado) {
    return false;
  }

  return true;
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

  if (alvos === 0) {
    return {
      type: 'warning',
      title: 'Nada a reenviar',
      message:
        'Nenhum ativo deste contrato/filial tem «local onde foi encontrado» guardado neste aparelho.'
    };
  }

  if (subidos > 0 && restantes > 0) {
    return {
      type: 'warning',
      title: 'Reenvio parcial',
      message: `${subidos} de ${alvos} ativo(s) com local encontrado subiram para a Base Oficial; ${restantes} continuam pendentes neste aparelho (o ciclo volta a tentar).${erro ? ` Motivo: ${erro}` : ''}`
    };
  }

  if (subidos > 0) {
    return {
      type: 'success',
      title: 'Locais enviados',
      message: `${subidos} ativo(s) com local encontrado subiram para a Base Oficial. Nada ficou pendente por causa deste reenvio.`
    };
  }

  if (devolvidos > 0) {
    return {
      type: 'error',
      title: 'Nada foi enviado',
      message: `${erro || 'O envio não chegou a correr.'} Os ${devolvidos} ativo(s) marcados por esta acção voltaram a «sincronizado»: nada subiu e nada ficou pendente.`
    };
  }

  return {
    type: 'warning',
    title: 'Nada foi enviado',
    message: `${restantes} ativo(s) com local encontrado continuam pendentes neste aparelho.${erro ? ` Motivo: ${erro}` : ''}`
  };
};
