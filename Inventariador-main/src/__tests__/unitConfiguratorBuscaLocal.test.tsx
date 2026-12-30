// @vitest-environment jsdom
// Regressão: no APK de campo, buscar "CICOPAL" na âncora mostrava
// "BUSCA INDISPONÍVEL" mesmo com a base local carregada. A busca local só lia
// `db.ativos`, só a coluna `endereco` e exigia GPS no próprio ativo; ignorava
// as âncoras de unidade e o baseline, e caía na nuvem (offline → erro).
// Agora a busca local usa âncoras + endereços locais, e quando só a nuvem falha
// o aviso diz isso de forma clara.
import 'fake-indexeddb/auto';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { createRoot } from 'react-dom/client';
import UnitConfigurator from '../components/UnitConfigurator';
import { db } from '../services/sqliteService';
import type { UnitConfig, User } from '../types';
import nominatimMorrinhos from './fixtures/nominatimMorrinhosGoias.json';
import nominatimUberlandia from './fixtures/nominatimUberlandia.json';
import nominatimRio from './fixtures/nominatimRioDeJaneiro.json';
import nominatimSaoPaulo from './fixtures/nominatimSaoPaulo.json';

vi.mock('maplibre-gl', () => {
  class MapaFalso {
    on = vi.fn();
    remove = vi.fn();
    getSource = vi.fn(() => undefined);
    addSource = vi.fn();
    addLayer = vi.fn();
    setLayoutProperty = vi.fn();
    flyTo = vi.fn();
    zoomIn = vi.fn();
    zoomOut = vi.fn();
  }
  return { default: { Map: MapaFalso, Marker: class {} } };
});

// Porta da leitura das âncoras da nuvem. Aberta por omissão; um teste fecha-a
// para forçar a busca a terminar ANTES de a unidade carregar.
const nuvem = vi.hoisted(() => ({
  porta: Promise.resolve() as Promise<void>,
  extras: [] as UnitConfig[]
}));

vi.mock('../services/supabaseService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/supabaseService')>();
  return {
    ...actual,
    saveUnitConfig: vi.fn(async () => true),
    saveUnitConfigFlags: vi.fn(async () => true),
    fetchUnitConfigs: vi.fn(async (tenantid: string, opcoes?: { aoCarregarLocais?: (configs: UnitConfig[]) => void }) => {
      // Entrega as âncoras locais antes da porta da nuvem: a tela não espera.
      if (opcoes?.aoCarregarLocais) {
        opcoes.aoCarregarLocais(await actual.readLocalUnitConfigs(tenantid));
      }
      await nuvem.porta;
      const base = await actual.fetchUnitConfigs(tenantid);
      return [...base, ...nuvem.extras];
    })
  };
});

const ADMIN: User = { tenantid: 'CICOPAL', email: 'admin@gbr.com', role: 'ADMIN' } as unknown as User;
const UNIT = '010101 CICOPAL GO';

// Orçamento folgado: com a suíte inteira a correr em paralelo, a máquina fica
// carregada e os temporizadores deste ficheiro atrasam. Com 6 s os testes da
// busca na nuvem chegavam a falhar sem que a app tivesse um erro — passavam
// sozinhos em ~1,2 s. O teto por teste é 30 s; este 15 s é o que cabe dentro.
// Cada `until` espera pelo texto TODO que o teste depois verifica: a âncora
// aparece primeiro e a latitude/longitude só no render seguinte, por isso um
// marcador sozinho deixava a asserção a ler o ecrã a meio.
async function until<T>(probe: () => T | undefined, timeoutMs = 60000, stepMs = 50): Promise<T> {
  const start = Date.now();
  let last: T | undefined;
  while (Date.now() - start < timeoutMs) {
    last = probe();
    if (last !== undefined) return last;
    await new Promise((r) => setTimeout(r, stepMs));
  }
  return probe() as T;
}

/** Texto do ecrã quando uma espera esgota: sem isto a falha não diz o que a app mostrou. */
const ecraNaFalha = (container: HTMLElement) =>
  `ecrã no fim da espera: ${(container.textContent ?? '').slice(0, 400)}`;

const puts = (rows: Array<Record<string, unknown>>) =>
  db.ativos.bulkPut(rows as unknown as Parameters<typeof db.ativos.bulkPut>[0]);
