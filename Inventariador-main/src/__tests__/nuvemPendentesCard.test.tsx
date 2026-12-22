// @vitest-environment jsdom
// ============================================================================
// nuvemPendentesCard.test.tsx — o aviso global de pendentes da Base Oficial.
//
// O operador não sabia onde nem como os ativos saíam do aparelho. O cartão tem
// de dizer a contagem, enviar num toque em Base Oficial e, em Base Local (onde
// a nuvem está desligada por desenho), explicar e oferecer o modo oficial em
// vez de um botão que não faria nada. Não depende do perfil: as props não têm
// papel nenhum, por isso qualquer nível vê e usa o mesmo cartão.
//
// Também mostra os eventos da trilha postos de lado (recusados 5 vezes) e
// devolve-os à fila, fora do Gestor de Base.
// ============================================================================
import React from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';

const contarPendentes = vi.fn();
const contarFotos = vi.fn();
const contarDeLado = vi.fn();
const devolverDeLado = vi.fn();

// Recibo de aceitação da nuvem: o cartão só pinta a caixa verde com prova.
const recibo = vi.hoisted(() => ({ aceitos: 0, em: 0 }));

vi.mock('../utils/reciboAceiteNuvem', () => ({
  lerUltimoAceiteNaNuvem: () => ({ aceitos: recibo.aceitos, em: recibo.em }),
  registrarAceiteNaNuvem: vi.fn(),
}));

vi.mock('../services/syncService', () => ({
  getUnsyncedAssetsCount: () => contarPendentes(),
  getSyncQueueLength: () => contarFotos(),
}));

vi.mock('../services/auditoriaNuvem', () => ({
  contarAuditoriaDeLado: () => contarDeLado(),
  devolverEventosDeLado: () => devolverDeLado(),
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
    contarDeLado.mockResolvedValue(0);
    devolverDeLado.mockResolvedValue(0);
    recibo.aceitos = 0;
    recibo.em = 0;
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

  it('diz quantos eventos da trilha estão de lado e devolve-os à fila', async () => {
    contarPendentes.mockResolvedValue(0);
    contarDeLado.mockResolvedValue(3);
    devolverDeLado.mockResolvedValue(3);

    render(<NuvemPendentesCard {...props} />);

    // Só eventos de lado: o cartão aparece e não fala de «0 ativos».
    await screen.findByText('Eventos da trilha de lado');
    expect(screen.queryByRole('button', { name: /enviar/i })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /devolver à fila/i }));

    await waitFor(() => expect(devolverDeLado).toHaveBeenCalledTimes(1));
    // Com Base Oficial e rede, o evento volta a tentar subir de imediato.
    await waitFor(() => expect(props.onSync).toHaveBeenCalledTimes(1));
    await screen.findByText('3 eventos da trilha voltaram à fila');
  });

  it('com pendentes normais também avisa dos eventos de lado', async () => {
    contarPendentes.mockResolvedValue(7);
    contarDeLado.mockResolvedValue(3);

    render(<NuvemPendentesCard {...props} />);

    await screen.findByText('7 ativos para a Base Oficial');
    expect(screen.getByText('3 eventos da trilha estão de lado')).toBeTruthy();
    expect(screen.getByRole('button', { name: /enviar/i })).toBeTruthy();
  });

  it('em Base Local a devolução continua disponível e não chama a nuvem', async () => {
    const baseLocal = { ...props, databaseMode: DatabaseMode.INTERNAL };
    contarPendentes.mockResolvedValue(0);
    contarDeLado.mockResolvedValue(1);
    devolverDeLado.mockResolvedValue(1);

    render(<NuvemPendentesCard {...baseLocal} />);

    await screen.findByText('1 evento da trilha está de lado');
    fireEvent.click(screen.getByRole('button', { name: /devolver à fila/i }));

    await waitFor(() => expect(devolverDeLado).toHaveBeenCalledTimes(1));
    await screen.findByText('1 evento da trilha voltou à fila');
    expect(props.onSync).not.toHaveBeenCalled();
  });

  it('sem nada para devolver diz isso e não inventa confirmação', async () => {
    contarPendentes.mockResolvedValue(0);
    contarDeLado.mockResolvedValue(1);

    render(<NuvemPendentesCard {...props} />);

    await screen.findByText('1 evento da trilha está de lado');
    fireEvent.click(screen.getByRole('button', { name: /devolver à fila/i }));

    await screen.findByText(/não havia eventos de lado para devolver/i);
    expect(props.onSync).not.toHaveBeenCalled();
  });

  it('só diz «Tudo na Base Oficial» com uma aceitação da nuvem neste envio', async () => {
    contarPendentes.mockReset();
    contarPendentes.mockResolvedValueOnce(3).mockResolvedValue(0);

    const { rerender } = render(<NuvemPendentesCard {...props} />);
    await screen.findByText('3 ativos para a Base Oficial');

    // O envio arranca. A nuvem aceita 3 chaves depois disso.
    rerender(<NuvemPendentesCard {...props} isSyncing />);
    recibo.aceitos = 3;
    recibo.em = Date.now();
    rerender(<NuvemPendentesCard {...props} isSyncing={false} />);

    await screen.findByText('Tudo na Base Oficial');
    expect(screen.getByText(/a nuvem aceitou 3 ativos deste envio/i)).toBeTruthy();
  });

  it('com a fila a zero mas sem aceitação, não promete que está na nuvem', async () => {
    contarPendentes.mockReset();
    contarPendentes.mockResolvedValueOnce(2).mockResolvedValue(0);

    const { rerender } = render(<NuvemPendentesCard {...props} />);
    await screen.findByText('2 ativos para a Base Oficial');

    rerender(<NuvemPendentesCard {...props} isSyncing />);
    // Nenhum recibo novo: o envio não trouxe prova de entrega.
    rerender(<NuvemPendentesCard {...props} isSyncing={false} />);

    await screen.findByText('Envio terminou sem confirmação');
    expect(screen.queryByText('Tudo na Base Oficial')).toBeNull();
    expect(screen.queryByText(/estão no Supabase/i)).toBeNull();
  });

  it('sem eventos de lado o bloco não aparece', async () => {
    contarPendentes.mockResolvedValue(4);

    render(<NuvemPendentesCard {...props} />);

    await screen.findByText('4 ativos para a Base Oficial');
    expect(screen.queryByRole('button', { name: /devolver à fila/i })).toBeNull();
    expect(screen.queryByText(/da trilha está de lado/i)).toBeNull();
  });
});
