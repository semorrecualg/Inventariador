
import React, { useState, useEffect, useRef } from 'react';
import { motion } from 'motion/react';
import { 
  Cloud, 
  RefreshCw, 
  Trash2, 
  AlertCircle, 
  CheckCircle2, 
  Clock, 
  Image as ImageIcon,
  Loader2,
  MapPin,
  Wifi,
  WifiOff
} from 'lucide-react';
import BackButton from './BackButton';
import { SyncQueueItem } from '../types';
import { getPendingSyncItems, processSyncQueue, removeItemFromQueue, clearSyncQueue, getUnsyncedAssetsCount, processDataSyncQueue, reenviarLocaisEncontrados, reenviarAreasGravadas, contarAreasGravadasNoAparelho, recuperarLocaisEncontradosDoHistorico, listarAtivosForaDoReenvio, diagnosticarFiliaisPendentes, type DiagnosticoDosPendentes } from '../services/syncService';
import { comReciboDeSync } from '../services/syncSessionService';
import { feedbackDoEnvioManual, type FeedbackEnvioManual } from '../utils/resultadoEnvioManual';
import {
  feedbackDoReenvioDeLocais,
  ORDEM_DOS_MOTIVOS_FORA,
  ROTULO_DO_MOTIVO_FORA,
  type AtivoForaDoReenvio,
  type ResumoDoReenvio
} from '../utils/reenvioLocais';
import {
  confirmacaoDoReenvioDeAreas,
  feedbackDoReenvioDeAreas,
  type ConfirmacaoDoReenvioArea
} from '../utils/reenvioArea';
import {
  percentagemDaMarcacao,
  textoDaMarcacao,
  type ProgressoDaMarcacao
} from '../utils/marcacaoEmLotes';
import Modal from './Modal';

interface SyncManagerProps {
  onBack: () => void;
  onSyncSuccess?: () => void;
  isFieldMode?: boolean;
  onToggleFieldMode?: () => void;
}

