/**
 * DADOS DEMO — Distrito Industrial
 * ============================================================================
 * ~180 leituras GPS repartidas por quatro endereços (Produção, Administrativo,
 * Almoxarifado e Pátio Externo), para validar a colcha hexagonal sem backend.
 *
 * Os pontos são DETERMINÍSTICOS (gerador congruente linear com semente fixa):
 * o mesmo botão produz sempre a mesma colcha, o que torna o ensaio repetível e
 * o teste estável. A geometria são retângulos com ruído de ±1,5 m dentro de
 * cada endereço — não é um levantamento real e o cartão diz isso.
 *
 * Uma em cada vinte leituras leva `accuracy` acima do limite para exercitar o
 * descarte por precisão: o número de ativos do cabeçalho é o dos pontos que
 * sobreviveram ao filtro, não o dos pontos gerados.
 */
import type { AssetScanPoint } from './h3InventoryProcessor';

const METROS_POR_GRAU_LAT = 110_540;

/** Graus de longitude por metro na latitude dada. */
const grausDeLongitude = (lat: number): number => 111_320 * Math.cos((lat * Math.PI) / 180);

interface ZonaDemo {
  enderecoId: string;
  enderecoNome: string;
  /** Centro [lat, lng]. */
  centro: [number, number];
  larguraM: number;
  alturaM: number;
  ativos: number;
}

const ZONAS_DO_DISTRITO: ZonaDemo[] = [
  {
    enderecoId: 'GALPAO_PRODUCAO',
    enderecoNome: 'Galpão Produção',
    centro: [-16.6798, -49.2602],
    larguraM: 84,
    alturaM: 48,
    ativos: 45
  },
  {
    enderecoId: 'ADMINISTRATIVO',
    enderecoNome: 'Administrativo',
    centro: [-16.6832, -49.2646],
    larguraM: 40,
    alturaM: 24,
    ativos: 45
  },
  {
    enderecoId: 'ALMOXARIFADO',
    enderecoNome: 'Almoxarifado',
    centro: [-16.6864, -49.2588],
    larguraM: 52,
    alturaM: 26,
    ativos: 45
  },
  {
    enderecoId: 'PATIO_EXTERNO',
    enderecoNome: 'Pátio Externo',
    centro: [-16.6768, -49.2554],
    larguraM: 96,
    alturaM: 64,
    ativos: 45
  }
];

/** Congruente linear — barato e reprodutível entre execuções. */
const criarSorteio = (semente: number): (() => number) => {
  let estado = semente >>> 0;
  return () => {
    estado = (Math.imul(estado, 1664525) + 1013904223) >>> 0;
    return estado / 0xffffffff;
  };
};

const pontosDaZona = (
  zona: ZonaDemo,
  sorteio: () => number,
  inicio: number
): AssetScanPoint[] => {
  const [latCentro, lngCentro] = zona.centro;
  const porGrauLng = grausDeLongitude(latCentro);

  // Colunas e linhas proporcionais à forma da zona: a malha ocupa o retângulo
  // todo, em vez de encher só um canto.
  const colunas = Math.max(1, Math.round(Math.sqrt(zona.ativos * (zona.larguraM / zona.alturaM))));
  const linhas = Math.ceil(zona.ativos / colunas);

  const pontos: AssetScanPoint[] = [];
  for (let indice = 0; indice < zona.ativos; indice += 1) {
    const coluna = indice % colunas;
    const linha = Math.floor(indice / colunas);

    // Jitter de ±1,5 m: dentro do retângulo, mas sem alinhamento artificial.
    const jitterX = (sorteio() - 0.5) * 3;
    const jitterY = (sorteio() - 0.5) * 3;
    const x = ((coluna + 0.5) / colunas - 0.5) * zona.larguraM + jitterX;
    const y = ((linha + 0.5) / linhas - 0.5) * zona.alturaM + jitterY;

    // Uma em cada vinte leituras é ruído declarado: entra na demo justamente
    // para o filtro de precisão poder ser visto a funcionar.
    const imprecisa = sorteio() < 0.05;

    pontos.push({
      id: `${zona.enderecoId}-${String(inicio + indice).padStart(3, '0')}`,
      enderecoId: zona.enderecoId,
      enderecoNome: zona.enderecoNome,
      lat: latCentro + y / METROS_POR_GRAU_LAT,
      lng: lngCentro + x / porGrauLng,
      accuracy: imprecisa ? 24 + sorteio() * 12 : 3 + sorteio() * 9
    });
  }
  return pontos;
};

/**
 * As ~180 leituras do distrito, prontas para `processarInventarioH3`.
 * A lista é construída uma vez e devolvida por referência estável.
 */
export const DISTRITO_INDUSTRIAL_DEMO: AssetScanPoint[] = (() => {
  const sorteio = criarSorteio(20261207);
  const pontos: AssetScanPoint[] = [];
  for (const zona of ZONAS_DO_DISTRITO) {
    pontos.push(...pontosDaZona(zona, sorteio, pontos.length));
  }
  return pontos;
})();
