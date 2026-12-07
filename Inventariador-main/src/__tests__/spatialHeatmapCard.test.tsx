// @vitest-environment jsdom
// ============================================================================
// spatialHeatmapCard.test.tsx — o cartão do mapa de calor montado
//
// O cartão é a única parte do pipeline que o auditor toca: se ele não montar (ou
// montar com números errados), o resto não chega ao ecrã. Aqui o MapLibre é
// substituído por um duplo — não há WebGL em jsdom — e prova-se o que é texto:
// estado da coleta, leituras válidas, área do talhão, os controlos e a
// recalcularão ao simular uma leitura.
// ============================================================================
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';

vi.mock('maplibre-gl', () => {
  class MapaFalso {
    on = vi.fn((evento: string, cb: () => void) => {
      if (evento === 'load') cb();
    });
    remove = vi.fn();
    getSource = vi.fn(() => ({ setData: vi.fn() }));
    addSource = vi.fn();
    addLayer = vi.fn();
    setLayoutProperty = vi.fn();
    setPaintProperty = vi.fn();
    fitBounds = vi.fn();
  }
  return { default: { Map: MapaFalso } };
});

vi.mock('../utils/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }
}));

import SpatialHeatmapCard from '../components/SpatialHeatmapCard';
import { PONTOS_GPS_DE_TESTE } from '../utils/spatialMock';

beforeEach(() => cleanup());
afterEach(() => cleanup());

describe('SpatialHeatmapCard', () => {
  it('monta com o levantamento inicial: coleta em curso, leituras válidas e área do «L»', () => {
    render(<SpatialHeatmapCard />);

    expect(screen.getByText('Coletando')).toBeTruthy();
    // As 18 primeiras leituras do mock são todas válidas (o ruído está no fim).
    expect(screen.getByText('18 pontos válidos')).toBeTruthy();
    expect(screen.getByText(/leituras 18\/63/)).toBeTruthy();
    expect(screen.getByTestId('colcha-mapa')).toBeTruthy();
    // A área sai do contorno das leituras recolhidas, em ha ou m².
    expect(screen.getByText(/(ha|m²)$/)).toBeTruthy();
  });

  it('«Simular leitura GPS» acrescenta leituras e «Reiniciar» volta ao início', () => {
    render(<SpatialHeatmapCard />);

    fireEvent.click(screen.getByRole('button', { name: /simular leitura gps/i }));
    expect(screen.getByText(/leituras 24\/63/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /reiniciar/i }));
    expect(screen.getByText(/leituras 18\/63/)).toBeTruthy();
  });

  it('o interruptor dos pontos GPS e o slider da resolução mudam o que o cartão diz', () => {
    render(<SpatialHeatmapCard />);

    const pontos = screen.getByRole('button', { name: /pontos gps/i });
    expect(pontos.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(pontos);
    expect(pontos.getAttribute('aria-pressed')).toBe('false');

    const resolucao = screen.getByLabelText(/resolução da colcha em metros/i) as HTMLInputElement;
    fireEvent.change(resolucao, { target: { value: '12' } });
    expect(screen.getByText(/resolução da colcha · 12\.0 m/i)).toBeTruthy();
  });

  it('usa as leituras recebidas por props, não o mock, quando existem', () => {
    render(
      <SpatialHeatmapCard
        titulo="Talhão do produtor"
        pontos={PONTOS_GPS_DE_TESTE.slice(0, 8)}
      />
    );

    expect(screen.getByText('Talhão do produtor')).toBeTruthy();
    expect(screen.getByText('8 pontos válidos')).toBeTruthy();
    // Dado real não leva o selo de demonstração nem o ensaio de leitura.
    expect(screen.queryByTestId('colcha-demonstracao')).toBeNull();
    expect(screen.queryByRole('button', { name: /simular leitura gps/i })).toBeNull();
    // Todas as leituras recebidas são mostradas de uma vez.
    expect(screen.getByText(/leituras 8$/)).toBeTruthy();
  });

  it('sem props marca-se claramente como demonstração', () => {
    render(<SpatialHeatmapCard />);

    expect(screen.getByTestId('colcha-demonstracao')).toBeTruthy();
    expect(screen.getByText(/não é um levantamento real/i)).toBeTruthy();
    expect(screen.getByRole('button', { name: /simular leitura gps/i })).toBeTruthy();
  });

  it('sem leituras reais mostra o vazio explicado, não o talhão de teste', () => {
    render(<SpatialHeatmapCard titulo="Levantamento de campo" pontos={[]} />);

    expect(screen.getByTestId('colcha-vazia')).toBeTruthy();
    expect(screen.getByText(/sem leituras gps neste dia/i)).toBeTruthy();
    expect(screen.queryByTestId('colcha-mapa')).toBeNull();
    expect(screen.queryByTestId('colcha-demonstracao')).toBeNull();
    expect(screen.getByText('0 pontos válidos')).toBeTruthy();
  });
});
