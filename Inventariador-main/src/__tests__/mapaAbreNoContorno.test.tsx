// @vitest-environment jsdom
// ============================================================================
// mapaAbreNoContorno.test.tsx — a vista abre NO contorno marcado à mão
//
// O mapa abria em «Todos os endereços»: mesmo com o endereço escolhido no
// inventário, a vista ficava na cidade e o desenho do operador não aparecia.
// Este teste monta o mapa com um endereço que só tem contorno (nenhuma leitura
// de GPS) e prova o que o utilizador pediu: o enquadramento é o do desenho e a
// colcha hexagonal é desenhada dentro dele.
// ============================================================================
import 'fake-indexeddb/auto';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { fireEvent, render, screen, cleanup } from '@testing-library/react';
import * as turf from '@turf/turf';
import { DatabaseMode } from '../types';

const fitBounds = vi.fn();
const fontes = new Map<string, unknown>();

vi.mock('maplibre-gl', () => {
  class MapaFalso {
    on = vi.fn((evento: string, cb: () => void) => {
      if (evento === 'load') cb();
    });
    remove = vi.fn();
    getSource = vi.fn((id: string) => fontes.get(id));
    addSource = vi.fn((id: string, spec: { data: unknown }) => {
      fontes.set(id, { setData: vi.fn() });
      fontes.set(`${id}::dados`, spec.data);
    });
    getLayer = vi.fn(() => undefined);
    addLayer = vi.fn();
    setLayoutProperty = vi.fn();
    setPaintProperty = vi.fn();
    fitBounds = fitBounds;
    setFilter = vi.fn();
    moveLayer = vi.fn();
    jumpTo = vi.fn();
    getZoom = vi.fn(() => 15);
  }
  return { default: { Map: MapaFalso } };
});

vi.mock('../services/sqliteService', () => ({
  db: {
    unit_configs: { toArray: vi.fn().mockResolvedValue([]) },
    local_assets: { each: vi.fn() },
    ativos: { where: vi.fn(() => ({ equals: vi.fn(() => ({ toArray: vi.fn().mockResolvedValue([]) })) })) }
  },
  sqliteService: { getFileStatus: vi.fn().mockResolvedValue({ status: 'OK', path: 'x' }) }
}));

vi.mock('../utils/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }
}));

import AssetMap from '../components/AssetMap';
import type { Asset } from '../types';
import { CHAVE_DOS_CONTORNOS, contornoDeCantos } from '../utils/contornoDoEndereco';

const UNIDADE = '010101 CICOPAL GO';
const LOCAL = '550670 ADMINISTRATIVO - 1 ANDAR - SL ARQUIVO - CDC 20412';

/** Retângulo de ~21 m por ~33 m desenhado no mapa (cantos à mão). */
const CANTOS = [
  { lat: -16.7051, lng: -49.0912, origem: 'mapa' as const, lidoEm: '2026-12-11T10:00:00.000Z' },
  { lat: -16.7051, lng: -49.091, origem: 'mapa' as const, lidoEm: '2026-12-11T10:01:00.000Z' },
  { lat: -16.7054, lng: -49.091, origem: 'mapa' as const, lidoEm: '2026-12-11T10:02:00.000Z' },
  { lat: -16.7054, lng: -49.0912, origem: 'mapa' as const, lidoEm: '2026-12-11T10:03:00.000Z' }
];

const CONTORNO = turf.polygon([
  [
    [-49.0912, -16.7051],
    [-49.091, -16.7051],
    [-49.091, -16.7054],
    [-49.0912, -16.7054],
    [-49.0912, -16.7051]
  ]
]);

beforeEach(() => {
  cleanup();
  fitBounds.mockClear();
  fontes.clear();
  window.localStorage.clear();
  const contorno = contornoDeCantos(LOCAL, UNIDADE, CANTOS);
  expect(contorno).not.toBeNull();
  window.localStorage.setItem(CHAVE_DOS_CONTORNOS, JSON.stringify({ [`${UNIDADE}::${LOCAL}`]: contorno }));
});

afterEach(() => cleanup());

