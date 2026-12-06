// @vitest-environment jsdom
/**
 * Impressão de ativos (laudo) — conta contábil.
 *
 * O laudo final de uma campanha é impresso a partir do snapshot congelado, um
 * JSON gravado a partir da linha crua da base. Esses snapshots trazem o
 * canónico `contacontabil` e não o alias `conta_contabil`; o ecrã lia só o
 * alias e o papel saía com «SEM CONTA» com a conta preenchida na origem.
 */
import { describe, it, expect } from 'vitest';
import React from 'react';
import { render, screen } from '@testing-library/react';
import AssetPrintView from '../components/AssetPrintView';
import type { Asset } from '../types';

const ativo = (over: Record<string, unknown> = {}): Asset =>
  ({
    id: 'A1',
    etiqueta: '008491',
    descricaodoativo: 'CADEIRA GIRATÓRIA',
    ...over
  }) as unknown as Asset;

const imprimir = (asset: Asset) =>
  render(<AssetPrintView assets={[asset]} unitName="CICOPAL GO" onBack={() => {}} />);

describe('AssetPrintView — conta contábil no laudo', () => {
  it('imprime a conta canónica quando o objeto só tem `contacontabil` (snapshot)', () => {
    imprimir(ativo({ contacontabil: '1.02.01.01.03' }));

    expect(screen.getByText(/1\.02\.01\.01\.03 \|/)).toBeTruthy();
    expect(screen.queryByText(/SEM CONTA/)).toBeNull();
  });

  it('continua a marcar «SEM CONTA» quando não há conta nenhuma', () => {
    imprimir(ativo());

    expect(screen.getByText(/SEM CONTA \|/)).toBeTruthy();
  });
});
