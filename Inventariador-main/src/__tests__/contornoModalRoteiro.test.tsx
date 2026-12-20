// @vitest-environment jsdom
// src/__tests__/contornoModalRoteiro.test.tsx
// O ecrã de mapear contorno passou a ter UM só modo de marcação: pino ao vivo
// com círculo de erro, precisão em metros visível, botão «Marcar canto N» que
// grava e avança, toque no mapa e arrastar o pino (ou um canto) para corrigir.
// Os dois botões de GPS repetidos foram removidos.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { render, screen, cleanup, fireEvent, waitFor, act } from '@testing-library/react';

const controle = vi.hoisted(() => {
  const estado: {
    mapas: Array<{
      disparar: (evento: string, payload?: unknown) => void;
      setStyle: ReturnType<typeof vi.fn>;
      setCenter: ReturnType<typeof vi.fn>;
      flyTo: ReturnType<typeof vi.fn>;
    }>;
    marcadores: Array<{
      element: HTMLElement;
      draggable: boolean;
      arrastarPara: (lat: number, lng: number) => void;
      removido: () => boolean;
    }>;
  } = { mapas: [], marcadores: [] };
  return estado;
});

const getCurrentLocation = vi.hoisted(() => vi.fn());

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
        },
        setStyle: this.setStyle,
        setCenter: this.setCenter,
        flyTo: this.flyTo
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
    private handlers = new Map<string, Array<() => void>>();
    private pos = { lat: 0, lng: 0 };
    private foiRemovido = false;
    private element: HTMLElement;

    constructor(opcoes?: { element?: HTMLElement; draggable?: boolean }) {
      this.element = opcoes?.element ?? document.createElement('div');
      controle.marcadores.push({
        element: this.element,
        draggable: opcoes?.draggable === true,
        arrastarPara: (lat, lng) => {
          this.pos = { lat, lng };
          for (const cb of this.handlers.get('dragend') ?? []) cb();
        },
        removido: () => this.foiRemovido
      });
    }
    setLngLat(pos: [number, number] | { lat: number; lng: number }) {
      if (Array.isArray(pos)) this.pos = { lat: pos[1], lng: pos[0] };
      else this.pos = { lat: pos.lat, lng: pos.lng };
      return this;
    }
    getLngLat() {
      return this.pos;
    }
    getElement() {
      return this.element;
    }
    on(evento: string, cb: () => void) {
      const lista = this.handlers.get(evento) ?? [];
      lista.push(cb);
      this.handlers.set(evento, lista);
      return this;
    }
    addTo() {
      return this;
    }
    remove() {
      this.foiRemovido = true;
    }
  }
  return { default: { Map: MapaFalso, Marker: MarcadorFalso } };
});

vi.mock('../utils/gpsUtils', () => ({
  getCurrentLocation: (...args: unknown[]) => getCurrentLocation(...args)
}));

vi.mock('../utils/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }
}));

import ContornoDoEnderecoModal from '../components/ContornoDoEnderecoModal';
import { LEITURAS_POR_CANTO, TOQUES_DE_REFERENCIA } from '../utils/contornoDoEndereco';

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

const botaoDeMarcar = () =>
  screen.getAllByRole('button', { name: /Marcar canto \d+/ })[0] as HTMLButtonElement;

/**
 * Marca o canto. Com GPS o ecrã mede cinco leituras novas antes de gravar; o
 * canto posto no mapa entra logo, por isso a espera também serve para ele.
 */
const marcar = async (esperados: number) => {
  fireEvent.click(botaoDeMarcar());
  await waitFor(() =>
    expect(screen.getByText(`${esperados} canto(s) marcado(s)`)).toBeTruthy()
  );
};

const marcadorAtivo = (papel: string) =>
  controle.marcadores.find((m) => !m.removido() && m.element.dataset.papel === papel);

const cantoArrastavel = (numero: number) =>
  controle.marcadores.find(
    (m) => !m.removido() && m.element.dataset.papel === 'canto' && m.element.dataset.canto === String(numero)
  );

