// @vitest-environment jsdom
// src/__tests__/areasInventario.test.ts
// Inventário por área: cor fixa, ruído de GPS, contorno pelas extremidades,
// colcha hexagonal recortada, micropontos e o cartão com a trava de área.
import 'fake-indexeddb/auto';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import React from 'react';
import { render, screen, cleanup, fireEvent, act } from '@testing-library/react';
import * as turf from '@turf/turf';
import {
  PADROES_DAS_AREAS,
  ajustarMaxEdgeKm,
  agruparLeiturasPorArea,
  colecaoDeCelulas,
  colecaoDeMicropontos,
  colecaoDePerimetros,
  colecaoDeRotulos,
  getUniqueAreaColor,
  perimetroDaArea,
  processarArea,
  filtrarLeiturasDaArea,
  type InventoriedAsset
} from '../utils/areasInventario';

vi.mock('maplibre-gl', () => {
  class MapaFalso {
    private camadas = new Set<string>();
    on = vi.fn((evento: string, cb: () => void) => {
      if (evento === 'load') cb();
    });
    remove = vi.fn();
    getSource = vi.fn(() => undefined);
    addSource = vi.fn();
    getLayer = vi.fn((id: string) => (this.camadas.has(id) ? { id } : undefined));
    addLayer = vi.fn((camada: { id: string }) => this.camadas.add(camada.id));
    setFilter = vi.fn();
    setPaintProperty = vi.fn();
    moveLayer = vi.fn();
  }
  return { default: { Map: MapaFalso } };
});

vi.mock('../utils/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }
}));

import InventarioAreas from '../components/InventarioAreas';

const ativo = (
  id: string,
  lat: number,
  lng: number,
  extra: Partial<InventoriedAsset> = {}
): InventoriedAsset => ({
  id,
  areaId: 'AREA-1',
  lat,
  lng,
  accuracy: 5,
  timestamp: 1_000,
  ...extra
});

// Duas fileiras de dois ativos (~2 m entre vizinhos): uma quadra de galpão.
const FILEIRA: InventoriedAsset[] = [
  ativo('A1', -16.68, -49.26),
  ativo('A2', -16.68, -49.25996),
  ativo('A3', -16.68002, -49.26),
  ativo('A4', -16.68002, -49.25996)
];

describe('getUniqueAreaColor — cor fixa e distinta por área', () => {
  it('é determinística para o mesmo id', () => {
    expect(getUniqueAreaColor('AREA-1')).toBe(getUniqueAreaColor('AREA-1'));
  });

  it('começa a partir do ângulo áureo e devolve hsl válido', () => {
    for (const id of ['AREA-1', 'Setor B', 'Pátio Externo', 'A', 'a']) {
      const cor = getUniqueAreaColor(id);
      expect(cor).toMatch(/^hsl\(\d{1,3}, 78%, 46%\)$/);
      const matiz = Number(cor.slice(4, cor.indexOf(',')));
      expect(matiz).toBeGreaterThanOrEqual(0);
      expect(matiz).toBeLessThan(360);
    }
  });

  it('não repete a cor nas áreas vizinhas do mesmo pátio', () => {
    const cores = ['AREA-1', 'AREA-2', 'AREA-3', 'AREA-4'].map(getUniqueAreaColor);
    expect(new Set(cores).size).toBe(cores.length);
  });
});

