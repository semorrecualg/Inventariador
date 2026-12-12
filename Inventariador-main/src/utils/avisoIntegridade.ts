/**
 * Aviso da verificação MANUAL de integridade (Gestão e Manutenção → VERIFICAR
 * INTEGRIDADE).
 *
 * O checksum SHA-256 gravado é o do último salvamento COMPLETO. Conferências,
 * importações incrementais e envios para a nuvem mudam o conjunto de ativos sem
 * reescrever esse hash — a diferença é esperada e NÃO é corrupção. Por isso o
 * título do aviso segue quatro estados, e só o estado `falha` diz «Falha de
 * Integridade».
 */

/** Veredicto do aviso. */
export type EstadoDoAvisoDeIntegridade =
  /** O checksum atual corresponde ao gravado. */
  | 'confere'
  /** Diferença explicada por conferências/importações/envios posteriores. */
  | 'esperado'
  /** Diferença sem explicação conhecida, ou dados marcados como comprometidos. */
  | 'falha'
  /** Ainda não há hash gravado nesta base. */
  | 'sem-registo'
  /** Não foi possível calcular o hash neste aparelho. */
  | 'indisponivel';

export interface ResultadoDaVerificacaoDeIntegridade {
  success: boolean;
  message: string;
  estado: EstadoDoAvisoDeIntegridade;
}

type TipoDeAviso = 'success' | 'error' | 'info' | 'warning';

const AVISOS: Record<EstadoDoAvisoDeIntegridade, { titulo: string; tipo: TipoDeAviso }> = {
  confere: { titulo: 'Integridade Confirmada', tipo: 'success' },
  esperado: { titulo: 'Diferença Esperada', tipo: 'warning' },
  falha: { titulo: 'Falha de Integridade', tipo: 'error' },
  'sem-registo': { titulo: 'Sem Checksum Gravado', tipo: 'info' },
  indisponivel: { titulo: 'Verificação Indisponível', tipo: 'info' }
};

/**
 * Título e tom do modal. Um resultado sem `estado` (chamador antigo) cai em
 * `confere`/`falha` pelo `success`, como antes.
 */
export const avisoDaVerificacaoDeIntegridade = (resultado: {
  success: boolean;
  estado?: EstadoDoAvisoDeIntegridade;
}): { titulo: string; tipo: TipoDeAviso } => {
  const estado = resultado.estado ?? (resultado.success ? 'confere' : 'falha');
  return AVISOS[estado] ?? AVISOS.falha;
};
