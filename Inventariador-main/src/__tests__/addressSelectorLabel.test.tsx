// @vitest-environment jsdom
// src/__tests__/addressSelectorLabel.test.tsx
// O cartão do ENDEREÇO FÍSICO mostrava o endereço inteiro numa linha cortada
// (`truncate`): sobrava «151100 PRODUCAO - PV1 MILHO - ENVAS…» e o auditor tinha
// de adivinhar qual das localidades abrir. Passou por partes (código, nível
// final, caminho) e ficou confuso: a descrição é uma só — a string original,
// completa, num único bloco com quebra automática.
import { describe, it, expect, vi, afterEach } from 'vitest';
import React from 'react';
import { render, screen, cleanup } from '@testing-library/react';
import AddressSelector from '../components/AddressSelector';

const getLocationsWithStats = vi.hoisted(() => vi.fn());

vi.mock('../services/localDbService', () => ({
  localDb: { assets: { getLocationsWithStats } }
}));

afterEach(cleanup);

/** Nada no cartão pode limitar linhas ou cortar texto com «…». */
const semCorte = (elemento: HTMLElement) => {
  expect(elemento.className).not.toContain('line-clamp');
  expect(elemento.className).not.toContain('truncate');
};

describe('ENDEREÇO FÍSICO — a descrição aparece inteira, num só campo', () => {
  it('mostra cada localidade completa, mesmo com a mesma hierarquia', async () => {
    const ENVASAMENTO = '151100 PRODUCAO - PV1 MILHO - ENVASAMENTO';
    const PREPARACAO = '151100 PRODUCAO - PV1 MILHO - PREPARACAO DE SEMENTES';
    getLocationsWithStats.mockResolvedValue([
      { displayName: ENVASAMENTO, total: 45, checked: 1, locKey: 'A' },
      { displayName: PREPARACAO, total: 43, checked: 0, locKey: 'B' }
    ]);

    render(<AddressSelector selectedUnit="010101 CICOPAL GO" onSelect={vi.fn()} onBack={vi.fn()} />);

    // A string original, do princípio ao fim, num único elemento de texto.
    const primeiro = await screen.findByText(ENVASAMENTO);
    const segundo = screen.getByText(PREPARACAO);
    semCorte(primeiro);
    semCorte(segundo);
    expect(primeiro.className).toContain('break-words');

    // Não há partes soltas: nem o código numa etiqueta, nem o caminho à parte.
    expect(screen.queryByText('151100')).toBeNull();
    expect(screen.queryByText('PRODUCAO › PV1 MILHO')).toBeNull();

    // O nome acessível do cartão continua a ser o endereço completo.
    expect(screen.getByRole('button', { name: ENVASAMENTO })).toBeTruthy();
    expect(screen.getByRole('button', { name: PREPARACAO })).toBeTruthy();
  });

  it('um endereço longo quebra em linhas em vez de ser cortado', async () => {
    const LONGO =
      '550610 ADMINISTRATIVO - 1º ANDAR - SL DIR FINANCEIRA - APROVACAO DE TITULOS E AGUARDO DE RETORNO - CDC 20201';
    getLocationsWithStats.mockResolvedValue([
      { displayName: LONGO, total: 10, checked: 0, locKey: 'D' }
    ]);

    render(<AddressSelector selectedUnit="010101 CICOPAL GO" onSelect={vi.fn()} onBack={vi.fn()} />);

    const descricao = await screen.findByText(LONGO);
    semCorte(descricao);
    expect(descricao.className).toContain('break-words');
    expect(descricao.className).toContain('whitespace-normal');
  });

  it('um endereço sem código nem hierarquia também fica inteiro', async () => {
    getLocationsWithStats.mockResolvedValue([
      { displayName: 'CORREDOR A', total: 2, checked: 1, locKey: 'C' }
    ]);

    render(<AddressSelector selectedUnit="010101 CICOPAL GO" onSelect={vi.fn()} onBack={vi.fn()} />);

    expect(await screen.findByText('CORREDOR A')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'CORREDOR A' })).toBeTruthy();
  });
});
