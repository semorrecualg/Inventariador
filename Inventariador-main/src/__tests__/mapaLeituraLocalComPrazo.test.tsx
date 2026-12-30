// @vitest-environment jsdom
// src/__tests__/mapaLeituraLocalComPrazo.test.tsx
// REGRA DE OURO no MAPA DE CALOR: a leitura dos ativos da base local tem
// prazo. Uma base que não responde mostra «Falha ao Ler a Base Local» com
// «Tentar novamente» — nunca o aviso «Carregando ativos…» para sempre.
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import React from 'react';
import { render, screen, cleanup, act } from '@testing-library/react';
import AssetMap from '../components/AssetMap';
import { DatabaseMode, type Asset } from '../types';
import { PRAZO_DE_LEITURA_MS } from '../utils/prazoDeLeitura';

vi.mock('maplibre-gl', () => {
  class MapaFalso {
    on = vi.fn((evento: string, cb: () => void) => {
      if (evento === 'load') cb();
    });
    remove = vi.fn();
    getSource = vi.fn(() => undefined);
    addSource = vi.fn();
    getLayer = vi.fn(() => undefined);
    addLayer = vi.fn();
    setLayoutProperty = vi.fn();
    setPaintProperty = vi.fn();
    fitBounds = vi.fn();
    setFilter = vi.fn();
  }
  return { default: { Map: MapaFalso } };
});

const ativos = vi.hoisted(() => ({ toArray: vi.fn() }));

vi.mock('../services/localDbService', () => ({
  localDb: { unitConfigs: { toArray: vi.fn().mockResolvedValue([]) } },
  readVirtualSnapshot: vi.fn().mockResolvedValue(null)
}));

vi.mock('../services/sqliteService', () => ({
  db: {
    ativos: {
      where: vi.fn(() => ({ equals: vi.fn(() => ({ toArray: ativos.toArray })) }))
    },
    unit_configs: { toArray: vi.fn().mockResolvedValue([]) },
    local_assets: { each: vi.fn() }
  },
  sqliteService: { getFileStatus: vi.fn().mockResolvedValue({ status: 'OK', path: 'x' }) }
}));

const UNIDADE = '010101 CICOPAL GO';

const mapa = () => (
  <AssetMap
    assets={[] as Asset[]}
    onBack={vi.fn()}
    databaseMode={DatabaseMode.SUPABASE}
    initialMode="ADDRESS"
    tenantid="TENANT1"
    filial={UNIDADE}
    filiaisConhecidas={[UNIDADE]}
  />
);

beforeEach(() => {
  ativos.toArray.mockReset();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('MAPA DE CALOR — leitura local com prazo', () => {
  it('base local que não responde não fica a carregar: aviso com «Tentar novamente»', async () => {
    vi.useFakeTimers();
    ativos.toArray.mockReturnValue(new Promise(() => {}));

    render(mapa());

    await act(async () => {
      await vi.advanceTimersByTimeAsync(PRAZO_DE_LEITURA_MS + 500);
    });

    expect(screen.queryByText(/carregando ativos do banco local/i)).toBeNull();
    expect(screen.getByText(/falha ao ler a base local/i)).toBeTruthy();
    expect(screen.getByText(/não respondeu em 20 s/i)).toBeTruthy();
    expect(screen.getByRole('button', { name: /tentar novamente/i })).toBeTruthy();
  });

  it('a base responde: o aviso de falha não aparece', async () => {
    ativos.toArray.mockResolvedValue([
      { id: 'a1', _conferido: true, _localMaster: 'Rua A', latitude: -23.55, longitude: -46.63 }
    ]);

    render(mapa());

    await act(async () => {});
    expect(screen.queryByText(/falha ao ler a base local/i)).toBeNull();
  });
});
