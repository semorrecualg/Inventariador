import { describe, it, expect } from 'vitest';
import { ancoraDaFilial, centroDosPontos } from '../utils/centroDoMapa';

/** Storage mínimo para os testes, sem depender do jsdom. */
const makeStorage = (inicial: Record<string, string> = {}) => {
  const dados = new Map(Object.entries(inicial));
  return {
    get length() { return dados.size; },
    key: (i: number) => [...dados.keys()][i] ?? null,
    getItem: (k: string) => dados.get(k) ?? null,
    setItem: (k: string, v: string) => { dados.set(k, v); },
    removeItem: (k: string) => { dados.delete(k); },
    clear: () => dados.clear()
  };
};

describe('centroDosPontos', () => {
  it('devolve a média das leituras válidas', () => {
    const centro = centroDosPontos([{ lat: -16.7, lng: -49.2 }, { lat: -16.9, lng: -49.4 }]);
    expect(centro?.lat).toBeCloseTo(-16.8);
    expect(centro?.lng).toBeCloseTo(-49.3);
  });

  it('ignora (0,0), coordenadas impossíveis e lista vazia', () => {
    expect(centroDosPontos([])).toBeNull();
    expect(centroDosPontos(null)).toBeNull();
    expect(centroDosPontos([{ lat: 0, lng: 0 }, { lat: 999, lng: 0 }])).toBeNull();
    expect(centroDosPontos([{ lat: 0, lng: 0 }, { lat: -16.68, lng: -49.25 }]))
      .toEqual({ lat: -16.68, lng: -49.25 });
  });
});

describe('ancoraDaFilial', () => {
  it('lê a âncora gravada pelo FIXAR ÂNCORA GPS', () => {
    const local = makeStorage({
      'kardek_gps_ancora_010101 CICOPAL GO': JSON.stringify({ lat: -16.706719, lng: -49.253 })
    });
    expect(ancoraDaFilial('010101 CICOPAL GO', local, makeStorage()))
      .toEqual({ lat: -16.706719, lng: -49.253 });
  });

  it('compara a filial sem acento, caixa ou hífen', () => {
    const local = makeStorage({
      'kardek_gps_ancora_010301 feira-boa-ba': JSON.stringify({ lat: -12.2, lng: -38.9 })
    });
    expect(ancoraDaFilial('010301 FEIRA BOA BA', local, makeStorage()))
      .toEqual({ lat: -12.2, lng: -38.9 });
  });

  it('aceita o par gps_lat_/gps_lng_ só com config salva', () => {
    const session = makeStorage({
      'gps_lat_MATRIZ': '-16.7067189',
      'gps_lng_MATRIZ': '-49.25',
      'unit_gps_config_MATRIZ': '{}'
    });
    expect(ancoraDaFilial('MATRIZ', makeStorage(), session))
      .toEqual({ lat: -16.7067189, lng: -49.25 });
    expect(ancoraDaFilial('MATRIZ', makeStorage(), makeStorage({
      'gps_lat_MATRIZ': '-16.7',
      'gps_lng_MATRIZ': '-49.25'
    }))).toBeNull();
  });

  it('devolve null sem filial, sem âncora ou com JSON inválido', () => {
    expect(ancoraDaFilial('', makeStorage(), makeStorage())).toBeNull();
    expect(ancoraDaFilial('FILIAL X', makeStorage(), makeStorage())).toBeNull();
    expect(ancoraDaFilial('FILIAL X', makeStorage({
      'kardek_gps_ancora_FILIAL X': 'nao-e-json'
    }), makeStorage())).toBeNull();
    expect(ancoraDaFilial('FILIAL X', makeStorage({
      'kardek_gps_ancora_FILIAL X': JSON.stringify({ lat: 0, lng: 0 })
    }), makeStorage())).toBeNull();
  });
});
