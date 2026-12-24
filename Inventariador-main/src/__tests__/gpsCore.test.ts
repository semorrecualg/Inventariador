import { describe, it, expect } from 'vitest';
import {
  GPS_ACCURACY,
  GpsJitterFilter,
  isValidCoordinate,
  isPreciseFix,
  toGpsFix,
  distanceMeters,
  mediaDeLeiturasGps,
  classificarQualidadeGps,
  GPS_QUALITY,
  juntarLeitura,
  MAXIMO_DE_LEITURAS,
  leituraDentroDaNuvem,
  precisaoDaJanela,
} from '../utils/gpsCore';

const CURITIBA = { lat: -25.4284, lng: -49.2733 };

describe('gpsCore — poda da janela e precisão declarada', () => {
  const base = { lat: -16.7051, lng: -49.0912, em: 0 };

  it('aceita a leitura dentro da nuvem e recusa a que salta para fora', () => {
    expect(leituraDentroDaNuvem(base, { lat: base.lat + 0.00002, lng: base.lng, accuracy: 7 })).toBe(
      true
    );
    // ~17 m ao norte com erro declarado de 7 m: não entra na média.
    expect(
      leituraDentroDaNuvem(base, { lat: base.lat + 0.00015, lng: base.lng, accuracy: 7 })
    ).toBe(false);
  });

  it('quem declara erro grande tem folga de 2× o erro declarado', () => {
    expect(
      leituraDentroDaNuvem(base, { lat: base.lat + 0.00015, lng: base.lng, accuracy: 20 })
    ).toBe(true);
  });

  it('sem nuvem tudo entra: não há contra o que comparar', () => {
    expect(
      leituraDentroDaNuvem(null, { lat: base.lat + 0.01, lng: base.lng, accuracy: 7 })
    ).toBe(true);
  });

  it('precisão da janela é a melhor DECLARADA pelo sensor, não a da média', () => {
    expect(precisaoDaJanela([{ ...base, accuracy: 7 }, { ...base, accuracy: 12 }])).toBe(7);
    expect(precisaoDaJanela([{ ...base, accuracy: 0 }])).toBeNull();
    expect(precisaoDaJanela([])).toBeNull();
  });
});

describe('gpsCore — isValidCoordinate', () => {
  it('aceita coordenada real', () => {
    expect(isValidCoordinate(CURITIBA.lat, CURITIBA.lng)).toBe(true);
    expect(isValidCoordinate('-16.7', '-49.1')).toBe(true);
  });

  it('rejeita (0,0): null disfarçado de sensor', () => {
    expect(isValidCoordinate(0, 0)).toBe(false);
  });

  it('rejeita fora de faixa, NaN e não numérico', () => {
    expect(isValidCoordinate(91, 10)).toBe(false);
    expect(isValidCoordinate(10, 181)).toBe(false);
    expect(isValidCoordinate(NaN, 10)).toBe(false);
    expect(isValidCoordinate(null, null)).toBe(false);
    expect(isValidCoordinate('abc', '-49.1')).toBe(false);
  });
});

describe('gpsCore — precisão e qualidade', () => {
  it('só considera precisa dentro do limite pedido', () => {
    expect(isPreciseFix({ accuracy: 10 }, 30)).toBe(true);
    expect(isPreciseFix({ accuracy: 40 }, 30)).toBe(false);
    expect(isPreciseFix({ accuracy: 40 }, GPS_ACCURACY.COLLECT)).toBe(true);
    expect(isPreciseFix({ accuracy: 0 }, GPS_ACCURACY.COLLECT)).toBe(false);
    expect(isPreciseFix({ accuracy: Number.NaN }, GPS_ACCURACY.COLLECT)).toBe(false);
    expect(isPreciseFix(null)).toBe(false);
  });
});

describe('gpsCore — classificação de qualidade do ponto', () => {
  it('classifica a precisão em boa, média e fraca', () => {
    expect(classificarQualidadeGps(4)).toBe('boa');
    expect(classificarQualidadeGps(GPS_QUALITY.BOA)).toBe('boa');
    expect(classificarQualidadeGps(10.1)).toBe('media');
    expect(classificarQualidadeGps(GPS_QUALITY.MEDIA)).toBe('media');
    expect(classificarQualidadeGps(25.1)).toBe('fraca');
    expect(classificarQualidadeGps(GPS_QUALITY.FRACA)).toBe('fraca');
  });

  it('sem precisão de sensor não inventa qualidade', () => {
    expect(classificarQualidadeGps(null)).toBeNull();
    expect(classificarQualidadeGps(undefined)).toBeNull();
    expect(classificarQualidadeGps('')).toBeNull();
    expect(classificarQualidadeGps(0)).toBeNull();
    expect(classificarQualidadeGps(-3)).toBeNull();
    expect(classificarQualidadeGps(51)).toBeNull();
    expect(classificarQualidadeGps('n/d')).toBeNull();
  });
});

