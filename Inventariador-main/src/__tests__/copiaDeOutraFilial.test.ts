// src/__tests__/copiaDeOutraFilial.test.ts
// Cópia de bem localizado noutra filial: etiqueta `CMD_R_`, patch da origem e a
// tag que sobrevive ao pull (derivada da etiqueta, que é coluna da nuvem).
import { describe, it, expect } from 'vitest';
import type { Asset, TagInventario } from '../types';
import { TagInventario as T } from '../types';
import {
  etiquetaDeCopiaDeOutraFilial,
  ehCopiaDeOutraFilial,
  marcarOrigemInventariadaEmOutraFilial,
} from '../utils/copiaDeOutraFilial';
import { entradasDoHistorico } from '../utils/historicoDoAtivo';
import { determineAssetTag, resolvePersistedTag } from '../services/tagService';

const origem = (patch: Partial<Asset> = {}): Asset => ({
  id: 'origem-1',
  etiqueta: '000123',
  descricaodoativo: 'CADEIRA',
  status: 'ATIVO',
  filial: '010101 CICOPAL GO',
  endereco: 'CORREDOR A',
  registro: '0009',
  ...patch,
} as Asset);

describe('etiquetaDeCopiaDeOutraFilial — CMD_R_<FILIAL>_*', () => {
  it('normaliza a filial para maiúsculas com underscore', () => {
    expect(etiquetaDeCopiaDeOutraFilial('010101 CICOPAL GO')).toBe('CMD_R_010101_CICOPAL_GO_*');
  });

  it('remove acentos, pontuação e espaços das pontas', () => {
    expect(etiquetaDeCopiaDeOutraFilial('  Filial São José / MT ')).toBe('CMD_R_FILIAL_SAO_JOSE_MT_*');
  });

  it('sem filial usa SEM_FILIAL', () => {
    expect(etiquetaDeCopiaDeOutraFilial('')).toBe('CMD_R_SEM_FILIAL_*');
    expect(etiquetaDeCopiaDeOutraFilial(null)).toBe('CMD_R_SEM_FILIAL_*');
  });
});

describe('ehCopiaDeOutraFilial — reconhece a etiqueta do destino', () => {
  it('aceita o Asset e a etiqueta em texto', () => {
    expect(ehCopiaDeOutraFilial({ etiqueta: 'CMD_R_010101_*' })).toBe(true);
    expect(ehCopiaDeOutraFilial('cmd_r_010101_*')).toBe(true);
  });

  it('não confunde uma etiqueta normal nem um ativo sem etiqueta', () => {
    expect(ehCopiaDeOutraFilial({ etiqueta: '000123' })).toBe(false);
    expect(ehCopiaDeOutraFilial({})).toBe(false);
    expect(ehCopiaDeOutraFilial(null)).toBe(false);
  });
});

describe('marcarOrigemInventariadaEmOutraFilial — prova nos dois lados', () => {
  const atualizada = marcarOrigemInventariadaEmOutraFilial(origem(), {
    filialContrato: '020202 MATRIZ',
    codigoAtribuidoDestino: 'CMD_R_010101_CICOPAL_GO_*',
    auditor: 'auditor@kardek.com',
    filialOrigem: '010101 CICOPAL GO',
    agora: '2026-12-08T12:00:00.000Z',
  });

  it('não move o bem: filial e endereço da origem ficam iguais', () => {
    expect(atualizada.filial).toBe('010101 CICOPAL GO');
    expect(atualizada.endereco).toBe('CORREDOR A');
    expect(atualizada.etiqueta).toBe('000123');
  });

  it('marca conferência, tag e vínculo com a filial de contrato e o código do destino', () => {
    expect(atualizada._conferido).toBe(true);
    expect(atualizada._dataLeitura).toBe('2026-12-08T12:00:00.000Z');
    expect(atualizada.TAG_INVENTARIO).toBe(T.ADOTADO_OUTRA_FILIAL);
    expect(atualizada._auditor).toBe('auditor@kardek.com');
    expect(atualizada._inventariadoEmOutraFilial).toBe(true);
    expect(atualizada._filialContratoInventariado).toBe('020202 MATRIZ');
    expect(atualizada._codigoAtribuidoDestino).toBe('CMD_R_010101_CICOPAL_GO_*');
    expect(atualizada._dataInventarioOutraFilial).toBe('2026-12-08T12:00:00.000Z');
  });

  it('grava no histórico data, auditor, filial de contrato e código atribuído', () => {
    const entradas = entradasDoHistorico(atualizada._history);
    expect(entradas).toHaveLength(1);
    expect(entradas[0]).toMatchObject({
      action: 'INVENTARIADO_EM_OUTRA_FILIAL',
      timestamp: '2026-12-08T12:00:00.000Z',
      user: 'auditor@kardek.com',
      filial_contrato_inventariado: '020202 MATRIZ',
      codigo_atribuido_destino: 'CMD_R_010101_CICOPAL_GO_*',
      filial_origem: '010101 CICOPAL GO',
    });
  });

  it('acrescenta ao histórico existente em vez de o substituir', () => {
    const comHistorico = origem({ _history: [{ action: 'CONFERIDO', timestamp: '2026-01-01' }] as never });
    const patch = marcarOrigemInventariadaEmOutraFilial(comHistorico, {
      filialContrato: '020202 MATRIZ',
      codigoAtribuidoDestino: 'CMD_R_X_*',
      auditor: 'auditor@kardek.com',
      agora: '2026-12-08T12:00:00.000Z',
    });
    expect(entradasDoHistorico(patch._history).map(e => e.action)).toEqual([
      'CONFERIDO',
      'INVENTARIADO_EM_OUTRA_FILIAL',
    ]);
  });
});

