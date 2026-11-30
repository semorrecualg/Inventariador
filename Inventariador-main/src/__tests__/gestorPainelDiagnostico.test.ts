// ============================================================================
// gestorPainelDiagnostico.test.ts — A1b está no Gestor de Base, não à deriva.
//
// O painel só serve se estiver no ecrã onde o SRE já diagnostica (Gestor de
// Base). Montar `DatabaseManagerScreen` inteiro no teste arrastaria sqlite,
// Capacitor e a nuvem; o que aqui se prova é a ligação, no estilo de
// `voltarGestorBase.test.ts`.
// ============================================================================
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const srcRoot = fileURLToPath(new URL('..', import.meta.url));
const fonte = (rel: string): string => readFileSync(join(srcRoot, rel), 'utf8');

describe('o Gestor de Base mostra o diagnóstico de leitura do Scanner', () => {
  it('importa e renderiza o painel', () => {
    const gestor = fonte('screens/DatabaseManagerScreen.tsx');

    expect(gestor).toContain("from '../components/ScanDiagnosticsPanel'");
    expect(gestor).toContain('<ScanDiagnosticsPanel />');
  });

  it('o painel lê o ring e não guarda cópia própria do histórico', () => {
    const painel = fonte('components/ScanDiagnosticsPanel.tsx');

    expect(painel).toContain('recentScanAttempts');
    expect(painel).toContain('summarizeScanAttempts');
    expect(painel).toContain('resetScanDiagnostics');
    expect(painel, 'o painel passou a persistir o diagnóstico').not.toContain('localStorage');
    expect(painel).not.toContain('sessionStorage');
  });
});
