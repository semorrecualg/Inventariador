import { logger } from './logger';
import { isAdminUser, isAuditorUser } from '../services/rbacService';
import type { User } from '../types';

/**
 * Item 3 da agenda — telemetria mínima de uso das portas.
 *
 * Decisão de onde fica: LOG LOCAL (sem tabela na nuvem).
 * - `localStorage['gbr_uso_portas_v1']`: anel dos últimos 1000 eventos
 *   `{ e: 'open:{destino}:{perfil}', t: <epoch ms> }` + linha `[SRE_USO]`
 *   no logger. Sem rede, sem email, sem id — o perfil é só a categoria
 *   (`admin`|`auditor`|`operador`), por isso responde "quem abre o quê"
 *   sem identificar quem.
 * - Leitura: `contarUsoPortas()` (ex.: na consola/SRE ou numa futura porta
 *   do Gestor). Daqui a 2-4 semanas, as portas com contagem ~0 são as
 *   candidatas a cortar — só depois, nunca antes.
 *
 * Regras: chamar `registarAbertura` nos handlers existentes ANTES da
 * navegação, sem alterar destinos, guardas nem ordem. Nunca bloquear a
 * navegação: falha de escrita é silenciada.
 */
export type DestinoUso =
  | 'ADDRESS_SELECTION'
  | 'CONSULTATION'
  | 'LABELING'
  | 'ACCOUNT_RECONCILIATION'
  | 'ASSET_MAP'
  | 'SIGNATURE'
  | 'GESTAO_MANUTENCAO'
  | 'DATABASE_MANAGER'
  | 'UNIT_CONFIGURATOR'
  | 'LOAD_HISTORY'
  | 'LICENSE_PROVISIONING'
  | 'AUDITORIA'
  | 'FIELD_CONFIGURATOR'
  | 'QR_CODE_CONFIGURATOR'
  | 'USER_MANAGEMENT'
  | 'NOVO_USUARIO';

export type PerfilUso = 'admin' | 'auditor' | 'operador';

export type UtilizadorUso = Pick<
  Partial<User>,
  'role' | 'email' | 'is_admin' | 'isAdmin'
> | null | undefined;

export const CHAVE_USO_PORTAS = 'gbr_uso_portas_v1';
export const TETO_USO_PORTAS = 1000;

export interface EventoUso {
  e: string;
  t: number;
}

/** Categoria anónima do perfil: admin (inclui DEMO), auditor, resto. */
export const perfilDeUso = (user: UtilizadorUso): PerfilUso => {
  if (isAdminUser(user)) return 'admin';
  if (isAuditorUser(user)) return 'auditor';
  return 'operador';
};

/** `open:{destino}:{perfil}` — o único formato de evento. */
export const eventoDeAbertura = (destino: DestinoUso, user: UtilizadorUso): string =>
  `open:${destino}:${perfilDeUso(user)}`;

export const lerUsoPortas = (): EventoUso[] => {
  try {
    const cru = localStorage.getItem(CHAVE_USO_PORTAS);
    if (!cru) return [];
    const lista = JSON.parse(cru) as unknown;
    if (!Array.isArray(lista)) return [];
    return lista.filter(
      (item): item is EventoUso =>
        typeof item === 'object' &&
        item !== null &&
        typeof (item as EventoUso).e === 'string' &&
        typeof (item as EventoUso).t === 'number'
    );
  } catch {
    return [];
  }
};

/** Contagem por evento (`open:{destino}:{perfil}` → aberturas). */
export const contarUsoPortas = (): Record<string, number> => {
  const contagem: Record<string, number> = {};
  for (const { e } of lerUsoPortas()) {
    contagem[e] = (contagem[e] ?? 0) + 1;
  }
  return contagem;
};

/** Só para testes/limpeza de privacidade. */
export const limparUsoPortas = (): void => {
  try {
    localStorage.removeItem(CHAVE_USO_PORTAS);
  } catch {
    // silenciado de propósito: telemetria nunca bloqueia nada
  }
};

/**
 * Regista UMA abertura no log local. Chamar nos handlers existentes antes
 * de navegar; não altera o destino nem devolve nada útil.
 */
export const registarAbertura = (destino: DestinoUso, user: UtilizadorUso): void => {
  const evento = eventoDeAbertura(destino, user);
  logger.info(`[SRE_USO] ${evento}`);
  try {
    const anteriores = lerUsoPortas();
    anteriores.push({ e: evento, t: Date.now() });
    const cauda = anteriores.slice(-TETO_USO_PORTAS);
    localStorage.setItem(CHAVE_USO_PORTAS, JSON.stringify(cauda));
  } catch {
    // silenciado de propósito: telemetria nunca bloqueia a navegação
  }
};
