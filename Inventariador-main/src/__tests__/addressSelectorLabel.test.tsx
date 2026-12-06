// @vitest-environment jsdom
// src/__tests__/addressSelectorLabel.test.tsx
// O cartão do ENDEREÇO FÍSICO mostrava o endereço inteiro numa linha cortada
// (`truncate`): sobrava «151100 PRODUCAO - PV1 MILHO - ENVAS…» e o auditor tinha
// de adivinhar qual das localidades abrir. O cartão passa a mostrar o código em
// etiqueta, o nível que DISTINGUE como título e a hierarquia completa por baixo.
import { describe, it, expect, vi, afterEach } from 'vitest';
import React from 'react';
import { render, screen, cleanup } from '@testing-library/react';
import AddressSelector from '../components/AddressSelector';

const getLocationsWithStats = vi.hoisted(() => vi.fn());

vi.mock('../services/localDbService', () => ({
  localDb: { assets: { getLocationsWithStats } }
}));

afterEach(cleanup);

describe('ENDEREÇO FÍSICO — o cartão diz qual é a localidade', () => {
  it('mostra o nível final e a hierarquia, sem repetir o código no caminho', async () => {
    const ENVASAMENTO = '151100 PRODUCAO - PV1 MILHO - ENVASAMENTO';
    const PREPARACAO = '151100 PRODUCAO - PV1 MILHO - PREPARACAO DE SEMENTES';
    getLocationsWithStats.mockResolvedValue([
      { displayName: ENVASAMENTO, total: 45, checked: 1, locKey: 'A' },
      { displayName: PREPARACAO, total: 43, checked: 0, locKey: 'B' }
    ]);

    render(<AddressSelector selectedUnit="010101 CICOPAL GO" onSelect={vi.fn()} onBack={vi.fn()} />);

    // O que distingue as duas localidades é o título de cada cartão.
    expect(await screen.findByText('ENVASAMENTO')).toBeTruthy();
    expect(screen.getByText('PREPARACAO DE SEMENTES')).toBeTruthy();

    // A hierarquia partilhada continua visível — sem o código, que está na etiqueta.
    expect(screen.getAllByText('PRODUCAO › PV1 MILHO')).toHaveLength(2);
    expect(screen.getAllByText('151100')).toHaveLength(2);
    expect(screen.queryByText(/PRODUCAO › PV1 MILHO › ENVASAMENTO/)).toBeNull();

    // O endereço inteiro continua a ser o nome acessível do cartão.
    expect(screen.getByRole('button', { name: ENVASAMENTO })).toBeTruthy();
    expect(screen.getByRole('button', { name: PREPARACAO })).toBeTruthy();
  });

  it('um endereço sem hierarquia fica inteiro no título', async () => {
    getLocationsWithStats.mockResolvedValue([
      { displayName: 'CORREDOR A', total: 2, checked: 1, locKey: 'C' }
    ]);

    render(<AddressSelector selectedUnit="010101 CICOPAL GO" onSelect={vi.fn()} onBack={vi.fn()} />);

    expect(await screen.findByText('CORREDOR A')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'CORREDOR A' })).toBeTruthy();
  });
});