describe('gpsCore — toGpsFix', () => {
  it('converte coords do sensor', () => {
    const fix = toGpsFix({ latitude: CURITIBA.lat, longitude: CURITIBA.lng, accuracy: 8 }, 1000);
    expect(fix).toMatchObject({ lat: CURITIBA.lat, lng: CURITIBA.lng, accuracy: 8, source: 'sensor', at: 1000 });
  });

  it('devolve null quando a leitura é inválida ou sem precisão', () => {
    expect(toGpsFix({ latitude: 0, longitude: 0, accuracy: 5 })).toBeNull();
    expect(toGpsFix({ latitude: CURITIBA.lat, longitude: CURITIBA.lng })).toBeNull();
    expect(toGpsFix(null)).toBeNull();
  });
});

describe('gpsCore — GpsJitterFilter', () => {
  it('rejeita leitura sintética (nunca vira posição de ativo)', () => {
    const filter = new GpsJitterFilter();
    expect(filter.accept({ ...CURITIBA, accuracy: 5, source: 'synthetic', at: 0 })).toBe(false);
    expect(filter.lastAccepted).toBeNull();
  });

  it('aceita o primeiro fix preciso e descarta oscilação parado', () => {
    const filter = new GpsJitterFilter();
    const t0 = 1_000_000;
    expect(filter.accept({ ...CURITIBA, accuracy: 8, source: 'sensor', at: t0 }, t0)).toBe(true);

    // 2 metros de oscilação 5s depois: ruído de sensor parado.
    expect(filter.accept({ lat: CURITIBA.lat + 0.00002, lng: CURITIBA.lng, accuracy: 8, source: 'sensor', at: t0 }, t0 + 5000)).toBe(false);
  });

  it('descarta precisão acima do limite', () => {
    const filter = new GpsJitterFilter({ maxAccuracyM: 30 });
    expect(filter.accept({ ...CURITIBA, accuracy: 90, source: 'sensor', at: 0 }, 0)).toBe(false);
  });

  it('descarta salto impossível (ruído de rede celular)', () => {
    const filter = new GpsJitterFilter();
    const t0 = 2_000_000;
    expect(filter.accept({ ...CURITIBA, accuracy: 10, source: 'sensor', at: t0 }, t0)).toBe(true);
    // ~11 km em 30s => 366 m/s, fisicamente impossível para auditoria.
    expect(filter.accept({ lat: CURITIBA.lat + 0.1, lng: CURITIBA.lng, accuracy: 10, source: 'sensor', at: t0 }, t0 + 30_000)).toBe(false);
  });

  it('aceita deslocamento real depois do intervalo mínimo', () => {
    const filter = new GpsJitterFilter();
    const t0 = 3_000_000;
    expect(filter.accept({ ...CURITIBA, accuracy: 10, source: 'sensor', at: t0 }, t0)).toBe(true);
    // ~111 m ao norte em 120s => 0,9 m/s, caminhada normal.
    expect(filter.accept({ lat: CURITIBA.lat + 0.001, lng: CURITIBA.lng, accuracy: 10, source: 'sensor', at: t0 }, t0 + 120_000)).toBe(true);
  });
});

describe('gpsCore — reset do filtro', () => {
  it('após reset, o primeiro fix preciso volta a ser aceito', () => {
    const f = new GpsJitterFilter();
    const fix = toGpsFix({ latitude: CURITIBA.lat, longitude: CURITIBA.lng, accuracy: 8 }, 1000);
    expect(f.accept(fix, 1000)).toBe(true);
    f.reset();
    expect(f.accept(fix, 1000)).toBe(true);
  });
});

