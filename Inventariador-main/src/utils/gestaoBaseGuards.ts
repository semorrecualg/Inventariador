import { canAccessDatabaseManager } from './authUtils';
import { isAdminUser, isAuditorUser } from '../services/rbacService';
import { isFieldAuditorRole } from './roles';
import type { UserRole } from '../types';

/**
 * GESTÃO DA BASE — regra única de guardas (fonte única de decisão).
 *
 * Matriz (quem vê o quê; nada aqui altera comportamento — só centraliza):
 *
 * | Porta                                   | Regra                          |
 * |-----------------------------------------|--------------------------------|
 * | Overlay GESTÃO DA BASE (abrir)          | `isAdmin` OU `isAuditor`        |
 * | Secção «Base» (cabeçalho + portas)      | `isAdmin` OU `canAccessGestor`   |
 * | Gestão e Manutenção                     | `isAdmin`                      |
 * | ABRIR O GESTOR DE BASE (porta direta)   | `canAccessGestor`              |
 * | Filiais                                 | `isAdmin`                      |
 * | Histórico de Cargas                     | `canAccessGestor`              |
 * | Licenças                                | `canAccessGestor`              |
 * | Secção «Auditoria e rastreio» + Auditoria| `isAuditor`                   |
 * | Hub: CONCILIAÇÃO / MAPA / ASSINATURA    | `isAuditor`                    |
 * | Contrato: ver liberação da unidade      | `isAuditorSóCampo` OU `isAdmin`  |
 * | Contrato: administrar (filiais da base) | `canAccessGestor`              |
 *
 * Onde:
 * - `isAdmin` = `isAdminUser` (Trilha A: ADMIN/MASTER/DEMO/MOBILE_SINGLE +
 *   flags `is_admin`/`isAdmin` + email do proprietário).
 * - `isAuditor` = `isAuditorUser` (Trilha B + A: AUDITOR + tudo do `isAdmin`).
 * - `canAccessGestor` = `canAccessDatabaseManager` (só Trilha A estrita:
 *   `isSuperAdmin` OU papel ADMIN/MASTER OU email `VITE_ADMIN_EMAIL`).
 * - `isAuditorSóCampo` = papel AUDITOR de campo SEM acesso ao Gestor.
 *
 * Divergências intencionais (travadas por teste, não "bugs"):
 * - DEMO/MOBILE_SINGLE são `isAdmin` mas NÃO têm `canAccessGestor` (vêem
 *   Gestão e Manutenção/Filiais, mas não o Gestor/Histórico/Licenças).
 * - `isSuperAdmin` com email comum TEM `canAccessGestor` mas NÃO é `isAdmin`
 *   (vê a secção Base e o Gestor, mas não Gestão e Manutenção/Filiais).
 *
 * Para mudar quem vê uma porta: editar ESTE ficheiro (e o teste
 * `src/__tests__/gestaoBaseGuards.test.ts`), nunca os componentes.
 */
export interface GestaoBaseUser {
  role?: UserRole;
  email?: string;
  is_admin?: boolean;
  isAdmin?: boolean;
  isSuperAdmin?: boolean;
}

/** Overlay GESTÃO DA BASE: abre para admin ou auditor. */
export const canSeeGestaoDaBaseOverlay = (user: GestaoBaseUser | null | undefined): boolean =>
  isAdminUser(user) || isAuditorUser(user);

/** Secção «Base»: cabeçalho e portas do Gestor/Histórico/Licenças. */
export const canSeeSeccaoBase = (user: GestaoBaseUser | null | undefined): boolean =>
  isAdminUser(user) || canAccessDatabaseManager(user);

/** Gestão e Manutenção (configuração e ações do utilizador). */
export const canOpenGestaoManutencao = (user: GestaoBaseUser | null | undefined): boolean =>
  isAdminUser(user);

/** ABRIR O GESTOR DE BASE — porta direta da secção Base. */
export const canOpenGestorBase = (user: GestaoBaseUser | null | undefined): boolean =>
  canAccessDatabaseManager(user);

/** Filiais (configurador e sincronizador de unidades). */
export const canOpenFiliais = (user: GestaoBaseUser | null | undefined): boolean =>
  isAdminUser(user);

/** Histórico de Cargas (IMPORT/SYNC por contrato). */
export const canOpenHistoricoCargas = (user: GestaoBaseUser | null | undefined): boolean =>
  canAccessDatabaseManager(user);

/** Licenças (provisionar novo cliente). */
export const canOpenLicencas = (user: GestaoBaseUser | null | undefined): boolean =>
  canAccessDatabaseManager(user);

/** Secção «Auditoria e rastreio» e botão Auditoria. */
export const canSeeAuditoria = (user: GestaoBaseUser | null | undefined): boolean =>
  isAuditorUser(user);

/** Hub AUDITORIA INTELIGENTE: CONCILIAÇÃO POR CONTAS. */
export const canSeeConciliacaoHub = (user: GestaoBaseUser | null | undefined): boolean =>
  isAuditorUser(user);

/** Hub AUDITORIA INTELIGENTE: MAPA DE CALOR (só no hub, nunca na Base). */
export const canSeeMapaCalorHub = (user: GestaoBaseUser | null | undefined): boolean =>
  isAuditorUser(user);

/** Hub AUDITORIA INTELIGENTE: ASSINATURA DIGITAL. */
export const canSeeAssinaturaHub = (user: GestaoBaseUser | null | undefined): boolean =>
  isAuditorUser(user);

/** Contrato: auditor de campo sem Gestor (vê a liberação como trava). */
export const isAuditorSomenteCampo = (user: GestaoBaseUser | null | undefined): boolean =>
  isFieldAuditorRole(user?.role) && !canAccessDatabaseManager(user);

/** Contrato: ver o estado de liberação da unidade (âncora + campanha). */
export const canSeeLiberacaoUnidade = (user: GestaoBaseUser | null | undefined): boolean =>
  isAuditorSomenteCampo(user) || isAdminUser(user);

/** Contrato: administrar (filiais da base, saída para o Gestor sem contrato). */
export const canAdministrarBase = (user: GestaoBaseUser | null | undefined): boolean =>
  canAccessDatabaseManager(user);
