/**
 * ENVIO DELTA E SESSÃO QUE NÃO MORRE NO FIM DO ENVIO EM MASSA
 * ============================================================================
 * Sintoma de campo: com 12.088 ativos e menos de 100 alterações, o botão do
 * Gestor de Base subia a base inteira; e no fim do envio a sessão da nuvem era
 * encerrada, por isso o ciclo automático de 60 s voltava a dizer «sem sessão» e
 * o operador tinha de escrever e-mail e senha em cada envio.
 *
 * Estes testes prendem as duas regras no caminho do Gestor:
 *  - em Base Oficial só sobe o que está pendente (`_is_synced !== 1`), excepto
 *    na primeira semente (nuvem vazia para o contrato);
 *  - em Base Oficial a sessão aberta no envio em massa fica aberta.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ler = (relativo: string): string =>
  readFileSync(resolve(process.cwd(), relativo), 'utf8');

const gestor = ler('src/screens/DatabaseManagerScreen.tsx');

describe('envio em massa do Gestor — delta em Base Oficial', () => {
  it('selecciona só os pendentes pelo selo `_is_synced`', () => {
    expect(gestor).toContain('const estaPendente = (a: { _is_synced?: unknown }) => Number(a._is_synced) !== 1;');
    expect(gestor).toContain('const pendentes = baseDoContrato.filter(estaPendente);');
  });

  it('mantém a base inteira apenas quando a nuvem está vazia (primeira semente)', () => {
    expect(gestor).toContain('nuvemVazia = (await countCloudAssets(activeTenantid || null)) === 0');
    expect(gestor).toContain('baseParaEspelhar = nuvemVazia ? baseDoContrato : pendentes;');
  });

  it('não envia nada quando não há pendentes', () => {
    expect(gestor).toContain('Nada a enviar: os ${baseDoContrato.length} ativos do contrato');
  });
});

describe('o login do app abre a sessão da nuvem', () => {
  const login = ler('src/components/Login.tsx');
  const regra = ler('src/utils/sessaoNuvem.ts');

  it('o modo de base já não decide se o login pede o token', () => {
    expect(regra).toContain('export const deveAbrirSessaoNuvemNoLogin = (opcoes: {');
    const inicio = regra.indexOf('export const deveAbrirSessaoNuvemNoLogin');
    const corpo = regra.slice(inicio, inicio + 220);
    expect(corpo).not.toContain('modoBase');
  });

  it('em Base Local a marca APP entra antes do `SIGNED_IN` (sem trocar de modo)', () => {
    expect(login).toContain("if (String(databaseMode ?? '').startsWith('INTERNAL')) markAppManagedSession();");
    expect(login).toContain('return estabelecerSessaoNuvem(email, senha);');
  });
});

describe('sessão da nuvem depois do envio em massa', () => {
  it('em Base Oficial a sessão fica aberta para o ciclo automático', () => {
    expect(gestor).toContain('const manterSessao = sessaoJaAberta || isOnlineDatabaseMode(getDatabaseMode());');
    expect(gestor).toContain('Sessão mantida: o ciclo automático segue a enviar sem novo login.');
  });

  it('em Base Local a sessão temporária continua a ser encerrada', () => {
    const inicio = gestor.indexOf('const manterSessao');
    expect(inicio).toBeGreaterThan(-1);
    const corpo = gestor.slice(inicio, inicio + 700);
    expect(corpo).toContain('await encerrarSessaoDeEnvioEmMassa();');
  });
});
