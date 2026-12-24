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

// Uma leitura só: o cartão pede pendentes e falhas na mesma passagem.
const lerFila = vi.fn();
const contarFotos = vi.fn();
const contarDeLado = vi.fn();
const devolverDeLado = vi.fn();

vi.mock('../services/syncService', () => ({
  lerFilaDoCartao: () => lerFila(),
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
  aceitesNoUltimoEnvio: 0,
  onSync: vi.fn(),
  onReautenticar: vi.fn(),
  onAtivarBaseOficial: vi.fn(),
  onAbrirGestor: vi.fn(),
  onRetryFailed: vi.fn(),
};

describe('NuvemPendentesCard — pendentes da Base Oficial em todos os ecrãs', () => {
  beforeEach(() => {
    lerFila.mockReset().mockResolvedValue({ pendentes: 12, falhas: 0 });
    contarFotos.mockResolvedValue(0);
    contarDeLado.mockResolvedValue(0);
    devolverDeLado.mockResolvedValue(0);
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
    lerFila.mockResolvedValue({ pendentes: 3, falhas: 0 });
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
    lerFila.mockResolvedValue({ pendentes: 0, falhas: 0 });
    contarFotos.mockResolvedValue(4);

    render(<NuvemPendentesCard {...props} />);

    await screen.findByText('4 fotos para a Base Oficial');
  });

  it('não aparece quando não há nada por enviar', async () => {
    lerFila.mockResolvedValue({ pendentes: 0, falhas: 0 });
    contarFotos.mockResolvedValue(0);

    const { container } = render(<NuvemPendentesCard {...props} />);

    await waitFor(() => expect(container.querySelector('#nuvem-pendentes-card')).toBeNull());
  });

  it('diz quantos eventos da trilha estão de lado e devolve-os à fila', async () => {
    lerFila.mockResolvedValue({ pendentes: 0, falhas: 0 });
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
    lerFila.mockResolvedValue({ pendentes: 7, falhas: 0 });
    contarDeLado.mockResolvedValue(3);

    render(<NuvemPendentesCard {...props} />);

    await screen.findByText('7 ativos para a Base Oficial');
    expect(screen.getByText('3 eventos da trilha estão de lado')).toBeTruthy();
    expect(screen.getByRole('button', { name: /enviar/i })).toBeTruthy();
  });

  it('em Base Local a devolução continua disponível e não chama a nuvem', async () => {
    const baseLocal = { ...props, databaseMode: DatabaseMode.INTERNAL };
    lerFila.mockResolvedValue({ pendentes: 0, falhas: 0 });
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
    lerFila.mockResolvedValue({ pendentes: 0, falhas: 0 });
    contarDeLado.mockResolvedValue(1);

    render(<NuvemPendentesCard {...props} />);

    await screen.findByText('1 evento da trilha está de lado');
    fireEvent.click(screen.getByRole('button', { name: /devolver à fila/i }));

    await screen.findByText(/não havia eventos de lado para devolver/i);
    expect(props.onSync).not.toHaveBeenCalled();
  });

  it('mostra quantos ativos ficaram com falha de envio', async () => {
    lerFila.mockResolvedValue({ pendentes: 12, falhas: 2 });

    render(<NuvemPendentesCard {...props} />);

    await screen.findByText('2 ativos com falha de envio');
  });

  it('mostra o motivo da última recusa antes da nova tentativa', async () => {
    lerFila.mockResolvedValue({
      pendentes: 12,
      falhas: 2,
      motivoDaUltimaRecusa: 'RLS: a filial não pertence ao contrato do utilizador'
    });

    render(<NuvemPendentesCard {...props} />);

    await screen.findByText('2 ativos com falha de envio');
    expect(
      screen.getByText(/última recusa: RLS: a filial não pertence ao contrato do utilizador/i)
    ).toBeTruthy();
  });

  it('encurta o motivo e guarda o texto completo no title', async () => {
    const motivo = `${'a nuvem recusou a linha '.repeat(10)}fim`;
    lerFila.mockResolvedValue({ pendentes: 3, falhas: 1, motivoDaUltimaRecusa: motivo });

    render(<NuvemPendentesCard {...props} />);

    await screen.findByText('1 ativo com falha de envio');
    const linha = document.querySelector('#nuvem-motivo-falha');
    expect(linha?.getAttribute('title')).toBe(motivo);
    expect(linha?.textContent).toContain('…');
  });

  it('sem motivo guardado não inventa uma recusa', async () => {
    lerFila.mockResolvedValue({ pendentes: 12, falhas: 2, motivoDaUltimaRecusa: null });

    render(<NuvemPendentesCard {...props} />);

    await screen.findByText('2 ativos com falha de envio');
    expect(document.querySelector('#nuvem-motivo-falha')).toBeNull();
  });

  it('«Tentar de novo» pede só os que falharam e refaz a contagem', async () => {
    lerFila.mockResolvedValue({ pendentes: 12, falhas: 1 });

    render(<NuvemPendentesCard {...props} />);

    await screen.findByText('1 ativo com falha de envio');
    const chamadasAntes = lerFila.mock.calls.length;
    fireEvent.click(screen.getByRole('button', { name: /tentar de novo/i }));

    await waitFor(() => expect(props.onRetryFailed).toHaveBeenCalledTimes(1));
    // Depois da tentativa o cartão volta a contar falhas e pendentes.
    await waitFor(() => expect(lerFila.mock.calls.length).toBeGreaterThan(chamadasAntes));
    expect(props.onSync).not.toHaveBeenCalled();
  });

  it('sem a ação de reenvio o número de falhas aparece sem botão', async () => {
    lerFila.mockResolvedValue({ pendentes: 12, falhas: 3 });
    const semReenvio = { ...props, onRetryFailed: undefined };

    render(<NuvemPendentesCard {...semReenvio} />);

    await screen.findByText('3 ativos com falha de envio');
    expect(screen.queryByRole('button', { name: /tentar de novo/i })).toBeNull();
  });

  it('não mostra a linha de falhas quando nenhum ativo falhou', async () => {
    render(<NuvemPendentesCard {...props} />);

    await screen.findByText('12 ativos para a Base Oficial');
    expect(screen.queryByText(/com falha de envio/)).toBeNull();
  });

  it('o ciclo de fundo aceita chaves sem `isSyncing` e a caixa fica verde', async () => {
    // O envio automático de 60 s não passa pelo botão: a prova é o número a
    // subir na loja. Sem isto o cartão ficava neutro com a Nuvem a aceitar.
    lerFila.mockResolvedValue({ pendentes: 0, falhas: 0 });
    contarFotos.mockResolvedValue(0);

    const { rerender } = render(<NuvemPendentesCard {...props} aceitesNoUltimoEnvio={0} />);
    rerender(<NuvemPendentesCard {...props} aceitesNoUltimoEnvio={2} />);

    await screen.findByText('Tudo na Base Oficial');
    expect(screen.getByText('2 ativos aceites pela Nuvem.')).toBeTruthy();
    expect(document.querySelector('[data-tom="nuvem"]')).toBeTruthy();
  });

  it('com chaves aceites pela Nuvem mostra a caixa verde', async () => {
    lerFila.mockResolvedValue({ pendentes: 0, falhas: 0 });
    contarFotos.mockResolvedValue(0);

    const { rerender } = render(<NuvemPendentesCard {...props} isSyncing />);
    rerender(<NuvemPendentesCard {...props} isSyncing={false} aceitesNoUltimoEnvio={3} />);

    await screen.findByText('Tudo na Base Oficial');
    expect(screen.getByText('3 ativos aceites pela Nuvem.')).toBeTruthy();
    const caixa = document.querySelector('[data-tom="nuvem"]');
    expect(caixa?.className).toContain('bg-emerald-50');
  });

  it('sem chaves aceites não há caixa verde — diz que nada mais há por enviar', async () => {
    lerFila.mockResolvedValue({ pendentes: 0, falhas: 0 });
    contarFotos.mockResolvedValue(0);

    const { rerender } = render(<NuvemPendentesCard {...props} isSyncing />);
    rerender(<NuvemPendentesCard {...props} isSyncing={false} aceitesNoUltimoEnvio={0} />);

    await screen.findByText('Nada mais por enviar deste aparelho');
    expect(screen.queryByText('Tudo na Base Oficial')).toBeNull();
    const caixa = document.querySelector('[data-tom="local"]');
    expect(caixa?.className).not.toContain('bg-emerald-50');
  });

  it('envio terminado com erro não promete Nuvem nenhuma', async () => {
    lerFila.mockResolvedValue({ pendentes: 0, falhas: 0 });
    contarFotos.mockResolvedValue(0);

    const { rerender } = render(<NuvemPendentesCard {...props} isSyncing />);
    rerender(
      <NuvemPendentesCard {...props} isSyncing={false} syncError="Falha de rede no envio" aceitesNoUltimoEnvio={0} />
    );

    await waitFor(() => expect(screen.queryByText('Tudo na Base Oficial')).toBeNull());
    expect(document.querySelector('[data-tom="nuvem"]')).toBeNull();
  });

  it('sem eventos de lado o bloco não aparece', async () => {
    lerFila.mockResolvedValue({ pendentes: 4, falhas: 0 });

    render(<NuvemPendentesCard {...props} />);

    await screen.findByText('4 ativos para a Base Oficial');
    expect(screen.queryByRole('button', { name: /devolver à fila/i })).toBeNull();
    expect(screen.queryByText(/da trilha está de lado/i)).toBeNull();
  });
});
