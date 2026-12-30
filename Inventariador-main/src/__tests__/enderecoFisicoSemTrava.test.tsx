// @vitest-environment jsdom
// src/__tests__/enderecoFisicoSemTrava.test.tsx
// REGRA DE OURO: o ENDEREÇO FÍSICO lê a base local e não fica preso.
// Dois casos reais do campo:
//  1. uma importação em curso (a flag `isImportingBatch` ligada) já não esconde
//     a lista — o operador continua a poder escolher o local;
//  2. uma leitura que não responde deixa de ser um «CARREGANDO ENDEREÇOS»
//     eterno e passa a ser falha com «Tentar novamente».
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { render, screen, cleanup, fireEvent, act } from '@testing-library/react';

const getLocationsWithStats = vi.hoisted(() => vi.fn());

vi.mock('../services/localDbService', () => ({
  localDb: { assets: { getLocationsWithStats } }
}));

import AddressSelector from '../components/AddressSelector';
import { PRAZO_DE_LEITURA_MS } from '../utils/prazoDeLeitura';

const UNIDADE = '010101 CICOPAL GO';
const ENDERECO = 'SALA 101';

const selector = (extra: Record<string, unknown> = {}) => (
  <AddressSelector
    selectedUnit={UNIDADE}
    onSelect={vi.fn()}
    onBack={vi.fn()}
    {...extra}
  />
);

beforeEach(() => {
  localStorage.clear();
  getLocationsWithStats.mockReset();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('ENDEREÇO FÍSICO — a lista local não fica presa', () => {
  it('com importação em curso a lista local aparece e o selo explica o momento', async () => {
    getLocationsWithStats.mockResolvedValue([
      { displayName: ENDERECO, total: 4, checked: 1, locKey: 'SALA101' }
    ]);

    render(selector({ isImportingBatch: true }));

    expect(await screen.findByRole('button', { name: ENDERECO })).toBeTruthy();
    expect(screen.queryByText('Carregando Endereços')).toBeNull();
    expect(screen.getByText(/importação em curso/i)).toBeTruthy();
  });

  it('uma leitura sem resposta vira falha com «Tentar novamente» dentro do prazo', async () => {
    vi.useFakeTimers();
    // Leitura que nunca responde: o pior caso de uma base bloqueada.
    getLocationsWithStats.mockReturnValue(new Promise(() => {}));

    render(selector());

    await act(async () => {
      await vi.advanceTimersByTimeAsync(PRAZO_DE_LEITURA_MS + 500);
    });

    expect(screen.queryByText('Carregando Endereços')).toBeNull();
    expect(screen.getByText(/falha ao ler a base local/i)).toBeTruthy();
    expect(screen.getByText(/não respondeu em 20 s/i)).toBeTruthy();
    expect(screen.getByRole('button', { name: /tentar novamente/i })).toBeTruthy();
  });

  it('depois do aviso, «Tentar novamente» traz a lista quando a base responde', async () => {
    getLocationsWithStats.mockRejectedValueOnce(new Error('SQLITE_BUSY: base ocupada'));

    render(selector());
    expect(await screen.findByText(/falha ao ler a base local/i)).toBeTruthy();

    getLocationsWithStats.mockResolvedValueOnce([
      { displayName: ENDERECO, total: 2, checked: 0, locKey: 'SALA101' }
    ]);
    fireEvent.click(screen.getByRole('button', { name: /tentar novamente/i }));

    expect(await screen.findByRole('button', { name: ENDERECO })).toBeTruthy();
    expect(screen.queryByText(/falha ao ler a base local/i)).toBeNull();
  });
});