describe('tag da cópia — legenda da adoção, derivada e durável', () => {
  it('é derivada da etiqueta quando o runtime se perdeu no pull', () => {
    // Linha remontada da nuvem: sem TAG_INVENTARIO, sem _conferido local — só
    // as colunas que descem (etiqueta, endereco, local_master, conferido).
    const doPull = {
      id: 'destino-1',
      etiqueta: 'CMD_R_010101_CICOPAL_GO_*',
      status: 'ATIVO',
      filial: '020202 MATRIZ',
      endereco: 'CORREDOR A',
      _localMaster: 'CORRIDOR A',
      _conferido: true,
      AUDITOR_STATUS_CONFERENCIA: 'SIM',
    } as unknown as Asset;
    expect(determineAssetTag(doPull, 'CORREDOR A', '020202 MATRIZ')).toBe(T.ADOTADO_EXTERNO);
    expect(resolvePersistedTag(doPull, 'CORREDOR A', '020202 MATRIZ')).toBe(T.ADOTADO_EXTERNO);
  });

  it('a cópia é o registo que recebe a legenda ADOTADO EXTERNO, em qualquer unidade', () => {
    const doPull = {
      id: 'destino-2',
      etiqueta: 'CMD_R_010101_CICOPAL_GO_*',
      status: 'ATIVO',
      filial: '010101 CICOPAL GO',
      endereco: 'CORREDOR A',
    } as Asset;
    expect(determineAssetTag(doPull, 'CORREDOR Z', '020202 MATRIZ')).toBe(T.ADOTADO_EXTERNO);
  });

  it('cópia gravada com a tag antiga (`ADOTADO DE OUTRA FILIAL`) mostra a legenda da adoção', () => {
    const gravada = {
      id: 'destino-legado',
      etiqueta: 'CMD_R_010101_CICOPAL_GO_*',
      status: 'ATIVO',
      filial: '020202 MATRIZ',
      endereco: 'CORREDOR A',
      TAG_INVENTARIO: T.ADOTADO_OUTRA_FILIAL as TagInventario,
    } as unknown as Asset;
    expect(resolvePersistedTag(gravada, 'CORREDOR A', '020202 MATRIZ')).toBe(T.ADOTADO_EXTERNO);
  });

  it('não muda a tag de um ativo comum', () => {
    const comum = { id: 'a', etiqueta: '000123', status: 'ATIVO', filial: 'MATRIZ', endereco: 'X' } as Asset;
    expect(determineAssetTag(comum, 'X', 'MATRIZ')).not.toBe(T.ADOTADO_OUTRA_FILIAL);
    expect(determineAssetTag(comum, 'X', 'MATRIZ')).not.toBe(T.ADOTADO_EXTERNO);
  });

  it('a tag é decisiva: reconferir não a troca por CONFERIDO', () => {
    const gravado = {
      id: 'destino-3',
      etiqueta: 'CMD_R_010101_*',
      status: 'ATIVO',
      filial: 'MATRIZ',
      endereco: 'X',
      _conferido: true,
      TAG_INVENTARIO: T.ADOTADO_OUTRA_FILIAL as TagInventario,
    } as unknown as Asset;
    expect(resolvePersistedTag(gravado, 'X', 'MATRIZ')).toBe(T.ADOTADO_EXTERNO);
  });
});
