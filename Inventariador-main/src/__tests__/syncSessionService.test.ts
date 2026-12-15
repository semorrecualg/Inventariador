// @vitest-environment jsdom
// ============================================================================
// syncSessionService.test.ts — F2: recibo da sessão de sincronização.
//
// Prova o contrato de seis passos (abrir → enviar → confirmar → puxar →
// aplicar → recibo), a idempotência, a retomada depois de uma queda de rede, o
// recibo persistido, a rejeição com motivo e a retenção de 90 dias.
// ============================================================================
import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { describe, it, expect, beforeEach, vi } from 'vitest';

import { db } from '../services/sqliteService';
import { logger } from '../utils/logger';
import { SPEC_SYNC_SESSIONS, registarSessaoDeSync } from '../services/syncSessionSchema';
import {
  SYNC_SESSION_RETENTION_MS,
  abrirSessao,
  aplicarDaSessao,
  confirmarDaSessao,
  enviarDaSessao,
  executarSessao,
  expurgarSessoesAntigas,
  fecharReciboDaSessao,
  listarSessoesDeSync,
  puxarDaSessao,
  type PortaDeSync,
  type RejeicaoDaSessao,
} from '../services/syncSessionService';

const AGORA = Date.UTC(2026, 11, 15, 12, 0, 0);
const DIA = 24 * 60 * 60 * 1000;
const CONTRATO = 'CICOPAL';

interface Cenario {
  porta: PortaDeSync;
  /** Chaves que chegaram à nuvem (o upsert é idempotente). */
  nuvem: Map<string, string>;
  /** Estado local dos ativos: só muda no passo 5. */
  local: Map<string, string>;
  /** Lotes enviados, na ordem. */
  enviados: string[][];
}

const criarPorta = (opcoes: {
  rejeitar?: Record<string, string>;
  cortarNoEnvio?: number;
} = {}): Cenario => {
  const nuvem = new Map<string, string>();
  const local = new Map<string, string>();
  const enviados: string[][] = [];
  let envios = 0;
  const porta: PortaDeSync = {
    enviar: async (chaves) => {
      envios += 1;
      if (opcoes.cortarNoEnvio && envios === opcoes.cortarNoEnvio) {
        throw new Error('rede caiu a meio do lote');
      }
      enviados.push([...chaves]);
      const rejeicoes: RejeicaoDaSessao[] = [];
      for (const chave of chaves) {
        const motivo = opcoes.rejeitar?.[chave];
        if (motivo) {
          rejeicoes.push({ chave, motivo });
          continue;
        }
        // Upsert: reenviar a mesma chave não duplica a linha.
        nuvem.set(chave, 'SINCRONIZADO');
      }
      return {
        confirmado: true,
        aceitos: chaves.length - rejeicoes.length,
        rejeitados: rejeicoes.length,
        rejeicoes,
      };
    },
    puxar: async () => ({ recebidas: 1, linhas: ['REMOTA-1'] }),
    aplicar: async (aceitas, lidas) => {
      for (const chave of aceitas) local.set(chave, 'SINCRONIZADO');
      for (const linha of lidas) local.set(String(linha), 'RECEBIDA');
    },
  };
  return { porta, nuvem, local, enviados };
};

const chaves = (n: number): string[] =>
  Array.from({ length: n }, (_, i) => `ATIVO-${String(i + 1).padStart(2, '0')}`);

