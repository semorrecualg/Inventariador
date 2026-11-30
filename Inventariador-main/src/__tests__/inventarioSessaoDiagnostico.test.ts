// ============================================================================
// inventarioSessaoDiagnostico.test.ts — A2: o ring nasce limpo em cada sessão.
//
// O diagnóstico de leitura (A3) é um ring em memória de 30 tentativas. Sem
// reset, um `noRegion` de ontem contamina a leitura de hoje — e a linha de
// estado do leitor (A1a) mostra ao operador um motivo que já não é do local
// onde está.
//
// O reset tem de acontecer no arranque da sessão de inventário (montagem do
// `Inventory`), NÃO no `Scanner`: o Scanner é remontado ao fechar/abrir a
// câmara dentro da mesma sessão, e aí o histórico do local tem de sobreviver.
//
// Gate de fonte, no estilo de `unidadeNaoEhTenant.test.ts`: o que se prova aqui
// é a ligação, que nenhum teste de unidade alcança sem montar a app inteira.
// ============================================================================
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const srcRoot = fileURLToPath(new URL('..', import.meta.url));
const fonte = (rel: string): string => readFileSync(join(srcRoot, rel), 'utf8');
const semComentarios = (s: string): string =>
  s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');

describe('a sessão de inventário começa com o diagnóstico limpo', () => {
  it('o Inventory importa e chama resetScanDiagnostics no arranque', () => {
    const inventario = semComentarios(fonte('components/Inventory.tsx'));

    expect(inventario).toContain('resetScanDiagnostics');
    expect(
      inventario,
      'o reset deixou de ser chamado no arranque da sessão de inventário'
    ).toMatch(/useEffect\(\s*\(\)\s*=>\s*\{[^}]*resetScanDiagnostics\(\)[^}]*\}\s*,\s*\[\s*\]\s*\)/);
  });

  it('o Scanner não limpa o ring: fechar e abrir a câmara é a mesma sessão', () => {
    const scanner = semComentarios(fonte('components/Scanner.tsx'));

    expect(scanner).not.toContain('resetScanDiagnostics');
  });

  it('o Scanner passa a ler o ring em vez de o guardar para os testes', () => {
    const scanner = semComentarios(fonte('components/Scanner.tsx'));

    expect(scanner).toContain('recentScanAttempts');
    expect(scanner).toContain('describeScanAttempt');
  });
});
