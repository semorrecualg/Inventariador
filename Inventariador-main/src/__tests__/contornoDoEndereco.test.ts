// @vitest-environment jsdom
// src/__tests__/contornoDoEndereco.test.ts
// O GPS dentro da sala não desenha paredes: o contorno passa a vir dos cantos
// que o operador marca. Este teste fixa a geometria, a recusa de desenhos que
// não fecham área e a gravação local que o mapa lê.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  CHAVE_DOS_CONTORNOS,
  MINIMO_DE_CANTOS,
  apagarContorno,
  areaDoContornoM2,
  carregarContorno,
  contornoDeCantos,
  contornoParaFeature,
  gravarContorno,
  localIdDoEndereco,
  procurarContorno,
  rotuloDoCanto,
  type CantoMarcado
} from '../utils/contornoDoEndereco';

const UNIDADE = '010101 CICOPAL GO';
const ENDERECO = '550670 ADMINISTRATIVO - 1 ANDAR - SL ARQUIVO - CDC 20412';

const canto = (lat: number, lng: number, origem: CantoMarcado['origem'] = 'mapa'): CantoMarcado => ({
  lat,
  lng,
  origem,
  lidoEm: '2026-12-11T13:00:00.000Z'
});

/** Retângulo de ~21 m por ~33 m, na ordem dos ponteiros do relógio. */
const RETANGULO = [
  canto(-16.7051, -49.0912), // porta / frente esquerda
  canto(-16.7051, -49.091), // frente direita
  canto(-16.7054, -49.091), // fundo direita
  canto(-16.7054, -49.0912) // fundo esquerda
];

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(() => {
  window.localStorage.clear();
});

describe('contornoDeCantos — geometria dos cantos marcados', () => {
  it('fecha o anel e devolve o contrato pedido para a área', () => {
    const contorno = contornoDeCantos(ENDERECO, UNIDADE, RETANGULO);
    expect(contorno).not.toBeNull();
    if (!contorno) return;

    expect(contorno.local_id.startsWith('END-')).toBe(true);
    expect(contorno.nome).toBe(ENDERECO);
    expect(contorno.unidade).toBe(UNIDADE);
    expect(contorno.mapeado).toBe(true);
    expect(contorno.perimetro?.type).toBe('Polygon');

    // GeoJSON: [longitude, latitude] e o anel fecha no primeiro canto.
    const anel = contorno.perimetro?.coordinates[0] ?? [];
    expect(anel).toHaveLength(RETANGULO.length + 1);
    expect(anel[0]).toEqual([-49.0912, -16.7051]);
    expect(anel[anel.length - 1]).toEqual(anel[0]);

    // ~21 m × ~33 m ≈ 700 m² (a latitude de Goiânia encurta a longitude).
    expect(contorno.areaM2).toBeGreaterThan(600);
    expect(contorno.areaM2).toBeLessThan(850);
  });

  it('recusa menos de 3 cantos: ainda não há área', () => {
    expect(MINIMO_DE_CANTOS).toBe(3);
    expect(contornoDeCantos(ENDERECO, UNIDADE, RETANGULO.slice(0, 2))).toBeNull();
  });

  it('canto repetido e fecho no primeiro canto não contam duas vezes', () => {
    const comRepeticoes = [
      ...RETANGULO,
      canto(-16.7054, -49.0912), // repetição do último
      canto(-16.7051, -49.0912) // volta à porta
    ];
    const contorno = contornoDeCantos(ENDERECO, UNIDADE, comRepeticoes);
    expect(contorno?.cantos).toHaveLength(RETANGULO.length);
  });

  it('descarta coordenada impossível (NaN, zero, fora do planeta)', () => {
    const comLixo = [
      ...RETANGULO,
      { ...canto(0, 0) },
      { ...canto(Number.NaN, -49.09) },
      { ...canto(91, -49.09) }
    ];
    const contorno = contornoDeCantos(ENDERECO, UNIDADE, comLixo);
    expect(contorno?.cantos).toHaveLength(RETANGULO.length);
  });

  it('recusa cantos fora de ordem que cruzam as paredes', () => {
    const cruzado = [
      canto(-16.7051, -49.0912),
      canto(-16.7054, -49.091),
      canto(-16.7051, -49.091),
      canto(-16.7054, -49.0912)
    ];
    expect(contornoDeCantos(ENDERECO, UNIDADE, cruzado)).toBeNull();
  });

  it('o polígono gravado serve de camada no mapa', () => {
    const contorno = contornoDeCantos(ENDERECO, UNIDADE, RETANGULO);
    const feature = contornoParaFeature(contorno);
    expect(feature?.geometry.type).toBe('Polygon');
    expect(areaDoContornoM2(contorno)).toBe(contorno?.areaM2);
  });
});

