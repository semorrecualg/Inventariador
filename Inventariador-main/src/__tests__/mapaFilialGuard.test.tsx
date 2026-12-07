// @vitest-environment jsdom
// src/__tests__/mapaFilialGuard.test.tsx
// Item 6 da agenda — verificação de filial no destino: sem filial o mapa não
// abre em silêncio (deep-link `#/map`, Dashboard sem contexto, sessão sem
// unidade): mostra o aviso e devolve ao contrato pelo Voltar.
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import React from 'react';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import AssetMap from '../components/AssetMap';
import { AppScreen, DatabaseMode, type Asset } from '../types';
import { telaDoEstado } from '../router/routes';

const estado = vi.hoisted(() => ({ mapas: 0 }));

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
    constructor() {
      estado.mapas += 1;
    }
  }
  return { default: { Map: MapaFalso } };
});

vi.mock('../services/localDbService', () => ({
  localDb: { unitConfigs: { toArray: vi.fn().mockResolvedValue([]) } },
  readVirtualSnapshot: vi.fn().mockResolvedValue(null)
}));

vi.mock('../services/sqliteService', () => ({
  db: {
    unit_configs: { toArray: vi.fn().mockResolvedValue([]) },
    local_assets: { each: vi.fn() }
  },
  sqliteService: { getFileStatus: vi.fn().mockResolvedValue({ status: 'OK', path: 'x' }) }
}));

beforeEach(() => {
  estado.mapas = 0;
  cleanup();
});

afterEach(cleanup);

const ATIVOS = [
  { id: 'a1', _conferido: true, _localMaster: 'Rua A', latitude: -23.5505, longitude: -46.6333, _id_andar: 0 }
] as unknown as Asset[];

describe('MAPA DE CALOR — guarda de filial no destino', () => {
  it('sem filial: aviso em vez do mapa, e o Voltar devolve ao contrato', () => {
    const onBack = vi.fn();
    const { container } = render(
      <AssetMap assets={[]} onBack={onBack} databaseMode={DatabaseMode.SUPABASE} />
    );

    // Mensagem, nunca o mapa em silêncio.
    expect(screen.getByText('Mapa sem filial')).toBeTruthy();
    expect(container.querySelector('#gbr-asset-map')).toBeNull();
    expect(estado.mapas).toBe(0);

    fireEvent.click(screen.getByRole('button', { name: /voltar ao contrato/i }));
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('com filial: o mapa abre e o aviso não aparece', () => {
    const { container } = render(
      <AssetMap
        assets={ATIVOS}
        onBack={vi.fn()}
        databaseMode={DatabaseMode.SUPABASE}
        initialMode="ADDRESS"
        tenantid="TENANT1"
        filial="010101 CICOPAL GO"
        filiaisConhecidas={['010101 CICOPAL GO']}
      />
    );

    expect(screen.queryByText('Mapa sem filial')).toBeNull();
    expect(screen.queryByText('Filial desconhecida')).toBeNull();
    expect(container.querySelector('#gbr-asset-map')).not.toBeNull();
    expect(estado.mapas).toBe(1);
  });

  it('filial desconhecida: aviso próprio e o mapa nem constrói', () => {
    const onBack = vi.fn();
    const { container } = render(
      <AssetMap
        assets={ATIVOS}
        onBack={onBack}
        databaseMode={DatabaseMode.SUPABASE}
        initialMode="ADDRESS"
        tenantid="TENANT1"
        filial="999999 UNIDADE FANTASMA"
        filiaisConhecidas={['010101 CICOPAL GO']}
      />
    );

    expect(screen.getByText('Filial desconhecida')).toBeTruthy();
    expect(screen.getByText(/não existe nesta base/)).toBeTruthy();
    expect(container.querySelector('#gbr-asset-map')).toBeNull();
    expect(estado.mapas).toBe(0);

    fireEvent.click(screen.getByRole('button', { name: /voltar ao contrato/i }));
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('lista vazia não bloqueia (base ainda a carregar)', () => {
    // `companies` vazio não é prova de nada: a comparação só vale com lista
    // não-vazia, senão o mapa legítimo caía no aviso durante a carga.
    const { container } = render(
      <AssetMap
        assets={ATIVOS}
        onBack={vi.fn()}
        databaseMode={DatabaseMode.SUPABASE}
        initialMode="ADDRESS"
        tenantid="TENANT1"
        filial="010101 CICOPAL GO"
        filiaisConhecidas={[]}
      />
    );

    expect(screen.queryByText('Filial desconhecida')).toBeNull();
    expect(container.querySelector('#gbr-asset-map')).not.toBeNull();
    expect(estado.mapas).toBe(1);
  });

  it('deep-link `#/map` move o estado para a tela guardada', () => {
    // É este o caminho real do hash até o `screen` (`telaDoEstado`, sem passar
    // pela `validateAndPushRoute` do pushScreen): cai no ASSET_MAP — que tem a
    // guarda acima. Se alguém desviar a rota, este teste obriga a levar a
    // guarda junto.
    expect(telaDoEstado('#/map')).toBe(AppScreen.ASSET_MAP);
  });

  it('o App alimenta a filial da unidade ativa e a lista de conhecidas', () => {
    const fonte = readFileSync(join(process.cwd(), 'src', 'App.tsx'), 'utf8');
    expect(fonte).toContain('filial={selectedUnit || undefined}');
    expect(fonte).toContain('filiaisConhecidas={inventory.companies}');
  });
});
