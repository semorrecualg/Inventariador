import { describe, expect, it } from 'vitest';
import {
  comprimentoDaEscala,
  enderecoDesenhavel,
  enderecoDoLaudo,
  enderecosSemGps,
  enquadramentoDosPontos,
  formatarArea,
  formatarMoeda,
  nomeDoFicheiroDoLaudo,
  type EnderecoDoInventario
} from '../utils/laudoEndereco';

const area = { x: 100, y: 200, largura: 800, altura: 600 };

const enderecos: EnderecoDoInventario[] = [
  { local: 'Galpão Central', inventariados: 12, comGps: 12, valor: 1000 },
  { local: 'Escritório Anexo', inventariados: 5, comGps: 0, valor: 200 },
  { local: 'Pátio', inventariados: 3, comGps: 2, valor: 50 }
];

describe('laudo do endereço — endereços sem GPS', () => {
  it('separa quem não tem leitura e não trata esses endereços como desenháveis', () => {
    const semGps = enderecosSemGps(enderecos);

    expect(semGps.map((endereco) => endereco.local)).toEqual(['Escritório Anexo']);
    expect(enderecos.filter(enderecoDesenhavel).map((endereco) => endereco.local)).toEqual([
      'Galpão Central',
      'Pátio'
    ]);
  });

  it('nenhum endereço sem GPS é desenhável, mesmo com muitos inventariados', () => {
    const semGps = { local: 'Sem leituras', inventariados: 40, comGps: 0, valor: 0 };

    expect(enderecoDesenhavel(semGps)).toBe(false);
  });
});

describe('laudo do endereço — enquadramento', () => {
  it('sem pontos não há enquadramento (o laudo mostra a nota, não uma moldura vazia)', () => {
    expect(enquadramentoDosPontos([], area)).toBeNull();
    expect(enquadramentoDosPontos([{ lat: NaN, lng: 0 }], area)).toBeNull();
  });

  it('um único ponto fica centrado na área', () => {
    const enquadramento = enquadramentoDosPontos([{ lat: -23.55, lng: -46.63 }], area);

    expect(enquadramento).not.toBeNull();
    const ponto = enquadramento!.projetar({ lat: -23.55, lng: -46.63 });
    expect(ponto.x).toBeCloseTo(area.x + area.largura / 2, 5);
    expect(ponto.y).toBeCloseTo(area.y + area.altura / 2, 5);
  });

  it('mantém todos os pontos dentro da área e respeita a distância real', () => {
    const lat = -23.55;
    const metros = 120;
    const deltaLng = metros / (111320 * Math.cos((lat * Math.PI) / 180));
    const pontos = [
      { lat, lng: -46.63 },
      { lat, lng: -46.63 + deltaLng }
    ];

    const enquadramento = enquadramentoDosPontos(pontos, area, { margemPx: 40 });
    expect(enquadramento).not.toBeNull();

    const [a, b] = pontos.map((ponto) => enquadramento!.projetar(ponto));
    [a, b].forEach((ponto) => {
      expect(ponto.x).toBeGreaterThanOrEqual(area.x);
      expect(ponto.x).toBeLessThanOrEqual(area.x + area.largura);
      expect(ponto.y).toBeGreaterThanOrEqual(area.y);
      expect(ponto.y).toBeLessThanOrEqual(area.y + area.altura);
    });

    const distanciaPx = Math.hypot(a.x - b.x, a.y - b.y);
    expect(distanciaPx * enquadramento!.metrosPorPixel).toBeCloseTo(metros, 0);
  });

  it('a área degenerada devolve null em vez de dividir por zero', () => {
    expect(enquadramentoDosPontos([{ lat: 0, lng: 0 }], { x: 0, y: 0, largura: 20, altura: 20 }, { margemPx: 20 })).toBeNull();
  });
});

describe('laudo do endereço — escala e formatação', () => {
  it('escolhe o maior degrau que cabe na barra de escala', () => {
    expect(comprimentoDaEscala(1, 200)).toEqual({ metros: 200, pixels: 200 });
    expect(comprimentoDaEscala(0.5, 200).metros).toBe(100);
    expect(comprimentoDaEscala(0, 200)).toEqual({ metros: 5, pixels: 5 });
  });

  it('mostra metros quadrados até 1 ha e hectares acima disso', () => {
    expect(formatarArea(250)).toBe('250 m²');
    expect(formatarArea(15000)).toContain('ha');
  });

  it('formata o valor em reais sem centavos', () => {
    expect(formatarMoeda(1234)).toMatch(/1\.234/);
  });

  it('assina o laudo com o endereço escolhido só quando ele está no mapa', () => {
    expect(enderecoDoLaudo('Pátio', ['Galpão Central', 'Pátio'])).toBe('Pátio');
    expect(enderecoDoLaudo('Pátio', ['Galpão Central'])).toBe('Todos os endereços');
    expect(enderecoDoLaudo('ALL', ['Pátio'])).toBe('Todos os endereços');
  });

  it('nomeia o ficheiro pelo endereço e pela data, sem acentos nem espaços', () => {
    expect(nomeDoFicheiroDoLaudo('Rua São João, 120 — Galpão', new Date(2026, 10, 29))).toBe(
      'laudo-perimetro-rua-sao-joao-120-galpao-2026-11-29.png'
    );
    expect(nomeDoFicheiroDoLaudo('   ', new Date(2026, 0, 5))).toBe(
      'laudo-perimetro-endereco-2026-01-05.png'
    );
  });
});
