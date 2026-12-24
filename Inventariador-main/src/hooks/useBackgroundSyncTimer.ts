import { useEffect, useRef } from 'react';
import {
  syncService,
  photoSyncManager,
  reconciliarPendentesNaNuvem,
  getUnsyncedAssetsCount,
  getSyncQueueLength
} from '../services/syncService';
import { isSyncLockStuck } from '../services/syncQueueGuards';
import { comReciboDeSync } from '../services/syncSessionService';
import { registarAceitesDoEnvio } from '../services/aceitesDoEnvio';
import { shouldRunBackgroundSync } from '../utils/backgroundSync';
import { logger } from '../utils/logger';

/** Cadência do ciclo oculto de sincronização. */
export const BACKGROUND_SYNC_INTERVAL_MS = 60000;

/**
 * Ciclo terminou sem nada por enviar: o aviso de erro da barra já não é verdade.
 * Sem este evento o `syncError` de uma tentativa antiga ficava para sempre — a
 * barra dizia «Erro» e o selo «Envio parado» com a fila vazia.
 */
export const EVENTO_CICLO_SEM_PENDENTES = 'gbr_sync_ciclo_limpo';

export interface BackgroundSyncUser {
  tenantid?: string | null;
}

/**
 * CICLO OCULTO DE SINCRONIZAÇÃO
 * ============================================================================
 * Vive num hook (e não no corpo do `App`) para poder ser testado com
 * temporizadores falsos: a regressão que aqui se fixa não é de texto, é de
 * comportamento — com o `sessionStorage` vazio (WebView reiniciada no Android)
 * a fila tem de ser chamada na mesma.
 *
 * A filial não entra na barreira: `processDataSyncQueue` resolve a unidade com
 * `readActiveFilial()` (sessão ou `localStorage`) e audita os descartes.
 */
/**
 * `baseOficialAtiva` entra nas dependências do efeito: quando o modo passa a
 * Base Oficial, o ciclo corre na hora — o pendente que já está igual na nuvem
 * não espera os 60 s seguintes para receber o selo.
 */
