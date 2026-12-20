// @vitest-environment jsdom
// src/__tests__/enderecoFisicoOffline.test.tsx
// Campo sem rede: o ENDEREÇO FÍSICO não pode ficar bloqueado à espera da nuvem.
// A âncora local da unidade (local_unit_configs) desbloqueia o ecrã, e o
// contorno grava e lê no armazenamento do aparelho sem tocar a rede.
import 'fake-indexeddb/auto';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { render, screen, cleanup, fireEvent, act } from '@testing-library/react';

const getLocationsWithStats = vi.hoisted(() => vi.fn());
const getCurrentLocation = vi.hoisted(() => vi.fn());

const controle = vi.hoisted(() => ({ mapas: [] as Array<{ disparar: (evento: string, payload?: unknown) => void }> }));

vi.mock('maplibre-gl', () => {
  class MapaFalso {
    private handlers = new Map<string, Array<(payload?: unknown) => void>>();
    private fontes = new Map<string, { setData: ReturnType<typeof vi.fn> }>();
    private camadas = new Set<string>();
    setStyle = vi.fn();
    setCenter = vi.fn();
    flyTo = vi.fn();
    getZoom = vi.fn(() => 18);
    remove = vi.fn();
    attributionControl = { compact: true };
    touchZoomRotate = { disableRotation: vi.fn() };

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
      if (evento === 'load') cb();
      return this;
    }
    getSource(id: string) {
      return this.fontes.get(id);
    }
    addSource(id: string) {
      this.fontes.set(id, { setData: vi.fn() });
      return this;
    }
    getLayer(id: string) {
      return this.camadas.has(id) ? {} : undefined;
    }
    addLayer(camada: { id: string }) {
      this.camadas.add(camada.id);
      return this;
    }
  }
  class MarcadorFalso {
    private element: HTMLElement;
    constructor(opcoes?: { element?: HTMLElement }) {
      this.element = opcoes?.element ?? document.createElement('div');
    }
    setLngLat() {
      return this;
    }
    getLngLat() {
      return { lat: 0, lng: 0 };
    }
    getElement() {
      return this.element;
    }
    on() {
      return this;
    }
    addTo() {
      return this;
    }
    remove() {}
  }
  return { default: { Map: MapaFalso, Marker: MarcadorFalso } };
});

vi.mock('../services/localDbService', () => ({
  localDb: { assets: { getLocationsWithStats } }
}));

vi.mock('../utils/gpsUtils', () => ({
  getCurrentLocation: (...args: unknown[]) => getCurrentLocation(...args)
}));

vi.mock('../utils/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }
}));

import AddressSelector from '../components/AddressSelector';
import { fetchUnitConfigs } from '../services/supabaseService';
import { normalizeKey } from '../utils/schema';
import { carregarContorno, contornoDeCantos, gravarContorno, type CantoMarcado } from '../utils/contornoDoEndereco';

const UNIDADE = '010101 CICOPAL GO';
const ENDERECO = 'SALA 101';
const OPERADOR = { email: 'operador@gbr.com' } as unknown as Parameters<typeof AddressSelector>[0]['user'];

const CANTOS: Array<[number, number]> = [
  [-16.7051, -49.0912],
  [-16.7051, -49.0911],
  [-16.7052, -49.0911],
  [-16.7052, -49.0912]
];

const canto = (lat: number, lng: number): CantoMarcado => ({
  lat,
  lng,
  origem: 'mapa',
  lidoEm: '2026-12-18T12:00:00.000Z'
});

let fetchEspiao: ReturnType<typeof vi.fn>;

const semRede = () => {
  Object.defineProperty(window.navigator, 'onLine', { value: false, configurable: true });
};

const ancoraLocal = async () => {
  const configs = await fetchUnitConfigs('CICOPAL');
  return configs.find(c => normalizeKey(c.unit_id || c.filial || '') === normalizeKey(UNIDADE)) ?? null;
};

const tocarNoMapa = (lat: number, lng: number) => {
  const mapa = controle.mapas[controle.mapas.length - 1];
  act(() => {
    mapa.disparar('click', { lngLat: { lat, lng } });
  });
};

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  controle.mapas.length = 0;
  getLocationsWithStats.mockReset();
  getLocationsWithStats.mockResolvedValue([
    { displayName: ENDERECO, total: 4, checked: 1, locKey: 'A' }
  ]);
  getCurrentLocation.mockReset();
  getCurrentLocation.mockResolvedValue(null);

  // O pior caso de campo: modo nuvem gravado, aparelho sem rede e pedidos a falhar.
  semRede();
  localStorage.setItem('app_database_mode', 'SUPABASE');
  localStorage.setItem('local_unit_configs', JSON.stringify({
    [`CICOPAL_${UNIDADE}`]: {
      tenantid: 'CICOPAL',
      filial: UNIDADE,
      unit_id: UNIDADE,
      lat: -16.706719,
      lng: -49.106422,
      radius_meters: 500,
      is_active: true
    }
  }));
  fetchEspiao = vi.fn(() => Promise.reject(new Error('sem rede')));
  vi.stubGlobal('fetch', fetchEspiao);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  Object.defineProperty(window.navigator, 'onLine', { value: true, configurable: true });
  localStorage.clear();
});