/**
 * Leitura fixa: todas as leituras devolvem o mesmo ponto, para o pino e a
 * mediana do canto darem exatamente o número que o teste fixa.
 */
const lerSempre = (lat: number, lng: number, accuracy: number) => {
  getCurrentLocation.mockImplementation(async (forcar?: boolean) =>
    forcar ? { lat, lng, accuracy, altitude: null } : null
  );
};

/**
 * Abre o ecrã. Um contorno novo começa no passo 1 (correção do desvio do GPS),
 * por isso os testes que marcam cantos saltam essa correção; `comPasso1` fica-o
 * no passo 1 para o testar.
 */
const abrir = (onGravar = vi.fn(), opcoes: { comPasso1?: boolean } = {}) => {
  render(
    <ContornoDoEnderecoModal
      aberto
      unidade={UNIDADE}
      endereco={ENDERECO}
      onFechar={vi.fn()}
      onGravar={onGravar}
    />
  );
  if (!opcoes.comPasso1) {
    fireEvent.click(screen.getByRole('button', { name: /Saltar esta correção/i }));
  }
  return onGravar;
};

/** Coloca e marca os quatro cantos pelo toque no mapa (entram logo). */
const marcarQuatroCantosNoMapa = async () => {
  for (let i = 0; i < CANTOS.length; i += 1) {
    tocar(CANTOS[i][0], CANTOS[i][1]);
    await marcar(i + 1);
  }
};

beforeEach(() => {
  controle.mapas.length = 0;
  controle.marcadores.length = 0;
  getCurrentLocation.mockReset();
  getCurrentLocation.mockResolvedValue(null);
  window.localStorage.clear();
});

afterEach(cleanup);

