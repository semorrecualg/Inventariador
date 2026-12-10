// @vitest-environment jsdom
// ============================================================================
// colchaNoMapa.test.tsx — a colcha de retalhos na vista de Endereço
//
// O modo Endereço desenhava todos os perímetros no mesmo ciano e os chips só
// diziam o nome e a contagem. A colcha passou a dar identidade a cada
// localidade (cor própria) e os três números que interessam no cartão: área,
// contagem e valor. Este teste monta a vista com duas localidades e prova o
// que o utilizador vê — e trava a fonte para a colcha não voltar a ser um
// comentário.
// ============================================================================
import 'fake-indexeddb/auto';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseMode, type Asset } from '../types';

vi.mock('maplibre-gl', () => {
  class MapaFalso {
    on = vi.fn((evento: string, cb: () => void) => {
      if (evento === 'load') cb();
    });
    remove = vi.fn();
    getSource = vi.fn(() => undefined);
    addSource = vi.fn();
    getLayer = vi.fn(() => undefined);
    addLayer = vi.fn();
    setLayoutProperty = vi.fn();
    setPaintProperty = vi.fn();
    fitBounds = vi.fn();
    setFilter = vi.fn();
    moveLayer = vi.fn();
  }
  return { default: { Map: MapaFalso } };
});

vi.mock('../services/sqliteService', () => ({
  db: {
    unit_configs: { toArray: vi.fn().mockResolvedValue([]) },
    local_assets: { each: vi.fn() },
    ativos: { where: vi.fn(() => ({ equals: vi.fn(() => ({ toArray: vi.fn().mockResolvedValue([]) })) })) }
  },
  sqliteService: { getFileStatus: vi.fn().mockResolvedValue({ status: 'OK', path: 'x' }) }
}));

vi.mock('../utils/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }
}));

import AssetMap from '../components/AssetMap';

const ativo = (over: Record<string, unknown>): Asset =>
  ({
    id: over.id,
    primarykey: over.id,
    etiqueta: over.id,
    _conferido: true,
    _id_andar: 0,
    vlraquisic: 1000,
    ...over
  }) as unknown as Asset;

// Duas localidades, três leituras cada → dois retalhos medidos (não estimados).
const ATIVOS = [
  ativo({ id: 'A1', _localMaster: 'CICOPAL GO', latitude: -16.68, longitude: -49.25 }),
  ativo({ id: 'A2', _localMaster: 'CICOPAL GO', latitude: -16.6802, longitude: -49.2502 }),
  ativo({ id: 'A3', _localMaster: 'CICOPAL GO', latitude: -16.6804, longitude: -49.2498, vlraquisic: 500 }),
  ativo({ id: 'B1', _localMaster: 'OFICINA', latitude: -16.682, longitude: -49.252 }),
  ativo({ id: 'B2', _localMaster: 'OFICINA', latitude: -16.6822, longitude: -49.2522 }),
  ativo({ id: 'B3', _localMaster: 'OFICINA', latitude: -16.6824, longitude: -49.2518 })
];

// Duas leituras na mesma localidade: sem a terceira não há contorno fechado.
const DUAS_LEITURAS = [
  ativo({ id: 'A1', _localMaster: 'CICOPAL GO', latitude: -16.68, longitude: -49.25 }),
  ativo({ id: 'A2', _localMaster: 'CICOPAL GO', latitude: -16.6802, longitude: -49.2502 })
];

const renderMapa = () =>
  render(
    <AssetMap
      assets={ATIVOS}
      onBack={vi.fn()}
      databaseMode={DatabaseMode.SUPABASE}
      initialMode="ADDRESS"
      tenantid="TENANT1"
      filial="010101 CICOPAL GO"
    />
  );

beforeEach(() => cleanup());
afterEach(() => cleanup());