describe('ENDEREÇO FÍSICO offline com âncora local', () => {
  it('a âncora local da unidade desbloqueia o ecrã sem rede e sem chamar a nuvem', async () => {
    const unitConfig = await ancoraLocal();
    expect(unitConfig).not.toBeNull();
    expect(Number(unitConfig?.lat)).toBeCloseTo(-16.706719);

    const contorno = contornoDeCantos(ENDERECO, UNIDADE, CANTOS.map(([lat, lng]) => canto(lat, lng)));
    if (!contorno) throw new Error('contorno de teste não fechou');
    gravarContorno(UNIDADE, ENDERECO, contorno);

    const aoEscolher = vi.fn();
    render(
      <AddressSelector
        selectedUnit={UNIDADE}
        unitConfig={unitConfig}
        user={OPERADOR}
        onSelect={aoEscolher}
        onBack={vi.fn()}
      />
    );

    const cartao = await screen.findByRole('button', { name: ENDERECO });
    expect(cartao.textContent).toContain('Contorno mapeado');
    expect(screen.queryByText('GPS Âncora Pendente')).toBeNull();
    expect((cartao as HTMLButtonElement).disabled).toBe(false);

    fireEvent.click(cartao);
    expect(aoEscolher).toHaveBeenCalledWith(ENDERECO);
    expect(fetchEspiao).not.toHaveBeenCalled();
  });

  it('sem âncora local o mesmo ecrã offline continua bloqueado', async () => {
    render(
      <AddressSelector
        selectedUnit={UNIDADE}
        unitConfig={null}
        user={OPERADOR}
        onSelect={vi.fn()}
        onBack={vi.fn()}
      />
    );

    const cartao = await screen.findByRole('button', { name: ENDERECO });
    expect(screen.getByText('GPS Âncora Pendente')).toBeTruthy();
    expect((cartao as HTMLButtonElement).disabled).toBe(true);
  });

  it('marca os cantos, grava o contorno e lê-o de novo sem rede', async () => {
    const unitConfig = await ancoraLocal();
    const aoEscolher = vi.fn();
    const props = {
      selectedUnit: UNIDADE,
      unitConfig,
      user: OPERADOR,
      onBack: vi.fn()
    } as const;

    const { unmount } = render(<AddressSelector {...props} onSelect={aoEscolher} />);

    const cartao = await screen.findByRole('button', { name: ENDERECO });
    expect(cartao.textContent).toContain('Sem contorno');
    fireEvent.click(cartao);

    // Abre o ecrã de marcar cantos, offline.
    expect(await screen.findByText('Mapear contorno')).toBeTruthy();
    // O contorno novo abre no passo 1 (correção do desvio do GPS); sem leitura
    // de sensor neste teste, salta-se a correção e marcam-se os cantos.
    fireEvent.click(screen.getByRole('button', { name: /Saltar esta correção/i }));
    // Um só modo: tocar no mapa coloca o pino e «Marcar canto N» grava e avança.
    for (const [lat, lng] of CANTOS) {
      tocarNoMapa(lat, lng);
      fireEvent.click(screen.getByRole('button', { name: /Marcar canto \d+/ }));
    }
    expect(screen.getByText('CONTORNO PRONTO')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Gravar contorno e abrir inventário/i }));

    // Grava no aparelho e abre o inventário.
    expect(aoEscolher).toHaveBeenCalledWith(ENDERECO);
    const gravado = carregarContorno(UNIDADE, ENDERECO);
    expect(gravado).not.toBeNull();
    expect(gravado?.mapeado).toBe(true);
    expect(gravado?.perimetro?.type).toBe('Polygon');
    expect(localStorage.getItem('gbr_contornos_endereco_v1')).toContain('Polygon');
    expect(fetchEspiao).not.toHaveBeenCalled();

    // Novo arranque offline: lê o contorno do aparelho e abre direto.
    unmount();
    render(<AddressSelector {...props} onSelect={aoEscolher} />);
    const cartaoLido = await screen.findByRole('button', { name: ENDERECO });
    expect(cartaoLido.textContent).toContain('Contorno mapeado');
    expect(carregarContorno(UNIDADE, ENDERECO)?.local_id).toBe(gravado?.local_id);
    fireEvent.click(cartaoLido);
    expect(aoEscolher).toHaveBeenCalledTimes(2);
    expect(fetchEspiao).not.toHaveBeenCalled();
  });
});
