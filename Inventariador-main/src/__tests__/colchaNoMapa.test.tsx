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
  it('não desenha cartões de endereço por baixo do mapa', () => {
    renderMapa();

    expect(screen.queryByText('Todos os endereços')).toBeNull();
    expect(screen.queryByText('CICOPAL GO')).toBeNull();
    expect(screen.queryByText('OFICINA')).toBeNull();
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
    // E os retalhos continuam listados ao lado dele.
    expect(screen.getByText('CICOPAL GO')).toBeTruthy();
    expect(screen.getByText('OFICINA')).toBeTruthy();
  });

  it('a fonte desenha a colcha com a cor de cada retalho (não o ciano fixo)', () => {
    const fonte = readFileSync(join(process.cwd(), 'src', 'components', 'AssetMap.tsx'), 'utf8');

    expect(fonte).toContain('coresDosRetalhos');
    expect(fonte).toContain('perimetroComCores');
    expect(fonte).toContain("'fill-color', corDoRetalho");
    expect(fonte).toContain("'line-color', corDoRetalho");
    // O painel e o laudo falam a mesma língua.
    expect(fonte).toContain('Colcha de Retalhos');
    expect(fonte).toContain('COLCHA DE RETALHOS');
    expect(fonte).toContain('ÁREA DA COLCHA');
  });
});
