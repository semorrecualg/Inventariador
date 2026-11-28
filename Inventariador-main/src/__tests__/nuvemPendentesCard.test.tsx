// @vitest-environment jsdom
// ============================================================================
// nuvemPendentesCard.test.tsx — o aviso global de pendentes da Base Oficial.
//
// O operador não sabia onde nem como os ativos saíam do aparelho. O cartão tem
// de dizer a contagem, enviar num toque em Base Oficial e, em Base Local (onde
// a nuvem está desligada por desenho), explicar e oferecer o modo oficial em
// vez de um botão que não faria nada. Não depende do perfil: as props não têm
// papel nenhum, por isso qualquer nível vê e usa o mesmo cartão.
// ============================================================================
import React from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';

const contarPendentes = vi.fn();
const contarFotos = vi.fn();

vi.mock('../services/syncService', () => ({
  getUnsyncedAssetsCount: () => contarPendentes(),
  getSyncQueueLength: () => contarFotos(),
}));

import { DatabaseMode } from '../types';
import { MENSAGEM_SESSAO_AUSENTE } from '../utils/sessaoNuvem';
import NuvemPendentesCard from '../components/NuvemPendentesCard';

const props = {
  databaseMode: DatabaseMode.SUPABASE,
  hasSupabase: true,
  isSyncing: false,
  syncError: null as string | null,
  onSync: vi.fn(),
  onReautenticar: vi.fn(),
  onAtivarBaseOficial: vi.fn(),
  onAbrirGestor: vi.fn(),
};

describe('NuvemPendentesCard — pendentes da Base Oficial em todos os ecrãs', () => {
  beforeEach(() => {
    contarPendentes.mockResolvedValue(12);
    contarFotos.mockResolvedValue(0);
    Object.values(props).forEach((valor) => {
      if (typeof valor === 'function') valor.mockClear();
    });
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('mostra a quantidade de ativos pendentes e envia num toque', async () => {
    render(<NuvemPendentesCard {...props} />);

    await screen.findByText('12 ativos para a Base Oficial');
    const botao = screen.getByRole('button', { name: /enviar/i });
    expect((botao as HTMLButtonElement).disabled).toBe(false);

    fireEvent.click(botao);
    expect(props.onSync).toHaveBeenCalledTimes(1);
  });

  it('conta também as fotos na fila', async () => {
    contarPendentes.mockResolvedValue(3);
    contarFotos.mockResolvedValue(2);

    render(<NuvemPendentesCard {...props} />);

    await screen.findByText('3 ativos para a Base Oficial');
    expect(screen.getByText(/\+ 2 fotos/)).toBeTruthy();
  });

  it('em Base Local explica que guarda offline e oferece o modo oficial (sem enviar)', async () => {
    const baseLocal = { ...props, databaseMode: DatabaseMode.INTERNAL };
    render(<NuvemPendentesCard {...baseLocal} />);

    await screen.findByText('12 ativos guardados aqui');
    expect(screen.getByText(/tudo fica guardado neste aparelho/i)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /ativar base oficial/i }));
    expect(props.onAtivarBaseOficial).toHaveBeenCalledTimes(1);
    expect(props.onSync).not.toHaveBeenCalled();
  });

  it('sem sessão da nuvem troca o envio por «Entrar»', async () => {
    render(<NuvemPendentesCard {...props} syncError={MENSAGEM_SESSAO_AUSENTE} />);

    await screen.findByText(/sem sessão da nuvem/i);
    fireEvent.click(screen.getByRole('button', { name: /entrar/i }));

    expect(props.onReautenticar).toHaveBeenCalledTimes(1);
    expect(props.onSync).not.toHaveBeenCalled();
  });

  it('sem ativos pendentes fala das fotos que ficaram na fila', async () => {
    contarPendentes.mockResolvedValue(0);
    contarFotos.mockResolvedValue(4);

    render(<NuvemPendentesCard {...props} />);

    await screen.findByText('4 fotos para a Base Oficial');
  });

  it('não aparece quando não há nada por enviar', async () => {
    contarPendentes.mockResolvedValue(0);
    contarFotos.mockResolvedValue(0);

    const { container } = render(<NuvemPendentesCard {...props} />);

    await waitFor(() => expect(container.querySelector('#nuvem-pendentes-card')).toBeNull());
  });
});
