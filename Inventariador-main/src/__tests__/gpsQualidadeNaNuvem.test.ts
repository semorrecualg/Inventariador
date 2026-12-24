// @vitest-environment jsdom
// ============================================================================
// gpsQualidadeNaNuvem.test.ts
//
// Item 4: a precisão, a origem e a data do ponto viajam para a nuvem e voltam
// no pull. Item 3: o andar do ativo já não é derivado da altitude do GPS.
// ============================================================================
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { assetGpsColumns, camposGpsDaNuvem } from '../utils/assetGps';
import { mapCloudAssetRow } from '../services/supabaseService';
import { db, sqliteService } from '../services/sqliteService';
import { resolverConflitoDeSubida } from '../utils/conflitoSubida';
import { mesclarConflitoPorCampo } from '../utils/mergePorCampo';
import type { Asset } from '../types';

const PONTO_SENSOR = {
  latitude: -16.68,
  longitude: -49.25,
  _gps_accuracy: 12.5,
  _gps_source: 'sensor',
  _gps_at: '2026-12-18T10:00:00.000Z',
};

describe('assetGpsColumns — o trio de qualidade sobe com o ponto', () => {
  it('envia gps_accuracy, gps_source e gps_at do sensor', () => {
    expect(assetGpsColumns(PONTO_SENSOR)).toEqual({
      gps_lat: -16.68,
      gps_lng: -49.25,
      gps_accuracy: 12.5,
      gps_source: 'sensor',
      gps_at: '2026-12-18T10:00:00.000Z',
    });
  });

  it('ponto manual envia gps_accuracy null e gps_source manual', () => {
    expect(
      assetGpsColumns({
        latitude: -16.68,
        longitude: -49.25,
        _gps_accuracy: null,
        _gps_source: ' Manual ',
        _gps_at: '2026-12-18T11:00:00.000Z',
      })
    ).toEqual({
      gps_lat: -16.68,
      gps_lng: -49.25,
      gps_accuracy: null,
      gps_source: 'manual',
      gps_at: '2026-12-18T11:00:00.000Z',
    });
  });

  it('sem ponto válido não envia nada (não apaga o da nuvem)', () => {
    expect(assetGpsColumns({ _gps_accuracy: 8, _gps_source: 'sensor' })).toEqual({});
    expect(assetGpsColumns({ latitude: null, longitude: null })).toEqual({});
  });

  it('ponto legado sem trio envia só o par', () => {
    expect(assetGpsColumns({ latitude: -16.68, longitude: -49.25 })).toEqual({
      gps_lat: -16.68,
      gps_lng: -49.25,
    });
  });
});

describe('camposGpsDaNuvem — o pull devolve o trio no vocabulário do app', () => {
  it('traduz as colunas da nuvem', () => {
    expect(
      camposGpsDaNuvem({
        gps_accuracy: '12.50',
        gps_source: 'sensor',
        gps_at: '2026-12-18T10:00:00+00:00',
      })
    ).toEqual({
      _gps_accuracy: 12.5,
      _gps_source: 'sensor',
      _gps_at: '2026-12-18T10:00:00+00:00',
    });
  });

  it('mapCloudAssetRow leva o trio para o ativo', () => {
    const asset = mapCloudAssetRow({
      id: 'PK-1',
      tenantid: 'cicopal',
      filial: '010101 CICOPAL GO',
      gps_lat: -16.68,
      gps_lng: -49.25,
      gps_accuracy: 12.5,
      gps_source: 'manual',
      gps_at: '2026-12-18T10:00:00.000Z',
    });

    expect(asset._gps_accuracy).toBe(12.5);
    expect(asset._gps_source).toBe('manual');
    expect(asset._gps_at).toBe('2026-12-18T10:00:00.000Z');
  });

  it('linha antiga sem as colunas não inventa proveniência', () => {
    const asset = mapCloudAssetRow({
      id: 'PK-1',
      tenantid: 'cicopal',
      gps_lat: -16.68,
      gps_lng: -49.25,
    });

    expect(asset._gps_accuracy).toBeUndefined();
    expect(asset._gps_source).toBeUndefined();
    expect(asset._gps_at).toBeUndefined();
  });

  it('o lote local guarda o trio que desceu da nuvem', async () => {
    await db.local_assets.clear();
    await db.ativos.clear();
    const asset = mapCloudAssetRow({
      id: 'PK-1',
      primarykey: 'PK-1',
      tenantid: 'CICOPAL',
      filial: '010101 CICOPAL GO',
      gps_lat: -16.68,
      gps_lng: -49.25,
      gps_accuracy: 30,
      gps_source: 'sensor',
      gps_at: '2026-12-18T10:00:00.000Z',
    });
    await sqliteService.bulkInsertAssetsOfflineFirst([
      asset as unknown as Record<string, unknown>,
    ]);

    const row = await db.local_assets.get(['CICOPAL', 'PK-1']);
    expect(Number(row?._gps_accuracy)).toBe(30);
    expect(row?._gps_source).toBe('sensor');
    expect(row?._gps_at).toBe('2026-12-18T10:00:00.000Z');
  });
});

