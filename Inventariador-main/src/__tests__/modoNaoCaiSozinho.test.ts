// ============================================================================
// modoNaoCaiSozinho.test.ts — a app não sai da Base Oficial sozinha
//
// Relato do campo: trocar para BASE OFICIAL mostrava «MODO NUVEM SUPABASE», o
// ecrã «SINCRONIZANDO BASE» corria, o app carregava e voltava a «MODO DE CAMPO
// OFFLINE» com os mesmos 5.787 ativos pendentes. O «Sincronizar agora» não
// enviava nada e o botão «Entrar» do cartão mandava ao LOGIN e voltava ao mesmo
// aviso.
//
// Duas causas, fixadas aqui:
//   1. o `catch` do `syncFromCloud` mudava o modo para INTERNAL em qualquer
//      falha de canal e gravava `app_database_mode` — a troca era permanente;
//   2. o «Entrar» do aviso da nuvem saía da conta em vez de pedir a credencial
//      da nuvem, criando o ciclo Entrar → LOGIN → contrato → «sem sessão».
// ============================================================================
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const app = (): string => readFileSync(join(process.cwd(), 'src', 'App.tsx'), 'utf8');

/** Trecho do `catch` do sync entre a classificação do canal e o ramo seguinte. */
const ramoDeCanal = (fonte: string): string => {
  const inicio = fonte.indexOf('const isSuspendedNetwork = pareceFalhaDeCanal(error);');
  const fim = fonte.indexOf('} else {', inicio);
  expect(inicio).toBeGreaterThan(-1);
  expect(fim).toBeGreaterThan(inicio);
  return fonte.slice(inicio, fim);
};

describe('falha de canal não troca o modo de base', () => {
  it('o ramo de rede não grava INTERNAL no estado nem no localStorage', () => {
    const ramo = ramoDeCanal(app());
    expect(ramo).not.toContain('setDatabaseMode(');
    expect(ramo).not.toContain('app_database_mode');
    expect(ramo).not.toContain('isFieldMode');
  });

  it('avisa que nada foi apagado e que o modo não mudou', () => {
    const ramo = ramoDeCanal(app());
    expect(ramo).toContain("title: 'Nuvem sem resposta'");
    expect(ramo).toContain('Nada foi apagado e o modo de base NÃO mudou');
    expect(ramo).toContain('toque em Enviar para repetir');
  });
});

describe('«Entrar» do aviso da nuvem pede a credencial da nuvem', () => {
  it('abre o formulário da nuvem em vez de sair da conta', () => {
    const fonte = app();
    const inicio = fonte.indexOf('const reautenticarNaNuvem = useCallback(');
    const fim = fonte.indexOf('useEffect(', inicio);
    expect(inicio).toBeGreaterThan(-1);
    expect(fim).toBeGreaterThan(inicio);

    const callback = fonte.slice(inicio, fim);
    expect(callback).toContain('setEntradaNaNuvemAberta(true)');
    expect(callback).not.toContain('signOut');
    expect(callback).not.toContain('setHistory([AppScreen.LOGIN])');
  });

  it('o cartão de pendentes e a barra da nuvem usam esse callback', () => {
    const fonte = app();
    const usos = fonte.match(/onReautenticar=\{reautenticarNaNuvem\}/g) || [];
    expect(usos.length).toBe(2);
  });
});
