// ============================================================================
// ativosForaDoReenvio.test.ts — o painel «Ativos que ficam de fora»
//
// O reenvio dizia «3 sem GPS gravado e 1 sem status inventariado» mas não dizia
// QUAIS: sem a chave o operador não sabia que ativo corrigir no campo.
//
// A lista sai da regra do reenvio (`classificarReenvioLocal`), ordenada pela
// ordem em que se corrige, com o `_localMaster` à vista; `services/syncService`
// lê o Dexie só para leitura; `components/SyncManager` liga o painel e o ecrã
// abre também em Base Local (`INTERNAL`).
// ============================================================================
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  listarForaDoReenvio,
  LIMITE_ATIVOS_FORA,
  ORDEM_DOS_MOTIVOS_FORA,
  ROTULO_DO_MOTIVO_FORA,
  type LinhaDeReenvio
} from '../utils/reenvioLocais';

const srcRoot = join(process.cwd(), 'src');
const fonte = (rel: string): string => readFileSync(join(srcRoot, rel), 'utf8');

/** Código sem comentários: um comentário pode citar o padrão antigo. */
const semComentarios = (codigo: string): string =>
  codigo.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');

const SESSAO = { tenantid: 'CICOPAL', filial: '010101' };

const ativo = (extra: Partial<LinhaDeReenvio> = {}): LinhaDeReenvio => ({
  primarykey: 'AT-1',
  tenantid: 'CICOPAL',
  filial: '010101',
  latitude: -8.5,
  longitude: -35.0,
  status: 'CONFERIDO',
  _localMaster: 'DEPOSITO',
  ...extra
});

describe('listarForaDoReenvio — a chave e o motivo de cada ativo', () => {
  it('deixa de fora só quem não entra, com o motivo do reenvio', () => {
    const fora = listarForaDoReenvio(
      [
        ativo({ primarykey: 'ENTRA-1' }),
        ativo({ primarykey: 'SEM-GPS', latitude: null, longitude: null }),
        ativo({ primarykey: 'SEM-STATUS', status: 'PENDENTE' }),
        ativo({ primarykey: 'SEM-LOCAL', _localMaster: '   ' }),
        ativo({ primarykey: 'OUTRO', filial: '020202' })
      ],
      SESSAO
    );
    const motivos = new Map(fora.map((item) => [item.chave, item.motivo]));

    expect(motivos.get('ENTRA-1')).toBeUndefined();
    expect(motivos.get('SEM-GPS')).toBe('semGps');
    expect(motivos.get('SEM-STATUS')).toBe('semStatus');
    expect(motivos.get('SEM-LOCAL')).toBe('semLocal');
    expect(motivos.get('OUTRO')).toBe('outro');
  });

  it('leva o `_localMaster` à vista, ou vazio quando não há local', () => {
    const [semLocal, semGps] = listarForaDoReenvio(
      [
        ativo({ primarykey: 'A', _localMaster: '' }),
        ativo({ primarykey: 'B', latitude: 0, longitude: 0, _localMaster: '  GALPAO 3  ' })
      ],
      SESSAO
    );
    expect(semLocal.localMaster).toBe('');
    expect(semGps.localMaster).toBe('GALPAO 3');
  });

  it('ordena pela ordem em que se corrige: semLocal, semGps, semStatus, outro', () => {
    expect(ORDEM_DOS_MOTIVOS_FORA).toEqual(['semLocal', 'semGps', 'semStatus', 'outro']);
    const fora = listarForaDoReenvio(
      [
        ativo({ primarykey: 'Z-OUTRO', tenantid: 'OUTRO' }),
        ativo({ primarykey: 'B-STATUS', status: 'PENDENTE' }),
        ativo({ primarykey: 'A-GPS', latitude: null, longitude: null }),
        ativo({ primarykey: 'C-LOCAL', _localMaster: undefined })
      ],
      SESSAO
    );
    expect(fora.map((item) => item.motivo)).toEqual([
      'semLocal',
      'semGps',
      'semStatus',
      'outro'
    ]);
  });

  it('dentro do mesmo motivo ordena pela chave e respeita o limite', () => {
    const linhas = Array.from({ length: 5 }, (_, i) =>
      ativo({ primarykey: `AT-${5 - i}`, latitude: null, longitude: null })
    );
    const fora = listarForaDoReenvio(linhas, SESSAO);
    expect(fora.map((item) => item.chave)).toEqual([
      'AT-1',
      'AT-2',
      'AT-3',
      'AT-4',
      'AT-5'
    ]);
    expect(listarForaDoReenvio(linhas, SESSAO, 2).map((item) => item.chave)).toEqual([
      'AT-1',
      'AT-2'
    ]);
    expect(LIMITE_ATIVOS_FORA).toBe(200);
  });

  it('nada fora: lista vazia, e cada motivo tem rótulo em português', () => {
    expect(listarForaDoReenvio([ativo(), ativo({ primarykey: 'AT-2' })], SESSAO)).toEqual([]);
    for (const motivo of ORDEM_DOS_MOTIVOS_FORA) {
      expect(ROTULO_DO_MOTIVO_FORA[motivo].length).toBeGreaterThan(0);
    }
  });
});