describe('gravação local do contorno', () => {
  it('grava, lê pela unidade e encontra pelo nome do endereço', () => {
    const contorno = contornoDeCantos(ENDERECO, UNIDADE, RETANGULO);
    expect(contorno).not.toBeNull();
    if (!contorno) return;

    expect(gravarContorno(UNIDADE, ENDERECO, contorno)).toBe(true);
    expect(window.localStorage.getItem(CHAVE_DOS_CONTORNOS)).toContain('Polygon');

    expect(carregarContorno(UNIDADE, ENDERECO)?.local_id).toBe(contorno.local_id);
    // O mapa recebe só o nome do local: a procura normalizada encontra o desenho.
    expect(procurarContorno(ENDERECO.toLowerCase())?.local_id).toBe(contorno.local_id);
    expect(procurarContorno('OUTRO ENDERECO')).toBeNull();
  });

  it('apagar o contorno obriga a marcar os cantos outra vez', () => {
    const contorno = contornoDeCantos(ENDERECO, UNIDADE, RETANGULO);
    if (!contorno) throw new Error('contorno de teste não fechou');
    gravarContorno(UNIDADE, ENDERECO, contorno);

    apagarContorno(UNIDADE, ENDERECO);

    expect(carregarContorno(UNIDADE, ENDERECO)).toBeNull();
    expect(procurarContorno(ENDERECO)).toBeNull();
  });

  it('gravar outra vez substitui o mesmo contorno (correção)', () => {
    const primeiro = contornoDeCantos(ENDERECO, UNIDADE, RETANGULO);
    if (!primeiro) throw new Error('contorno de teste não fechou');
    gravarContorno(UNIDADE, ENDERECO, primeiro);

    // Desenho maior: um canto move-se 20 m para fora.
    const maior = contornoDeCantos(ENDERECO, UNIDADE, [
      ...RETANGULO.slice(0, 2),
      canto(-16.7056, -49.0908),
      canto(-16.7056, -49.0914)
    ]);
    if (!maior) throw new Error('contorno corrigido não fechou');
    expect(maior.areaM2).toBeGreaterThan(primeiro.areaM2);

    expect(gravarContorno(UNIDADE, ENDERECO, maior)).toBe(true);

    const lido = carregarContorno(UNIDADE, ENDERECO);
    expect(lido?.areaM2).toBe(maior.areaM2);
    expect(lido?.cantos).toHaveLength(4);
    // Um só registo por endereço: corrigir não cria um contorno paralelo.
    expect(window.localStorage.getItem(CHAVE_DOS_CONTORNOS)?.match(/local_id/g)).toHaveLength(1);
  });

  it('não grava um contorno sem área válida', () => {
    const vazio = {
      local_id: localIdDoEndereco(ENDERECO),
      nome: ENDERECO,
      unidade: UNIDADE,
      mapeado: true,
      perimetro: null,
      cantos: [],
      areaM2: 0,
      atualizadoEm: '2026-12-11T13:00:00.000Z'
    };
    expect(gravarContorno(UNIDADE, ENDERECO, vazio)).toBe(false);
  });

  it('lixo no armazenamento local não rebenta a leitura', () => {
    window.localStorage.setItem(CHAVE_DOS_CONTORNOS, '{{{');
    expect(carregarContorno(UNIDADE, ENDERECO)).toBeNull();
  });
});

describe('orientação dos cantos', () => {
  it('diz qual é o canto a marcar a seguir', () => {
    expect(rotuloDoCanto(0)).toBe('PORTA / ENTRADA');
    expect(rotuloDoCanto(2)).toContain('FUNDO');
    expect(rotuloDoCanto(9)).toBe('CANTO 10');
  });
});