describe('F2 — sessão de sincronização com recibo', () => {
  beforeEach(async () => {
    await db.sync_sessions.clear();
    vi.restoreAllMocks();
  });

  it('F2.1 — contrato de seis passos, sem gravar estado local antes da confirmação', async () => {
    const { porta, local } = criarPorta();
    const lista = chaves(4);

    const sessao = await abrirSessao(CONTRATO, AGORA);
    expect(sessao.passo).toBe('ABERTA');

    await enviarDaSessao(sessao.id, lista, porta, { tamanhoDoLote: 2 });
    expect(local.size).toBe(0);

    const confirmada = await confirmarDaSessao(sessao.id);
    expect(confirmada.passo).toBe('CONFIRMADA');
    expect(confirmada.enviados).toBe(4);
    expect(local.size).toBe(0);

    const { sessao: puxada, linhas } = await puxarDaSessao(sessao.id, porta);
    expect(puxada.passo).toBe('PUXADA');
    expect(puxada.recebidos).toBe(1);
    expect(local.size).toBe(0);

    const aplicada = await aplicarDaSessao(sessao.id, porta, linhas);
    expect(aplicada.passo).toBe('APLICADA');
    expect(local.size).toBe(5);

    const recibo = await fecharReciboDaSessao(sessao.id, AGORA);
    expect(recibo.passo).toBe('FECHADA');
    expect(recibo.enviados).toBe(recibo.aceitos + recibo.rejeitados);
    expect(recibo.faltantes).toBe(0);
  });

  it('F2.1 — aplicar antes de confirmar é recusado', async () => {
    const { porta } = criarPorta();
    const sessao = await abrirSessao(CONTRATO, AGORA);
    await enviarDaSessao(sessao.id, chaves(2), porta);

    await expect(aplicarDaSessao(sessao.id, porta)).rejects.toThrow(/confirmada/);
  });

  it('F2.2 — reenviar o mesmo lote 3x não duplica e fecha com a mesma contagem', async () => {
    const { porta, nuvem, enviados } = criarPorta();
    const lista = chaves(5);
    const sessao = await abrirSessao(CONTRATO, AGORA);

    await enviarDaSessao(sessao.id, lista, porta);
    await enviarDaSessao(sessao.id, lista, porta);
    await enviarDaSessao(sessao.id, lista, porta);
    expect(enviados).toHaveLength(1);

    for (let i = 0; i < 3; i += 1) {
      const confirmada = await confirmarDaSessao(sessao.id);
      expect(confirmada.enviados).toBe(5);
      expect(confirmada.aceitos).toBe(5);
    }

    // Três execuções completas com as mesmas chaves: a nuvem não duplica.
    for (let i = 0; i < 3; i += 1) {
      await executarSessao(CONTRATO, lista, porta, { agora: AGORA + i * 1000 });
    }
    expect(nuvem.size).toBe(5);
  });

  it('F2.3 — corte no lote 3 de 10 retoma sem perder nem duplicar', async () => {
    const { porta, nuvem, enviados } = criarPorta({ cortarNoEnvio: 3 });
    const lista = chaves(10);

    await expect(
      executarSessao(CONTRATO, lista, porta, { agora: AGORA, tamanhoDoLote: 1 })
    ).rejects.toThrow(/rede caiu/);

    const emAberto = (await db.sync_sessions.toArray())[0];
    expect(emAberto.passo).toBe('ABERTA');
    expect(emAberto.lotes).toHaveLength(2);

    const recibo = await executarSessao(CONTRATO, lista, porta, {
      agora: AGORA,
      tamanhoDoLote: 1,
    });

    expect(recibo.passo).toBe('FECHADA');
    expect(recibo.enviados).toBe(10);
    expect(recibo.aceitos).toBe(10);
    expect(nuvem.size).toBe(10);
    // Cada chave foi enviada uma só vez (o lote 3 volta na retomada).
    expect(enviados.flat().sort()).toEqual([...lista].sort());
  });

  it('F2.4 — o recibo fica gravado e visível, com hash', async () => {
    const info = vi.spyOn(logger, 'info');
    const { porta } = criarPorta({ rejeitar: { 'ATIVO-03': 'território de outro contrato' } });

    const recibo = await executarSessao(CONTRATO, chaves(4), porta, { agora: AGORA });
    const gravado = await db.sync_sessions.get(recibo.id);

    expect(gravado).toBeDefined();
    expect(gravado?.passo).toBe('FECHADA');
    expect(gravado?.enviados).toBe(4);
    expect(gravado?.aceitos).toBe(3);
    expect(gravado?.rejeitados).toBe(1);
    expect(gravado?.faltantes).toBe(0);
    expect(gravado?.hash).toMatch(/^[0-9a-f]{8}$/);
    expect(info).toHaveBeenCalledWith(expect.stringContaining('Recibo'));

    const lista = await listarSessoesDeSync();
    expect(lista[0]?.id).toBe(recibo.id);
  });

  it('F2.5 — a rejeição leva motivo e não é aplicada no estado local', async () => {
    const { porta, local, nuvem } = criarPorta({
      rejeitar: { 'ATIVO-02': 'território de outro contrato' },
    });

    const recibo = await executarSessao(CONTRATO, chaves(3), porta, { agora: AGORA });

    expect(recibo.rejeicoes).toEqual([
      { chave: 'ATIVO-02', motivo: 'território de outro contrato' },
    ]);
    expect(nuvem.has('ATIVO-02')).toBe(false);
    expect(local.has('ATIVO-02')).toBe(false);
    expect(local.has('ATIVO-01')).toBe(true);
    expect(local.has('ATIVO-03')).toBe(true);
  });

  it('F2.6 — a retenção apaga só as sessões com mais de 90 dias', async () => {
    expect(SYNC_SESSION_RETENTION_MS).toBe(90 * DIA);

    await db.sync_sessions.put({
      id: 'VELHA',
      tenantid: CONTRATO,
      abertaEm: new Date(AGORA - 91 * DIA).toISOString(),
      fechadaEm: null,
      passo: 'FECHADA',
      enviados: 1,
      aceitos: 1,
      rejeitados: 0,
      recebidos: 0,
      faltantes: 0,
      puxou: false,
      lotes: [],
      rejeicoes: [],
      hash: 'aaaaaaaa',
    });
    await db.sync_sessions.put({
      id: 'RECENTE',
      tenantid: CONTRATO,
      abertaEm: new Date(AGORA - 89 * DIA).toISOString(),
      fechadaEm: null,
      passo: 'FECHADA',
      enviados: 1,
      aceitos: 1,
      rejeitados: 0,
      recebidos: 0,
      faltantes: 0,
      puxou: false,
      lotes: [],
      rejeicoes: [],
      hash: 'bbbbbbbb',
    });

    const apagadas = await expurgarSessoesAntigas(AGORA);

    expect(apagadas).toBe(1);
    expect(await db.sync_sessions.get('VELHA')).toBeUndefined();
    expect(await db.sync_sessions.get('RECENTE')).toBeDefined();
  });
});

describe('v19 — a tabela `sync_sessions` entra sem tocar nas tabelas antigas', () => {
  it('cria a tabela e preserva as linhas que já existiam', async () => {
    const nome = `TesteV19-${Date.now()}`;
    const antes = new Dexie(nome);
    antes.version(18).stores({ local_assets: '[tenantid+primarykey], filial' });
    await antes.open();
    await antes.table('local_assets').put({ tenantid: 'T', primarykey: 'P1', filial: 'F' });
    antes.close();

    const depois = new Dexie(nome);
    depois.version(18).stores({ local_assets: '[tenantid+primarykey], filial' });
    registarSessaoDeSync(depois);
    await depois.open();

    expect(depois.tables.map((t) => t.name)).toContain('sync_sessions');
    expect(await depois.table('local_assets').count()).toBe(1);
    depois.close();
    await Dexie.delete(nome);
  });

  it('a assinatura declarada é a do baseline (`id, tenantid, abertaEm`)', () => {
    expect(SPEC_SYNC_SESSIONS).toBe('id, tenantid, abertaEm');
  });
});
