// @vitest-environment jsdom
// ============================================================================
// backgroundSyncTimer.test.tsx — o ciclo de fundo corre com a WebView reiniciada.
//
// Antes do #111 o temporizador exigia `sessionStorage.getItem('filial')`. O
// Android esvazia essa chave quando mata a WebView em segundo plano; o ecrã
// continua a mostrar a unidade (lê o `localStorage`), mas a fila nunca era
// chamada e os ativos tocados ficavam «Pendente Nuvem · base por espelhar»
// durante horas (004229/004231 em 2026-11-18).
//
// Este teste substitui o antigo teste que lia o texto do App.tsx: aqui o
// comportamento é exercido de verdade — com temporizadores falsos, sem
// depender de nomes de funções ou da forma do ficheiro.
// ============================================================================
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { renderHook } from '@testing-library/react';

const {
  processDataSyncQueue,
  processPhotoSyncQueue,
  reconciliarPendentesNaNuvem,
  getUnsyncedAssetsCount,
  getSyncQueueLength
} = vi.hoisted(() => ({
  processDataSyncQueue: vi.fn(),
  processPhotoSyncQueue: vi.fn(),
  reconciliarPendentesNaNuvem: vi.fn(),
  getUnsyncedAssetsCount: vi.fn(),
  getSyncQueueLength: vi.fn(),
}));

vi.mock('../services/syncService', () => ({
  syncService: { processDataSyncQueue },
  photoSyncManager: { processPhotoSyncQueue },
  reconciliarPendentesNaNuvem,
  getUnsyncedAssetsCount,
  getSyncQueueLength,
}));

vi.mock('../services/syncSessionService', () => ({
  // O recibo não muda o envio: o teste do ciclo só quer o resultado de volta.
  comReciboDeSync: (
    _tenantid: string | null | undefined,
    enviar: () => Promise<unknown>
  ) => enviar(),
}));

vi.mock('@capacitor/app', () => ({
  App: { addListener: vi.fn(async () => ({ remove: vi.fn(async () => undefined) })) },
}));

vi.mock('../utils/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import {
  useBackgroundSyncTimer,
  BACKGROUND_SYNC_INTERVAL_MS,
  EVENTO_CICLO_SEM_PENDENTES
} from '../hooks/useBackgroundSyncTimer';
import { useSyncStore } from '../stores/syncStore';

