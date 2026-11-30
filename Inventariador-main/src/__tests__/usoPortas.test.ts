// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UserRole } from '../types';
import {
  CHAVE_USO_PORTAS,
  TETO_USO_PORTAS,
  contarUsoPortas,
  eventoDeAbertura,
  lerUsoPortas,
  limparUsoPortas,
  perfilDeUso,
  registarAbertura,
  type UtilizadorUso
} from '../utils/usoPortas';

/**
 * Item 3 da agenda — telemetria mínima de uso (`open:{destino}:{perfil}`).
 * Anónima (só a categoria do perfil, nunca email/id), local (sem rede) e
 * incapaz de bloquear a navegação.
 */
describe('Telemetria mínima de uso das portas', () => {
  beforeEach(() => {
    vi.stubEnv('VITE_ADMIN_EMAIL', 'semorr@gmail.com');
    limparUsoPortas();
  });

  afterEach(() => {
    limparUsoPortas();
    vi.unstubAllEnvs();
  });

  const ADMIN: UtilizadorUso = { role: UserRole.ADMIN, email: 'admin@cliente.com' };
  const AUDITOR: UtilizadorUso = { role: UserRole.AUDITOR, email: 'auditor@empresa.com' };
  const OPERADOR: UtilizadorUso = { role: UserRole.USER, email: 'operador@empresa.com' };
  const DEMO: UtilizadorUso = { role: UserRole.DEMO, email: 'demo@empresa.com' };

  it('o perfil é só a categoria: admin, auditor ou operador', () => {
    expect(perfilDeUso(ADMIN)).toBe('admin');
    expect(perfilDeUso(DEMO)).toBe('admin');
    expect(perfilDeUso(AUDITOR)).toBe('auditor');
    expect(perfilDeUso(OPERADOR)).toBe('operador');
    expect(perfilDeUso(null)).toBe('operador');
    expect(perfilDeUso(undefined)).toBe('operador');
  });

  it('o evento tem o formato open:{destino}:{perfil}', () => {
    expect(eventoDeAbertura('DATABASE_MANAGER', ADMIN)).toBe('open:DATABASE_MANAGER:admin');
    expect(eventoDeAbertura('ASSET_MAP', AUDITOR)).toBe('open:ASSET_MAP:auditor');
    expect(eventoDeAbertura('LABELING', OPERADOR)).toBe('open:LABELING:operador');
  });

  it('regista no log local sem PII e conta por evento', () => {
    registarAbertura('DATABASE_MANAGER', ADMIN);
    registarAbertura('DATABASE_MANAGER', ADMIN);
    registarAbertura('ASSET_MAP', AUDITOR);

    expect(contarUsoPortas()).toEqual({
      'open:DATABASE_MANAGER:admin': 2,
      'open:ASSET_MAP:auditor': 1
    });

    const cru = localStorage.getItem(CHAVE_USO_PORTAS) ?? '';
    expect(cru).not.toContain('admin@cliente.com');
    expect(cru).not.toContain('auditor@empresa.com');
    for (const { e, t } of lerUsoPortas()) {
      expect(typeof e).toBe('string');
      expect(typeof t).toBe('number');
    }
  });

  it('o anel não passa do teto: o mais antigo sai', () => {
    for (let i = 0; i < TETO_USO_PORTAS + 50; i++) {
      registarAbertura('CONSULTATION', OPERADOR);
    }
    const eventos = lerUsoPortas();
    expect(eventos).toHaveLength(TETO_USO_PORTAS);
    expect(contarUsoPortas()).toEqual({
      'open:CONSULTATION:operador': TETO_USO_PORTAS
    });
  });

  it('falha de escrita nunca rebenta: a navegação segue sempre', () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota cheia');
    });
    expect(() => registarAbertura('SIGNATURE', ADMIN)).not.toThrow();
    setItem.mockRestore();
  });
});
