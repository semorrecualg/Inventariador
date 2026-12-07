import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { processarInventarioH3 } from '../utils/h3InventoryProcessor'
import { DISTRITO_INDUSTRIAL_DEMO } from '../utils/h3Demo'

const fonteAssetMap = readFileSync(
  join(process.cwd(), 'src', 'components', 'AssetMap.tsx'),
  'utf8'
)

describe('colchaDoAssetMap', () => {
  it('a vista de Endereço do AssetMap ganhou as três camadas H3 e perdeu a malha quadrada', () => {
    expect(fonteAssetMap).toContain("id: 'layer-colcha-h3'")
    expect(fonteAssetMap).toContain("id: 'layer-perimetro-enderecos'")
    expect(fonteAssetMap).toContain("id: 'layer-ativos-pontos'")
    expect(fonteAssetMap).toContain('H3HexagonLayer')
    expect(fonteAssetMap).toContain('lineWidthMinPixels: 1')
    expect(fonteAssetMap).toContain('processarInventarioH3')
    expect(fonteAssetMap).not.toContain('colchaDeEnderecos')
    expect(fonteAssetMap).not.toContain('CELULA_PADRAO_KM')
  })

  const NUVEM = [
    { lat: -16.68, lng: -49.25 },
    { lat: -16.68, lng: -49.24995 },
    { lat: -16.68, lng: -49.2499 },
    { lat: -16.67995, lng: -49.2499 },
    { lat: -16.67995, lng: -49.24985 },
    { lat: -16.6799, lng: -49.24985 }
  ] as const

  const TODOS_ENDERE_COS = 'TODOS_ENDERE_COS'

  it('uma nuvem com pelo menos 3 pontos gera pelo menos um retalho e um perímetro no H3', () => {
    const pontos = NUVEM.map((ponto, indice) => ({
      id: `${TODOS_ENDERE_COS}#${indice}`,
      enderecoId: TODOS_ENDERE_COS,
      enderecoNome: TODOS_ENDERE_COS,
      lat: ponto.lat as number,
      lng: ponto.lng as number
    }))

    const inventario = processarInventarioH3(pontos, { resolution: 13 })
    expect(inventario.retalhos.length).toBeGreaterThanOrEqual(1)
    expect(inventario.perimetros.features.length).toBeGreaterThanOrEqual(1)
    expect(inventario.enderecos.length).toBeGreaterThanOrEqual(1)
    expect(inventario.enderecos[0]?.areaTotalM2 ?? 0).toBeGreaterThan(0)
    expect(inventario.retalhos.some(r => r.assetCount > 0)).toBe(true)
  })

  it('uma lista vazia não inventa geometria', () => {
    const vazio = processarInventarioH3([])
    expect(vazio.retalhos).toHaveLength(0)
    expect(vazio.perimetros.features).toHaveLength(0)
    expect(vazio.enderecos).toHaveLength(0)
    expect(vazio.areaTotalM2).toBe(0)

    const semLeitura = processarInventarioH3([], {
      enderecos: [{ id: 'A', nome: 'SEM GPS' }],
      resolution: 13
    })
    expect(semLeitura.enderecos).toHaveLength(0)
  })

  it('os dados demo de 180 pontos geram retalhos e perímetros', () => {
    const inventario = processarInventarioH3(DISTRITO_INDUSTRIAL_DEMO, { resolution: 13 })
    expect(inventario.retalhos.length).toBeGreaterThanOrEqual(1)
    expect(inventario.perimetros.features.length).toBeGreaterThanOrEqual(1)
    expect(inventario.totalAtivos).toBeGreaterThanOrEqual(1)
    expect(inventario.areaTotalM2).toBeGreaterThan(0)
  })
})
