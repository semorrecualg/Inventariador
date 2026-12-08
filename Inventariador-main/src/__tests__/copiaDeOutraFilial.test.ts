// @vitest-environment jsdom
// src/__tests__/copiaDeOutraFilial.test.ts
// Cópia de bem localizado noutra filial: etiqueta `CMD_R_`, patch da origem, a
// ponte das colunas da nuvem e a tag que sobrevive ao pull (derivada da
// etiqueta no destino e do vínculo na origem).
import { describe, it, expect } from 'vitest';
import type { Asset, TagInventario } from '../types';
import { TagInventario as T } from '../types';
import {
  assetVinculoColumns,
  etiquetaDeCopiaDeOutraFilial,
  ehCopiaDeOutraFilial,
  marcarOrigemInventariadaEmOutraFilial,
  vinculoDaNuvem,
} from '../utils/copiaDeOutraFilial';
import { entradasDoHistorico } from '../utils/historicoDoAtivo';
import { determineAssetTag, resolvePersistedTag } from '../services/tagService';
import { mapCloudAssetRow } from '../services/supabaseService';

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

describe('tag ADOTADO DE OUTRA FILIAL — sobrevive ao sync', () => {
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
    expect(determineAssetTag(doPull, 'CORREDOR A', '020202 MATRIZ')).toBe(T.ADOTADO_OUTRA_FILIAL);
    expect(resolvePersistedTag(doPull, 'CORREDOR A', '020202 MATRIZ')).toBe(T.ADOTADO_OUTRA_FILIAL);
  });

  it('não deixa a cópia cair em ADOTADO EXTERNO noutra unidade', () => {
    const doPull = {
      id: 'destino-2',
      etiqueta: 'CMD_R_010101_CICOPAL_GO_*',
      status: 'ATIVO',
      filial: '010101 CICOPAL GO',
      endereco: 'CORREDOR A',
    } as Asset;
    expect(determineAssetTag(doPull, 'CORREDOR Z', '020202 MATRIZ')).toBe(T.ADOTADO_OUTRA_FILIAL);
  });

  it('não muda a tag de um ativo comum', () => {
    const comum = { id: 'a', etiqueta: '000123', status: 'ATIVO', filial: 'MATRIZ', endereco: 'X' } as Asset;
    expect(determineAssetTag(comum, 'X', 'MATRIZ')).not.toBe(T.ADOTADO_OUTRA_FILIAL);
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
    expect(resolvePersistedTag(gravado, 'X', 'MATRIZ')).toBe(T.ADOTADO_OUTRA_FILIAL);
  });
});

describe('assetVinculoColumns — o envio não apaga o vínculo de outro aparelho', () => {
  const comVinculo = (patch: Partial<Asset> = {}): Asset =>
    origem({
      _filialContratoInventariado: '020202 MATRIZ',
      _codigoAtribuidoDestino: 'CMD_R_010101_CICOPAL_GO_*',
      ...patch,
    });

  it('envia as duas colunas quando há vínculo local', () => {
    expect(assetVinculoColumns(comVinculo())).toEqual({
      filial_contrato_inventariado: '020202 MATRIZ',
      codigo_atribuido_destino: 'CMD_R_010101_CICOPAL_GO_*',
    });
  });

  it('manda só a coluna que existe', () => {
    expect(assetVinculoColumns(comVinculo({ _codigoAtribuidoDestino: undefined }))).toEqual({
      filial_contrato_inventariado: '020202 MATRIZ',
    });
    expect(assetVinculoColumns(comVinculo({ _filialContratoInventariado: undefined }))).toEqual({
      codigo_atribuido_destino: 'CMD_R_010101_CICOPAL_GO_*',
    });
  });

  it('sem vínculo não envia coluna nenhuma (nada é apagado na nuvem)', () => {
    expect(assetVinculoColumns(origem())).toEqual({});
    expect(assetVinculoColumns(comVinculo({ _filialContratoInventariado: '   ' }))).toEqual({
      codigo_atribuido_destino: 'CMD_R_010101_CICOPAL_GO_*',
    });
  });

  it('aparelho antigo com as colunas já no registo continua a enviá-las', () => {
    expect(
      assetVinculoColumns({
        filial_contrato_inventariado: '020202',
        codigo_atribuido_destino: 'CMD_R_X_*',
      } as unknown as Asset),
    ).toEqual({ filial_contrato_inventariado: '020202', codigo_atribuido_destino: 'CMD_R_X_*' });
  });
});

