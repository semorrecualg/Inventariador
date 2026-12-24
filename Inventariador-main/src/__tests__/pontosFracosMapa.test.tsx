// @vitest-environment jsdom
// ============================================================================
// pontosFracosMapa.test.tsx — lista de «pontos fracos» no mapa de calor
//
// O auditor precisa de saber onde voltar a medir: ativos com GPS de precisão
// fraca (acima de 25 m) ou com pino manual. A lista usa a mesma população e os
// mesmos filtros do mapa; sintético e ruído acima de 150 m ficam de fora.
// ============================================================================
import 'fake-indexeddb/auto';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { render, screen, cleanup, fireEvent, within } from '@testing-library/react';
import { DatabaseMode, type Asset } from '../types';

const mapaControle = vi.hoisted(() => ({
  instancias: [] as Array<{ flyTo: ReturnType<typeof vi.fn> }>
}));

vi.mock('maplibre-gl', () => {
  class MapaFalso {
    flyTo = vi.fn();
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
    jumpTo = vi.fn();
    getZoom = vi.fn(() => 17);
    setFilter = vi.fn();
    moveLayer = vi.fn();
    constructor() {
      mapaControle.instancias.push({ flyTo: this.flyTo });
    }
  }
  return { default: { Map: MapaFalso } };
});

vi.mock('../services/sqliteService', () => ({
  db: {
    unit_configs: { toArray: vi.fn().mockResolvedValue([]) },
    local_assets: { each: vi.fn() },
    ativos: {
      where: vi.fn(() => ({
        equals: vi.fn(() => ({ toArray: vi.fn().mockResolvedValue([]) }))
      }))
    }
  },
  sqliteService: { getFileStatus: vi.fn().mockResolvedValue({ status: 'OK', path: 'x' }) }
}));

vi.mock('../utils/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }
}));

import AssetMap from '../components/AssetMap';
import { mapPointOf } from '../utils/assetGps';
import {
  LIMITE_DE_PRECISAO_FRACA_M,
  listarPontosFracos,
  motivoDoPontoFraco
} from '../utils/pontosFracos';

const ativo = (over: Record<string, unknown>): Asset =>
  ({
    id: over.id,
    primarykey: over.id,
    etiqueta: over.id,
    descricaodoativo: `Descrição ${String(over.id)}`,
    _conferido: true,
    _id_andar: 0,
    vlraquisic: 1000,
    _localMaster: 'GALPÃO A',
    latitude: -16.68,
    longitude: -49.25,
    ...over
  }) as unknown as Asset;

const localDoAtivo = (a: Asset) => String(a._localMaster ?? '');
const origemDoAtivo = (a: Asset) => String(a._origemTransacao ?? '200');
const base = { localDoAtivo, pontoNoMapa: (a: Asset) => mapPointOf(a) };

beforeEach(() => {
  cleanup();
  mapaControle.instancias.length = 0;
});
afterEach(() => cleanup());

