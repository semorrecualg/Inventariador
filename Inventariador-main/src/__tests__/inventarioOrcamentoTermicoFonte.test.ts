// ============================================================================
// inventarioOrcamentoTermicoFonte.test.ts — captura 7a: a ligação, não a conta.
//
// A conta do orçamento térmico prova-se em `thermalBudget.test.ts`; a regra com
// os três sinais, em `inventarioOrcamentoTermico.test.tsx` (palco mínimo com o
// `useThermalBudget`). O que falta — e nenhum teste de unidade alcança sem
// montar a app inteira — é a costura: que o `Inventory` alimenta o hook com a
// temperatura do poller, o leitor aberto e o standby, e que «Limpar» no painel
// usa o mesmo reset da sessão em vez de um reset só seu.
//
// Gate de fonte, no estilo de `inventarioSessaoDiagnostico.test.ts`.
// ============================================================================
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const srcRoot = fileURLToPath(new URL('..', import.meta.url));
const fonte = (rel: string): string => readFileSync(join(srcRoot, rel), 'utf8');
const semComentarios = (s: string): string =>
  s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');

describe('o relógio térmico está ligado ao Inventory', () => {
  it('o hook recebe a temperatura do poller, o leitor aberto e a pausa desligada', () => {
    const inventario = semComentarios(fonte('components/Inventory.tsx'));

    expect(inventario).toContain('useThermalBudget({');
    expect(inventario, 'a temperatura deixou de ser a do poller').toMatch(
      /tempC:\s*deviceMetrics\.temp/
    );
    expect(inventario, 'o relógio deixou de seguir o leitor aberto').toMatch(
      /scannerOpen:\s*isScannerOpen/
    );
    expect(
      inventario,
      'o standby automático de 30 s voltou a existir sem sinal no relógio'
    ).toMatch(/paused:\s*false/);
  });

  it('não há um segundo caminho para o relógio dentro do Inventory', () => {
    const inventario = semComentarios(fonte('components/Inventory.tsx'));

    expect(inventario).not.toContain('recordThermalBlock(');
    expect(inventario).not.toContain('startThermalClock(');
    expect(inventario).not.toContain('pauseThermalClock(');
  });

  it('o reset da sessão repõe o orçamento térmico, e o painel usa esse reset', () => {
    const diagnostico = semComentarios(fonte('utils/scanDiagnostics.ts'));
    const painel = semComentarios(fonte('components/ScanDiagnosticsPanel.tsx'));

    // O reset da sessão (que o Inventory chama no arranque) também limpa o anel.
    expect(diagnostico).toMatch(/resetScanDiagnostics[\s\S]*?resetThermalBudget\(\)/);
    // E «Limpar» passa por ele: um reset, não dois.
    expect(painel).toContain('resetScanDiagnostics()');
    expect(painel, 'o painel voltou a ter o seu próprio reset térmico').not.toContain(
      'resetThermalBudget'
    );
  });
});