describe('vinculoDaNuvem — o pull devolve o vínculo ao vocabulário do app', () => {
  it('mapeia as colunas e liga a marca de inventariado noutra filial', () => {
    expect(
      vinculoDaNuvem({
        filial_contrato_inventariado: '020202 MATRIZ',
        codigo_atribuido_destino: 'CMD_R_010101_CICOPAL_GO_*',
      }),
    ).toEqual({
      _inventariadoEmOutraFilial: true,
      _filialContratoInventariado: '020202 MATRIZ',
      _codigoAtribuidoDestino: 'CMD_R_010101_CICOPAL_GO_*',
    });
  });

  it('linha sem vínculo (base antiga) devolve nada', () => {
    expect(vinculoDaNuvem({ id: 'a', etiqueta: '000123' })).toEqual({});
    expect(vinculoDaNuvem({ filial_contrato_inventariado: '  ' })).toEqual({});
  });
});

describe('mapCloudAssetRow — ida e volta do vínculo', () => {
  it('a origem volta marcada, com filial de contrato e código do destino', () => {
    const asset = mapCloudAssetRow({
      id: 'origem-1',
      tenantid: 'CICOPAL',
      filial: '010101 CICOPAL GO',
      status: 'ATIVO',
      etiqueta: '000123',
      filial_contrato_inventariado: '020202 MATRIZ',
      codigo_atribuido_destino: 'CMD_R_010101_CICOPAL_GO_*',
    });
    expect(asset._inventariadoEmOutraFilial).toBe(true);
    expect(asset._filialContratoInventariado).toBe('020202 MATRIZ');
    expect(asset._codigoAtribuidoDestino).toBe('CMD_R_010101_CICOPAL_GO_*');
  });

  it('base antiga (linhas sem as colunas) continua a carregar normalmente', () => {
    const asset = mapCloudAssetRow({
      id: 'origem-2',
      tenantid: 'CICOPAL',
      filial: '010101 CICOPAL GO',
      status: 'ATIVO',
      etiqueta: '000123',
    });
    expect(asset._inventariadoEmOutraFilial).toBeUndefined();
    expect(asset._filialContratoInventariado).toBeUndefined();
    expect(asset.etiqueta).toBe('000123');
  });
});

describe('tag ADOTADO DE OUTRA FILIAL nos dois lados, depois do pull', () => {
  it('a ORIGEM remontada da nuvem mantém a tag pelo vínculo', () => {
    const daNuvem = mapCloudAssetRow({
      id: 'origem-3',
      tenantid: 'CICOPAL',
      filial: '010101 CICOPAL GO',
      status: 'ATIVO',
      etiqueta: '000123',
      endereco: 'CORREDOR A',
      conferido: true,
      filial_contrato_inventariado: '020202 MATRIZ',
      codigo_atribuido_destino: 'CMD_R_010101_CICOPAL_GO_*',
    });
    expect(determineAssetTag(daNuvem, 'CORREDOR A', '010101 CICOPAL GO')).toBe(
      T.ADOTADO_OUTRA_FILIAL as TagInventario,
    );
  });

  it('o DESTINO remontado da nuvem mantém a tag pela etiqueta CMD_R', () => {
    const daNuvem = mapCloudAssetRow({
      id: 'destino-1',
      tenantid: 'CICOPAL',
      filial: '020202 MATRIZ',
      status: 'ATIVO',
      etiqueta: 'CMD_R_010101_CICOPAL_GO_*',
      endereco: 'CORREDOR A',
      conferido: true,
    });
    expect(determineAssetTag(daNuvem, 'CORREDOR A', '020202 MATRIZ')).toBe(
      T.ADOTADO_OUTRA_FILIAL as TagInventario,
    );
  });
});
