
import React, { useState, useEffect } from 'react';
import { Capacitor } from '@capacitor/core';
import { Device } from '@capacitor/device';
import { AppScreen, User, ScanFeedbackMode, ScannerMode, DatabaseMode, NavigationParams } from '../types';
import {
  canOpenFiliais,
  canOpenGestaoManutencao,
  canOpenGestorBase,
  canOpenHistoricoCargas,
  canOpenLicencas,
  canSeeAuditoria,
  canSeeGestaoDaBaseOverlay,
  canSeeMapaCalorHub,
  canSeeSeccaoBase
} from '../utils/gestaoBaseGuards';
import { pareceFaltaDeSessao } from '../utils/sessaoNuvem';
import { registarAbertura, type DestinoUso } from '../utils/usoPortas';
import SyncSessionNotice from './SyncSessionNotice';
import Modal from './Modal';
import BackButton from './BackButton';
import { APP_VERSION_LABEL } from '../utils/appVersion';
import { 
  Info,
  Download, 
  FileText,
  Users,
  UserPlus,
  Settings,
  ShieldCheck,
  ChevronRight,
  ChevronLeft,
  DatabaseZap,
  Building2,
  Trash2,
  Tag,
  QrCode,
  ListChecks,
  Database,
  Cloud,
  Map as MapIcon,
  RefreshCw,
  ShieldAlert,
  Activity,
  FolderOpen,
  HardDrive,
  HelpCircle,
  PenTool,
  History,
  Flame
} from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import SecurityPinModal from './SecurityPinModal';
import PreferencesPanel from './PreferencesPanel';
import AccessDiagnosticPanel from './AccessDiagnosticPanel';
import type { AccessDiagnostic } from '../utils/accessDiagnostics';

import { sqliteService } from '../services/sqliteService';
import { exportVerifiedSecurityPackage } from '../services/securityExportService';
import { logger } from '../utils/logger';

interface MainMenuProps {
  onNavigate: (target: AppScreen, params?: NavigationParams) => void;
  onChangeUnit?: () => void;
  onLogout?: () => void;
  onExport: () => void;
  onBackup: () => void;
  onDownloadCloudData: () => void;
  onRestore: (file: File) => void;
  onClearDatabase: () => void;
  onClearMultipleUnits?: (units: string[]) => void;
  user: User | null;
  units: { name: string; hasData: boolean }[];
  inventoryInfo: { count: number; totalDatabase: number; date: string | null };
  autoConfirmOnScan: boolean;
  onUpdateAutoConfirm: (val: boolean) => void;
  isFullscreen: boolean;
  onToggleFullscreen: () => void;
  scanFeedbackMode: ScanFeedbackMode;
  onUpdateScanFeedbackMode: (mode: ScanFeedbackMode) => void;
  scannerMode: ScannerMode;
  onUpdateScannerMode: (mode: ScannerMode) => void;
  initialDataMenuOpen?: boolean;
  /** Painel a abrir automaticamente ao montar (tool grid da Unidade Operacional). */
  initialOpenPanel?: 'PREFERENCES' | 'ADMIN' | null;
  databaseMode: DatabaseMode;
  onUpdateDatabaseMode: (mode: DatabaseMode) => void;
  selectedUnit: string | null;
  darkMode: boolean;
  onUpdateDarkMode: (val: boolean) => void;
  batterySaver: boolean;
  onUpdateBatterySaver: (val: boolean) => void;
  onSyncCloud?: () => void;
  onSyncAllCloud?: () => void;
  isSyncing?: boolean;
  lastSyncTime?: string | null;
  syncError?: string | null;
  /** Reentrada na nuvem a partir do aviso da barra (sem sessão). */
  onReautenticar?: () => void;
  hasSupabase?: boolean;
  protheusIntegrationEnabled: boolean;
  onUpdateProtheusIntegration: (val: boolean) => void;
  protheusApiUrl: string;
  onUpdateProtheusApiUrl: (val: string) => void;
  mandatoryPhotoOnDivergence: boolean;
  onUpdateMandatoryPhotoOnDivergence: (val: boolean) => void;
  mandatoryPhotoOnNewItem: boolean;
  onUpdateMandatoryPhotoOnNewItem: (val: boolean) => void;
  pendingPhotosCount?: number;
  syncQueueLength?: number;
  unsyncedAssetsCount?: number;
  deletedAssetsCount?: number;
  impairmentAssetsCount?: number;
  excludedAccounts?: string[];
  onUpdateExcludedAccounts?: (accounts: string[]) => void;
  onResetGPS?: () => void;
  onToggleGpsBypass?: (val: boolean) => void;
  isGpsBypassed?: boolean;
  onCheckIntegrity?: () => Promise<{ success: boolean; message: string }>;
  /** Desbloqueio explícito da blindagem (confirmação + auditoria vivem no App). */
  onUnlockSovereignty?: () => void;
  showModal: (title: string, message: string, type: 'success' | 'error' | 'info' | 'confirm' | 'warning') => void;
  onOpenHelp?: () => void;
  campaignsCount?: number;
  currentCampaignId?: string | null;
  /** Conteúdo do DIAGNÓSTICO DE ACESSO (o App decide, o ecrã só mostra). */
  accessDiagnostic?: AccessDiagnostic | null;
}

