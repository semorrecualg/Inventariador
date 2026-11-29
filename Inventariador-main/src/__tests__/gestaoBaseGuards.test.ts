import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UserRole } from '../types';
import {
  canAdministrarBase,
  canOpenFiliais,
  canOpenGestaoManutencao,
  canOpenGestorBase,
  canOpenHistoricoCargas,
  canOpenLicencas,
  canSeeAssinaturaHub,
  canSeeAuditoria,
  canSeeConciliacaoHub,
  canSeeGestaoDaBaseOverlay,
  canSeeLiberacaoUnidade,
  canSeeMapaCalorHub,
  canSeeSeccaoBase,
  isAuditorSomenteCampo,
  type GestaoBaseUser
} from '../utils/gestaoBaseGuards';

/**
 * Regra única da GESTÃO DA BASE (`src/utils/gestaoBaseGuards.ts`).
 *
 * Trava a matriz sem reimplementar as primitivas: cada guarda tem de se
 * comportar como a combinação documentada, para ADMIN/MASTER/AUDITOR/USER,
 * para as divergências intencionais (DEMO sem Gestor, super-admin sem
 * Gestão e Manutenção) e para utilizador nulo.
 */
describe('GESTÃO DA BASE — regra única de guardas', () => {
  beforeEach(() => {
    vi.stubEnv('VITE_ADMIN_EMAIL', 'semorr@gmail.com');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  const ADMIN: GestaoBaseUser = { role: UserRole.ADMIN, email: 'admin@cliente.com' };
  const MASTER: GestaoBaseUser = { role: UserRole.MASTER, email: 'master@cliente.com' };
  const AUDITOR: GestaoBaseUser = { role: UserRole.AUDITOR, email: 'auditor@empresa.com' };
  const OPERADOR: GestaoBaseUser = { role: UserRole.USER, email: 'operador@empresa.com' };
  const DEMO: GestaoBaseUser = { role: UserRole.DEMO, email: 'demo@empresa.com' };
  const SUPER_SEM_ADMIN: GestaoBaseUser = { role: UserRole.USER, email: 'sre@empresa.com', isSuperAdmin: true };

  it('ADMIN/MASTER vêem tudo (Base + Auditoria + hub)', () => {
    for (const user of [ADMIN, MASTER]) {
      expect(canSeeGestaoDaBaseOverlay(user)).toBe(true);
      expect(canSeeSeccaoBase(user)).toBe(true);
      expect(canOpenGestaoManutencao(user)).toBe(true);
      expect(canOpenGestorBase(user)).toBe(true);
      expect(canOpenFiliais(user)).toBe(true);
      expect(canOpenHistoricoCargas(user)).toBe(true);
      expect(canOpenLicencas(user)).toBe(true);
      expect(canSeeAuditoria(user)).toBe(true);
      expect(canSeeMapaCalorHub(user)).toBe(true);
      expect(canSeeConciliacaoHub(user)).toBe(true);
      expect(canSeeAssinaturaHub(user)).toBe(true);
      expect(canAdministrarBase(user)).toBe(true);
      expect(isAuditorSomenteCampo(user)).toBe(false);
      expect(canSeeLiberacaoUnidade(user)).toBe(true);
    }
  });

  it('AUDITOR vê o overlay e a auditoria, mas nenhuma porta da secção Base', () => {
    expect(canSeeGestaoDaBaseOverlay(AUDITOR)).toBe(true);
    expect(canSeeSeccaoBase(AUDITOR)).toBe(false);
    expect(canOpenGestaoManutencao(AUDITOR)).toBe(false);
    expect(canOpenGestorBase(AUDITOR)).toBe(false);
    expect(canOpenFiliais(AUDITOR)).toBe(false);
    expect(canOpenHistoricoCargas(AUDITOR)).toBe(false);
    expect(canOpenLicencas(AUDITOR)).toBe(false);
    expect(canSeeAuditoria(AUDITOR)).toBe(true);
    expect(canSeeMapaCalorHub(AUDITOR)).toBe(true);
    expect(canSeeConciliacaoHub(AUDITOR)).toBe(true);
    expect(canSeeAssinaturaHub(AUDITOR)).toBe(true);
    expect(canAdministrarBase(AUDITOR)).toBe(false);
    expect(isAuditorSomenteCampo(AUDITOR)).toBe(true);
    expect(canSeeLiberacaoUnidade(AUDITOR)).toBe(true);
  });

  it('OPERADOR não vê overlay, Base, auditoria nem hub', () => {
    expect(canSeeGestaoDaBaseOverlay(OPERADOR)).toBe(false);
    expect(canSeeSeccaoBase(OPERADOR)).toBe(false);
    expect(canOpenGestaoManutencao(OPERADOR)).toBe(false);
    expect(canOpenGestorBase(OPERADOR)).toBe(false);
    expect(canOpenFiliais(OPERADOR)).toBe(false);
    expect(canOpenHistoricoCargas(OPERADOR)).toBe(false);
    expect(canOpenLicencas(OPERADOR)).toBe(false);
    expect(canSeeAuditoria(OPERADOR)).toBe(false);
    expect(canSeeMapaCalorHub(OPERADOR)).toBe(false);
    expect(canSeeConciliacaoHub(OPERADOR)).toBe(false);
    expect(canSeeAssinaturaHub(OPERADOR)).toBe(false);
    expect(canAdministrarBase(OPERADOR)).toBe(false);
    expect(isAuditorSomenteCampo(OPERADOR)).toBe(false);
    expect(canSeeLiberacaoUnidade(OPERADOR)).toBe(false);
  });

  it('DEMO é admin mas NÃO abre o Gestor (divergência intencional)', () => {
    expect(canOpenGestaoManutencao(DEMO)).toBe(true);
    expect(canOpenFiliais(DEMO)).toBe(true);
    expect(canOpenGestorBase(DEMO)).toBe(false);
    expect(canOpenHistoricoCargas(DEMO)).toBe(false);
    expect(canOpenLicencas(DEMO)).toBe(false);
    expect(canAdministrarBase(DEMO)).toBe(false);
  });

  it('super-admin sem papel admin abre o Gestor mas não a Gestão e Manutenção', () => {
    expect(canOpenGestorBase(SUPER_SEM_ADMIN)).toBe(true);
    expect(canSeeSeccaoBase(SUPER_SEM_ADMIN)).toBe(true);
    expect(canOpenGestaoManutencao(SUPER_SEM_ADMIN)).toBe(false);
    expect(canOpenFiliais(SUPER_SEM_ADMIN)).toBe(false);
    expect(canAdministrarBase(SUPER_SEM_ADMIN)).toBe(true);
  });

  it('utilizador nulo não vê nada', () => {
    for (const user of [null, undefined]) {
      expect(canSeeGestaoDaBaseOverlay(user)).toBe(false);
      expect(canSeeSeccaoBase(user)).toBe(false);
      expect(canOpenGestaoManutencao(user)).toBe(false);
      expect(canOpenGestorBase(user)).toBe(false);
      expect(canOpenFiliais(user)).toBe(false);
      expect(canOpenHistoricoCargas(user)).toBe(false);
      expect(canOpenLicencas(user)).toBe(false);
      expect(canSeeAuditoria(user)).toBe(false);
      expect(canSeeMapaCalorHub(user)).toBe(false);
      expect(canSeeConciliacaoHub(user)).toBe(false);
      expect(canSeeAssinaturaHub(user)).toBe(false);
      expect(canAdministrarBase(user)).toBe(false);
      expect(isAuditorSomenteCampo(user)).toBe(false);
      expect(canSeeLiberacaoUnidade(user)).toBe(false);
    }
  });

  it('o MAPA vive onde a auditoria vive (hub): mesma visibilidade', () => {
    for (const user of [ADMIN, MASTER, AUDITOR, OPERADOR, DEMO, SUPER_SEM_ADMIN, null, undefined]) {
      expect(canSeeMapaCalorHub(user)).toBe(canSeeAuditoria(user));
      expect(canSeeConciliacaoHub(user)).toBe(canSeeAuditoria(user));
      expect(canSeeAssinaturaHub(user)).toBe(canSeeAuditoria(user));
    }
  });

  it('aliases do contrato equivalem às portas (sem regra paralela)', () => {
    for (const user of [ADMIN, MASTER, AUDITOR, OPERADOR, DEMO, SUPER_SEM_ADMIN, null, undefined]) {
      expect(canAdministrarBase(user)).toBe(canOpenGestorBase(user));
    }
  });
});