describe('mapear contorno — pino ao vivo, marcar e avançar', () => {
  it('abre com o roteiro, satélite e um só botão de marcar (sem botões de GPS repetidos)', () => {
    abrir();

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

    // Um só botão de marcar canto; já não existe «Marcar com GPS».
    expect(screen.getAllByRole('button', { name: /Marcar canto/ })).toHaveLength(1);
    expect(screen.queryByRole('button', { name: /Marcar com GPS/i })).toBeNull();
    expect(screen.queryByText(/Marcar com GPS/i)).toBeNull();
    // Sem leitura e sem pino no mapa, não há o que marcar.
    expect(botaoDeMarcar().disabled).toBe(true);
  });

  it('mostra a precisão ao vivo, marca o canto e avança para o canto seguinte', async () => {
    lerSempre(CANTOS[0][0], CANTOS[0][1], 6);
    abrir();

    await waitFor(() => {
      expect(screen.getByText(/GPS ±6 m · BOA/i)).toBeTruthy();
    });
    expect(botaoDeMarcar().disabled).toBe(false);
    expect(botaoDeMarcar().textContent).toContain('Marcar canto 1');

    // O pino do canto aparece no mapa, arrastável.
    await waitFor(() => {
      expect(marcadorAtivo('rascunho')).toBeTruthy();
    });
    expect(marcadorAtivo('rascunho')?.draggable).toBe(true);

    await marcar(1);

    expect(screen.getByText('1 canto(s) marcado(s)')).toBeTruthy();
    expect(screen.getByText('CANTO 2')).toBeTruthy();
    expect(botaoDeMarcar().textContent).toContain('Marcar canto 2');
    // O roteiro avança e o mapa recentra no operador.
    expect(screen.getByText(/Canto 1 marcado\. Siga para o canto 2/i)).toBeTruthy();
    expect(mapaAtual().flyTo).toHaveBeenCalled();
    // A leitura ao vivo usa a porta única do GPS, sem memória.
    expect(getCurrentLocation).toHaveBeenCalledWith(
      true,
      expect.objectContaining({ permitirMemoria: false })
    );
  });

  it('avisa com precisão fraca (acima de 25 m) e deixa o auditor decidir', async () => {
    lerSempre(CANTOS[0][0], CANTOS[0][1], 30);
    abrir();

    await waitFor(() => {
      expect(screen.getByText(/GPS ±30 m · FRACA/i)).toBeTruthy();
    });
    expect(screen.getByText(/espere o sinal ou ajuste no mapa/i)).toBeTruthy();
    expect(botaoDeMarcar().disabled).toBe(false);

    await marcar(1);
    expect(screen.getByText('1 canto(s) marcado(s)')).toBeTruthy();
  });

  it('sem sinal GPS o botão fica bloqueado e o toque no mapa coloca o pino', async () => {
    abrir();
    expect(botaoDeMarcar().disabled).toBe(true);

    tocar(CANTOS[0][0], CANTOS[0][1]);
    expect(botaoDeMarcar().disabled).toBe(false);
    expect(screen.getByText(/Pino no mapa/i)).toBeTruthy();
    expect(marcadorAtivo('rascunho')?.draggable).toBe(true);

    await marcar(1);
    expect(screen.getByText('1 canto(s) marcado(s)')).toBeTruthy();
    // O próximo canto recomeça sem pino: espera GPS ou novo toque.
    expect(botaoDeMarcar().disabled).toBe(true);
  });

  it('arrastar o pino ao vivo corrige o canto antes de marcar', async () => {
    getCurrentLocation.mockImplementation(async (forcar?: boolean) =>
      forcar ? { lat: -16.70509, lng: -49.09119, accuracy: 5, altitude: null } : null
    );
    const onGravar = abrir();

    await waitFor(() => {
      expect(marcadorAtivo('rascunho')).toBeTruthy();
    });
    // A leitura do sensor estava ~1,5 m fora do canto: o auditor arrasta o pino.
    act(() => {
      marcadorAtivo('rascunho')?.arrastarPara(CANTOS[0][0], CANTOS[0][1]);
    });
    expect(screen.getByText(/Pino no mapa/i)).toBeTruthy();
    expect(screen.getByRole('button', { name: /Voltar ao GPS/i })).toBeTruthy();
    await marcar(1);

    // Os restantes cantos são colocados no mapa.
    for (let i = 1; i < CANTOS.length; i += 1) {
      tocar(CANTOS[i][0], CANTOS[i][1]);
      await marcar(i + 1);
    }
    expect(screen.getByText('CONTORNO PRONTO')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Gravar contorno e abrir inventário/i }));
    expect(onGravar).toHaveBeenCalledTimes(1);
    const contorno = onGravar.mock.calls[0][0];
    expect(contorno.cantos).toHaveLength(4);
    // O primeiro canto ficou no ponto arrastado, como ponto de mapa.
    expect(contorno.cantos[0].lat).toBeCloseTo(CANTOS[0][0], 6);
    expect(contorno.cantos[0].lng).toBeCloseTo(CANTOS[0][1], 6);
    expect(contorno.cantos[0].origem).toBe('mapa');
    expect(contorno.cantos[0].accuracy).toBeUndefined();
    expect(contorno.areaM2).toBeGreaterThan(60);
    expect(contorno.areaM2).toBeLessThan(200);
  });

  it('arrastar um canto numerado corrige o desenho gravado', async () => {
    const onGravar = abrir();
    await marcarQuatroCantosNoMapa();
    expect(screen.getByText('4 canto(s) marcado(s)')).toBeTruthy();

    // O canto 1 estava errado: o auditor arrasta o número 1 para o lugar certo.
    const novo = { lat: -16.70505, lng: -49.09125 };
    act(() => {
      cantoArrastavel(1)?.arrastarPara(novo.lat, novo.lng);
    });
    expect(screen.getByText(/Canto 1 ajustado à mão/i)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Gravar contorno e abrir inventário/i }));
    const contorno = onGravar.mock.calls[0][0];
    expect(contorno.cantos[0].lat).toBeCloseTo(novo.lat, 6);
    expect(contorno.cantos[0].lng).toBeCloseTo(novo.lng, 6);
    expect(contorno.cantos[0].origem).toBe('mapa');
  });

  it('volta ao primeiro canto fecha o desenho sem criar um quinto ponto sobreposto', async () => {
    abrir();
    await marcarQuatroCantosNoMapa();
    // Toque a ~0,4 m da porta: fecha, não conta como canto novo.
    tocar(-16.705104, -49.0912);
    await marcar(4);
    expect(screen.getByText('4 canto(s) marcado(s)')).toBeTruthy();
    expect(screen.getByText(/já fecha no primeiro canto/i)).toBeTruthy();
  });

  it('avisa quando a precisão do canto passa de metade do menor lado', async () => {
    lerSempre(CANTOS[0][0], CANTOS[0][1], 8);
    abrir();

    await waitFor(() => {
      expect(botaoDeMarcar().disabled).toBe(false);
    });
    await marcar(1);
    expect(screen.getByText('1 canto(s) marcado(s)')).toBeTruthy();
    // Um canto só ainda não tem lado: sem aviso.
    expect(screen.queryByRole('status')).toBeNull();

    tocar(CANTOS[1][0], CANTOS[1][1]);
    await marcar(2);
    const aviso = await screen.findByRole('status');
    expect(aviso.textContent).toContain('Canto 1 com GPS ±8 m');
    expect(aviso.textContent).toContain('metade do menor lado');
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

  it('mede o canto com leituras novas, com o operador já parado no canto', async () => {
    lerSempre(CANTOS[0][0], CANTOS[0][1], 6);
    const onGravar = abrir();

    await waitFor(() => expect(botaoDeMarcar().disabled).toBe(false));
    fireEvent.click(botaoDeMarcar());
    // O botão mostra a medição em curso: cinco leituras novas, uma a uma.
    expect(screen.getByText(/A medir canto 1 · 1 de 5/i)).toBeTruthy();
    await waitFor(() => expect(screen.getByText('1 canto(s) marcado(s)')).toBeTruthy());

    for (let i = 1; i < CANTOS.length; i += 1) {
      tocar(CANTOS[i][0], CANTOS[i][1]);
      await marcar(i + 1);
    }
    fireEvent.click(screen.getByRole('button', { name: /Gravar contorno e abrir inventário/i }));

    const contorno = onGravar.mock.calls[0][0];
    // O canto medido é do sensor e traz a precisão que a mediana declarou.
    expect(contorno.cantos[0].origem).toBe('gps');
    expect(contorno.cantos[0].accuracy).toBe(6);
    expect(contorno.cantos[0].lat).toBeCloseTo(CANTOS[0][0], 6);
    expect(contorno.cantos[0].lng).toBeCloseTo(CANTOS[0][1], 6);
    // Os cantos postos no mapa entram logo, sem medição.
    expect(contorno.cantos[1].origem).toBe('mapa');
  });

  /** Sensor que demora 30 ms por leitura e conta as leituras ao mesmo tempo. */
  const sensorQueDemora = () => {
    const estado = { chamadas: 0, emCurso: 0, maximo: 0 };
    getCurrentLocation.mockImplementation(async (forcar?: boolean) => {
      if (!forcar) return null;
      estado.chamadas += 1;
      estado.emCurso += 1;
      estado.maximo = Math.max(estado.maximo, estado.emCurso);
      await new Promise((resolve) => setTimeout(resolve, 30));
      estado.emCurso -= 1;
      return { lat: CANTOS[0][0], lng: CANTOS[0][1], accuracy: 6, altitude: null };
    });
    return estado;
  };

  it('volta a ler o pino logo depois de terminar a medição, sem leituras ao mesmo tempo', async () => {
    const sensor = sensorQueDemora();
    abrir();
    await waitFor(() => expect(botaoDeMarcar().disabled).toBe(false));

    const antes = sensor.chamadas;
    fireEvent.click(botaoDeMarcar());
    // Cinco leituras da medição e mais uma do pino, antes do ciclo de 1,2 s.
    await waitFor(() => expect(sensor.chamadas).toBeGreaterThan(antes + LEITURAS_POR_CANTO), {
      timeout: 1000
    });
    expect(screen.getByText('1 canto(s) marcado(s)')).toBeTruthy();
    expect(sensor.maximo).toBe(1);
  });

  it('volta a ler o pino depois de cancelar, sem leituras ao mesmo tempo', async () => {
    const sensor = sensorQueDemora();
    abrir();
    await waitFor(() => expect(botaoDeMarcar().disabled).toBe(false));

    fireEvent.click(botaoDeMarcar());
    expect(screen.getByText(/A medir canto 1 · 1 de 5/i)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Cancelar medição/i }));

    const antes = sensor.chamadas;
    // A leitura da medição ainda corria: o pino só começa depois de ela acabar.
    await waitFor(() => expect(sensor.chamadas).toBeGreaterThan(antes), { timeout: 1000 });
    expect(sensor.maximo).toBe(1);
    expect(screen.getByText('0 canto(s) marcado(s)')).toBeTruthy();
  });

  it('mostra a medida de cada lado ao lado do desenho', async () => {
    abrir();
    // Com um canto só ainda não há lado para medir.
    tocar(CANTOS[0][0], CANTOS[0][1]);
    await marcar(1);
    expect(screen.queryByLabelText('Lados do contorno em metros')).toBeNull();

    for (let i = 1; i < CANTOS.length; i += 1) {
      tocar(CANTOS[i][0], CANTOS[i][1]);
      await marcar(i + 1);
    }

    const lados = screen.getByLabelText('Lados do contorno em metros');
    const texto = lados.textContent ?? '';
    // Quatro paredes, cada uma com o seu comprimento em metros.
    expect(texto).toContain('1→2');
    expect(texto).toContain('2→3');
    expect(texto).toContain('3→4');
    expect(texto).toContain('4→1');
    expect(texto.match(/\d+,\d m/g)).toHaveLength(4);
  });

  it('deixa cancelar a medição do canto sem gravar meio canto', async () => {
    let chamadas = 0;
    getCurrentLocation.mockImplementation(async (forcar?: boolean) => {
      if (!forcar) return null;
      chamadas += 1;
      // A primeira leitura põe o pino; as seguintes nunca respondem.
      if (chamadas === 1) {
        return { lat: CANTOS[0][0], lng: CANTOS[0][1], accuracy: 7, altitude: null };
      }
      return new Promise<null>(() => undefined);
    });
    abrir();

    await waitFor(() => expect(botaoDeMarcar().disabled).toBe(false));
    fireEvent.click(botaoDeMarcar());
    expect(screen.getByText(/A medir canto 1 · 1 de 5/i)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Cancelar medição/i }));

    // Nada foi marcado e o ecrã volta a pedir o canto 1.
    expect(screen.getByText('0 canto(s) marcado(s)')).toBeTruthy();
    expect(screen.getByText(/Medição cancelada/i)).toBeTruthy();
    expect(botaoDeMarcar().textContent).toContain('Marcar canto 1');
    expect(screen.queryByRole('button', { name: /Cancelar medição/i })).toBeNull();
  });

  it('recusa gravar quando um lado fica abaixo de 1 m', async () => {
    abrir();
    // Triângulo com o canto 3 a 50 cm do canto 2: é o mesmo canto duas vezes.
    const curtos: Array<[number, number]> = [
      [-16.7051, -49.0912],
      [-16.7051, -49.0911],
      [-16.7051045, -49.0911]
    ];
    for (let i = 0; i < curtos.length; i += 1) {
      tocar(curtos[i][0], curtos[i][1]);
      await marcar(i + 1);
    }

    expect(screen.getByText(/Lado 2 com 0,5 m: mínimo 1 m para gravar/i)).toBeTruthy();
    const gravar = screen.getByRole('button', {
      name: /Gravar contorno e abrir inventário/i
    }) as HTMLButtonElement;
    expect(gravar.disabled).toBe(true);
  });
});

