// @vitest-environment jsdom
// ============================================================================
// assetDetailPinoManual.test.tsx — ajuste manual do pino do ativo no satélite.
//
// Dentro de um galpão o GPS erra mais do que a sala. A ficha ganha «Ajustar no
// mapa de satélite»: o pino move-se, o ponto fica com origem `manual`, sem
// precisão de sensor, e o ponto anterior fica no histórico. Ao salvar, o
// `onUpdate` leva o ponto manual (o App não volta a pedir GPS ao sensor).
// ============================================================================
import 'fake-indexeddb/auto';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';
import { render, fireEvent, act, cleanup } from '@testing-library/react';

vi.stubEnv('VITE_SUPABASE_URL', 'https://fake.supabase.co');
vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'fake-anon-key');

const controle = vi.hoisted(() => ({
  mapas: [] as Array<{ disparar: (evento: string, payload?: unknown) => void }>
}));

vi.mock('maplibre-gl', () => {
  class MapaFalso {
    private handlers = new Map<string, Array<(payload?: unknown) => void>>();
    addControl = vi.fn();
    remove = vi.fn();
    constructor() {
      controle.mapas.push({
        disparar: (evento, payload) => {
          for (const cb of this.handlers.get(evento) ?? []) cb(payload);
        }
      });
    }
    on(evento: string, cb: (payload?: unknown) => void) {
      const lista = this.handlers.get(evento) ?? [];
      lista.push(cb);
      this.handlers.set(evento, lista);
      return this;
    }
  }
  class MarcadorFalso {
    private posicao: [number, number] = [0, 0];
    setLngLat(pos: [number, number]) {
      this.posicao = pos;
      return this;
    }
    getLngLat() {
      return { lng: this.posicao[0], lat: this.posicao[1] };
    }
    addTo() {
      return this;
    }
    on() {
      return this;
    }
    remove() {}
  }
  class ControleFalso {}
  return { default: { Map: MapaFalso, Marker: MarcadorFalso, NavigationControl: ControleFalso } };
});

vi.mock('qrcode.react', () => ({ QRCodeSVG: () => null }));
vi.mock('../utils/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }
}));
vi.mock('../services/syncService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/syncService')>();
  return {
    ...actual,
    processDataSyncQueue: vi.fn().mockResolvedValue({ success: true, processedCount: 0 })
  };
});

import AssetDetail from '../components/AssetDetail';
import { db } from '../services/sqliteService';
import { DatabaseMode } from '../types';
import type { Asset } from '../types';

const LAT_ANTIGA = -16.7075;
const LNG_ANTIGA = -49.1068;
const LAT_NOVA = -16.70762;
const LNG_NOVA = -49.10671;

const ativo = (over: Record<string, unknown> = {}): Asset =>
  ({
    id: '01010100000005000001',
    tenantid: 'CICOPAL',
    filial: '010101 CICOPAL GO',
    primarykey: '01010100000005000001',
    etiqueta: '000420',
    status: 'CONFERIDO',
    qt: 1,
    descricaodoativo: 'ARQUIVO',
    endereco: '010101 CICOPAL GO',
    latitude: LAT_ANTIGA,
    longitude: LNG_ANTIGA,
    gps_lat: LAT_ANTIGA,
    gps_lng: LNG_ANTIGA,
    _gps_source: 'sensor',
    _gps_accuracy: 18,
    _gps_at: '2026-12-18T10:00:00.000Z',
    _conferido: 1,
    _is_synced: 0,
    _is_deleted: 0,
    _history: [],
    ...over
  }) as unknown as Asset;

const ficha = (asset: Asset, opts: { readOnly?: boolean; onUpdate?: (a: Asset) => void } = {}) =>
  render(
    <AssetDetail
      assets={[asset]}
      initialAssetId={String(asset.id)}
      onBack={() => {}}
      onUpdate={(a) => opts.onUpdate?.(a)}
      onBulkUpdate={() => {}}
      editableFields={[]}
      uniqueEnderecos={[]}
      uniqueCentrosDeCusto={[]}
      qrCodeFields={[]}
      readOnly={opts.readOnly ?? false}
      unit="010101 CICOPAL GO"
      databaseMode={DatabaseMode.SUPABASE}
    />
  );

beforeEach(async () => {
  controle.mapas.length = 0;
  await db.ativos.clear();
  sessionStorage.clear();
});

describe('AssetDetail — ajuste manual do pino no satélite', () => {
  it('abre o mapa, grava o pino tocado e salva o ativo com origem manual', () => {
    const gravados: Asset[] = [];
    const { getByText, queryByRole, container } = ficha(ativo(), {
      onUpdate: (a) => gravados.push(a)
    });

    expect(container.textContent).toContain('GPS ±18 m · QUALIDADE MÉDIA');

    fireEvent.click(getByText('Ajustar no mapa de satélite'));
    expect(queryByRole('dialog', { name: 'Ajustar posição do ativo no mapa de satélite' })).toBeTruthy();

    const mapa = controle.mapas[controle.mapas.length - 1];
    act(() => {
      mapa.disparar('click', { lngLat: { lat: LAT_NOVA, lng: LNG_NOVA } });
    });

    fireEvent.click(getByText('Gravar pino'));

    expect(queryByRole('dialog', { name: 'Ajustar posição do ativo no mapa de satélite' })).toBeNull();
    expect(container.textContent).toContain('PINO MANUAL NO MAPA DE SATÉLITE');

    fireEvent.click(getByText('SALVAR E CONFERIR'));

    const salvo = gravados.at(-1);
    expect(salvo).toBeTruthy();
    expect(salvo?.latitude).toBeCloseTo(LAT_NOVA, 6);
    expect(salvo?.longitude).toBeCloseTo(LNG_NOVA, 6);
    expect(salvo?.gps_lat).toBeCloseTo(LAT_NOVA, 6);
    expect(salvo?.gps_lng).toBeCloseTo(LNG_NOVA, 6);
    expect(salvo?._gps_source).toBe('manual');
    expect(salvo?._gps_accuracy).toBeNull();
    expect(salvo?._gps_at).toBeTruthy();
    const historico = JSON.stringify(salvo?._history);
    expect(historico).toContain('AJUSTE MANUAL DE POSIÇÃO');
    expect(historico).toContain('ponto anterior');
  });

  it('cancelar o mapa mantém o ponto GPS original', () => {
    const { container, getByText, queryByRole } = ficha(ativo());

    fireEvent.click(getByText('Ajustar no mapa de satélite'));
    fireEvent.click(getByText('Cancelar'));

    expect(queryByRole('dialog', { name: 'Ajustar posição do ativo no mapa de satélite' })).toBeNull();
    expect(container.textContent).toContain('GPS ±18 m · QUALIDADE MÉDIA');
  });

  it('não oferece o ajuste no mapa em ficha só de leitura', () => {
    const { queryByText } = ficha(ativo(), { readOnly: true });
    expect(queryByText('Ajustar no mapa de satélite')).toBeNull();
    cleanup();
  });
});