describe('useBackgroundSyncTimer', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    processDataSyncQueue.mockReset().mockResolvedValue({ success: true, processedCount: 0 });
    processPhotoSyncQueue.mockReset().mockResolvedValue({ success: true, uploadCount: 0 });
    reconciliarPendentesNaNuvem.mockReset().mockResolvedValue({ comparados: 0, marcados: 0, restantes: 0 });
    getUnsyncedAssetsCount.mockReset().mockResolvedValue(0);
    getSyncQueueLength.mockReset().mockResolvedValue(0);
    useSyncStore.getState().reset();
    // O reinício da WebView no Android esvazia a filial da sessão.
    sessionStorage.clear();
    expect(sessionStorage.getItem('filial')).toBeNull();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('chama a fila ao fim de 60 s mesmo com o sessionStorage vazio', async () => {
    const { unmount } = renderHook(() => useBackgroundSyncTimer({ tenantid: 'CICOPAL' }));

    await vi.advanceTimersByTimeAsync(BACKGROUND_SYNC_INTERVAL_MS);

    // Um ciclo no arranque e outro ao fim do minuto.
    expect(processDataSyncQueue).toHaveBeenCalledTimes(2);
    expect(processPhotoSyncQueue).toHaveBeenCalledTimes(2);
    // O que já está igual na nuvem é selado sem o operador tocar em «Enviar».
    expect(reconciliarPendentesNaNuvem).toHaveBeenCalledTimes(2);

    // E continua no ciclo seguinte.
    await vi.advanceTimersByTimeAsync(BACKGROUND_SYNC_INTERVAL_MS);
    expect(processDataSyncQueue).toHaveBeenCalledTimes(3);

    unmount();
    await vi.advanceTimersByTimeAsync(BACKGROUND_SYNC_INTERVAL_MS);
    expect(processDataSyncQueue).toHaveBeenCalledTimes(3); // desmontado, sem timer
  });

  it('não chama nada sem sessão ou sem contrato', async () => {
    const semSessao = renderHook(() => useBackgroundSyncTimer(null));
    await vi.advanceTimersByTimeAsync(BACKGROUND_SYNC_INTERVAL_MS);
    expect(processDataSyncQueue).not.toHaveBeenCalled();
    semSessao.unmount();

    const semContrato = renderHook(() => useBackgroundSyncTimer({ tenantid: '' }));
    await vi.advanceTimersByTimeAsync(BACKGROUND_SYNC_INTERVAL_MS);
    expect(processDataSyncQueue).not.toHaveBeenCalled();
    semContrato.unmount();
  });

  it('não sobrepõe ciclos quando o anterior ainda não respondeu', async () => {
    processDataSyncQueue.mockReturnValue(new Promise(() => { /* pedido pendurado */ }));

    const { unmount } = renderHook(() => useBackgroundSyncTimer({ tenantid: 'CICOPAL' }));

    await vi.advanceTimersByTimeAsync(BACKGROUND_SYNC_INTERVAL_MS);
    await vi.advanceTimersByTimeAsync(BACKGROUND_SYNC_INTERVAL_MS);

    expect(processDataSyncQueue).toHaveBeenCalledTimes(1);
    unmount();
  });

  it('dispara também quando a rede volta, sem esperar o minuto', async () => {
    const { unmount } = renderHook(() => useBackgroundSyncTimer({ tenantid: 'CICOPAL' }));
    await vi.advanceTimersByTimeAsync(0);
    const noArranque = processDataSyncQueue.mock.calls.length;

    window.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(0);

    expect(processDataSyncQueue).toHaveBeenCalledTimes(noArranque + 1);
    unmount();
  });

  it('escreve na loja as chaves aceites, pelo mesmo caminho do botão', async () => {
    // O cartão lê este número para a caixa verde. Antes só o botão o escrevia:
    // o envio automático aceitava linhas e o cartão ficava neutro.
    processDataSyncQueue.mockResolvedValue({ success: true, processedCount: 2 });

    const { unmount } = renderHook(() => useBackgroundSyncTimer({ tenantid: 'CICOPAL' }));
    await vi.advanceTimersByTimeAsync(0);

    expect(useSyncStore.getState().aceitesNoUltimoEnvio).toBe(2);
    unmount();
  });

  it('não mexe no número quando o ciclo não aceitou nenhuma chave', async () => {
    useSyncStore.getState().setAceitesNoUltimoEnvio(3);
    processDataSyncQueue.mockResolvedValue({ success: true, processedCount: 0 });

    const { unmount } = renderHook(() => useBackgroundSyncTimer({ tenantid: 'CICOPAL' }));
    await vi.advanceTimersByTimeAsync(0);

    // O número de um envio anterior é prova dele, não deste ciclo.
    expect(useSyncStore.getState().aceitesNoUltimoEnvio).toBe(3);
    unmount();
  });

  it('marca os pendentes já na nuvem logo no arranque, sem esperar os 60 s', async () => {
    const { unmount } = renderHook(() => useBackgroundSyncTimer({ tenantid: 'CICOPAL' }, true));

    // Sem avançar o relógio do minuto: só o instante do arranque.
    await vi.advanceTimersByTimeAsync(0);

    expect(reconciliarPendentesNaNuvem).toHaveBeenCalledTimes(1);
    expect(processDataSyncQueue).toHaveBeenCalledTimes(1);
    unmount();
  });

  it('avisa que a fila ficou vazia — o aviso de erro antigo tem de sair da barra', async () => {
    const evento = vi.fn();
    window.addEventListener(EVENTO_CICLO_SEM_PENDENTES, evento);
    const { unmount } = renderHook(() => useBackgroundSyncTimer({ tenantid: 'CICOPAL' }));

    await vi.advanceTimersByTimeAsync(0);

    expect(evento).toHaveBeenCalledTimes(1);
    unmount();
    window.removeEventListener(EVENTO_CICLO_SEM_PENDENTES, evento);
  });

  it('não avisa quando ainda há registos por enviar', async () => {
    getUnsyncedAssetsCount.mockResolvedValue(2);
    const evento = vi.fn();
    window.addEventListener(EVENTO_CICLO_SEM_PENDENTES, evento);
    const { unmount } = renderHook(() => useBackgroundSyncTimer({ tenantid: 'CICOPAL' }));

    await vi.advanceTimersByTimeAsync(0);

    expect(evento).not.toHaveBeenCalled();
    unmount();
    window.removeEventListener(EVENTO_CICLO_SEM_PENDENTES, evento);
  });

  it('corre a reconciliação ao entrar na Base Oficial, antes do ciclo seguinte', async () => {
    // Utilizador estável: só a mudança de modo pode repetir o efeito.
    const user = { tenantid: 'CICOPAL' };
    const { rerender, unmount } = renderHook(
      ({ baseOficialAtiva }: { baseOficialAtiva: boolean }) => useBackgroundSyncTimer(user, baseOficialAtiva),
      { initialProps: { baseOficialAtiva: false } }
    );

    await vi.advanceTimersByTimeAsync(0);
    const noArranque = reconciliarPendentesNaNuvem.mock.calls.length;
    expect(noArranque).toBe(1);

    // A troca para a Base Oficial não espera os 60 s do temporizador.
    rerender({ baseOficialAtiva: true });
    await vi.advanceTimersByTimeAsync(0);

    expect(reconciliarPendentesNaNuvem).toHaveBeenCalledTimes(noArranque + 1);
    unmount();
  });
});