const putLocal = (rows: Array<Record<string, unknown>>) =>
  db.local_assets.bulkPut(rows as unknown as Parameters<typeof db.local_assets.bulkPut>[0]);

async function buscar(container: HTMLElement, termo: string) {
  const input = await until(() => (container.querySelector('input[type="text"]') as HTMLInputElement) || undefined);
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
  setter?.call(input, termo);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  const form = container.querySelector('form');
  expect(form).toBeTruthy();
  form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
}

const chamouNominatim = (espiao: ReturnType<typeof vi.fn>): boolean =>
  espiao.mock.calls.some((args) => String(args[0] || '').includes('nominatim.openstreetmap.org'));

let fetchEspiao: ReturnType<typeof vi.fn>;

beforeEach(async () => {
  localStorage.clear();
  sessionStorage.clear();
  localStorage.setItem('app_database_mode', 'INTERNAL');
  sessionStorage.setItem('tenantid', 'CICOPAL');
  nuvem.porta = Promise.resolve();
  nuvem.extras = [];
  await db.ativos.clear();
  await db.local_assets.clear();
  await db.addresses.clear();
  fetchEspiao = vi.fn(() => Promise.reject(new Error('offline')));
  vi.stubGlobal('fetch', fetchEspiao);
});

afterEach(async () => {
  vi.unstubAllGlobals();
  await db.ativos.clear();
  await db.local_assets.clear();
  await db.addresses.clear();
});

