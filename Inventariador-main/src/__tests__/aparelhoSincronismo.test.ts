/**
 * SESSÃO DO APARELHO — O ENVIO AUTOMÁTICO NÃO PEDE SENHA
 * ============================================================================
 * Fase 2 do `docs/SINCRONISMO_AUTOMATICO.md`: o telemóvel abre uma sessão
 * anónima do Supabase, inscreve-se num contrato com um código de uso único e
 * usa essa sessão no envio. O RLS não é reaberto a `anon`.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  CODIGO_INSCRICAO_TAMANHO,
  classificarAparelho,
  codigoDeInscricaoValido,
  descreverAparelho,
  descreverContratoDoAparelho,
  mensagemDeErroInscricao,
  normalizarCodigoInscricao,
  precisaDeCodigo,
  type AparelhoInscrito
} from '../utils/aparelhoSincronismo';
import { ehSessaoDeAparelho } from '../utils/sessaoNuvem';

const ler = (relativo: string): string =>
  readFileSync(resolve(process.cwd(), relativo), 'utf8');

const aparelho = (dados: Partial<AparelhoInscrito> = {}): AparelhoInscrito => ({
  user_id: 'uuid-aparelho',
  tenantid: 'CICOPAL',
  filial: '010101 CICOPAL GO',
  label: 'MOTO G54 · JOAO',
  revoked: false,
  ...dados
});

describe('código de inscrição', () => {
  it('aceita minúsculas, espaços e hífen', () => {
    expect(normalizarCodigoInscricao(' ab-12cd ')).toBe('AB12CD');
  });

  it('exige o tamanho do código gerado pelo administrador', () => {
    expect(codigoDeInscricaoValido('AB12CD')).toBe(true);
    expect(codigoDeInscricaoValido('AB12C')).toBe(false);
    expect(CODIGO_INSCRICAO_TAMANHO).toBe(6);
  });
});

describe('estado do aparelho', () => {
  it('sem linha, ainda não está inscrito', () => {
    expect(classificarAparelho(null)).toBe('nao-inscrito');
    expect(precisaDeCodigo('nao-inscrito')).toBe(true);
  });

  it('linha ativa é aparelho inscrito', () => {
    expect(classificarAparelho(aparelho())).toBe('inscrito');
    expect(precisaDeCodigo('inscrito')).toBe(false);
  });

  it('linha revogada pede um código novo', () => {
    expect(classificarAparelho(aparelho({ revoked: true }))).toBe('revogado');
    expect(precisaDeCodigo('revogado')).toBe(true);
  });

  it('o cartão mostra contrato e filial da inscrição', () => {
    expect(descreverContratoDoAparelho(aparelho())).toBe('CICOPAL · 010101 CICOPAL GO');
    expect(descreverAparelho('inscrito', aparelho())).toContain('CICOPAL');
  });

  it('sem tabela, o cartão manda correr o SQL', () => {
    expect(descreverAparelho('sem-tabela')).toContain('sync-aparelho-inscricao.sql');
  });
});

describe('mensagem de erro da inscrição', () => {
  it('código recusado pela base vira ação clara', () => {
    expect(mensagemDeErroInscricao(new Error('CODIGO_INVALIDO: código usado'))).toContain(
      'Peça um código novo'
    );
  });

  it('sessões anónimas desligadas apontam a opção do Supabase', () => {
    expect(
      mensagemDeErroInscricao(new Error('Anonymous sign-ins are disabled'))
    ).toContain('Allow anonymous sign-ins');
  });

  it('tabela em falta aponta o SQL da fase 1', () => {
    expect(mensagemDeErroInscricao(new Error('42P01 relation "sync_devices" does not exist')))
      .toContain('sync-aparelho-inscricao.sql');
  });
});

describe('a sessão anónima não é um login de operador', () => {
  it('sessão sem e-mail é sessão do aparelho', () => {
    expect(ehSessaoDeAparelho({ user: { email: null } })).toBe(true);
    expect(ehSessaoDeAparelho({ user: {} })).toBe(true);
    expect(ehSessaoDeAparelho({ user: { email: 'auditor@cicopal.com' } })).toBe(false);
    expect(ehSessaoDeAparelho(null)).toBe(false);
  });

  it('o App ignora os eventos da sessão do aparelho', () => {
    const app = ler('src/App.tsx');
    expect(app).toContain('if (ehSessaoDeAparelho(session)) {');
    expect(app).toContain('&& !ehSessaoDeAparelho(session);');
  });
});

describe('o envio usa a sessão do aparelho', () => {
  const servico = ler('src/services/supabaseService.ts');
  const gestor = ler('src/screens/DatabaseManagerScreen.tsx');

  it('o envio em massa abre a sessão do aparelho antes de recusar', () => {
    expect(servico).toContain("if ((await estadoDaSessaoNuvem()) === 'ausente') await garantirSessaoDoAparelho();");
  });

  it('a sessão só é aberta em Base Oficial (Base Local fica hermética)', () => {
    const inicio = servico.indexOf('export const garantirSessaoDoAparelho');
    const corpo = servico.slice(inicio, inicio + 700);
    expect(corpo).toContain('if (!isOnlineDatabaseMode(getDatabaseMode())) return false;');
    expect(corpo).toContain('signInAnonymously');
  });

  it('a inscrição passa pela função `claim_sync_device`', () => {
    expect(servico).toContain("supabase.rpc('claim_sync_device'");
    expect(servico).toContain("from('sync_devices')");
  });

  it('o Gestor mostra o cartão com o código e o estado', () => {
    expect(gestor).toContain('Sessão do Aparelho — Envio Automático');
    expect(gestor).toContain('inscreverAparelhoNoContrato');
    expect(gestor).toContain('descreverAparelho(aparelho.estado, aparelho.aparelho)');
  });
});
