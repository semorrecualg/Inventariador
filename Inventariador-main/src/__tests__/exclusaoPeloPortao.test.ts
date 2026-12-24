// ============================================================================
// exclusaoPeloPortao.test.ts — a exclusão definitiva não pode correr sem sessão
//
// Sintoma de campo: com a sessão da Nuvem expirada, o operador apagava um ativo
// no ecrã dos excluídos, o ativo desaparecia da lista e voltava no pull
// seguinte. O `delete` saía como `anon`, o RLS recusava (ou apagava zero
// linhas) e o erro só ia para o log — o operador não lia nada.
//
// Contrato testado no fonte de `App.tsx` (padrão de `syncNaoPrende`):
// (1) `permanentDeleteAsset` pergunta primeiro pela sessão, pelo portão único
//     `garantirSessaoNuvemParaEnvio`;
// (2) sem sessão não toca na Nuvem nem no ecrã — pede a entrada;
// (3) o ativo só sai da lista depois de a Nuvem aceitar a exclusão;
// (4) a recusa da Nuvem mantém o ativo e avisa o operador.
// ============================================================================
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const app = readFileSync(join(process.cwd(), 'src', 'App.tsx'), 'utf8');
const servico = readFileSync(join(process.cwd(), 'src', 'services', 'supabaseService.ts'), 'utf8');

/** `indexOf` com falha legível em vez de `-1`. */
function indiceDe(texto: string, corpo: string): number {
  const indice = corpo.indexOf(texto);
  expect(indice, `não encontrei: ${texto}`).toBeGreaterThan(-1);
  return indice;
}

/** Corpo de `permanentDeleteAsset`, de `useCallback` até às dependências. */
function corpoDaExclusao(): string {
  const inicio = indiceDe('const permanentDeleteAsset = useCallback(', app);
  const fim = indiceDe('}, [databaseMode, showModal, inventory.assets, user]);', app);
  expect(fim).toBeGreaterThan(inicio);
  return app.slice(inicio, fim);
}

describe('exclusão definitiva — portão de sessão', () => {
  it('o portão único do envio é chamado antes da Nuvem e do ecrã', () => {
    const corpo = corpoDaExclusao();
    const portao = indiceDe('await garantirSessaoNuvemParaEnvio();', corpo);
    expect(corpo).toContain('if (databaseMode === DatabaseMode.SUPABASE) {');
    expect(portao).toBeLessThan(indiceDe(".from('assets')", corpo));
    expect(portao).toBeLessThan(indiceDe('setInventory(', corpo));
  });

  it('o portão é o mesmo do envio, e o App importa-o', () => {
    expect(servico).toContain(
      'export const garantirSessaoNuvemParaEnvio = async (): Promise<void> => {'
    );
    expect(app).toContain('garantirSessaoNuvemParaEnvio');
  });

  it('sem sessão devolve antes da Nuvem e pede a entrada', () => {
    const corpo = corpoDaExclusao();
    const semSessao = corpo.slice(
      indiceDe('error instanceof SessaoNuvemAusenteError', corpo),
      indiceDe('throw error;', corpo)
    );
    expect(semSessao).toContain("'Sessão da Nuvem expirada'");
    expect(semSessao).toContain('Entre com e-mail e senha');
    expect(semSessao).toContain('return;');
    expect(semSessao).not.toContain(".from('assets')");
    expect(semSessao).not.toContain('setInventory(');
  });

  it('o ativo só sai da lista depois de a Nuvem aceitar a exclusão', () => {
    const corpo = corpoDaExclusao();
    expect(indiceDe('.delete()', corpo)).toBeLessThan(indiceDe('setInventory(', corpo));
    expect(corpo).toContain("const { error } = await supabase");
    expect(corpo).toContain(".eq('id', assetId)");
  });

  it('o registo local sai depois da Nuvem e antes de o ativo deixar a lista', () => {
    const corpo = corpoDaExclusao();
    const local = indiceDe('await sqliteService.deleteLocalAssetByPrimaryKey(', corpo);
    expect(indiceDe('.delete()', corpo)).toBeLessThan(local);
    expect(local).toBeLessThan(indiceDe('setInventory(', corpo));
    // O registo local é procurado pela chave do ativo, não pelo id do ecrã.
    expect(corpo).toContain('alvoLocal?.primarykey ?? assetId');
    expect(corpo).toContain('alvoLocal?.tenantid ?? user?.tenantid');
  });

  it('a falha ao apagar o registo local avisa e não mexe na lista', () => {
    const corpo = corpoDaExclusao();
    const ramo = corpo.slice(indiceDe('Erro ao apagar o registo local do ativo', corpo));
    expect(ramo).toContain("showModal(\n        'Exclusão incompleta'");
    expect(ramo).toContain('return;');
    expect(ramo.slice(0, ramo.indexOf('setInventory('))).toContain('return;');
  });

  it('a recusa da Nuvem mantém o ativo e avisa o operador', () => {
    const corpo = corpoDaExclusao();
    const recusa = corpo.slice(indiceDe('if (error) {', corpo));
    expect(recusa).toContain("showModal('Erro de Exclusão'");
    expect(recusa).toContain('O ativo continua na base do aparelho.');
    expect(recusa).toContain('return;');
  });
});