describe('mapa — a vista abre no contorno marcado à mão', () => {
  it('enquadra o desenho do endereço escolhido, mesmo sem leituras de GPS', () => {
    render(
      <AssetMap
        assets={[]}
        onBack={vi.fn()}
        databaseMode={DatabaseMode.SUPABASE}
        initialMode="ADDRESS"
        initialLocation={LOCAL}
        tenantid="TENANT1"
        filial={UNIDADE}
      />
    );

    expect(fitBounds).toHaveBeenCalled();
    const [limites] = fitBounds.mock.calls[fitBounds.mock.calls.length - 1] as [
      [[number, number], [number, number]]
    ];
    const [[minLng, minLat], [maxLng, maxLat]] = limites;
    // O enquadramento é o do desenho, não o do país nem o da cidade.
    expect(minLng).toBeCloseTo(-49.0912, 4);
    expect(maxLng).toBeCloseTo(-49.091, 4);
    expect(minLat).toBeCloseTo(-16.7054, 4);
    expect(maxLat).toBeCloseTo(-16.7051, 4);
    expect(turf.area(CONTORNO)).toBeGreaterThan(600);
  });

  it('desenha a colcha hexagonal dentro do contorno e mostra a área em m²', () => {
    render(
      <AssetMap
        assets={[]}
        onBack={vi.fn()}
        databaseMode={DatabaseMode.SUPABASE}
        initialMode="ADDRESS"
        initialLocation={LOCAL}
        tenantid="TENANT1"
        filial={UNIDADE}
      />
    );

    const colcha = fontes.get('areas-colcha-source::dados') as
      | { features: Array<{ geometry: unknown }> }
      | undefined;
    expect(colcha).toBeTruthy();
    expect(colcha?.features.length).toBeGreaterThan(0);
    for (const celula of colcha?.features ?? []) {
      expect(turf.booleanPointInPolygon(turf.centroid(celula as never), CONTORNO)).toBe(true);
    }

    const cartao = screen.getByTestId('card-resumo-area');
    expect(cartao.textContent).toContain(LOCAL);
    expect(cartao.textContent).toContain(`${Math.round(turf.area(CONTORNO)).toLocaleString('pt-BR')} m²`);
  });

  it('todo ativo inventariado dentro do contorno conta no perímetro, mesmo com precisão acima de 20 m', () => {
    const ativo = (id: string, lat: number, lng: number, accuracy: number): Asset =>
      ({
        id,
        primarykey: id,
        tenantid: 'TENANT1',
        filial: UNIDADE,
        _localMaster: LOCAL,
        _conferido: true,
        latitude: lat,
        longitude: lng,
        gps_lat: lat,
        gps_lng: lng,
        _gps_accuracy: accuracy,
        _gps_source: 'sensor',
        _gps_at: '2026-12-11T11:00:00.000Z'
      }) as unknown as Asset;

    render(
      <AssetMap
        assets={[
          ativo('bom', -16.7052, -49.0911, 8),
          ativo('impreciso-dentro', -16.7053, -49.09115, 65),
          // ~22 m a sul da parede do fundo, com precisão de 5 m: está fora.
          ativo('fora', -16.7056, -49.0911, 5)
        ]}
        onBack={vi.fn()}
        databaseMode={DatabaseMode.SUPABASE}
        initialMode="ADDRESS"
        initialLocation={LOCAL}
        tenantid="TENANT1"
        filial={UNIDADE}
      />
    );

    fireEvent.click(screen.getByLabelText('Informações do mapa'));
    const texto = document.body.textContent ?? '';
    // Os dois ativos dentro do desenho (incluindo o de 65 m) contam no perímetro.
    expect(texto).toContain('Dentro do contorno 2 de 3');
    expect(texto).toContain('1 fora do contorno');
    expect(texto).not.toContain('leituras acima de 20 m');
  });

  it('o contorno decide mesmo acima de 150 m: leitura alta não vira «sem GPS»', () => {
    const ativo = (id: string, lat: number, lng: number, accuracy: number): Asset =>
      ({
        id,
        primarykey: id,
        tenantid: 'TENANT1',
        filial: UNIDADE,
        _localMaster: LOCAL,
        _conferido: true,
        latitude: lat,
        longitude: lng,
        gps_lat: lat,
        gps_lng: lng,
        _gps_accuracy: accuracy,
        _gps_source: 'sensor',
        _gps_at: '2026-12-11T11:00:00.000Z'
      }) as unknown as Asset;

    render(
      <AssetMap
        assets={[
          // Dentro do desenho, com precisão acima do limite de descarte.
          ativo('dentro-acima-150', -16.7052, -49.0911, 200),
          // ~22 m a sul da parede do fundo, também com precisão acima de 150 m.
          ativo('fora-acima-150', -16.7056, -49.0911, 200)
        ]}
        onBack={vi.fn()}
        databaseMode={DatabaseMode.SUPABASE}
        initialMode="ADDRESS"
        initialLocation={LOCAL}
        tenantid="TENANT1"
        filial={UNIDADE}
      />
    );

    fireEvent.click(screen.getByLabelText('Informações do mapa'));
    const texto = document.body.textContent ?? '';
    expect(texto).toContain('Dentro do contorno 1 de 2');
    expect(texto).toContain('1 fora do contorno');
  });

  it('a leitura acima de 150 m no contorno conta como ponto: não aparece o aviso de «sem leituras GPS»', () => {
    const ativo = {
      id: 'alta-dentro',
      primarykey: 'alta-dentro',
      tenantid: 'TENANT1',
      filial: UNIDADE,
      _localMaster: LOCAL,
      _conferido: true,
      latitude: -16.7052,
      longitude: -49.0911,
      gps_lat: -16.7052,
      gps_lng: -49.0911,
      _gps_accuracy: 200,
      _gps_source: 'sensor',
      _gps_at: '2026-12-11T11:00:00.000Z'
    } as unknown as Asset;

    render(
      <AssetMap
        assets={[ativo]}
        onBack={vi.fn()}
        databaseMode={DatabaseMode.SUPABASE}
        initialMode="ADDRESS"
        initialLocation={LOCAL}
        tenantid="TENANT1"
        filial={UNIDADE}
      />
    );

    expect(screen.queryByText(/Sem leituras GPS neste inventário/i)).toBeNull();
    fireEvent.click(screen.getByLabelText('Informações do mapa'));
    expect(document.body.textContent ?? '').toContain('Dentro do contorno 1 de 1');
  });
});