export const useBackgroundSyncTimer = (
  user: BackgroundSyncUser | null | undefined,
  baseOficialAtiva = true
): void => {
  const isSyncRunningRef = useRef(false);
  const syncCycleStartedAtRef = useRef(0);

  useEffect(() => {
    const triggerBackgroundSync = async () => {
      if (!shouldRunBackgroundSync(user)) {
        return;
      }

      // Watchdog: se o ciclo anterior passou de 2 minutos, a trava ficou presa
      // (pedido sem resposta). Liberta e segue, em vez de ficar mudo para sempre.
      if (isSyncLockStuck(isSyncRunningRef.current, syncCycleStartedAtRef.current)) {
        logger.warn(
          `>>> [Background Sync Watchdog] Ciclo anterior preso há mais de 2 min — libertando a trava (iniciado em ${new Date(syncCycleStartedAtRef.current).toISOString()}).`
        );
        isSyncRunningRef.current = false;
        syncCycleStartedAtRef.current = 0;
      }

      // Se o dispositivo estiver offline ou uma sincronização já estiver ativa, aborta o ciclo
      if (!navigator.onLine || isSyncRunningRef.current) {
        return;
      }

      isSyncRunningRef.current = true;
      syncCycleStartedAtRef.current = Date.now();
      logger.info('>>> [Background Sync] Iniciando ciclo automático de atualização...');

      try {
        // 1. Processa primeiro o lote de metadados de ativos (Até 200 registros por loop).
        // A sessão F2 só grava o recibo do que este envio devolver: o envio não muda.
        const dataResult = await comReciboDeSync(user?.tenantid, () => syncService.processDataSyncQueue());

        // O número que prova o aceite vive na loja e é escrito pela mesma
        // função do botão «Enviar`. Sem isto o ciclo de fundo aceitava linhas
        // e o cartão ficava sem prova (caixa neutra).
        if (dataResult.processedCount > 0) {
          registarAceitesDoEnvio(0, dataResult);
        }

        // 2. Na sequência, processa sequencialmente as imagens pendentes da fila
        const photoResult = await photoSyncManager.processPhotoSyncQueue();

        // 3. Fecha o que já está igual na nuvem: o ativo que já tem linha na
        // tabela `assets` não espera que o operador carregue em «ENVIAR» — o
        // selo local é escrito aqui, campo a campo, sem reenviar nada.
        const reconciliacao = await reconciliarPendentesNaNuvem();

        if (dataResult.processedCount > 0 || photoResult.uploadCount > 0 || reconciliacao.marcados > 0) {
          logger.info(
            `>>> [Background Sync Completed] Dados: ${dataResult.processedCount}, Fotos: ${photoResult.uploadCount}, Já na nuvem (selo local): ${reconciliacao.marcados}`
          );
        }

        // Fila vazia no fim do ciclo: o erro guardado no `App` descreve uma
        // tentativa que já não existe. O ciclo de fundo não mostra erros, por
        // isso também tem de os retirar quando deixa de haver trabalho — senão
        // «Erro» e «Envio parado» ficavam na tela com tudo sincronizado.
        const porEnviar = (await getUnsyncedAssetsCount()) + (await getSyncQueueLength());
        if (porEnviar === 0) {
          window.dispatchEvent(new CustomEvent(EVENTO_CICLO_SEM_PENDENTES));
        }
      } catch (syncError) {
        logger.error('>>> [Background Sync Fail] Erro no agendador oculto:', syncError);
      } finally {
        // Libera a trava para o próximo ciclo de 60 segundos ou evento
        isSyncRunningRef.current = false;
        syncCycleStartedAtRef.current = 0;
      }
    };

    const syncIntervalId = setInterval(triggerBackgroundSync, BACKGROUND_SYNC_INTERVAL_MS);

    // Gatilho reativo: Dispara imediatamente se o auditor sair de uma zona de sombra e o sinal voltar
    const handleNetworkReconnection = () => {
      logger.info('>>> [Network Guard] Conexão restaurada detectada. Forçando sincronização...');
      triggerBackgroundSync();
    };

    window.addEventListener('online', handleNetworkReconnection);

    // ARRANQUE E ENTRADA NA BASE OFICIAL: o primeiro ciclo não espera pelo
    // minuto. Sem isto, abrir a app (ou ativar a Base Oficial) deixava o cartão
    // a dizer «N pendentes» até 60 s, mesmo com os registos já iguais na nuvem.
    void triggerBackgroundSync();

    // Gatilho de retomada: o Android suspende os timers da WebView em segundo
    // plano, então o ciclo de 60 s não corre com o app minimizado — e ao voltar
    // o operador esperava até um minuto sem nada subir. Com o listener, o ciclo
    // roda no instante em que o app volta ao primeiro plano.
    let appStateHandle: { remove: () => Promise<void> } | null = null;
    let disposed = false;
    const registerAppStateListener = async () => {
      try {
        const { App: CapacitorApp } = await import('@capacitor/app');
        const handle = await CapacitorApp.addListener('appStateChange', ({ isActive }) => {
          if (!isActive) return;
          logger.info('>>> [Background Sync] App voltou ao primeiro plano: disparando ciclo.');
          triggerBackgroundSync();
        });
        if (disposed) {
          void handle.remove();
        } else {
          appStateHandle = handle;
        }
      } catch (err) {
        // PWA/browser sem plugin nativo: o timer e o evento `online` continuam.
        logger.warn('>>> [Background Sync] appStateChange indisponível nesta plataforma:', err);
      }
    };
    void registerAppStateListener();

    return () => {
      disposed = true;
      clearInterval(syncIntervalId);
      window.removeEventListener('online', handleNetworkReconnection);
      if (appStateHandle) void appStateHandle.remove();
    };
  }, [user, baseOficialAtiva]);
};
