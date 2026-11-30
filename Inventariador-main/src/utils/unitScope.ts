// ============================================================================
// unitScope — escopo de unidades do perfil (regra ÚNICA)
// ----------------------------------------------------------------------------
// O perfil de auditoria pode ser contratado para uma ou várias filiais. Essa
// lista é o escopo dele: o que ele vê e o que ele pode abrir.
//
// Regra de produto: nuvem e BASE LOCAL têm de se comportar IGUAL. Antes esta
// checagem existia apenas no modo nuvem (`fullCompaniesWithStatus`) e o modo
// local listava todas as filiais da base, entregando ao auditor unidades que
// não são dele. Este módulo centraliza a decisão para os dois modos.
//
// Somente leitura: não altera perfil, não cria vínculo.
// ============================================================================

import { normalizeKey } from './schema';
import { canonicalRole } from './roles';

export interface UnitScopeUser {
  role?: string | null;
  isAdmin?: boolean;
  is_admin?: boolean;
  units?: string[] | null;
  unitid?: string | null;
  filial?: string | null;
  tenantid?: string | null;
  email?: string | null;
}

/** Perfis sujeitos ao escopo de unidades. Admin/Master operam o contrato inteiro. */
const AUDITOR_ROLES = new Set(['AUDITOR']);

export function isAuditorScope(user: UnitScopeUser | null | undefined): boolean {
  return AUDITOR_ROLES.has(canonicalRole(user?.role));
}

/**
 * Chaves normalizadas das unidades autorizadas ao perfil.
 *
 * Só `user.units`: o `tenantid` é o CONTRATO, não uma unidade. Um perfil sem
 * unidades não ganha uma chave artificial com o nome do contrato — a trava
 * dele é decidida em `isUnitInScope` e nunca casa com uma filial.
 * Lista vazia = nenhuma unidade declarada.
 */
export function getUnitScopeKeys(user: UnitScopeUser | null | undefined): string[] {
  if (!isAuditorScope(user)) return [];
  const listed = Array.isArray(user?.units) ? user.units : [];
  return Array.from(new Set(listed.map((u) => normalizeKey(u)).filter(Boolean)));
}

/**
 * A filial está dentro do escopo do perfil? Vale igual na nuvem e na base local.
 * - perfil não-auditor → sempre liberado;
 * - auditor sem unidade declarada e sem contrato → sem trava explícita, liberado;
 * - auditor sem unidades mas preso a um contrato → nenhuma filial autorizada;
 * - auditor com unidades → somente as unidades dele.
 */
export function isUnitInScope(
  user: UnitScopeUser | null | undefined,
  filial: string | null | undefined,
  tenantid?: string | null
): boolean {
  if (!isAuditorScope(user)) return true;
  const keys = getUnitScopeKeys(user);
  if (keys.length > 0) return keys.includes(normalizeKey(filial));
  // O contrato não é uma unidade: mesmo uma filial chamada como o contrato
  // não liberta o perfil. Sem contrato no perfil, não há trava explícita.
  return !String(tenantid || '').trim();
}
