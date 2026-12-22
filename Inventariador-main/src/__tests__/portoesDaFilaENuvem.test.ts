// ============================================================================
// portoesDaFilaENuvem.test.ts — os dois portões de sessão da fila e da exclusão
// ============================================================================
// Dois buracos da varredura de sincronismo:
//
//  1. `flushCloudQueue` apanhava `SessaoNuvemAusenteError` no ramo genérico e
//     reagendava o lote a cada 5 s. Sem token, cada tentativa voltava a bater
//     na nuvem e a apanhar 42501, para sempre.
//  2. `permanentDeleteAsset` chamava `assets.delete()` sem portão de sessão: o
//     pedido chegava como `anon`, o Postgres recusava (42501), o ativo saía do
//     ecrã e continuava vivo na Base Oficial.
//
// O App monta meia aplicação (Dexie, Supabase, Router), por isso estes dois
// caminhos ficam presos por leitura do próprio código — o mesmo recurso usado
// por `pendentesRelatorio` e `erroNuvemPull`.
// ============================================================================
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const raiz = process.cwd();
const app = readFileSync(join(raiz, 'src', 'App.tsx'), 'utf8');

const semComentarios = (codigo: string): string =>
  codigo.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');

describe('fila da nuvem — sem sessão não há recuo de 5 s', () => {
  const codigo = semComentarios(app);
  const inicio = codigo.indexOf('const flushCloudQueue = useCallback(');
  const fim = codigo.indexOf(
    '}, [databaseMode, user?.tenantid, scheduleCloudFlush]);',
    inicio
  );
  const corpo = codigo.slice(inicio, fim);

  it('o lote é guardado na fila antes de decidir', () => {
    expect(inicio).toBeGreaterThan(-1);
    expect(fim).toBeGreaterThan(inicio);
    expect(corpo).toContain('pending.forEach(a => cloudQueueRef.current.set(String(a.id), a));');
  });

  it('`SessaoNuvemAusenteError` sai antes do reagendamento de 5 s', () => {
    const semSessao = corpo.indexOf('if (err instanceof SessaoNuvemAusenteError)');
    const recuo = corpo.indexOf('scheduleCloudFlush(5000)');
    expect(semSessao).toBeGreaterThan(-1);
    expect(recuo).toBeGreaterThan(semSessao);

    // Entre o portão e o recuo tem de estar um `return`: sem isso o lote
    // voltaria a bater na nuvem a cada 5 s sem token.
    const ramo = corpo.slice(semSessao, recuo);
    expect(ramo).toContain('return;');
  });
});

describe('exclusão permanente — portão de sessão antes do DELETE', () => {
  const codigo = semComentarios(app);
  const inicio = codigo.indexOf('const permanentDeleteAsset = useCallback(');
  const fim = codigo.indexOf('const deleteAsset = useCallback(', inicio);
  const corpo = codigo.slice(inicio, fim);

  it('confirma a sessão da nuvem antes do primeiro pedido', () => {
    expect(inicio).toBeGreaterThan(-1);
    expect(fim).toBeGreaterThan(inicio);
    const portao = corpo.indexOf('await garantirSessaoNuvemParaEnvio()');
    const pedido = corpo.indexOf('.delete()');
    expect(portao).toBeGreaterThan(-1);
    expect(pedido).toBeGreaterThan(portao);
  });

  it('sem sessão explica e não mexe no ecrã nem na nuvem', () => {
    const portao = corpo.indexOf('await garantirSessaoNuvemParaEnvio()');
    const ramo = corpo.slice(portao, corpo.indexOf('setInventory(prev => (', portao));
    expect(ramo).toContain('instanceof SessaoNuvemAusenteError');
    expect(ramo).toContain('showModal(');
    expect(ramo).toContain('return;');
  });
});