describe('gpsCore — média de leituras', () => {
  const leitura = (lat: number, lng: number, accuracy: number) => ({
    lat, lng, accuracy, source: 'sensor' as const, at: 0
  });

  it('faz a média de leituras boas e calcula uma precisão conservadora', () => {
    const media = mediaDeLeiturasGps([
      leitura(-16.7, -49.1, 10),
      leitura(-16.70002, -49.1, 12),
      leitura(-16.70004, -49.1, 8)
    ]);
    expect(media).not.toBeNull();
    expect(media?.leituras).toBe(3);
    // Média PONDERADA: o ponto puxa para a leitura mais precisa (-16.70004),
    // por isso fica abaixo do centro simples (-16.70002).
    expect(media?.lat).toBeLessThan(-16.70002);
    expect(media?.lat).toBeGreaterThan(-16.70004);
    expect(media?.accuracy).toBeGreaterThan(0);
    expect(media?.accuracy).toBeLessThan(10);
    expect(media?.dispersaoM).toBeGreaterThan(0);
  });

  it('aplica o piso do erro da consolidação do contorno', () => {
    // Cinco leituras de 8 m: a ponderação daria ~3,6 m, mas o piso do erro é
    // metade do melhor erro lido (4 m). O inventário não pode prometer 3,6 m.
    const iguais = Array.from({ length: 5 }, () => leitura(-16.7, -49.1, 8));
    expect(mediaDeLeiturasGps(iguais)?.accuracy).toBeCloseTo(4, 5);

    // Uma leitura só: o erro nunca fica abaixo de 2 m.
    expect(mediaDeLeiturasGps([leitura(-16.7, -49.1, 1)], { minimo: 1 })?.accuracy).toBe(2);
  });

  it('recusa leitura fraca acima de 50 m e exige o mínimo de leituras boas', () => {
    expect(mediaDeLeiturasGps([
      leitura(-16.7, -49.1, 8),
      leitura(-16.7, -49.1, 60),
      leitura(-16.7, -49.1, 12)
    ])?.leituras).toBe(2);
    expect(mediaDeLeiturasGps([
      leitura(-16.7, -49.1, 8),
      leitura(-16.7, -49.1, 60),
      leitura(-16.7, -49.1, 80)
    ])).toBeNull();
    // Limite próprio do canto do contorno: 20 m fica fora quando o limite é 15 m.
    expect(mediaDeLeiturasGps([
      leitura(-16.7, -49.1, 8),
      leitura(-16.7, -49.1, 20)
    ], { precisaoMaximaM: 15, minimo: 2 })).toBeNull();
  });

  it('recusa o conjunto inteiro quando as leituras ficam muito espalhadas', () => {
    // ~35 m entre a primeira e a última leitura.
    const espalhadas = [
      leitura(-16.7, -49.1, 8),
      leitura(-16.7003, -49.1, 8),
      leitura(-16.7, -49.1, 8)
    ];
    expect(mediaDeLeiturasGps(espalhadas, { dispersaoMaximaM: 8 })).toBeNull();
    // Sem limite de dispersão a média continua a sair, com a precisão alargada.
    const semLimite = mediaDeLeiturasGps(espalhadas);
    expect(semLimite).not.toBeNull();
    expect(semLimite?.dispersaoM).toBeGreaterThan(8);
    // Leituras juntas passam o limite.
    expect(mediaDeLeiturasGps([
      leitura(-16.7, -49.1, 8),
      leitura(-16.70002, -49.1, 8),
      leitura(-16.7, -49.1, 8)
    ], { dispersaoMaximaM: 8 })?.dispersaoM).toBeLessThan(8);
  });

  it('descarta leitura sintética, inválida ou sem precisão', () => {
    const media = mediaDeLeiturasGps([
      { ...leitura(-16.7, -49.1, 5), source: 'synthetic' as const },
      { lat: 0, lng: 0, accuracy: 5, source: 'sensor' as const },
      { lat: -16.7, lng: -49.1, accuracy: Number.NaN, source: 'sensor' as const },
      null,
      leitura(-16.7, -49.1, 10),
      leitura(-16.7, -49.1, 10)
    ], { minimo: 2 });
    expect(media?.leituras).toBe(2);
  });
});

describe('gpsCore — janela da média', () => {
  const leituraEm = (lat: number, lng: number, accuracy: number, em: number) => ({
    lat, lng, accuracy, em
  });

  it('um salto de 12 m entre leituras próximas é ruído: a janela continua', () => {
    const janela = juntarLeitura(
      [leituraEm(-16.7075, -49.1068, 8, 0)],
      leituraEm(-16.70761, -49.1068, 8, 300)
    );
    expect(janela).toHaveLength(2);
  });

  it('um salto grande, mesmo ao fim de 3 s, não recomeça a janela', () => {
    // Não há recomeço por distância: só o tempo (12 s) e o máximo de leituras
    // tiram leituras da janela. Um salto de 12 m depois de 3 s fica na janela.
    const janela = juntarLeitura(
      [leituraEm(-16.7075, -49.1068, 8, 0)],
      leituraEm(-16.70761, -49.1068, 8, 3000)
    );
    expect(janela).toHaveLength(2);
  });

  it('ruído de ±3 m com o operador parado não reinicia a janela', () => {
    // As leituras do contorno chegam a cada 1,2 s. Antes, um salto de 5 m
    // em relação à média recomeçava a janela: com este ruído a janela ficava
    // com 5 leituras em vez de 6, sem nunca assentar.
    let janela = [leituraEm(-16.7075, -49.1068, 8, 0)];
    for (let i = 1; i <= 10; i += 1) {
      const salto = i % 2 === 0 ? 0.00003 : 0;
      janela = juntarLeitura(janela, leituraEm(-16.7075 + salto, -49.1068, 8, i * 1200));
    }
    expect(janela).toHaveLength(MAXIMO_DE_LEITURAS);
  });

  it('a leitura nova fica no fim da janela e o máximo é respeitado', () => {
    let janela = [leituraEm(-16.7075, -49.1068, 8, 0)];
    for (let i = 1; i <= MAXIMO_DE_LEITURAS + 2; i += 1) {
      janela = juntarLeitura(janela, leituraEm(-16.7075, -49.1068, 8, i * 300));
    }
    expect(janela).toHaveLength(MAXIMO_DE_LEITURAS);
    expect(janela[janela.length - 1].em).toBe((MAXIMO_DE_LEITURAS + 2) * 300);
  });
});

describe('gpsCore — distância', () => {
  it('calcula distância entre pontos', () => {
    const d = distanceMeters(CURITIBA, { lat: CURITIBA.lat + 0.001, lng: CURITIBA.lng });
    expect(d).toBeGreaterThan(100);
    expect(d).toBeLessThan(125);
  });
});