describe('vista de Endereço — colcha de retalhos', () => {
  // A barra de cartões por endereço saiu (milhares de endereços, utilidade
  // nenhuma): o recorte por localidade passou a viver só no modal de Filtros.
  it('mostra o cartão resumo da área, sem a barra antiga de cartões por endereço', () => {
    renderMapa();

    expect(screen.queryByText('Todos os endereços')).toBeNull();
    const cartao = screen.getByTestId('card-resumo-area');
    expect(cartao.textContent).toContain('CICOPAL GO');
    expect(cartao.textContent).toContain('2 área(s)');
    // O cartão compacto traz os três números e o controlo do contorno.
    expect(cartao.textContent).toContain('ativos');
    expect(screen.getByLabelText('Diminuir aresta do contorno')).toBeTruthy();
    expect(screen.getByLabelText('Aumentar aresta do contorno')).toBeTruthy();
  });

  it('área ainda aberta diz «sem contorno» no cartão, não «0 m²»', () => {
    render(
      <AssetMap
        assets={DUAS_LEITURAS}
        onBack={vi.fn()}
        databaseMode={DatabaseMode.SUPABASE}
        initialMode="ADDRESS"
        tenantid="TENANT1"
        filial="010101 CICOPAL GO"
      />
    );

    const cartao = screen.getByTestId('card-resumo-area');
    expect(cartao.textContent).toContain('sem contorno');
    expect(cartao.textContent).not.toContain('0 m²');
  });

  it('o «Laudo PNG» vive no painel de informações, ao lado dos retalhos', () => {
    renderMapa();

    // Fechado, o mapa só tem o «i» redondo: nada de laudo solto na tela.
    expect(screen.queryByText('Laudo PNG')).toBeNull();

    fireEvent.click(screen.getByLabelText('Informações do mapa'));

    const laudo = screen.getByText('Laudo PNG').closest('button') as HTMLButtonElement;
    expect(laudo).toBeTruthy();
    // É a mesma linha do título «Retalhos visíveis» (o painel, não a coluna).
    expect(laudo.parentElement?.textContent).toContain('Retalhos visíveis');
    // E os retalhos continuam listados ao lado dele (fora do cartão resumo).
    const noPainel = (texto: string) =>
      screen.getAllByText(texto).some((el) => el.closest('[data-testid="card-resumo-area"]') === null);
    expect(noPainel('CICOPAL GO')).toBe(true);
    expect(noPainel('OFICINA')).toBe(true);
  });

  it('desenha exatamente as três camadas da vista (colcha recortada, perímetro, pontos)', () => {
    const fonte = readFileSync(join(process.cwd(), 'src', 'components', 'AssetMap.tsx'), 'utf8');

    expect(fonte).toContain("id: 'area-colcha'");
    expect(fonte).toContain("id: 'area-perimetro'");
    expect(fonte).toContain("id: 'area-pontos'");
    // A geometria vem de `processarArea`: côncavo/convexo + malha recortada.
    expect(fonte).toContain('processarArea');
    expect(fonte).toContain('colecaoDeCelulas');
    expect(fonte).not.toContain('H3HexagonLayer');
    expect(fonte).not.toContain('colchaDeEnderecos');
    // O painel e o laudo falam a mesma língua.
    expect(fonte).toContain('Colcha de Retalhos');
    expect(fonte).toContain('COLCHA DE RETALHOS');
    expect(fonte).toContain('ÁREA DA COLCHA');
  });

  it('cada um dos cinco modos traz o «hint» do que desenha', () => {
    renderMapa();

    // Em ecrã pequeno o rótulo está escondido: o ícone sozinho não identifica
    // o modo, por isso cada botão carrega a sua dica.
    const dicas = ['Endereço', 'Calor', 'Grade', 'Área', 'Valor'].map((rotulo) => {
      const botao = screen.getByRole('button', { name: new RegExp(`^${rotulo}:`) });
      const dica = botao.getAttribute('title') ?? '';
      expect(dica.length).toBeGreaterThan(20);
      return dica;
    });

    expect(dicas[0]).toContain('Perímetro real');
    expect(dicas[1]).toContain('Mancha de calor radial');
    expect(dicas[2]).toContain('Malha fixa');
    expect(dicas[3]).toContain('Contorno convexo');
    expect(dicas[4]).toContain('valor de aquisição');

    // A vista aberta é a de Endereço.
    expect(
      screen.getByRole('button', { name: /^Endereço:/ }).getAttribute('aria-pressed')
    ).toBe('true');
  });

  it('não põe cartões escuros nem círculos radiais por cima do mapa', () => {
    const fonte = readFileSync(join(process.cwd(), 'src', 'components', 'AssetMap.tsx'), 'utf8');

    // Os rótulos eram marcadores HTML com fundo escuro sobre cada retalho.
    expect(fonte).not.toContain('rotulosRef');
    expect(fonte).not.toContain('background:rgba(15,23,42,0.88)');
    // A vista de Endereço deixou de usar o heatmap radial genérico.
    expect(fonte).toContain('heatmapMode === \'DENSITY\' || heatmapMode === \'VALUE\'');
  });
});
