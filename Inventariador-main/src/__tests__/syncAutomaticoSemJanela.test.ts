// ============================================================================
// syncAutomaticoSemJanela.test.ts — o envio automático não abre janela de erro
//
// O operador trabalha sem rede (avião, ou Wi-Fi sem internet). O envio que o
// app faz sozinho — no login, ao escolher contrato ou filial, ao avisar de uma
// carga nova — não pode tapar o ecrã com uma janela a cada passo: a falha
// fica no selo e no cartão de pendentes, e a base do aparelho continua a
// servir as telas. Só um envio pedido pelo operador («Enviar», «Sincronizar»)
// mostra a janela com o motivo.
// ============================================================================
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const app = (): string => readFileSync(join(process.cwd(), 'src', 'App.tsx'), 'utf8');

describe('envio automático sem janela de erro', () => {
  it('as janelas de falha do sync só abrem a pedido do operador', () => {
    const fonte = app();
    // Três desfechos de falha: tecto esgotado, canal em baixo, recusa da nuvem.
    const guardas = fonte.match(/if \(avisarSemRede\) \{/g) || [];
    expect(guardas.length).toBe(3);
  });

  it('os envios automáticos pedem o modo silencioso', () => {
    const fonte = app();
    const silenciosos = [
      // aviso de carga nova (admin) e confirmação do auditor
      'syncFromCloud(undefined, undefined, undefined, false, false)',
      // contrato escolhido e filial escolhida
      'syncFromCloud(newTenant, DatabaseMode.SUPABASE, newFilial || undefined, false, false)',
      'syncFromCloud(newTenant, DatabaseMode.SUPABASE, unitFilter, false, false)',
      // login automático (sessão restaurada) e login silencioso
      'syncFromCloud(loggedUser.tenantid, DatabaseMode.SUPABASE, unitFilter, false, false)',
      'syncFromCloud(defaultTenant, DatabaseMode.SUPABASE, unitFilter, false, false)'
    ];
    for (const chamada of silenciosos) {
      expect(fonte).toContain(chamada);
    }
  });

  it('o botão «Enviar» e a troca de base continuam a avisar', () => {
    const fonte = app();
    expect(fonte).toContain('onSync={() => { void syncFromCloud(); }}');
    expect(fonte).toContain('await syncFromCloud(undefined, mode);');
  });
});
