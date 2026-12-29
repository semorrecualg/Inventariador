// src/__tests__/diarioDeBordo.test.ts
// Agenda item 1 — o Diário de Bordo local.
//
// Contrato: as falhas ficam numa tabela local própria com tecto de linhas, e o
// texto exportado identifica a versão do app e cada entrada com hora, ação,
// ativo e mensagem. Sem rede.
// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { db } from '../services/sqliteService';
import {
  ACAO_ENVIO,
  ACAO_LEITURA,
  exportarDiario,
  formatarDiario,
  lerDiario,
  registarFalhaDeLeitura,
  origemDaLeitura,
  registarNoDiario,
  registarRecusaDeEnvio,
  TECTO_DO_DIARIO,
  TEXTO_SEM_ENTRADAS
} from '../utils/diarioDeBordo';
import { APP_VERSION } from '../utils/appVersion';

describe('diarioDeBordo — prova local das falhas do campo', () => {
  beforeEach(async () => {
    await db.diario.clear();
    sessionStorage.clear();
  });

  it('guarda a entrada com hora, ação, ativo, mensagem e versão', async () => {
    await registarNoDiario({ acao: ACAO_LEITURA, ativo: 'ETQ001', mensagem: 'base ocupada' });

    const [entrada] = await lerDiario();
    expect(entrada.acao).toBe(ACAO_LEITURA);
    expect(entrada.ativo).toBe('ETQ001');
    expect(entrada.mensagem).toBe('base ocupada');
    expect(entrada.versao).toBe(APP_VERSION);
    expect(Number.isNaN(Date.parse(entrada.hora))).toBe(false);
  });

  it('a entrada de envio não tem ativo e não inventa um', async () => {
    await registarNoDiario({ acao: ACAO_ENVIO, mensagem: 'fila de dados falhou' });
    const [entrada] = await lerDiario();
    expect(entrada.ativo).toBeNull();
  });

  it('lê a mais recente primeiro', async () => {
    await registarNoDiario({ acao: ACAO_LEITURA, mensagem: 'primeira' });
    await registarNoDiario({ acao: ACAO_LEITURA, mensagem: 'segunda' });
    const entradas = await lerDiario();
    expect(entradas.map(e => e.mensagem)).toEqual(['segunda', 'primeira']);
  });

  it('respeita o tecto: passado o limite, a mais antiga sai', async () => {
    const extra = 3;
    for (let i = 0; i < TECTO_DO_DIARIO + extra; i++) {
      await registarNoDiario({ acao: ACAO_LEITURA, mensagem: `entrada ${i}` });
    }

    expect(await db.diario.count()).toBe(TECTO_DO_DIARIO);
    const mensagens = (await db.diario.orderBy('id').toArray()).map(e => e.mensagem);
    // As primeiras três saíram; a quarta é agora a mais antiga.
    expect(mensagens[0]).toBe(`entrada ${extra}`);
    expect(mensagens).not.toContain('entrada 0');
  });

  it('o texto exportado segue a ordem dos acontecimentos e leva a versão', () => {
    // A entrada chega pela ordem do `lerDiario` (mais recente primeiro).
    const texto = formatarDiario([
      { hora: '2026-12-29T10:01:00.000Z', acao: ACAO_ENVIO, ativo: null, mensagem: 'segunda', versao: '1' },
      { hora: '2026-12-29T10:00:00.000Z', acao: ACAO_LEITURA, ativo: 'ETQ001', mensagem: 'primeira', versao: '1' }
    ]);

    const linhas = texto.split('\n');
    expect(linhas[0]).toBe('Diário de Bordo — GBR KARDEK');
    expect(linhas[1]).toContain(APP_VERSION);
    expect(linhas[2]).toBe('2026-12-29T10:00:00.000Z · LEITURA · ETQ001 · primeira');
    expect(linhas[3]).toBe('2026-12-29T10:01:00.000Z · ENVIO · — · segunda');
  });

  it('guarda o contrato e a filial quando quem escreve os conhece', async () => {
    await registarNoDiario({
      acao: ACAO_ENVIO,
      ativo: 'PK-1',
      mensagem: 'RLS negou o upsert',
      tenantid: 'CICOPAL',
      filial: '010101 CICOPAL GO'
    });

    const [entrada] = await lerDiario();
    expect(entrada.tenantid).toBe('CICOPAL');
    expect(entrada.filial).toBe('010101 CICOPAL GO');
  });

  it('sem contrato nem filial os campos ficam nulos', async () => {
    await registarNoDiario({ acao: ACAO_LEITURA, ativo: 'ETQ001', mensagem: 'base ocupada', tenantid: '  ' });

    const [entrada] = await lerDiario();
    expect(entrada.tenantid).toBeNull();
    expect(entrada.filial).toBeNull();
  });

  it('a recusa de envio guarda a ação ENVIO, o ativo e o motivo', async () => {
    registarRecusaDeEnvio('RLS negou o upsert', 'PK-1');
    // A escrita é assíncrona e o chamador não espera por ela.
    await vi.waitFor(async () => expect(await db.diario.count()).toBe(1));

    const [entrada] = await lerDiario();
    expect(entrada.acao).toBe(ACAO_ENVIO);
    expect(entrada.ativo).toBe('PK-1');
    expect(entrada.mensagem).toBe('RLS negou o upsert');
  });

  it('um erro de sincronização sem ativo fica sem ativo', async () => {
    registarRecusaDeEnvio('fila de dados falhou');
    await vi.waitFor(async () => expect(await db.diario.count()).toBe(1));

    const [entrada] = await lerDiario();
    expect(entrada.acao).toBe(ACAO_ENVIO);
    expect(entrada.ativo).toBeNull();
  });

  it('o texto mostra o contrato e a filial quando existem', () => {
    const texto = formatarDiario([
      {
        hora: '2026-12-29T10:00:00.000Z',
        acao: ACAO_ENVIO,
        ativo: 'PK-1',
        mensagem: 'RLS negou o upsert',
        tenantid: 'CICOPAL',
        filial: '010101 CICOPAL GO',
        versao: '1'
      }
    ]);

    expect(texto.split('\n')[2]).toBe(
      '2026-12-29T10:00:00.000Z · ENVIO · PK-1 · RLS negou o upsert · CICOPAL · 010101 CICOPAL GO'
    );
  });

  it('a falha de leitura leva o contrato e a unidade do contexto', async () => {
    registarFalhaDeLeitura('ETQ001', 'base ocupada', { tenantid: 'CICOPAL', filial: 'F1' });
    await vi.waitFor(async () => expect(await db.diario.count()).toBe(1));

    const [entrada] = await lerDiario();
    expect(entrada.acao).toBe(ACAO_LEITURA);
    expect(entrada.tenantid).toBe('CICOPAL');
    expect(entrada.filial).toBe('F1');
  });

  it('a unidade vem da prop do leitor, não do contexto', () => {
    sessionStorage.setItem('tenantid', 'CICOPAL');
    expect(origemDaLeitura('F1')).toEqual({ tenantid: 'CICOPAL', filial: 'F1' });
    // Uma unidade que pareça um contexto não é partida: é copiada como está.
    expect(origemDaLeitura('F1|SALA 1').filial).toBe('F1|SALA 1');
    // Sem unidade, o campo fica vazio e a escrita grava `null`.
    expect(origemDaLeitura(undefined).filial).toBe('');
  });

  it('o diário vazio diz que não há entradas, em vez de só o cabeçalho', async () => {
    const texto = await exportarDiario();

    expect(texto.split('\n')).toEqual([
      'Diário de Bordo — GBR KARDEK',
      `Versão: ${APP_VERSION} · 0 entrada(s)`,
      TEXTO_SEM_ENTRADAS
    ]);
  });

  it('a exportação lê o que está na tabela', async () => {
    await registarNoDiario({ acao: ACAO_LEITURA, ativo: 'ETQ002', mensagem: 'sem gravação' });
    const texto = await exportarDiario();
    expect(texto).toContain('ETQ002');
    expect(texto).toContain('sem gravação');
    expect(texto).toContain('1 entrada(s)');
  });
});
