// @vitest-environment jsdom
// Regressão: o overlay "Inicializando MapLibre GL" ficava preso no APK porque
// o UnitConfigurator só marcava o mapa como pronto no evento 'load', que espera
// pelos tiles raster (OSM/Esri). Offline ou com a rede lenta, 'load' nunca
// chega. O mapa tem de ficar pronto com 'style.load', sem 'load'.
import { describe, it, expect, vi } from 'vitest';
import React from 'react';
import { createRoot } from 'react-dom/client';
import UnitConfigurator from '../components/UnitConfigurator';
import type { User } from '../types';

const estado = vi.hoisted(() => ({
  mapas: [] as Array<{ disparar: (evento: string) => void }>
}));

vi.mock('maplibre-gl', () => {
  class MapaFalso {
    handlers: Record<string, Array<(e?: unknown) => void>> = {};
    on = vi.fn((evento: string, cb: (e?: unknown) => void) => {
      (this.handlers[evento] ||= []).push(cb);
      return this;
    });
    disparar = (evento: string) => {
      for (const cb of this.handlers[evento] || []) cb();
    };
    remove = vi.fn();
    getSource = vi.fn(() => undefined);
    addSource = vi.fn();
    addLayer = vi.fn();
    setLayoutProperty = vi.fn();
    flyTo = vi.fn();
    zoomIn = vi.fn();
    zoomOut = vi.fn();
    constructor() {
      estado.mapas.push(this);
    }
  }
  return { default: { Map: MapaFalso, Marker: class {} } };
});

vi.mock('../services/supabaseService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/supabaseService')>();
  return {
    ...actual,
    saveUnitConfig: vi.fn(async () => true),
    saveUnitConfigFlags: vi.fn(async () => true)
  };
});

const ADMIN: User = { tenantid: 'CICOPAL', email: 'admin@gbr.com', role: 'ADMIN' } as unknown as User;

async function until<T>(probe: () => T | undefined, timeoutMs = 6000, stepMs = 50): Promise<T> {
  const start = Date.now();
  let last: T | undefined;
  while (Date.now() - start < timeoutMs) {
    last = probe();
    if (last !== undefined) return last;
    await new Promise((r) => setTimeout(r, stepMs));
  }
  return probe() as T;
}

describe('UnitConfigurator — mapa local pronto sem evento load', () => {
  it('sai do overlay de inicialização quando o estilo carrega (load nunca dispara)', async () => {
    localStorage.clear();
    sessionStorage.clear();
    localStorage.setItem('app_database_mode', 'INTERNAL');
    estado.mapas = [];

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    try {
      root.render(
        React.createElement(UnitConfigurator, {
          user: ADMIN,
          units: ['010105 CICOPAL PA'],
          onBack: () => {},
          initialUnit: '010105 CICOPAL PA'
        })
      );

      // O mapa é construído e o overlay de espera aparece.
      const mapa = await until(() => estado.mapas[0]);
      expect(mapa).toBeTruthy();
      expect(container.textContent).toContain('Inicializando MapLibre GL');

      // Simula o estilo local carregado. O evento 'load' nunca é disparado,
      // como acontece offline com os tiles raster em falta.
      mapa.disparar('style.load');

      const saiu = await until(() =>
        container.textContent?.includes('Inicializando MapLibre GL') ? undefined : true
      );
      expect(saiu).toBe(true);
      expect(container.querySelector('#gbr-unit-map')).not.toBeNull();
    } finally {
      root.unmount();
      container.remove();
    }
  }, 20000);
});