describe('mapear contorno — correção do desvio do GPS', () => {
  // Caso medido em campo: o pino ficou 15 a 18 m do operador e não se
  // aproximou. O toque no mapa diz onde o operador está de pé, e a app passa a
  // somar essa diferença às leituras do sensor.
  const sensor = { lat: CANTOS[0][0], lng: CANTOS[0][1] };
  const dePe = { lat: sensor.lat + 0.00015, lng: sensor.lng };

  /** A correção pede três toques no mesmo ponto; a mediana fecha a conta. */
  const tocarTresVezes = (lat: number, lng: number) => {
    for (let i = 0; i < TOQUES_DE_REFERENCIA; i += 1) tocar(lat, lng);
  };

  it('mede o desvio no mapa e grava o canto já corrigido', async () => {
    lerSempre(sensor.lat, sensor.lng, 7);
    const onGravar = abrir();

    await waitFor(() => expect(marcadorAtivo('rascunho')).toBeTruthy());
    expect(screen.getByText(/GPS ±7 m · BOA/i)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Corrigir desvio do GPS' }));
    // O modo de referência escreve a instrução no aviso e no rodapé.
    expect(
      screen.getAllByText(/Toque 3 vezes no mesmo ponto onde estás de pé/i).length
    ).toBeGreaterThan(0);
    tocar(dePe.lat, dePe.lng);

    // Um toque ainda não fecha a correção: o ecrã pede o segundo.
    expect(screen.getAllByText(/Toque 2 de 3/i).length).toBeGreaterThan(0);
    expect(
      screen.getByRole('button', { name: 'Corrigir desvio do GPS' }).getAttribute('aria-pressed')
    ).toBe('true');

    // Segundos e terceiro toques no mesmo ponto fecham a mediana.
    for (let i = 1; i < TOQUES_DE_REFERENCIA; i += 1) tocar(dePe.lat, dePe.lng);

    // O aviso e a linha do desvio dizem quanto foi corrigido.
    expect(screen.getAllByText(/Desvio de 17 m corrigido/i).length).toBeGreaterThan(0);
    expect(screen.getByText(/GPS ±7 m · BOA · desvio 17 m/i)).toBeTruthy();

    await marcar(1);
    for (let i = 1; i < CANTOS.length; i += 1) {
      tocar(CANTOS[i][0], CANTOS[i][1]);
      await marcar(i + 1);
    }
    expect(screen.getByText('CONTORNO PRONTO')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Gravar contorno e abrir inventário/i }));
    const contorno = onGravar.mock.calls[0][0];
    // O canto 1 ficou no ponto onde o operador está, não nos 17 m do sensor.
    expect(contorno.cantos[0].lat).toBeCloseTo(dePe.lat, 6);
    expect(contorno.cantos[0].lng).toBeCloseTo(dePe.lng, 6);
    expect(contorno.cantos[0].origem).toBe('gps');
    // O registo diz que houve correção e de quanto foi.
    expect(contorno.cantos[0].desvioM).toBeCloseTo(16.7, 0);
  });

  it('é o passo 1: pede os três toques antes de deixar marcar o canto 1', async () => {
    lerSempre(sensor.lat, sensor.lng, 7);
    const onGravar = abrir(vi.fn(), { comPasso1: true });

    expect(screen.getByText('PASSO 1 · GPS')).toBeTruthy();
    expect(screen.getByText(/TOQUE 3 VEZES ONDE ESTÁS DE PÉ/i)).toBeTruthy();
    await waitFor(() => expect(marcadorAtivo('rascunho')).toBeTruthy());
    // Com o passo 1 aberto o botão do canto não grava nada.
    expect(botaoDeMarcar().disabled).toBe(true);

    tocarTresVezes(dePe.lat, dePe.lng);

    // A mediana fica aplicada e o canto 1 já nasce corrigido.
    expect(screen.getByText(/GPS ±7 m · BOA · desvio 17 m/i)).toBeTruthy();
    expect(botaoDeMarcar().disabled).toBe(false);
    await marcar(1);

    for (let i = 1; i < CANTOS.length; i += 1) {
      tocar(CANTOS[i][0], CANTOS[i][1]);
      await marcar(i + 1);
    }
    fireEvent.click(screen.getByRole('button', { name: /Gravar contorno e abrir inventário/i }));
    const contorno = onGravar.mock.calls[0][0];
    expect(contorno.cantos[0].lat).toBeCloseTo(dePe.lat, 6);
    expect(contorno.cantos[0].lng).toBeCloseTo(dePe.lng, 6);
    expect(contorno.cantos[0].desvioM).toBeCloseTo(16.7, 0);
  });

  it('«Saltar esta correção» deixa seguir só com o GPS', () => {
    abrir(vi.fn(), { comPasso1: true });
    expect(screen.getByText('PASSO 1 · GPS')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Saltar esta correção/i }));

    expect(screen.queryByText('PASSO 1 · GPS')).toBeNull();
    expect(screen.getByText('CANTO 1')).toBeTruthy();
    expect(screen.getByText(/Correção saltada/i)).toBeTruthy();
  });

  it('«Recomeçar» volta ao passo 1 quando ainda não há correção', async () => {
    abrir();
    tocar(CANTOS[0][0], CANTOS[0][1]);
    await marcar(1);

    fireEvent.click(screen.getByRole('button', { name: 'Recomeçar contorno' }));

    expect(screen.getByText('0 canto(s) marcado(s)')).toBeTruthy();
    expect(screen.getByText('PASSO 1 · GPS')).toBeTruthy();
  });

  it('recusa um toque de referência longe demais e pede outro toque', async () => {
    lerSempre(sensor.lat, sensor.lng, 7);
    abrir();

    await waitFor(() => expect(marcadorAtivo('rascunho')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'Corrigir desvio do GPS' }));

    // ~100 m a norte: dedo a escorregar no mapa, não um ponto de pé.
    tocar(sensor.lat + 0.0009, sensor.lng);
    expect(screen.getByRole('alert').textContent).toContain('longe demais para um desvio');
    expect(screen.queryByText(/desvio 100 m/i)).toBeNull();
    // O modo de referência continua ligado à espera do toque certo.
    expect(
      screen.getByRole('button', { name: 'Corrigir desvio do GPS' }).getAttribute('aria-pressed')
    ).toBe('true');

    tocarTresVezes(dePe.lat, dePe.lng);
    expect(screen.getByText(/GPS ±7 m · BOA · desvio 17 m/i)).toBeTruthy();
  });

  it('usa a mediana e não a média: um toque mau não arrasta a correção', async () => {
    lerSempre(sensor.lat, sensor.lng, 9);
    abrir();

    await waitFor(() => expect(marcadorAtivo('rascunho')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'Corrigir desvio do GPS' }));

    // 17 m, depois um toque a 37 m (leitura esquisita), outra vez 17 m.
    tocar(dePe.lat, dePe.lng);
    tocar(sensor.lat + 0.00033, sensor.lng);
    tocar(dePe.lat, dePe.lng);

    // A média daria ~23 m; a mediana devolve os 17 m dos dois toques bons.
    expect(screen.getByText(/GPS ±9 m · BOA · desvio 17 m/i)).toBeTruthy();
    expect(screen.getAllByText(/Desvio de 17 m corrigido com a mediana/i).length).toBeGreaterThan(0);
  });

  it('«Sem correção» devolve o pino à leitura crua do sensor', async () => {
    lerSempre(sensor.lat, sensor.lng, 7);
    abrir();

    await waitFor(() => expect(marcadorAtivo('rascunho')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'Corrigir desvio do GPS' }));
    tocarTresVezes(dePe.lat, dePe.lng);
    expect(screen.getByText(/desvio 17 m/i)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Sem correção/i }));
    expect(screen.queryByText(/desvio 17 m/i)).toBeNull();
    expect(screen.getByText(/Correção retirada/i)).toBeTruthy();
  });
});
