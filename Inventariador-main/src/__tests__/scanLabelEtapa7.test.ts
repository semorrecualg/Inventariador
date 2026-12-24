// scanLabelEtapa7.test.ts — etapa 7 da agenda do leitor: a deduplicação compara
// a etiqueta normalizada, não o texto cru, e o recurso a `displayValue` fica
// registado no diagnóstico.
import { describe, it, expect, beforeEach } from 'vitest';
import { isSameScanLabel, normalizeScanLabel } from '../utils/scanLabel';
import {
  formatMlKitDiagnostic,
  recordMlKitDiagnostic,
  resetMlKitDiagnostic
} from '../utils/mlkitScanner';

describe('normalizeScanLabel — a mesma etiqueta escrita de outra forma', () => {
  it('ignora espaços nas pontas e a mais dentro do texto', () => {
    expect(normalizeScanLabel('  PAT-001234  ')).toBe('PAT-001234');
    expect(normalizeScanLabel('PAT 001234')).toBe('PAT 001234');
    expect(isSameScanLabel(' PAT-001234 ', 'PAT-001234')).toBe(true);
  });

  it('ignora maiúsculas e minúsculas', () => {
    expect(isSameScanLabel('pat-001234', 'PAT-001234')).toBe(true);
    expect(isSameScanLabel('QR/abc', 'qr/abc')).toBe(true);
  });

  it('etiquetas diferentes continuam diferentes', () => {
    expect(isSameScanLabel('PAT-001234', 'PAT-001235')).toBe(false);
    expect(isSameScanLabel('PAT 001234', 'PAT001234')).toBe(false);
  });
});

describe('diagnóstico do leitor nativo — displayValue como recurso', () => {
  beforeEach(() => resetMlKitDiagnostic());

  it('só mostra a contagem de displayValue quando ela existe', () => {
    recordMlKitDiagnostic({ ativo: true, leituras: 3 });
    expect(formatMlKitDiagnostic()).not.toContain('displayValue');

    recordMlKitDiagnostic({ displayValue: 2 });
    expect(formatMlKitDiagnostic()).toContain('displayValue 2');
  });
});