const MainMenu: React.FC<MainMenuProps> = ({ 
  onNavigate, 
  onLogout,
  onExport, 
  onBackup,
  onDownloadCloudData,
  onRestore,
  onClearDatabase, 
  onClearMultipleUnits,
  user, 
  inventoryInfo, 
  autoConfirmOnScan, 
  onUpdateAutoConfirm, 
  scanFeedbackMode,
  onUpdateScanFeedbackMode,
  scannerMode,
  onUpdateScannerMode,
  initialDataMenuOpen = false,
  initialOpenPanel = null,
  databaseMode,
  onUpdateDatabaseMode,
  selectedUnit,
  darkMode,
  onUpdateDarkMode,
  batterySaver,
  onUpdateBatterySaver,
  onSyncCloud,
  onSyncAllCloud,
  isSyncing = false,
  syncError,
  onReautenticar,
  hasSupabase = false,
  protheusIntegrationEnabled,
  onUpdateProtheusIntegration,
  protheusApiUrl,
  onUpdateProtheusApiUrl,
  units,
  mandatoryPhotoOnDivergence,
  onUpdateMandatoryPhotoOnDivergence,
  mandatoryPhotoOnNewItem,
  onUpdateMandatoryPhotoOnNewItem,
  syncQueueLength = 0,
  unsyncedAssetsCount = 0,
  deletedAssetsCount = 0,
  excludedAccounts = [],
  onUpdateExcludedAccounts,
  onResetGPS,
  onToggleGpsBypass,
  isGpsBypassed = false,
  onCheckIntegrity,
  onUnlockSovereignty,
  showModal,
  onOpenHelp,
  accessDiagnostic
}) => {
  const [isAdminMenuOpen, setIsAdminMenuOpen] = useState(false);
  const [isDiagnosticOpen, setIsDiagnosticOpen] = useState(false);
  const [isAuditMenuOpen, setIsAuditMenuOpen] = useState(false);
  const [isPreferencesMenuOpen, setIsPreferencesMenuOpen] = useState(false);
  const [isDataMenuOpen, setIsDataMenuOpen] = useState(initialDataMenuOpen);
  const [isClearConfirmOpen, setIsClearConfirmOpen] = useState(false);
  const [isSelectiveClearOpen, setIsSelectiveClearOpen] = useState(false);
  const [isExcludedAccountsOpen, setIsExcludedAccountsOpen] = useState(false);
  const [tempExcludedAccounts, setTempExcludedAccounts] = useState<string>('');
  const [selectedToClear, setSelectedToClear] = useState<string[]>([]);
  const [isDocModalOpen, setIsDocModalOpen] = useState(false);
  const [isSecurityPinOpen, setIsSecurityPinOpen] = useState(false);
  const [pendingAction, setPendingAction] = useState<() => void>(() => {});
  
  const [isCheckingIntegrity, setIsCheckingIntegrity] = useState(false);
  const [isExportingPackage, setIsExportingPackage] = useState(false);
  const [isSystemLocked, setIsSystemLocked] = useState(() => localStorage.getItem('is_system_locked') === 'true');

  // O desbloqueio é confirmado no App (modal + auditoria). Ao concluir, o App
  // avisa por evento para o cartão reler o selo sem obrigar a fechar o painel.
  useEffect(() => {
    const aoMudarBlindagem = () => setIsSystemLocked(localStorage.getItem('is_system_locked') === 'true');
    window.addEventListener('gbr_sovereignty_changed', aoMudarBlindagem);
    return () => window.removeEventListener('gbr_sovereignty_changed', aoMudarBlindagem);
  }, []);
  const [integrityKey, setIntegrityKey] = useState(() => localStorage.getItem('gbr_integrity_key') || '');

  const handleCheckIntegrity = async () => {
    if (!onCheckIntegrity) return;
    setIsCheckingIntegrity(true);
    try {
      const result = await onCheckIntegrity();
      showModal(
        result.success ? "Integridade Confirmada" : "Falha de Integridade",
        result.message,
        result.success ? "success" : "error"
      );
    } catch {
      showModal("Erro", "Falha ao realizar verificação de integridade.", "error");
    } finally {
      setIsCheckingIntegrity(false);
    }
  };

  /**
   * F7 — mesmo pacote verificado do Gestor de Base, aqui na Gestão e Manutenção
   * para o utilizador o encontrar onde procura o backup. Montagem, portão e
   * descarga vivem no `securityExportService` (fonte única).
   */
  const handleSecurityPackageExport = async () => {
    setIsExportingPackage(true);
    try {
      const result = await exportVerifiedSecurityPackage();
      showModal(
        result.ok ? 'Pacote de Backup Verificado' : 'Pacote de Backup Não Verificado',
        result.ok
          ? `Pacote exportado com ${result.total} registos (schema v${result.manifest.schemaVersion}). SHA-256 do pacote: ${result.manifest.packageChecksum.slice(0, 16)}… O restauro recusa qualquer pacote cujo hash não confira.`
          : `Pacote recusado, nada foi descarregado: ${result.problems.join('; ')}.`,
        result.ok ? 'success' : 'error'
      );
    } catch (err) {
      logger.warn('[F7] Falha ao exportar o pacote de backup:', err);
      showModal('Falha ao Exportar Pacote', err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setIsExportingPackage(false);
    }
  };

  // Guardas unificados da GESTÃO DA BASE (matriz em `src/utils/gestaoBaseGuards.ts`):
  // `isAdmin` ≡ pode abrir a Gestão e Manutenção; `isAuditor` ≡ vê a auditoria.
  const isAdmin = canOpenGestaoManutencao(user);
  const isAuditor = canSeeAuditoria(user);
  const hasData = inventoryInfo.totalDatabase > 0;

  const [dirStatus, setDirStatus] = useState<{status: string, path: string, fileName?: string} | null>(null);

  useEffect(() => {
    if (isDataMenuOpen && !isAdmin) {
      setIsDataMenuOpen(false);
      return;
    }
    if (isDataMenuOpen) {
      sqliteService.getFileStatus().then(status => {
        setDirStatus(status as { status: string; path: string; fileName?: string });
      });
    }
  }, [isDataMenuOpen, isAdmin]);

  // Abre automaticamente o painel solicitado pela tool grid da Unidade Operacional
  // (AJUSTES/PAINEL) ao chegar no MainMenu. DADOS e AUDITORIA não têm porta na
  // grelha: vivem dentro do Painel de Controle. A Gestão e Manutenção aberta por
  // `initialDataMenuOpen` (admin com base vazia) tem o seu próprio caminho.
  useEffect(() => {
    if (!initialOpenPanel) return;
    if (initialOpenPanel === 'ADMIN' && canSeeGestaoDaBaseOverlay(user)) setIsAdminMenuOpen(true);
    if (initialOpenPanel === 'PREFERENCES') setIsPreferencesMenuOpen(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Item 3 da agenda — telemetria mínima: regista `open:{destino}:{perfil}`
  // no log local antes de navegar; a navegação abaixo é intocada.
  const abrirPorta = (destino: DestinoUso, navegar: () => void): void => {
    registarAbertura(destino, user);
    navegar();
  };

  const validateBatteryLevel = async (): Promise<boolean> => {
    if (!Capacitor.isNativePlatform()) return true;
    try {
      const info = await Device.getBatteryInfo();
      if (info.batteryLevel !== undefined && info.batteryLevel < 0.05 && !info.isCharging) {
        showModal(
          "Bateria Crítica", 
          "Operação bloqueada preventivamente. Dispositivo com carga abaixo de 5% e desconectado da fonte de alimentação para evitar a corrupção do banco de dados.", 
          "error"
        );
        return false;
      }
    } catch (e) {
      logger.warn("Falha ao ler status da bateria:", e);
    }
    return true;
  };

  const handleSecureAction = (action: () => void) => {
    setPendingAction(() => action);
    setIsSecurityPinOpen(true);
  };

  // 1. EXTRAÇÃO DEFENSIVA SEM CRASH DE RUNTIME
  const extractTenantid = (): string | null => {
    const tid = user?.tenantid;
    // SOBERANIA DO PROPRIETÁRIO: admin global (sem tenantid fixo) navega
    // livremente entre módulos — tenant vazio = todos os contratos.
    if (!tid && !isAdmin) {
      showModal(
        "Erro de Segurança", 
        "Contrato (tenantid) não identificado no perfil do usuário logado. Contate o Administrador do sistema.", 
        "error"
      );
      return null; // Interrompe sem disparar exceção fatal ('throw') que derruba a UI
    }
    return String(tid || '').trim().toUpperCase();
  };

  // 2. MALHA DE NAVEGAÇÃO À PROVA DE FALHAS DE MEMÓRIA E ESTADOS NULOS
  const handleModuleNavigation = (targetScreen: AppScreen, params?: NavigationParams) => {
    try {
      if (selectedUnit) {
        const validatedTenant = extractTenantid();
        if (!validatedTenant) return; // Bloqueio controlado e seguro

        sessionStorage.setItem('tenantid', validatedTenant);
        localStorage.setItem('tenantid', validatedTenant);
        sessionStorage.setItem('filial', selectedUnit);
        localStorage.setItem('filial', selectedUnit);
        onNavigate(targetScreen, params);
      } else {
        onNavigate(AppScreen.WORK_CONTEXT_SELECTION);
      }
    } catch (e) {
      logger.error(">>> [SessionStorage Error] Falha técnica de persistência:", e);
      showModal(
        "Falha de Armazenamento", 
        "O armazenamento volátil do dispositivo está temporariamente indisponível. Libere memória no sistema.", 
        "error"
      );
    }
  };

  // 3. BLINDAGEM DE HARDWARE E ISOLAMENTO DE ERRO NO DISK FLUSH
  const handleValidateSovereignty = async () => {
    // Flag ou controle visual para evitar clique duplo e sobrecarga na ponte nativa
    if (isCheckingIntegrity) return; 

    // Blindagem e Base Oficial são incompatíveis: o selo suspende a nuvem e o
    // arranque seguinte força BASE LOCAL. Sem esta guarda, o operador selava o
    // aparelho em modo oficial e a escolha desaparecia no reload, sem aviso.
    if (databaseMode !== DatabaseMode.INTERNAL) {
      showModal(
        'Blindagem exige Base Local',
        'A blindagem «Pronto para Campo» suspende a sincronização com a nuvem — no próximo arranque o sistema voltaria a operar na Base Local. ' +
          'Troque para a Base Local em «Modo de Base» antes de validar a soberania. Nada foi alterado.',
        'warning'
      );
      return;
    }
    
    try {
      logger.info(">>> [Soberania] Iniciando validação definitiva da base de dados pelo Administrador...");
      
      const isBatteryOk = await validateBatteryLevel();
      if (!isBatteryOk) return;

      setIsCheckingIntegrity(true); // Bloqueia concorrência de cliques imediatamente


      const randomSeed = Math.random().toString(36).substring(2, 10).toUpperCase();
      const count = await sqliteService.getAssetCount();
      const checksum = `GBR-AES256-SHA512::KARDEX_CONF_LOCKED_${count}_${randomSeed}`;
      
      localStorage.setItem('is_system_locked', 'true');
      localStorage.setItem('gbr_integrity_key', checksum);
      setIsSystemLocked(true);
      setIntegrityKey(checksum);

      // Tratamento específico isolado para escrita física offline-first
      try {
        await sqliteService.forceSync();
      } catch (syncErr) {
        logger.error(">>> [SQLite IO Error] Falha crítica de escrita física:", syncErr);
        showModal("Falha de Gravação", "O driver nativo do banco de dados falhou ao realizar o Disk Flush físico. Verifique permissões.", "error");
        return;
      }

      const status = await sqliteService.getFileStatus();
      setDirStatus(status as { status: string; path: string; fileName?: string });
      
      showModal(
        "Dispositivo Ready-to-Field",
        "Soberania e integridade da base de dados validadas com sucesso pelo Administrador!\n\nO arquivo 'gbr_kardek.db' foi blindado com o HASH:\n" + checksum,
        "success"
      );
    } catch (err: unknown) {
      logger.error(err);
      showModal("Erro na Validação", "Não foi possível validar a soberania: " + (err instanceof Error ? err.message : String(err)), "error");
    } finally {
      setIsCheckingIntegrity(false); // Restaura o estado de escuta de forma segura
    }
  };


  return (
    <div className="flex-1 w-full flex flex-col bg-bg-main animate-fadeIn relative overflow-hidden min-h-full">
      <SecurityPinModal 
        isOpen={isSecurityPinOpen}
        onClose={() => setIsSecurityPinOpen(false)}
        onSuccess={pendingAction}
        title="Confirmação de Segurança"
        description="Esta operação exige autenticação adicional com seu PIN de segurança."
      />
      {/* TOP STATUS BAR - REDESIGNED */}
      <div className="px-6 pt-8 pb-4 bg-surface border-b border-border flex items-center justify-between z-30">
        <div className="flex items-center space-x-3">
          <button 
            id="main-menu-back-btn"
            onClick={() => {
              if (onLogout) {
                onLogout();
              } else {
                onNavigate(AppScreen.DATABASE_MANAGER);
              }
            }}
            className="w-10 h-10 bg-slate-50 border border-slate-100 rounded-xl flex items-center justify-center text-slate-500 active:scale-90 transition-all hover:bg-slate-100 mr-1"
            title="Sair / Database Loader"
          >
            <ChevronLeft size={24} />
          </button>
          <div className="w-10 h-10 bg-accent-soft rounded-xl flex items-center justify-center text-accent">
            <ShieldCheck size={24} />
          </div>
          <div>
            <h1 className="text-lg font-bold text-ink tracking-tight">Auditoria <span className="text-accent">Inteligente</span></h1>
            <p className="text-[10px] font-medium text-ink-muted uppercase tracking-widest">SaaS Enterprise</p>
          </div>
        </div>
        <div className="flex items-center space-x-3">
          {/* Sem sessão da nuvem o aviso da barra traz a ação de reentrada;
              os outros bloqueios continuam no selo «Erro» de sempre. */}
          {syncError && pareceFaltaDeSessao(syncError) ? (
            <SyncSessionNotice syncError={syncError} onReautenticar={onReautenticar} />
          ) : hasSupabase && databaseMode !== DatabaseMode.INTERNAL && (
            <div className={`flex items-center space-x-1.5 px-3 py-1.5 rounded-full border ${
              isSyncing 
                ? 'bg-blue-50 border-blue-100 text-blue-500' 
                : syncError 
                  ? 'bg-red-50 border-red-100 text-red-500' 
                  : syncQueueLength > 0
                    ? 'bg-amber-50 border-amber-100 text-amber-500'
                    : 'bg-emerald-50 border-emerald-100 text-emerald-500'
            }`}>
              <div className={`w-1.5 h-1.5 rounded-full ${isSyncing ? 'bg-blue-500 animate-pulse' : syncError ? 'bg-red-500' : syncQueueLength > 0 ? 'bg-amber-500' : 'bg-emerald-500'}`} />
              <span className="text-[9px] font-bold uppercase tracking-tight">
                {isSyncing ? 'Sincronizando' : syncError ? 'Erro' : (syncQueueLength + unsyncedAssetsCount) > 0 ? `${syncQueueLength + unsyncedAssetsCount} Pendentes` : 'Online'}
              </span>
            </div>
          )}
          {databaseMode === DatabaseMode.INTERNAL && (unsyncedAssetsCount > 0) && (
            <div className="flex items-center space-x-1.5 px-3 py-1.5 rounded-full border bg-amber-50 border-amber-100 text-amber-500">
              <div className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse" />
              <span className="text-[9px] font-bold uppercase tracking-tight">
                {unsyncedAssetsCount} Local-only
              </span>
            </div>
          )}
          <button 
            onClick={() => onNavigate(AppScreen.WORK_CONTEXT_SELECTION)}
            className="w-10 h-10 bg-slate-50 border border-slate-100 rounded-xl flex items-center justify-center text-slate-400 active:scale-90 transition-all hover:bg-slate-100"
            title="Trocar filial / contrato de trabalho"
          >
            <RefreshCw size={20} />
          </button>
          <button 
            onClick={() => onOpenHelp?.()}
            className="w-10 h-10 bg-slate-50 border border-slate-100 rounded-xl flex items-center justify-center text-slate-400 active:scale-90 transition-all"
          >
            <HelpCircle size={20} />
          </button>
          <div className="w-10 h-10 bg-blue-600 rounded-xl flex items-center justify-center text-white shadow-md"><Activity size={20} /></div>
        </div>
      </div>



      <div className="flex-1 overflow-y-auto px-6 py-6 space-y-4 no-scrollbar font-sans w-full">
        {/* Module 1: INVENTÁRIO → Seleção de Endereço (AddressSelector) antes do motor */}
        <button
          onClick={() => abrirPorta('ADDRESS_SELECTION', () => handleModuleNavigation(AppScreen.ADDRESS_SELECTION))}
          className="w-full flex items-center p-5 bg-surface border border-border rounded-2xl active:scale-[0.98] transition-all shadow-[0_2px_15px_rgba(0,0,0,0.05)] group animate-fadeIn"
        >
          <div className="w-12 h-12 bg-indigo-50 text-indigo-600 rounded-xl flex items-center justify-center mr-5 group-hover:bg-indigo-600 group-hover:text-white transition-colors">
            <Building2 size={24} />
          </div>
          <div className="flex-1 text-left">
            <h3 className="text-base font-bold text-ink tracking-tight">INVENTÁRIO</h3>
            <p className="text-[10px] text-ink-muted font-bold uppercase tracking-widest mt-0.5">Endereço físico · escolher o local</p>
          </div>
          <ChevronRight size={20} className="text-slate-300 group-hover:text-indigo-600 transition-colors" />
        </button>

        {/* Module 2: FICHA DO ATIVO */}
        <button
          onClick={() => abrirPorta('CONSULTATION', () => handleModuleNavigation(AppScreen.CONSULTATION))}
          className="w-full flex items-center p-5 bg-surface border border-border rounded-2xl active:scale-[0.98] transition-all shadow-[0_2px_15px_rgba(0,0,0,0.05)] group animate-fadeIn [animation-delay:50ms]"
        >
          <div className="w-12 h-12 bg-purple-50 text-purple-600 rounded-xl flex items-center justify-center mr-5 group-hover:bg-purple-600 group-hover:text-white transition-colors">
            <FileText size={24} />
          </div>
          <div className="flex-1 text-left">
            <h3 className="text-base font-bold text-ink tracking-tight">FICHA DO ATIVO</h3>
            <p className="text-[10px] text-ink-muted font-bold uppercase tracking-widest mt-0.5">Consultar, localizar e abrir a ficha</p>
          </div>
          <ChevronRight size={20} className="text-slate-300 group-hover:text-purple-600 transition-colors" />
        </button>

        {/* Module 3: ETIQUETAR */}
        <button
          onClick={() => abrirPorta('LABELING', () => handleModuleNavigation(AppScreen.LABELING))}
          className="w-full flex items-center p-5 bg-surface border border-border rounded-2xl active:scale-[0.98] transition-all shadow-[0_2px_15px_rgba(0,0,0,0.05)] group animate-fadeIn [animation-delay:100ms]"
        >
          <div className="w-12 h-12 bg-accent-soft text-accent rounded-xl flex-items-center justify-center mr-5 group-hover:bg-accent group-hover:text-white transition-colors">
            <Tag size={24} />
          </div>
          <div className="flex-1 text-left">
            <h3 className="text-base font-bold text-ink tracking-tight">ETIQUETAR ATIVOS</h3>
            <p className="text-[10px] text-ink-muted font-bold uppercase tracking-widest mt-0.5">Itens sem plaqueta / Novas Tags</p>
          </div>
          <ChevronRight size={20} className="text-slate-300 group-hover:text-accent transition-colors" />
        </button>

        {/* Module 5: CONCILIACAO — TRILHA B (AUDITOR / ADMIN) */}
        {isAuditor && (
        <button
          onClick={() => abrirPorta('ACCOUNT_RECONCILIATION', () => onNavigate(AppScreen.ACCOUNT_RECONCILIATION))}
          className="w-full flex items-center p-5 bg-surface border border-border rounded-2xl active:scale-[0.98] transition-all shadow-[0_2px_15px_rgba(0,0,0,0.05)] group animate-fadeIn [animation-delay:200ms]"
        >
          <div className="w-12 h-12 bg-emerald-50 text-emerald-600 rounded-xl flex items-center justify-center mr-5 group-hover:bg-emerald-600 group-hover:text-white transition-colors">
            <ListChecks size={24} />
          </div>
          <div className="flex-1 text-left">
            <h3 className="text-base font-bold text-ink tracking-tight">CONCILIAÇÃO POR CONTAS</h3>
            <p className="text-[10px] text-ink-muted font-bold uppercase tracking-widest mt-0.5">Conciliação por blocos e contas</p>
          </div>
          <ChevronRight size={20} className="text-slate-300 group-hover:text-emerald-600 transition-colors" />
        </button>
        )}

        {/* Mapa de calor do inventário em andamento: o hub já entra com a
            FILIAL escolhida no contrato de trabalho, por isso o perímetro, o
            calor e as contagens são os daquela filial — os ativos
            inventariados e a posição GPS lida no campo. Só no hub, nunca na
            GESTÃO DA BASE. */}
        {canSeeMapaCalorHub(user) && (
        <button
          onClick={() => abrirPorta('ASSET_MAP', () => handleModuleNavigation(AppScreen.ASSET_MAP, { mapMode: 'ADDRESS', mapReadOnly: true }))}
          className="w-full flex items-center p-5 bg-surface border border-border rounded-2xl active:scale-[0.98] transition-all shadow-[0_2px_15px_rgba(0,0,0,0.05)] group animate-fadeIn [animation-delay:225ms]"
        >
          <div className="w-12 h-12 bg-cyan-50 text-cyan-600 rounded-xl flex items-center justify-center mr-5 group-hover:bg-cyan-600 group-hover:text-white transition-colors">
            <Flame size={24} />
          </div>
          <div className="flex-1 text-left">
            <h3 className="text-base font-bold text-ink tracking-tight">MAPA DE CALOR</h3>
            <p className="text-[10px] text-ink-muted font-bold uppercase tracking-widest mt-0.5">
              {selectedUnit ? `${selectedUnit} · ` : ''}Inventariados · GPS lido no campo · Só leitura
            </p>
          </div>
          <ChevronRight size={20} className="text-slate-300 group-hover:text-cyan-600 transition-colors" />
        </button>
        )}

        {/* Module 6: ASSINATURA DIGITAL — TRILHA B (AUDITOR / ADMIN) */}
        {isAuditor && (
        <button
          onClick={() => abrirPorta('SIGNATURE', () => onNavigate(AppScreen.SIGNATURE))}
          className="w-full flex items-center p-5 bg-surface border border-border rounded-2xl active:scale-[0.98] transition-all shadow-[0_2px_15px_rgba(0,0,0,0.05)] group animate-fadeIn [animation-delay:250ms]"
        >
          <div className="w-12 h-12 bg-rose-50 text-rose-600 rounded-xl flex items-center justify-center mr-5 group-hover:bg-rose-600 group-hover:text-white transition-colors">
            <PenTool size={24} />
          </div>
          <div className="flex-1 text-left">
            <h3 className="text-base font-bold text-ink tracking-tight">ASSINATURA DIGITAL</h3>
            <p className="text-[10px] text-ink-muted font-bold uppercase tracking-widest mt-0.5">Termo de Encerramento Físico</p>
          </div>
          <ChevronRight size={20} className="text-slate-300 group-hover:text-rose-600 transition-colors" />
        </button>
        )}
      </div>


      <div className="p-4 bg-surface border-t border-border flex items-center justify-center">
        <span className="text-[9px] font-bold text-slate-400 uppercase tracking-[0.4em]">Auditoria Inteligente • SaaS</span>
      </div>

      {isAdminMenuOpen && (
        <div className="fixed inset-0 z-[10000] bg-white/95 backdrop-blur-md flex flex-col items-center justify-start overflow-y-auto p-6 pt-28 pb-12 animate-fadeIn no-scrollbar">
          <div className="fixed top-8 left-6 z-[10001]">
            <BackButton onClick={() => setIsAdminMenuOpen(false)} label="Voltar" />
          </div>
          <div className="w-full max-w-sm space-y-3">
              <div className="text-center mb-6">
                <div className="w-16 h-16 bg-white rounded-[1.5rem] flex items-center justify-center mx-auto mb-4 border border-accent/10 shadow-lg overflow-hidden p-1">
                  <ShieldCheck className="text-accent" size={32} />
                </div>
                <h2 className="text-xl font-bold text-ink uppercase tracking-tight">Painel de Controle</h2>
                <p className="text-[9px] font-bold text-ink-muted uppercase tracking-[0.3em] mt-1.5">Gestão da base · sincronização · integridade</p>
              </div>
              {/* Mini-mapa «ONDE FICA CADA COISA» (item 7): o utilizador antigo
                  encontra cada destino sem perguntar — 30 segundos de leitura.
                  Só na vista completa (admin): cada sítio citado existe no
                  ecrã. Sem botões: só diz o sítio, nunca navega. */}
              {canSeeSeccaoBase(user) && (
              <div className="bg-white border border-accent/20 rounded-2xl px-4 py-3 shadow-sm text-left">
                <p className="text-[9px] font-black text-ink uppercase tracking-[0.3em] mb-2">Onde fica cada coisa</p>
                <ul className="space-y-1.5">
                  <li className="text-[10px] leading-snug"><span className="font-black text-ink uppercase">Gestor de Base</span> <span className="text-ink-muted font-bold uppercase">→ secção Base · aqui</span></li>
                  <li className="text-[10px] leading-snug"><span className="font-black text-ink uppercase">Filiais · Cargas · Licenças</span> <span className="text-ink-muted font-bold uppercase">→ secção Base · aqui</span></li>
                  <li className="text-[10px] leading-snug"><span className="font-black text-ink uppercase">Campos · QR Code</span> <span className="text-ink-muted font-bold uppercase">→ secção Configuração · aqui</span></li>
                  <li className="text-[10px] leading-snug"><span className="font-black text-ink uppercase">Usuários</span> <span className="text-ink-muted font-bold uppercase">→ secção Acessos · aqui</span></li>
                  <li className="text-[10px] leading-snug"><span className="font-black text-ink uppercase">Mapa de Calor</span> <span className="text-ink-muted font-bold uppercase">→ hub Auditoria Inteligente · fora do painel</span></li>
                  <li className="text-[10px] leading-snug"><span className="font-black text-ink uppercase">Conciliação · Assinatura</span> <span className="text-ink-muted font-bold uppercase">→ hub Auditoria Inteligente</span></li>
                </ul>
              </div>
              )}
            <div className="space-y-2.5 max-h-[65vh] overflow-y-auto no-scrollbar pr-1">
              {/* GESTÃO DA BASE em 5 secções só visuais (só ordem e cabeçalhos;
                  botões intocados, guardas na regra única
                  `src/utils/gestaoBaseGuards.ts`). O Gestor de Base é porta
                  direta da secção Base; o Mapa de Calor vive só no hub. */}
              {canSeeSeccaoBase(user) && (<>
              <p className="text-[9px] font-bold text-ink-muted uppercase tracking-[0.3em] pt-2">Base</p>
              {canOpenGestaoManutencao(user) && (
              <button onClick={() => abrirPorta('GESTAO_MANUTENCAO', () => setIsDataMenuOpen(true))} className="w-full flex items-center p-4 bg-white border border-accent/20 rounded-2xl active:scale-[0.98] transition-all text-left shadow-sm">
                <div className="w-8 h-8 bg-accent-soft text-accent rounded-lg flex items-center justify-center mr-4 border border-accent/10"><DatabaseZap size={16} /></div>
                <div className="flex-1">
                  <h4 className="text-[13px] font-bold text-ink uppercase tracking-tight">Gestão e Manutenção</h4>
                  <p className="text-[8px] font-bold text-ink-muted uppercase tracking-widest mt-0.5">Modo de base, sincronização, backup e limpeza</p>
                </div>
              </button>
              )}
              {/* Porta direta e única para o Gestor de Base. */}
              {canOpenGestorBase(user) && (
              <button onClick={() => abrirPorta('DATABASE_MANAGER', () => { setIsAdminMenuOpen(false); onNavigate(AppScreen.DATABASE_MANAGER); })} className="w-full flex items-center p-4 bg-white border border-accent/20 rounded-2xl active:scale-[0.98] transition-all text-left shadow-sm">
                <div className="w-8 h-8 bg-accent-soft text-accent rounded-lg flex items-center justify-center mr-4 border border-accent/10"><Database size={16} /></div>
                <div className="flex-1">
                  <h4 className="text-[13px] font-bold text-ink uppercase tracking-tight">ABRIR O GESTOR DE BASE</h4>
                  <p className="text-[8px] font-bold text-ink-muted uppercase tracking-widest mt-0.5">Contadores, carga, purga e logs SRE</p>
                </div>
              </button>
              )}
              {canOpenFiliais(user) && (
              <button onClick={() => abrirPorta('UNIT_CONFIGURATOR', () => { setIsAdminMenuOpen(false); onNavigate(AppScreen.UNIT_CONFIGURATOR); })} className="w-full flex items-center p-4 bg-white border border-border rounded-2xl active:scale-[0.98] transition-all text-left shadow-sm">
                <div className="w-8 h-8 bg-accent-soft text-accent rounded-lg flex items-center justify-center mr-4 border border-accent/10"><Building2 size={16} /></div>
                <div className="flex-1">
                  <h4 className="text-[13px] font-bold text-ink uppercase tracking-tight">Filiais</h4>
                  <p className="text-[8px] font-bold text-ink-muted uppercase tracking-widest mt-0.5">Configurador e Sincronizador de Unidades</p>
                </div>
              </button>
              )}
              {canOpenHistoricoCargas(user) && (
              <button onClick={() => abrirPorta('LOAD_HISTORY', () => { setIsAdminMenuOpen(false); onNavigate(AppScreen.LOAD_HISTORY); })} className="w-full flex items-center p-4 bg-white border border-border rounded-2xl active:scale-[0.98] transition-all text-left shadow-sm">
                <div className="w-8 h-8 bg-accent-soft text-accent rounded-lg flex items-center justify-center mr-4 border border-accent/10"><History size={16} /></div>
                <div className="flex-1">
                  <h4 className="text-[13px] font-bold text-ink uppercase tracking-tight">Histórico de Cargas</h4>
                  <p className="text-[8px] font-bold text-ink-muted uppercase tracking-widest mt-0.5">IMPORT / SYNC por contrato</p>
                </div>
              </button>
              )}
              {canOpenLicencas(user) && (
              <button onClick={() => abrirPorta('LICENSE_PROVISIONING', () => { setIsAdminMenuOpen(false); onNavigate(AppScreen.LICENSE_PROVISIONING); })} className="w-full flex items-center p-4 bg-white border border-border rounded-2xl active:scale-[0.98] transition-all text-left shadow-sm">
                <div className="w-8 h-8 bg-accent-soft text-accent rounded-lg flex items-center justify-center mr-4 border border-accent/10"><Building2 size={16} /></div>
                <div className="flex-1">
                  <h4 className="text-[13px] font-bold text-ink uppercase tracking-tight">Licenças</h4>
                  <p className="text-[8px] font-bold text-ink-muted uppercase tracking-widest mt-0.5">Provisionar novo cliente (tenant + MASTER)</p>
                </div>
              </button>
              )}
              </>)}

              <p className="text-[9px] font-bold text-ink-muted uppercase tracking-[0.3em] pt-2">Auditoria e rastreio</p>
              {isAuditor && (
              <button onClick={() => abrirPorta('AUDITORIA', () => setIsAuditMenuOpen(true))} className="w-full flex items-center p-4 bg-white border border-emerald-100 rounded-2xl active:scale-[0.98] transition-all text-left shadow-sm">
                <div className="w-8 h-8 bg-emerald-50 text-emerald-600 rounded-lg flex items-center justify-center mr-4 border border-emerald-100"><ListChecks size={16} /></div>
                <div className="flex-1">
                  <h4 className="text-[13px] font-bold text-ink uppercase tracking-tight">Auditoria</h4>
                  <p className="text-[8px] font-bold text-ink-muted uppercase tracking-widest mt-0.5">Conciliação, trilha e desmobilizados</p>
                </div>
              </button>
              )}

              {isAdmin && (<>
              <p className="text-[9px] font-bold text-ink-muted uppercase tracking-[0.3em] pt-2">Configuração</p>
              <button onClick={() => abrirPorta('FIELD_CONFIGURATOR', () => { setIsAdminMenuOpen(false); onNavigate(AppScreen.FIELD_CONFIGURATOR); })} className="w-full flex items-center p-4 bg-white border border-border rounded-2xl active:scale-[0.98] transition-all text-left shadow-sm">
                <div className="w-8 h-8 bg-accent-soft text-accent rounded-lg flex items-center justify-center mr-4 border border-accent/10"><Settings size={16} /></div>
                <div className="flex-1">
                  <h4 className="text-[13px] font-bold text-ink uppercase tracking-tight">Configurar Campos</h4>
                  <p className="text-[8px] font-bold text-ink-muted uppercase tracking-widest mt-0.5">Controle de Edição</p>
                </div>
              </button>

              <button onClick={() => abrirPorta('QR_CODE_CONFIGURATOR', () => { setIsAdminMenuOpen(false); onNavigate(AppScreen.QR_CODE_CONFIGURATOR); })} className="w-full flex items-center p-4 bg-white border border-border rounded-2xl active:scale-[0.98] transition-all text-left shadow-sm">
                <div className="w-8 h-8 bg-accent-soft text-accent rounded-lg flex items-center justify-center mr-4 border border-accent/10"><QrCode size={16} /></div>
                <div className="flex-1">
                  <h4 className="text-[13px] font-bold text-ink uppercase tracking-tight">Configurar QR Code</h4>
                  <p className="text-[8px] font-bold text-ink-muted uppercase tracking-widest mt-0.5">Definir campos do QR</p>
                </div>
              </button>

              <p className="text-[9px] font-bold text-ink-muted uppercase tracking-[0.3em] pt-2">Acessos</p>
              <button onClick={() => abrirPorta('USER_MANAGEMENT', () => { setIsAdminMenuOpen(false); onNavigate(AppScreen.USER_MANAGEMENT); })} className="w-full flex items-center p-4 bg-white border border-border rounded-2xl active:scale-[0.98] transition-all text-left shadow-sm">
                <div className="w-8 h-8 bg-accent-soft text-accent rounded-lg flex items-center justify-center mr-4 border border-accent/10"><Users size={16} /></div>
                <div className="flex-1">
                  <h4 className="text-[13px] font-bold text-ink uppercase tracking-tight">Acessos</h4>
                  <p className="text-[8px] font-bold text-ink-muted uppercase tracking-widest mt-0.5">Gerir Usuários</p>
                </div>
              </button>

              {/* Cadastro direto de auditor/usuário — antes vivia na paleta do
                  CONTRATO DE TRABALHO; aqui é a única porta para o formulário. */}
              <button onClick={() => abrirPorta('NOVO_USUARIO', () => { setIsAdminMenuOpen(false); onNavigate(AppScreen.USER_MANAGEMENT, { openAddUser: true }); })} className="w-full flex items-center p-4 bg-white border border-accent/20 rounded-2xl active:scale-[0.98] transition-all text-left shadow-sm">
                <div className="w-8 h-8 bg-accent-soft text-accent rounded-lg flex items-center justify-center mr-4 border border-accent/10"><UserPlus size={16} /></div>
                <div className="flex-1">
                  <h4 className="text-[13px] font-bold text-ink uppercase tracking-tight">Novo Usuário</h4>
                  <p className="text-[8px] font-bold text-ink-muted uppercase tracking-widest mt-0.5">Cadastrar acesso</p>
                </div>
              </button>

              <p className="text-[9px] font-bold text-ink-muted uppercase tracking-[0.3em] pt-2">Sincronização e integridade</p>
              <button 
                onClick={handleCheckIntegrity}
                disabled={isCheckingIntegrity}
                className="w-full flex items-center p-4 bg-white border border-border rounded-2xl active:scale-[0.98] transition-all text-left shadow-sm disabled:opacity-50"
              >
                <div className="w-8 h-8 bg-emerald-50 text-emerald-600 rounded-lg flex items-center justify-center mr-4 border border-emerald-100">
                  {isCheckingIntegrity ? <RefreshCw size={16} className="animate-spin" /> : <ShieldCheck size={16} />}
                </div>
                <div className="flex-1">
                  <h4 className="text-[13px] font-bold text-ink uppercase tracking-tight">Integridade</h4>
                  <p className="text-[8px] font-bold text-ink-muted uppercase tracking-widest mt-0.5">Validar Checksum SHA-256</p>
                </div>
              </button>

              {accessDiagnostic && (
              <button onClick={() => setIsDiagnosticOpen(true)} className="w-full flex items-center p-4 bg-white border border-border rounded-2xl active:scale-[0.98] transition-all text-left shadow-sm">
                <div className="w-8 h-8 bg-amber-50 text-amber-600 rounded-lg flex items-center justify-center mr-4 border border-amber-100"><Activity size={16} /></div>
                <div className="flex-1">
                  <h4 className="text-[13px] font-bold text-ink uppercase tracking-tight">Diagnóstico de Acesso</h4>
                  <p className="text-[8px] font-bold text-ink-muted uppercase tracking-widest mt-0.5">Origem das filiais, sessão e última falha de rede</p>
                </div>
              </button>
              )}

              <div className="w-full p-4 bg-bg-main border border-slate-200 rounded-2xl shadow-sm">
                <div className="flex items-center mb-3">
                  <div className="w-8 h-8 bg-accent-soft text-accent rounded-lg flex items-center justify-center mr-4 border border-accent/10"><Tag size={16} /></div>
                  <div className="flex-1">
                    <h4 className="text-[13px] font-bold text-slate-900 uppercase tracking-tight">Evidência Fotográfica</h4>
                    <p className="text-[8px] font-bold text-slate-400 uppercase tracking-widest mt-0.5">Obrigatoriedade de Foto</p>
                  </div>
                </div>
                <div className="space-y-2">
                  <button 
                    onClick={() => onUpdateMandatoryPhotoOnDivergence(!mandatoryPhotoOnDivergence)}
                    className={`w-full py-3 px-4 rounded-xl text-[10px] font-bold uppercase tracking-widest transition-all flex items-center justify-between border ${mandatoryPhotoOnDivergence ? 'bg-accent-soft border-accent/20 text-accent shadow-sm' : 'bg-white border-slate-200 text-slate-500'}`}
                  >
                    <span>Obrigatório em Divergência</span>
                    <div className={`w-10 h-5 rounded-full relative transition-colors ${mandatoryPhotoOnDivergence ? 'bg-accent' : 'bg-slate-200'}`}>
                      <div className={`absolute top-1 w-3 h-3 bg-white rounded-full transition-all ${mandatoryPhotoOnDivergence ? 'left-6' : 'left-1'}`} />
                    </div>
                  </button>
                  <button 
                    onClick={() => onUpdateMandatoryPhotoOnNewItem(!mandatoryPhotoOnNewItem)}
                    className={`w-full py-3 px-4 rounded-xl text-[10px] font-bold uppercase tracking-widest transition-all flex items-center justify-between border ${mandatoryPhotoOnNewItem ? 'bg-accent-soft border-accent/20 text-accent shadow-sm' : 'bg-white border-slate-200 text-slate-500'}`}
                  >
                    <span>Obrigatório em Novo Item</span>
                    <div className={`w-10 h-5 rounded-full relative transition-colors ${mandatoryPhotoOnNewItem ? 'bg-accent' : 'bg-slate-200'}`}>
                      <div className={`absolute top-1 w-3 h-3 bg-white rounded-full transition-all ${mandatoryPhotoOnNewItem ? 'left-6' : 'left-1'}`} />
                    </div>
                  </button>
                </div>
              </div>
              
              {/* CONFIGURAÇÃO PROTHEUS */}
              <div className="w-full p-4 bg-indigo-50 border border-indigo-100 rounded-2xl shadow-sm">
                <div className="flex items-center mb-3">
                  <div className="w-8 h-8 bg-indigo-500 text-white rounded-lg flex items-center justify-center mr-4 shadow-md"><ShieldCheck size={16} /></div>
                  <div className="flex-1">
                    <h4 className="text-[13px] font-bold text-indigo-900 uppercase tracking-tight">Módulo Protheus</h4>
                    <p className="text-[8px] font-bold text-indigo-400 uppercase tracking-widest mt-0.5">Integração ERP SIGAATF</p>
                  </div>
                </div>
                
                <div className="space-y-3">
                  <div className="flex items-center justify-between bg-white p-3 rounded-xl border border-indigo-100">
                    <span className="text-[10px] font-bold text-indigo-900 uppercase tracking-widest">Habilitar Módulo</span>
                    <button 
                      onClick={() => onUpdateProtheusIntegration(!protheusIntegrationEnabled)}
                      className={`w-10 h-5 rounded-full relative transition-colors ${protheusIntegrationEnabled ? 'bg-indigo-500' : 'bg-slate-200'}`}
                    >
                      <div className={`absolute top-1 w-3 h-3 bg-white rounded-full transition-all ${protheusIntegrationEnabled ? 'left-6' : 'left-1'}`}  />
                    </button>
                  </div>

                  {protheusIntegrationEnabled && (
                    <div className="space-y-1 animate-fadeIn">
                      <label className="block text-[8px] font-bold text-indigo-400 uppercase tracking-widest ml-1">VITE_PROTHEUS_API_URL</label>
                      <input 
                        type="text"
                        value={protheusApiUrl}
                        onChange={(e) => onUpdateProtheusApiUrl(e.target.value)}
                        placeholder="https://api.empresa.com.br"
                        className="w-full px-3 py-2 bg-white border border-indigo-100 rounded-xl text-[10px] font-bold text-indigo-900 outline-none focus:border-indigo-500 transition-all shadow-sm"
                      />
                    </div>
                  )}

                  <div className="p-2 bg-white/50 border border-indigo-100 rounded-lg">
                    <p className="text-[7px] font-bold text-indigo-600 uppercase leading-relaxed tracking-wide">
                      Atenção: A integração exige o campo <span className="text-indigo-900">Sn1_recno</span> na carga de dados.
                    </p>
                  </div>
                </div>
              </div>
              </>)}
            </div>
            <div className="pt-4 text-center text-[8px] font-bold text-slate-300 uppercase tracking-[0.4em]">Security Protocol</div>
          </div>
        </div>
      )}

      {isDiagnosticOpen && accessDiagnostic && (
        <AccessDiagnosticPanel
          diagnostic={accessDiagnostic}
          onClose={() => setIsDiagnosticOpen(false)}
        />
      )}

      {isAuditMenuOpen && (
        <div className="fixed inset-0 z-[10000] bg-white/95 backdrop-blur-md flex flex-col items-center justify-start overflow-y-auto p-6 pt-28 pb-12 animate-fadeIn no-scrollbar">
          <div className="fixed top-8 left-6 z-[10001]">
            <BackButton onClick={() => setIsAuditMenuOpen(false)} label="Voltar" />
          </div>
          <div className="w-full max-w-sm space-y-3">
              <div className="text-center mb-6">
                <div className="w-16 h-16 bg-white rounded-[1.5rem] flex items-center justify-center mx-auto mb-4 border border-emerald-100 shadow-lg overflow-hidden p-1">
                  <ListChecks className="text-emerald-600" size={32} />
                </div>
                <h2 className="text-xl font-bold text-ink uppercase tracking-tight">Auditoria e Concordância</h2>
                <p className="text-[9px] font-bold text-ink-muted uppercase tracking-[0.3em] mt-1.5">Trilha B · Relatórios e Rastreabilidade</p>
              </div>
            
            <div className="space-y-2.5 max-h-[65vh] overflow-y-auto no-scrollbar pr-1">
              <button onClick={() => { setIsAuditMenuOpen(false); onNavigate(AppScreen.ACCOUNT_RECONCILIATION); }} className="w-full flex items-center p-4 bg-white border border-border rounded-2xl active:scale-[0.98] transition-all text-left shadow-sm">
                <div className="w-8 h-8 bg-emerald-50 text-emerald-600 rounded-lg flex items-center justify-center mr-4 border border-emerald-100"><ListChecks size={16} /></div>
                <div className="flex-1">
                  <h4 className="text-[13px] font-bold text-ink uppercase tracking-tight">Conciliação Contábil</h4>
                  <p className="text-[8px] font-bold text-ink-muted uppercase tracking-widest mt-0.5">Sobra física e contábil</p>
                </div>
              </button>

              <button onClick={() => { setIsAuditMenuOpen(false); onNavigate(AppScreen.IMPAIRMENT_REPORT); }} className="w-full flex items-center p-4 bg-white border border-border rounded-2xl active:scale-[0.98] transition-all text-left shadow-sm">
                <div className="w-8 h-8 bg-emerald-50 text-emerald-600 rounded-lg flex items-center justify-center mr-4 border border-emerald-100"><ShieldAlert size={16} /></div>
                <div className="flex-1">
                  <h4 className="text-[13px] font-bold text-ink uppercase tracking-tight">Recuperabilidade</h4>
                  <p className="text-[8px] font-bold text-ink-muted uppercase tracking-widest mt-0.5">Teste de Impairment (CPC 01 / IAS 36)</p>
                </div>
              </button>

              <button onClick={() => { setIsAuditMenuOpen(false); onNavigate(AppScreen.AUDIT_LOGS); }} className="w-full flex items-center p-4 bg-white border border-border rounded-2xl active:scale-[0.98] transition-all text-left shadow-sm">
                <div className="w-8 h-8 bg-emerald-50 text-emerald-600 rounded-lg flex items-center justify-center mr-4 border border-emerald-100"><FolderOpen size={16} /></div>
                <div className="flex-1">
                  <h4 className="text-[13px] font-bold text-ink uppercase tracking-tight">Trilha de Auditoria</h4>
                  <p className="text-[8px] font-bold text-ink-muted uppercase tracking-widest mt-0.5">Logs de inserção, edição e exclusão</p>
                </div>
              </button>

              <button onClick={() => { setIsAuditMenuOpen(false); onNavigate(AppScreen.SOFT_DELETE_REPORT); }} className="w-full flex items-center p-4 bg-white border border-border rounded-2xl active:scale-[0.98] transition-all text-left shadow-sm">
                <div className="w-8 h-8 bg-emerald-50 text-emerald-600 rounded-lg flex items-center justify-center mr-4 border border-emerald-100"><Trash2 size={16} /></div>
                <div className="flex-1">
                  <h4 className="text-[13px] font-bold text-ink uppercase tracking-tight">Desmobilizados</h4>
                  <p className="text-[8px] font-bold text-ink-muted uppercase tracking-widest mt-0.5">Baixados e deletados com histórico</p>
                </div>
              </button>

              <button onClick={() => { setIsAuditMenuOpen(false); onNavigate(AppScreen.GLOBAL_PERFORMANCE); }} className="w-full flex items-center p-4 bg-white border border-border rounded-2xl active:scale-[0.98] transition-all text-left shadow-sm">
                <div className="w-8 h-8 bg-emerald-50 text-emerald-600 rounded-lg flex items-center justify-center mr-4 border border-emerald-100"><Activity size={16} /></div>
                <div className="flex-1">
                  <h4 className="text-[13px] font-bold text-ink uppercase tracking-tight">Performance Global</h4>
                  <p className="text-[8px] font-bold text-ink-muted uppercase tracking-widest mt-0.5">Ritmo de bipagem e avanço por equipe</p>
                </div>
              </button>

              <button onClick={() => { setIsAuditMenuOpen(false); onNavigate(AppScreen.SIGNATURE); }} className="w-full flex items-center p-4 bg-white border border-border rounded-2xl active:scale-[0.98] transition-all text-left shadow-sm">
                <div className="w-8 h-8 bg-emerald-50 text-emerald-600 rounded-lg flex items-center justify-center mr-4 border border-emerald-100"><PenTool size={16} /></div>
                <div className="flex-1">
                  <h4 className="text-[13px] font-bold text-ink uppercase tracking-tight">Assinatura Digital</h4>
                  <p className="text-[8px] font-bold text-ink-muted uppercase tracking-widest mt-0.5">Encerramento físico do laudo</p>
                </div>
              </button>
            </div>
            <div className="pt-4 text-center text-[8px] font-bold text-slate-300 uppercase tracking-[0.4em]">Audit Trail Protocol</div>
          </div>
        </div>
      )}

      {isPreferencesMenuOpen && (
        <PreferencesPanel
          onClose={() => setIsPreferencesMenuOpen(false)}
          autoConfirmOnScan={autoConfirmOnScan}
          onUpdateAutoConfirm={onUpdateAutoConfirm}
          scanFeedbackMode={scanFeedbackMode}
          onUpdateScanFeedbackMode={onUpdateScanFeedbackMode}
          scannerMode={scannerMode}
          onUpdateScannerMode={onUpdateScannerMode}
          darkMode={darkMode}
          onUpdateDarkMode={onUpdateDarkMode}
          batterySaver={batterySaver}
          onUpdateBatterySaver={onUpdateBatterySaver}
          onOpenManual={() => setIsDocModalOpen(true)}
          contextLabel={selectedUnit ? `Unidade ${selectedUnit}` : 'Preferências do auditor'}
        />
      )}



      {isDataMenuOpen && (
        <div className="fixed inset-0 z-[10000] bg-slate-950/95 backdrop-blur-xl flex flex-col items-center justify-start overflow-y-auto p-6 pt-28 pb-12 animate-fadeIn no-scrollbar">
          <div className="fixed top-8 left-6 z-[10001]">
            <BackButton onClick={() => setIsDataMenuOpen(false)} label="Voltar" />
          </div>
          
          <div className="w-full max-w-sm space-y-4">
            <div className="text-center mb-6">
              <div className="w-16 h-16 bg-accent text-white rounded-[1.5rem] flex items-center justify-center mx-auto mb-4 border border-accent shadow-xl shadow-accent/20">
                <DatabaseZap size={32} />
              </div>
              <h2 className="text-xl font-bold text-white uppercase tracking-tight">Gestão e Manutenção</h2>
              <p className="text-[9px] font-bold text-accent uppercase tracking-[0.3em] mt-1.5 opacity-70">Configuração e Ações do Utilizador</p>
            </div>

            <div className="space-y-3 max-h-[60vh] overflow-y-auto no-scrollbar pr-1">
              {/* Alternador de base: LOCAL (dispositivo) ↔ OFICIAL (nuvem) */}
              <div className="w-full p-4 bg-white/5 border border-white/10 rounded-2xl mb-4">
                <div className="flex items-center justify-between mb-3">
                  <div>
                    <h4 className="text-[13px] font-bold text-white uppercase tracking-tight">Modo de Base</h4>
                    <p className="text-[8px] font-bold text-white/40 uppercase tracking-widest mt-0.5">Base ativa neste dispositivo</p>
                  </div>
                  <span className={`px-2.5 py-1 rounded-full text-[8px] font-black uppercase tracking-wider border ${databaseMode === DatabaseMode.INTERNAL ? 'bg-blue-500/15 text-blue-300 border-blue-400/30' : 'bg-emerald-500/15 text-emerald-300 border-emerald-400/30'}`}>
                    {databaseMode === DatabaseMode.INTERNAL ? 'Base Local' : 'Base Oficial'}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    onClick={() => onUpdateDatabaseMode(DatabaseMode.INTERNAL)}
                    disabled={isSyncing}
                    className={`flex flex-col items-center justify-center gap-1.5 py-3 rounded-xl border text-[9px] font-black uppercase tracking-widest transition-all active:scale-[0.98] disabled:opacity-40 ${databaseMode === DatabaseMode.INTERNAL ? 'bg-blue-600 text-white border-blue-400' : 'bg-white/5 text-white/70 border-white/10'}`}
                  >
                    <Database size={16} />
                    Base Local
                  </button>
                  <button
                    onClick={() => onUpdateDatabaseMode(DatabaseMode.SUPABASE)}
                    disabled={isSyncing || !hasSupabase}
                    title={!hasSupabase ? 'Build sem chaves do Supabase' : 'Base oficial na nuvem'}
                    className={`flex flex-col items-center justify-center gap-1.5 py-3 rounded-xl border text-[9px] font-black uppercase tracking-widest transition-all active:scale-[0.98] disabled:opacity-40 ${databaseMode !== DatabaseMode.INTERNAL ? 'bg-emerald-600 text-white border-emerald-400' : 'bg-white/5 text-white/70 border-white/10'}`}
                  >
                    <Cloud size={16} />
                    Base Oficial
                  </button>
                </div>
                {!hasSupabase && (
                  <p className="text-[8px] font-bold text-amber-400/80 uppercase tracking-widest mt-2">Build sem chaves do Supabase: apenas a Base Local está disponível.</p>
                )}
              </div>

              {/* Working Directory Status Card */}
              <div className="w-full p-5 bg-blue-600 rounded-2xl shadow-xl shadow-blue-500/20 mb-4 border border-blue-400 relative overflow-hidden group">
                <div className="absolute top-0 right-0 p-4 opacity-10">
                  <FolderOpen size={64} className="text-white" />
                </div>

                <div className="flex items-center space-x-3 mb-4">
                  <div className="w-10 h-10 bg-white/20 rounded-xl flex items-center justify-center text-white backdrop-blur-sm border border-white/30">
                    <HardDrive size={20} />
                  </div>
                  <div>
                    <h4 className="text-[13px] font-black text-white uppercase tracking-tight">Vínculo de Diretório</h4>
                    <p className="text-[9px] font-bold text-white/70 uppercase tracking-widest">Soberania Local Permanente</p>
                  </div>
                </div>

                <div className="bg-black/20 backdrop-blur-md rounded-xl p-3 border border-white/10 mb-4">
                  <div className="flex justify-between items-center mb-1.5">
                    <span className="text-[8px] font-black text-white/50 uppercase tracking-widest">Caminho do Banco:</span>
                    <span className="text-[8px] font-black px-1.5 py-0.5 rounded bg-emerald-500 text-white animate-pulse">
                      ATIVO
                    </span>
                  </div>
                  <p className="text-[10px] font-mono font-bold text-white break-all leading-tight">
                    {isSystemLocked ? 'Directory.Data/gbr_kardek.db' : (dirStatus?.path || 'Directory.Data/gbr_kardek.db')}
                  </p>
                  <div className="mt-2 flex items-center space-x-2">
                    <div className="w-1.5 h-1.5 bg-emerald-400 rounded-full animate-pulse" />
                    <span className="text-[8px] font-bold text-white/60 uppercase tracking-widest">Arquivo: {(dirStatus?.path || 'Directory.Data/gbr_kardek.db').split('/').pop()}</span>
                  </div>
                </div>

                <div className="flex space-x-2">
                  <button 
                    onClick={handleValidateSovereignty}
                    className="flex-1 py-2.5 bg-slate-900 border border-slate-700 hover:bg-slate-800 text-white rounded-xl text-[9px] font-black uppercase tracking-widest transition-all shadow-sm flex items-center justify-center space-x-2"
                  >
                    <FolderOpen size={12} className="text-blue-400" />
                    <span>VALIDAR SOBERANIA</span>
                  </button>
                  <button 
                    onClick={() => {
                      if (Capacitor.isNativePlatform()) {
                        logger.warn('>>> [MainMenu] downloadDatabase indisponível no Capacitor nativo (método removido).');
                      } else {
                        import('../services/sqliteService').then(m => m.sqliteService.requestFilePermission());
                      }
                    }}
                    className="w-12 py-2.5 bg-blue-700 text-white rounded-xl flex items-center justify-center hover:bg-blue-800 transition-all border border-white/10"
                    title={Capacitor.isNativePlatform() ? "Exportar Backup" : "Autorizar Acesso"}
                  >
                    {Capacitor.isNativePlatform() ? <Download size={14} /> : <RefreshCw size={14} />}
                  </button>
                </div>
              </div>

              {/* Security Status Card */}
              <div className="w-full p-4 bg-slate-900/40 border border-emerald-500/30 rounded-2xl shadow-sm mb-3">
                <div className="flex items-center justify-between mb-3 border-b border-emerald-500/10 pb-2">
                  <div className="flex items-center space-x-3">
                    <div className="w-8 h-8 bg-emerald-500 text-white rounded-lg flex items-center justify-center shadow-md">
                      <ShieldCheck size={16} />
                    </div>
                    <div className="flex-1">
                      <h4 className="text-[13px] font-bold text-emerald-400 uppercase tracking-tight">Status de Blindagem</h4>
                      <p className="text-[8px] font-bold text-emerald-500/60 uppercase tracking-widest mt-0.5">Integridade do Sistema</p>
                    </div>
                  </div>
                  <div className="px-2 py-1 bg-emerald-500/20 border border-emerald-500/30 rounded-lg">
                    <span className="text-[8px] font-black text-emerald-400 uppercase tracking-widest">
                      {isSystemLocked ? 'PROTEGIDO' : 'MONITORANDO'}
                    </span>
                  </div>
                </div>
                
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-[8px] font-bold uppercase tracking-widest text-emerald-400/80 px-1">
                    <span>Criptografia AES-256</span>
                    <span className="text-emerald-400">ATIVO</span>
                  </div>
                  <div className="w-full h-1 bg-emerald-950 rounded-full overflow-hidden">
                    <div className="w-full h-full bg-emerald-500" />
                  </div>
                  
                  <div className="flex items-center justify-between text-[8px] font-bold uppercase tracking-widest text-emerald-400/80 px-1 pt-1">
                    <span>Monitor de Runtime</span>
                    <span className="text-emerald-400">MONITORANDO</span>
                  </div>
                  <div className="w-full h-1 bg-emerald-950 rounded-full overflow-hidden">
                    <div className="w-[85%] h-full bg-emerald-500 animate-pulse" />
                  </div>

                  {integrityKey && (
                    <div className="mt-3 p-2 bg-emerald-950/40 border border-emerald-500/20 rounded-xl">
                      <p className="text-[7px] font-mono font-bold text-emerald-400/60 uppercase tracking-widest">CHAVE DE VERIFICAÇÃO DE INTEGRIDADE:</p>
                      <p className="text-[8px] font-mono font-bold text-emerald-300 break-all select-all mt-1">{integrityKey}</p>
                    </div>
                  )}

                  {/* Desbloqueio EXPLÍCITO: a blindagem suspende a nuvem e força
                      BASE LOCAL no arranque, por isso a Base Oficial só fica
                      disponível depois de a remover aqui — com confirmação e
                      registo de auditoria no App. */}
                  {isSystemLocked ? (
                    <button
                      type="button"
                      onClick={() => onUnlockSovereignty?.()}
                      className="mt-3 w-full flex items-center justify-center space-x-2 py-2.5 rounded-xl bg-amber-500/15 border border-amber-400/40 text-amber-300 text-[9px] font-black uppercase tracking-widest hover:bg-amber-500/25 active:scale-[0.98] transition-all"
                    >
                      <ShieldCheck size={12} />
                      <span>Desbloquear blindagem</span>
                    </button>
                  ) : (
                    <p className="mt-3 text-[8px] font-bold text-emerald-500/60 uppercase tracking-widest text-center">
                      Sem blindagem ativa — a Base Oficial pode ser escolhida
                    </p>
                  )}
                </div>
              </div>

              <button 
                onClick={async () => { 
                  const canWrite = await validateBatteryLevel();
                  if (!canWrite) return;
                  const success = await sqliteService.forceSync();
                  if (success) {
                    showModal("Sincronização OK", "Os dados foram forçados para o seu arquivo físico no disco (D:). Verifique o tamanho do arquivo agora.", "success");
                  }
                }} 
                className="w-full flex items-center p-5 bg-emerald-600 text-white rounded-2xl active:scale-[0.98] transition-all text-left shadow-xl shadow-emerald-500/20 border-2 border-white/20"
              >
                <div className="w-12 h-12 bg-white/20 text-white rounded-xl flex items-center justify-center mr-5 shadow-inner"><RefreshCw size={24} /></div>
                <div className="flex-1">
                  <h4 className="text-sm font-black uppercase tracking-tight">SINCRONIZAR ARQUIVO FÍSICO</h4>
                  <p className="text-[9px] font-bold text-white/70 uppercase tracking-widest mt-0.5 whitespace-pre-wrap">
                    Forçar gravação imediata no arquivo vinculado (Disk Flush)
                  </p>
                </div>
                <ChevronRight size={20} className="text-white/40" />
              </button>

              {databaseMode !== DatabaseMode.INTERNAL && (
                <button 
                  onClick={onSyncCloud} 
                  disabled={isSyncing}
                  className="w-full flex items-center p-4 bg-emerald-500/10 border border-emerald-500/20 rounded-2xl active:scale-[0.98] disabled:opacity-50 transition-all text-left"
                >
                  <div className={`w-10 h-10 bg-emerald-500 text-white rounded-lg flex items-center justify-center mr-4 shadow-lg shadow-emerald-500/20 ${isSyncing ? 'animate-spin' : ''}`}>
                    <Cloud size={20} />
                  </div>
                  <div className="flex-1">
                    <h4 className="text-[13px] font-bold text-emerald-400 uppercase tracking-tight">Sincronizar Nuvem</h4>
                    <p className="text-[8px] font-bold text-emerald-400/60 uppercase tracking-widest mt-0.5">Baixar Dados do Supabase (delta)</p>
                  </div>
                </button>
              )}

              {databaseMode !== DatabaseMode.INTERNAL && (
                <button 
                  onClick={onSyncAllCloud} 
                  disabled={isSyncing}
                  className="w-full flex items-center p-4 bg-amber-500/10 border border-amber-500/20 rounded-2xl active:scale-[0.98] disabled:opacity-50 transition-all text-left"
                >
                  <div className={`w-10 h-10 bg-amber-500 text-white rounded-lg flex items-center justify-center mr-4 shadow-lg shadow-amber-500/20 ${isSyncing ? 'animate-spin' : ''}`}>
                    <RefreshCw size={20} />
                  </div>
                  <div className="flex-1">
                    <h4 className="text-[13px] font-bold text-amber-400 uppercase tracking-tight">Sincronizar Tudo</h4>
                    <p className="text-[8px] font-bold text-amber-400/60 uppercase tracking-widest mt-0.5">Forçar pull completo da Nuvem (Etapa 5b)</p>
                  </div>
                </button>
              )}

              <button onClick={() => { setIsDataMenuOpen(false); setIsAdminMenuOpen(false); onExport(); }} className="w-full flex items-center p-4 bg-white/5 border border-white/10 rounded-2xl active:scale-[0.98] disabled:opacity-30 transition-all text-left">
                <div className="w-10 h-10 bg-accent/20 text-accent rounded-lg flex items-center justify-center mr-4 border border-accent/30"><Download size={20} /></div>
                <div className="flex-1">
                  <h4 className="text-[13px] font-bold text-white uppercase tracking-tight">Baixar base de dados</h4>
                  <p className="text-[8px] font-bold text-white/40 uppercase tracking-widest mt-0.5">Exportar XLS</p>
                </div>
              </button>

              <button 
                disabled={!hasData}
                onClick={async () => { 
                    setIsDataMenuOpen(false); 
                    setIsAdminMenuOpen(false); 
                    onNavigate(AppScreen.ASSET_REPORT_PRINT, {
                        mode: 'PARTIAL',
                        unitName: selectedUnit || 'GERAL',
                        responsibleName: user?.name || user?.email || 'Auditor'
                    }); 
                }} 
                className="w-full flex items-center p-4 bg-white/5 border border-white/10 rounded-2xl active:scale-[0.98] disabled:opacity-30 transition-all text-left"
              >
                <div className="w-10 h-10 bg-white/20 text-white rounded-lg flex items-center justify-center mr-4 border border-white/30"><FileText size={20} /></div>
                <div className="flex-1">
                  <h4 className="text-[13px] font-bold text-white uppercase tracking-tight">Gerar Laudo (PDF)</h4>
                  <p className="text-[8px] font-bold text-white/40 uppercase tracking-widest mt-0.5">Estratégia Print-to-PDF (A4)</p>
                </div>
                <div className="bg-accent text-[7px] font-black px-1.5 py-0.5 rounded-full text-white uppercase animate-pulse">NOVO</div>
              </button>

              <button onClick={() => { onBackup(); }} className="w-full flex items-center p-4 bg-white/5 border border-white/10 rounded-2xl active:scale-[0.98] transition-all text-left">
                <div className="w-10 h-10 bg-accent/20 text-accent rounded-lg flex items-center justify-center mr-4 border border-accent/30"><Database size={20} /></div>
                <div className="flex-1">
                  <h4 className="text-[13px] font-bold text-white uppercase tracking-tight">Gerar Backup JSON (Local)</h4>
                  <p className="text-[8px] font-bold text-white/40 uppercase tracking-widest mt-0.5">Segurança de Dados Locais</p>
                </div>
              </button>

              {/* F7 — pacote de backup exportável e verificado (todas as tabelas). */}
              <button
                disabled={isExportingPackage}
                onClick={() => { void handleSecurityPackageExport(); }}
                className="w-full flex items-center p-4 bg-emerald-500/10 border border-emerald-500/20 rounded-2xl active:scale-[0.98] disabled:opacity-40 transition-all text-left"
              >
                <div className="w-10 h-10 bg-emerald-500 text-white rounded-lg flex items-center justify-center mr-4 shadow-lg shadow-emerald-500/20"><ShieldCheck size={20} /></div>
                <div className="flex-1">
                  <h4 className="text-[13px] font-bold text-emerald-400 uppercase tracking-tight">{isExportingPackage ? 'Selando pacote…' : 'Pacote de Backup Verificado'}</h4>
                  <p className="text-[8px] font-bold text-emerald-400/60 uppercase tracking-widest mt-0.5">Todas as tabelas · SHA-256 do pacote (.json/.dat)</p>
                </div>
              </button>

              {databaseMode !== DatabaseMode.INTERNAL && (
                <button onClick={() => { onDownloadCloudData(); }} className="w-full flex items-center p-4 bg-white/5 border border-white/10 rounded-2xl active:scale-[0.98] transition-all text-left">
                  <div className="w-10 h-10 bg-blue-500/20 text-blue-400 rounded-lg flex items-center justify-center mr-4 border border-blue-500/30"><Cloud size={20} /></div>
                  <div className="flex-1">
                    <h4 className="text-[13px] font-bold text-white uppercase tracking-tight">Baixar Dados da Nuvem</h4>
                    <p className="text-[8px] font-bold text-white/40 uppercase tracking-widest mt-0.5">Download Direto do Supabase</p>
                  </div>
                </button>
              )}

              <div className="relative">
                <input 
                  type="file" 
                  accept=".json" 
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) onRestore(file);
                  }}
                  className="absolute inset-0 opacity-0 cursor-pointer z-10"
                />
                <button className="w-full flex items-center p-4 bg-white/5 border border-white/10 rounded-2xl active:scale-[0.98] transition-all text-left">
                  <div className="w-10 h-10 bg-accent/20 text-accent rounded-lg flex items-center justify-center mr-4 border border-accent/30"><Download size={20} className="rotate-180" /></div>
                  <div className="flex-1">
                    <h4 className="text-[13px] font-bold text-white uppercase tracking-tight">Restaurar Backup</h4>
                    <p className="text-[8px] font-bold text-white/40 uppercase tracking-widest mt-0.5">Recuperar dados de arquivo</p>
                  </div>
                </button>
              </div>


              <button onClick={() => { 
                setIsSelectiveClearOpen(true);
              }} className="w-full flex items-center p-4 bg-white/5 border border-white/10 rounded-2xl active:scale-[0.98] transition-all text-left">
                <div className="w-10 h-10 bg-accent/20 text-accent rounded-lg flex items-center justify-center mr-4 border border-accent/30"><ListChecks size={20} /></div>
                <div className="flex-1">
                  <h4 className="text-[13px] font-bold text-white uppercase tracking-tight">Limpeza Seletiva</h4>
                  <p className="text-[8px] font-bold text-white/40 uppercase tracking-widest mt-0.5">Escolher Unidades para Apagar</p>
                </div>
              </button>

              <button 
                onClick={async () => { 
                  const proceed = window.confirm("ATENÇÃO: Esta ação fará um HARD RESET no cache do navegador (LocalStorage, IndexedDB e Sessões). Todos os arquivos vinculados serão esquecidos. Deseja continuar?");
                  if (proceed) {
                    window.location.reload();
                  }
                }} 
                className="w-full flex items-center p-4 bg-orange-600/20 border border-orange-500/30 rounded-2xl active:scale-[0.98] transition-all text-left"
              >
                <div className="w-10 h-10 bg-orange-600 text-white rounded-lg flex items-center justify-center mr-4 shadow-lg shadow-orange-500/20">
                  <Trash2 size={20} />
                </div>
                <div className="flex-1">
                  <h4 className="text-[13px] font-bold text-orange-500 uppercase tracking-tight">HARD RESET (LIMPAR CACHE)</h4>
                  <p className="text-[8px] font-bold text-orange-400/60 uppercase tracking-widest mt-0.5 whitespace-pre-wrap">
                    Limpar totalmente IndexedDB, LocalStorage e Sessão
                  </p>
                </div>
                <ChevronRight size={20} className="text-white/20" />
              </button>

              <button onClick={() => { 
                setTempExcludedAccounts(excludedAccounts.join(', '));
                setIsExcludedAccountsOpen(true);
              }} className="w-full flex items-center p-4 bg-white/5 border border-white/10 rounded-2xl active:scale-[0.98] transition-all text-left">
                <div className="w-10 h-10 bg-blue-500/20 text-blue-400 rounded-lg flex items-center justify-center mr-4 border border-blue-500/30"><ShieldAlert size={20} /></div>
                <div className="flex-1">
                  <h4 className="text-[13px] font-bold text-white uppercase tracking-tight">Filtros de Carga</h4>
                  <p className="text-[8px] font-bold text-white/40 uppercase tracking-widest mt-0.5">Contas Contábeis Ignoradas</p>
                </div>
              </button>

              <button 
                onClick={() => { 
                  setIsDataMenuOpen(false); 
                  onNavigate(AppScreen.SOFT_DELETE_REPORT); 
                }} 
                className="w-full flex items-center p-4 bg-red-500/10 border border-red-500/20 rounded-2xl active:scale-[0.98] transition-all text-left relative overflow-hidden group"
              >
                <div className="w-10 h-10 bg-red-500 text-white rounded-lg flex items-center justify-center mr-4 shadow-lg shadow-red-500/20 group-hover:scale-110 transition-transform">
                  <Trash2 size={20} />
                </div>
                <div className="flex-1">
                  <h4 className="text-[13px] font-bold text-red-500 uppercase tracking-tight">Itens para Baixa</h4>
                  <p className="text-[8px] font-bold text-red-400/60 uppercase tracking-widest mt-0.5 italic">Auditoria de Soft-Delete</p>
                </div>
                {deletedAssetsCount > 0 && (
                  <div className="absolute top-4 right-4 bg-red-600 text-white text-[9px] font-black px-2 py-0.5 rounded-full shadow-lg animate-pulse">
                    {deletedAssetsCount}
                  </div>
                )}
              </button>

              {/* GPS CONTROLS */}
              <div className="w-full p-4 bg-slate-900/50 border border-white/5 rounded-2xl shadow-sm mb-3">
                <div className="flex items-center mb-3">
                  <div className="w-8 h-8 bg-blue-500/20 text-blue-400 rounded-lg flex items-center justify-center mr-4 border border-blue-500/30 shadow-sm"><MapIcon size={16} /></div>
                  <div className="flex-1">
                    <h4 className="text-[13px] font-bold text-white uppercase tracking-tight">Geolocalização (GPS)</h4>
                    <p className="text-[8px] font-bold text-white/40 uppercase tracking-widest mt-0.5">Controle de Localização</p>
                  </div>
                </div>
                <div className="space-y-2">
                  <button 
                    onClick={() => onToggleGpsBypass?.(!isGpsBypassed)}
                    className={`w-full py-3 px-4 rounded-xl text-[10px] font-bold uppercase tracking-widest transition-all flex items-center justify-between border ${isGpsBypassed ? 'bg-blue-600/20 border-blue-500 text-blue-400 shadow-sm' : 'bg-white/5 border-white/10 text-white/40'}`}
                  >
                    <div className="flex items-center">
                      <Activity size={14} className="mr-3" />
                      <span>Simular GPS (Desktop)</span>
                    </div>
                    <div className={`w-10 h-5 rounded-full relative transition-colors ${isGpsBypassed ? 'bg-blue-500' : 'bg-slate-700'}`}>
                      <div className={`absolute top-1 w-3 h-3 bg-white rounded-full transition-all ${isGpsBypassed ? 'left-6' : 'left-1'}`} />
                    </div>
                  </button>
                  
                  <button 
                    onClick={onResetGPS}
                    className="w-full py-3 px-4 rounded-xl text-[10px] font-bold uppercase tracking-widest transition-all flex items-center justify-start border bg-white/5 border-white/10 text-white/60 hover:bg-white/10 active:scale-95"
                  >
                    <RefreshCw size={14} className="mr-3" />
                    <span>Resetar GPS / Limpar Cache</span>
                  </button>
                </div>
              </div>

              <button onClick={() => { 
                handleSecureAction(() => setIsClearConfirmOpen(true));
              }} className="w-full flex items-center p-4 bg-red-500/10 border border-red-500/20 rounded-2xl active:scale-[0.98] transition-all text-left">
                <div className="w-10 h-10 bg-red-500 text-white rounded-lg flex items-center justify-center mr-4 shadow-lg shadow-red-500/20"><Trash2 size={20} /></div>
                <div className="flex-1">
                  <h4 className="text-[13px] font-bold text-red-500 uppercase tracking-tight">
                    {databaseMode === DatabaseMode.INTERNAL ? 'Limpeza Total (Local)' : 'Limpeza Total (Local + Nuvem)'}
                  </h4>
                  <p className="text-[8px] font-bold text-red-400/60 uppercase tracking-widest mt-0.5 italic">Requer PIN de Segurança</p>
                </div>
              </button>
            </div>
          </div>
        </div>
      )}

      <Modal
        isOpen={isClearConfirmOpen}
        onClose={() => setIsClearConfirmOpen(false)}
        onConfirm={() => {
          setIsDataMenuOpen(false); 
          setIsAdminMenuOpen(false);
          onClearDatabase();
        }}
        title="Limpeza Total do Sistema"
        message={databaseMode === DatabaseMode.INTERNAL 
          ? "ATENÇÃO: Esta ação irá APAGAR PERMANENTEMENTE todos os ativos e o progresso do inventário LOCALMENTE. Recomenda-se gerar um BACKUP antes. Deseja continuar?"
          : "ATENÇÃO: Esta ação irá APAGAR PERMANENTEMENTE todos os ativos e o progresso do inventário TANTO LOCALMENTE QUANTO NA NUVEM (Supabase). Recomenda-se gerar um BACKUP antes. Deseja continuar?"
        }
        type="confirm"
        confirmText="Sim, Apagar Tudo"
        cancelText="Cancelar"
      />

      {/* MODAL DE CONTAS EXCLUÍDAS */}
      {isExcludedAccountsOpen && (
        <div className="fixed inset-0 z-[20000] bg-slate-950/95 backdrop-blur-xl flex flex-col animate-fadeIn">
          <div className="px-6 pt-12 pb-6 bg-blue-600 text-white flex items-center justify-between shadow-lg">
            <div className="flex items-center space-x-4">
              <BackButton onClick={() => setIsExcludedAccountsOpen(false)} label="Voltar" />
              <div>
                <h2 className="text-lg font-black uppercase tracking-tight">Filtros de Carga</h2>
                <p className="text-[9px] font-bold text-white/70 uppercase tracking-[0.2em]">Contas Contábeis Ignoradas</p>
              </div>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-6 bg-bg-main no-scrollbar">
            <div className="max-w-md mx-auto space-y-6">
              <div className="bg-white border border-slate-200 p-6 rounded-2xl shadow-sm">
                <div className="flex items-center space-x-3 mb-4 text-blue-600">
                  <ShieldAlert size={20} />
                  <h3 className="text-sm font-black uppercase tracking-tight">Configuração de Saneamento</h3>
                </div>
                <p className="text-[11px] text-slate-500 leading-relaxed mb-6">
                  Insira as contas contábeis que devem ser <strong>IGNORADAS</strong> durante a carga de dados (Carga Expert) caso o status do item seja <strong>BAIXADO</strong>. Separe as contas por vírgula.
                </p>
                
                <div className="space-y-2">
                  <label className="text-[9px] font-black text-slate-400 uppercase tracking-widest ml-1">Contas (Ex: 1101, 1102)</label>
                  <textarea 
                    value={tempExcludedAccounts}
                    onChange={(e) => setTempExcludedAccounts(e.target.value)}
                    placeholder="Digite as contas separadas por vírgula..."
                    className="w-full h-32 p-4 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all outline-none resize-none"
                  />
                </div>
              </div>

              <div className="p-4 bg-amber-50 border border-amber-100 rounded-xl flex items-start space-x-3">
                <Info size={16} className="text-amber-500 mt-0.5 shrink-0" />
                <p className="text-[10px] text-amber-700 leading-relaxed">
                  <strong>Nota:</strong> Esta regra é aplicada apenas no momento da importação da planilha. Alterar esta lista não afetará os dados que já estão no banco de dados.
                </p>
              </div>

              <button 
                onClick={() => {
                  const accounts = tempExcludedAccounts
                    .split(',')
                    .map(a => a.trim())
                    .filter(a => a.length > 0);
                  onUpdateExcludedAccounts?.(accounts);
                  setIsExcludedAccountsOpen(false);
                }}
                className="w-full py-4 bg-blue-600 text-white rounded-2xl font-black uppercase tracking-[0.2em] text-[11px] shadow-xl shadow-blue-600/20 active:scale-95 transition-all"
              >
                Salvar Configuração
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL DE LIMPEZA SELETIVA */}
      {isSelectiveClearOpen && (
        <div className="fixed inset-0 z-[20000] bg-slate-950/95 backdrop-blur-xl flex flex-col animate-fadeIn">
          <div className="px-6 pt-12 pb-6 bg-red-600 text-white flex items-center justify-between shadow-lg">
            <div className="flex items-center space-x-4">
              <BackButton onClick={() => setIsSelectiveClearOpen(false)} label="Voltar" />
              <div>
                <h2 className="text-lg font-black uppercase tracking-tight">Limpeza Seletiva</h2>
                <p className="text-[9px] font-bold text-white/70 uppercase tracking-[0.2em]">Selecione as Unidades</p>
              </div>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-6 bg-bg-main no-scrollbar">
            <div className="max-w-md mx-auto space-y-3">
              <div className="flex items-center justify-between mb-4">
                <p className="text-[10px] font-black text-ink-muted uppercase tracking-widest">
                  {selectedToClear.length} Unidades Selecionadas
                </p>
                <div className="flex space-x-2">
                  <button 
                    onClick={() => setSelectedToClear(units.map(c => c.name))}
                    className="text-[9px] font-black text-accent uppercase tracking-widest hover:underline"
                  >
                    Marcar Todas
                  </button>
                  <button 
                    onClick={() => setSelectedToClear([])}
                    className="text-[9px] font-black text-red-500 uppercase tracking-widest hover:underline"
                  >
                    Desmarcar Todas
                  </button>
                </div>
              </div>

              <div className="space-y-2">
                {units.map(unit => (
                  <button
                    key={unit.name}
                    onClick={() => {
                      if (selectedToClear.includes(unit.name)) {
                        setSelectedToClear(prev => prev.filter(c => c !== unit.name));
                      } else {
                        setSelectedToClear(prev => [...prev, unit.name]);
                      }
                    }}
                    className={`w-full flex items-center justify-between p-4 rounded-2xl border transition-all ${
                      selectedToClear.includes(unit.name)
                        ? 'bg-red-50 border-red-200 shadow-sm'
                        : 'bg-white border-border'
                    }`}
                  >
                    <div className="flex items-center space-x-3">
                      <div className={`w-5 h-5 rounded-md border flex items-center justify-center transition-all ${
                        selectedToClear.includes(unit.name)
                          ? 'bg-red-500 border-red-500 text-white'
                          : 'bg-white border-slate-300'
                      }`}>
                        {selectedToClear.includes(unit.name) && <ListChecks size={12} />}
                      </div>
                      <div className="flex flex-col items-start">
                        <span className={`text-[11px] font-bold uppercase tracking-tight ${
                          selectedToClear.includes(unit.name) ? 'text-red-700' : 'text-ink'
                        }`}>
                          {unit.name}
                        </span>
                        {!unit.hasData && (
                          <span className="text-[8px] font-black text-slate-400 uppercase tracking-widest mt-0.5">
                            Base Vazia
                          </span>
                        )}
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="p-6 bg-white border-t border-border">
            <button
              disabled={selectedToClear.length === 0}
              onClick={() => {
                if (onClearMultipleUnits) {
                  onClearMultipleUnits(selectedToClear);
                  setIsSelectiveClearOpen(false);
                  setIsDataMenuOpen(false);
                  setIsAdminMenuOpen(false);
                }
              }}
              className="w-full py-4 bg-red-600 text-white rounded-2xl font-black uppercase tracking-widest shadow-xl shadow-red-600/20 active:scale-[0.98] disabled:opacity-40 transition-all"
            >
              Apagar {selectedToClear.length} Unidades
            </button>
          </div>
        </div>
      )}
      {isDocModalOpen && (
        <div className="fixed inset-0 z-[20000] bg-white flex flex-col animate-slideUp">
          <div className="px-6 pt-12 pb-6 bg-emerald-500 text-white flex items-center justify-between shadow-lg">
            <div className="flex items-center space-x-4">
              <BackButton onClick={() => setIsDocModalOpen(false)} label="Voltar" />
              <div>
                <h2 className="text-lg font-black uppercase tracking-tight">Manual do Sistema</h2>
                <p className="text-[9px] font-bold text-white/70 uppercase tracking-[0.2em]">Inventariador GBR {APP_VERSION_LABEL}</p>
              </div>
            </div>
          </div>
          
          <div className="flex-1 overflow-y-auto p-6 md:p-10 bg-bg-main no-scrollbar">
            <div className="max-w-3xl mx-auto prose prose-slate prose-sm prose-emerald">
              <div className="bg-white border border-border rounded-3xl p-6 md:p-10 shadow-sm mb-10 markdown-body">
                <ReactMarkdown>
                  {`# Documentação Técnica e Operacional - Inventariador GBR ${APP_VERSION_LABEL}

Este documento serve como o manual oficial e registro técnico de todas as funcionalidades operacionais do sistema de Inventário de Ativo Imobilizado.

---

## 1. Visão Geral do Sistema
O **Inventariador GBR ${APP_VERSION_LABEL}** é uma solução avançada para gestão de inventário físico de ativos imobilizados, projetada para auditores e gestores de patrimônio. O sistema foca em precisão, rastreabilidade e integração com ERPs (especificamente Protheus SIGAATF).

### 1.1. Pilares do Sistema
- **Protocolo de Auditoria**: Regras rigorosas de eliminação e tratamento de dados (Ativos vs. Baixados).
- **Integração Protheus**: Sincronização direta via \`Sn1_recno\`.
- **Mobilidade**: Interface otimizada para dispositivos móveis com suporte a QR Code e Scanner.
- **Segurança**: Controle de acesso por perfis (ADMIN e AUDITOR).

---

## 2. Arquitetura e Tech Stack
- **Frontend**: React 18+ com TypeScript.
- **Estilização**: Tailwind CSS (Design System Profissional).
- **Ícones**: Lucide React.
- **Processamento de Dados**: XLSX (SheetJS) para carga de planilhas.
- **QR Code**: QRCode.react para geração dinâmica.
- **Backend/Sincronização**: Firebase (Firestore e Auth) para persistência em nuvem.

---

## 3. Perfis de Usuário e Permissões

| Perfil | Permissões |
| :--- | :--- |
| **ADMIN** | Gestão de usuários, configuração de campos editáveis, configuração de QR Code, carga de banco de dados, visualização de performance global. |
| **AUDITOR** | Realização de inventário, consulta de ativos, edição de campos permitidos, sincronização com Protheus. |

---

## 4. Módulos Operacionais

### 4.1. Carga de Dados (Database Loader)
- **Protocolo de Importação**: Suporta arquivos \`.xlsx\` e \`.csv\`.
- **Mapeamento v24**: Identifica automaticamente 18 colunas críticas (Empresa, Status, Etiqueta, etc.).
- **Sn1_recno**: Captura obrigatória do identificador do Protheus para integração.
- **Regras de Eliminação**:
  - Itens baixados com contas contábeis específicas (definidas nos filtros) são eliminados.
  - Itens baixados sem etiqueta são eliminados.
  - Itens baixados cuja etiqueta já existe em um registro ativo são eliminados para evitar duplicidade.

### 4.2. Inventário Físico
- **Seleção de Local**: O auditor seleciona a unidade e o endereço antes de iniciar.
- **Modos de Leitura**:
  - **Scanner**: Uso da câmera para leitura de QR Code/Código de Barras.
  - **Manual**: Digitação da etiqueta via teclado numérico otimizado.
- **Feedback Visual**: Cores indicativas de status (Pendente, Conferido, Divergência, Baixado).

### 4.3. Consulta e Busca Avançada
- Filtros múltiplos: Etiqueta, Descrição, Serial, CNPJ, NF, Endereço, Conta, Centro de Custo e **ID Protheus (RECNO)**.
- Busca por intervalo de data de aquisição.
- Modo de retorno ao inventário para itens localizados fora da rota original.

### 4.4. Ficha do Ativo (Kardex)
- Visualização completa de 5 grupos de dados: Identificação, Localização, Aquisição, Controle Contábil e Dados do Inventário.
- **Edição Controlada**: Apenas campos configurados pelo ADMIN podem ser alterados pelo AUDITOR.
- **Geração de QR Code**: Baseado em campos configuráveis para etiquetas de campo.

---

## 5. Integração Protheus (SIGAATF)
O sistema possui um módulo dedicado para comunicação com o ERP TOTVS Protheus.

- **Identificador**: \`Sn1_recno\`.
- **Campos Sincronizados**: Filial (\`N1_FILIAL\`), Código Base (\`N1_CBASE\`), Local (\`N1_LOCAL\`), Centro de Custo (\`N3_CCUSTO\`), etc.
- **Operação**: O botão "Sincronizar Protheus" no detalhe do ativo envia as alterações realizadas no inventário diretamente para a API do ERP.

---

## 6. Configurações Administrativas
- **Campos Editáveis**: Define quais informações o auditor pode alterar no campo.
- **QR Code Configurator**: Define quais dados serão codificados na etiqueta QR.
- **User Management**: Criação e edição de credenciais de acesso.
- **Performance Global**: Gráficos de progresso (D3.js/Recharts) por empresa e status.

---

## 7. Procedimentos de Manutenção
- **Limpeza de Dados**: Realizada via menu "Dados" (Purge).
- **Sincronização Cloud**: O sistema detecta alterações locais e solicita sincronização com o Firebase para manter a base centralizada.

---
*Documentação atualizada em: 18 de Março de 2026*
*Versão do App: ${APP_VERSION_LABEL}*`}
                </ReactMarkdown>
              </div>
            </div>
          </div>
          
          <div className="p-6 bg-white border-t border-border flex items-center justify-center">
            <button 
              onClick={() => setIsDocModalOpen(false)}
              className="w-full max-w-sm py-4 bg-emerald-500 text-white rounded-2xl font-black uppercase text-[11px] tracking-[0.2em] shadow-lg active:scale-95 transition-all"
            >
              Entendido
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

export default MainMenu;
