// ============================================================================
// flushCloudQueueSessao.test.ts — a fila da nuvem pára e pede entrada.
//
// `flushCloudQueue` (App.tsx) enviava o lote com `syncAssetsToCloudAndMark`.
// Sem sessão da nuvem esse envio lança `SessaoNuvemAusenteError`, e a fila
// caía no ramo genérico: devolvia tudo à fila e voltava a tentar a cada 5 s,
// para sempre. Cada repetição repetia o aviso e a fila nunca sossegava.
//
// Agora o erro de sessão tem ramo próprio: marca a fila como parada, guarda os
// pendentes e não agenda nova tentativa. A fila retoma quando o sinal de
// «sessão ausente» volta a falso (entrada nova).
// ============================================================================
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const raiz = process.cwd();
const app = readFileSync(join(raiz, 'src', 'App.tsx'), 'utf8');

/** Corpo de `flushCloudQueue`, de `useCallback` até às dependências. */
const corpoDoFlush = (): string => {
  const inicio = app.indexOf('const flushCloudQueue = useCallback(async () => {');
  const fim = app.indexOf(
    '}, [databaseMode, user?.tenantid, scheduleCloudFlush]);',
    inicio
  );
  expect(inicio).toBeGreaterThan(-1);
  expect(fim).toBeGreaterThan(inicio);
  return app.slice(inicio, fim);
};

describe('flushCloudQueue — sessão ausente para a fila', () => {
  it('tem ramo próprio para a sessão ausente', () => {
    const corpo = corpoDoFlush();
    expect(corpo).toContain('err instanceof SessaoNuvemAusenteError');
  });

  it('o ramo de sessão ausente vem antes do recuo genérico de 5 s', () => {
    const corpo = corpoDoFlush();
    const semSessao = corpo.indexOf('err instanceof SessaoNuvemAusenteError');
    const recuo = corpo.indexOf('scheduleCloudFlush(5000)');
    expect(semSessao).toBeGreaterThan(-1);
    expect(recuo).toBeGreaterThan(semSessao);
  });

  it('o ramo de sessão ausente guarda os pendentes e NÃO agenda nova tentativa', () => {
    const corpo = corpoDoFlush();
    const inicio = corpo.indexOf('if (err instanceof SessaoNuvemAusenteError) {');
    const fim = corpo.indexOf('logger.warn(\'>>> [Sync Queue] Lote não enviado', inicio);
    expect(inicio).toBeGreaterThan(-1);
    expect(fim).toBeGreaterThan(inicio);
    const ramo = corpo.slice(inicio, fim);

    // A fila pára de verdade: marca o bloqueio e sai sem temporizador.
    expect(ramo).toContain('cloudSessionBlockedRef.current = true;');
    expect(ramo).toContain('return;');
    expect(ramo).not.toContain('scheduleCloudFlush(');
    // O pendente foi devolvido à fila antes do ramo (catch comum).
    expect(corpo.slice(0, inicio)).toContain(
      'pending.forEach(a => cloudQueueRef.current.set(String(a.id), a));'
    );
  });

  it('o agendador respeita a fila parada por falta de sessão', () => {
    const inicio = app.indexOf('const scheduleCloudFlush = useCallback(');
    const fim = app.indexOf('}, []);', inicio);
    expect(inicio).toBeGreaterThan(-1);
    expect(fim).toBeGreaterThan(inicio);
    const corpo = app.slice(inicio, fim);
    expect(corpo).toContain('if (cloudSessionBlockedRef.current) return;');
  });

  it('a fila retoma quando o sinal de sessão ausente volta a falso', () => {
    expect(app).toContain('const sessaoNuvemAusente = useSyncStore((estado) => estado.sessaoNuvemAusente);');
    expect(app).toContain('if (sessaoNuvemAusente) return;');
    expect(app).toContain('cloudSessionBlockedRef.current = false;');
    expect(app).toContain("'>>> [Sync Queue] Sessão da nuvem presente: fila retomada.'");
  });
});
