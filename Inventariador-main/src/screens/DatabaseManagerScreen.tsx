import React, { useState, useEffect, useRef, useCallback } from 'react';
import { db, sqliteService } from '../services/sqliteService';
import { listarSessoesDeSync } from '../services/syncSessionService';
import type { DexieSessaoDeSync } from '../services/syncSessionSchema';
import { relatorioValorZero, resumoDoRelatorio } from '../services/valorAquisicaoZeroRelatorio';
import { baixarCsvValorZero } from '../utils/valorAquisicaoZero';
import { showRecoveryToast as originalShowRecoveryToast } from '../services/NavigationGuardService';
import { AppScreen, Asset } from '../types';
import { DatabaseLoaderService } from '../services/DatabaseLoaderService';
import {
  buildWebDirectoryTrail,
  captureDirectoryTrail,
  clearDirectoryTrail,
  getDirectoryTrail,
  saveDirectoryTrail,
  type DirectoryTrail
} from '../services/directoryTrailService';
import { Capacitor } from '@capacitor/core';
import { FilePicker } from '@capawesome/capacitor-file-picker';
import { saveSnapshotToWorkspace, saveVirtualSnapshot, readVirtualSnapshot, clearVirtualSnapshot, substituirBaseLocalPorArray } from '../services/localDbService';
import { syncAssetsToCloudAndMark, isInternalMode, logAuditEvent, countCloudAssets, getDatabaseMode, isOnlineDatabaseMode, estadoDaSessaoNuvem, estabelecerSessaoNuvem, SessaoNuvemAusenteError, marcarSessaoDeEnvioEmMassa, encerrarSessaoDeEnvioEmMassa, garantirSessaoDoAparelho, inscreverAparelho, estadoDoAparelho } from '../services/supabaseService';
import {
  CODIGO_INSCRICAO_TAMANHO,
  codigoDeInscricaoValido,
  descreverAparelho,
  mensagemDeErroInscricao,
  normalizarCodigoInscricao,
  precisaDeCodigo,
  type AparelhoInscrito,
  type EstadoAparelho
} from '../utils/aparelhoSincronismo';
import { contarAuditoriaPendente, contarAuditoriaDeLado, contarAuditoriaNuvem, devolverEventosDeLado, motivoDoBloqueioDaFila, type ContagemAuditoriaNuvem } from '../services/auditoriaNuvem';
import { isAdminUser } from '../utils/authUtils';
import { descreverErroNuvem } from '../utils/erroNuvem';
import { CloudPushPolicyError } from '../utils/cloudPushGuard';
import { motivoDoBloqueioDoEnvioEmMassa } from '../utils/entradaNuvemEnvio';
import { previewAssetDuplicateCleanup, formatDedupReport } from '../services/assetDedupService';
import { previewExactCopyCleanup, cleanExactAssetCopies, restoreExactCopyCleanup, latestExactCopyBackup, formatExactCopyReport, type ExactCopyReport, type ExactCopyBackupInfo } from '../services/assetMirrorCleanupService';
import { downloadRecnoReportCsv, formatRecnoReport, reportRecnoCollisions, type RecnoReport } from '../services/recnoGuardService';
import { exportVerifiedSecurityPackage } from '../services/securityExportService';
import { SecurityPackageRestore, type SecurityPackageRestoredInfo } from '../components/SecurityPackageRestore';
import { ScanDiagnosticsPanel } from '../components/ScanDiagnosticsPanel';
import { OrigemHistoricoDiagnostico } from '../components/OrigemHistoricoDiagnostico';
import { resetLocalBaseForFreshLoad } from '../services/localBaseReset';
import { adotarGeracaoAtualDaNuvem } from '../services/supabaseService';
import { logger } from '../utils/logger';
import { APP_VERSION } from '../utils/appVersion';
import { collectPerfSummary, formatPerfBaseline, PERF_METRICS, readPerfBaseline, savePerfBaseline, type PerfBaseline, type PerfMetricName, type PerfSummary } from '../utils/perfMetrics';
import { redactDiagnosticText } from '../utils/diagnosticRedaction';
import { SRE_PROTOCOL_LINE, CLOUD_STATE_LABEL, formatBasesLine, type CloudBaseCount } from '../utils/sreProtocol';
import { Database, Trash2, ArrowLeft, Terminal, AlertTriangle, FileSpreadsheet, UploadCloud, FolderOpen, Download, Copy, Check, Maximize2, Minimize2, RefreshCw, ShieldCheck, Smartphone, KeyRound } from 'lucide-react';
import { VOLTAR_SEM_HISTORICO } from '../utils/routingUtils';
import { diagnosticarFilaEnvio, relatorioPendentes } from '../services/syncService';
import type { DiagnosticoFilaFormatado } from '../utils/filaEnvioDiagnostico';
import { baixarCsvPendentes } from '../utils/pendentesRelatorio';

export async function processAndInjectSpreadsheetData(file: File, onProgress: (p: number) => void): Promise<any[]> { // eslint-disable-line @typescript-eslint/no-explicit-any
  const data = await DatabaseLoaderService.extrairDadosDaPlanilha(file);
  if (!data || data.length === 0) {
    throw new Error("Planilha vazia ou inválida.");
  }
  // Mesma filial das outras vias de carga: com a coluna 'filial' vazia, usa a
  // unidade do operador (contexto já gravado pelo login/seleção) em vez de
  // 'FILIAL_DEFAULT'. Sem isso, a mesma planilha gerava chaves diferentes
  // conforme a via que a importava.
  const unidadeAtual = typeof window !== 'undefined'
    ? sessionStorage.getItem('filial') || sessionStorage.getItem('selectedUnit') || ''
    : '';
  await DatabaseLoaderService.injetarDadosEmLotes(data, onProgress, unidadeAtual || undefined);
  return data;
}

/** Rótulos das métricas de F0 no cartão do Gestor. */
const PERF_LABELS: Record<PerfMetricName, string> = {
  boot: 'Boot',
  'pull.full': 'Pull completo',
  'pull.delta': 'Delta',
  push: 'Push',
  save: 'Save'
};

/** `p50 / p95 ms · n` ou “sem amostra”. */
const fmtPerf = (summary?: PerfSummary): string =>
  summary && summary.samples > 0 && summary.p50 !== null
    ? `${summary.p50} / ${summary.p95} ms · n=${summary.samples}`
    : 'sem amostra';

interface DatabaseManagerScreenProps {
  onBack?: () => void;
  /**
   * Avisa o App que a BASE LOCAL acabou de receber dados (carga de planilha ou
   * restauração de backup). O App usa isso para operar na base local — sem
   * isso a Unidade Operacional lê a nuvem e mostra "nenhum dado importado"
   * mesmo com milhares de ativos carregados neste dispositivo.
   */
  onLocalBaseLoaded?: (info: { count: number; tenantids: string[] }) => void;
  /**
   * Abre o GESTOR DE SINCRONIZAÇÃO — o mesmo ecrã do cartão flutuante
   * («N por enviar» → Detalhes) e do «SINCRONIZAÇÃO DELTA» do Dashboard.
   *
   * Em Base Local esta é a porta que faltava: o hub não tem entrada própria
   * (a topologia do PAINEL DE CONTROLE está congelada) e o cartão flutuante
   * desaparece quando não há nada por enviar — sem isto o painel «Ativos que
   * ficam de fora» não se alcançava no telemóvel.
   */
  onOpenSyncManager?: () => void;
}

