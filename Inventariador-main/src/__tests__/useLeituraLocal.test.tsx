// @vitest-environment jsdom
// src/__tests__/useLeituraLocal.test.tsx
// REGRA DE OURO: nenhuma lista lida da base local fica presa em carga.
// O hook é a peça partilhada pelas telas (Consulta, Grupos/Etiquetas,
// Dashboard e Mapa): prazo de leitura, erro legível, repetição e lista antiga
// que não é apagada por uma falha.
import { describe, it, expect, vi, afterEach } from 'vitest';
import React from 'react';
import { render, screen, cleanup, fireEvent, act } from '@testing-library/react';
import { useLeituraLocal } from '../hooks/useLeituraLocal';
import { PRAZO_DE_LEITURA_MS } from '../utils/prazoDeLeitura';

interface SondaProps {
  chave: string;
  leitura: () => Promise<string[]>;
}

const Sonda: React.FC<SondaProps> = ({ chave, leitura }) => {
  const estado = useLeituraLocal(chave, leitura, 'a leitura de teste');
  return (
    <div>
      <span data-testid="carga">{String(estado.isLoading)}</span>
      <span data-testid="erro">{estado.erro ?? ''}</span>
      <span data-testid="dados">{(estado.dados ?? []).join(',')}</span>
      <button onClick={estado.recarregar}>Tentar novamente</button>
    </div>
  );
};

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('useLeituraLocal — leitura da base local com prazo', () => {
  it('entrega os dados quando a base responde', async () => {
    render(<Sonda chave="T1|FILIAL" leitura={() => Promise.resolve(['A', 'B'])} />);

    expect(await screen.findByText('A,B')).toBeTruthy();
    expect(screen.getByTestId('carga').textContent).toBe('false');
    expect(screen.getByTestId('erro').textContent).toBe('');
  });

  it('chave vazia não lê a base', () => {
    const leitura = vi.fn(() => Promise.resolve(['A']));
    render(<Sonda chave="" leitura={leitura} />);

    expect(leitura).not.toHaveBeenCalled();
    expect(screen.getByTestId('carga').textContent).toBe('false');
  });

  it('leitura sem resposta vira erro com prazo e sem carga infinita', async () => {
    vi.useFakeTimers();
    render(<Sonda chave="T1|FILIAL" leitura={() => new Promise<string[]>(() => {})} />);

    expect(screen.getByTestId('carga').textContent).toBe('true');

    await act(async () => {
      await vi.advanceTimersByTimeAsync(PRAZO_DE_LEITURA_MS + 100);
    });

    expect(screen.getByTestId('carga').textContent).toBe('false');
    expect(screen.getByTestId('erro').textContent).toMatch(/não respondeu em 20 s/i);
  });

  it('«Tentar novamente» recupera a lista depois da falha', async () => {
    const leitura = vi
      .fn<() => Promise<string[]>>()
      .mockRejectedValueOnce(new Error('SQLITE_BUSY: base ocupada'))
      .mockResolvedValueOnce(['SALA 101']);

    render(<Sonda chave="T1|FILIAL" leitura={leitura} />);

    expect(await screen.findByText(/SQLITE_BUSY/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /tentar novamente/i }));

    expect(await screen.findByText('SALA 101')).toBeTruthy();
    expect(screen.getByTestId('erro').textContent).toBe('');
  });
});