describe('pontos fracos — classificação e filtros', () => {
  it('marca GPS acima de 25 m e pino manual; o ponto bom e o legado sem precisão ficam de fora', () => {
    expect(motivoDoPontoFraco(ativo({ _gps_accuracy: 8 }))).toBeNull();
    expect(motivoDoPontoFraco(ativo({ _gps_accuracy: LIMITE_DE_PRECISAO_FRACA_M }))).toBeNull();
    expect(motivoDoPontoFraco(ativo({ _gps_accuracy: 25.1 }))).toEqual({
      motivo: 'precisao_fraca',
      accuracy: 25.1
    });
    expect(motivoDoPontoFraco(ativo({ _gps_accuracy: 80 }))).toEqual({
      motivo: 'precisao_fraca',
      accuracy: 80
    });
    expect(motivoDoPontoFraco(ativo({ _gps_source: 'manual', _gps_accuracy: null }))).toEqual({
      motivo: 'pino_manual',
      accuracy: null
    });
    // Legado sem precisão declarada não é classificado como fraco.
    expect(motivoDoPontoFraco(ativo({}))).toBeNull();
    // Sintético nunca entra no mapa nem na lista.
    expect(motivoDoPontoFraco(ativo({ _gps_source: 'synthetic' }))).toBeNull();
  });

  it('não lista ruído acima de 150 m sem contorno, mas lista dentro de endereço com contorno', () => {
    const ruido = ativo({ id: 'R1', _gps_accuracy: 160 });
    expect(motivoDoPontoFraco(ruido)).toEqual({ motivo: 'precisao_fraca', accuracy: 160 });
    expect(listarPontosFracos([ruido], base)).toHaveLength(0);
    // O mapa passa `limitarPrecisao: false` em endereço com contorno.
    const comContorno = listarPontosFracos([ruido], {
      ...base,
      pontoNoMapa: (a: Asset) => mapPointOf(a, { limitarPrecisao: false })
    });
    expect(comContorno).toHaveLength(1);
    expect(comContorno[0].id).toBe('R1');
  });

  it('respeita os filtros de origem, localidade e população do mapa', () => {
    const ativos = [
      ativo({ id: 'BOM', _gps_accuracy: 5 }),
      ativo({ id: 'FRACO', _gps_accuracy: 35 }),
      ativo({ id: 'MANUAL', _gps_source: 'manual', _gps_accuracy: null }),
      ativo({ id: 'OUTRO_LOCAL', _gps_accuracy: 40, _localMaster: 'SALA 2' }),
      ativo({ id: 'CONCILIADO', _gps_accuracy: 42, _origemTransacao: '600' }),
      ativo({ id: 'FORA_POP', _gps_accuracy: 45 })
    ];
    const todos = listarPontosFracos(ativos, {
      ...base,
      origemDoAtivo,
      participa: (a) => a.id !== 'FORA_POP'
    });
    expect(todos.map((p) => p.id)).toEqual(['CONCILIADO', 'FRACO', 'MANUAL', 'OUTRO_LOCAL']);

    const soLocal = listarPontosFracos(ativos, { ...base, localSelecionado: 'SALA 2' });
    expect(soLocal.map((p) => p.id)).toEqual(['OUTRO_LOCAL']);

    const soOrigem = listarPontosFracos(ativos, {
      ...base,
      origemDoAtivo,
      origemSelecionada: '600'
    });
    expect(soOrigem.map((p) => p.id)).toEqual(['CONCILIADO']);
  });

  it('ordena por localidade e, dentro dela, pela pior precisão primeiro', () => {
    const ativos = [
      ativo({ id: 'A_MANUAL', _gps_source: 'manual', _gps_accuracy: null }),
      ativo({ id: 'A_30', _gps_accuracy: 30 }),
      ativo({ id: 'A_80', _gps_accuracy: 80 }),
      ativo({ id: 'B_40', _gps_accuracy: 40, _localMaster: 'SALA 2' })
    ];
    const lista = listarPontosFracos(ativos, base);
    expect(lista.map((p) => p.id)).toEqual(['A_80', 'A_30', 'A_MANUAL', 'B_40']);
    expect(lista[0]).toMatchObject({
      local: 'GALPÃO A',
      etiqueta: 'A_80',
      descricao: 'Descrição A_80',
      motivo: 'precisao_fraca',
      accuracy: 80,
      lat: -16.68,
      lng: -49.25
    });
  });
});

describe('pontos fracos — painel do mapa de calor', () => {
  const ATIVOS = [
    ativo({ id: 'BOM', _gps_accuracy: 6 }),
    ativo({ id: 'FRACO', _gps_accuracy: 36 }),
    ativo({ id: 'MANUAL', _gps_source: 'manual', _gps_accuracy: null }),
    ativo({ id: 'PIOR', _gps_accuracy: 90 })
  ];

  it('mostra a lista no painel e centra o mapa ao tocar num ponto', () => {
    render(
      <AssetMap
        assets={ATIVOS}
        onBack={vi.fn()}
        databaseMode={DatabaseMode.SUPABASE}
        initialMode="ADDRESS"
        tenantid="TENANT1"
        filial="010101 CICOPAL GO"
      />
    );

    fireEvent.click(screen.getByLabelText('Informações do mapa'));

    const lista = screen.getByTestId('pontos-fracos');
    expect(lista.textContent).toContain('Pontos fracos · 3');
    expect(lista.textContent).not.toContain('BOM');
    expect(lista.textContent).toContain('PIOR');
    expect(lista.textContent).toContain('GPS ±90 m');
    expect(lista.textContent).toContain('FRACO');
    expect(lista.textContent).toContain('GPS ±36 m');
    expect(lista.textContent).toContain('MANUAL');
    expect(lista.textContent).toContain('Pino manual');

    const botaoPior = within(lista).getByRole('button', { name: /PIOR/i });
    fireEvent.click(botaoPior);
    const mapa = mapaControle.instancias[0];
    expect(mapa.flyTo).toHaveBeenCalledWith(
      expect.objectContaining({ center: [-49.25, -16.68], zoom: 18 })
    );
  });

  it('sem pontos fracos não mostra a secção', () => {
    render(
      <AssetMap
        assets={[ativo({ id: 'BOM', _gps_accuracy: 6 })]}
        onBack={vi.fn()}
        databaseMode={DatabaseMode.SUPABASE}
        initialMode="ADDRESS"
        tenantid="TENANT1"
        filial="010101 CICOPAL GO"
      />
    );
    fireEvent.click(screen.getByLabelText('Informações do mapa'));
    expect(screen.queryByTestId('pontos-fracos')).toBeNull();
  });
});