const SyncManager: React.FC<SyncManagerProps> = ({ 
  onBack, 
  onSyncSuccess, 
  isFieldMode = false, 
  onToggleFieldMode 
}) => {
  const [items, setItems] = useState<SyncQueueItem[]>([]);
  const [unsyncedAssets, setUnsyncedAssets] = useState<number>(0);
  const [loading, setLoading] = useState(true);
  const [isSyncing, setIsSyncing] = useState(false);
  const [isOnline, setIsOnline] = useState(navigator.onLine);
  const [isClearModalOpen, setIsClearModalOpen] = useState(false);
  const [isReenviandoLocais, setIsReenviandoLocais] = useState(false);
  const [isReenviandoAreas, setIsReenviandoAreas] = useState(false);
  const [isContandoAreas, setIsContandoAreas] = useState(false);
  const [confirmacaoAreas, setConfirmacaoAreas] = useState<ConfirmacaoDoReenvioArea | null>(null);
  const [progressoAreas, setProgressoAreas] = useState<ProgressoDaMarcacao | null>(null);
  const [progressoLocais, setProgressoLocais] = useState<ProgressoDaMarcacao | null>(null);
  const [isRecuperandoLocais, setIsRecuperandoLocais] = useState(false);
  const [feedback, setFeedback] = useState<FeedbackEnvioManual | null>(null);
  const [painelForaAberto, setPainelForaAberto] = useState(false);
  const [foraDoReenvio, setForaDoReenvio] = useState<AtivoForaDoReenvio[]>([]);
  const [resumoFora, setResumoFora] = useState<ResumoDoReenvio | null>(null);
  const [totalFora, setTotalFora] = useState(0);
  const [carregandoFora, setCarregandoFora] = useState(false);
  const [erroFora, setErroFora] = useState<string | null>(null);
  const [diagnostico, setDiagnostico] = useState<DiagnosticoDosPendentes | null>(null);
  const [painelDiagnosticoAberto, setPainelDiagnosticoAberto] = useState(false);
  const painelForaRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    
    loadItems();

    const handleSynced = () => loadItems();
    window.addEventListener('gbr_photo_synced', handleSynced);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('gbr_photo_synced', handleSynced);
    };
  }, []);

  useEffect(() => {
    if (!painelForaAberto) return;
    const temporizador = window.setTimeout(() => {
      painelForaRef.current?.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
    }, 50);
    return () => window.clearTimeout(temporizador);
  }, [painelForaAberto]);

  const loadItems = async () => {
    setLoading(true);
    const pendingItems = await getPendingSyncItems();
    setItems(pendingItems);
    
    const unsyncedCount = await getUnsyncedAssetsCount();
    setUnsyncedAssets(unsyncedCount);

    // A sessão e as filiais dos pendentes: é isto que diz se o «0» vem da
    // grafia (sessão `010101 CICOPAL GO` e linha `010101`) ou de os registos
    // já estarem `_is_synced = 1` (nada por enviar).
    setDiagnostico(await diagnosticarFiliaisPendentes());
    
    setLoading(false);
  };

  const handleSyncNow = async () => {
    if (!isOnline || isSyncing) return;
    setIsSyncing(true);
    try {
      // Ativos primeiro (é deles que sai o resultado mostrado); depois a fila
      // de fotos e a trilha de auditoria.
      // O envio manual também deixa recibo (F2); o envio em si não muda.
      const resultado = await comReciboDeSync(null, () => processDataSyncQueue());
      await processSyncQueue();
      await loadItems();
      // A contagem lida depois é a que sobra de verdade: o botão passa a dizer
      // quantos subiram e, quando nenhum sobe, por quê.
      const restantes = await getUnsyncedAssetsCount();
      setUnsyncedAssets(restantes);
      setFeedback(feedbackDoEnvioManual(resultado, restantes));
      if (painelForaAberto) void carregarFora();
      if (onSyncSuccess) onSyncSuccess();
    } catch (error) {
      console.error('Erro ao processar sincronização:', error);
      setFeedback({
        type: 'error',
        title: 'Falha na sincronização',
        message: error instanceof Error ? error.message : String(error)
      });
    } finally {
      setIsSyncing(false);
    }
  };

  /**
   * Lê a base do aparelho e separa quem fica de fora do reenvio.
   *
   * Só leitura: nada é marcado, apagado ou enviado. Funciona em Base Local
   * (`INTERNAL`), porque lê o Dexie e não precisa de nuvem — é no aparelho que
   * estão os ativos com o local encontrado.
   */
  const carregarFora = async () => {
    setCarregandoFora(true);
    setErroFora(null);
    try {
      const lista = await listarAtivosForaDoReenvio();
      setForaDoReenvio(lista.linhas);
      setResumoFora(lista.resumo);
      setTotalFora(lista.totalFora);
      setErroFora(lista.erro ?? null);
    } catch (error) {
      console.error('Erro ao listar os ativos que ficam de fora:', error);
      setForaDoReenvio([]);
      setResumoFora(null);
      setTotalFora(0);
      setErroFora(error instanceof Error ? error.message : String(error));
    } finally {
      setCarregandoFora(false);
    }
  };

  const handleVerFora = async () => {
    if (painelForaAberto) {
      setPainelForaAberto(false);
      return;
    }
    setPainelForaAberto(true);
    await carregarFora();
  };

  /**
   * Sobe de uma vez o «local onde foi encontrado» que já está neste aparelho.
   * Os ativos sincronizados antes da coluna `local_master` existir nunca
   * voltariam a subir sozinhos, porque a fila só leva `_is_synced = 0`.
   */
  const handleReenviarLocais = async () => {
    if (!isOnline || isSyncing || isReenviandoLocais) return;
    setIsReenviandoLocais(true);
    try {
      // A marcação corre em lotes pequenos: cada lote actualiza a barra.
      const resultado = await reenviarLocaisEncontrados(setProgressoLocais);
      await loadItems();
      setFeedback(feedbackDoReenvioDeLocais(resultado));
      if (painelForaAberto) void carregarFora();
      if (onSyncSuccess) onSyncSuccess();
    } catch (error) {
      console.error('Erro ao reenviar os locais encontrados:', error);
      setFeedback({
        type: 'error',
        title: 'Falha no reenvio dos locais',
        message: error instanceof Error ? error.message : String(error)
      });
    } finally {
      setIsReenviandoLocais(false);
      setProgressoLocais(null);
    }
  };

  /**
   * Lê quantos ativos entram no reenvio da área e pede confirmação.
   *
   * Só leitura: nada é marcado nem enviado. O número aparece no diálogo antes
   * de a acção tocar em milhares de ativos ao mesmo tempo.
   */
  const handlePedirReenvioAreas = async () => {
    if (!isOnline || isSyncing || isReenviandoAreas || isContandoAreas) return;
    setIsContandoAreas(true);
    try {
      const contagem = await contarAreasGravadasNoAparelho();
      if (contagem.erro) {
        setFeedback({ type: 'warning', title: 'Sem sessão', message: contagem.erro });
        return;
      }
      const confirmacao = confirmacaoDoReenvioDeAreas(contagem.resumo);
      if (contagem.resumo.entra === 0) {
        // Sem alvos não há nada a confirmar: o aviso diz logo porquê.
        setFeedback({ type: 'warning', title: confirmacao.title, message: confirmacao.message });
        return;
      }
      setConfirmacaoAreas(confirmacao);
    } catch (error) {
      console.error('Erro ao contar os ativos com área:', error);
      setFeedback({
        type: 'error',
        title: 'Falha ao contar os ativos',
        message: error instanceof Error ? error.message : String(error)
      });
    } finally {
      setIsContandoAreas(false);
    }
  };

  /**
   * Sobe de uma vez a área do inventário que já está neste aparelho.
   * Os ativos sincronizados antes da coluna `area_id` existir nunca voltariam a
   * subir sozinhos, porque a fila só leva `_is_synced = 0`.
   */
  const handleReenviarAreas = async () => {
    if (!isOnline || isSyncing || isReenviandoAreas) return;
    setConfirmacaoAreas(null);
    setIsReenviandoAreas(true);
    try {
      // A marcação corre em lotes pequenos: cada lote actualiza a barra.
      const resultado = await reenviarAreasGravadas(setProgressoAreas);
      await loadItems();
      setFeedback(feedbackDoReenvioDeAreas(resultado));
      if (painelForaAberto) void carregarFora();
      if (onSyncSuccess) onSyncSuccess();
    } catch (error) {
      console.error('Erro ao reenviar a área gravada:', error);
      setFeedback({
        type: 'error',
        title: 'Falha no reenvio da área',
        message: error instanceof Error ? error.message : String(error)
      });
    } finally {
      setIsReenviandoAreas(false);
      setProgressoAreas(null);
    }
  };

  /**
   * Devolve o «local onde foi encontrado» aos ativos que o perderam, lendo a
   * trilha de auditoria que ficou neste aparelho. Não envia nada para a nuvem.
   */
  const handleRecuperarLocais = async () => {
    if (isRecuperandoLocais) return;
    setIsRecuperandoLocais(true);
    try {
      const resultado = await recuperarLocaisEncontradosDoHistorico();
      await loadItems();
      if (resultado.erro) {
        setFeedback({ type: 'warning', title: 'Nada a recuperar', message: resultado.erro });
      } else if (resultado.recuperados === 0) {
        setFeedback({
          type: 'warning',
          title: 'Nenhum local a devolver',
          message:
            `Os ativos deste contrato já têm local (${resultado.comLocal}) ou nunca ` +
            `passaram pela trilha com um local (${resultado.semProva}).`
        });
      } else {
        setFeedback({
          type: 'success',
          title: 'Local encontrado recuperado',
          message:
            `${resultado.recuperados} ativo(s) voltaram a ter o local encontrado. ` +
            `Já tinham local: ${resultado.comLocal}. Sem prova na trilha: ${resultado.semProva} ` +
            `(só esses se refazem a contar do zero).`
        });
      }
      if (painelForaAberto) void carregarFora();
      if (onSyncSuccess) onSyncSuccess();
    } catch (error) {
      console.error('Erro ao recuperar o local encontrado:', error);
      setFeedback({
        type: 'error',
        title: 'Falha na recuperação',
        message: error instanceof Error ? error.message : String(error)
      });
    } finally {
      setIsRecuperandoLocais(false);
    }
  };

  const handleRemoveItem = async (id: string) => {
    await removeItemFromQueue(id);
    await loadItems();
  };

  const handleClearAll = async () => {
    await clearSyncQueue();
    await loadItems();
    setIsClearModalOpen(false);
    if (onSyncSuccess) onSyncSuccess();
  };

  const formatTime = (timestamp: number) => {
    return new Date(timestamp).toLocaleString('pt-BR');
  };

  return (
    <div className="flex flex-col h-[100dvh] bg-bg-main animate-fadeIn overflow-hidden">
      <Modal 
        isOpen={isClearModalOpen}
        onClose={() => setIsClearModalOpen(false)}
        onConfirm={handleClearAll}
        title="Limpar Fila"
        message="Deseja realmente limpar toda a fila de sincronização? As fotos não enviadas serão perdidas permanentemente."
        type="confirm"
        confirmText="Limpar Tudo"
        cancelText="Cancelar"
      />
      <Modal
        isOpen={!!confirmacaoAreas}
        onClose={() => setConfirmacaoAreas(null)}
        onConfirm={handleReenviarAreas}
        title={confirmacaoAreas?.title || ''}
        message={confirmacaoAreas?.message}
        type="confirm"
        confirmText={confirmacaoAreas?.confirmText || 'Reenviar'}
        cancelText="Cancelar"
      />
      <Modal
        isOpen={!!feedback}
        onClose={() => setFeedback(null)}
        title={feedback?.title || ''}
        message={feedback?.message || ''}
        type={feedback?.type || 'info'}
      />
      {/* Header */}
      <div className="pt-12 pb-4 px-4 bg-surface border-b border-border flex items-center justify-between shadow-sm z-20">
        <div className="flex items-center space-x-3">
          <BackButton onClick={onBack} />
        </div>
        <div className="flex items-center space-x-2">
          {isOnline ? (
            <div className="flex items-center space-x-1 bg-emerald-50 text-emerald-600 px-2 py-1 rounded-full border border-emerald-100">
              <Wifi size={10} />
              <span className="text-[8px] font-bold uppercase tracking-widest">Online</span>
            </div>
          ) : (
            <div className="flex items-center space-x-1 bg-rose-50 text-rose-600 px-2 py-1 rounded-full border border-rose-100">
              <WifiOff size={10} />
              <span className="text-[8px] font-bold uppercase tracking-widest">Offline</span>
            </div>
          )}
          <div className="w-10 h-10 bg-accent-soft border border-accent/10 rounded-xl flex items-center justify-center text-accent shadow-sm">
            <Cloud size={20} />
          </div>
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto no-scrollbar">
      {/* Stats & Actions */}
      <div className="p-4 bg-surface border-b border-border space-y-4">
        {/* Field Mode Toggle */}
        <div className="bg-bg-main p-4 rounded-2xl border border-border flex items-center justify-between">
          <div className="flex items-center space-x-3">
            <div className={`w-10 h-10 rounded-xl flex items-center justify-center border ${isFieldMode ? 'bg-rose-50 border-rose-100 text-rose-600' : 'bg-emerald-50 border-emerald-100 text-emerald-600'}`}>
              {isFieldMode ? <WifiOff size={20} /> : <Wifi size={20} />}
            </div>
            <div>
              <p className="text-[10px] font-bold text-ink uppercase tracking-tight">Modo de Campo (Offline)</p>
              <p className="text-[8px] font-bold text-ink-muted uppercase tracking-widest">
                {isFieldMode ? 'Suspensão de Sincronismo Ativa' : 'Sincronismo Automático Ativo'}
              </p>
            </div>
          </div>
          <button 
            onClick={onToggleFieldMode}
            className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus:outline-none ${isFieldMode ? 'bg-rose-500' : 'bg-emerald-500'}`}
          >
            <span
              className={`inline-block h-4 w-4 transform rounded-full bg-surface transition-transform ${isFieldMode ? 'translate-x-6' : 'translate-x-1'}`}
            />
          </button>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div className="bg-bg-main p-4 rounded-2xl border border-border">
            <p className="text-[8px] font-bold text-ink-muted uppercase tracking-widest mb-1">Fotos na Fila</p>
            <p className="text-2xl font-bold text-ink">{items.length}</p>
          </div>
          <div className="bg-bg-main p-4 rounded-2xl border border-border">
            <p className="text-[8px] font-bold text-ink-muted uppercase tracking-widest mb-1">Ativos Pendentes</p>
            <p className="text-2xl font-bold text-ink">{unsyncedAssets}</p>
          </div>
        </div>

        <div className="space-y-1">
          <button
            id="sync-diagnostico-btn"
            type="button"
            onClick={() => setPainelDiagnosticoAberto((aberto) => !aberto)}
            aria-expanded={painelDiagnosticoAberto}
            className="w-full py-2 bg-transparent border border-dashed border-border text-ink-muted rounded-xl font-bold uppercase tracking-widest text-[9px] flex items-center justify-center gap-2 active:scale-95 transition-all"
          >
            <AlertCircle size={12} />
            <span>{painelDiagnosticoAberto ? 'Ocultar diagnóstico' : 'Diagnóstico do contador'}</span>
          </button>

          {painelDiagnosticoAberto && (
            <div id="sync-diagnostico" className="bg-bg-main border border-border rounded-2xl p-3 space-y-2">
              {!diagnostico ? (
                <p className="py-2 text-center text-[9px] font-bold text-ink-muted uppercase tracking-widest">
                  A ler a base do aparelho…
                </p>
              ) : (
                <>
                  {diagnostico.erro && (
                    <p className="p-2 bg-amber-50 border border-amber-100 rounded-lg text-[8px] font-bold text-amber-900 uppercase tracking-widest leading-relaxed">
                      {diagnostico.erro}
                    </p>
                  )}
                  <div className="flex flex-wrap gap-1.5">
                    <span className="px-2 py-1 bg-surface border border-border rounded-full text-[8px] font-bold text-ink-muted uppercase tracking-widest">
                      Contrato: {diagnostico.sessao?.tenantid || '---'}
                    </span>
                    <span className="px-2 py-1 bg-surface border border-border rounded-full text-[8px] font-bold text-ink-muted uppercase tracking-widest">
                      Filial da sessão: {diagnostico.sessao?.filial || '---'}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    <span className="px-2 py-1 bg-surface border border-border rounded-full text-[8px] font-bold text-ink-muted uppercase tracking-widest">
                      A enviar: {diagnostico.pendentes}
                    </span>
                    <span className="px-2 py-1 bg-emerald-50 border border-emerald-100 rounded-full text-[8px] font-bold text-emerald-800 uppercase tracking-widest">
                      Casam com a sessão: {diagnostico.casamComSessao}
                    </span>
                    <span className="px-2 py-1 bg-amber-50 border border-amber-100 rounded-full text-[8px] font-bold text-amber-800 uppercase tracking-widest">
                      Fora da sessão: {diagnostico.foraDaSessao}
                    </span>
                    <span className="px-2 py-1 bg-surface border border-border rounded-full text-[8px] font-bold text-ink-muted uppercase tracking-widest">
                      Já sincronizados: {diagnostico.jaSincronizados}
                    </span>
                  </div>
                  {diagnostico.filiais.length > 0 && (
                    <div className="space-y-1">
                      <p className="text-[8px] font-bold text-ink-muted uppercase tracking-widest">
                        Filiais que ainda têm ativos por enviar:
                      </p>
                      {diagnostico.filiais.map((linha) => (
                        <div
                          key={`${linha.tenantid}-${linha.filial}`}
                          className="flex items-center justify-between gap-2 bg-surface border border-border rounded-lg p-2"
                        >
                          <span className="break-all text-[8px] font-bold text-ink uppercase tracking-tight">
                            {linha.tenantid} · {linha.filial}
                          </span>
                          <span className="flex shrink-0 items-center gap-1.5">
                            <span className="text-[8px] font-bold text-ink-muted uppercase">{linha.total}</span>
                            <span
                              className={`px-1.5 py-0.5 rounded text-[7px] font-bold uppercase tracking-widest border ${
                                linha.casaTenant && linha.casaFilial
                                  ? 'bg-emerald-50 border-emerald-100 text-emerald-800'
                                  : 'bg-amber-50 border-amber-100 text-amber-800'
                              }`}
                            >
                              {linha.casaTenant && linha.casaFilial ? 'Casa' : 'Não casa'}
                            </span>
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                  <p className="text-[8px] font-bold text-ink-muted uppercase tracking-widest leading-relaxed">
                    Só leitura. Se «A enviar» for 0 e «Já sincronizados» não, os ativos já subiram
                    (`_is_synced = 1`); se houver «Fora da sessão», a filial do ativo não é a da sessão.
                  </p>
                </>
              )}
            </div>
          )}
        </div>

        <div className="flex gap-2">
          <button 
            onClick={handleSyncNow}
            disabled={!isOnline || (items.length === 0 && unsyncedAssets === 0) || isSyncing}
            className="flex-1 py-4 bg-accent text-white rounded-2xl font-bold uppercase tracking-widest shadow-lg shadow-accent/20 active:scale-95 transition-all disabled:opacity-30 flex items-center justify-center space-x-2"
          >
            {isSyncing ? <Loader2 size={16} className="animate-spin" /> : <RefreshCw size={16} />}
            <span>Sincronizar Agora</span>
          </button>
          <button 
            onClick={() => setIsClearModalOpen(true)}
            disabled={items.length === 0 || isSyncing}
            className="w-14 h-14 bg-surface border border-border text-rose-500 rounded-2xl flex items-center justify-center active:scale-95 transition-all disabled:opacity-30"
          >
            <Trash2 size={20} />
          </button>
        </div>

        <div className="space-y-1">
          <button
            onClick={handleReenviarLocais}
            disabled={!isOnline || isSyncing || isReenviandoLocais}
            className="w-full py-3 bg-surface border border-border text-ink rounded-2xl font-bold uppercase tracking-widest text-[10px] flex items-center justify-center gap-2 active:scale-95 transition-all disabled:opacity-30"
          >
            {isReenviandoLocais ? <Loader2 size={14} className="animate-spin" /> : <MapPin size={14} />}
            <span>Reenviar Locais Encontrados</span>
          </button>
          <p className="text-[8px] font-bold text-ink-muted uppercase tracking-widest leading-relaxed">
            Sobe o «local onde foi encontrado» que já está neste aparelho (só o contrato e a filial da sessão).
          </p>
          {progressoLocais && (
            <div className="pt-1 space-y-1" role="status" aria-live="polite">
              <div className="h-1.5 w-full rounded-full bg-accent-soft overflow-hidden">
                <div
                  className="h-full bg-emerald-500 transition-all"
                  style={{ width: `${percentagemDaMarcacao(progressoLocais)}%` }}
                />
              </div>
              <p className="text-[8px] font-bold text-ink-muted uppercase tracking-widest leading-relaxed">
                {textoDaMarcacao(progressoLocais)}
              </p>
            </div>
          )}
        </div>

        <div className="space-y-1">
          <button
            id="sync-reenviar-areas-btn"
            type="button"
            onClick={handlePedirReenvioAreas}
            disabled={!isOnline || isSyncing || isReenviandoAreas || isContandoAreas}
            className="w-full py-3 bg-surface border border-border text-ink rounded-2xl font-bold uppercase tracking-widest text-[10px] flex items-center justify-center gap-2 active:scale-95 transition-all disabled:opacity-30"
          >
            {isReenviandoAreas || isContandoAreas ? <Loader2 size={14} className="animate-spin" /> : <MapPin size={14} />}
            <span>Reenviar Áreas Gravadas</span>
          </button>
          <p className="text-[8px] font-bold text-ink-muted uppercase tracking-widest leading-relaxed">
            Conta os ativos com área gravada neste aparelho (só o contrato e a filial da sessão) e
            pede confirmação antes de enviar. Usar uma vez, depois de a coluna da área existir na nuvem.
          </p>
          {progressoAreas && (
            <div className="pt-1 space-y-1" role="status" aria-live="polite">
              <div className="h-1.5 w-full rounded-full bg-accent-soft overflow-hidden">
                <div
                  className="h-full bg-emerald-500 transition-all"
                  style={{ width: `${percentagemDaMarcacao(progressoAreas)}%` }}
                />
              </div>
              <p className="text-[8px] font-bold text-ink-muted uppercase tracking-widest leading-relaxed">
                {textoDaMarcacao(progressoAreas)}
              </p>
            </div>
          )}
        </div>

        <div className="space-y-1">
          <button
            id="sync-recuperar-locais-btn"
            type="button"
            onClick={handleRecuperarLocais}
            disabled={isRecuperandoLocais}
            className="w-full py-3 bg-bg-main border border-border text-ink rounded-2xl font-bold uppercase tracking-widest text-[10px] flex items-center justify-center gap-2 active:scale-95 transition-all disabled:opacity-30"
          >
            {isRecuperandoLocais ? <Loader2 size={14} className="animate-spin" /> : <MapPin size={14} />}
            <span>Recuperar local do histórico</span>
          </button>
          <p className="text-[8px] font-bold text-ink-muted uppercase tracking-widest leading-relaxed">
            Devolve o «local onde foi encontrado» aos ativos que ficaram sem ele, lendo a trilha
            de auditoria deste aparelho. Não envia nada, não apaga nada e não toca em quem já tem local.
          </p>
        </div>

        <div className="space-y-1">
          <button
            id="sync-ver-fora-btn"
            type="button"
            onClick={handleVerFora}
            aria-expanded={painelForaAberto}
            className="w-full py-3 bg-bg-main border border-border text-ink rounded-2xl font-bold uppercase tracking-widest text-[10px] flex items-center justify-center gap-2 active:scale-95 transition-all"
          >
            <AlertCircle size={14} />
            <span>{painelForaAberto ? 'Ocultar ativos que ficam de fora' : 'Ver ativos que ficam de fora'}</span>
          </button>
          <p className="text-[8px] font-bold text-ink-muted uppercase tracking-widest leading-relaxed">
            Lê a base deste aparelho (funciona em Base Local) e mostra a chave e o motivo de cada ativo que o reenvio não leva.
          </p>

          {painelForaAberto && (
            <div ref={painelForaRef} id="sync-ativos-fora" className="bg-bg-main border border-border rounded-2xl p-3 space-y-3">
              {carregandoFora ? (
                <div className="flex items-center justify-center gap-2 py-4 text-ink-muted">
                  <Loader2 size={14} className="animate-spin" />
                  <span className="text-[9px] font-bold uppercase tracking-widest">Lendo a base do aparelho…</span>
                </div>
              ) : (
                <>
                  {erroFora && (
                    <p className="p-2 bg-amber-50 border border-amber-100 rounded-lg text-[8px] font-bold text-amber-900 uppercase tracking-widest leading-relaxed">
                      {erroFora}
                    </p>
                  )}
                  {resumoFora && (
                    <div className="flex flex-wrap gap-1.5">
                      {ORDEM_DOS_MOTIVOS_FORA.map((motivo) => (
                        <span
                          key={motivo}
                          className="px-2 py-1 bg-surface border border-border rounded-full text-[8px] font-bold text-ink-muted uppercase tracking-widest"
                        >
                          {ROTULO_DO_MOTIVO_FORA[motivo]}: {resumoFora[motivo] ?? 0}
                        </span>
                      ))}
                    </div>
                  )}
                  {foraDoReenvio.length === 0 ? (
                    <p className="py-2 text-center text-[9px] font-bold text-emerald-700 uppercase tracking-widest">
                      Nenhum ativo fica de fora com a sessão atual.
                    </p>
                  ) : (
                    <>
                      <p className="text-[8px] font-bold text-ink-muted uppercase tracking-widest">
                        {totalFora > foraDoReenvio.length
                          ? `Mostrando ${foraDoReenvio.length} de ${totalFora} ativos fora do reenvio.`
                          : `${foraDoReenvio.length} ativo(s) fora do reenvio.`}
                      </p>
                      <div className="space-y-2 max-h-72 overflow-y-auto no-scrollbar">
                        {foraDoReenvio.map((item, indice) => (
                          <div
                            key={`${item.chave}-${item.motivo}-${indice}`}
                            className="bg-surface border border-border rounded-xl p-2.5 space-y-1"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="break-all text-[9px] font-bold text-ink uppercase tracking-tight">
                                {item.chave || '(sem chave)'}
                              </span>
                              <span className="shrink-0 px-1.5 py-0.5 bg-amber-50 border border-amber-100 rounded text-[7px] font-bold text-amber-800 uppercase tracking-widest">
                                {item.motivo}
                              </span>
                            </div>
                            <p className="text-[8px] font-bold text-ink-muted uppercase tracking-widest">
                              {ROTULO_DO_MOTIVO_FORA[item.motivo]}
                            </p>
                            <p className="break-all text-[8px] font-bold text-ink-muted uppercase tracking-widest">
                              Local encontrado: {item.localMaster || '---'}
                            </p>
                          </div>
                        ))}
                      </div>
                    </>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Queue List */}
      <div className="p-4 space-y-3 pb-24">
        {loading ? (
          <div className="flex flex-col items-center justify-center py-20 space-y-4">
            <Loader2 className="w-10 h-10 animate-spin text-ink-muted" />
            <p className="text-[10px] font-bold uppercase tracking-widest text-ink-muted">Lendo fila local...</p>
          </div>
        ) : items.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 space-y-4 opacity-40">
            <CheckCircle2 className="w-16 h-16 text-emerald-500" />
            <p className="text-[10px] font-bold uppercase tracking-widest">Tudo sincronizado!</p>
            <p className="text-[8px] text-center max-w-[200px] uppercase tracking-widest leading-relaxed">Não há fotos pendentes de envio para a nuvem.</p>
          </div>
        ) : (
          items.map((item) => (
            <motion.div 
              key={item.id}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              className="bg-surface border border-border rounded-2xl p-4 shadow-sm space-y-3"
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center space-x-3">
                  <div className="w-10 h-10 bg-bg-main rounded-xl flex items-center justify-center text-ink-muted border border-border">
                    <ImageIcon size={20} />
                  </div>
                  <div>
                    <h3 className="text-[10px] font-bold text-ink uppercase tracking-tight">Ativo: {item.assetId}</h3>
                    <div className="flex items-center space-x-2 mt-0.5">
                      <Clock size={8} className="text-ink-muted" />
                      <span className="text-[8px] font-bold text-ink-muted uppercase">{formatTime(item.timestamp)}</span>
                    </div>
                  </div>
                </div>
                <button 
                  onClick={() => handleRemoveItem(item.id)}
                  className="p-2 text-rose-500 hover:bg-rose-50 rounded-lg transition-colors"
                >
                  <Trash2 size={14} />
                </button>
              </div>

              <div className="flex items-center justify-between pt-2 border-t border-border">
                <div className="flex items-center space-x-2">
                  {item.attempts > 0 ? (
                    <div className="flex items-center space-x-1 text-rose-500">
                      <AlertCircle size={10} />
                      <span className="text-[8px] font-bold uppercase tracking-widest">Falhou ({item.attempts}x)</span>
                    </div>
                  ) : (
                    <div className="flex items-center space-x-1 text-amber-500">
                      <Clock size={10} />
                      <span className="text-[8px] font-bold uppercase tracking-widest">Aguardando</span>
                    </div>
                  )}
                </div>
                <span className="text-[8px] font-bold text-ink-muted uppercase tracking-widest">ID: {item.id.split('-')[0]}</span>
              </div>

              {item.error && (
                <div className="p-2 bg-rose-50 border border-rose-100 rounded-lg">
                  <p className="text-[7px] font-bold text-rose-900 uppercase tracking-widest leading-tight">
                    ERRO: {item.error}
                  </p>
                </div>
              )}
            </motion.div>
          ))
        )}
      </div>
      </div>

      {/* Info Footer */}
      <div className="p-4 bg-surface border-t border-border space-y-3">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-full bg-amber-50 flex items-center justify-center text-amber-600 shrink-0">
            <AlertCircle className="w-4 h-4" />
          </div>
          <p className="text-[9px] text-ink-muted leading-tight uppercase font-bold tracking-tighter">
            Fotos capturadas em modo offline são armazenadas localmente e enviadas automaticamente quando a conexão é restaurada.
          </p>
        </div>

        {localStorage.getItem('app_database_mode') === 'SUPABASE' && (
          <div className="p-3 bg-blue-50 border border-blue-100 rounded-xl flex items-center gap-3">
            <div className="w-8 h-8 rounded-full bg-blue-100 flex items-center justify-center text-blue-600 shrink-0">
              <Cloud className="w-4 h-4" />
            </div>
            <div className="flex-1">
              <p className="text-[9px] text-blue-900 leading-tight uppercase font-bold tracking-tight">
                🛡️ Modo Nuvem Ativo (Princípio da Redundância)
              </p>
              <p className="text-[8px] text-blue-700/70 leading-tight uppercase font-medium mt-0.5">
                Recomendamos backups locais (.Cloud) por segurança adicional dos dados.
              </p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default SyncManager;
