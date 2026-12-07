// @vitest-environment jsdom
// ============================================================================
// mapaOrigemInventario.test.tsx — «INVENTÁRIO · 200 — 0» com inventariados
//
// Uma base sincronizada volta sem `_origemTransacao` (o campo não é coluna da
// nuvem), e o filtro mostrava INVENTÁRIO 200 = 0 com 2.650 ativos
// inventariados ao lado. A conferência passou a contar como inventário quando
// não há código gravado.
//
// E o aviso «Sem leituras GPS neste inventário» era calculado sobre a contagem
// JÁ recortada pela origem: escolher uma origem sem ativos dizia que o
// inventário inteiro não tinha GPS, contradizendo o rodapé. Agora o aviso do
// inventário só aparece quando não há mesmo leitura nenhuma, e a origem vazia
// tem aviso próprio.
// ============================================================================
import 'fake-indexeddb/auto';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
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

/** Três inventariados com GPS e SEM `_origemTransacao` — a base sincronizada. */
const INVENTARIADOS = [
  ativo({ id: 'A1', _localMaster: 'CICOPAL GO', latitude: -16.68, longitude: -49.25 }),
  ativo({ id: 'A2', _localMaster: 'CICOPAL GO', latitude: -16.6802, longitude: -49.2502 }),
  ativo({ id: 'A3', _localMaster: 'CICOPAL GO', latitude: -16.6804, longitude: -49.2498 })
];

/** Um conferido na conciliação, sem GPS — a origem que não desenha nada. */
const CONCILIADO = ativo({
  id: 'C1',
  _localMaster: 'ESCRITORIO',
  _origemTransacao: '600'
});

const renderMapa = (assets: Asset[]) =>
  render(
    <AssetMap
      assets={assets}
      onBack={vi.fn()}
      databaseMode={DatabaseMode.SUPABASE}
      initialMode="ADDRESS"
      tenantid="TENANT1"
      filial="010101 CICOPAL GO"
    />
  );

const abrirFiltros = () => {
  fireEvent.click(screen.getByText('Filtros'));
};

/** Botão de uma opção de origem (o rótulo é um nó de texto do próprio botão). */
const botaoDeOrigem = (rotulo: string): HTMLButtonElement => {
  const alvo = screen.getAllByText(rotulo)[0];
  const botao = alvo.closest('button');
  if (!botao) throw new Error(`Opção de origem "${rotulo}" não encontrada`);
  return botao as HTMLButtonElement;
};

beforeEach(() => cleanup());
afterEach(() => cleanup());

describe('mapa de calor — origem da última transação', () => {
  it('conta os inventariados sem código gravado em INVENTÁRIO (200)', () => {
    renderMapa(INVENTARIADOS);

    // O mapa tem GPS: o aviso do inventário não pode aparecer.
    expect(screen.queryByText('Sem leituras GPS neste inventário')).toBeNull();

    abrirFiltros();
    const inventario = botaoDeOrigem('INVENTÁRIO · 200');
    expect(inventario.textContent).toContain('3');
    // Nada ficou «sem origem»: os três são conferidos.
    expect(screen.queryByText('SEM ORIGEM · —')).toBeNull();
  });

  it('separa o conferido na conciliação do inventário, mesmo com transação posterior', () => {
    // Carimbo 600 na conferência e impairment (800) depois: a origem do item
    // inventariado continua a ser a CONCILIAÇÃO.
    renderMapa([
      ...INVENTARIADOS,
      ativo({
        id: 'C9',
        _localMaster: 'ESCRITORIO',
        _origemConferencia: '600',
        _origemTransacao: '800',
        latitude: -16.681,
        longitude: -49.253
      })
    ]);

    abrirFiltros();
    expect(botaoDeOrigem('INVENTÁRIO · 200').textContent).toContain('3');
    expect(botaoDeOrigem('CONCILIAÇÃO · 600').textContent).toContain('1');
    expect(botaoDeOrigem('IMPAIRMENT · 800').textContent).toContain('0');
  });

  it('distingue «origem sem GPS» de «inventário sem GPS»', () => {
    renderMapa([...INVENTARIADOS, CONCILIADO]);

    abrirFiltros();
    fireEvent.click(botaoDeOrigem('CONCILIAÇÃO · 600'));
    fireEvent.click(screen.getByText('Aplicar Filtros'));

    // O inventário tem 3 leituras; só esta origem não tem nenhuma.
    expect(screen.getByText('Origem sem leitura GPS neste inventário')).toBeTruthy();
    expect(screen.queryByText('Sem leituras GPS neste inventário')).toBeNull();
  });

  it('avisa do inventário sem GPS só quando não há mesmo leitura nenhuma', () => {
    renderMapa([
      ativo({ id: 'S1', _localMaster: 'CICOPAL GO' }),
      ativo({ id: 'S2', _localMaster: 'CICOPAL GO' })
    ]);

    expect(screen.getByText('Sem leituras GPS neste inventário')).toBeTruthy();
    expect(screen.queryByText('Origem sem leitura GPS neste inventário')).toBeNull();
  });
});
