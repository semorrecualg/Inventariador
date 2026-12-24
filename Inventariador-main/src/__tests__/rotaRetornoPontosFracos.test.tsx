// @vitest-environment jsdom
// ============================================================================
// rotaRetornoPontosFracos.test.tsx — rota de retorno pelos pontos fracos
//
// O auditor precisa de uma ordem de visita: os pontos fracos ficam agrupados
// por endereço, ordenados por proximidade a partir do centro do mapa (e, dentro
// do endereço, do mais perto do anterior para o mais longe). Cada ponto pode
// ficar marcado como «Revisitar» para nova leitura, e a marca fica no aparelho.
// ============================================================================
import 'fake-indexeddb/auto';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { render, screen, cleanup, fireEvent, within } from '@testing-library/react';
import { DatabaseMode, type Asset } from '../types';

const mapaControle = vi.hoisted(() => ({
  instancias: [] as Array<{ flyTo: ReturnType<typeof vi.fn>; getCenter: ReturnType<typeof vi.fn> }>,
  centro: { lat: -16.68, lng: -49.25 }
}));

vi.mock('maplibre-gl', () => {
  class MapaFalso {
    flyTo = vi.fn();
    getCenter = vi.fn(() => mapaControle.centro);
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
      mapaControle.instancias.push({ flyTo: this.flyTo, getCenter: this.getCenter });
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
import { listarPontosFracos, type PontoFraco } from '../utils/pontosFracos';
import {
  CHAVE_DAS_MARCAS_DE_REVISITA,
  alternarMarcaDeRevisita,
  construirRotaDeRetorno,
  formatarDistanciaDaRota,
  gravarMarcasDeRevisita,
  lerMarcasDeRevisita
} from '../utils/rotaDeRetorno';

const ponto = (over: Partial<PontoFraco> & { chave: string; lat: number; lng: number }): PontoFraco => ({
  id: over.chave,
  etiqueta: over.chave,
  descricao: '',
  local: 'GALPÃO A',
  motivo: 'precisao_fraca',
  accuracy: 40,
  ...over
});

beforeEach(() => {
  cleanup();
  mapaControle.instancias.length = 0;
  localStorage.clear();
});
afterEach(() => cleanup());

describe('rota de retorno — agrupamento e proximidade', () => {
  it('agrupa por endereço e começa pelo endereço mais próximo da referência', () => {
    const pontos = [
      ponto({ chave: 'LONGE_1', local: 'GALPÃO A', lat: -16.69, lng: -49.25 }),
      ponto({ chave: 'PERTO_2', local: 'SALA 2', lat: -16.6802, lng: -49.25 }),
      ponto({ chave: 'LONGE_2', local: 'GALPÃO A', lat: -16.6905, lng: -49.25 }),
      ponto({ chave: 'PERTO_1', local: 'SALA 2', lat: -16.6801, lng: -49.25 })
    ];
    const rota = construirRotaDeRetorno(pontos, {
      referencia: { lat: -16.68, lng: -49.25 }
    });

    expect(rota.map((g) => g.local)).toEqual(['SALA 2', 'GALPÃO A']);
    expect(rota[0].pontos.map((p) => p.ponto.chave)).toEqual(['PERTO_1', 'PERTO_2']);
    expect(rota[1].pontos.map((p) => p.ponto.chave)).toEqual(['LONGE_1', 'LONGE_2']);

    // A ordem é uma só na rota: 1, 2, 3, 4.
    expect(rota.flatMap((g) => g.pontos.map((p) => p.ordem))).toEqual([1, 2, 3, 4]);
    expect(rota[0].ordem).toBe(1);
    expect(rota[1].ordem).toBe(3);

    // Distâncias: a referência está a ~11 m de PERTO_1 e o galpão a ~1,1 km.
    expect(rota[0].distanciaM).toBeGreaterThan(8);
    expect(rota[0].distanciaM).toBeLessThan(15);
    expect(rota[0].pontos[0].distanciaAnteriorM).toBeCloseTo(rota[0].distanciaM, 5);
    expect(rota[1].distanciaM).toBeGreaterThan(1000);
    // A distância do 1.º ponto do 2.º grupo sai do último do grupo anterior.
    expect(rota[1].pontos[0].distanciaAnteriorM).toBeCloseTo(
      rota[1].distanciaM - 0,
      5
    );
  });

  it('sem referência mantém a ordem alfabética dos endereços e encadeia pelo vizinho mais próximo', () => {
    const pontos = [
      ponto({ chave: 'B1', local: 'SALA 2', lat: -16.68, lng: -49.25 }),
      ponto({ chave: 'B3', local: 'SALA 2', lat: -16.685, lng: -49.25 }),
      ponto({ chave: 'B2', local: 'SALA 2', lat: -16.6802, lng: -49.25 }),
      ponto({ chave: 'A1', local: 'GALPÃO A', lat: -16.69, lng: -49.25 })
    ];
    const rota = construirRotaDeRetorno(pontos);
    expect(rota.map((g) => g.local)).toEqual(['GALPÃO A', 'SALA 2']);
    // Sem referência, a rota começa no 1.º ponto do 1.º endereço (A1). No
    // endereço seguinte, segue para o ponto mais perto do último visitado:
    // B3 (~560 m) antes de B2 (~1,09 km) e B1 (~1,1 km).
    expect(rota[1].pontos.map((p) => p.ponto.chave)).toEqual(['B3', 'B2', 'B1']);
    expect(rota[0].distanciaM).toBe(0);
    expect(rota[1].distanciaM).toBeGreaterThan(0);
  });

  it('transporta a marca «revisitar» de cada ponto', () => {
    const rota = construirRotaDeRetorno(
      [
        ponto({ chave: 'A', lat: -16.68, lng: -49.25 }),
        ponto({ chave: 'B', lat: -16.6801, lng: -49.25 })
      ],
      { referencia: { lat: -16.68, lng: -49.25 }, marcados: ['B'] }
    );
    const porChave = new Map(rota.flatMap((g) => g.pontos.map((p) => [p.ponto.chave, p])));
    expect(porChave.get('A')?.revisitar).toBe(false);
    expect(porChave.get('B')?.revisitar).toBe(true);
  });

  it('formata a distância em metros ou quilómetros', () => {
    expect(formatarDistanciaDaRota(0)).toBe('0 m');
    expect(formatarDistanciaDaRota(11.4)).toBe('11 m');
    expect(formatarDistanciaDaRota(1111)).toBe('1,1 km');
  });
});

describe('marcas de revisita — persistência no aparelho', () => {
  it('alterna a marca e grava no armazenamento local', () => {
    const depoisDeMarcar = alternarMarcaDeRevisita([], 'A1');
    expect(depoisDeMarcar).toEqual(['A1']);
    gravarMarcasDeRevisita(depoisDeMarcar);
    expect(JSON.parse(localStorage.getItem(CHAVE_DAS_MARCAS_DE_REVISITA) || '[]')).toEqual(['A1']);
    expect(lerMarcasDeRevisita()).toEqual(['A1']);

    const depoisDeTirar = alternarMarcaDeRevisita(depoisDeMarcar, 'A1');
    expect(depoisDeTirar).toEqual([]);
  });

  it('ignora lixo no armazenamento e remove repetidos', () => {
    localStorage.setItem(CHAVE_DAS_MARCAS_DE_REVISITA, '{quebrado');
    expect(lerMarcasDeRevisita()).toEqual([]);
    localStorage.setItem(CHAVE_DAS_MARCAS_DE_REVISITA, JSON.stringify(['A1', 'A1', '', 7]));
    expect(lerMarcasDeRevisita()).toEqual(['A1']);
  });
});

describe('rota de retorno — painel do mapa de calor', () => {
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
      latitude: -16.69,
      longitude: -49.25,
      _gps_accuracy: 40,
      ...over
    }) as unknown as Asset;

  const ATIVOS = [
    ativo({ id: 'LONGE_1' }),
    ativo({ id: 'SALA_B', _localMaster: 'SALA 2', latitude: -16.6802, longitude: -49.25 }),
    ativo({ id: 'SALA_A', _localMaster: 'SALA 2', latitude: -16.6801, longitude: -49.25 }),
    ativo({ id: 'LONGE_2', latitude: -16.6905, longitude: -49.25 })
  ];

  const abrirMapa = () =>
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

  it('mostra a lista agrupada por endereço e ordenada pelo centro do mapa', () => {
    abrirMapa();
    // O centro do mapa está em cima do GALPÃO A? Não: -16.68/-49.25 fica
    // ~11 m da SALA 2 e ~1,1 km do GALPÃO A, logo SALA 2 vem primeiro.
    fireEvent.click(screen.getByLabelText('Informações do mapa'));

    const lista = screen.getByTestId('pontos-fracos');
    expect(lista.textContent).toContain('Pontos fracos · 4');
    const textoSala = screen.getByTestId('grupo-pontos-fracos-SALA 2');
    const textoGalpao = screen.getByTestId('grupo-pontos-fracos-GALPÃO A');
    expect(textoSala.textContent).toContain('1. SALA 2');
    expect(textoGalpao.textContent).toContain('3. GALPÃO A');

    // Dentro da SALA 2: primeiro o ponto mais próximo do centro do mapa.
    const itens = Array.from(textoSala.querySelectorAll('[data-testid^="ponto-fraco-"]'));
    expect(itens.map((el) => el.getAttribute('data-testid'))).toEqual([
      'ponto-fraco-SALA_A',
      'ponto-fraco-SALA_B'
    ]);

    // Tocar no item continua a centrar o mapa.
    fireEvent.click(within(textoSala).getByRole('button', { name: /SALA_A/i }));
    expect(mapaControle.instancias[0].flyTo).toHaveBeenCalledWith(
      expect.objectContaining({ center: [-49.25, -16.6801], zoom: 18 })
    );
  });

  it('marca o ponto como «Revisitar» e guarda a marca no aparelho', () => {
    const { unmount } = abrirMapa();
    fireEvent.click(screen.getByLabelText('Informações do mapa'));

    const item = screen.getByTestId('ponto-fraco-SALA_A');
    const marcar = within(item).getByRole('button', { name: 'Marcar ponto para revisita' });
    expect(marcar.getAttribute('aria-pressed')).toBe('false');

    fireEvent.click(marcar);
    expect(
      within(item).getByRole('button', { name: 'Retirar marca de revisita' }).getAttribute('aria-pressed')
    ).toBe('true');
    expect(JSON.parse(localStorage.getItem(CHAVE_DAS_MARCAS_DE_REVISITA) || '[]')).toEqual([
      'SALA_A'
    ]);

    // A marca sobrevive ao fecho do mapa: reabrir mostra o ponto ainda marcado.
    unmount();
    mapaControle.instancias.length = 0;
    abrirMapa();
    fireEvent.click(screen.getByLabelText('Informações do mapa'));
    const itemReaberto = screen.getByTestId('ponto-fraco-SALA_A');
    const desmarcar = within(itemReaberto).getByRole('button', { name: 'Retirar marca de revisita' });
    expect(desmarcar.getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(desmarcar);
    expect(JSON.parse(localStorage.getItem(CHAVE_DAS_MARCAS_DE_REVISITA) || '[]')).toEqual([]);
  });
});

// A lista pura usada pelo mapa continua a alimentar a rota sem cópia paralela.
describe('rota de retorno — ligação com a lista de pontos fracos', () => {
  it('constrói a rota a partir de listarPontosFracos', () => {
    const ativos = [
      {
        id: 'A1',
        _conferido: true,
        _localMaster: 'SALA 2',
        latitude: -16.68,
        longitude: -49.25,
        _gps_accuracy: 40
      },
      {
        id: 'A2',
        _conferido: true,
        _localMaster: 'SALA 2',
        latitude: -16.6802,
        longitude: -49.25,
        _gps_accuracy: 30
      }
    ] as unknown as Asset[];
    const fracos = listarPontosFracos(ativos, {
      localDoAtivo: (a) => String(a._localMaster ?? ''),
      pontoNoMapa: (a) => mapPointOf(a)
    });
    const rota = construirRotaDeRetorno(fracos, {
      referencia: { lat: -16.68, lng: -49.25 }
    });
    expect(rota).toHaveLength(1);
    expect(rota[0].local).toBe('SALA 2');
    expect(rota[0].pontos.map((p) => p.ponto.id)).toEqual(['A1', 'A2']);
  });
});
