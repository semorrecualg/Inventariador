// ============================================================================
// resultadoEnvioManual.test.ts — «Sincronizar Agora» dizia «feito» e a fila
// ficava igual. A mensagem passa a sair do resultado real da fila: quantos
// subiram e, quando nenhum sobe, o motivo.
// ============================================================================
import { describe, it, expect } from 'vitest';
import { feedbackDoEnvioManual } from '../utils/resultadoEnvioManual';

describe('mensagem do envio manual', () => {
  it('com ativos enviados, diz quantos subiram', () => {
    const f = feedbackDoEnvioManual({ success: true, processedCount: 12 }, 0);
    expect(f.type).toBe('success');
    expect(f.message).toContain('12 ativo(s) subiram');
    expect(f.message).toContain('Nada ficou pendente');
  });

  it('com envio parcial, separa aceites de recusados', () => {
    const f = feedbackDoEnvioManual({ success: false, processedCount: 3, failedCount: 2, error: 'RLS' }, 2);
    expect(f.type).toBe('warning');
    expect(f.message).toContain('3 ativo(s) subiram');
    expect(f.message).toContain('2 foram recusados');
  });

  it('sem subir nada, mostra o motivo do portão em vez de «feito»', () => {
    const f = feedbackDoEnvioManual(
      { success: true, processedCount: 0, error: 'Base Local ativa: o envio para a Base Oficial está suspenso até o modo ser trocado.' },
      3621
    );
    expect(f.type).toBe('error');
    expect(f.message).toContain('Base Local ativa');
    expect(f.message).toContain('3621 ativo(s) continuam guardados');
  });

  it('fila em recuo explica a espera', () => {
    const f = feedbackDoEnvioManual(
      { success: true, processedCount: 0, error: '20 pendente(s) em recuo: a nuvem recusou o último envio e o ciclo volta a tentar no prazo.' },
      20
    );
    expect(f.type).toBe('error');
    expect(f.message).toContain('em recuo');
  });

  it('com um ciclo em curso, diz que o envio já está a decorrer', () => {
    const f = feedbackDoEnvioManual({ success: true, processedCount: 0, emCurso: true }, 3);
    expect(f.type).toBe('warning');
    expect(f.title).toBe('Envio em curso');
    expect(f.message).toContain('já está a decorrer');
    expect(f.message).toContain('3 ativo(s) pendentes sobem');
  });

  it('nada pendente é sucesso, não falha', () => {
    const f = feedbackDoEnvioManual({ success: true, processedCount: 0 }, 0);
    expect(f.type).toBe('success');
  });
});