describe('ligação real — serviço, ecrã e Base Local', () => {
  const corpoDe = (arquivo: string, inicio: string, fim: string): string => {
    const codigo = semComentarios(fonte(arquivo));
    const de = codigo.indexOf(inicio);
    expect(de, `${inicio} desapareceu de ${arquivo}`).toBeGreaterThan(-1);
    const ate = codigo.indexOf(fim, de);
    expect(ate, `não achei ${fim} em ${arquivo}`).toBeGreaterThan(de);
    return codigo.slice(de, ate);
  };

  it('o serviço lê o `local_assets` só para leitura e usa a regra do reenvio', () => {
    const servico = corpoDe(
      'services/syncService.ts',
      'export const listarAtivosForaDoReenvio',
      'export const prepararMarcacaoDoReenvio'
    );
    expect(servico).toContain('db.local_assets.each');
    expect(servico).toContain('listarForaDoReenvio(');
    expect(servico).not.toContain('bulkPut(');
    expect(servico).not.toContain('.modify(');
    expect(servico).not.toContain('processDataSyncQueue');
    expect(servico).not.toContain('reenviarLocaisEncontrados');
  });

  it('o SyncManager liga o painel à leitura e mostra o motivo e o local', () => {
    const codigo = semComentarios(fonte('components/SyncManager.tsx'));
    expect(codigo).toContain('Ver ativos que ficam de fora');
    expect(codigo).toContain('listarAtivosForaDoReenvio');
    expect(codigo).toContain('ROTULO_DO_MOTIVO_FORA');
    expect(codigo).toContain('Local encontrado:');
    expect(codigo).toContain('item.localMaster');
  });

  it('o painel abre numa área rolável e é levado à vista ao clicar', () => {
    const codigo = semComentarios(fonte('components/SyncManager.tsx'));
    expect(codigo).toContain('flex-1 min-h-0 overflow-y-auto no-scrollbar');
    expect(codigo).toContain('ref={painelForaRef}');
    expect(codigo).toContain('scrollIntoView');
    expect(codigo).toContain('Ocultar ativos que ficam de fora');
  });

  it('o ecrã abre também em Base Local: o bloqueio do INTERNAL saiu', () => {
    const app = semComentarios(fonte('App.tsx'));
    expect(app).not.toContain(
      's === AppScreen.SYNC_MANAGER && databaseMode === DatabaseMode.INTERNAL'
    );
  });

  it('o Gestor de Base tem a porta visível para o Gestor de Sincronização', () => {
    // A topologia do PAINEL DE CONTROLE está congelada e o cartão flutuante
    // só aparece com algo por enviar: sem esta porta o painel não se alcançava
    // em Base Local.
    const gestor = semComentarios(fonte('screens/DatabaseManagerScreen.tsx'));
    expect(gestor).toContain('onOpenSyncManager');
    expect(gestor).toContain('ABRIR O GESTOR DE SINCRONIZAÇÃO');

    const app = semComentarios(fonte('App.tsx'));
    expect(app).toContain(
      'onOpenSyncManager={() => { void pushScreen(AppScreen.SYNC_MANAGER); }}'
    );
  });
});
