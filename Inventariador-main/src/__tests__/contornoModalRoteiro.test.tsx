// @vitest-environment jsdom
// src/__tests__/contornoModalRoteiro.test.tsx
// O ecrã de mapear contorno tinha dois problemas: o quadrado marcado em 4
// cantos continuava a pedir «CANTO 5 / PAREDE DA ESQUERDA» e o auditor não
// via imagem real para tocar nos cantos. Este teste fixa o roteiro com setas,
// o fecho em 4 cantos, a base satélite (com troca para ruas) e a recusa de
// leitura GPS imprecisa.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { render, screen, cleanup, fireEvent, waitFor, act } from '@testing-library/react';

const controle = vi.hoisted(() => {
  const estado: {
    mapas: Array<{
      disparar: (evento: string, payload?: unknown) => void;
      setStyle: ReturnType<typeof vi.fn>;
      setCenter: ReturnType<typeof vi.fn>;
    }>;
  } = { mapas: [] };
  return estado;
});

const getCurrentLocation = vi.hoisted(() => vi.fn());
const getAveragedLocation = vi.hoisted(() => vi.fn());

vi.mock('maplibre-gl', () => {
  class MapaFalso {
    private handlers = new Map<string, Array<(payload?: unknown) => void>>();
    private fontes = new Map<string, { setData: ReturnType<typeof vi.fn> }>();
    private camadas = new Set<string>();
    setStyle = vi.fn();
    setCenter = vi.fn();
    remove = vi.fn();
    attributionControl = { compact: true };
    touchZoomRotate = { disableRotation: vi.fn() };

    constructor() {
      controle.mapas.push({
        disparar: (evento, payload) => {
          for (const cb of this.handlers.get(evento) ?? []) cb(payload);
        },
        setStyle: this.setStyle,
        setCenter: this.setCenter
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
    setLngLat() {
      return this;
    }
    addTo() {
      return this;
    }
    remove() {}
  }
  return { default: { Map: MapaFalso, Marker: MarcadorFalso } };
});

vi.mock('../utils/gpsUtils', () => ({
  getCurrentLocation: (...args: unknown[]) => getCurrentLocation(...args),
  getAveragedLocation: (...args: unknown[]) => getAveragedLocation(...args)
}));

vi.mock('../utils/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }
}));

import ContornoDoEnderecoModal from '../components/ContornoDoEnderecoModal';

const UNIDADE = '010101 CICOPAL GO';
const ENDERECO = 'SALA 101';

/** Quadrado de ~10 m, na ordem do roteiro: porta, direita, fundo, esquerda. */
const CANTOS: Array<[number, number]> = [
  [-16.7051, -49.0912],
  [-16.7051, -49.0911],
  [-16.7052, -49.0911],
  [-16.7052, -49.0912]
];

const mapaAtual = () => controle.mapas[controle.mapas.length - 1];

const tocar = (lat: number, lng: number) => {
  act(() => {
    mapaAtual().disparar('click', { lngLat: { lat, lng } });
  });
};

const abrir = (onGravar = vi.fn()) => {
  render(
    <ContornoDoEnderecoModal
      aberto
      unidade={UNIDADE}
      endereco={ENDERECO}
      onFechar={vi.fn()}
      onGravar={onGravar}
    />
  );
  return onGravar;
};

beforeEach(() => {
  controle.mapas.length = 0;
  getCurrentLocation.mockReset();
  getCurrentLocation.mockResolvedValue(null);
  getAveragedLocation.mockReset();
  getAveragedLocation.mockResolvedValue(null);
  window.localStorage.clear();
});

afterEach(cleanup);

describe('mapear contorno — roteiro, fecho e base de satélite', () => {
  it('abre com o roteiro (1 → 2 → 3 → 4), satélite por omissão e grava com 4 cantos', () => {
    const onGravar = abrir();

    expect(screen.getByText('CANTO 1')).toBeTruthy();
    expect(screen.getByText('PORTA / ENTRADA')).toBeTruthy();
    expect(
      screen.getByRole('img', { name: /Roteiro de leitura: canto 1 porta/i })
    ).toBeTruthy();

    const satelite = screen.getByRole('button', { name: 'Mapa de satélite' });
    expect(satelite.getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: 'Mapa de ruas' }).getAttribute('aria-pressed')).toBe(
      'false'
    );

    // Quatro toques no mapa, na ordem do roteiro.
    for (const [lat, lng] of CANTOS) {
      tocar(lat, lng);
    }

    // O quadrado fecha em 4 cantos: já não pede «CANTO 5 / PAREDE DA ESQUERDA».
    expect(screen.getByText('CONTORNO PRONTO')).toBeTruthy();
    expect(screen.queryByText('PAREDE DA ESQUERDA')).toBeNull();
    expect(screen.getByText('4 canto(s) marcado(s)')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Gravar contorno e abrir inventário/i }));
    expect(onGravar).toHaveBeenCalledTimes(1);
    const contorno = onGravar.mock.calls[0][0];
    expect(contorno.cantos).toHaveLength(4);
    expect(contorno.areaM2).toBeGreaterThan(60);
    expect(contorno.areaM2).toBeLessThan(200);
  });

  it('volta ao primeiro canto fecha o desenho sem criar um quinto ponto sobreposto', () => {
    abrir();
    for (const [lat, lng] of CANTOS) {
      tocar(lat, lng);
    }
    // Toque a ~0,4 m da porta: fecha, não conta como canto novo.
    tocar(-16.705104, -49.0912);
    expect(screen.getByText('4 canto(s) marcado(s)')).toBeTruthy();
  });

  it('troca a base do mapa entre satélite e ruas e guarda a escolha', () => {
    abrir();
    const ruas = screen.getByRole('button', { name: 'Mapa de ruas' });
    fireEvent.click(ruas);

    expect(mapaAtual().setStyle).toHaveBeenCalledWith(
      'https://tiles.openfreemap.org/styles/positron'
    );
    expect(ruas.getAttribute('aria-pressed')).toBe('true');
    expect(window.localStorage.getItem('gbr_contorno_basemapa_v1')).toBe('ruas');

    fireEvent.click(screen.getByRole('button', { name: 'Mapa de satélite' }));
    const estilo = mapaAtual().setStyle.mock.calls[1][0] as {
      sources?: Record<string, { tiles?: string[] }>;
    };
    expect(JSON.stringify(estilo.sources)).toContain('World_Imagery/MapServer/tile');
    expect(window.localStorage.getItem('gbr_contorno_basemapa_v1')).toBe('satelite');
  });

  it('recusa canto com GPS fraco e aceita a média de leituras até 25 m', async () => {
    abrir();

    getAveragedLocation.mockResolvedValueOnce(null);
    fireEvent.click(screen.getByRole('button', { name: /Marcar com GPS/i }));
    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain('até 25 m');
    });
    expect(screen.getByText('0 canto(s) marcado(s)')).toBeTruthy();

    getAveragedLocation.mockResolvedValueOnce({
      lat: -16.7051,
      lng: -49.0912,
      accuracy: 8,
      leituras: 3,
      dispersaoM: 1
    });
    fireEvent.click(screen.getByRole('button', { name: /Marcar com GPS/i }));
    await waitFor(() => {
      expect(screen.getByText('1 canto(s) marcado(s)')).toBeTruthy();
    });
    expect(screen.getByText('GPS ±8 m')).toBeTruthy();
    // A leitura para o canto usa média de 3 leituras frescas e recusa acima de 25 m.
    expect(getAveragedLocation).toHaveBeenLastCalledWith(
      expect.objectContaining({ leituras: 3, minimoDeLeituras: 2, precisaoMaximaM: 25 })
    );
  });

  it('mostra o botão grande «Marcar canto N» e usa a leitura de GPS do próximo canto', async () => {
    abrir();

    const botaoCanto1 = screen.getByRole('button', { name: 'Marcar canto 1 com GPS' });
    expect(botaoCanto1.textContent).toContain('Marcar canto 1');

    getAveragedLocation.mockResolvedValueOnce({
      lat: -16.7051,
      lng: -49.0912,
      accuracy: 8,
      leituras: 3,
      dispersaoM: 1
    });
    fireEvent.click(botaoCanto1);
    await waitFor(() => {
      expect(screen.getByText('1 canto(s) marcado(s)')).toBeTruthy();
    });
    // O botão passa a apontar para o canto seguinte do roteiro.
    expect(screen.getByRole('button', { name: 'Marcar canto 2 com GPS' }).textContent).toContain(
      'Marcar canto 2'
    );
  });

  it('avisa quando a precisão do canto passa de metade do menor lado', async () => {
    abrir();
    // Quadrado de ~11 m: metade do lado fica em ~5,5 m. O canto lido com
    // ±8 m passa disso e o ecrã avisa; os cantos de mapa não têm precisão.
    const gps = { lat: CANTOS[0][0], lng: CANTOS[0][1], accuracy: 8, leituras: 3, dispersaoM: 1 };
    getAveragedLocation.mockResolvedValueOnce(gps);
    fireEvent.click(screen.getByRole('button', { name: 'Marcar canto 1 com GPS' }));
    await waitFor(() => {
      expect(screen.getByText('1 canto(s) marcado(s)')).toBeTruthy();
    });
    // Um canto só ainda não tem lado: sem aviso.
    expect(screen.queryByRole('status')).toBeNull();

    tocar(CANTOS[1][0], CANTOS[1][1]);
    const aviso = await screen.findByRole('status');
    expect(aviso.textContent).toContain('Canto 1 com GPS ±8 m');
    expect(aviso.textContent).toContain('metade do menor lado');

    // Sinal bom (±3 m, abaixo da metade do lado): o aviso desaparece.
    fireEvent.click(screen.getByRole('button', { name: /Desfazer último canto/i }));
    getAveragedLocation.mockResolvedValueOnce({ ...gps, accuracy: 3 });
    fireEvent.click(screen.getByRole('button', { name: 'Recomeçar contorno' }));
    fireEvent.click(screen.getByRole('button', { name: 'Marcar canto 1 com GPS' }));
    await waitFor(() => {
      expect(screen.getByText('1 canto(s) marcado(s)')).toBeTruthy();
    });
    tocar(CANTOS[1][0], CANTOS[1][1]);
    expect(screen.queryByRole('status')).toBeNull();
  });
});