describe('conflito — quando a nuvem vence, a qualidade do ponto vem com ela', () => {
  const local = {
    id: 'PK-1',
    primarykey: 'PK-1',
    tenantid: 'CICOPAL',
    _is_synced: 0,
    _dataLeitura: '2026-12-17T09:00:00.000Z',
    ...PONTO_SENSOR,
    _gps_at: '2026-12-17T10:00:00.000Z',
  };
  const nuvem = {
    tenantid: 'CICOPAL',
    primarykey: 'PK-1',
    conferido: true,
    data_leitura: '2026-12-18T09:00:00.000Z',
    gps_lat: -16.7,
    gps_lng: -49.3,
    gps_accuracy: '9.25',
    gps_source: 'sensor',
    gps_at: '2026-12-18T08:30:00.000Z',
  };

  it('a subida adota o trio da nuvem', () => {
    const { gps } = resolverConflitoDeSubida(local, nuvem);
    expect(gps.enviar).toBe(false);
    expect(gps.adotar).toMatchObject({
      latitude: -16.7,
      longitude: -49.3,
      _gps_accuracy: 9.25,
      _gps_source: 'sensor',
      _gps_at: '2026-12-18T08:30:00.000Z',
    });
  });

  it('o merge do pull repõe o trio da nuvem no ponto vencedor', () => {
    const nuvemMapeada = mapCloudAssetRow(nuvem);
    const { registo } = mesclarConflitoPorCampo(nuvemMapeada, local as unknown as Asset);
    expect(Number(registo.latitude)).toBeCloseTo(-16.7);
    expect(Number(registo._gps_accuracy)).toBeCloseTo(9.25);
    expect(registo._gps_source).toBe('sensor');
    expect(registo._gps_at).toBe('2026-12-18T08:30:00.000Z');
  });
});

describe('item 3 — o andar não sai da altitude GPS', () => {
  const ler = (...partes: string[]) => readFileSync(join(process.cwd(), ...partes), 'utf8');

  it('App.tsx não converte altitude em andar no GPS do ativo', () => {
    const fonte = ler('src', 'App.tsx');
    expect(fonte).not.toContain('convertAltitudeToFloor');
    expect(fonte).not.toContain('_id_andar: andar');
    expect(fonte).not.toContain('Andar: ${andar}');
  });

  it('gpsUtils já não exporta convertAltitudeToFloor', () => {
    const fonte = ler('src', 'utils', 'gpsUtils.ts');
    expect(fonte).not.toContain('convertAltitudeToFloor');
  });

  it('a reposição do ponto no buffer não mexe no andar do cadastro', () => {
    const fonte = ler('src', 'utils', 'assetGps.ts');
    const bloco = fonte.slice(fonte.indexOf('reporPontoMaisRecente'));
    const ateFim = bloco.slice(0, bloco.indexOf('};'));
    expect(ateFim).not.toContain('_id_andar');
  });
});