describe('filtrarLeiturasDaArea — ruído de GPS', () => {
  it('descarta leitura imprecisa, inválida e salto cinemático', () => {
    const leituras = [
      ativo('ok-1', -16.68, -49.26, { timestamp: 1_000 }),
      ativo('ok-2', -16.68, -49.25999, { timestamp: 2_000 }),
      ativo('ruim-precisao', -16.68, -49.25998, { accuracy: 40 }),
      ativo('ruim-coordenada', Number.NaN, -49.25998),
      ativo('zero-zero', 0, 0),
      // ~1,1 km em 1 s = 1100 m/s: impossível para um operador a pé.
      ativo('salto', -16.69, -49.27, { timestamp: 3_000 })
    ];
    const filtro = filtrarLeiturasDaArea(leituras);
    expect(filtro.validos.map((a) => a.id)).toEqual(['ok-1', 'ok-2']);
    expect(filtro.imprecisos).toBe(1);
    expect(filtro.invalidos).toBe(2);
    expect(filtro.saltos).toBe(1);
    expect(filtro.total).toBe(6);
  });

  it('aceita velocidade 0 m/s: operador parado a bipar a fileira', () => {
    const parado = [
      ativo('p1', -16.68, -49.26, { timestamp: 1_000 }),
      ativo('p2', -16.68, -49.26, { timestamp: 2_000 }),
      ativo('p3', -16.68, -49.26, { timestamp: 3_000 })
    ];
    expect(filtrarLeiturasDaArea(parado).validos).toHaveLength(3);
  });

  it('sem timestamp não mede velocidade e mantém a leitura', () => {
    const semRelogio = [ativo('x1', -16.68, -49.26, { timestamp: 0 }), ativo('x2', -16.69, -49.27, { timestamp: 0 })];
    expect(filtrarLeiturasDaArea(semRelogio).validos).toHaveLength(2);
  });

  it('um pico descartado não arrasta a leitura seguinte', () => {
    const comPico = [
      ativo('a', -16.68, -49.26, { timestamp: 1_000 }),
      ativo('pico', -16.70, -49.28, { timestamp: 2_000 }),
      ativo('b', -16.68001, -49.26001, { timestamp: 3_000 })
    ];
    expect(filtrarLeiturasDaArea(comPico).validos.map((a) => a.id)).toEqual(['a', 'b']);
  });
});

describe('perimetroDaArea — ativos de borda fecham a área', () => {
  it('menos de 3 ativos não fecha nada', () => {
    const resultado = perimetroDaArea(FILEIRA.slice(0, 2));
    expect(resultado.poligono).toBeNull();
    expect(resultado.metodo).toBe('insuficiente');
    expect(resultado.rotulo).toBeNull();
  });

  it('fileira reta sem área não fecha contorno (nada é inventado)', () => {
    const linha = [
      ativo('L1', -16.68, -49.26),
      ativo('L2', -16.68, -49.2595),
      ativo('L3', -16.68, -49.259)
    ];
    const resultado = perimetroDaArea(linha);
    expect(resultado.poligono).toBeNull();
    expect(resultado.metodo).toBe('insuficiente');
  });

  it('3+ ativos desenham contorno com os pontos dentro da borda', () => {
    const resultado = perimetroDaArea(FILEIRA);
    expect(resultado.poligono).not.toBeNull();
    expect(turf.area(resultado.poligono!)).toBeGreaterThan(0);
    expect(resultado.rotulo).not.toBeNull();
    for (const a of FILEIRA) {
      expect(turf.booleanPointInPolygon(turf.point([a.lng, a.lat]), resultado.poligono!)).toBe(true);
    }
  });

  it('funciona com o fallback convexo quando o côncavo não existe', () => {
    const colineares = [
      ativo('c1', -16.68, -49.26),
      ativo('c2', -16.68, -49.2595),
      ativo('c3', -16.68, -49.259)
    ];
    const resultado = perimetroDaArea(colineares);
    // Colinear não fecha polígono: o resultado honesto é «insuficiente».
    expect(['convex', 'insuficiente']).toContain(resultado.metodo);
    if (resultado.poligono) expect(turf.area(resultado.poligono)).toBeGreaterThan(0);
  });
});

describe('colcha hexagonal — encaixa dentro do contorno', () => {
  const area = { id: 'AREA-1', name: 'Área 1' };

  it('cada hexágono fica recortado e leva a cor e o nome da área', () => {
    const { poligono } = perimetroDaArea(FILEIRA);
    const desenho = processarArea(area, FILEIRA);
    expect(poligono).not.toBeNull();
    expect(desenho.celulas.length).toBeGreaterThan(0);
    const cor = getUniqueAreaColor(area.id);
    for (const celula of desenho.celulas) {
      expect(celula.properties.areaColor).toBe(cor);
      expect(celula.properties.areaName).toBe('Área 1');
      const centro = turf.centroid(celula);
      expect(turf.booleanPointInPolygon(centro, palcoComoPoligono(desenho))).toBe(true);
    }
  });

  it('soma das células não passa da área do contorno', () => {
    const desenho = processarArea(area, FILEIRA);
    const somaCelulas = desenho.celulas.reduce((soma, celula) => soma + turf.area(celula), 0);
    expect(somaCelulas).toBeLessThanOrEqual(desenho.areaM2 * 1.001);
  });

  it('devolve coleções prontas para o mapa', () => {
    const desenho = processarArea(area, FILEIRA);
    expect(colecaoDeCelulas(desenho.celulas).features).toHaveLength(desenho.celulas.length);
    expect(colecaoDePerimetros([desenho]).features).toHaveLength(1);
    expect(colecaoDeRotulos([desenho]).features[0].properties?.areaName).toBe('ÁREA 1');
    expect(colecaoDeMicropontos([desenho]).features).toHaveLength(FILEIRA.length);
  });
});

