// ============================================================================
// h3InventoryProcessor.test.ts — a colcha hexagonal fora do React
//
// O pipeline é o que transforma leituras GPS em retalhos, perímetro e área. Se
// ele deixar entrar ruído, ou somar área de células que ninguém pisou, o cartão
// mostra um endereço que não existe. Aqui ficam presas as quatro regras:
// precisão, agrupamento por endereço, fecho de lacunas e contorno.
// ============================================================================
import { describe, expect, it } from 'vitest';
import { cellToLatLng, gridDisk, latLngToCell } from 'h3-js';
import { DISTRITO_INDUSTRIAL_DEMO } from '../utils/h3Demo';
import {
  corDoRetalho,
  formatarAreaInventariada,
  processarInventarioH3,
  type AssetScanPoint
} from '../utils/h3InventoryProcessor';

const CENTRO = { lat: -16.68, lng: -49.25 };

const leitura = (
  id: string,
  enderecoId: string,
  posicao: { lat: number; lng: number },
  accuracy?: number
): AssetScanPoint => ({
  id,
  enderecoId,
  enderecoNome: enderecoId,
  lat: posicao.lat,
  lng: posicao.lng,
  accuracy
});

/** Coordenada do centro de uma célula (para cair exatamente nela). */
const centroDaCelula = (celula: string): { lat: number; lng: number } => {
  const [lat, lng] = cellToLatLng(celula);
  return { lat, lng };
};

describe('processarInventarioH3', () => {
  it('dois ativos do mesmo endereço na mesma célula contam 2 no mesmo retalho', () => {
    // Mesma coordenada: dois ativos bipados no mesmo sítio, uma só célula.
    const inventario = processarInventarioH3([
      leitura('A1', 'PRODUCAO', CENTRO),
      leitura('A2', 'PRODUCAO', CENTRO)
    ]);

    const celula = latLngToCell(CENTRO.lat, CENTRO.lng, 13);
    const retalho = inventario.retalhos.find(r => r.h3Index === celula);

    expect(retalho).toBeTruthy();
    expect(retalho!.assetCount).toBe(2);
    expect(retalho!.preenchimento).toBe(false);
    expect(inventario.totalAtivos).toBe(2);
    expect(inventario.totalEnderecos).toBe(1);
  });

  it('descarta leitura com precisão acima de 20 m e coordenada impossível', () => {
    const inventario = processarInventarioH3([
      leitura('BOM', 'PRODUCAO', CENTRO),
      leitura('RUIM', 'PRODUCAO', { lat: CENTRO.lat + 0.0002, lng: CENTRO.lng }, 45),
      leitura('ZERO', 'PRODUCAO', { lat: 0, lng: 0 })
    ]);

    expect(inventario.totalAtivos).toBe(1);
    expect(inventario.descartadosPorPrecisao).toBe(1);
    expect(inventario.descartadosPorCoordenada).toBe(1);
    expect(inventario.retalhos).toHaveLength(1);
  });

  it('separa os endereços: um contorno por endereço, sem misturar células', () => {
    const inventario = processarInventarioH3([
      leitura('A1', 'PRODUCAO', CENTRO),
      leitura('A2', 'PRODUCAO', { lat: CENTRO.lat + 0.00005, lng: CENTRO.lng }),
      leitura('B1', 'OFICINA', { lat: CENTRO.lat + 0.003, lng: CENTRO.lng + 0.003 })
    ]);

    expect(inventario.totalEnderecos).toBe(2);
    expect(inventario.perimetros.features).toHaveLength(2);
    expect(inventario.perimetros.features.map(f => f.properties.enderecoId)).toEqual([
      'PRODUCAO',
      'OFICINA'
    ]);
    inventario.perimetros.features.forEach(feature => {
      expect(feature.geometry.type).toBe('MultiPolygon');
      expect(feature.geometry.coordinates.length).toBeGreaterThan(0);
      expect(feature.properties.areaTotalM2).toBeGreaterThan(0);
    });
  });

  it('fecha a lacuna entre duas células separadas por um retalho vazio', () => {
    const origem = latLngToCell(CENTRO.lat, CENTRO.lng, 13);
    const vizinhas = new Set(gridDisk(origem, 1));
    const aDuas = gridDisk(origem, 2).filter(celula => !vizinhas.has(celula));
    expect(aDuas.length).toBeGreaterThan(0);

    const alvo = aDuas[0];
    const pontos = [
      leitura('A1', 'PRODUCAO', centroDaCelula(origem)),
      leitura('A2', 'PRODUCAO', centroDaCelula(alvo))
    ];

    const comFecho = processarInventarioH3(pontos);
    const preenchidas = comFecho.retalhos.filter(r => r.preenchimento);
    expect(preenchidas.length).toBeGreaterThan(0);
    preenchidas.forEach(retalho => expect(retalho.assetCount).toBe(0));

    const semFecho = processarInventarioH3(pontos, { preencherLacunas: false });
    expect(semFecho.retalhos.filter(r => r.preenchimento)).toHaveLength(0);
    expect(comFecho.retalhos.length).toBeGreaterThan(semFecho.retalhos.length);
  });

  it('a área do endereço é a soma exata da área das suas células', () => {
    const inventario = processarInventarioH3([
      leitura('A1', 'PRODUCAO', CENTRO),
      leitura('A2', 'PRODUCAO', { lat: CENTRO.lat + 0.0001, lng: CENTRO.lng }),
      leitura('B1', 'OFICINA', { lat: CENTRO.lat + 0.003, lng: CENTRO.lng })
    ]);

    const somaDosRetalhos = inventario.retalhos.reduce((total, retalho) => total + retalho.areaM2, 0);
    expect(inventario.areaTotalM2).toBeCloseTo(somaDosRetalhos, 6);

    inventario.enderecos.forEach(endereco => {
      const daColcha = inventario.retalhos
        .filter(retalho => retalho.enderecoId === endereco.enderecoId)
        .reduce((total, retalho) => total + retalho.areaM2, 0);
      expect(endereco.areaTotalM2).toBeCloseTo(daColcha, 6);
      // Área com ativos nunca é maior do que a área total do endereço.
      expect(endereco.areaComAtivosM2).toBeLessThanOrEqual(endereco.areaTotalM2 + 1e-6);
    });
  });

  it('mudar a resolução muda o tamanho do retalho e a contagem de células', () => {
    const pontos = [
      leitura('A1', 'PRODUCAO', CENTRO),
      leitura('A2', 'PRODUCAO', { lat: CENTRO.lat + 0.0002, lng: CENTRO.lng + 0.0002 })
    ];

    const sala = processarInventarioH3(pontos, { resolution: 14 });
    const patio = processarInventarioH3(pontos, { resolution: 12 });

    expect(sala.resolucao).toBe(14);
    expect(patio.resolucao).toBe(12);
    // Os mesmos dois ativos, em retalhos mais finos, medem muito menos área.
    expect(sala.areaTotalM2).toBeLessThan(patio.areaTotalM2);
    expect(sala.retalhos.every(retalho => retalho.areaM2 < 20)).toBe(true);
    expect(patio.retalhos.some(retalho => retalho.areaM2 > 100)).toBe(true);
  });

  it('lista vazia não inventa colcha', () => {
    const inventario = processarInventarioH3([]);

    expect(inventario.retalhos).toHaveLength(0);
    expect(inventario.perimetros.features).toHaveLength(0);
    expect(inventario.totalEnderecos).toBe(0);
    expect(inventario.areaTotalM2).toBe(0);
  });
});