export const DatabaseManagerScreen: React.FC<DatabaseManagerScreenProps> = ({ onBack, onLocalBaseLoaded, onOpenSyncManager }) => {
  const [isUploading, setIsUploading] = useState<boolean>(false);
  const [isPurging, setIsPurging] = useState<boolean>(false);
  /** Caminho do último pacote gravado no telefone (export nativo). */
  const [ultimoPacoteExportado, setUltimoPacoteExportado] = useState<string>('');
  /**
   * TRILHA DE DIRETÓRIO: pasta física escolhida pelo operador (a pasta onde
   * ele navegou para escolher a planilha). É o endereço de todo o I/O do app
   * no telemóvel — gravação do pacote, espelhos e backups.
   */
  const [trail, setTrail] = useState<DirectoryTrail | null>(() => getDirectoryTrail());
  const [progress, setProgress] = useState<number>(0);
  const [showModal, setShowModal] = useState<boolean>(false);
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const [showErrorModal, _setShowErrorModal] = useState<boolean>(false);
  const setShowErrorModal = (show: boolean) => {
    if (window.self !== window.top) return; // PROIBIDO DISPARAR MODAL DE ERRO DE BACKUP FÍSICO NO IFRAME
    _setShowErrorModal(show);
    if (typeof window.setShowErrorModal === 'function') {
      window.setShowErrorModal(show);
    }
  };

  const showRecoveryToast = (message: string, type: string = 'blue') => {
    if (window.self !== window.top) return; // PROIBIDO DISPARAR MODAL DE ERRO DE BACKUP FÍSICO NO IFRAME
    originalShowRecoveryToast(message, type);
  };
  const [assetCount, setAssetCount] = useState<number>(0);
  // Placar do protocolo SRE: total lido AGORA na Nuvem (só leitura).
  const [cloudBase, setCloudBase] = useState<CloudBaseCount>({ state: 'loading', count: null });
  // Contra-prova física: cada espelho é contado em separado, para o painel poder
  // explicar uma diferença em vez de a esconder num único número.
  const [mirrors, setMirrors] = useState<{ local_assets: number; ativos: number }>({ local_assets: 0, ativos: 0 });
  // F0: resumo das amostras locais (boot/delta/push) + último retrato registrado.
  const [perfSummaries, setPerfSummaries] = useState<Partial<Record<PerfMetricName, PerfSummary>>>({});
  const [baseline, setBaseline] = useState<PerfBaseline | null>(() => readPerfBaseline());
  // Espelho virtual (sandbox/iframe): é o que a Unidade Operacional lê quando o
  // banco local está vazio. Só é lido quando o banco está vazio (diagnóstico).
  const [virtualCount, setVirtualCount] = useState<number>(0);
  const [logCount, setLogCount] = useState<number>(0);
  // F2: eventos da trilha que ainda não foram confirmados pela nuvem.
  const [pendingAuditCount, setPendingAuditCount] = useState<number>(0);
  // F2: eventos postos de lado depois do máximo de tentativas (não voltam sós).
  const [auditPausedCount, setAuditPausedCount] = useState<number>(0);
  // F2: motivo carimbado na fila (o que a nuvem recusou no último envio).
  const [auditQueueReason, setAuditQueueReason] = useState<string | null>(null);
  // F2: retrato da trilha do contrato na nuvem (contra-prova do «por subir»).
  const [cloudAudit, setCloudAudit] = useState<ContagemAuditoriaNuvem>({
    estado: 'off',
    tenantid: null,
    total: null
  });
  // F2: recibo da sincronização (última sessão e as anteriores dentro da retenção).
  const [sessoesDeSync, setSessoesDeSync] = useState<DexieSessaoDeSync[]>([]);
  const [consoleLogs, setConsoleLogs] = useState<string[]>([]);
  const [isLogExpanded, setIsLogExpanded] = useState<boolean>(false);
  const [logCopied, setLogCopied] = useState<boolean>(false);

  const copyConsoleLogs = async () => {
    try {
      // O log vai para o chat/ticket: sai com a mesma redação do pacote de
      // diagnóstico (e-mails, tenantids, credenciais/URLs mascarados).
      const text = [SRE_PROTOCOL_LINE, formatBasesLine(assetCount, cloudBase), ...consoleLogs].join('\n');
      await navigator.clipboard.writeText(redactDiagnosticText(text));
      setLogCopied(true);
      setTimeout(() => setLogCopied(false), 2000);
    } catch (err) {
      logger.warn('[SRE] Falha ao copiar o log do monitor:', err);
    }
  };

  const exportDiagnosticPackage = async () => {
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;

    let swState: unknown = { supported: false };
    try {
      if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
        const sw = navigator.serviceWorker;
        const regs = await sw.getRegistrations();
        swState = {
          supported: true,
          controller: sw.controller ? { scriptURL: sw.controller.scriptURL, state: sw.controller.state } : null,
          registrations: regs.map((r) => ({
            scope: r.scope,
            active: r.active ? { scriptURL: r.active.scriptURL, state: r.active.state } : null,
            waiting: r.waiting ? { scriptURL: r.waiting.scriptURL, state: r.waiting.state } : null,
            installing: r.installing ? { scriptURL: r.installing.scriptURL, state: r.installing.state } : null,
          })),
        };
      } else {
        swState = { supported: false, reason: 'Service Worker indisponível neste ambiente' };
      }
    } catch (err) {
      swState = { supported: true, error: err instanceof Error ? err.message : String(err) };
    }

    const currentBaseline = baseline ?? readPerfBaseline();
    const summaries = collectPerfSummary();
    const metricsLines = PERF_METRICS.map((name) => {
      const sum = summaries[name] ?? perfSummaries[name];
      return `- ${name}: ${fmtPerf(sum)}`;
    });

    const lines: string[] = [
      SRE_PROTOCOL_LINE,
      `- Bases: ${formatBasesLine(assetCount, cloudBase)}`,
      '',
      '# Pacote de Diagnóstico — SRE Diagnostics Monitor',
      '',
      `- Gerado em: ${now.toISOString()}`,
      `- Versão da app: ${APP_VERSION}`,
      `- Build: mode=${import.meta.env.MODE} prod=${String(import.meta.env.PROD)} dev=${String(import.meta.env.DEV)}`,
      `- User-Agent: ${typeof navigator !== 'undefined' ? navigator.userAgent : 'indisponível'}`,
      '- Redação: e-mails, tenantids/contratos, UUIDs, hashes longos e credenciais (URL/parâmetros) mascarados',
      '',
      '## Espelhos (contagens)',
      '',
      `- local_assets: ${mirrors.local_assets}`,
      `- ativos: ${mirrors.ativos}`,
      `- assets: removida do schema na v10 (A.3a.4)`,
      `- Espelho virtual (sandbox): ${virtualCount}`,
      `- Ativos exibidos no painel: ${assetCount}`,
      `- Base na Nuvem (Supabase, lida agora): ${cloudBase.count ?? '—'} (${CLOUD_STATE_LABEL[cloudBase.state]})`,
      `- Registros de auditoria: ${logCount}`,
      '',
      '## Resumos F0 (amostras locais)',
      '',
      ...metricsLines,
      '',
      '## Baseline F0',
      '',
      '```json',
      currentBaseline ? formatPerfBaseline(currentBaseline) : JSON.stringify({ status: 'sem baseline registrada' }, null, 2),
      '```',
      '',
      '## Service Worker',
      '',
      '```json',
      JSON.stringify(swState, null, 2),
      '```',
      '',
      '## Log do monitor',
      '',
      '```text',
      consoleLogs.length > 0 ? consoleLogs.join('\n') : '(sem entradas)',
      '```',
      '',
    ];

    // O pacote circula fora do aparelho: sai sempre redigido (formas e
    // contagens preservadas, identidade e credenciais mascaradas).
    const content = redactDiagnosticText(lines.join('\n'));
    try {
      const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `diagnostico-sre-${stamp}.md`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      addLog('[SRE] Pacote de diagnóstico exportado (.md, redigido para partilha).');
    } catch (err) {
      logger.warn('[SRE] Falha ao exportar pacote de diagnóstico:', err);
      addLog(`[SRE] Falha ao exportar pacote de diagnóstico: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const fileInputRef = useRef<HTMLInputElement>(null);
  const backupInputRef = useRef<HTMLInputElement>(null);

  const addLog = useCallback((msg: string) => {
    const time = new Date().toLocaleTimeString('pt-BR');
    setConsoleLogs(prev => [...prev, `>> [${time}] ${msg}`].slice(-15));
  }, []);

  /**
   * F7 — pacote de backup exportável: snapshot de todas as tabelas Dexie com
   * contagem + checksum por tabela e hash do pacote inteiro. O ficheiro sai
   * depois de verificado; o restauro recusa qualquer pacote cujo hash não
   * confira (`restoreSecurityExport`), por isso o mesmo cálculo é o portão.
   *
   * Montagem, portão e descarga vivem em `exportVerifiedSecurityPackage`, que a
   * Gestão e Manutenção também usa: o mesmo pacote nos dois caminhos de backup.
   */
  const handleSecurityPackageExport = async () => {
    try {
      addLog('[F7] Montando pacote de backup verificado...');
      const result = await exportVerifiedSecurityPackage();
      if (!result.ok) {
        addLog(`[F7] Pacote recusado: ${result.problems.join('; ')}`);
        showRecoveryToast('✗ PACOTE DE BACKUP NÃO VERIFICADO.', 'red');
        return;
      }
      addLog(`[F7] Pacote verificado: ${result.total} registros, schema v${result.manifest.schemaVersion}, SHA-256 ${result.manifest.packageChecksum.slice(0, 16)}…`);
      if (result.savedFile?.saved) {
        const caminho = result.savedFile.path || result.savedFile.uri || 'Documentos/GBR_KARDEK_DATA';
        setUltimoPacoteExportado(caminho);
        addLog(`[F7] Pacote gravado no telefone: ${caminho}`);
        showRecoveryToast(`✓ PACOTE EXPORTADO EM ${caminho}`, 'blue');
      } else if (result.savedFile) {
        setUltimoPacoteExportado('');
        addLog('[F7] Pacote verificado, mas nenhuma pasta do telefone aceitou a gravação.');
        showRecoveryToast('✗ PACOTE VERIFICADO, MAS NÃO FOI GRAVADO NO TELEMÓVEL.', 'red');
      } else {
        showRecoveryToast('✓ PACOTE DE BACKUP VERIFICADO EXPORTADO (.json/.dat).', 'blue');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      addLog(`[F7] Falha ao exportar o pacote: ${msg}`);
      logger.warn('[F7] Falha ao exportar o pacote de backup:', err);
    }
  };

  const handleBackupButtonClick = (e: React.MouseEvent) => {
    e.preventDefault();
    if (backupInputRef.current) {
      addLog("[SRE_BACKUP] Acionando importação de backup físico síncrono...");
      backupInputRef.current.click();
    }
  };

  const handleBackupFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const restoreTenants = (rows: unknown[]) => [...new Set(rows
      .map((r) => String((r as { tenantid?: unknown })?.tenantid ?? '').trim().toUpperCase())
      .filter(Boolean))];

    addLog(`[SRE_BACKUP] Arquivo de backup selecionado: ${file.name}`);
    setIsUploading(true);
    setProgress(10);

    const reader = new FileReader();
    reader.onload = async (event) => {
      try {
        const text = event.target?.result as string;
        const parsed = JSON.parse(text);
        if (!Array.isArray(parsed)) {
          throw new Error("Formato do arquivo de backup inválido. Esperado um array de ativos.");
        }

        setProgress(40);
        addLog(`[SRE_BACKUP] ${parsed.length} ativos lidos do backup. Gravando no banco físico do dispositivo...`);

        // Guarda anti-esvaziamento: um backup com `[]` não substitui a base
        // (a transação limpa as tabelas antes de gravar).
        await substituirBaseLocalPorArray(parsed);

        sessionStorage.setItem('gbr_physical_folder_name', 'GBR_Inventario_Virtual');
        localStorage.setItem('gbr_physical_link_active', 'true');

        // Snapshot virtual espelhado de forma resiliente: localStorage primeiro,
        // IndexedDB (localforage) como fallback quando a quota de ~5MB estoura.
        // O banco físico (Dexie) já foi restaurado — a falha do espelho não pode
        // invalidar a reconexão.
        const snapshotMirrored = await saveVirtualSnapshot(parsed);
        if (!snapshotMirrored) {
          addLog("[SRE_BACKUP] Ressalva: espelho do snapshot virtual falhou (quota excedida). Banco físico restaurado com sucesso.");
        }

        setProgress(100);
        setIsUploading(false);
        addLog("[SRE_BACKUP] Restauração e sincronização do backup concluídas com sucesso.");
        showRecoveryToast("✓ BACKUP FISICO RECONECTADO COM SUCESSO.", "blue");
        loadStats();
        // O backup restaurou a BASE LOCAL: o App precisa operar nela.
        onLocalBaseLoaded?.({ count: parsed.length, tenantids: restoreTenants(parsed) });
      } catch (err: any) { // eslint-disable-line @typescript-eslint/no-explicit-any
        setIsUploading(false);
        addLog(`[SRE_BACKUP ERROR] Falha ao reconectar backup: ${err.message || String(err)}`);
        showRecoveryToast("❌ ERRO AO RECONECTAR BACKUP FÍSICO.", "red");
      }
    };
    reader.onerror = () => {
      setIsUploading(false);
      addLog("[SRE_BACKUP ERROR] Falha na leitura do arquivo de backup.");
      showRecoveryToast("❌ ERRO NA LEITURA DO ARQUIVO.", "red");
    };
    reader.readAsText(file);
  };

  const [activePathName, setActivePathName] = useState<string>(() => {
    const isIframe = typeof window !== 'undefined' && window.self !== window.top;
    const sessionFolder = typeof sessionStorage !== 'undefined' ? sessionStorage.getItem('gbr_physical_folder_name') : null;
    if (isIframe) {
      return sessionFolder ? `iFrame Sandbox / ${sessionFolder}` : "iFrame Sandbox / GBR_Inventario_Virtual";
    }
    return getDirectoryTrail()?.path || sessionFolder || "NENHUM DIRETÓRIO VINCULADO";
  });

  const [isMirroring, setIsMirroring] = useState<boolean>(false);
  const [mirrorProgress, setMirrorProgress] = useState<number>(0);
  // Guarda de envio: explica na tela por que a base com cópias não sobe.
  const [cloudPushBlock, setCloudPushBlock] = useState<string[]>([]);
  const [isAdmin, setIsAdmin] = useState<boolean>(false);
  // SRE ISOLAMENTO: tenant ativo do usuário logado — as estatísticas do Gestor
  // são escopadas a ele (nunca à contagem global, que poderia expor dados de
  // outro contrato, ex.: CICOPAL para um MASTER de CLIENTETESTE).
  const [activeTenantid, setActiveTenantid] = useState<string>('');
  // Modal de entrada na nuvem para o envio em massa da base local: o operador
  // dá a credencial do Supabase só neste momento (acção explícita), sem trocar
  // de modo e sem contacto com a nuvem fora deste instante.
  const [cloudLogin, setCloudLogin] = useState<{ email: string; password: string; error: string | null } | null>(null);
  /** Sessão própria do aparelho (envio automático sem senha). */
  const [aparelho, setAparelho] = useState<{ estado: EstadoAparelho; aparelho: AparelhoInscrito | null } | null>(null);
  const [codigoInscricao, setCodigoInscricao] = useState<string>('');
  const [etiquetaAparelho, setEtiquetaAparelho] = useState<string>('');
  const [isInscrevendo, setIsInscrevendo] = useState<boolean>(false);
  const [erroInscricao, setErroInscricao] = useState<string | null>(null);
  const [isOpeningCloudSession, setIsOpeningCloudSession] = useState<boolean>(false);

  useEffect(() => {
    try {
      const userStr = sessionStorage.getItem('app_current_user') || localStorage.getItem('user');
      if (userStr) {
        const parsed = JSON.parse(userStr);
        setIsAdmin(isAdminUser(parsed));
        setActiveTenantid(String(parsed?.tenantid || '').trim().toUpperCase());
      }
    } catch { /* ignore */ }
  }, []);

  /** Protocolo SRE: lê o total da Nuvem (só leitura) para o placar da tela. */
  const loadCloudCount = useCallback(async () => {
    if (isInternalMode) {
      setCloudBase({ state: 'internal', count: null, message: 'Supabase não configurado neste ambiente.' });
      return;
    }
    // BASE LOCAL é hermética (decisão F1): mesma regra do contador da trilha.
    // Antes, o placar pedia a contagem ao Supabase sempre que o build tinha
    // credenciais e, num aparelho em BASE LOCAL, pintava «ERRO NA LEITURA» com
    // o corpo vazio do servidor — ao lado do contador da trilha a dizer «nuvem
    // não consultada (BASE LOCAL)».
    // BASE LOCAL e blindagem física não falam com a nuvem: sem esta guarda o
    // placar ficava eternamente em «CONSULTANDO» (a chamada pendurava sem rede
    // ou sem nuvem) enquanto o resto da tela dizia BASE LOCAL.
    const blindado = typeof localStorage !== 'undefined' && localStorage.getItem('is_system_locked') === 'true';
    if (!isOnlineDatabaseMode(getDatabaseMode()) || blindado) {
      setCloudBase({
        state: 'local',
        count: null,
        message: blindado
          ? 'Blindagem física ativa — a Nuvem não é consultada.'
          : 'BASE LOCAL — a Nuvem não é consultada.'
      });
      addLog(
        `[SRE_BASES] ${blindado ? 'Blindagem física ativa' : 'BASE LOCAL'}: nenhuma chamada à Nuvem foi feita.`
      );
      return;
    }
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setCloudBase({ state: 'offline', count: null, message: 'Aparelho sem conexão.' });
      return;
    }
    setCloudBase(prev => ({ state: 'loading', count: prev.count }));
    try {
      const count = await countCloudAssets(activeTenantid || null);
      setCloudBase({ state: 'online', count });
      addLog(`[SRE_BASES] Nuvem (Supabase) do contrato ${activeTenantid || 'GLOBAL'}: ${count} registo(s) na tabela assets (leitura online).`);
    } catch (err) {
      const errMsg = descreverErroNuvem(err);
      // Sem token o pedido chega como `anon` e o PostgREST responde 42501: não é
      // erro da tabela, é este aparelho que não tem sessão. O placar diz isso e
      // não manda o operador abrir `assets` a `anon` (ver docs/SESSAO-ANON-42501).
      const semSessao = err instanceof SessaoNuvemAusenteError;
      setCloudBase({ state: semSessao ? 'sem-sessao' : 'error', count: null, message: errMsg });
      addLog(`[SRE_BASES] Falha ao ler a base da Nuvem (nada foi alterado): ${errMsg}`);
    }
  }, [activeTenantid, addLog]);

  /** Abre o pedido de credencial da nuvem, com o e-mail do operador já preenchido. */
  const abrirEntradaNaNuvem = (error: string | null = null) => {
    let email = '';
    try {
      const userStr = sessionStorage.getItem('app_current_user') || localStorage.getItem('user');
      if (userStr) email = String(JSON.parse(userStr)?.email || '').trim();
    } catch { /* ignore */ }
    setCloudLogin({ email, password: '', error });
  };

  const executarEspelhamentoEmMassa = async () => {
    try {
      setIsMirroring(true);
      setMirrorProgress(1);
      setCloudPushBlock([]);
      addLog(`[SRE_CLOUD] Iniciando espelhamento em massa da base local para a Nuvem (Supabase)...`);

      const ativos = await db.ativos.toArray();
      if (!ativos || ativos.length === 0) {
        addLog(`[SRE_CLOUD] Aviso: Nenhum ativo local para espelhar.`);
        return;
      }

      // SRE ISOLAMENTO: o espelhamento é escopado pelo tenant ATIVO do usuário
      // logado. O cache local pode conter dados de OUTROS contratos (ex.:
      // CICOPAL de sessão anterior) — um MASTER jamais pode enviá-los.
      // Sem tenant ativo (dono/global), espelha a base completa.
      const baseDoContrato = activeTenantid
        ? ativos.filter((a) => String(a.tenantid || '').trim().toUpperCase() === activeTenantid)
        : ativos;

      if (baseDoContrato.length === 0) {
        addLog(`[SRE_CLOUD] Nenhum ativo do contrato ${activeTenantid || 'global'} para espelhar. Nada enviado.`);
        return;
      }

      // ENVIO DELTA (Base Oficial): sobe só o que mudou neste aparelho
      // (`_is_synced = 0`), não a base inteira. Um operador com 12.088 ativos e
      // 30 alterações enviava 12.088 linhas a cada toque. A excepção é a
      // primeira semente: com a nuvem vazia para o contrato, a base tem de
      // subir toda — senão a nuvem fica sem base nenhuma.
      let baseParaEspelhar = baseDoContrato;
      const modoOficial = isOnlineDatabaseMode(getDatabaseMode());
      if (modoOficial) {
        const estaPendente = (a: { _is_synced?: unknown }) => Number(a._is_synced) !== 1;
        const pendentes = baseDoContrato.filter(estaPendente);
        if (pendentes.length === 0) {
          addLog(`[SRE_CLOUD] Nada a enviar: os ${baseDoContrato.length} ativos do contrato ${activeTenantid || 'global'} já estão sincronizados neste aparelho.`);
          return;
        }
        let nuvemVazia = false;
        try {
          nuvemVazia = (await countCloudAssets(activeTenantid || null)) === 0;
        } catch (err) {
          // Sem leitura da nuvem decide-se pelo lado seguro: só o delta.
          logger.warn('[SRE_CLOUD] Contagem da nuvem indisponível; o envio fica no delta:', err);
        }
        baseParaEspelhar = nuvemVazia ? baseDoContrato : pendentes;
        addLog(
          nuvemVazia
            ? `[SRE_CLOUD] Nuvem vazia para o contrato: envio inicial da base inteira (${baseParaEspelhar.length}).`
            : `[SRE_CLOUD] Envio delta: ${baseParaEspelhar.length} alterado(s) de ${baseDoContrato.length} ativos do contrato.`
        );
      }

      // REGRA DE CONTRATO (tenant 100% da base): os tenantids vêm EXCLUSIVAMENTE
      // da própria base carregada (zero valor fixo / zero fallback hard-coded).
      const tenantsDaBase = Array.from(
        new Set(
          baseParaEspelhar
            .map((a) => (a.tenantid || '').trim().toUpperCase())
            .filter((t) => t && t !== 'UNDEFINED' && t !== 'NULL')
        )
      );
      addLog(`[SRE_CLOUD] Contratos detectados na base: ${tenantsDaBase.length ? tenantsDaBase.join(' | ') : '(nenhum — Global)'}`);
      addLog(`[SRE_CLOUD] Enviando ${baseParaEspelhar.length} ativos do contrato ${activeTenantid || 'global'} em lotes de 500 (4 lotes em paralelo)...`);

      // Variante que MARCA o local: `syncAssetsToCloud` sobe as linhas mas não
      // escrevia `_is_synced = 1` neste aparelho. O espelhamento dizia «12088
      // ativos sincronizados» e o cartão continuava a contar milhares de
      // pendentes (o contador lê exatamente esse selo).
      const syncedIds = await syncAssetsToCloudAndMark(
        baseParaEspelhar as unknown as Asset[],
        tenantsDaBase.length > 0 ? tenantsDaBase : undefined,
        (processed, total) => {
          const pct = total > 0 ? Math.round((processed / total) * 100) : 100;
          setMirrorProgress(Math.min(pct, 100));
        }
      );

      setMirrorProgress(100);
      addLog(`[SRE_CLOUD] Espelhamento concluído: ${syncedIds.length} ativos sincronizados na Nuvem (Supabase).`);
      addLog(`[SRE_CLOUD] ${syncedIds.length} ativos marcados como sincronizados neste aparelho (o cartão de pendentes passa a zero).`);
      // O placar LOCAL × SUPABASE tem de refletir o que acabou de subir.
      void loadCloudCount();
    } catch (err: unknown) {
      if (err instanceof CloudPushPolicyError) {
        // A guarda vive no serviço (`syncAssetsToCloud`), não aqui: este ecrã só
        // apresenta as linhas do mesmo erro, para não haver duas regras.
        setCloudPushBlock(err.lines);
        err.lines.forEach((line) => addLog(`[SRE_CLOUD] ${line}`));
      } else if (err instanceof SessaoNuvemAusenteError) {
        const errMsg = err instanceof Error ? err.message : String(err);
        addLog(`[SRE_CLOUD] Erro no espelhamento em massa: ${errMsg}`);
        // A sessão da nuvem não existe: pede a credencial agora, sem trocar de
        // modo. O operador entra e o envio segue de onde parou.
        abrirEntradaNaNuvem(errMsg);
      } else {
        const errMsg = descreverErroNuvem(err);
        addLog(`[SRE_CLOUD] Erro no espelhamento em massa: ${errMsg}`);
        console.error("[SRE_CLOUD] Erro no espelhamento em massa:", err);
      }
    } finally {
      setIsMirroring(false);
      setMirrorProgress(0);
    }
  };

  // Portão de entrada do envio em massa: decide, sem tocar na nuvem, se é
  // preciso pedir a credencial da nuvem ao operador (BASE LOCAL hermética).
  const enviarBaseParaNuvem = async () => {
    if (isMirroring) return;

    const estadoSessao = isInternalMode ? 'indeterminado' : await estadoDaSessaoNuvem();
    const motivo = motivoDoBloqueioDoEnvioEmMassa({
      isInternalMode,
      online: typeof navigator !== 'undefined' ? navigator.onLine : true,
      estadoSessao
    });

    if (motivo === 'sem-credenciais') {
      addLog('[SRE_CLOUD] BASE LOCAL: a nuvem não foi consultada (nada foi lido nem alterado).');
      addLog('[SRE_CLOUD] Supabase não configurado neste ambiente — envio em massa indisponível.');
      return;
    }
    if (motivo === 'offline') {
      addLog('[SRE_CLOUD] Aparelho sem conexão — envio em massa adiado.');
      return;
    }
    if (motivo === 'sem-sessao') {
      addLog('[SRE_CLOUD] Sem sessão da nuvem — a pedir a credencial ao operador.');
      abrirEntradaNaNuvem();
      return;
    }

    await executarEspelhamentoEmMassa();
  };

  const confirmarEntradaNaNuvem = async () => {
    if (!cloudLogin) return;
    const email = cloudLogin.email.trim();
    const password = cloudLogin.password;
    if (!email || !password) {
      setCloudLogin({ ...cloudLogin, error: 'E-mail e senha da nuvem são obrigatórios.' });
      return;
    }
    setIsOpeningCloudSession(true);
    const sessaoJaAberta = (await estadoDaSessaoNuvem()) === 'autenticada';
    // A sessão é aberta no cliente partilhado: sem esta marca o App recebia
    // SIGNED_IN e podia reprocessar login/modo/pull. No fim, a sessão aberta
    // aqui é encerrada para a BASE LOCAL voltar a estar hermética.
    marcarSessaoDeEnvioEmMassa(true);
    try {
      const ok = await estabelecerSessaoNuvem(email, password);
      if (!ok) {
        setCloudLogin({ ...cloudLogin, error: 'Credencial da nuvem recusada — verifique e-mail e senha.' });
        return;
      }
      setCloudLogin(null);
      addLog('[SRE_CLOUD] Sessão da nuvem aberta — a enviar a base.');
      await executarEspelhamentoEmMassa();
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      setCloudLogin({ ...cloudLogin, error: errMsg });
    } finally {
      // BASE OFICIAL: a sessão aberta aqui FICA ABERTA. Encerrá-la no fim do
      // envio era o que voltava a deixar o aparelho sem token: o ciclo oculto
      // de 60 s não conseguia enviar nada e o operador tinha de escrever
      // e-mail e senha outra vez em cada envio. Em BASE LOCAL a sessão
      // continua a ser temporária (a base é hermética por desenho).
      const manterSessao = sessaoJaAberta || isOnlineDatabaseMode(getDatabaseMode());
      if (manterSessao) {
        marcarSessaoDeEnvioEmMassa(false);
        addLog('[SRE_CLOUD] Sessão mantida: o ciclo automático segue a enviar sem novo login.');
      } else {
        await encerrarSessaoDeEnvioEmMassa();
      }
      setIsOpeningCloudSession(false);
    }
  };

  /**
   * CARTÃO DO APARELHO — a sessão que alimenta o envio automático.
   *
   * Abre a sessão anónima do aparelho (se ainda não existir), lê a inscrição
   * em `sync_devices` e mostra o contrato. Em Base Local nada é aberto: a base
   * continua hermética.
   */
  const carregarAparelho = useCallback(async () => {
    if (isInternalMode || !isOnlineDatabaseMode(getDatabaseMode())) {
      setAparelho({ estado: 'indisponivel', aparelho: null });
      return;
    }
    try {
      await garantirSessaoDoAparelho();
      const dados = await estadoDoAparelho();
      setAparelho({ estado: dados.estado, aparelho: dados.aparelho });
    } catch (err) {
      logger.warn('[SRE_APARELHO] Estado do aparelho indisponível:', err);
      setAparelho({ estado: 'indisponivel', aparelho: null });
    }
  }, []);

  useEffect(() => {
    void carregarAparelho();
  }, [carregarAparelho]);

  /** Inscreve o telemóvel no contrato do código. Uma vez por aparelho. */
  const inscreverAparelhoNoContrato = async () => {
    const codigo = normalizarCodigoInscricao(codigoInscricao);
    if (!codigoDeInscricaoValido(codigo)) {
      setErroInscricao(`Escreva o código de ${CODIGO_INSCRICAO_TAMANHO} caracteres.`);
      return;
    }
    setIsInscrevendo(true);
    setErroInscricao(null);
    try {
      await garantirSessaoDoAparelho();
      const linha = await inscreverAparelho(codigo, etiquetaAparelho.trim() || undefined);
      setAparelho({ estado: 'inscrito', aparelho: linha });
      setCodigoInscricao('');
      addLog(
        `[SRE_APARELHO] Aparelho inscrito em ${linha.tenantid} · ${linha.filial}. O envio automático usa esta sessão, sem senha.`
      );
      void loadCloudCount();
    } catch (err) {
      const mensagem = mensagemDeErroInscricao(err);
      setErroInscricao(mensagem);
      addLog(`[SRE_APARELHO] ${mensagem}`);
    } finally {
      setIsInscrevendo(false);
    }
  };

  const loadStats = useCallback(async () => {
    try {
      // SRE ISOLAMENTO: com tenant ativo, conta apenas os ativos DO contrato.
      let tid = activeTenantid;
      if (!tid) {
        // Fallback: lê o tenant direto da sessão (cobre a primeira execução no
        // boot, antes do estado do tenant ser resolvido).
        try {
          const userStr = sessionStorage.getItem('app_current_user') || localStorage.getItem('user');
          if (userStr) tid = String(JSON.parse(userStr)?.tenantid || '').trim().toUpperCase();
        } catch { /* ignore */ }
      }
      // Contagem contra os DOIS espelhos vivos (local_assets · ativos), com a
      // mesma regra do resto do app (maior espelho). `assets` saiu na v10.
      const counts = await sqliteService.countAssetMirrors(tid || null);
      setMirrors({ local_assets: counts.local_assets, ativos: counts.ativos });
      setPerfSummaries(collectPerfSummary());
      const aCount = counts.total;

      // Banco local vazio: verifica o espelho virtual (iframe sandbox) — é dele
      // que a Unidade Operacional tira o número quando não há linhas em disco.
      let vCount = 0;
      if (aCount === 0) {
        try {
          const virtualData = await readVirtualSnapshot();
          vCount = Array.isArray(virtualData) ? virtualData.length : 0;
        } catch { vCount = 0; }
      }
      setVirtualCount(vCount);
      setAssetCount(aCount);
      const lCount = await db.audit_logs.count();
      setLogCount(lCount);
      setPendingAuditCount(await contarAuditoriaPendente());
      setAuditPausedCount(await contarAuditoriaDeLado());
      setAuditQueueReason(await motivoDoBloqueioDaFila());
      setSessoesDeSync(await listarSessoesDeSync());
      // Contador remoto por contrato: só leitura, e nunca em BASE LOCAL.
      const remoto = await contarAuditoriaNuvem(tid || activeTenantid || null);
      setCloudAudit(remoto);
      if (remoto.estado === 'erro') {
        addLog(`[SRE_AUDITORIA] Trilha na nuvem não contada (nada foi alterado): ${remoto.message || 'erro desconhecido'}`);
      }
      if (vCount > 0) {
        addLog(`[SRE_STATS] Banco local vazio, mas existe espelho virtual com ${vCount} ativos (origem do número mostrado na Unidade Operacional).`);
      } else {
        addLog(`[SRE_STATS] Espelhos: local_assets=${counts.local_assets} · ativos=${counts.ativos}.`);
      }
    } catch (err: any) { // eslint-disable-line @typescript-eslint/no-explicit-any
      console.error("[SRE STATS ERR]", err);
    }
  }, [activeTenantid, addLog]);

  /**
   * F7 (2/2) — o pacote restaurado é a BASE LOCAL deste aparelho: o App tem de
   * operar nela e os espelhos/estatísticas do Gestor têm de refletir o restauro.
   * Os tenantids saem da própria base restaurada (nunca de valor fixo).
   */
  const handleSecurityPackageRestored = useCallback(({ manifest, result }: SecurityPackageRestoredInfo) => {
    const total = Object.values(result.restored).reduce((sum, count) => sum + count, 0);
    const registos = manifest.tables.assets?.records
      ?? manifest.tables.local_assets?.records
      ?? manifest.tables.ativos?.records
      ?? [];
    const tenantids = [...new Set(registos
      .map((r) => String((r as { tenantid?: unknown })?.tenantid ?? '').trim().toUpperCase())
      .filter(Boolean))];
    addLog(
      `[F7] Pacote restaurado: ${total} registos em ${Object.keys(result.restored).length} tabela(s), schema v${manifest.schemaVersion}` +
      `${result.skipped.length > 0 ? `, ${result.skipped.length} tabela(s) pulada(s): ${result.skipped.join(', ')}` : ''}.`
    );
    showRecoveryToast('✓ PACOTE DE BACKUP RESTAURADO COM HASH VERIFICADO.', 'blue');
    void loadStats();
    onLocalBaseLoaded?.({ count: registos.length || total, tenantids });
  }, [addLog, loadStats, onLocalBaseLoaded]);

  /**
   * Prepara o dispositivo para uma nova carga depois de a nuvem ser reiniciada:
   * limpa o inventário local, o espelho virtual, os endereços, a trilha e a
   * fila da âncora. Sem isto, o aparelho reenvia as chaves antigas e o reset da
   * nuvem não serve.
   */
  const handlePrepareFreshLoad = useCallback(async () => {
    const confirmado = window.confirm(
      'PREPARAR NOVA CARGA\n\n' +
      'Isto apaga a base local (ativos, espelhos, endereços e auditoria), o espelho virtual\n' +
      'e a fila de âncoras por subir.\n\n' +
      'Use DEPOIS de reiniciar a base da nuvem e ANTES de carregar a planilha.\n' +
      'Recarregue o app depois para o ecrã refletir a base vazia. Continuar?'
    );
    if (!confirmado) return;

    setIsPurging(true);
    try {
      const result = await resetLocalBaseForFreshLoad();
      addLog(
        `[SRE_RESET] Base local limpa (${result.clearedAssets} ativo(s)) · fila da âncora ${
          result.clearedPendingAnchors ? 'removida' : 'já estava vazia'
        }.`
      );
      showRecoveryToast('🧹 PRONTO PARA NOVA CARGA: base local e fila da âncora limpas.', 'blue');
      await loadStats();
    } catch (error) {
      const errMsg = error instanceof Error ? error.message : String(error);
      addLog(`[SRE ERROR] Falha ao preparar a nova carga: ${errMsg}`);
      showRecoveryToast('❌ NÃO FOI POSSÍVEL LIMPAR A BASE LOCAL.', 'red');
    } finally {
      setIsPurging(false);
    }
  }, [addLog, loadStats]);

  /**
   * Restauro de um pacote da geração CORRENTE: o pacote não leva selo, por isso
   * o envio fica bloqueado até o aparelho adotar a geração atual. Exige
   * confirmação explícita e não apaga nada.
   */
  const handleAdoptCurrentGeneration = useCallback(async () => {
    const confirmado = window.confirm(
      'ADOTAR GERAÇÃO ATUAL\n\n' +
      'Isto assume que a base local pertence à geração atual da nuvem e libera o envio.\n' +
      'Use SÓ depois de restaurar um pacote que pertence a esta base. Nada é apagado.\n\n' +
      'Se a base local é de um reset anterior, o caminho certo é «Preparar Nova Carga». Continuar?'
    );
    if (!confirmado) return;

    setIsPurging(true);
    try {
      const result = await adotarGeracaoAtualDaNuvem();
      if (!result.adopted) {
        addLog(`[SRE_RESET] Geração atual não adotada: ${result.reason}`);
        showRecoveryToast('❌ NÃO FOI POSSÍVEL ADOTAR A GERAÇÃO DA NUVEM.', 'red');
        return;
      }
      addLog(
        `[SRE_RESET] Geração ${result.generation.seq} adotada explicitamente (restauro de pacote); ` +
        'a base local foi mantida e o envio está liberado.'
      );
      showRecoveryToast(`✓ GERAÇÃO ${result.generation.seq} ADOTADA: o envio volta a estar liberado.`, 'blue');
    } catch (error) {
      const errMsg = error instanceof Error ? error.message : String(error);
      addLog(`[SRE ERROR] Falha ao adotar a geração da nuvem: ${errMsg}`);
      showRecoveryToast('❌ NÃO FOI POSSÍVEL ADOTAR A GERAÇÃO DA NUVEM.', 'red');
    } finally {
      setIsPurging(false);
    }
  }, [addLog]);

  /** F0: grava no aparelho o retrato da linha de base (espelhos + p50/p95). */
  const registrarLinhaDeBase = useCallback(async () => {
    try {
      // Garante a contagem exata mesmo antes do boot ter migrado o casing.
      await sqliteService.migrateLegacyTenantids();
      const counts = await sqliteService.countAssetMirrors(activeTenantid || null);
      const saved = savePerfBaseline({ tenantid: activeTenantid || null, mirrors: counts });
      setBaseline(saved);
      setPerfSummaries(saved.metrics);
      addLog(
        `[F0] Linha de base registrada: local_assets=${counts.local_assets} · ativos=${counts.ativos} · ` +
        `boot=${fmtPerf(saved.metrics.boot)} · pull.full=${fmtPerf(saved.metrics['pull.full'])} · ` +
        `pull.delta=${fmtPerf(saved.metrics['pull.delta'])} · push=${fmtPerf(saved.metrics.push)}`
      );
    } catch (err) {
      addLog(`[F0] Falha ao registrar linha de base: ${err instanceof Error ? err.message : String(err)}`);
    }
  }, [activeTenantid, addLog]);

  /** F0: copia o snapshot registrado (JSON) para colar no chat/issue. */
  const copiarLinhaDeBase = useCallback(async () => {
    const current = baseline ?? readPerfBaseline();
    if (!current) {
      addLog('[F0] Nenhuma linha de base para copiar — clique em Registrar.');
      return;
    }
    // O snapshot vai para o chat/issue: sai com a mesma redação do pacote de
    // diagnóstico (tenantid, e-mails, credenciais/URLs), sem deixar de ser JSON.
    const text = redactDiagnosticText(formatPerfBaseline(current));
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const area = document.createElement('textarea');
        area.value = text;
        document.body.appendChild(area);
        area.select();
        document.execCommand('copy');
        document.body.removeChild(area);
      }
      addLog('[F0] Snapshot copiado (JSON, redigido). Cole no chat para preencher §6.2.1.');
    } catch (err) {
      addLog(`[F0] Falha ao copiar snapshot: ${err instanceof Error ? err.message : String(err)}`);
    }
  }, [baseline, addLog]);

  /** F0: baixa o snapshot registrado como arquivo JSON. */
  const exportarLinhaDeBase = useCallback(() => {
    const current = baseline ?? readPerfBaseline();
    if (!current) {
      addLog('[F0] Nenhuma linha de base para exportar — clique em Registrar.');
      return;
    }
    try {
      const snapshot = redactDiagnosticText(formatPerfBaseline(current));
      const blob = new Blob([snapshot], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `linha-de-base-f0-${current.at.slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      addLog('[F0] Snapshot exportado em JSON (redigido).');
    } catch (err) {
      addLog(`[F0] Falha ao exportar snapshot: ${err instanceof Error ? err.message : String(err)}`);
    }
  }, [baseline, addLog]);

  // Recalcula as estatísticas no boot E quando o tenant ativo é detectado:
  // loadStats muda de identidade junto com activeTenantid, então um único
  // efeito cobre os dois casos sem diretiva de supressão.
  useEffect(() => {
    loadStats();
  }, [loadStats]);

  // Placar do protocolo SRE: lê a Nuvem no boot e sempre que o contrato ativo
  // (escopo da contagem) muda. Só leitura — nunca envia nem apaga.
  useEffect(() => {
    void loadCloudCount();
  }, [loadCloudCount]);

  // ── Limpeza de cópias repetidas (mesmo tenantid + filial + etiqueta) ──
  // O mesmo conjunto pode ser gravado várias vezes com `primarykey` diferente,
  // então o bulkPut não substitui e a Unidade Operacional soma 4× os ativos.
  const [dedupRunning, setDedupRunning] = useState<boolean>(false);
  const [dedupLines, setDedupLines] = useState<string[]>([]);

  // ── Limpeza de cópias EXATAS (mesma primarykey + conteúdo idêntico) ──
  // Só remove a linha que é literalmente a mesma linha gravada duas vezes;
  // `primarykey`s diferentes (bens distintos) nunca são tocadas.
  const [cleanupPlan, setCleanupPlan] = useState<ExactCopyReport | null>(null);
  const [cleanupRunning, setCleanupRunning] = useState<boolean>(false);
  const [cleanupRestoring, setCleanupRestoring] = useState<boolean>(false);
  const [showCleanupModal, setShowCleanupModal] = useState<boolean>(false);
  const [cleanupLines, setCleanupLines] = useState<string[]>([]);
  const [lastCleanup, setLastCleanup] = useState<ExactCopyBackupInfo | null>(null);

  // ── Guardião suave de duplicidade por recno (tenantid + filial + sn1_recno) ──
  const [recnoRunning, setRecnoRunning] = useState<boolean>(false);
  const [recnoLines, setRecnoLines] = useState<string[]>([]);
  const [recnoReport, setRecnoReport] = useState<RecnoReport | null>(null);

  // ── Diagnóstico da fila de envio (`_is_synced = 0`) ──
  // O selo diz quantos estão por enviar; este diagnóstico diz o que prende
  // cada um (outro contrato/filial, recuo, recusa, regra fiscal, nunca tentado).
  const [filaRunning, setFilaRunning] = useState<boolean>(false);
  const [filaDiag, setFilaDiag] = useState<DiagnosticoFilaFormatado | null>(null);
  const [filaLines, setFilaLines] = useState<string[]>([]);

  // ── Relatório CSV dos pendentes (`_is_synced = 0`, só leitura) ──
  // O diagnóstico acima agrupa os motivos; este relatório dá a LISTA nominal
  // (chave, filial, etiqueta, motivo, tentativas, recuo e se já está na nuvem)
  // para cruzar com o Supabase e decidir o que destravar/reenviar.
  const [relatorioRunning, setRelatorioRunning] = useState<boolean>(false);

  // ── Relatório do valor de aquisição a zero ──
  // Separa o que falta na planilha do que a leitura perdeu: o CSV leva a coluna
  // numérica, o texto literal da planilha (`_sourceRow`) e a causa de cada um.
  const [valorZeroRunning, setValorZeroRunning] = useState<boolean>(false);
  const [valorZeroResumo, setValorZeroResumo] = useState<{ total: number; ficheiro: number; leitura: number } | null>(null);
  const [valorZeroLines, setValorZeroLines] = useState<string[]>([]);

  const recnoCounts = (() => {
    if (!recnoReport) return null;
    const linha = recnoReport.collisions.filter((c) => c.kind === 'LINHA_SEGUINTE');
    const origens = recnoReport.collisions.filter((c) => c.kind === 'ORIGENS_DIFERENTES');
    const rows = (list: typeof linha) => list.reduce((total, c) => total + c.rows.length, 0);
    return { linha: linha.length, linhaRows: rows(linha), origens: origens.length, origensRows: rows(origens) };
  })();

  const handleRecnoCheck = async () => {
    if (recnoRunning) return;
    setRecnoRunning(true);
    addLog('[SRE_RECNO] Verificando duplicidade por tenantid + filial + sn1_recno (nada é bloqueado)...');
    try {
      const report = await reportRecnoCollisions('GESTOR_BASE');
      const lines = formatRecnoReport(report);
      lines.forEach(addLog);
      setRecnoLines(lines);
      setRecnoReport(report.collisions.length > 0 ? report : null);
      showRecoveryToast(
        report.collisions.length === 0
          ? 'Nenhuma duplicidade por recno na base local.'
          : `${report.collisions.length} possível(is) duplicidade(s) por recno — verifique o relatório.`,
        'blue'
      );
    } catch (err: unknown) {
      const errMsg = err instanceof Error ? err.message : String(err);
      addLog(`[SRE_RECNO ERROR] ${errMsg}`);
      setRecnoReport(null);
      showRecoveryToast('Falha na verificação por recno — nada foi alterado.', 'red');
    } finally {
      setRecnoRunning(false);
    }
  };

  const handleFilaDiagnostico = async () => {
    if (filaRunning) return;
    setFilaRunning(true);
    setFilaDiag(null);
    addLog('[SRE_FILA] Lendo a fila de envio (somente leitura)...');
    try {
      const diag = await diagnosticarFilaEnvio();
      diag.linhas.forEach(addLog);
      setFilaLines(diag.linhas);
      setFilaDiag(diag);
      showRecoveryToast(diag.resumo, diag.recusados > 0 ? 'red' : 'blue');
    } catch (err: unknown) {
      const errMsg = err instanceof Error ? err.message : String(err);
      addLog(`[SRE_FILA ERROR] ${errMsg}`);
      setFilaLines([]);
      showRecoveryToast('Falha no diagnóstico da fila — nada foi alterado.', 'red');
    } finally {
      setFilaRunning(false);
    }
  };

  const handleRelatorioPendentes = async () => {
    if (relatorioRunning) return;
    setRelatorioRunning(true);
    addLog('[SRE_REL] Lendo a fila de envio para o relatório (somente leitura)...');
    try {
      const relatorio = await relatorioPendentes();
      relatorio.linhasDeLog.forEach(addLog);
      // O CSV leva TODAS as linhas `_is_synced = 0` do aparelho: as da sessão e
      // as que ficam de fora (outro contrato/filial, sem chave), com a coluna
      // `na_sessao`. Sem isso, «76 pendentes» no selo dava um relatório vazio
      // («0 nesta sessão») e não havia como ver quais eram.
      // O selo soma ativos E fotos: o CSV leva as duas filas, senão «76 pendentes»
      // com 0 ativos respondia «nada para exportar».
      const todas = [...relatorio.linhas, ...relatorio.outras, ...relatorio.fotos];
      if (todas.length === 0) {
        // A mensagem diz o que foi lido: se o selo mostrar outro número, o
        // operador vê logo qual das duas filas falhou.
        showRecoveryToast(
          `Nenhum ativo ou foto pendente no aparelho — nada para exportar (${relatorio.total} ativo(s) · ${relatorio.fotos.length} foto(s) na fila).`,
          'blue'
        );
        return;
      }
      const ficheiro = baixarCsvPendentes(todas);
      addLog(
        `[SRE_REL] CSV gerado: ${ficheiro} (${todas.length} linha(s): ${relatorio.naSessao} na sessão, ${relatorio.outras.length} fora, ${relatorio.fotos.length} foto(s)).`
      );
      showRecoveryToast(
        `Relatório: ${todas.length} pendente(s) no aparelho (${relatorio.naSessao} ativo(s) + ${relatorio.fotos.length} foto(s)) — ${ficheiro}`,
        'blue'
      );
    } catch (err: unknown) {
      const errMsg = err instanceof Error ? err.message : String(err);
      addLog(`[SRE_REL ERROR] ${errMsg}`);
      showRecoveryToast('Falha no relatório dos pendentes — nada foi alterado.', 'red');
    } finally {
      setRelatorioRunning(false);
    }
  };

  const handleRelatorioValorZero = async () => {
    if (valorZeroRunning) return;
    setValorZeroRunning(true);
    addLog('[SRE_VALOR] Lendo a base local para o relatório de valor a zero (somente leitura)...');
    try {
      const relatorio = await relatorioValorZero();
      relatorio.linhasDeLog.forEach(addLog);
      setValorZeroResumo(resumoDoRelatorio(relatorio));
      setValorZeroLines(relatorio.linhasDeLog);
      if (relatorio.linhas.length === 0) {
        showRecoveryToast('Nenhum ativo com valor de aquisição a zero.', 'blue');
        return;
      }
      const ficheiro = baixarCsvValorZero(relatorio.linhas);
      addLog(`[SRE_VALOR] CSV gerado: ${ficheiro} (${relatorio.linhas.length} linha(s)).`);
      showRecoveryToast(`Valor a zero: ${relatorio.linhas.length} ativo(s) — ${ficheiro}`, 'blue');
    } catch (err: unknown) {
      const errMsg = err instanceof Error ? err.message : String(err);
      addLog(`[SRE_VALOR ERROR] ${errMsg}`);
      setValorZeroResumo(null);
      setValorZeroLines([]);
      showRecoveryToast('Falha no relatório de valor a zero — nada foi alterado.', 'red');
    } finally {
      setValorZeroRunning(false);
    }
  };

  const handleDedupClick = async () => {
    if (dedupRunning) return;
    setDedupRunning(true);
    addLog('[SRE_DEDUP] Diagnosticando cópias (tenantid + filial + etiqueta) — nada é alterado...');
    try {
      const report = await previewAssetDuplicateCleanup();
      const lines = formatDedupReport(report);
      lines.forEach(addLog);
      setDedupLines(lines);
      showRecoveryToast(`Diagnóstico: ${report.removed} cópia(s) encontrada(s) — nenhum registo apagado.`, 'blue');
    } catch (err: unknown) {
      const errMsg = err instanceof Error ? err.message : String(err);
      addLog(`[SRE_DEDUP ERROR] ${errMsg}`);
      showRecoveryToast('Falha no diagnóstico de cópias — nada foi alterado.', 'red');
    } finally {
      setDedupRunning(false);
    }
  };

  useEffect(() => {
    addLog("[SRE BOOT] Inicializando painel de gestão de base de dados...");
  }, [addLog]);

  const carregarUltimaLimpeza = useCallback(async () => {
    try {
      setLastCleanup(await latestExactCopyBackup());
    } catch (err) {
      logger.warn('[SRE_DEDUP] Falha ao ler o backup da última limpeza:', err);
      setLastCleanup(null);
    }
  }, []);

  useEffect(() => {
    void carregarUltimaLimpeza();
  }, [carregarUltimaLimpeza]);

  /** Mede as cópias exatas e abre a confirmação — nada é escrito aqui. */
  const handleCleanupPreview = async () => {
    if (cleanupRunning) return;
    setCleanupRunning(true);
    addLog('[SRE_DEDUP] Medindo cópias exatas (mesma primarykey + mesmo conteúdo) — nada é alterado...');
    try {
      const plan = await previewExactCopyCleanup(activeTenantid || null);
      const lines = formatExactCopyReport(plan);
      lines.forEach(addLog);
      setCleanupLines(lines);
      setCleanupPlan(plan);
      if (plan.removedTotal === 0) {
        showRecoveryToast('Nenhuma cópia exata encontrada — base intacta.', 'blue');
        return;
      }
      setShowCleanupModal(true);
    } catch (err: unknown) {
      const errMsg = err instanceof Error ? err.message : String(err);
      addLog(`[SRE_DEDUP ERROR] ${errMsg}`);
      showRecoveryToast('Falha ao medir as cópias — nada foi alterado.', 'red');
    } finally {
      setCleanupRunning(false);
    }
  };

  /** Backup e remoção na MESMA transação: ou fica tudo, ou nada. */
  const handleCleanupConfirm = async () => {
    setShowCleanupModal(false);
    if (cleanupRunning) return;
    setCleanupRunning(true);
    addLog('[SRE_DEDUP] Limpando cópias exatas (backup gravado na mesma transação)...');
    try {
      const report = await cleanExactAssetCopies(activeTenantid || null);
      const lines = formatExactCopyReport(report);
      lines.forEach(addLog);
      setCleanupLines(lines);
      setCleanupPlan(report);
      await loadStats();
      await carregarUltimaLimpeza();
      showRecoveryToast(
        report.removedTotal > 0
          ? `✓ ${report.removedTotal} cópia(s) exata(s) removida(s) — ${report.distinctAfter} ativo(s) preservado(s).`
          : 'Nenhuma cópia exata — base intacta.',
        'blue'
      );
    } catch (err: unknown) {
      const errMsg = err instanceof Error ? err.message : String(err);
      addLog(`[SRE_DEDUP ERROR] ${errMsg} — transação abortada, nada foi apagado.`);
      showRecoveryToast('❌ Limpeza abortada — nenhuma linha foi apagada.', 'red');
    } finally {
      setCleanupRunning(false);
    }
  };

  /** Reversão com um clique: devolve as linhas do backup às duas tabelas espelhadas. */
  const handleCleanupRestore = async () => {
    if (!lastCleanup || cleanupRestoring) return;
    setCleanupRestoring(true);
    addLog(`[SRE_DEDUP] Desfazendo a limpeza ${lastCleanup.id}...`);
    try {
      const { restored } = await restoreExactCopyCleanup(lastCleanup.id);
      const linhas = [`[DEDUP] Desfazer ${lastCleanup.id}: ${restored} linha(s) devolvida(s) às duas tabelas espelhadas.`];
      linhas.forEach(addLog);
      setCleanupLines(linhas);
      await loadStats();
      showRecoveryToast(`✓ ${restored} linha(s) restaurada(s).`, 'blue');
    } catch (err: unknown) {
      const errMsg = err instanceof Error ? err.message : String(err);
      addLog(`[SRE_DEDUP ERROR] Falha ao desfazer: ${errMsg}`);
      showRecoveryToast('❌ Falha ao desfazer — veja o log.', 'red');
    } finally {
      setCleanupRestoring(false);
    }
  };

  // Carga central de planilha (usada pelo input de arquivo E pela listagem de
  // planilhas da pasta vinculada). O parser XLSX (SheetJS) suporta .xls/.xlsx/.csv.
  const loadSpreadsheetFile = async (file: File) => {
    if (!file) return;

    addLog(`[SRE_LOADER] Arquivo selecionado: ${file.name} (${(file.size / 1024).toFixed(1)} KB)`);
    setIsUploading(true);
    setProgress(0);
    const stableHistory = JSON.stringify([AppScreen.DATABASE_MANAGER]);
    
    const isIframe = typeof window !== 'undefined' && window.self !== window.top;
    const trailAtual = getDirectoryTrail();
    const pathName = isIframe
      ? `iFrame Sandbox / ${file.name}`
      : trailAtual
        ? `${trailAtual.path}/${file.name}`
        : `GBR_Inventario / ${file.name}`;
    setActivePathName(pathName);
    if (trailAtual) {
      // A planilha veio da trilha: não sobrepor a pasta escolhida pelo operador.
      localStorage.setItem('gbr_physical_link_active', 'true');
    } else {
      sessionStorage.setItem('gbr_physical_folder_name', 'GBR_Inventario_Virtual');
      localStorage.setItem('gbr_physical_link_active', 'true');
    }

    try {
      addLog("[SRE_LOADER] Extraindo e fatiando planilha Excel...");
      const assetsInjected = await processAndInjectSpreadsheetData(file, (currentProgress) => {
        setProgress(currentProgress);
      });

      addLog(`[SRE_LOADER] ${assetsInjected.length} ativos injetados com sucesso.`);
      const contratosDaCarga = [...new Set(
        assetsInjected.map((a) => String((a as { tenantid?: unknown }).tenantid ?? '').trim())
          .filter(Boolean)
      )];
      // A carga gravou na BASE LOCAL deste dispositivo (Dexie/SQLite). Avisa o
      // App para ele operar nela — em "Base Oficial" a Unidade Operacional
      // leria a nuvem, vazia para o contrato, e a tela diria "sem dados".
      if (assetsInjected.length > 0) {
        onLocalBaseLoaded?.({
          count: assetsInjected.length,
          tenantids: contratosDaCarga.map((c) => c.toUpperCase())
        });
      }
      // RASTREIO DE CARGAS: registra no audit_logs da nuvem quantos ativos esta
      // carga trouxe e para qual contrato — alimenta o histórico de cargas.
      // O tenantid do evento vem do usuário logado; se ele não tiver contrato
      // (ex.: dono global), deriva dos PRÓPRIOS dados carregados (a planilha
      // carrega o tenantid de cada ativo) para nunca perder o rastro do contrato.
      try {
        const storedUser = sessionStorage.getItem('app_current_user');
        const userEmail = storedUser ? (JSON.parse(storedUser) as { email?: string })?.email || 'unknown' : 'unknown';
        const tenantDoEvento = (activeTenantid || contratosDaCarga[0] || '').toUpperCase();
        const sufixo = tenantDoEvento
          ? ` (contrato ${tenantDoEvento}${contratosDaCarga.length > 1 ? `; também presentes: ${contratosDaCarga.slice(1).join(', ')}` : ''})`
          : '';
        await logAuditEvent({
          user_email: userEmail,
          action: 'IMPORT',
          table_name: 'assets',
          details: `Carga de planilha ${file.name}: ${assetsInjected.length} ativos injetados${sufixo}.`,
          tenantid: tenantDoEvento || undefined
        });
      } catch (auditErr) {
        logger.warn('[SRE_LOADER] Falha ao registrar carga no audit_logs:', auditErr);
      }
      addLog("[SRE_LOADER] Gerando backup físico na sandbox...");
      try {
        const isFileSaved = await saveSnapshotToWorkspace(assetsInjected);
        localStorage.setItem('gbr_kardek_history', stableHistory);
        setIsUploading(false);

        if (isFileSaved) {
          addLog("[SRE_LOADER] Carga e backup concluídos com sucesso.");
          showRecoveryToast("✓ INTEGRADO E BACKUP GRAVADO COM SUCESSO.", "blue");
        } else {
          addLog("[SRE_LOADER] Carga realizada com ressalva: erro secundário ao gravar backup físico.");
          if (assetsInjected.length > 0) {
            addLog("[SRE_LOADER] Sincronização limpa garantida: ativos locais consolidados na UI. Erro de backup ignorado silenciosamente.");
          } else {
            if (isIframe) {
              addLog("[SRE_LOADER] iFrame Sandbox detectado. Omitindo e ocultando modal de erro residual.");
              setShowErrorModal(false);
            } else {
              showRecoveryToast("⚠️ CARGA OK, FALHA AO GRAVAR ARQUIVO DE BACKUP.", "red");
            }
          }
        }
      } catch (backupError: any) { // eslint-disable-line @typescript-eslint/no-explicit-any
        localStorage.setItem('gbr_kardek_history', stableHistory);
        setIsUploading(false);
        addLog(`[SRE_LOADER] Exceção de IO secundária ao gravar backup físico: ${backupError.message || String(backupError)}`);
        if (assetsInjected.length > 0) {
          addLog("[SRE_LOADER] Sincronização limpa garantida: ativos locais consolidados na UI. Exceção de backup ignorada silenciosamente.");
        } else {
          if (isIframe) {
            addLog("[SRE_LOADER] iFrame Sandbox detectado na exceção. Omitindo e ocultando modal.");
            setShowErrorModal(false);
          } else {
            showRecoveryToast("⚠️ CARGA OK, FALHA AO GRAVAR ARQUIVO DE BACKUP.", "red");
          }
        }
      }
      loadStats();
    } catch (error: any) { // eslint-disable-line @typescript-eslint/no-explicit-any
      localStorage.setItem('gbr_kardek_history', stableHistory);
      setIsUploading(false);
      const errMsg = error instanceof Error ? error.message : String(error);
      addLog(`[SRE ERROR] Falha no processamento: ${errMsg}`);
      console.error("[SRE CRÍTICO] Colapso na esteira local de arquivos:", error);
      
      if (isIframe) {
        addLog("[SRE_LOADER] iFrame Sandbox detectado no catch. Omitindo e ocultando modal de erro.");
        setShowErrorModal(false);
      } else {
        showRecoveryToast("❌ ERRO NO PROCESSAMENTO DA PLANILHA.", "red");
      }
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    await loadSpreadsheetFile(file);
    // Limpa o input para permitir recarregar o mesmo arquivo depois
    e.target.value = '';
  };

  /**
   * Seletor NATIVO de planilha. Além do ficheiro, devolve o caminho dele — e é
   * desse caminho que sai a TRILHA DE DIRETÓRIO (a pasta onde o operador
   * navegou). Devolve `false` quando o seletor nativo não está disponível,
   * para o `<input type="file">` do WebView continuar a ser o recurso.
   */
  const selecionarPlanilhaNativa = async (): Promise<boolean> => {
    if (!Capacitor.isNativePlatform() || !Capacitor.isPluginAvailable('FilePicker')) return false;
    try {
      const { files } = await FilePicker.pickFiles({
        types: [
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'application/vnd.ms-excel',
          'text/csv'
        ],
        limit: 1,
        readData: true
      });
      const escolhido = files?.[0];
      if (!escolhido) return true; // operador cancelou

      const novaTrilha = captureDirectoryTrail(escolhido.path ?? '', {
        origem: 'planilha',
        sourceFileName: escolhido.name
      });
      if (novaTrilha) {
        setTrail(novaTrilha);
        setActivePathName(`${novaTrilha.path}/${escolhido.name}`);
        addLog(`[SRE_TRILHA] Pasta da planilha: ${novaTrilha.path}`);
      } else {
        addLog('[SRE_TRILHA] O seletor não devolveu o caminho da pasta; a trilha anterior foi mantida.');
      }

      const base64 = escolhido.data;
      if (!base64) {
        addLog('[SRE_TRILHA] O seletor não devolveu o conteúdo da planilha; usando o seletor do WebView.');
        return false;
      }
      const binario = atob(base64);
      const bytes = new Uint8Array(binario.length);
      for (let i = 0; i < binario.length; i += 1) bytes[i] = binario.charCodeAt(i);
      const file = new File([bytes], escolhido.name, { type: escolhido.mimeType || 'application/octet-stream' });
      await loadSpreadsheetFile(file);
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/cancel/i.test(msg)) {
        addLog('[SRE_TRILHA] Seleção nativa cancelada.');
        return true;
      }
      addLog(`[SRE_TRILHA] Seletor nativo indisponível (${msg}); usando o seletor do WebView.`);
      return false;
    }
  };

  const handleSpreadsheetPick = async () => {
    if (isUploading || isPurging) return;
    if (await selecionarPlanilhaNativa()) return;
    if (fileInputRef.current) {
      addLog("[SRE_UI] Acionando seletor de arquivos de forma síncrona...");
      fileInputRef.current.click();
    }
  };

  /** Escolhe/actualiza a pasta da trilha (seletor nativo ou da Web). */
  const handleChooseTrailFolder = async () => {
    if (Capacitor.isNativePlatform()) {
      if (!Capacitor.isPluginAvailable('FilePicker')) {
        showRecoveryToast('SELETOR DE PASTA INDISPONÍVEL NESTE APK.', 'red');
        return;
      }
      try {
        const { path } = await FilePicker.pickDirectory();
        const novaTrilha = captureDirectoryTrail(path, { origem: 'pasta-escolhida' });
        if (!novaTrilha) {
          showRecoveryToast('❌ A PASTA ESCOLHIDA NÃO TEM CAMINHO FÍSICO CONHECIDO.', 'red');
          return;
        }
        setTrail(novaTrilha);
        setActivePathName(novaTrilha.path);
        addLog(`[SRE_TRILHA] Trilha de diretório: ${novaTrilha.path}`);
      } catch (err) {
        addLog(`[SRE_TRILHA] Seletor de pasta cancelado: ${err instanceof Error ? err.message : String(err)}`);
      }
      return;
    }

    const w = window as unknown as { showDirectoryPicker?: (opts?: { mode?: string }) => Promise<{ name: string }> };
    if (typeof w.showDirectoryPicker !== 'function') {
      showRecoveryToast('SELETOR DE PASTA INDISPONÍVEL NESTE NAVEGADOR.', 'red');
      return;
    }
    try {
      const handle = await w.showDirectoryPicker({ mode: 'readwrite' });
      const novaTrilha = buildWebDirectoryTrail(handle.name);
      saveDirectoryTrail(novaTrilha);
      setTrail(novaTrilha);
      setActivePathName(novaTrilha.path);
      addLog(`[SRE_TRILHA] Trilha de diretório: ${novaTrilha.path}`);
    } catch {
      addLog('[SRE_TRILHA] Seletor de pasta cancelado.');
    }
  };

  const handleClearTrail = () => {
    clearDirectoryTrail();
    setTrail(null);
    setActivePathName('NENHUM DIRETÓRIO VINCULADO');
    addLog('[SRE_TRILHA] Trilha de diretório removida.');
  };

  const handleCompleteDatabasePurge = async () => {
    const stableHistory = JSON.stringify([AppScreen.DATABASE_MANAGER]);
    setIsPurging(true);
    addLog("[SRE_PURGE] Iniciando higienização estrutural de tabelas...");
    
    try {
      await db.transaction('rw', [db.local_assets, db.addresses, db.ativos], async () => {
        await db.local_assets.clear();
        await db.addresses.clear();
        await db.ativos.clear();
      });
      // Espelho virtual (sandbox): alimentava a Unidade Operacional com milhares
      // de ativos depois de o banco local ser higienizado.
      await clearVirtualSnapshot();

      localStorage.setItem('gbr_kardek_history', stableHistory);
      setIsPurging(false);
      addLog("[SRE_PURGE] Limpeza de tabelas executada com sucesso.");
      showRecoveryToast("⚡ REGISTROS PURGADOS. ESTABILIDADE DA SESSÃO PRESERVADA.", "blue");
      loadStats();
    } catch (error: any) { // eslint-disable-line @typescript-eslint/no-explicit-any
      localStorage.setItem('gbr_kardek_history', stableHistory);
      setIsPurging(false);
      const errMsg = error instanceof Error ? error.message : String(error);
      addLog(`[SRE ERROR] Falha na purga: ${errMsg}`);
      console.error("[SRE CRÍTICO] Crash de barramento evitado:", error);
      showRecoveryToast("❌ OPERAÇÃO DE LIMPEZA INTERROMPIDA PELO SISTEMA.", "blue");
    }
  };

  const ultimaSessao = sessoesDeSync[0] ?? null;

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col p-6 font-sans">
      {/* 1. Header do Gestor */}
      <div className="flex items-center justify-between mb-8 pb-4 border-b border-slate-800">
        <div className="flex items-center space-x-3">
          <Database className="w-6 h-6 text-emerald-400" />
          <div>
            <h1 className="text-sm font-black tracking-wider uppercase text-slate-100">
              Gestor de Base de Dados
            </h1>
            <p className="text-[10px] text-ink-muted font-bold uppercase tracking-widest">
              SRE & Controle de I/O Físico
            </p>
          </div>
        </div>

        <button 
          onClick={() => {
            if (onBack) {
              onBack();
            } else {
              // Mesma regra do App (`historicoAposVoltar`): sem histórico, a
              // raiz da trilha é o CONTRATO DE TRABALHO — nunca `/modules`.
              const hasPush = typeof window !== 'undefined' && typeof (window as any).pushScreen === 'function'; // eslint-disable-line @typescript-eslint/no-explicit-any
              if (hasPush) {
                (window as any).pushScreen(VOLTAR_SEM_HISTORICO); // eslint-disable-line @typescript-eslint/no-explicit-any
              } else {
                localStorage.setItem('gbr_kardek_history', JSON.stringify([VOLTAR_SEM_HISTORICO]));
              }
            }
          }}
          aria-label="Voltar"
          title="Voltar"
          className="p-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-400 transition-all cursor-pointer"
        >
          <ArrowLeft size={14} />
        </button>
      </div>

      {/* 2. Barra de Diretório de Persistência */}
      <div className="mb-6 p-4 bg-slate-900/60 border border-slate-800/80 rounded-xl">
        <div className="flex items-center space-x-2 text-[10px] font-mono text-slate-400 uppercase tracking-wider">
          <span className="text-emerald-400">📁</span>
          <span>Diretório de Persistência Física Ativa:</span>
        </div>
        <div className="mt-1.5 font-mono text-xs font-black uppercase text-slate-200 tracking-wide break-all">
          {activePathName}
        </div>
        <div className="mt-2 flex items-center space-x-2 text-[10px] font-mono text-indigo-300 uppercase tracking-wider">
          <span className="text-indigo-400">🏷️</span>
          <span>Contrato Ativo (tenantid):</span>
          <span className="font-black text-indigo-200">{activeTenantid || 'GLOBAL / SEM CONTRATO'}</span>
        </div>
      </div>

      {/* 2b. Protocolo SRE — versão fixa + placar LOCAL × SUPABASE (online) */}
      <div className="mb-6 p-4 bg-slate-900/60 border border-slate-800/80 rounded-xl">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center space-x-2 text-[10px] font-mono text-slate-400 uppercase tracking-wider">
              <span className="text-emerald-400">🛰️</span>
              <span>Protocolo fixo de comunicação</span>
            </div>
            <p className="mt-1.5 font-mono text-[11px] font-black uppercase text-emerald-300 tracking-wide break-all">
              {SRE_PROTOCOL_LINE}
            </p>
          </div>
          <button
            type="button"
            onClick={() => { void loadCloudCount(); }}
            disabled={cloudBase.state === 'loading' || cloudBase.state === 'local'}
            title={cloudBase.state === 'local' ? 'Base Local: a Nuvem não é consultada' : 'Reler o total da Nuvem (só leitura)'}
            className="flex items-center space-x-1.5 px-3 py-1.5 rounded-lg bg-sky-900/40 hover:bg-sky-900/70 disabled:bg-slate-900 disabled:text-ink-muted text-sky-200 text-[8px] font-black uppercase tracking-widest border border-sky-800/60 transition-all cursor-pointer shrink-0"
          >
            <RefreshCw size={12} className={cloudBase.state === 'loading' ? 'animate-spin' : ''} />
            <span>Atualizar</span>
          </button>
        </div>
        <div className="grid grid-cols-2 gap-2 mt-3">
          <div className="p-2 rounded-lg bg-slate-950/40 border border-slate-800/50">
            <div className="text-[8px] font-bold text-ink-muted uppercase tracking-wider">Base local</div>
            <div className="text-sm font-black font-mono text-emerald-300 mt-0.5">{assetCount}</div>
            <div className="text-[8px] font-mono text-ink-muted uppercase tracking-wider">registos no aparelho</div>
          </div>
          <div className="p-2 rounded-lg bg-slate-950/40 border border-slate-800/50">
            <div className="text-[8px] font-bold text-ink-muted uppercase tracking-wider">Supabase</div>
            <div className="text-sm font-black font-mono text-sky-300 mt-0.5">
              {cloudBase.state === 'local' ? 'n/d' : (cloudBase.count ?? '—')}
            </div>
            <div className="text-[8px] font-mono text-ink-muted uppercase tracking-wider">{CLOUD_STATE_LABEL[cloudBase.state]}</div>
          </div>
        </div>
        <p className="mt-2 text-[8px] font-mono uppercase tracking-wider break-all text-ink-muted">
          {formatBasesLine(assetCount, cloudBase)}
          {cloudBase.message ? ` · ${cloudBase.message}` : ''}
        </p>
      </div>

      {/* 3. Painel de Status */}
      <div className="grid grid-cols-2 gap-4 mb-6">
        <div className="p-4 bg-slate-900/30 border border-slate-800/50 rounded-xl flex flex-col justify-between">
          <span className="text-[9px] font-bold text-ink-muted uppercase tracking-widest">{activeTenantid ? 'Ativos do Contrato' : 'Ativos Locais'}</span>
          <span className="text-xl font-black text-emerald-400 mt-1 font-mono">{assetCount}</span>
          <span className="text-[8px] font-mono text-ink-muted uppercase tracking-wider mt-1 leading-tight">
            local_assets {mirrors.local_assets} · ativos {mirrors.ativos}
          </span>
          {virtualCount > 0 && (
            <span className="text-[8px] font-bold text-amber-400 uppercase tracking-wider mt-1 leading-tight">
              Espelho virtual (sandbox): {virtualCount} — é o número que a Unidade Operacional lê
            </span>
          )}
        </div>
        <div className="p-4 bg-slate-900/30 border border-slate-800/50 rounded-xl flex flex-col justify-between">
          <span className="text-[9px] font-bold text-ink-muted uppercase tracking-widest">Registros de Auditoria (local)</span>
          <span className="text-xl font-black text-blue-400 mt-1 font-mono">{logCount}</span>
          <span className="text-[8px] font-mono text-ink-muted uppercase tracking-wider mt-1 leading-tight">
            audit_logs no Dexie deste aparelho
          </span>
          <span className="text-[8px] font-bold text-amber-400 uppercase tracking-wider mt-1 leading-tight">
            {pendingAuditCount} por subir para a nuvem
          </span>
          {auditPausedCount > 0 && (
            <span className="text-[8px] font-bold text-rose-400 uppercase tracking-wider mt-1 leading-tight">
              {auditPausedCount} de lado (não voltam sós)
            </span>
          )}
          {auditQueueReason && (
            <span className="text-[8px] font-mono text-rose-300 uppercase tracking-wider mt-1 leading-tight break-all">
              fila recusada: {auditQueueReason}
            </span>
          )}
          {auditPausedCount > 0 && (
            <button
              type="button"
              onClick={async () => {
                const n = await devolverEventosDeLado();
                addLog(`[SRE_AUDITORIA] ${n} evento(s) devolvidos à fila da trilha.`);
                void loadStats();
              }}
              className="mt-2 text-[8px] font-bold uppercase tracking-wider px-2 py-1 rounded border border-rose-500/40 text-rose-300 hover:bg-rose-500/10"
            >
              Devolver à fila
            </button>
          )}
          <span
            className={`text-[8px] font-mono uppercase tracking-wider mt-1 leading-tight ${cloudAudit.estado === 'ok' ? 'text-sky-300' : 'text-ink-muted'}`}
          >
            {cloudAudit.estado === 'ok'
              ? `${cloudAudit.total} na nuvem · contrato ${cloudAudit.tenantid}`
              : cloudAudit.estado === 'off'
                ? 'nuvem não consultada (BASE LOCAL)'
                : `nuvem indisponível: ${cloudAudit.message || 'erro'}`}
          </span>
        </div>
      </div>

      {/* 3b. F0 — LINHA DE BASE (cronômetro boot · delta · push) */}
      <div className="p-4 bg-slate-900/30 border border-slate-800/50 rounded-xl mb-6">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-[10px] font-black uppercase tracking-widest text-slate-300">Linha de Base (F0)</h3>
            <p className="text-[8px] font-mono text-ink-muted uppercase tracking-wider mt-1">
              Cronômetro local · p50/p95 por métrica · últimas 200 amostras
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => { void registrarLinhaDeBase(); }}
              className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-[8px] font-black uppercase tracking-widest transition-all cursor-pointer"
            >
              Registrar
            </button>
            <button
              type="button"
              onClick={() => { void copiarLinhaDeBase(); }}
              title="Copiar snapshot (redigido para partilha)"
              className="px-3 py-1.5 rounded-lg bg-slate-700 hover:bg-slate-600 text-slate-100 text-[8px] font-black uppercase tracking-widest transition-all cursor-pointer"
            >
              Copiar
            </button>
            <button
              type="button"
              onClick={exportarLinhaDeBase}
              title="Exportar snapshot (redigido para partilha)"
              className="px-3 py-1.5 rounded-lg bg-slate-700 hover:bg-slate-600 text-slate-100 text-[8px] font-black uppercase tracking-widest transition-all cursor-pointer"
            >
              Exportar
            </button>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2 mt-3">
          {PERF_METRICS.map(name => (
            <div key={name} className="p-2 rounded-lg bg-slate-950/40 border border-slate-800/50">
              <div className="text-[8px] font-bold text-ink-muted uppercase tracking-wider">{PERF_LABELS[name]}</div>
              <div className="text-[10px] font-mono font-black text-emerald-300 mt-0.5">{fmtPerf(perfSummaries[name])}</div>
            </div>
          ))}
        </div>
        <div className="mt-2 text-[8px] font-mono text-ink-muted uppercase tracking-wider break-all">
          {baseline
            ? `Última: ${new Date(baseline.at).toLocaleString('pt-BR')} · ${baseline.trigger} · local_assets ${baseline.mirrors?.local_assets ?? '—'} · ativos ${baseline.mirrors?.ativos ?? '—'}`
            : 'Nenhuma linha de base registrada neste aparelho.'}
        </div>
      </div>

      {/* 3c. F2 — RECIBO DA SINCRONIZAÇÃO (enviados, aceitos, rejeitados, recebidos) */}
      <div className="p-4 bg-slate-900/30 border border-slate-800/50 rounded-xl mb-6">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-[10px] font-black uppercase tracking-widest text-slate-300">Recibo da Sincronização (F2)</h3>
            <p className="text-[8px] font-mono text-ink-muted uppercase tracking-wider mt-1">
              enviados = aceitos + rejeitados · retenção de 90 dias
            </p>
          </div>
          {ultimaSessao && (
            <span className={`text-[8px] font-black uppercase tracking-widest px-2 py-1 rounded border ${
              ultimaSessao.passo === 'FECHADA'
                ? 'text-emerald-300 border-emerald-500/40'
                : 'text-amber-300 border-amber-500/40'
            }`}>
              {ultimaSessao.passo}
            </span>
          )}
        </div>
        {ultimaSessao ? (
          <>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mt-3">
              {([
                ['Enviados', ultimaSessao.enviados],
                ['Aceitos', ultimaSessao.aceitos],
                ['Rejeitados', ultimaSessao.rejeitados],
                ['Recebidos', ultimaSessao.recebidos],
              ] as const).map(([rotulo, valor]) => (
                <div key={rotulo} className="p-2 rounded-lg bg-slate-950/40 border border-slate-800/50">
                  <div className="text-[8px] font-bold text-ink-muted uppercase tracking-wider">{rotulo}</div>
                  <div className="text-[11px] font-mono font-black text-emerald-300 mt-0.5">{valor}</div>
                </div>
              ))}
            </div>
            <div className="mt-2 text-[8px] font-mono text-ink-muted uppercase tracking-wider break-words">
              {new Date(ultimaSessao.abertaEm).toLocaleString('pt-BR')} · contrato {ultimaSessao.tenantid || '—'} · hash {ultimaSessao.hash || '—'}
              {' · '}nuvem lida: {ultimaSessao.puxou ? `sim (${ultimaSessao.recebidos})` : 'não correu neste ciclo'}
              {' · '}faltantes: {ultimaSessao.faltantes}
            </div>
            {ultimaSessao.erro && (
              <div className="mt-1 text-[8px] font-mono text-rose-300 uppercase tracking-wider break-all">
                motivo: {ultimaSessao.erro}
              </div>
            )}
            {ultimaSessao.rejeicoes.length > 0 && (
              <ul className="mt-2 space-y-1">
                {ultimaSessao.rejeicoes.map((rejeicao, indice) => (
                  <li key={`${rejeicao.chave}-${indice}`} className="text-[8px] font-mono text-rose-200 break-words">
                    {rejeicao.chave}: {rejeicao.motivo}
                  </li>
                ))}
              </ul>
            )}
            {sessoesDeSync.length > 1 && (
              <div className="mt-2 pt-2 border-t border-slate-800/60 space-y-0.5">
                {sessoesDeSync.slice(1).map((sessao) => (
                  <div key={sessao.id} className="text-[8px] font-mono text-ink-muted uppercase tracking-wider break-words">
                    {new Date(sessao.abertaEm).toLocaleString('pt-BR')} · {sessao.passo} · enviados {sessao.enviados} · aceitos {sessao.aceitos} · rejeitados {sessao.rejeitados}
                  </div>
                ))}
              </div>
            )}
          </>
        ) : (
          <div className="mt-2 text-[8px] font-mono text-ink-muted uppercase tracking-wider">
            Nenhuma sessão de sincronização registrada neste aparelho.
          </div>
        )}
      </div>

      {/* 4. Ações Principais */}
      <div className="space-y-4 mb-6">
        {/* Inputs Ocultos e Síncronos */}
        <input 
          type="file" 
          ref={fileInputRef} 
          id="file-loader" 
          accept=".xlsx,.xls,.csv" 
          style={{ display: 'none' }} 
          onChange={handleFileChange} 
        />
        <input 
          type="file" 
          ref={backupInputRef} 
          id="backup-loader" 
          accept=".json" 
          style={{ display: 'none' }} 
          onChange={handleBackupFileChange} 
        />

        {/* Botão de Carga Síncrono */}
        <div className="p-5 bg-slate-900/40 border border-slate-800/60 rounded-2xl flex flex-col items-center text-center space-y-4">
          <div className="p-3 bg-emerald-950/40 text-emerald-400 rounded-full border border-emerald-900/30">
            <FileSpreadsheet className="w-6 h-6" />
          </div>
          <div>
            <h3 className="text-xs font-black uppercase text-slate-200 tracking-wider">Carga de Planilhabase</h3>
            <p className="text-[9px] text-ink-muted font-bold uppercase tracking-wide mt-1">
              Selecione o arquivo higienizado (.xls/.xlsx/.csv) para importar na base de dados
            </p>
          </div>
          <button 
            disabled={isUploading || isPurging}
            onClick={() => { void handleSpreadsheetPick(); }}
            className="w-full flex items-center justify-center space-x-2 px-6 py-3 bg-emerald-600 hover:bg-emerald-500 disabled:bg-slate-800 disabled:text-ink-muted text-white font-bold text-xs uppercase tracking-widest rounded-xl transition-all shadow-lg active:scale-98 cursor-pointer border border-emerald-500/20"
          >
            <UploadCloud size={14} />
            <span>{isUploading ? `CARREGANDO: ${progress}%` : "SELECIONAR E CARREGAR PLANILHA"}</span>
          </button>
        </div>

        {/* TRILHA DE DIRETÓRIO — endereço físico único do app no telemóvel.
            Nasce da pasta onde o operador escolhe a planilha e passa a ser o
            destino de todo o I/O gerado pelo app (pacote, espelhos, backups). */}
        <div className="p-5 bg-slate-900/40 border border-indigo-800/60 rounded-2xl flex flex-col space-y-3">
          <div className="flex items-center space-x-3">
            <div className="p-3 bg-indigo-950/40 text-indigo-400 rounded-full border border-indigo-900/30">
              <FolderOpen className="w-6 h-6" />
            </div>
            <div className="flex-1">
              <h3 className="text-xs font-black uppercase text-slate-200 tracking-wider">Trilha de Diretório</h3>
              <p className="text-[9px] text-ink-muted font-bold uppercase tracking-wide mt-1">
                Pasta física da planilha: é onde o app procura e grava os ficheiros no telemóvel
              </p>
            </div>
          </div>
          <div
            className={`w-full rounded-lg border px-3 py-2 font-mono text-[10px] break-all ${
              trail
                ? 'bg-indigo-950/30 border-indigo-900/40 text-indigo-100'
                : 'bg-slate-950/50 border-slate-800/60 text-ink-muted'
            }`}
          >
            {trail ? trail.path : 'NENHUMA PASTA DEFINIDA — SELECIONE A PLANILHA PARA DEFINIR A TRILHA'}
            {trail && (
              <span className="block mt-1 text-[9px] font-bold text-indigo-300/80 uppercase tracking-wider">
                {trail.origem === 'planilha'
                  ? `Pasta da planilha ${trail.sourceFileName || ''}`.trim()
                  : trail.plataforma === 'web'
                    ? 'Pasta escolhida no navegador'
                    : 'Pasta escolhida pelo operador'}
                {trail.capturedAt ? ` · ${new Date(trail.capturedAt).toLocaleString('pt-BR')}` : ''}
              </span>
            )}
          </div>
          <div className="grid grid-cols-1 gap-2">
            <button
              type="button"
              onClick={() => { void handleChooseTrailFolder(); }}
              className="flex items-center justify-center space-x-2 px-4 py-3 bg-indigo-700 hover:bg-indigo-600 text-white font-bold text-[10px] uppercase tracking-widest rounded-xl transition-all border border-indigo-500/30"
            >
              <FolderOpen size={14} />
              <span>ESCOLHER PASTA DA TRILHA</span>
            </button>
            <button
              type="button"
              disabled={!trail}
              onClick={handleClearTrail}
              className="flex items-center justify-center space-x-2 px-4 py-2.5 bg-slate-800 hover:bg-slate-700 disabled:bg-slate-900 disabled:text-ink-muted text-slate-200 font-bold text-[10px] uppercase tracking-widest rounded-xl transition-all border border-slate-700/50"
            >
              <Trash2 size={14} />
              <span>LIMPAR TRILHA</span>
            </button>
          </div>
        </div>

        {/* Fila de envio: por que um ativo continua «Pendente Nuvem». */}
        <div className="p-5 bg-slate-900/40 border border-slate-800/60 rounded-2xl flex flex-col space-y-3">
          <div className="flex items-center space-x-3">
            <div className="p-3 bg-sky-950/40 text-sky-400 rounded-full border border-sky-900/30">
              <UploadCloud className="w-6 h-6" />
            </div>
            <div className="flex-1">
              <h3 className="text-xs font-black uppercase text-slate-200 tracking-wider">Fila de Envio</h3>
              <p className="text-[9px] text-ink-muted font-bold uppercase tracking-wide mt-1">
                Separa o que está por enviar: outro contrato/filial, recuo, recusa da nuvem, regra fiscal e nunca tentados. Só lê.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={filaRunning}
            onClick={() => { void handleFilaDiagnostico(); }}
            className="flex items-center justify-center space-x-2 px-4 py-3 bg-sky-700 hover:bg-sky-600 disabled:bg-slate-800 disabled:text-ink-muted text-white font-bold text-[10px] uppercase tracking-widest rounded-xl transition-all border border-sky-600/20"
          >
            <UploadCloud size={14} />
            <span>{filaRunning ? '...' : 'DIAGNOSTICAR FILA'}</span>
          </button>
          <button
            type="button"
            disabled={relatorioRunning}
            onClick={() => { void handleRelatorioPendentes(); }}
            title="Lista nominal dos pendentes em CSV (só leitura)"
            className="flex items-center justify-center space-x-2 px-4 py-3 bg-slate-950/60 hover:bg-slate-900 disabled:bg-slate-900 disabled:text-ink-muted text-sky-200 font-bold text-[10px] uppercase tracking-widest rounded-xl transition-all border border-sky-800/60"
          >
            <Download size={14} />
            <span>{relatorioRunning ? '...' : 'RELATÓRIO DOS PENDENTES (CSV)'}</span>
          </button>
          {onOpenSyncManager && (
            <button
              id="dbm-open-sync-manager-btn"
              type="button"
              onClick={onOpenSyncManager}
              title="Abre o Gestor de Sincronização, com o painel «Ativos que ficam de fora»"
              className="flex items-center justify-center space-x-2 px-4 py-3 bg-sky-600 hover:bg-sky-500 text-white font-bold text-[10px] uppercase tracking-widest rounded-xl transition-all border border-sky-400/30"
            >
              <UploadCloud size={14} />
              <span>ABRIR O GESTOR DE SINCRONIZAÇÃO</span>
            </button>
          )}
          {onOpenSyncManager && (
            <p className="text-[8px] font-bold text-ink-muted uppercase tracking-widest leading-relaxed">
              O mesmo ecrã do «N por enviar» → Detalhes. Lá, «Ver ativos que ficam de fora» lista a chave, o motivo e o local encontrado (funciona em Base Local).
            </p>
          )}
          {filaDiag && (
            <div className="grid grid-cols-3 gap-2">
              <div className="px-2 py-2 bg-slate-950/40 border border-slate-800/60 rounded-lg">
                <p className="text-[8px] font-black uppercase tracking-wider text-slate-400">Por enviar</p>
                <p className="text-[11px] font-mono text-slate-100 mt-0.5">{filaDiag.total}</p>
              </div>
              <div className="px-2 py-2 bg-amber-950/30 border border-amber-900/30 rounded-lg">
                <p className="text-[8px] font-black uppercase tracking-wider text-amber-400">Em recuo</p>
                <p className="text-[11px] font-mono text-amber-100 mt-0.5">{filaDiag.emRecuo}</p>
              </div>
              <div className="px-2 py-2 bg-rose-950/30 border border-rose-900/30 rounded-lg">
                <p className="text-[8px] font-black uppercase tracking-wider text-rose-400">Recusados</p>
                <p className="text-[11px] font-mono text-rose-100 mt-0.5">{filaDiag.recusados}</p>
              </div>
            </div>
          )}
          {filaLines.length > 0 && (
            <div className="space-y-1 max-h-48 overflow-y-auto no-scrollbar">
              {filaLines.map((line, index) => (
                <p key={`fila-${index}`} className="text-[9px] font-mono text-slate-300 break-words">{line}</p>
              ))}
            </div>
          )}
        </div>

        {/* Valor de aquisição a zero: o que falta no ficheiro vs. o que a leitura perdeu. */}
        <div className="p-5 bg-slate-900/40 border border-slate-800/60 rounded-2xl flex flex-col space-y-3">
          <div className="flex items-center space-x-3">
            <div className="p-3 bg-amber-950/40 text-amber-400 rounded-full border border-amber-900/30">
              <FileSpreadsheet className="w-6 h-6" />
            </div>
            <div className="flex-1">
              <h3 className="text-xs font-black uppercase text-slate-200 tracking-wider">Valor de Aquisição</h3>
              <p className="text-[9px] text-ink-muted font-bold uppercase tracking-wide mt-1">
                Lista os ativos com valor a zero e o texto original da planilha. Diz se o valor falta no ficheiro ou se a leitura o perdeu. Só lê.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={valorZeroRunning}
            onClick={() => { void handleRelatorioValorZero(); }}
            title="Lista em CSV: chave, filial, etiqueta, coluna numérica, texto da planilha e causa"
            className="flex items-center justify-center space-x-2 px-4 py-3 bg-amber-700 hover:bg-amber-600 disabled:bg-slate-800 disabled:text-ink-muted text-white font-bold text-[10px] uppercase tracking-widest rounded-xl transition-all border border-amber-600/20"
          >
            <Download size={14} />
            <span>{valorZeroRunning ? '...' : 'RELATÓRIO DE VALOR A ZERO (CSV)'}</span>
          </button>
          {valorZeroResumo && (
            <div className="grid grid-cols-2 gap-2">
              <div className="px-2 py-2 bg-slate-950/40 border border-slate-800/60 rounded-lg">
                <p className="text-[8px] font-black uppercase tracking-wider text-slate-400">Falta no ficheiro</p>
                <p className="text-[11px] font-mono text-slate-100 mt-0.5">{valorZeroResumo.ficheiro}</p>
              </div>
              <div className="px-2 py-2 bg-rose-950/30 border border-rose-900/30 rounded-lg">
                <p className="text-[8px] font-black uppercase tracking-wider text-rose-400">Leitura perdeu</p>
                <p className="text-[11px] font-mono text-rose-100 mt-0.5">{valorZeroResumo.leitura}</p>
              </div>
            </div>
          )}
          {valorZeroLines.length > 0 && (
            <div className="space-y-1 max-h-48 overflow-y-auto no-scrollbar">
              {valorZeroLines.map((line, index) => (
                <p key={`valor-zero-${index}`} className="text-[9px] font-mono text-slate-300 break-words">{line}</p>
              ))}
            </div>
          )}
        </div>

        {/* Guardião suave de duplicidade por recno (Protheus sn1_recno) */}
        <div className="p-5 bg-slate-900/40 border border-slate-800/60 rounded-2xl flex flex-col space-y-3">
          <div className="flex items-center space-x-3">
            <div className="p-3 bg-cyan-950/40 text-cyan-400 rounded-full border border-cyan-900/30">
              <AlertTriangle className="w-6 h-6" />
            </div>
            <div className="flex-1">
              <h3 className="text-xs font-black uppercase text-slate-200 tracking-wider">Duplicidade por Recno</h3>
              <p className="text-[9px] text-ink-muted font-bold uppercase tracking-wide mt-1">
                Mesmo contrato + filial + sn1_recno com etiqueta, descrição ou valor diferentes. Só avisa.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={recnoRunning}
            onClick={handleRecnoCheck}
            className="flex items-center justify-center space-x-2 px-4 py-3 bg-cyan-700 hover:bg-cyan-600 disabled:bg-slate-800 disabled:text-ink-muted text-white font-bold text-[10px] uppercase tracking-widest rounded-xl transition-all border border-cyan-600/20"
          >
            <AlertTriangle size={14} />
            <span>{recnoRunning ? '...' : 'VERIFICAR RECNO'}</span>
          </button>
          {recnoCounts && (
            <div className="grid grid-cols-2 gap-2">
              <div className="px-2 py-2 bg-amber-950/30 border border-amber-900/30 rounded-lg">
                <p className="text-[8px] font-black uppercase tracking-wider text-amber-400">Linha seguinte</p>
                <p className="text-[10px] font-mono text-amber-100 mt-0.5">
                  {recnoCounts.linha} caso(s) · {recnoCounts.linhaRows} linha(s)
                </p>
              </div>
              <div className="px-2 py-2 bg-rose-950/30 border border-rose-900/30 rounded-lg">
                <p className="text-[8px] font-black uppercase tracking-wider text-rose-400">Origens diferentes</p>
                <p className="text-[10px] font-mono text-rose-100 mt-0.5">
                  {recnoCounts.origens} caso(s) · {recnoCounts.origensRows} linha(s)
                </p>
              </div>
            </div>
          )}
          <button
            type="button"
            disabled={!recnoReport}
            onClick={() => {
              if (!recnoReport) return;
              const fileName = downloadRecnoReportCsv(recnoReport);
              addLog(`[SRE_RECNO] CSV exportado: ${fileName}`);
              showRecoveryToast(`Relatório exportado: ${fileName}`, 'blue');
            }}
            className="flex items-center justify-center space-x-2 px-4 py-3 bg-slate-800 hover:bg-slate-700 disabled:bg-slate-900 disabled:text-ink-muted text-slate-100 font-bold text-[10px] uppercase tracking-widest rounded-xl transition-all border border-slate-700/50"
          >
            <Download size={14} />
            <span>EXPORTAR CSV</span>
          </button>
          {recnoLines.length > 0 && (
            <div className="space-y-1 max-h-40 overflow-y-auto no-scrollbar">
              {recnoLines.map((line, index) => (
                <p key={`recno-${index}`} className="text-[9px] font-mono text-slate-300 break-words">{line}</p>
              ))}
            </div>
          )}
        </div>

        {/* A1b — por que não leu? O Scanner regista as tentativas num ring em
            memória; aqui vê-se o agregado da sessão e limpa-se. */}
        <ScanDiagnosticsPanel />

        {/* Origem do inventariado: quantos conferidos têm prova do ecrã no
            `_history` e quantos ficaram sem prova. Só leitura. */}
        <OrigemHistoricoDiagnostico />

        {/* Diagnóstico de cópias repetidas: mesmo tenantid + filial + etiqueta.
            A limpeza por etiqueta foi removida. A limpeza que resta é a de
            cópias EXATAS (mesma primarykey + conteúdo idêntico), com backup. */}
        <div className="p-5 bg-slate-900/40 border border-slate-800/60 rounded-2xl flex flex-col space-y-3">
          <div className="flex items-center space-x-3">
            <div className="p-3 bg-amber-950/40 text-amber-400 rounded-full border border-amber-900/30">
              <Database className="w-6 h-6" />
            </div>
            <div className="flex-1">
              <h3 className="text-xs font-black uppercase text-slate-200 tracking-wider">Diagnóstico de Cópias</h3>
              <p className="text-[9px] text-ink-muted font-bold uppercase tracking-wide mt-1">
                Diagnóstico por etiqueta não apaga nada. A limpeza remove só a MESMA primarykey com conteúdo idêntico — bens distintos ficam.
              </p>
            </div>
          </div>
          <div className="grid grid-cols-1 gap-2">
            <button
              type="button"
              disabled={dedupRunning}
              onClick={() => handleDedupClick()}
              className="flex items-center justify-center space-x-2 px-4 py-3 bg-slate-700 hover:bg-slate-600 disabled:bg-slate-800 disabled:text-ink-muted text-white font-bold text-[10px] uppercase tracking-widest rounded-xl transition-all border border-slate-600/30"
            >
              <Database size={14} />
              <span>{dedupRunning ? '...' : 'DIAGNOSTICAR'}</span>
            </button>
            <button
              type="button"
              disabled={cleanupRunning}
              onClick={() => { void handleCleanupPreview(); }}
              className="flex items-center justify-center space-x-2 px-4 py-3 bg-amber-700 hover:bg-amber-600 disabled:bg-slate-800 disabled:text-ink-muted text-white font-bold text-[10px] uppercase tracking-widest rounded-xl transition-all border border-amber-600/30"
            >
              <Trash2 size={14} />
              <span>{cleanupRunning ? '...' : 'LIMPAR CÓPIAS EXATAS'}</span>
            </button>
            <button
              type="button"
              disabled={!lastCleanup || cleanupRestoring || cleanupRunning}
              onClick={() => { void handleCleanupRestore(); }}
              title={lastCleanup ? `Limpeza ${lastCleanup.id} · ${lastCleanup.removedTotal} linha(s)` : 'Sem limpeza para desfazer'}
              className="flex items-center justify-center space-x-2 px-4 py-3 bg-slate-800 hover:bg-slate-700 disabled:bg-slate-900 disabled:text-ink-muted text-slate-100 font-bold text-[10px] uppercase tracking-widest rounded-xl transition-all border border-slate-700/50"
            >
              <RefreshCw size={14} />
              <span>
                {cleanupRestoring
                  ? '...'
                  : lastCleanup
                    ? `DESFAZER LIMPEZA (${lastCleanup.removedTotal})`
                    : 'DESFAZER LIMPEZA'}
              </span>
            </button>
          </div>
          {dedupLines.length > 0 && (
            <div className="space-y-1 max-h-40 overflow-y-auto no-scrollbar">
              {dedupLines.map((line, index) => (
                <p key={`dedup-${index}`} className="text-[9px] font-mono text-slate-300 break-words">{line}</p>
              ))}
            </div>
          )}
          {cleanupLines.length > 0 && (
            <div className="space-y-1 max-h-40 overflow-y-auto no-scrollbar">
              {cleanupLines.map((line, index) => (
                <p key={`cleanup-${index}`} className="text-[9px] font-mono text-amber-200 break-words">{line}</p>
              ))}
            </div>
          )}
        </div>

        {/* F7 — pacote de backup exportável e verificado (todas as tabelas). */}
        <div className="p-5 bg-slate-900/40 border border-slate-800/60 rounded-2xl flex flex-col items-center text-center space-y-4">
          <div className="p-3 bg-emerald-950/40 text-emerald-400 rounded-full border border-emerald-900/30">
            <ShieldCheck className="w-6 h-6" />
          </div>
          <div>
            <h3 className="text-xs font-black uppercase text-slate-200 tracking-wider">Pacote de Backup Verificado</h3>
            <p className="text-[9px] text-ink-muted font-bold uppercase tracking-wide mt-1">
              Todas as tabelas locais, com contagem e SHA-256 por tabela e do pacote. Restauro recusa hash que não confira
            </p>
          </div>
          <button
            disabled={isUploading || isPurging}
            onClick={() => { void handleSecurityPackageExport(); }}
            className="w-full flex items-center justify-center space-x-2 px-6 py-3 bg-emerald-700 hover:bg-emerald-600 disabled:bg-slate-800 disabled:text-ink-muted text-white font-bold text-xs uppercase tracking-widest rounded-xl transition-all shadow-lg active:scale-98 cursor-pointer border border-emerald-500/30"
          >
            <ShieldCheck size={14} />
            <span>EXPORTAR PACOTE VERIFICADO</span>
          </button>
          {ultimoPacoteExportado && (
            <p className="w-full text-[9px] font-mono text-emerald-200 break-all bg-emerald-950/30 border border-emerald-900/40 rounded-lg px-2 py-1.5 text-left">
              Último pacote: {ultimoPacoteExportado}
            </p>
          )}
        </div>

        {/* F7 (2/2) — restauro do pacote verificado (relatório antes da escrita). */}
        <SecurityPackageRestore dbInstance={db} onRestored={handleSecurityPackageRestored} />

        {/* Reset da base de teste → dispositivo limpo para nova carga. */}
        <div className="p-5 bg-amber-950/20 border border-amber-900/40 rounded-2xl flex flex-col md:flex-row md:items-center gap-4">
          <div className="p-3 bg-amber-950/40 text-amber-400 rounded-full border border-amber-900/30 shrink-0">
            <RefreshCw className="w-6 h-6" />
          </div>
          <div className="flex-1">
            <h3 className="text-xs font-black uppercase text-amber-200 tracking-wider">Preparar Nova Carga</h3>
            <p className="text-[10px] text-amber-200/70 font-bold uppercase tracking-wide mt-1 leading-relaxed">
              Limpa a base local, o espelho virtual e a fila de âncoras por subir, e larga o selo de geração antigo.
              Use depois de reiniciar a base da nuvem (scripts/reset-test-database.sql) e antes de carregar a planilha;
              sem este passo o envio fica bloqueado pelo selo da nova geração.
              Restaurou um pacote desta base? Use «Adotar geração atual» em vez de limpar.
            </p>
          </div>
          <div className="flex flex-col gap-2 shrink-0">
            <button
              disabled={isUploading || isPurging}
              onClick={() => { void handlePrepareFreshLoad(); }}
              className="flex items-center justify-center space-x-2 px-5 py-3 font-bold text-xs uppercase tracking-widest rounded-xl transition-all shadow-lg border bg-amber-600 hover:bg-amber-700 text-white cursor-pointer border-amber-500/30 active:scale-98 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <RefreshCw size={14} />
              <span>{isPurging ? 'PREPARANDO...' : 'LIMPAR BASE LOCAL E ÂNCORAS'}</span>
            </button>
            <button
              disabled={isUploading || isPurging}
              onClick={() => { void handleAdoptCurrentGeneration(); }}
              className="flex items-center justify-center space-x-2 px-5 py-2.5 font-bold text-[10px] uppercase tracking-widest rounded-xl transition-all border bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer border-slate-600/50 active:scale-98 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <ShieldCheck size={13} />
              <span>ADOTAR GERAÇÃO ATUAL</span>
            </button>
          </div>
        </div>

        {/* Reconexão de Backup Físico Sandbox */}
        <div className="p-5 bg-slate-900/40 border border-slate-800/60 rounded-2xl flex flex-col items-center text-center space-y-4">
          <div className="p-3 bg-blue-950/40 text-blue-400 rounded-full border border-blue-900/30">
            <Database className="w-6 h-6" />
          </div>
          <div>
            <h3 className="text-xs font-black uppercase text-slate-200 tracking-wider">Reconexão Física Sandbox</h3>
            <p className="text-[9px] text-ink-muted font-bold uppercase tracking-wide mt-1">
              Recarregue a base de dados instantaneamente a partir do arquivo JSON baixado
            </p>
          </div>
          <button 
            disabled={isUploading || isPurging}
            onClick={handleBackupButtonClick}
            className="w-full flex items-center justify-center space-x-2 px-6 py-3 bg-blue-600 hover:bg-blue-500 disabled:bg-slate-800 disabled:text-ink-muted text-white font-bold text-xs uppercase tracking-widest rounded-xl transition-all shadow-lg active:scale-98 cursor-pointer border border-blue-500/20"
          >
            <UploadCloud size={14} />
            <span>RECONECTAR BACKUP FÍSICO (SANDBOX)</span>
          </button>
        </div>

        {/* Botão de Purga Segura */}
        <div className="p-5 bg-slate-900/40 border border-slate-800/60 rounded-2xl flex flex-col items-center text-center space-y-4">
          <div className="p-3 bg-red-950/40 text-red-400 rounded-full border border-red-900/30">
            <Trash2 className="w-6 h-6" />
          </div>
          <div>
            <h3 className="text-xs font-black uppercase text-slate-200 tracking-wider">Higienização Física</h3>
            <p className="text-[9px] text-ink-muted font-bold uppercase tracking-wide mt-1">
              Limpe todas as tabelas locais do dispositivo com segurança
            </p>
          </div>
          <button 
            disabled={isUploading || isPurging}
            onClick={() => {
              if (assetCount > 0) {
                setShowModal(true);
              } else {
                showRecoveryToast("⚠️ A BASE JÁ ENCONTRA-SE TOTALMENTE HIGIENIZADA E VAZIA.", "blue");
              }
            }}
            className={`w-full flex items-center justify-center space-x-2 px-6 py-3 font-bold text-xs uppercase tracking-widest rounded-xl transition-all shadow-lg border ${
              assetCount === 0 
                ? "bg-slate-950 text-ink-muted border-slate-900 cursor-not-allowed opacity-50" 
                : "bg-red-650 hover:bg-red-700 text-white cursor-pointer border-red-500/30 active:scale-98"
            }`}
          >
            <Trash2 size={14} />
            <span>{isPurging ? "EXECUTANDO PURGA..." : assetCount === 0 ? "BASE JÁ HIGIENIZADA" : "ZERAR BASE DE DADOS"}</span>
          </button>
        </div>

        {/* Espelhamento em Massa (Supabase) — Card */}
        <div className="p-5 bg-sky-950/20 border border-sky-800/40 rounded-2xl flex flex-col md:flex-row md:items-center gap-4">
          <div className="flex items-start gap-3 flex-1">
            <div className="p-3 bg-sky-950/40 text-sky-400 rounded-full border border-sky-900/30 shrink-0">
              <UploadCloud className="w-6 h-6" />
            </div>
            <div>
              <h3 className="text-xs font-black uppercase text-sky-200 tracking-wider">Espelhamento em Massa — Supabase</h3>
              <p className="text-[9px] text-slate-400 font-bold uppercase tracking-wide mt-1">
                Sobe a base carregada para a tabela <b>assets</b> da Nuvem em lotes de 500, preservando o <b>tenantid de cada ativo</b> exatamente como veio da planilha (tenant 100% da base — zero valor fixo).
              </p>
            </div>
          </div>
          <div className="md:w-64 shrink-0 w-full">
            <button
              type="button"
              onClick={enviarBaseParaNuvem}
              disabled={isUploading || isPurging || isMirroring || !isAdmin || assetCount === 0 || isInternalMode || !navigator.onLine}
              className="w-full flex items-center justify-center space-x-2 px-6 py-3 font-bold text-xs uppercase tracking-widest rounded-xl transition-all shadow-lg border bg-sky-950/40 hover:bg-sky-900/60 disabled:bg-slate-950 disabled:text-ink-muted disabled:cursor-not-allowed text-sky-300 border-sky-800/60 active:scale-95"
            >
              <UploadCloud size={14} />
              <span>
                {isMirroring
                  ? `SINCRONIZANDO: ${mirrorProgress}%`
                  : !isAdmin
                    ? "APENAS ADMIN"
                    : assetCount === 0
                      ? "BASE VAZIA"
                      : isInternalMode
                        ? "SUPABASE NÃO CONFIGURADO"
                        : !navigator.onLine
                          ? "SEM CONEXÃO"
                          : "ENVIAR BASE PARA A NUVEM"}
              </span>
            </button>
          </div>
          {cloudPushBlock.length > 0 && (
            <div
              role="alert"
              className="w-full md:basis-full rounded-xl border border-rose-800/60 bg-rose-950/30 px-3 py-2.5 space-y-1"
            >
              {cloudPushBlock.map((line, index) => (
                <p
                  key={`cloud-push-block-${index}`}
                  className={`font-mono break-words ${index === 0 ? 'text-[10px] font-black text-rose-300 uppercase tracking-wider' : 'text-[9px] text-rose-100'}`}
                >
                  {line}
                </p>
              ))}
            </div>
          )}
        </div>

        {/* Sessão do aparelho — inscrição por código (sync sem senha) */}
        <div className="md:col-span-2 p-5 bg-emerald-950/20 border border-emerald-800/40 rounded-2xl">
          <div className="flex items-start gap-3">
            <div className="p-3 bg-emerald-950/40 text-emerald-400 rounded-full border border-emerald-900/30 shrink-0">
              <Smartphone className="w-6 h-6" />
            </div>
            <div className="flex-1 min-w-0">
              <h3 className="text-xs font-black uppercase text-emerald-200 tracking-wider">Sessão do Aparelho — Envio Automático</h3>
              <p className="text-[9px] text-slate-400 font-bold uppercase tracking-wide mt-1">
                Este telemóvel trabalha com a sua própria sessão. Em campo não precisa de escrever a senha da nuvem.
              </p>
              <p className={`mt-2 text-[10px] font-mono uppercase tracking-wider ${aparelho?.estado === 'inscrito' ? 'text-emerald-300' : 'text-amber-300'}`}>
                {aparelho ? descreverAparelho(aparelho.estado, aparelho.aparelho) : 'A verificar o aparelho...'}
              </p>
              {aparelho?.estado === 'inscrito' && aparelho.aparelho?.label && (
                <p className="text-[8px] font-mono text-ink-muted uppercase tracking-wider mt-1">
                  Etiqueta: {aparelho.aparelho.label}
                </p>
              )}
            </div>
          </div>

          {aparelho && precisaDeCodigo(aparelho.estado) && (
            <div className="mt-3 grid grid-cols-1 md:grid-cols-3 gap-2">
              <input
                type="text"
                inputMode="text"
                autoComplete="off"
                placeholder={`Código (${CODIGO_INSCRICAO_TAMANHO} caracteres)`}
                value={codigoInscricao}
                onChange={(e) => { setCodigoInscricao(normalizarCodigoInscricao(e.target.value)); setErroInscricao(null); }}
                className="w-full px-3 py-2 bg-slate-950 border border-emerald-800/60 rounded-xl text-xs font-mono uppercase text-slate-100 placeholder-slate-500 focus:outline-none focus:border-emerald-500"
              />
              <input
                type="text"
                autoComplete="off"
                placeholder="Etiqueta (ex.: MOTO G54 · Joao)"
                value={etiquetaAparelho}
                onChange={(e) => setEtiquetaAparelho(e.target.value)}
                className="w-full px-3 py-2 bg-slate-950 border border-emerald-800/60 rounded-xl text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-emerald-500"
              />
              <button
                type="button"
                onClick={() => { void inscreverAparelhoNoContrato(); }}
                disabled={isInscrevendo || !codigoDeInscricaoValido(codigoInscricao)}
                className="flex items-center justify-center space-x-2 px-4 py-2 rounded-xl border bg-emerald-950/40 hover:bg-emerald-900/60 disabled:bg-slate-950 disabled:text-ink-muted disabled:cursor-not-allowed text-emerald-300 border-emerald-800/60 text-[9px] font-black uppercase tracking-widest transition-all active:scale-95"
              >
                <KeyRound size={14} />
                <span>{isInscrevendo ? 'INSCREVENDO...' : 'INSCREVER APARELHO'}</span>
              </button>
            </div>
          )}

          {erroInscricao && (
            <p className="mt-2 text-[9px] text-rose-300 font-bold uppercase">{erroInscricao}</p>
          )}

          {aparelho && !precisaDeCodigo(aparelho.estado) && aparelho.estado !== 'inscrito' && (
            <button
              type="button"
              onClick={() => { void carregarAparelho(); }}
              className="mt-3 flex items-center space-x-2 px-4 py-2 rounded-xl border bg-slate-900 hover:bg-slate-800 text-slate-300 border-slate-700 text-[9px] font-black uppercase tracking-widest transition-all active:scale-95"
            >
              <RefreshCw size={12} />
              <span>Tentar outra vez</span>
            </button>
          )}
        </div>
      </div>

      {/* 5. Terminal de Diagnóstico SRE */}
      <div className={`bg-slate-950 border border-slate-900 overflow-hidden shadow-xl ${isLogExpanded ? 'fixed inset-0 z-[9998] flex flex-col' : 'rounded-xl mt-auto'}`}>
        <div className="bg-slate-900/80 px-4 py-2 flex items-center justify-between border-b border-slate-900">
          <div className="flex items-center space-x-2">
            <Terminal size={12} className="text-slate-400" />
            <span className="text-[9px] font-black text-slate-400 uppercase tracking-widest">
              SRE Diagnostics Monitor
            </span>
          </div>
          <div className="flex items-center space-x-3">
            <button type="button" onClick={() => { void exportDiagnosticPackage(); }} className="text-slate-400 hover:text-slate-200 active:scale-95" aria-label="Exportar pacote de diagnóstico" title="Exportar pacote de diagnóstico">
              <Download size={14} />
            </button>
            <button type="button" onClick={copyConsoleLogs} className="text-slate-400 hover:text-slate-200 active:scale-95" aria-label="Copiar log (redigido para partilha)" title="Copiar log (redigido para partilha)">
              {logCopied ? <Check size={14} className="text-emerald-400" /> : <Copy size={14} />}
            </button>
            <button type="button" onClick={() => setIsLogExpanded(v => !v)} className="text-slate-400 hover:text-slate-200 active:scale-95" aria-label={isLogExpanded ? 'Fechar tela cheia' : 'Abrir em tela cheia'}>
              {isLogExpanded ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
            </button>
            <div className="flex space-x-1">
              <span className="w-2 h-2 rounded-full bg-slate-800 block"></span>
              <span className="w-2 h-2 rounded-full bg-slate-800 block"></span>
              <span className="w-2 h-2 rounded-full bg-slate-800 block"></span>
            </div>
          </div>
        </div>
        
        {/* Protocolo fixo: a versão é sempre a PRIMEIRA linha do SRE. */}
        <div className="px-4 py-1.5 bg-slate-950 border-b border-slate-900 font-mono text-[9px] uppercase tracking-wider flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className="font-black text-emerald-300 break-all">{SRE_PROTOCOL_LINE}</span>
          <span className="text-ink-muted">·</span>
          <span className="text-sky-300 break-all">{formatBasesLine(assetCount, cloudBase)}</span>
        </div>

        <div className={`p-4 font-mono text-[9px] leading-relaxed text-emerald-400 bg-slate-950/90 overflow-y-auto space-y-1 ${isLogExpanded ? 'flex-1 text-xs' : 'h-[120px]'}`}>
          {consoleLogs.map((log, index) => (
            <div key={index} className="whitespace-pre-wrap">{log}</div>
          ))}
        </div>
      </div>

      {/* Confirmation Modal */}
      {showModal && (
        <div className="fixed inset-0 bg-slate-950/80 backdrop-blur-sm z-[9999] flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl max-w-sm w-full p-6 shadow-2xl space-y-6">
            <div className="flex items-start gap-4">
              <div className="p-3 bg-red-950 text-red-500 rounded-xl border border-red-900/50">
                <AlertTriangle className="w-6 h-6 animate-pulse" />
              </div>
              <div className="space-y-1">
                <h3 className="text-xs font-black uppercase text-slate-100 tracking-wider">Higienização Física</h3>
                <p className="text-[8px] text-ink-muted uppercase font-bold tracking-widest">SRE & Governança de I/O</p>
              </div>
            </div>
            
            <p className="text-[10px] text-slate-300 leading-relaxed font-bold uppercase">
              Esta operação é <span className="text-red-500">IRREVERSÍVEL</span>. Ela irá apagar todos os ativos e registros de auditoria salvos no disco local do dispositivo. Deseja realmente prosseguir com o reset estrutural do banco?
            </p>

            <div className="flex gap-3 pt-2">
              <button
                type="button"
                onClick={() => {
                  setShowModal(false);
                  addLog("[SRE GESTOR] Operação cancelada pelo operador.");
                }}
                className="flex-1 py-3 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl font-bold text-[9px] uppercase tracking-wider transition-all border border-slate-700 active:scale-95 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={async () => {
                  setShowModal(false);
                  await handleCompleteDatabasePurge();
                }}
                className="flex-1 py-3 bg-red-650 hover:bg-red-700 text-white rounded-xl font-bold text-[9px] uppercase tracking-wider transition-all border border-red-500 active:scale-95 cursor-pointer"
              >
                Confirmar Reset
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Entrada na nuvem para o envio em massa (BASE LOCAL hermética) */}
      {cloudLogin && (
        <div className="fixed inset-0 bg-slate-950/80 backdrop-blur-sm z-[9999] flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-sky-800/60 rounded-2xl max-w-sm w-full p-6 shadow-2xl space-y-5">
            <div className="flex items-start gap-4">
              <div className="p-3 bg-sky-950 text-sky-400 rounded-xl border border-sky-900/50">
                <UploadCloud className="w-6 h-6" />
              </div>
              <div className="space-y-1">
                <h3 className="text-xs font-black uppercase text-slate-100 tracking-wider">Entrar na Nuvem para Enviar</h3>
                <p className="text-[8px] text-ink-muted uppercase font-bold tracking-widest">
                  O modo não muda — a nuvem só é contactada agora.
                </p>
              </div>
            </div>

            <div className="space-y-3">
              <input
                type="email"
                autoComplete="username"
                placeholder="E-mail da nuvem"
                value={cloudLogin.email}
                onChange={(e) => setCloudLogin({ ...cloudLogin, email: e.target.value, error: null })}
                className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-xl text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-sky-500"
              />
              <input
                type="password"
                autoComplete="current-password"
                placeholder="Senha da nuvem"
                value={cloudLogin.password}
                onChange={(e) => setCloudLogin({ ...cloudLogin, password: e.target.value, error: null })}
                className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-xl text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-sky-500"
              />
              {cloudLogin.error && (
                <p className="text-[9px] text-rose-300 font-bold uppercase">{cloudLogin.error}</p>
              )}
            </div>

            <div className="flex gap-3 pt-2">
              <button
                type="button"
                onClick={() => {
                  setCloudLogin(null);
                  addLog('[SRE_CLOUD] Envio em massa cancelado pelo operador.');
                }}
                className="flex-1 py-3 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl font-bold text-[9px] uppercase tracking-wider transition-all border border-slate-700 active:scale-95 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => { void confirmarEntradaNaNuvem(); }}
                disabled={isOpeningCloudSession}
                className="flex-1 py-3 bg-sky-650 hover:bg-sky-700 text-white rounded-xl font-bold text-[9px] uppercase tracking-wider transition-all border border-sky-500 active:scale-95 cursor-pointer disabled:opacity-50"
              >
                {isOpeningCloudSession ? 'ENTRANDO...' : 'Entrar e enviar'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirmação da limpeza de cópias EXATAS (mesma primarykey + conteúdo) */}
      {showCleanupModal && cleanupPlan && (
        <div className="fixed inset-0 bg-slate-950/80 backdrop-blur-sm z-[9999] flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-amber-800/60 rounded-2xl max-w-sm w-full p-6 shadow-2xl space-y-5">
            <div className="flex items-start gap-4">
              <div className="p-3 bg-amber-950 text-amber-400 rounded-xl border border-amber-900/50">
                <AlertTriangle className="w-6 h-6" />
              </div>
              <div className="space-y-1">
                <h3 className="text-xs font-black uppercase text-slate-100 tracking-wider">Limpar cópias exatas</h3>
                <p className="text-[8px] text-ink-muted uppercase font-bold tracking-widest">
                  {cleanupPlan.tenantid || 'TODOS OS CONTRATOS (sem cruzar contratos)'}
                </p>
              </div>
            </div>

            <div className="space-y-1.5 font-mono text-[10px] text-slate-300">
              {cleanupPlan.tables.map((table) => (
                <p key={`cleanup-plan-${table.table}`}>
                  {table.table}: {table.before} → <span className="text-emerald-300">{table.after}</span> · {table.removed} cópia(s)
                </p>
              ))}
              <p className="pt-1 text-emerald-300">
                Ativos distintos preservados: {cleanupPlan.distinctBefore} → {cleanupPlan.distinctAfter}
              </p>
              {cleanupPlan.skippedDifferentContent > 0 && (
                <p className="text-amber-300">
                  Intocados (conteúdo diferente): {cleanupPlan.skippedDifferentContent} grupo(s)
                </p>
              )}
            </div>

            <p className="text-[10px] text-slate-300 leading-relaxed font-bold uppercase">
              Remove só a MESMA <span className="text-amber-300">primarykey</span> com conteúdo idêntico. O backup é gravado na mesma transação e o botão <span className="text-amber-300">DESFAZER LIMPEZA</span> devolve as linhas.
            </p>

            <div className="flex gap-3 pt-2">
              <button
                type="button"
                onClick={() => {
                  setShowCleanupModal(false);
                  addLog('[SRE_DEDUP] Limpeza de cópias exatas cancelada pelo operador.');
                }}
                className="flex-1 py-3 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl font-bold text-[9px] uppercase tracking-wider transition-all border border-slate-700 active:scale-95 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => { void handleCleanupConfirm(); }}
                className="flex-1 py-3 bg-amber-700 hover:bg-amber-600 text-white rounded-xl font-bold text-[9px] uppercase tracking-wider transition-all border border-amber-500 active:scale-95 cursor-pointer"
              >
                Confirmar Limpeza
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
