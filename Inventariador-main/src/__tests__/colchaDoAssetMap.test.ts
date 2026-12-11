import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  avisoDeLeiturasForaDoLimite,
  processarInventarioH3,
  qualidadeDoGps,
  type AssetScanPoint
} from '../utils/h3InventoryProcessor'
import { DISTRITO_INDUSTRIAL_DEMO } from '../utils/h3Demo'

const fonteAssetMap = readFileSync(
  join(process.cwd(), 'src', 'components', 'AssetMap.tsx'),
  'utf8'
)

const ponto = (
  id: string,
  lat: number,
  lng: number,
  accuracy?: number
): AssetScanPoint => ({
  id,
  enderecoId: 'E',
  enderecoNome: 'E',
  lat,
  lng,
  accuracy
})

describe('colchaDoAssetMap', () => {
  it('a vista de Endereço desenha o perímetro real, a colcha recortada e os pontos, sem a colcha H3 antiga', () => {
    expect(fonteAssetMap).toContain("id: 'area-colcha'")
    expect(fonteAssetMap).toContain("id: 'area-perimetro'")
    expect(fonteAssetMap).toContain("id: 'area-pontos'")
    expect(fonteAssetMap).toContain('processarArea')
    expect(fonteAssetMap).toContain('colecaoDeCelulas')
    expect(fonteAssetMap).not.toContain('H3HexagonLayer')
    expect(fonteAssetMap).not.toContain("id: 'layer-colcha-h3'")
    expect(fonteAssetMap).not.toContain('colchaDeEnderecos')
    expect(fonteAssetMap).not.toContain('CELULA_PADRAO_KM')
  })

  it('a precisão da leitura viaja até ao pipeline e os pontos usam só as leituras aceites', () => {
    expect(fonteAssetMap).toContain('accuracy: ponto.accuracy')
    expect(fonteAssetMap).toContain('precisaoDoAtivo')
    expect(fonteAssetMap).toContain('filtrarPontosDoInventario(pontosDaColchaH3)')
    expect(fonteAssetMap).toContain('pontosAceitosH3')
  })

  it('o laudo PNG usa as mesmas leituras que a colcha, e não a lista do perímetro', () => {
    expect(fonteAssetMap).toContain('const pontosDosAtivos: PontoDoMapa[] = recortado')
    expect(fonteAssetMap).toContain('pontosAceitosH3.filter(ponto => ponto.enderecoNome === localDoLaudo)')
    // Uma única declaração: um segundo `pontosDosAtivos` no mesmo bloco quebra o build.
    expect(fonteAssetMap.match(/const pontosDosAtivos/g)).toHaveLength(1)
  })

  it('o laudo usa o mesmo perímetro real da tela, não o convexo de 10 m', () => {
    // O contorno fechado chega ao laudo pelo mapa `perimetroPorLocal`.
    expect(fonteAssetMap).toContain('const perimetroPorLocal = useMemo')
    expect(fonteAssetMap).toContain('const poligono = fechado?.poligono ?? perimetroDoEndereco(')
    expect(fonteAssetMap).toContain('area: fechado?.areaM2 ?? areaDoPerimetroM2(poligono)')
  })

  it('o painel mostra a qualidade do GPS que desenhou a colcha', () => {
    expect(fonteAssetMap).toContain('qualidadeDoGpsDaVista')
    expect(fonteAssetMap).toContain('precisaoMedianaM')
    expect(fonteAssetMap).toContain('descartadas')
  })

  it('a vista enquadra-se pelo contorno real das áreas, não pela nuvem convexa', () => {
    expect(fonteAssetMap).toContain('areasDaVista')
    expect(fonteAssetMap).toContain('paresDaGeometria')
  })

  const NUVEM = [
    { lat: -16.68, lng: -49.25 },
    { lat: -16.68, lng: -49.24995 },
    { lat: -16.68, lng: -49.2499 },
    { lat: -16.67995, lng: -49.2499 },
    { lat: -16.67995, lng: -49.24985 },
    { lat: -16.6799, lng: -49.24985 }
  ] as const

  it('uma nuvem com pelo menos 3 pontos gera pelo menos um retalho e um perímetro no H3', () => {
    const pontos = NUVEM.map((p, indice) => ponto(`p${indice}`, p.lat, p.lng, 8))

    const inventario = processarInventarioH3(pontos, { resolution: 13 })
    expect(inventario.retalhos.length).toBeGreaterThanOrEqual(1)
    expect(inventario.perimetros.features.length).toBeGreaterThanOrEqual(1)
    expect(inventario.enderecos.length).toBeGreaterThanOrEqual(1)
    expect(inventario.enderecos[0]?.areaTotalM2 ?? 0).toBeGreaterThan(0)
    expect(inventario.descartadosPorPrecisao).toBe(0)
  })

  it('a leitura acima de 20 m de precisão fica fora da colcha; a legada sem precisão entra', () => {
    const inventario = processarInventarioH3(
      [
        ponto('boa', -16.68, -49.25, 9),
        ponto('ruim', -16.68, -49.2492, 45),
        ponto('legado', -16.67995, -49.25)
      ],
      { resolution: 14 }
    )

    expect(inventario.descartadosPorPrecisao).toBe(1)
    expect(inventario.totalAtivos).toBe(2)
    expect(inventario.perimetros.features.length).toBe(1)
  })

  it('a qualidade do GPS devolve a mediana e separa as razões de descarte', () => {
    const qualidade = qualidadeDoGps([
      ponto('a', -16.68, -49.25, 10),
      ponto('b', -16.68, -49.2499, 20),
      ponto('c', -16.68, -49.2495, 60),
      ponto('d', -16.68, -49.2496),
      ponto('e', 0, 0, 5)
    ])

    expect(qualidade.lidas).toBe(5)
    expect(qualidade.utilizaveis).toBe(3)
    expect(qualidade.descartadasPorPrecisao).toBe(1)
    expect(qualidade.descartadasPorCoordenada).toBe(1)
    expect(qualidade.descartadas).toBe(2)
    expect(qualidade.semPrecisao).toBe(1)
    expect(qualidade.precisaoMedianaM).toBe(15)
  })

  it('todas as leituras acima do limite: aviso explícito, com a mediana descartada', () => {
    const qualidade = qualidadeDoGps([
      ponto('a', -16.68, -49.25, 32),
      ponto('b', -16.68, -49.2499, 38),
      ponto('c', -16.68, -49.2498, 40)
    ])

    expect(qualidade.utilizaveis).toBe(0)
    expect(qualidade.descartadasPorPrecisao).toBe(3)
    expect(qualidade.precisaoMedianaM).toBeNull()
    expect(qualidade.precisaoMedianaDescartadaM).toBe(38)

    const aviso = avisoDeLeiturasForaDoLimite(qualidade)
    expect(aviso).toContain('3 leituras ficaram')
    expect(aviso).toContain('acima de 20 m')
    expect(aviso).toContain('±38 m')
    expect(aviso).toContain('Nada foi apagado')
  })

  it('com uma leitura aceite não há aviso de colcha vazia', () => {
    const qualidade = qualidadeDoGps([
      ponto('boa', -16.68, -49.25, 9),
      ponto('ruim', -16.68, -49.2492, 45)
    ])
    expect(avisoDeLeiturasForaDoLimite(qualidade)).toBeNull()
    expect(avisoDeLeiturasForaDoLimite(qualidadeDoGps([ponto('x', -16.68, -49.25)]))).toBeNull()
  })

  it('o ecrã e o cartão usam o aviso quando a colcha fica vazia', () => {
    expect(fonteAssetMap).toContain('avisoDeLeiturasForaDoLimite')
    expect(fonteAssetMap).toContain('avisoDePrecisaoDaColcha')

    const fonteCartao = readFileSync(
      join(process.cwd(), 'src', 'components', 'InventoryHeatmapCard.tsx'),
      'utf8'
    )
    expect(fonteCartao).toContain('avisoDePrecisao')
    expect(fonteCartao).toContain('avisoDeLeiturasForaDoLimite')
  })

  it('sem leituras, a qualidade não inventa mediana', () => {
    const qualidade = qualidadeDoGps([])
    expect(qualidade.lidas).toBe(0)
    expect(qualidade.utilizaveis).toBe(0)
    expect(qualidade.precisaoMedianaM).toBeNull()
  })

  it('uma lista vazia não inventa geometria', () => {
    const vazio = processarInventarioH3([])
    expect(vazio.retalhos).toHaveLength(0)
    expect(vazio.perimetros.features).toHaveLength(0)
    expect(vazio.enderecos).toHaveLength(0)
    expect(vazio.areaTotalM2).toBe(0)
  })

  it('os dados demo de 180 pontos geram retalhos e perímetros', () => {
    const inventario = processarInventarioH3(DISTRITO_INDUSTRIAL_DEMO, { resolution: 13 })
    expect(inventario.retalhos.length).toBeGreaterThanOrEqual(1)
    expect(inventario.perimetros.features.length).toBeGreaterThanOrEqual(1)
    expect(inventario.totalAtivos).toBeGreaterThanOrEqual(1)
    expect(inventario.areaTotalM2).toBeGreaterThan(0)
  })
})
