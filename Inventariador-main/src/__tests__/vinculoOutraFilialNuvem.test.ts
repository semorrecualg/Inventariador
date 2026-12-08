// @vitest-environment jsdom
// src/__tests__/vinculoOutraFilialNuvem.test.ts
// Vínculo de outra filial nas colunas da nuvem: envio só com valor, ida e volta
// no pull, e a tag do lado da ORIGEM a sobreviver a uma base remontada.
import { describe, it, expect } from 'vitest';
import type { Asset, TagInventario } from '../types';
import { TagInventario as T } from '../types';
import {
  assetVinculoColumns,
  vinculoDaNuvem,
} from '../utils/assetVinculoOutraFilial';
import { mapCloudAssetRow } from '../services/supabaseService';
import { determineAssetTag } from '../services/tagService';

describe('assetVinculoColumns — o envio não apaga o vínculo de outro aparelho', () => {
  it('envia as duas colunas quando há vínculo local', () => {
    expect(
      assetVinculoColumns({
        _filialContratoInventariado: '020202 MATRIZ',
        _codigoAtribuidoDestino: 'CMD_R_010101_CICOPAL_GO_*',
      } as Asset),
    ).toEqual({
      filial_contrato_inventariado: '020202 MATRIZ',
      codigo_atribuido_destino: 'CMD_R_010101_CICOPAL_GO_*',
    });
  });

  it('manda só a coluna que existe', () => {
    expect(assetVinculoColumns({ _filialContratoInventariado: '020202' } as Asset)).toEqual({
      filial_contrato_inventariado: '020202',
    });
    expect(assetVinculoColumns({ _codigoAtribuidoDestino: 'CMD_R_X_*' } as Asset)).toEqual({
      codigo_atribuido_destino: 'CMD_R_X_*',
    });
  });

  it('sem vínculo não envia coluna nenhuma (nada é apagado na nuvem)', () => {
    expect(assetVinculoColumns({} as Asset)).toEqual({});
    expect(assetVinculoColumns({ _filialContratoInventariado: '   ' } as Asset)).toEqual({});
  });

  it('aparelho antigo com colunas já no registo continua a enviá-las', () => {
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
    const origem = mapCloudAssetRow({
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
    expect(determineAssetTag(origem, 'CORREDOR A', '010101 CICOPAL GO')).toBe(
      T.ADOTADO_OUTRA_FILIAL as TagInventario,
    );
  });

  it('o DESTINO remontado da nuvem mantém a tag pela etiqueta CMD_R', () => {
    const destino = mapCloudAssetRow({
      id: 'destino-1',
      tenantid: 'CICOPAL',
      filial: '020202 MATRIZ',
      status: 'ATIVO',
      etiqueta: 'CMD_R_010101_CICOPAL_GO_*',
      endereco: 'CORREDOR A',
      conferido: true,
    });
    expect(determineAssetTag(destino, 'CORREDOR A', '020202 MATRIZ')).toBe(
      T.ADOTADO_OUTRA_FILIAL as TagInventario,
    );
  });
});