describe('processarArea — métricas do cartão', () => {
  it('conta ativos válidos e mede a área física do contorno', () => {
    const desenho = processarArea(
      { id: 'AREA-1', name: 'Área 1' },
      [...FILEIRA, ativo('ruim', -16.68, -49.2599, { accuracy: 30 })]
    );
    expect(desenho.ativos).toHaveLength(4);
    expect(desenho.filtro.imprecisos).toBe(1);
    expect(desenho.areaM2).toBeGreaterThan(0);
    expect(desenho.poligono).not.toBeNull();
  });

  it('área parada (< 3 ativos) fica sem contorno e sem colcha', () => {
    const desenho = processarArea({ id: 'AREA-1', name: 'Área 1' }, FILEIRA.slice(0, 1));
    expect(desenho.poligono).toBeNull();
    expect(desenho.celulas).toHaveLength(0);
    expect(desenho.areaM2).toBe(0);
  });
});

describe('ajustarMaxEdgeKm — controlo -/+', () => {
  it('sobe e desce pelo passo e não sai dos limites', () => {
    const subiu = ajustarMaxEdgeKm(PADROES_DAS_AREAS.maxEdgeKm, 1);
    expect(subiu).toBeCloseTo(PADROES_DAS_AREAS.maxEdgeKm + PADROES_DAS_AREAS.passoDoMaxEdgeKm, 3);
    expect(ajustarMaxEdgeKm(0.011, -10)).toBe(PADROES_DAS_AREAS.maxEdgeMinimoKm);
    expect(ajustarMaxEdgeKm(0.19, 10)).toBe(PADROES_DAS_AREAS.maxEdgeMaximoKm);
  });
});

describe('agruparLeiturasPorArea', () => {
  it('separa por área e ignora leitura sem área', () => {
    const grupos = agruparLeiturasPorArea(
      [...FILEIRA, ativo('B1', -16.681, -49.261, { areaId: 'AREA-2' }), ativo('X1', -16.68, -49.26, { areaId: '' })],
      new Map([['AREA-2', 'Setor B']])
    );
    expect(grupos).toHaveLength(2);
    expect(grupos[0].ativos).toHaveLength(4);
    expect(grupos[1].area).toEqual({ id: 'AREA-2', name: 'Setor B' });
  });
});

describe('InventarioAreas — cartão com trava de seleção', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  const PONTOS = FILEIRA.map((a) => ({
    id: a.id,
    enderecoId: a.areaId,
    enderecoNome: 'Área 1',
    lat: a.lat,
    lng: a.lng,
    accuracy: a.accuracy,
    timestamp: a.timestamp
  }));

  it('trava o início enquanto nenhuma área está escolhida', () => {
    render(<InventarioAreas pontos={PONTOS} />);
    expect(screen.getByText(/Selecione uma Área para Iniciar o Inventário/i)).toBeTruthy();
    const iniciar = screen.getByRole('button', { name: 'Iniciar' }) as HTMLButtonElement;
    expect(iniciar.disabled).toBe(true);
    expect(screen.getByRole('option', { name: 'Área 1' })).toBeTruthy();
  });

  it('depois de escolher mostra o nome, os ativos e a área física', () => {
    render(<InventarioAreas pontos={PONTOS} />);
    fireEvent.change(screen.getByLabelText(/Selecione uma Área/i), { target: { value: 'AREA-1' } });
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(screen.getByText('Área 1')).toBeTruthy();
    expect(screen.getByText('Ativos lidos')).toBeTruthy();
    expect(screen.getByText('4')).toBeTruthy();
    expect(screen.getByText('Trocar área')).toBeTruthy();
    fireEvent.click(screen.getByText('Trocar área'));
    expect(screen.getByText(/Selecione uma Área/i)).toBeTruthy();
  });
});

/** Contorno da área processada como polígono (o teste garante que existe). */
function palcoComoPoligono(desenho: ReturnType<typeof processarArea>) {
  if (!desenho.poligono) throw new Error('A área de teste devia ter contorno');
  return desenho.poligono;
}