describe('dados demo do distrito industrial', () => {
  it('cobre quatro endereços e produz colcha dimensionada', () => {
    const inventario = processarInventarioH3(DISTRITO_INDUSTRIAL_DEMO);

    expect(DISTRITO_INDUSTRIAL_DEMO.length).toBe(180);
    expect(inventario.totalEnderecos).toBe(4);
    expect(inventario.totalAtivos).toBeGreaterThan(150);
    // A demo traz leituras imprecisas de propósito, para o filtro ser visível.
    expect(inventario.descartadosPorPrecisao).toBeGreaterThan(0);
    expect(inventario.areaTotalM2).toBeGreaterThan(0);
    expect(inventario.retalhos.length).toBeGreaterThan(0);

    const nomes = inventario.enderecos.map(endereco => endereco.enderecoNome).sort();
    expect(nomes).toEqual([
      'Administrativo',
      'Almoxarifado',
      'Galpão Produção',
      'Pátio Externo'
    ]);
  });
});

describe('escala de calor e área legível', () => {
  it('pinta pela faixa de ativos', () => {
    expect(corDoRetalho(0)).toEqual([148, 163, 184, 45]);
    expect(corDoRetalho(1)).toEqual([52, 211, 153, 160]);
    expect(corDoRetalho(3)).toEqual([52, 211, 153, 160]);
    expect(corDoRetalho(4)).toEqual([250, 204, 21, 180]);
    expect(corDoRetalho(10)).toEqual([250, 204, 21, 180]);
    expect(corDoRetalho(11)).toEqual([249, 115, 22, 200]);
    expect(corDoRetalho(25)).toEqual([249, 115, 22, 200]);
    expect(corDoRetalho(26)).toEqual([239, 68, 68, 220]);
  });

  it('mostra m² abaixo de 1 ha e hectares a partir daí', () => {
    expect(formatarAreaInventariada(9000)).toBe('9.000 m²');
    expect(formatarAreaInventariada(15_000)).toBe('1,5 ha');
    expect(formatarAreaInventariada(0)).toBe('0 m²');
  });
});
