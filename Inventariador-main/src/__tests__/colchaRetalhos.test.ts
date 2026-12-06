// ============================================================================
// colchaRetalhos.test.ts — a regra da «colcha de retalhos»
//
// O nome vivia só num comentário do AssetMap («Retalhos de Auditoria»). A
// colcha passou a existir no ecrã: um retalho por localidade, com área,
// contagem e valor, cada um com cor própria. A regra é pura (sem mapa, sem
// React) e é isto que estes testes fixam:
//   - a mesma localidade tem sempre a mesma cor, em qualquer ordem de chegada;
//   - a paleta não repete cor enquanto houver cor livre;
//   - os totais da colcha são a soma dos retalhos visíveis;
//   - a área de um retalho com menos de 3 leituras é marcada como estimada.
// ============================================================================
import { describe, expect, it } from 'vitest';
import {
  PALETA_DA_COLCHA,
  areaDoRetalho,
  coresDosRetalhos,
  formatarValorCompacto,
  resumoDaColcha,
  rotuloDoRetalho,
  type RetalhoDoMapa
} from '../utils/colchaRetalhos';

const retalho = (over: Partial<RetalhoDoMapa> = {}): RetalhoDoMapa => ({
  local: '010101 CICOPAL GO',
  area: 1000,
  itens: 3,
  inventariados: 3,
  valor: 1000,
  estimado: false,
  ...over
});

describe('colcha de retalhos — cores', () => {
  it('a mesma localidade recebe a mesma cor, independentemente da ordem', () => {
    const locais = ['Oficina', 'CICOPAL GO', 'Pátio', 'Almoxarifado', 'Portaria'];
    const direta = coresDosRetalhos(locais);
    const invertida = coresDosRetalhos([...locais].reverse());

    locais.forEach(local => {
      expect(direta.get(local)).toBe(invertida.get(local));
    });
  });

  it('retalhos diferentes recebem cores diferentes até a paleta encher', () => {
    const locais = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
    const cores = coresDosRetalhos(locais);

    expect(new Set(cores.values()).size).toBe(locais.length);
    cores.forEach(cor => expect(PALETA_DA_COLCHA).toContain(cor));
  });

  it('é determinística entre chamadas (o laudo sai com a cor do ecrã)', () => {
    expect([...coresDosRetalhos(['CICOPAL GO']).entries()]).toEqual([
      ...coresDosRetalhos(['CICOPAL GO']).entries()
    ]);
  });
});

describe('colcha de retalhos — área, contagem e valor', () => {
  it('soma os retalhos visíveis e conta os estimados', () => {
    const total = resumoDaColcha([
      retalho({ area: 1000, itens: 3, valor: 1_000 }),
      retalho({ local: 'Pátio', area: 450, itens: 1, valor: 500, estimado: true })
    ]);

    expect(total).toEqual({ retalhos: 2, area: 1450, itens: 4, valor: 1500, estimados: 1 });
  });

  it('a área do retalho com menos de 3 leituras leva a marca de estimativa', () => {
    const medido = retalho({ area: 10000 });
    const estimado = retalho({ area: 450, itens: 1, estimado: true });

    expect(areaDoRetalho(medido)).toBe('1 ha');
    expect(areaDoRetalho(estimado)).toBe('≈450 m²');
  });

  it('o rótulo tem contagem e valor (uma linha de cartão)', () => {
    expect(rotuloDoRetalho(retalho({ itens: 45, valor: 3_200_000 }))).toBe('45 itens · R$ 3,2 mi');
    expect(rotuloDoRetalho(retalho({ itens: 1, valor: 450 }))).toBe('1 item · R$ 450');
  });

  it('valor compacto é legível sem perder a ordem de grandeza', () => {
    expect(formatarValorCompacto(3_200_000)).toBe('R$ 3,2 mi');
    expect(formatarValorCompacto(90_000)).toBe('R$ 90 mil');
    // Arredondar 2.500 para «3 mil» escondia o valor real do retalho.
    expect(formatarValorCompacto(2_500)).toBe('R$ 2,5 mil');
    expect(formatarValorCompacto(450)).toBe('R$ 450');
    expect(formatarValorCompacto(0)).toBe('R$ 0');
    expect(formatarValorCompacto(Number.NaN)).toBe('R$ 0');
  });
});