describe('UnitConfigurator — busca da âncora offline com dados locais', () => {
  it('acha "CICOPAL" na âncora local guardada e não recorre à nuvem', async () => {
    localStorage.setItem('local_unit_configs', JSON.stringify({
      [`CICOPAL_${UNIT}`]: {
        tenantid: 'CICOPAL',
        filial: UNIT,
        unit_id: UNIT,
        lat: -16.706719,
        lng: -49.106422,
        radius_meters: 500,
        is_active: true
      }
    }));
    await puts([{ tenantid: 'CICOPAL', primarykey: 'K1', id: 'K1', filial: '010101_CICOPAL_GO', endereco: 'PORTARIA', _is_deleted: 0, _conferido: 0 }]);

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
      root.render(
        React.createElement(UnitConfigurator, {
          user: ADMIN,
          units: [UNIT],
          onBack: () => {},
          initialUnit: UNIT
        })
      );
      await until(() => (container.textContent?.includes('-16.706719') ? true : undefined));

      await buscar(container, 'CICOPAL');

      const ok = await until(() =>
        container.textContent?.includes('COORDENADAS LOCAIS ENCONTRADAS') ? true : undefined
      );
      expect(ok, ecraNaFalha(container)).toBe(true);
      expect(container.textContent).not.toContain('BUSCA INDISPONÍVEL');
      expect(chamouNominatim(fetchEspiao)).toBe(false);
    } finally {
      root.unmount();
      container.remove();
    }
  }, 120000);

  it('acha localidade com GPS guardada em local_assets e usa a coordenada local', async () => {
    await putLocal([{
      tenantid: 'CICOPAL',
      primarykey: 'K2',
      id: 'K2',
      filial: '010101_CICOPAL_GO',
      endereco: 'ALMOXARIFADO CENTRAL',
      latitude: -16.70,
      longitude: -49.10,
      _is_deleted: 0,
      _conferido: 0
    }]);

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
      root.render(
        React.createElement(UnitConfigurator, {
          user: ADMIN,
          units: [UNIT],
          onBack: () => {},
          initialUnit: UNIT
        })
      );
      await until(() => (container.textContent?.includes('AGUARDANDO GPS') ? true : undefined));

      await buscar(container, 'ALMOXARIFADO');

      const ok = await until(() =>
        container.textContent?.includes('COORDENADAS LOCAIS ENCONTRADAS') &&
        container.textContent?.includes('ALMOXARIFADO CENTRAL')
          ? true
          : undefined
      );
      expect(ok, ecraNaFalha(container)).toBe(true);
      expect(chamouNominatim(fetchEspiao)).toBe(false);
    } finally {
      root.unmount();
      container.remove();
    }
  }, 120000);

  it('quando nada existe na base local e a nuvem falha, o aviso diz que só a nuvem falhou', async () => {
    await puts([{ tenantid: 'CICOPAL', primarykey: 'K1', id: 'K1', filial: '010101_CICOPAL_GO', endereco: 'PORTARIA', _is_deleted: 0, _conferido: 0 }]);

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
      root.render(
        React.createElement(UnitConfigurator, {
          user: ADMIN,
          units: [UNIT],
          onBack: () => {},
          initialUnit: UNIT
        })
      );
      await until(() => (container.textContent?.includes('AGUARDANDO GPS') ? true : undefined));

      await buscar(container, 'LUGAR INEXISTENTE XYZ');

      const aviso = await until(() =>
        container.textContent?.includes('NÃO ESTÁ NA BASE LOCAL') &&
        container.textContent?.includes('BUSCA NA NUVEM FALHOU')
          ? true
          : undefined
      );
      expect(aviso, ecraNaFalha(container)).toBe(true);
      expect(chamouNominatim(fetchEspiao)).toBe(true);
    } finally {
      root.unmount();
      container.remove();
    }
  }, 120000);

  it('busca "Morrinhos, Goiás" na nuvem e cai na sede urbana, não no centro do município', async () => {
    // Resposta real do Nominatim (guardada em fixtures): o 1.º resultado é o limite
    // do município (-17.800178, zona rural) e o 2.º é a sede urbana (-17.733369).
    const urls: string[] = [];
    const fetchMorrinhos = vi.fn((url: string) => {
      urls.push(String(url));
      return Promise.resolve({ ok: true, json: async () => nominatimMorrinhos } as unknown as Response);
    });
    vi.stubGlobal('fetch', fetchMorrinhos);

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
      root.render(
        React.createElement(UnitConfigurator, {
          user: ADMIN,
          units: [UNIT],
          onBack: () => {},
          initialUnit: UNIT
        })
      );
      await until(() => (container.textContent?.includes('AGUARDANDO GPS') ? true : undefined));

      await buscar(container, 'Morrinhos, Goiás');

      const ok = await until(() =>
        container.textContent?.includes('-17.733369') &&
        container.textContent?.includes('CENTRALIZADO EM: MORRINHOS, GOIÁS')
          ? true
          : undefined
      );
      expect(ok, ecraNaFalha(container)).toBe(true);
      expect(container.textContent).not.toContain('-17.800178');
      const url = urls[0] || '';
      expect(url).toContain('countrycodes=br');
      expect(url).toContain('featuretype=city');
      expect(url).toContain('q=MORRINHOS%2C%20GOI%C3%81S');
    } finally {
      root.unmount();
      container.remove();
    }
  }, 120000);

  it.each([
    {
      nome: 'Uberlândia, Minas Gerais',
      fixture: nominatimUberlandia,
      esperado: '-18.918804',
      errado: '-18.986734'
    },
    {
      nome: 'Rio de Janeiro, Rio de Janeiro',
      fixture: nominatimRio,
      esperado: '-22.911014',
      errado: '-22.938153'
    },
    {
      nome: 'São Paulo, São Paulo',
      fixture: nominatimSaoPaulo,
      esperado: '-23.550651',
      errado: ''
    }
  ])('busca "$nome" na nuvem e cai na sede urbana', async ({ nome, fixture, esperado, errado }) => {
    const urls: string[] = [];
    const fetchCidade = vi.fn((url: string) => {
      const u = String(url);
      urls.push(u);
      if (u.includes('/reverse')) {
        const lat = new URL(u).searchParams.get('lat');
        const lon = new URL(u).searchParams.get('lon');
        const rev = fixture.reverse.find(x => x.lat === lat && x.lon === lon);
        return Promise.resolve({ ok: true, json: async () => rev?.reverse ?? {} } as unknown as Response);
      }
      return Promise.resolve({ ok: true, json: async () => fixture.search } as unknown as Response);
    });
    vi.stubGlobal('fetch', fetchCidade);

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
      root.render(
        React.createElement(UnitConfigurator, {
          user: ADMIN,
          units: [UNIT],
          onBack: () => {},
          initialUnit: UNIT
        })
      );
      await until(() => (container.textContent?.includes('AGUARDANDO GPS') ? true : undefined));

      await buscar(container, nome);

      const ok = await until(() =>
        container.textContent?.includes(esperado) &&
        container.textContent?.includes(`CENTRALIZADO EM: ${nome.toUpperCase()}`)
          ? true
          : undefined
      );
      expect(ok, ecraNaFalha(container)).toBe(true);
      if (errado) expect(container.textContent).not.toContain(errado);
      const urlBusca = urls.find(u => u.includes('/search')) || '';
      expect(urlBusca).toContain('countrycodes=br');
      expect(urlBusca).toContain('featuretype=city');
    } finally {
      root.unmount();
      container.remove();
    }
  }, 120000);

  it('quando a localidade existe localmente mas sem coordenadas, o aviso separa isso da falha da nuvem', async () => {
    await puts([{ tenantid: 'CICOPAL', primarykey: 'K1', id: 'K1', filial: '010101_CICOPAL_GO', endereco: 'PORTARIA', _is_deleted: 0, _conferido: 0 }]);

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
      root.render(
        React.createElement(UnitConfigurator, {
          user: ADMIN,
          units: [UNIT],
          onBack: () => {},
          initialUnit: UNIT
        })
      );
      await until(() => (container.textContent?.includes('AGUARDANDO GPS') ? true : undefined));

      await buscar(container, 'PORTARIA');

      const aviso = await until(() =>
        container.textContent?.includes('EXISTE NA BASE LOCAL') &&
        container.textContent?.includes('SEM COORDENADAS GRAVADAS') &&
        container.textContent?.includes('BUSCA NA NUVEM FALHOU (SEM REDE)')
          ? true
          : undefined
      );
      expect(aviso, ecraNaFalha(container)).toBe(true);
    } finally {
      root.unmount();
      container.remove();
    }
  }, 120000);

  it('busca "CICOPAL" sem âncora avisa que a filial está sem âncora e não chama o Nominatim', async () => {
    // O GPS do ativo é a posição do aparelho na leitura (ex.: Anápolis), não a
    // coordenada da filial. Sem âncora da unidade, buscar "CICOPAL" não pode
    // abrir o mapa nesse ponto, não anuncia «COORDENADAS LOCAIS ENCONTRADAS» e
    // não pergunta ao Nominatim — «CICOPAL» é uma filial, não uma cidade.
    await puts([{
      tenantid: 'CICOPAL',
      primarykey: 'K3',
      id: 'K3',
      filial: '010101_CICOPAL_GO',
      endereco: 'ALMOXARIFADO CENTRAL',
      latitude: -16.333283,
      longitude: -48.952576,
      _is_deleted: 0,
      _conferido: 0
    }]);

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
      root.render(
        React.createElement(UnitConfigurator, {
          user: ADMIN,
          units: [UNIT],
          onBack: () => {},
          initialUnit: UNIT
        })
      );
      await until(() => (container.textContent?.includes('AGUARDANDO GPS') ? true : undefined));

      await buscar(container, 'CICOPAL');

      const aviso = await until(() =>
        container.textContent?.includes('ESTÁ SEM ÂNCORA GPS GRAVADA') &&
        container.textContent?.includes(UNIT)
          ? true
          : undefined
      );
      expect(aviso, ecraNaFalha(container)).toBe(true);
      expect(container.textContent).not.toContain('COORDENADAS LOCAIS ENCONTRADAS');
      expect(container.textContent).not.toContain('-16.333283');
      expect(chamouNominatim(fetchEspiao)).toBe(false);
    } finally {
      root.unmount();
      container.remove();
    }
  }, 120000);

  it('âncora local aparece no formulário sem esperar pela nuvem', async () => {
    localStorage.setItem('local_unit_configs', JSON.stringify({
      [`CICOPAL_${UNIT}`]: {
        tenantid: 'CICOPAL',
        filial: UNIT,
        unit_id: UNIT,
        lat: -16.706719,
        lng: -49.106422,
        radius_meters: 500,
        is_active: true
      }
    }));
    let abrirNuvem: () => void = () => {};
    nuvem.porta = new Promise<void>((resolve) => {
      abrirNuvem = () => resolve();
    });

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
      root.render(
        React.createElement(UnitConfigurator, {
          user: ADMIN,
          units: [UNIT],
          onBack: () => {},
          initialUnit: UNIT
        })
      );
      // A porta da nuvem continua FECHADA: a âncora só pode vir do aparelho.
      const local = await until(() =>
        container.textContent?.includes('-16.706719') &&
        container.textContent?.includes('-49.106422')
          ? true
          : undefined
      );
      expect(local, ecraNaFalha(container)).toBe(true);
    } finally {
      abrirNuvem();
      nuvem.porta = Promise.resolve();
      root.unmount();
      container.remove();
    }
  }, 120000);

  it('âncora que só existe na nuvem é aplicada à unidade herdada quando a nuvem responde', async () => {
    // Sem âncora local para a unidade, o formulário espera pela nuvem e aplica
    // a âncora quando ela chega. Antes, a unidade era escolhida com a lista
    // local vazia e a âncora da nuvem já não era aplicada.
    nuvem.extras = [{
      tenantid: 'CICOPAL',
      filial: UNIT,
      unit_id: UNIT,
      lat: -16.706719,
      lng: -49.106422,
      radius_meters: 500,
      is_active: true
    }];
    let abrirNuvem: () => void = () => {};
    nuvem.porta = new Promise<void>((resolve) => {
      abrirNuvem = () => resolve();
    });

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
      root.render(
        React.createElement(UnitConfigurator, {
          user: ADMIN,
          units: [UNIT],
          onBack: () => {},
          initialUnit: UNIT
        })
      );
      // A porta da nuvem continua fechada: sem âncora local, nada de posição.
      await new Promise((r) => setTimeout(r, 150));
      expect(container.textContent).not.toContain('-16.706719');

      abrirNuvem();
      const aplicada = await until(() =>
        container.textContent?.includes('-16.706719') &&
        container.textContent?.includes('-49.106422')
          ? true
          : undefined
      );
      expect(aplicada, ecraNaFalha(container)).toBe(true);
    } finally {
      abrirNuvem();
      nuvem.porta = Promise.resolve();
      root.unmount();
      container.remove();
    }
  }, 120000);

  it('busca de cidade sem rede mostra SEM REDE no aviso', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
      root.render(
        React.createElement(UnitConfigurator, {
          user: ADMIN,
          units: [UNIT],
          onBack: () => {},
          initialUnit: UNIT
        })
      );
      await until(() => (container.textContent?.includes('AGUARDANDO GPS') ? true : undefined));

      await buscar(container, 'LUGAR INEXISTENTE XYZ');

      const aviso = await until(() =>
        container.textContent?.includes('BUSCA NA NUVEM FALHOU (SEM REDE)') ? true : undefined
      );
      expect(aviso, ecraNaFalha(container)).toBe(true);
    } finally {
      root.unmount();
      container.remove();
    }
  }, 120000);

  it('busca de cidade com tempo esgotado mostra TEMPO ESGOTADO no aviso', async () => {
    const abortado = Object.assign(new Error('aborted'), { name: 'AbortError' });
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(abortado)));

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
      root.render(
        React.createElement(UnitConfigurator, {
          user: ADMIN,
          units: [UNIT],
          onBack: () => {},
          initialUnit: UNIT
        })
      );
      await until(() => (container.textContent?.includes('AGUARDANDO GPS') ? true : undefined));

      await buscar(container, 'LUGAR INEXISTENTE XYZ');

      const aviso = await until(() =>
        container.textContent?.includes('BUSCA NA NUVEM FALHOU (TEMPO ESGOTADO') ? true : undefined
      );
      expect(aviso, ecraNaFalha(container)).toBe(true);
    } finally {
      root.unmount();
      container.remove();
    }
  }, 120000);

  it('busca de cidade com servidor fora mostra SERVIDOR SEM RESPOSTA no aviso', async () => {
    vi.stubGlobal('fetch', vi.fn(() =>
      Promise.resolve({ ok: false, status: 503 } as unknown as Response)
    ));

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
      root.render(
        React.createElement(UnitConfigurator, {
          user: ADMIN,
          units: [UNIT],
          onBack: () => {},
          initialUnit: UNIT
        })
      );
      await until(() => (container.textContent?.includes('AGUARDANDO GPS') ? true : undefined));

      await buscar(container, 'LUGAR INEXISTENTE XYZ');

      const aviso = await until(() =>
        container.textContent?.includes('BUSCA NA NUVEM FALHOU (SERVIDOR SEM RESPOSTA)') ? true : undefined
      );
      expect(aviso, ecraNaFalha(container)).toBe(true);
    } finally {
      root.unmount();
      container.remove();
    }
  }, 120000);

  it('busca de cidade sem resultado mostra SEM RESULTADO no aviso', async () => {
    vi.stubGlobal('fetch', vi.fn(() =>
      Promise.resolve({ ok: true, json: async () => [] } as unknown as Response)
    ));

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
      root.render(
        React.createElement(UnitConfigurator, {
          user: ADMIN,
          units: [UNIT],
          onBack: () => {},
          initialUnit: UNIT
        })
      );
      await until(() => (container.textContent?.includes('AGUARDANDO GPS') ? true : undefined));

      await buscar(container, 'LUGAR INEXISTENTE XYZ');

      const aviso = await until(() =>
        container.textContent?.includes('SEM RESULTADO PARA') ? true : undefined
      );
      expect(aviso, ecraNaFalha(container)).toBe(true);
    } finally {
      root.unmount();
      container.remove();
    }
  }, 120000);

  it('prefere a âncora da unidade selecionada quando "CICOPAL" casa com várias filiais', async () => {
    localStorage.setItem('local_unit_configs', JSON.stringify({
      'CICOPAL_010102 CICOPAL PA': {
        tenantid: 'CICOPAL',
        filial: '010102 CICOPAL PA',
        unit_id: '010102 CICOPAL PA',
        lat: -1.450000,
        lng: -48.490000,
        radius_meters: 500,
        is_active: true
      },
      [`CICOPAL_${UNIT}`]: {
        tenantid: 'CICOPAL',
        filial: UNIT,
        unit_id: UNIT,
        lat: -16.706719,
        lng: -49.106422,
        radius_meters: 500,
        is_active: true
      }
    }));

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
      root.render(
        React.createElement(UnitConfigurator, {
          user: ADMIN,
          units: [UNIT],
          onBack: () => {},
          initialUnit: UNIT
        })
      );
      await until(() => (container.textContent?.includes('-16.706719') ? true : undefined));

      await buscar(container, 'CICOPAL');

      const ok = await until(() =>
        container.textContent?.includes('COORDENADAS LOCAIS ENCONTRADAS: 010101 CICOPAL GO') ? true : undefined
      );
      expect(ok, ecraNaFalha(container)).toBe(true);
      expect(container.textContent).not.toContain('-1.450000');
      expect(chamouNominatim(fetchEspiao)).toBe(false);
    } finally {
      root.unmount();
      container.remove();
    }
  }, 120000);

  it('encontra a âncora da unidade pelo código da filial (010102) sem recorrer à nuvem', async () => {
    localStorage.setItem('app_database_mode', 'SUPABASE');
    Object.defineProperty(window.navigator, 'onLine', { value: false, configurable: true });
    const OUTRA = '010102 CICOPAL PA';
    localStorage.setItem('local_unit_configs', JSON.stringify({
      [`CICOPAL_${OUTRA}`]: {
        tenantid: 'CICOPAL',
        filial: OUTRA,
        unit_id: OUTRA,
        lat: -1.455000,
        lng: -48.490000,
        radius_meters: 500,
        is_active: true
      }
    }));

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
      root.render(
        React.createElement(UnitConfigurator, {
          user: ADMIN,
          units: [UNIT, OUTRA],
          onBack: () => {},
          initialUnit: UNIT
        })
      );
      await until(() => (container.textContent?.includes('AGUARDANDO GPS') ? true : undefined));

      await buscar(container, '010102');

      const ok = await until(() =>
        container.textContent?.includes('COORDENADAS LOCAIS ENCONTRADAS: 010102 CICOPAL PA') &&
        container.textContent?.includes('-1.455000')
          ? true
          : undefined
      );
      expect(ok, ecraNaFalha(container)).toBe(true);
      expect(chamouNominatim(fetchEspiao)).toBe(false);
    } finally {
      Object.defineProperty(window.navigator, 'onLine', { value: true, configurable: true });
      root.unmount();
      container.remove();
    }
  }, 120000);

  it('busca terminada antes de a unidade carregar deixa a latitude e o botão de fixar ativo', async () => {
    // O erro de campo: a busca só gravava a coordenada quando `selectedUnit`
    // existia. Aqui a leitura das âncoras da nuvem fica retida, a busca corre e
    // o operador vê o lugar — o formulário tem de ficar com a coordenada.
    let abrirNuvem: () => void = () => {};
    nuvem.porta = new Promise<void>((resolve) => {
      abrirNuvem = () => resolve();
    });
    const fetchMorrinhos = vi.fn(() =>
      Promise.resolve({ ok: true, json: async () => nominatimMorrinhos } as unknown as Response)
    );
    vi.stubGlobal('fetch', fetchMorrinhos);

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
      root.render(
        React.createElement(UnitConfigurator, {
          user: ADMIN,
          units: [UNIT],
          onBack: () => {},
          initialUnit: UNIT
        })
      );
      await until(() => (container.textContent?.includes('AGUARDANDO GPS') ? true : undefined));

      await buscar(container, 'Morrinhos, Goiás');

      const botaoFixar = () => Array.from(container.querySelectorAll('button')).find(b =>
        b.textContent?.includes('FIXAR ÂNCORA GPS')
      ) as HTMLButtonElement | undefined;
      const aplicou = await until(() =>
        container.textContent?.includes('-17.733369') && botaoFixar()?.disabled === false
          ? true
          : undefined
      );
      expect(aplicou, ecraNaFalha(container)).toBe(true);

      // A unidade carrega depois da busca: a coordenada encontrada tem de ficar.
      abrirNuvem();
      await new Promise((r) => setTimeout(r, 300));
      expect(container.textContent, ecraNaFalha(container)).toContain('-17.733369');
      expect(botaoFixar()?.disabled).toBe(false);
    } finally {
      nuvem.porta = Promise.resolve();
      root.unmount();
      container.remove();
    }
  }, 120000);

  it('quando a busca falha, limpa a coordenada anterior e não deixa o pino no lugar antigo', async () => {
    // Âncora anterior (ex.: centro de Anápolis) já visível no formulário.
    localStorage.setItem('local_unit_configs', JSON.stringify({
      [`CICOPAL_${UNIT}`]: {
        tenantid: 'CICOPAL',
        filial: UNIT,
        unit_id: UNIT,
        lat: -16.326,
        lng: -48.952,
        radius_meters: 500,
        is_active: true
      }
    }));

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
      root.render(
        React.createElement(UnitConfigurator, {
          user: ADMIN,
          units: [UNIT],
          onBack: () => {},
          initialUnit: UNIT
        })
      );
      const ancoraVisivel = await until(() =>
        container.textContent?.includes('-16.326000') ? true : undefined
      );
      expect(ancoraVisivel).toBe(true);
      expect(sessionStorage.getItem(`kardek_temp_gps_lat_${UNIT}`)).toBe('-16.326');

      await buscar(container, 'LUGAR INEXISTENTE XYZ');

      const aviso = await until(() =>
        container.textContent?.includes('NÃO ESTÁ NA BASE LOCAL') ? true : undefined
      );
      expect(aviso, ecraNaFalha(container)).toBe(true);

      // A coordenada anterior sai do formulário e do rascunho: SALVAR fica travado.
      const limpou = await until(() =>
        !container.textContent?.includes('-16.326000') &&
        !container.textContent?.includes('-48.952000') &&
        (container.textContent?.includes('AGUARDANDO GPS') ? true : undefined)
      );
      expect(limpou).toBe(true);
      expect(sessionStorage.getItem(`kardek_temp_gps_lat_${UNIT}`)).toBeNull();
      expect(sessionStorage.getItem(`kardek_temp_gps_lng_${UNIT}`)).toBeNull();
      const botaoSalvar = Array.from(container.querySelectorAll('button')).find(b =>
        b.textContent?.includes('FIXAR ÂNCORA GPS')
      );
      expect(botaoSalvar).toBeTruthy();
      expect((botaoSalvar as HTMLButtonElement).disabled).toBe(true);
    } finally {
      root.unmount();
      container.remove();
    }
  }, 120000);
});
