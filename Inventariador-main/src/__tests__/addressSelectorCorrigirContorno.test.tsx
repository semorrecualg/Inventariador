// @vitest-environment jsdom
// src/__tests__/addressSelectorCorrigirContorno.test.tsx
// Um endereço já mapeado não tinha como ser corrigido: o cartão só abria o
// inventário. O cartão passa a ter «marcar cantos outra vez», que abre o mesmo
// formulário com o contorno atual e substitui o desenho gravado.
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import React from 'react';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import AddressSelector from '../components/AddressSelector';
import { contornoDeCantos, gravarContorno, type CantoMarcado } from '../utils/contornoDoEndereco';

const getLocationsWithStats = vi.hoisted(() => vi.fn());

vi.mock('../services/localDbService', () => ({
  localDb: { assets: { getLocationsWithStats } }
}));

const UNIDADE = '010101 CICOPAL GO';
const MAPEADO = 'SALA 101';
const POR_MAPEAR = 'SALA 202';

const canto = (lat: number, lng: number): CantoMarcado => ({
  lat,
  lng,
  origem: 'mapa',
  lidoEm: '2026-12-11T13:00:00.000Z'
});

const RETANGULO = [
  canto(-16.7051, -49.0912),
  canto(-16.7051, -49.091),
  canto(-16.7054, -49.091),
  canto(-16.7054, -49.0912)
];

beforeEach(() => {
  window.localStorage.clear();
  getLocationsWithStats.mockResolvedValue([
    { displayName: MAPEADO, total: 4, checked: 1, locKey: 'A' },
    { displayName: POR_MAPEAR, total: 4, checked: 0, locKey: 'B' }
  ]);
});

afterEach(cleanup);

describe('ENDEREÇO FÍSICO — corrigir um contorno já gravado', () => {
  it('o cartão mapeado abre o inventário direto e oferece marcar os cantos outra vez', async () => {
    const contorno = contornoDeCantos(MAPEADO, UNIDADE, RETANGULO);
    if (!contorno) throw new Error('contorno de teste não fechou');
    gravarContorno(UNIDADE, MAPEADO, contorno);

    const aoEscolher = vi.fn();
    render(<AddressSelector selectedUnit={UNIDADE} onSelect={aoEscolher} onBack={vi.fn()} />);

    // O selo passa a dizer que o contorno existe.
    expect(await screen.findByText('Contorno mapeado')).toBeTruthy();

    // O cartão continua a ser um só botão com o endereço no nome acessível.
    fireEvent.click(screen.getByRole('button', { name: MAPEADO }));
    expect(aoEscolher).toHaveBeenCalledWith(MAPEADO);
  });

  it('a ação «marcar cantos outra vez» abre o formulário em modo de correção', async () => {
    const contorno = contornoDeCantos(MAPEADO, UNIDADE, RETANGULO);
    if (!contorno) throw new Error('contorno de teste não fechou');
    gravarContorno(UNIDADE, MAPEADO, contorno);

    render(<AddressSelector selectedUnit={UNIDADE} onSelect={vi.fn()} onBack={vi.fn()} />);

    const acao = await screen.findByRole('button', {
      name: `Marcar cantos outra vez: ${MAPEADO}`
    });
    fireEvent.click(acao);

    expect(await screen.findByText('Corrigir contorno')).toBeTruthy();
    expect(screen.getByText('Gravar contorno corrigido')).toBeTruthy();
    // Corrigir não pode abrir o inventário só por tocar no cartão.
    expect(screen.getByText(/Contorno atual no mapa/)).toBeTruthy();
  });

  it('o endereço sem contorno continua a pedir os cantos antes do inventário', async () => {
    const aoEscolher = vi.fn();
    render(<AddressSelector selectedUnit={UNIDADE} onSelect={aoEscolher} onBack={vi.fn()} />);

    const cartao = await screen.findByRole('button', { name: POR_MAPEAR });
    expect(cartao.textContent).toContain('Sem contorno');
    fireEvent.click(cartao);

    expect(await screen.findByText('Mapear contorno')).toBeTruthy();
    expect(aoEscolher).not.toHaveBeenCalled();
  });
});
