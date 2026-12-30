
// Inventariador GBR — Force Update to MPULMON Project
logger.info(">>> [System] Iniciando Inventariador GBR — Modo de Isolamento Ativo...");
import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { flushSync } from 'react-dom';
import { Routes, Route } from 'react-router-dom';
import { PermissionGate } from './components/PermissionGate';
import { Capacitor } from '@capacitor/core';
import { startSecurityMonitor, checkRuntimeIntegrity } from './services/securityService';
import { validateAndPushRoute, registerToastCallback } from './services/NavigationGuardService';
import { AppModule, AppScreen, User, Asset, InventoryState, DatabaseStatus, TagInventario, ScannerMode, InventorySearchMode, ScanFeedbackMode, DatabaseMode, SearchFilters, UserRole, AuditLogEntry, TransactionOrigin, InventoryCampaign, UnitConfig, ModalConfig, NavigationParams } from './types';
import { getAssetUnit, pertenceAUnidade, normalizeKey } from './utils/schema';
import { deParaDaConferencia, effectiveAssetAddress, localDaConferencia, localDoLote, rotuloDePara } from './utils/assetAddress';
import { unitContextKey, splitUnitContextKey, matchTenantUnit, UNIT_SEPARATOR } from './utils/unitContextUtils';
import { collectGpsAnchorsFromStorage, isConfiguredAnchorRecord } from './utils/gpsAnchors';
import { recordPerf, savePerfBaseline, scheduleIdle, startBootPerf } from './utils/perfMetrics';
import { normalizeFlag } from './utils/normalize';
import {
  summarizeDistinctKeys,
  summarizeDuplicateAssetKeys,
  uniqueAssetsForDisplay
} from './utils/dedupAssets';
import { marcarAlteracaoLocal, mesclarComExclusao } from './utils/pendencia';
import { mesclarConflitoPorCampo } from './utils/mergePorCampo';
import { ativoTemPendencia, avancarCheckpoint, idsComPendencia, indiceDoAtivoLocal, linhasQueMudaram, mesclarEventoDeAtivo } from './utils/realtimeAtivos';
import { isSystemLocked } from './utils/systemLock';
import { useBackgroundSyncTimer, EVENTO_CICLO_SEM_PENDENTES } from './hooks/useBackgroundSyncTimer';
import { ehSessaoDeAparelho } from './utils/sessaoNuvem';
import type { ResultadoDaVerificacaoDeIntegridade } from './utils/avisoIntegridade';
import { isConferido, marcarConferido, statusAoDesmarcar } from './utils/conferencia';
import { origemAoConferir } from './utils/origemConferencia';
import { normalizarLeiturasDeConferencia } from './utils/normalizacaoLeitura';
import { listasDoEstado } from './utils/estadoInventario';
import { marcarSincronizadoLocal } from './utils/syncFalha';
import {
  AVISO_AREA_NAO_SUBIU,
  EVENTO_AREA_NAO_SINCRONIZOU,
  lerAvisoAreaNaNuvem,
  limparAvisoAreaNaNuvem
} from './utils/avisoAreaNaNuvem';
import { comTecto, TempoEsgotadoError } from './utils/comTecto';
import { preservarValorDeAquisicaoLocal, valorDeAquisicao } from './utils/valorAquisicao';
import { descreverErroNuvem, pareceFalhaDeCanal } from './utils/erroNuvem';
import { mergeDeltaPull } from './utils/mergeDeltaPull';
import { mesclarLinhaDoPull } from './utils/mergePullCompleto';
import { estadoComPendenciaDoDisco, idsPendentesNoDisco } from './utils/pendenciaDoDisco';
import { canAccessDatabaseManager, isAppManagedSession, isLocalSessionProfile, resolveProfileUnitId } from './utils/authUtils';
import { ADMIN_SEED_VERIFIER, createPasswordVerifier, stripUserSecrets } from './utils/passwordHash';
import { writeAppUsersCache } from './utils/appUsersCache';
import { isUnitInScope } from './utils/unitScope';
import { limparLocalStoragePreservandoSessaoNuvem, MENSAGEM_SESSAO_AUSENTE } from './utils/sessaoNuvem';

/**
 * SESSÃO DA NUVEM EXPIRADA NA DESCIDA — o que o operador lê e onde tem a ação.
 * Um só texto para o aviso da barra e para o modal: o 42501 sem token não é
 * falta de permissão na nuvem, é o aparelho sem sessão.
 */
const MENSAGEM_SESSAO_EXPIRADA_DESCIDA =
  'Sessão da Nuvem expirada — entre com e-mail e senha para baixar a base.';
import { useSyncStore } from './stores/syncStore';
import { normalizeSearchFilters } from './utils/consultationFilters';
import { isAdminUser, userHasPermission } from './services/rbacService';
import { contarAuditoriaPendente } from './services/auditoriaNuvem';
import { canPushToCloud } from './services/pushGate';
import {
  devePedirConfirmacaoAoFechar,
  mensagemDeSaida,
  totalDeEscritasPendentes,
} from './utils/guardaSaida';
import { canonicalRole, isFieldAuditorRole } from './utils/roles';
import {
  emRecuperacaoDeSenha,
  limparRecuperacaoDeSenha,
  marcarRecuperacaoDeSenha
} from './utils/passwordRecovery';
import { tokensDoLinkDeRecuperacao } from './utils/recoveryLink';

// Extend Window interface for pushScreen
declare global {
  interface Window {
    pushScreen?: (s: AppScreen, params?: NavigationParams) => void;
    clickResetTimeout?: ReturnType<typeof setTimeout>;
    setShowErrorModal?: (show: boolean) => void;
  }
}
import Modal from './components/Modal';
const Login = React.lazy(() => import('./components/Login'));
const RecoveryPassword = React.lazy(() => import('./components/RecoveryPassword'));
import Register from './components/Register';
const MainMenu = React.lazy(() => import('./components/MainMenu'));
const DatabaseManagerScreen = React.lazy(() => import('./screens/DatabaseManagerScreen').then(m => ({ default: m.DatabaseManagerScreen })));
const LoadHistoryScreen = React.lazy(() => import('./screens/LoadHistoryScreen').then(m => ({ default: m.LoadHistoryScreen })));
const LicenseProvisioning = React.lazy(() => import('./components/LicenseProvisioning'));
import AssetDetail from './components/AssetDetail';
import SoftDeleteReport from './components/SoftDeleteReport';
import ImpairmentReport from './components/ImpairmentReport';
import Inventory from './components/Inventory';
import Labeling from './components/Labeling'; 
import GPSComplianceGuard from './components/GPSComplianceGuard';
import Signature from './components/Signature';
import localforage from 'localforage';
import { capturarGpsDoAtivo, deveRastrearGpsContinuo, persistableAssetGps, shouldAttemptAssetGpsCapture, startAutonomousTracking, stopAutonomousTracking } from './utils/gpsUtils';
import { lerCalibracao } from './utils/calibracaoGps';
import { temPontoManual } from './utils/assetGps';
import AddressSelector from './components/AddressSelector';
const Dashboard = React.lazy(() => import('./components/Dashboard'));
import UserManagement from './components/UserManagement';
import PublicKardex from './components/PublicKardex';
import ChangePassword from './components/ChangePassword';
import FieldConfigurator from './components/FieldConfigurator';
import QrCodeConfigurator from './components/QrCodeConfigurator';
import GlobalPerformance from './components/GlobalPerformance';
import AccountReconciliation from './components/AccountReconciliation';
import Consultation from './components/Consultation';
import AssetMap from './components/AssetMap';
import ActiveSearch from './components/ActiveSearch';
import ModuleSelector from './components/ModuleSelector';
import AssetControlModule from './components/AssetControlModule';
import EntrarNaNuvemModal from './components/EntrarNaNuvemModal';
import TenantWorkSelector from './components/TenantWorkSelector';
import WorkContextSelector from './components/WorkContextSelector';
import { processarRoteamentoPosLoginSaas, resolveModuleEntryScreen, shouldReturnHubToWorkContext, historicoAposVoltar, SupabaseUserProfile } from './utils/routingUtils';
import { resolveTenantId, firstTenantid, readSessionTenantId, readLocalTenantId, clearTenantContext } from './utils/tenantUtils';
import { isSovereigntyLocked, sealSovereignty, unsealSovereignty, notifySovereigntyChanged } from './utils/sovereignty';
import { planBaseModeSwitch } from './utils/baseModeTransition';
import { fecharComAuditoriaGravada } from './utils/baseModeRestart';
import { buildWorkContexts, persistWorkContext, normalizeWorkTenant, normalizeWorkFilial, persistLastWorkContext, readLastWorkContext, resolveWorkContextPreselection, nomeDaFilialDaBarra, isFilialSentinela, filialInicialDoDono } from './utils/workContextUtils';
import type { WorkContext } from './utils/workContextUtils';
import { buildUnitReleaseMap, campaignUnitKeys, collectConfiguredUnitNames, describeUnitReleaseMissing, isActiveCampaign, isUnitInReleaseSet, readActiveCampaignCache, readUnitRelease, type UnitReleaseMap } from './utils/unitRelease';
import { loadCampaignUnitsForRelease } from './utils/campaignRelease';
import { markPullCompleted, wasPullCompleted, shouldSkipPull, hasLocalBaseData } from './utils/syncDedup';
import {
  readCheckpointForDelta,
  clearSyncCheckpoint,
  clearAllSyncCheckpoints,
  computeMaxUpdatedAt,
  resolveDeltaMode,
  syncCheckpointKey
} from './utils/syncCheckpoint';
import { resolveUnitFilter, resolveBootUnitFilter, resolveBootPullPlan, resolveSyncPullScope, unitListScope, decideUnitListAction, hasFiliaisLocaisDoContrato, unitNamesCacheKey, readUnitNamesCache, writeUnitNamesCache } from './utils/unitContextUtils';
import { buildAccessDiagnostic, sessaoPersistidaNasChaves } from './utils/accessDiagnostics';
import { clearPersistedSession, hasLocalSessionInCache, manterSessaoDoAparelhoSemNuvem, resolveInitialScreenHistory, restorePersistedSession, reterSessaoNoEventoDeAuth, sanitizePersistedSession, sanitizeSessionUserCache, writePersistedSession } from './utils/sessionPersistence';
import { shouldForceUnitOnEmptyBase } from './utils/bootRedirects';
import { entradasDoHistorico } from './utils/historicoDoAtivo';
import { screenToPath, telaDoEstado } from './router/routes';
import { escreverHash, historicoDeAncoragem, proximaPilha } from './utils/navegacaoHash';
// import TrustOnboarding from './components/TrustOnboarding';
import AuditLogs from './components/AuditLogs';
import CampaignManager from './components/CampaignManager';
import FloatingHelp from './components/FloatingHelp';
import PrivacyCenter from './components/PrivacyCenter';
import OnboardingWizard from './components/OnboardingWizard';
import BiometricRegistration from './components/BiometricRegistration';
import ThemePalette from './components/ThemePalette';
import AssetPrintView from './components/AssetPrintView';
import SyncManager from './components/SyncManager';
import SyncBadge from './components/SyncBadge';
import BaseModeBeacon from './components/BaseModeBeacon';
import NuvemPendentesCard from './components/NuvemPendentesCard';
import UnitConfigurator from './components/UnitConfigurator';
import StressTestManager from './components/StressTestManager';

import { sqliteService, db, DexieAsset } from './services/sqliteService';
import { linhasDaUnidade, type TabelaPorUnidade } from './services/indiceDaUnidade';
import { auditService } from './services/auditService';
import { telemetryService } from './services/telemetryService';
import { motion } from 'motion/react';
import { APP_LOGO } from './constants';
import Building2 from 'lucide-react/dist/esm/icons/building-2';
import ShieldCheck from 'lucide-react/dist/esm/icons/shield-check';
import FileText from 'lucide-react/dist/esm/icons/file-text';
import Cloud from 'lucide-react/dist/esm/icons/cloud';
import Loader2 from 'lucide-react/dist/esm/icons/loader-2';
import RefreshCw from 'lucide-react/dist/esm/icons/refresh-cw';
import X from 'lucide-react/dist/esm/icons/x';
import ShieldAlert from 'lucide-react/dist/esm/icons/shield-alert';
import AlertTriangle from 'lucide-react/dist/esm/icons/alert-triangle';
import Activity from 'lucide-react/dist/esm/icons/activity';
import HardDrive from 'lucide-react/dist/esm/icons/hard-drive';
import Database from 'lucide-react/dist/esm/icons/database';
import CheckCircle2 from 'lucide-react/dist/esm/icons/check-circle-2';
import * as XLSX from 'xlsx';
import { saveInventory, loadInventory, clearInventory, clearMultipleInventories, backupInventory, restoreInventory, saveConfigOnly, checkInventoryIntegrity } from './services/persistenceService';
import { Session, type AuthChangeEvent } from '@supabase/supabase-js';
import { fetchUnitNamesFromCloud, getAssetByTag, fetchFullInventory, fetchAssetsChangedSince, mapCloudAssetRow, clearCloudInventory, subscribeToInventoryChanges, subscribeToAssetChanges, syncAssetsToCloud, syncAssetsToCloudAndMark, syncConfigToCloud, resetCloudPushBlockedNotice, syncUsersToCloud, fetchUsersFromCloud, supabase, ensureUserProfile, logAuditEvent, fetchUnitConfigs, flushAncorasPendentes, fetchCampaigns, isInternalMode, getInitialDatabaseMode, isOnlineDatabaseMode, estadoDaSessaoNuvem, isSessaoDeEnvioEmMassa, garantirSessaoDoAparelho, garantirSessaoNuvemParaEnvio, SessaoNuvemAusenteError } from './services/supabaseService';
import { CloudPushPolicyError, nextCloudPushBlockedBackoff } from './utils/cloudPushGuard';
import { chavesComFalhaDeEnvio, getPendingSyncItems, processDataSyncQueue, processSyncQueue } from './services/syncService';
import { registarAceitesDoEnvio, zerarAceitesDoEnvio } from './services/aceitesDoEnvio';
import { checkNativeBiometry, isBiometricSupported, hasBiometricRegistered, isNativeAppShell } from './services/biometricService';
import {
  BIOMETRIC_FALLBACK_ACTION,
  BIOMETRIC_REGISTER_ACTION,
  biometricReasonText,
  resolveBiometricStep,
  type BiometricDecision,
  type BiometricReason
} from './utils/biometricPolicy';
import { safeStringify } from './services/utils';
import { determineAssetTag, tagParaSaida } from './services/tagService';

import { requestPersistentStorage, localDb, toReactAsset } from './services/localDbService';
import { demoService } from './services/demoService';
import { FileSystemStorageService } from './services/FileSystemStorageService';
import { verifyAndRestorePhysicalBackup } from './services/DatabaseLoaderService';
import { logger } from './utils/logger';
import { vigiarArranque } from './utils/bootArranque';
import { APP_VERSION_LABEL } from './utils/appVersion';

export class AppBootstrapError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AppBootstrapError';
  }
}

const ADMIN_EMAIL = import.meta.env.VITE_ADMIN_EMAIL || "";

// F0 (Malha de Auditoria): cronômetro do boot — começa no início da navegação
// (performance.timeOrigin) e fecha quando o carregamento de dados termina
// (isDataLoaded -> true), cobrindo documento, scripts e pull.
const APP_BOOT_STARTED_AT = startBootPerf();
let bootPerfRecorded = false;

/**
 * F0: grava o retrato da linha de base sem bloquear o fluxo medido.
 * Chamado no fim do boot e no fim de um pull completo (persistência concluída).
 *
 * A contagem das duas tabelas espelhadas percorre a base inteira: fica para um momento
 * ocioso (`scheduleIdle`) para não pesar no boot nem competir com a gravação.
 */
const autoRegisterPerfBaseline = (
  trigger: 'boot' | 'pull.full',
  tenantid?: string | null
): void => {
  scheduleIdle(async () => {
    try {
      // Migração de casing uma vez por base, fora da contagem (transação própria).
      await sqliteService.migrateLegacyTenantids();
      // Grafias antigas de «conferido» (`true`/`'1'`/coluna de auditoria) →
      // canónica `1` + data da leitura. Também uma vez por base (marcador).
      await sqliteService.migrateLegacyConferencia();
      const mirrors = await sqliteService.countAssetMirrors(tenantid || null);
      // Base vazia (boot sem dados/login) não é linha de base: preserva o último
      // retrato útil em vez de o sobrescrever com zeros.
      if (mirrors.total === 0) return;
      savePerfBaseline({ tenantid: tenantid || null, mirrors, trigger });
    } catch (err) {
      logger.warn('>>> [PERF] Falha ao registrar linha de base automática:', err);
    }
  });
};
const MAX_SYNC_QUEUE_SIZE = 5000; // Limite de segurança para fila de sincronização (Carga em Massa)

// Helper para verificar se um usuário é admin
const checkIsAdmin = (u: User | null | undefined) => {
  let email = u?.email?.toLowerCase() || '';
  let role = u?.role;
  let isAdm = u?.isAdmin;

  if (!u) {
    try {
      const userStr = sessionStorage.getItem('app_current_user');
      if (userStr) {
        const parsed = JSON.parse(userStr);
        email = parsed?.email?.toLowerCase() || '';
        role = parsed?.role;
        isAdm = parsed?.isAdmin || parsed?.is_admin;
      }
    } catch { /* ignore */ }
  }

  const roleStr = canonicalRole(role);
  return roleStr === 'ADMIN' || 
         roleStr === 'MASTER' || 
         !!isAdm || 
         email === ADMIN_EMAIL.toLowerCase();
};

// Error Boundary Component
class ErrorBoundary extends React.Component<{ children: React.ReactNode }, { hasError: boolean, error: Error | null, componentStack?: string }> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, error: null, componentStack: '' };
  }
  static getDerivedStateFromError(error: Error) {
    return { hasError: true, error };
  }
  componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
    logger.error("App Crash:", error, errorInfo);
    // Diagnostico: persiste a pilha do crash (message + stack + componentStack) para depuracao
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem('gbr_last_crash', JSON.stringify({
          message: error.message,
          stack: error.stack,
          componentStack: errorInfo.componentStack
        }));
      }
    } catch { /* ignore */ }
    try {
      this.setState({ componentStack: errorInfo.componentStack || "" });
    } catch { /* ignore */ }
    try {
      const activeUserJson = typeof window !== 'undefined' ? sessionStorage.getItem('app_current_user') : null;
      const activeUser = activeUserJson ? JSON.parse(activeUserJson) : null;
      const email = activeUser?.email || 'anonimo@gbr.com';
      const tenantid = resolveTenantId(activeUser) || readSessionTenantId() || '';
      
      logAuditEvent({
        user_email: email,
        action: 'APP_CRASH',
        table_name: 'system_errors',
        details: JSON.stringify({
          message: error.message,
          stack: error.stack,
          componentStack: errorInfo.componentStack
        }).substring(0, 5000),
        tenantid: tenantid
      }).catch(err => logger.warn("Erro ao registrar log de crash:", err));
    } catch (logErr) {
      logger.warn("Falha ao tentar logar crash:", logErr);
    }
  }
  render() {
    if (this.state.hasError) {
      return (
        <div className="h-screen w-full flex flex-col items-center justify-center p-8 bg-bg-main text-center">
          <div className="w-32 h-32 bg-surface border border-border rounded-full flex items-center justify-center mb-6 shadow-2xl shadow-red-500/10 overflow-hidden p-1">
            <img 
              src={APP_LOGO} 
              alt="GBR Auditoria Logo" 
              className="w-full h-full object-cover rounded-full"
              referrerPolicy="no-referrer"
            />
          </div>
          <h1 className="text-2xl font-bold text-ink mb-2 uppercase tracking-tight">Ops! Algo deu errado</h1>
          <p className="text-sm text-ink-muted mb-8 max-w-xs">
            Ocorreu um erro inesperado na interface. Tente reiniciar o aplicativo ou limpar o cache.
          </p>
          <div className="space-y-3 w-full max-w-xs">
            <button 
              onClick={() => window.location.reload()} 
              className="w-full py-4 bg-accent text-white rounded-2xl font-bold uppercase tracking-widest shadow-lg shadow-accent/20 active:scale-95 transition-all"
            >
              Recarregar App
            </button>
            <button 
              onClick={() => {
                localStorage.clear();
                window.location.href = '/';
              }} 
              className="w-full py-4 bg-surface border border-border text-ink-muted rounded-2xl font-bold uppercase tracking-widest active:scale-95 transition-all"
            >
              Limpar Tudo e Sair
            </button>
          </div>
          <pre className="mt-8 p-4 bg-surface border border-border rounded-lg text-[10px] text-ink-muted overflow-auto max-w-full text-left">
            {String(this.state.error)}
            {this.state.error && this.state.error.stack ? "\n\n--- STACK ---\n" + this.state.error.stack : ""}
            {this.state.componentStack ? '\n\n--- COMPONENT STACK ---\n' + this.state.componentStack : ''}
          </pre>
        </div>
      );
    }
    return this.props.children;
  }
}

const getInitialInventoryState = (mode: DatabaseMode): InventoryState => ({ 
  assets: [], 
  companies: [], 
  lastUpdated: null, 
  status: DatabaseStatus.EMPTY,
  editableFields: ['DESCRICAODOATIVO', 'SERIAL', 'ENDERECO'],
  qrCodeFields: ['ETIQUETA'],
  scannerMode: ScannerMode.BARCODE,
  autoConfirmOnScan: true,
  scanFeedbackMode: ScanFeedbackMode.BOTH,
  inventorySearchMode: InventorySearchMode.MANUAL,
  immersiveMode: false,
  darkMode: localStorage.getItem('app_dark_mode') === 'true',
  batterySaver: localStorage.getItem('app_battery_saver') === 'true',
  protheusIntegrationEnabled: localStorage.getItem('app_protheus_enabled') === 'true',
  protheusApiUrl: localStorage.getItem('app_protheus_url') || '',
  mandatoryPhotoOnDivergence: localStorage.getItem('app_mandatory_photo_divergence') === 'true',
  mandatoryPhotoOnNewItem: localStorage.getItem('app_mandatory_photo_new') === 'true',
  excludedAccounts: JSON.parse(localStorage.getItem('app_excluded_accounts') || '[]'),
  databaseMode: mode,
  hasCompletedOnboarding: localStorage.getItem('app_onboarding_completed') === 'true'
});

const removerLoaderEstatico = () => {
  try {
    const loader = document.getElementById('gbr-initial-loader') || document.getElementById('app-loader');
    if (loader && loader.style.display !== 'none') {
      logger.info(">>> [App] Removendo gbr-initial-loader de forma limpa e coordenada.");
      loader.style.opacity = '0';
      setTimeout(() => {
        loader.style.display = 'none';
        loader.remove();
      }, 200);
    }
  } catch (err) {
    logger.warn(">>> [GBR-Emergency] Erro ao remover loader estático", err);
  }
};

export function InitializeBootPipeline(): void {
  try {
    // 1. Só fantasmas são purgados. Uma sessão local (credencial do app) tem de
    // sobreviver ao F5: era esta remoção incondicional que devolvia o dono ao
    // login em cada recarregamento.
    // Fechar o separador apaga o `sessionStorage`; a cópia com prazo em
    // `localStorage` repõe o perfil antes de qualquer decisão de arranque.
    restorePersistedSession();

    // Qualquer perfil no cache veio de um login concluído (local ou nuvem):
    // fica, para o app poder abrir sem rede. A revalidação com a nuvem corre
    // depois, e sem rede mantém a sessão do aparelho.
    const manterSessao = hasLocalSessionInCache();

    if (!manterSessao) {
      sessionStorage.removeItem('app_current_user');
      sessionStorage.removeItem('tenantid');
    }

    // 2. Isolamento e equivalência de diretório físico via Capacitor
    if (Capacitor.isNativePlatform()) {
      // Gravação restrita e segura em armazenamento local mobile
      logger.info("[SRE_BOOT] Plataforma nativa detectada. Inicializando GBR_KARDEK_DATA/local_assets_secure.dat");
    } else {
      // Fallback permanente para o ambiente Desktop/Windows
      localStorage.setItem('gbr_directory_target', 'C:\\GBR_Inventario');
      logger.info("[SRE_BOOT] Ambiente Desktop/Windows detectado. Diretório alvo: C:\\GBR_Inventario");
    }

    // 3. Rota Zero Absoluta apenas sem sessão a preservar (F5 com login válido
    //    continua de onde estava).
    if (!manterSessao) {
      const rotaInicial: AppScreen[] = [AppScreen.LOGIN];
      localStorage.setItem('gbr_kardek_history', JSON.stringify(rotaInicial));
    }

  } catch (error) {
    // Fallback de contingência para evitar tela preta
    logger.error('[SRE_BOOT] Erro no pipeline de inicialização:', error);
    try {
      localStorage.setItem('gbr_kardek_history', JSON.stringify([AppScreen.LOGIN]));
    } catch { /* ignorar falha de localStorage */ }
  } finally {
    // Latência Zero: Remove loader estático garantindo boot abaixo de 150ms
    const loader = document.getElementById('gbr-static-loader') || document.getElementById('gbr-initial-loader');
    if (loader) {
      loader.style.opacity = '0';
      setTimeout(() => {
        loader.style.display = 'none';
        loader.remove();
      }, 200);
    }
  }
}

// App Component
// NOTA: InitializeBootPipeline() NÃO é chamado em nível de módulo —
// a chamada prematura remove o loader estático antes do React montar,
// causando tela preta se algo falhar. A inicialização ocorre dentro
// do useEffect no componente App, após o React montar com segurança.
const App: React.FC = () => {
  // NOTA: Bloco de iFrame session injection removido no commit de limpeza —
  // era código comentado desde o Regime v4.50-PROD.

  const [sqliteStatus, setSqliteStatusState] = useState(() => {
    const rawFilial = sessionStorage.getItem('filial') || sessionStorage.getItem('selectedUnit');
    const storedFilial = rawFilial ? rawFilial.replace(/%22|%2522|"/g, '').trim() : '';
    const hasFilial = storedFilial && storedFilial !== "CARREGANDO..." && storedFilial !== "";
    return {
      connected: !!hasFilial,
      loading: !hasFilial,
      error: null as string | null,
      status: hasFilial ? DatabaseStatus.ACTIVE : DatabaseStatus.EMPTY as DatabaseStatus | string
    };
  });

  const [isDataLoaded, setIsDataLoaded] = useState(false);
  const [isDatabaseLoaded, setIsDatabaseLoaded] = useState<boolean>(() => {
    return localStorage.getItem('isDatabaseLoaded') === 'true' || sessionStorage.getItem('isDatabaseLoaded') === 'true';
  });

  useEffect(() => {
    if (isDatabaseLoaded) {
      logger.info('>>> [DATABASE] Banco de dados inicializado de forma reativa.');
    }
  }, [isDatabaseLoaded]);

  const [inventory, setInventory] = useState<InventoryState>(() => {
    // Mesma regra do estado `databaseMode` abaixo: um default próprio aqui fazia
    // o inventário nascer INTERNAL enquanto o resto do app usava a nuvem.
    return getInitialInventoryState(getInitialDatabaseMode());
  });

  const [selectedUnit, setSelectedUnit] = useState<string | null>(() => {
    const s = sessionStorage.getItem('filial') || sessionStorage.getItem('selectedUnit');
    if (s) {
      const cleaned = s.replace(/%22|%2522|"/g, '').trim();
      if (cleaned) {
        // O dono entrava com a sentinela `TODAS` na sessão: a unidade da sessão
        // passa a ser a filial do CONTRATO DE TRABALHO.
        if (isFilialSentinela(cleaned)) {
          return filialInicialDoDono(sessionStorage.getItem('tenantid'), readLastWorkContext()) || null;
        }
        try {
          const parsed = JSON.parse(cleaned);
          if (parsed) return typeof parsed === 'string' ? parsed.replace(/%22|%2522|"/g, '').trim() : parsed;
        } catch {
          return cleaned;
        }
      }
    }
    return null;
  });

  const [user, setUser] = useState<User | null>(() => {
    try {
      let saved = sessionStorage.getItem('app_current_user');
      if (!saved || saved === 'null') {
        // Separador novo: repõe a cópia com prazo ANTES de desistir do login,
        // para a primeira renderização já ter sessão.
        restorePersistedSession();
        saved = sessionStorage.getItem('app_current_user');
      }
      if (!saved || saved === 'null') return null;
      const parsed = JSON.parse(saved);
      if (parsed && parsed.email) {
        // Normalizar admin conforme ADMIN_EMAIL (configurado via VITE_ADMIN_EMAIL)
        const lowerEmail = parsed.email.toLowerCase();
        let isAdmin = parsed.is_admin || parsed.isAdmin || parsed.role === 'ADMIN' || parsed.role === 'MASTER';
        let role = parsed.role || 'AUDITOR';
        if (lowerEmail === ADMIN_EMAIL.toLowerCase()) {
          isAdmin = true;
          role = 'ADMIN';
        }

        let resolvedTenantid = (resolveTenantId(parsed) || readSessionTenantId() || sessionStorage.getItem('gbr_current_tenant') || '').trim().toUpperCase();
        let resolvedFilial = (parsed.filial || parsed._unitid || parsed.unitid || sessionStorage.getItem('filial') || '').trim().toUpperCase();

        if (lowerEmail === ADMIN_EMAIL.toLowerCase()) {
          // v25.70: tenant 100% da base — registro/sessao mandam; nada fixo.
          resolvedTenantid = resolveTenantId(parsed) || readSessionTenantId() || readLocalTenantId() || '';
          // O dono abre na filial escolhida no CONTRATO DE TRABALHO; sem
          // escolha guardada fica vazio e o contrato pede a filial. A
          // sentinela `TODAS` deixa de entrar como unidade da sessão.
          resolvedFilial = filialInicialDoDono(resolvedTenantid, readLastWorkContext());
          try {
            if (resolvedFilial) {
              sessionStorage.setItem('filial', resolvedFilial);
              sessionStorage.setItem('selectedUnit', resolvedFilial);
            }
          } catch {
            // Storage indisponível (sandbox) — a sessão segue em memória.
          }
        }

        if (!resolvedTenantid || resolvedTenantid === 'NULL' || resolvedTenantid === 'UNDEFINED' || !resolvedFilial || resolvedFilial === 'NULL' || resolvedFilial === 'UNDEFINED') {
          logger.warn(">>> [Session Fail-Safe] Identificador de Contrato ou Filial ausente no app_current_user da sessão. Aplicando Fallback Físico ao invés de interromper.");
          try {
            // Em vez de limpar e matar a sessão, injetamos a unidade de segurança para evitar loops em IFrames sem GPS/Permissões
            // Governança: nenhum valor fixo. Recupera o último tenant/filial conhecidos
            // (persistidos por sessões reais anteriores); se vazio, o fluxo sinaliza.
            const safeTenant = localStorage.getItem('tenantid') || sessionStorage.getItem('tenantid') || '';
            const safeFilial = localStorage.getItem('filial') || sessionStorage.getItem('filial') || '';
            sessionStorage.setItem('gbr_unit_id', safeFilial);
            sessionStorage.setItem('tenantid', safeTenant);
            sessionStorage.setItem('filial', safeFilial);
            sessionStorage.setItem('selectedUnit', safeFilial);
            parsed.tenantid = safeTenant;
            parsed.filial = safeFilial;
            sessionStorage.setItem('app_current_user', JSON.stringify(parsed));
          } catch (fallbackErr) {
            logger.error("Erro ao aplicar fallback de sessão:", fallbackErr);
          }
        }

        const cleanUser: User = {
          id: parsed.id || 'admin_root',
          email: parsed.email,
          username: parsed.username || 'ADMINISTRADOR',
          name: parsed.name || 'ADMINISTRADOR GLOBAL',
          role: role as UserRole,
          is_admin: isAdmin,
          isAdmin: isAdmin,
          tenantid: resolvedTenantid,
          filial: resolvedFilial,
          units: Array.isArray(parsed.units) ? parsed.units.filter((u: unknown) => {
            if (!u) return false;
            const s = String(u).toUpperCase();
            return s !== 'DEFAULT' && s !== 'NULL' && s !== '0' && s !== '';
          }) : []
        };
        return cleanUser;
      }
      return null;
    } catch { return null; }
  });

  const [isPrivacyCenterOpen, setIsPrivacyCenterOpen] = useState(false);
  const [isPaletteOpen, setIsPaletteOpen] = useState(false);
  const [isHelpMenuOpen, setIsHelpMenuOpen] = useState(false);
  // "Novo usuário" a partir do CONTRATO DE TRABALHO: a tela de Acessos abre já
  // com o formulário de cadastro, e o voltar regressa ao contrato.
  const [openAddUserOnEntry, setOpenAddUserOnEntry] = useState(false);
  const [isSafeMode, setIsSafeMode] = useState(true);
  const [securityThreats, setSecurityThreats] = useState<string[]>([]);
  const [syncQueueLength, setSyncQueueLength] = useState(0);
  const [unsyncedAssetsCount, setUnsyncedAssetsCount] = useState(0);
  // Eventos da trilha ainda fora da nuvem — a terceira fila da guarda de saída.
  const [auditoriaPendenteCount, setAuditoriaPendenteCount] = useState(0);
  const [isSyncLocked, setIsSyncLocked] = useState(false);
  const [databaseMode, setDatabaseMode] = useState<DatabaseMode>(() => getInitialDatabaseMode());
  // A BASE LOCAL é hermética: nada é enviado, por isso uma recusa antiga da
  // nuvem não pode continuar a pintar os cartões como falha activa. O selo lê
  // esta flag (`stores/syncStore`) e mostra «por subir» enquanto o modo for local.
  const setBaseLocal = useSyncStore((estado) => estado.setBaseLocal);
  useEffect(() => {
    setBaseLocal(!isOnlineDatabaseMode(databaseMode));
  }, [databaseMode, setBaseLocal]);

  const [showReconnectOverlay, setShowReconnectOverlay] = useState(false);
  const [isReconnecting, setIsReconnecting] = useState(false);
  const [fileStatus, setFileStatus] = useState<{status: string, path: string, folderName?: string, fileName?: string, linkType?: string} | null>(null);

  const [pendingPhotosCount, setPendingPhotosCount] = useState(0);
  const [modalConfig, setModalConfig] = useState<ModalConfig>({
    isOpen: false,
    title: '',
    message: '',
    type: 'info'
  });
  const [isFieldMode, setIsFieldMode] = useState<boolean>(() => {
    return localStorage.getItem('app_field_mode') === 'true';
  });

  const [, setCurrentModule] = useState<AppModule | null>(() => {
    const saved = localStorage.getItem('app_current_module');
    return (saved as AppModule) || null;
  });

  const [isInitializing, setIsInitializing] = useState(true);
  const [dbInitialized, setDbInitialized] = useState(false);
  const [authLoading, setAuthLoading] = useState(true);
  const [isEngineReady, setIsEngineReady] = useState(false);
  const [isSessionValid, setIsSessionValid] = useState(() => {
    const rawFilial = sessionStorage.getItem('filial') || sessionStorage.getItem('selectedUnit') || localStorage.getItem('filial') || localStorage.getItem('app_selected_unit');
    const storedFilial = rawFilial ? rawFilial.replace(/%22|%2522|"/g, '').trim() : '';
    const hasFilial = storedFilial && storedFilial !== "CARREGANDO..." && storedFilial !== "";
    return !!hasFilial;
  });

  // SOBERANIA OFFLINE: Se temos o objeto user e seu perfil é local/offline, a sessão é considerada válida por padrão.
  const isProfileLocal = useMemo(() => {
    if (!user) return false;
    const lowerEmail = (user.email || '').toLowerCase();
        return user.role === 'DEMO' || user.role === 'ADMIN' || user.role === 'MASTER' || user.role === 'MOBILE_SINGLE' || lowerEmail === ADMIN_EMAIL.toLowerCase();
  }, [user]);

  // REQUISITO 2 - AJUSTE DO INTERCEPTOR VISUAL (TRAVA ABSOLUTA)
  // Sessão criada por credencial local do app (auditor criado em Acessos) é
  // válida mesmo sem token do Supabase em deploy com nuvem configurada.
  const appManagedSession = isAppManagedSession();
  const isSessionCurrentlyValid = isInternalMode || databaseMode === DatabaseMode.INTERNAL || databaseMode === DatabaseMode.INTERNAL_PLUS || isSessionValid || isProfileLocal || appManagedSession || (user && user.role === ('DEMO' as unknown as UserRole));
  const isUserAuthenticated = !!user && isSessionCurrentlyValid;

  // Cópia com prazo para o próximo arranque: gravada assim que há utilizador
  // (não no save debounced, que pode nunca correr numa sessão só de leitura).
  useEffect(() => {
    if (user) writePersistedSession(user);
  }, [user]);

  const [bootstrapError, setBootstrapError] = useState<Error | null>(null);

  const [isProcessing, setIsProcessing] = useState(false);

  // Sessão reposta do arranque anterior abre já no CONTRATO DE TRABALHO —
  // um separador novo não pode começar no ecrã de entrada (regra testada).
  const [history, setHistoryVal] = useState<AppScreen[]>(resolveInitialScreenHistory);

  const [screen, setScreenState] = useState<AppScreen>(() => history[history.length - 1] || AppScreen.LOGIN);

  // Boot/routing invariant: quando o screen dirigido por estado é LOGIN, garante
  // que a URL aponte para /login. Com o hash vazio (#/) no carregamento inicial,
  // a rota catch-all não tem caso para AppScreen.LOGIN e renderizaria um shell
  // vazio (tela em branco). O efeito abaixo resolve isso roteando o estado LOGIN
  // para a rota /login existente.
  useEffect(() => {
    if (screen === AppScreen.LOGIN) {
      const hash = window.location.hash || '';
      if (!hash.startsWith('#/login')) escreverHash('/login');
    }
  }, [screen]);

  // Sync interno → URL: o roteamento real é dirigido pelo estado interno
  // (history/screen). Sem esse sync, o React Router fica preso na rota
  // anterior (ex: #/login) após o login, e a próxima tela nunca renderiza.
  useEffect(() => {
    const current = history[history.length - 1] || AppScreen.LOGIN;
    escreverHash(screenToPath[current] || '/login');
  }, [history]);

  const setHistory = useCallback((update: AppScreen[] | ((prev: AppScreen[]) => AppScreen[])) => {
    setHistoryVal(prev => {
      const nextHistory = typeof update === 'function' ? update(prev) : update;
      const finalHistory = Array.isArray(nextHistory) && nextHistory.length > 0 ? nextHistory : [AppScreen.LOGIN];
      const targetScreen = finalHistory[finalHistory.length - 1];

      localStorage.setItem('app_screen_history', JSON.stringify(finalHistory));
      localStorage.setItem('gbr_kardek_history', JSON.stringify(finalHistory));
      setScreenState(targetScreen || AppScreen.LOGIN);
      return finalHistory;
    });
  }, []);

  // URL → estado: o «voltar/avançar» do browser muda o hash, não a pilha.
  // Só para as telas desenhadas pelo estado (catch-all): as que têm `<Route>`
  // própria (dashboard, menu, gestor de base, login) são desenhadas pela URL e
  // não podem passar pelo estado — os guards exigem unidade e rebatiam-nas.
  useEffect(() => {
    const aoMudarHash = () => {
      const alvo = telaDoEstado(window.location.hash);
      if (!alvo) return;
      setHistory((prev) => {
        const atual = prev[prev.length - 1];
        if (atual === alvo) return prev;
        logger.info(`>>> [Navigation] hashchange → ${alvo}`);
        return proximaPilha(prev, alvo);
      });
    };

    window.addEventListener('hashchange', aoMudarHash);
    return () => window.removeEventListener('hashchange', aoMudarHash);
  }, [setHistory]);

    // Ref para setHistory: o boot effect fica ancorado no mount (não re-executa a
  // rotação forçada para LOGIN quando databaseMode/selectedUnit mudam).
  const setHistoryRef = useRef(setHistory);
  useEffect(() => {
    setHistoryRef.current = setHistory;
  });

useEffect(() => {
    InitializeBootPipeline();
    const verificarEstadoEBoot = async () => {
      try {
        // 1. Abre a conexão com o banco Dexie de forma isolada
        await db.open();
        logger.info("[SRE_BOOT] Motor IndexedDB carregado com sucesso.");

        // Validação se o IndexedDB está zerado no carregamento e restauração via FileSystemStorageService
        const totalLocalAssets = await db.local_assets.count();
        if (totalLocalAssets === 0) {
          logger.info("[SRE_BOOT] IndexedDB zerado. Tentando recuperar dados do FileSystem físico de salvaguarda...");
          const restored = await verifyAndRestorePhysicalBackup();
          if (restored) {
            logger.info("[SRE_BOOT] Recuperação de desastre física (Capacitor FileSystem) restaurada com sucesso.");
          } else {
            const dadosFisicos = await FileSystemStorageService.carregarDeDiretorioLocal();
            if (dadosFisicos && dadosFisicos.length > 0) {
              logger.info(`[SRE_BOOT] Recuperação física legada ativada. Restaurando ${dadosFisicos.length} registros...`);
              await db.transaction('rw', [db.local_assets, db.ativos], async () => {
                // Restaura estritamente o inventário coletado pelo usuário (coletas locais)
                await db.local_assets.bulkPut(dadosFisicos as DexieAsset[]);
                
                // Sincroniza e marca o flag de conferido na tabela operacional ativa mapeando as chaves primárias
                for (const asset of (dadosFisicos as DexieAsset[])) {
                  if (asset.primarykey) {
                    // Chave composta [tenantid+primarykey] (v6).
                    await db.ativos.update(
                      [String(asset.tenantid || '').trim().toUpperCase(), String(asset.primarykey || '')],
                      { ...marcarConferido(asset._dataLeitura || undefined), ...marcarAlteracaoLocal() }
                    );
                  }
                }
              });
              logger.info("[SRE_BOOT] Restauração e conciliação lógica legada concluídas com sucesso.");
            } else {
              logger.info("[SRE_BOOT] Nenhum backup físico encontrado ou arquivo vazio.");
            }
          }
        }

        // 2. PURGA ABSOLUTA DE BYPASS: Comente ou remova linhas que tentam avaliar 
        // se o banco tem dados para pular o login automaticamente.
        /* 
        const total = await db.local_assets.count();
        if (total > 0) { setHistory([AppScreen.MODULE_SELECTION]); return; } // REMOVER ESTA TRAVA
        */

        // 3. Trava de Segurança Imperativa: Força o topo da pilha a permanecer no LOGIN (ou retém no DATABASE_MANAGER se houver purga recente)
        const justCleared = sessionStorage.getItem('app_just_cleared_data') === 'true';
        const hasUser = !!sessionStorage.getItem('app_current_user');
        if (justCleared && hasUser) {
          logger.info("[SRE_NAV] Preservando viewport no Gestor de Base após purga bem-sucedida.");
          sessionStorage.removeItem('app_just_cleared_data');
          setHistoryRef.current([AppScreen.DATABASE_MANAGER]);
        } else if (hasLocalSessionInCache()) {
          // Há sessão local válida: ancora no CONTRATO, mas respeita a URL
          // quando ela pede uma tela — é isto que faz um F5 em #/audit-logs
          // abrir a trilha em vez de voltar sempre ao contrato.
          logger.info("[SRE_NAV] Sessão local preservada; ancorando no contrato de trabalho (URL manda).");
          setHistoryRef.current(historicoDeAncoragem(AppScreen.WORK_CONTEXT_SELECTION));
        } else {
          logger.info("[SRE_NAV] Forçando ancoragem no portal unificado de autenticação.");
          setHistoryRef.current([AppScreen.LOGIN]);
        }

      } catch (error) {
        logger.error("[FATAL_BOOT_ROUTE_CRASH]", error);
        setHistoryRef.current([AppScreen.LOGIN]);
      }
    };

    verificarEstadoEBoot();
  }, []);

  const [screenParams, setScreenParams] = useState<NavigationParams | null>(() => {
    try {
      const saved = localStorage.getItem('app_screen_params');
      return saved ? JSON.parse(saved) : null;
    } catch { return null; }
  });

  const pushScreen = useCallback(async (s: AppScreen, params?: NavigationParams) => {
    // SYNC_MANAGER abre também em Base Local (INTERNAL): o painel «Ativos
    // que ficam de fora» lê o Dexie e é exactamente aí que está o trabalho.
    // As acções de nuvem do ecrã continuam a exigir a Base Oficial.
    setScreenParams(params || null);

    // Ajuste de Navegação Failsafe para persistir o unitId/unitName no SYSTEM_CONTEXT se fornecido
    const unitIdToPersist = params?.unitName;
    if (unitIdToPersist && databaseMode === DatabaseMode.INTERNAL) {
      try {
        logger.info(`>>> [Failsafe Navigation/pushScreen] Gravando '${unitIdToPersist}' na tabela SYSTEM_CONTEXT de forma síncrona...`);
        await sqliteService.setContextValue('selected_unit', unitIdToPersist);
        
        if (params?.campaign) {
          await sqliteService.setContextValue('active_campaign', params.campaign.id);
        }
        logger.info(">>> [Failsafe Navigation/pushScreen] Confirmou gravação física .db concluída com sucesso.");
      } catch (err) {
        logger.error(">>> [Failsafe Navigation/pushScreen] Erro de escrita nas configurações:", err);
      }
    }

    if (s === AppScreen.LOGIN || s === AppScreen.MAIN_MENU) {
      // Tool grid da Unidade Operacional: abre o painel pedido ao chegar no MainMenu
      // (ou limpa o pedido quando a navegação não veio dos botões AJUSTES/DADOS/PAINEL/AUDITORIA).
      setMenuPanelToOpen(s === AppScreen.MAIN_MENU ? (params?.openPanel || null) : null);
      logger.info(`>>> [Navigation] Resetting history to: ${s}`);
      setHistory([s]);
    } else {
      logger.info(`>>> [Navigation] Pushing screen: ${s}`);
      setHistory(prev => {
        const current = prev[prev.length - 1];
        if (current === s) return prev; // Previne duplicidade de viewports
        
        // Barreira Canônica: Bloqueia navegação órfã se não houver Filial ativa
        const validatedScreen = validateAndPushRoute(s, selectedUnit);
        if (validatedScreen !== s) {
          logger.warn(`>>> [SRE-GUARD] Interceptação: Tentativa de acessar ${s} sem selectedUnit.`);
          const fallback = prev.includes(AppScreen.WORK_CONTEXT_SELECTION) ? prev : [...prev, AppScreen.WORK_CONTEXT_SELECTION];
          localStorage.setItem('gbr_kardek_history', JSON.stringify(fallback));
          return fallback;
        }
        
        const finalHistory = [...prev, s];
        localStorage.setItem('gbr_kardek_history', JSON.stringify(finalHistory));
        return finalHistory;
      });
    }
  }, [databaseMode, selectedUnit, setHistory]);

  // Expose pushScreen to window for components that need it
  useEffect(() => {
    window.pushScreen = pushScreen;
    window.setShowErrorModal = (show: boolean) => {
      setModalConfig((prev: ModalConfig) => ({ ...prev, isOpen: show }));
    };
    return () => {
      delete window.pushScreen;
      delete window.setShowErrorModal;
    };
  }, [pushScreen]);

  // Register NavigationGuard toast callback
  useEffect(() => {
    registerToastCallback((message) => {
      setModalConfig({
        isOpen: true,
        title: 'Controle de Fluxo SRE',
        message: message,
        type: 'warning'
      });
    });
  }, []);

  const [isLoading, setIsLoading] = useState(false);
  // Link de recuperação do Supabase: a app mostra o ecrã de nova senha em vez
  // de deixar entrar com a sessão temporária que o link cria.
  const [isPasswordRecovery, setIsPasswordRecovery] = useState<boolean>(() => emRecuperacaoDeSenha());

  // Deep link de recuperação (APK): `com.gbr.kardek://recovery#access_token=…`.
  // `appUrlOpen` só dispara com a app viva; `getLaunchUrl` cobre a partida a frio.
  useEffect(() => {
    let disposed = false;
    let appUrlHandle: { remove: () => Promise<void> } | null = null;

    const abrirRecuperacaoDeSenha = async (url?: string | null) => {
      const tokens = tokensDoLinkDeRecuperacao(url);
      if (!tokens || !supabase) return;
      logger.info('[Auth] Link de recuperação recebido no app: trocando tokens por sessão.');
      const { error } = await supabase.auth.setSession({
        access_token: tokens.accessToken,
        refresh_token: tokens.refreshToken
      });
      if (error) {
        logger.warn('[Auth] Não foi possível abrir a sessão do link de recuperação:', error.message);
        return;
      }
      marcarRecuperacaoDeSenha();
      setIsPasswordRecovery(true);
      setIsSessionValid(false);
    };

    void (async () => {
      try {
        const { App: CapacitorApp } = await import('@capacitor/app');
        const handle = await CapacitorApp.addListener('appUrlOpen', ({ url }) => {
          void abrirRecuperacaoDeSenha(url);
        });
        if (disposed) {
          void handle.remove();
        } else {
          appUrlHandle = handle;
        }
        // Partida a frio: o link que LANÇOU a app não passa pelo evento acima.
        const launch = await CapacitorApp.getLaunchUrl();
        if (launch?.url) await abrirRecuperacaoDeSenha(launch.url);
      } catch (err) {
        // Browser/PWA: não há deep link nativo, o fluxo web continua.
        logger.warn('[Auth] appUrlOpen indisponível nesta plataforma:', err);
      }
    })();

    return () => {
      disposed = true;
      if (appUrlHandle) void appUrlHandle.remove();
    };
  }, []);
  const [selectedAddress, setSelectedAddressState] = useState<string | null>(() => sessionStorage.getItem('current_selected_address') || null);

  const setSelectedAddress = useCallback((addr: string | null) => {
    if (addr) {
      sessionStorage.setItem('current_selected_address', addr);
    } else {
      sessionStorage.removeItem('current_selected_address');
    }
    setSelectedAddressState(addr);
  }, []);

  const [campaigns, setCampaigns] = useState<InventoryCampaign[]>([]);
  // Unidades com campanha ACTIVE lidas do banco persistido (independente do
  // filtro de ecrã/unidade aplicado à lista `campaigns`). É a fonte do chip
  // CAMPANHA no cartão do contrato de trabalho e da trava de liberação.
  const [activeCampaignUnits, setActiveCampaignUnits] = useState<Set<string>>(() => new Set());
  // Campanhas GRAVADAS (CREATED/ACTIVE) por unidade: o cartão da filial usa
  // este conjunto para não marcar como "não criada" uma campanha apenas criada.
  const [recordedCampaignUnits, setRecordedCampaignUnits] = useState<Set<string>>(() => new Set());

  const [unitConfigs, setUnitConfigs] = useState<UnitConfig[]>([]);
  /** Formulário da nuvem aberto na troca para Base Oficial sem sessão. */
  const [entradaNaNuvemAberta, setEntradaNaNuvemAberta] = useState(false);
  /** O formulário abriu porque a descida falhou com a sessão expirada (42501). */
  const [entradaNaNuvemExpirada, setEntradaNaNuvemExpirada] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const isSyncingRef = useRef(false);
  // ETAPA VISÍVEL DA SINCRONIZAÇÃO: o ecrã de «SINCRONIZANDO BASE» dizia
  // sempre a mesma frase, mesmo com o sync parado numa página da nuvem. Estes
  // estados dizem em que passo está, há quanto tempo e quantos ativos já
  // desceram — a foto do ecrã passa a diagnosticar em vez de só tapar.
  const [syncEtapa, setSyncEtapa] = useState<string>('');
  const [syncIniciadoEm, setSyncIniciadoEm] = useState<number | null>(null);
  const [syncAtivosBaixados, setSyncAtivosBaixados] = useState<number>(0);
  // PROVA DO ENVIO: chaves que a Nuvem aceitou no último envio. O cartão só
  // mostra a caixa verde com este número acima de zero — a contagem local a
  // zero não prova que alguma linha chegou ao Supabase. Lê-se da loja para o
  // botão e o ciclo de fundo escreverem o mesmo número pelo mesmo caminho.
  const aceitesNoUltimoEnvio = useSyncStore((estado) => estado.aceitesNoUltimoEnvio);
  const [syncDecorridoS, setSyncDecorridoS] = useState<number>(0);
  const [isCloudUpdatePending, setIsCloudUpdatePending] = useState(false);
  const [lastSyncTime, setLastSyncTime] = useState<string | null>(null);
  const [lastLocalSave, setLastLocalSave] = useState<string | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  // A área não chegou à nuvem (coluna `area_id` em falta): o ativo subiu sem
  // ela e o operador tem de ver isso. O sinal é lido do disco ao abrir, porque
  // o envio pode ter retirado a coluna num ciclo anterior.
  const [avisoAreaNaNuvem, setAvisoAreaNaNuvem] = useState<boolean>(() => lerAvisoAreaNaNuvem());
  // Os cartões pendentes leem daqui se o aparelho está sem sessão da nuvem.
  const setSessaoNuvemAusente = useSyncStore((estado) => estado.setSessaoNuvemAusente);
  // A fila da nuvem usa o mesmo sinal para saber quando retomar (ver
  // `cloudSessionBlockedRef`): com sessão ausente ela para em vez de recuar.
  const sessaoNuvemAusente = useSyncStore((estado) => estado.sessaoNuvemAusente);
  const [lastQueryLog, setLastQueryLog] = useState<string | null>(null);
  const [isKeyboardVisible, setIsKeyboardVisible] = useState(false);
  const [sqliteOperationalUnits, setSqliteOperationalUnits] = useState<Array<{ filial: string; displayName: string; total: number; checked: number; tenantid: string }>>([]);
  // FILIAIS DO CONTRATO sem base local: o boot exige a escolha da filial, mas num
  // aparelho novo a lista vinha dos dados locais (vazios) e o usuário ficava
  // preso. Esta consulta traz só os NOMES (coluna `filial`), nunca os ativos.
  const [cloudUnitNames, setCloudUnitNames] = useState<{ scope: string; names: string[] } | null>(null);
  // DIAGNÓSTICO DE ACESSO: quando os nomes foram consultados à nuvem nesta
  // sessão e a última falha de rede da lista. Alimentam o ecrã do PAINEL
  // COMPLETO — sem devtools, o dono vê o que aconteceu.
  const [unitNamesConsultadosEm, setUnitNamesConsultadosEm] = useState<number | null>(null);
  const [unitNamesErroDeRede, setUnitNamesErroDeRede] = useState<string | null>(null);
  // A mesma lista em memória pode vir da nuvem ou da cache — e o diagnóstico
  // tem de dizer qual foi. Sem isto, uma lista servida da cache aparecia como
  // «lista da nuvem» e escondia precisamente o caso que se quer diagnosticar.
  const [unitNamesOrigem, setUnitNamesOrigem] = useState<'nuvem' | 'cache' | null>(null);
  const [isDatabaseEmpty, setIsDatabaseEmpty] = useState<boolean>(false);
  // Etapa 2 da trilha única: "segurança biométrica" é um passo da esteira.
  // Fica true quando o usuário registra a biometria OU a dispensa na tela —
  // sem isso, voltar ao LOGIN depois de dispensar reabriria a tela em loop.
  // Fase 2: a dispensa é POR SESSÃO (este estado) e a tela recebe o modo e o
  // motivo decididos por `resolveBiometricStep`.
  const [biometricGateDone, setBiometricGateDone] = useState(false);
  const [biometricRequirement, setBiometricRequirement] = useState<{
    mode: 'register' | 'fallback';
    reason: BiometricReason;
  } | null>(null);

  const [sqlDashboardStats, setSqlDashboardStats] = useState<{
    totalAtivos: number;
    conferidoAtivos: number;
    baixadosLocalizados: number;
    totalLido: number;
    pendentesAtivos: number;
    avancoPercent: number;
  } | null>(null);

  const [refreshVersion, setRefreshVersion] = useState(0);
  const [isImportingBatchState, setIsImportingBatchState] = useState(false);

  const [currentUnit, setCurrentUnit] = useState<string | null>(() => {
    return localStorage.getItem('app_current_unit') || localStorage.getItem('app_selected_unit') || null;
  });

  const [sqliteUnitAssets, setSqliteUnitAssets] = useState<Asset[]>([]);

  const [activeUnitAssetCount, setActiveUnitAssetCount] = useState<number>(0);

  const [showRecoveryToast, setShowRecoveryToast] = useState(false);
  const [recoverySource, setRecoverySource] = useState<'PHYSICAL' | 'CACHE' | 'LEGACY' | 'CLOUD' | null>(null);
  const [integrityFailed, setIntegrityFailed] = useState(false);

  const [isConsultationFromInventory, setIsConsultationFromInventory] = useState(false);
  const [inventorySearchValue, setInventorySearchValue] = useState<string | null>(null);
  const [startWithDataMenu, setStartWithDataMenu] = useState(false);
  // Painel do MainMenu a abrir ao chegar — acionado pela tool grid da Unidade Operacional.
  const [menuPanelToOpen, setMenuPanelToOpen] = useState<'PREFERENCES' | 'ADMIN' | null>(null);
  const [consultationFilters, setConsultationFilters] = useState<SearchFilters>(() => {
    try {
      const saved = localStorage.getItem('app_consultation_filters');
      return normalizeSearchFilters(saved ? JSON.parse(saved) : null);
    } catch {
      return normalizeSearchFilters(null);
    }
  });

  const [committedConsultationFilters, setCommittedConsultationFilters] = useState<SearchFilters | null>(() => {
    try {
      const saved = localStorage.getItem('app_committed_consultation_filters');
      return saved ? normalizeSearchFilters(JSON.parse(saved)) : null;
    } catch { return null; }
  });

  const [selectedAssets, setSelectedAssets] = useState<Asset[]>([]);
  const [users, setUsers] = useState<User[]>(() => {
    try {
      const saved = localStorage.getItem('app_users');
      // Lido cru: registos antigos ainda podem ter `password` em texto. A
      // conversão para verificador (PBKDF2) é assíncrona e corre no efeito de
      // persistência — que grava primeiro, para nenhum utilizador perder a senha.
      const userList: User[] = saved ? (JSON.parse(saved) as User[]) : [];
      
      // Admin Padrão
      const adminIndex = userList.findIndex(u => (u.email || '').toLowerCase() === ADMIN_EMAIL.toLowerCase());
      if (adminIndex === -1) {
        userList.push({ 
          username: "ADMINISTRADOR", 
          name: "ADMINISTRADOR GLOBAL",
          email: ADMIN_EMAIL, 
          ...ADMIN_SEED_VERIFIER,
          role: UserRole.ADMIN,
          is_admin: true,
          isAdmin: true, 
          mustChangePassword: false,
          tenantid: ''
        });
      }

      // Sanitização do dono (ADMIN_EMAIL): filiais obsoletas que sobraram no
      // app_users local (ex.: 'MATRIZ' de sessão antiga/demo) são apagadas —
      // sem units e sem filial. Sem isso, o registro sequestrava o seletor de
      // filiais pós-login e o syncUsersToCloud (upsert por e-mail) re-enviava o
      // valor obsoleto para a nuvem.
      //
      // A filial fica VAZIA, nunca `TODAS`: a sentinela do dono é um marcador
      // interno de «todas as filiais do contrato» e não pode viajar como filial
      // (o login e a sessão usam a filial do CONTRATO DE TRABALHO).
      if (ADMIN_EMAIL && adminIndex !== -1) {
        userList[adminIndex].filial = '';
        userList[adminIndex].units = [];
      }
      
      return userList;
    } catch { return []; }
  });

  const [hasFetchedUsers, setHasFetchedUsers] = useState(false);

  const [inventoryLocation, setInventoryLocation] = useState<string | null>(() => {
    return localStorage.getItem('app_inventory_location') || null;
  });

  const [isReadOnlyDetail, setIsReadOnlyDetail] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [permissionsGranted, setPermissionsGranted] = useState(true);
  const [showAccessRequest, setShowAccessRequest] = useState(false);
  const [publicAsset, setPublicAsset] = useState<Asset | null>(null);

  const [pendingAssetUpdate, setPendingAssetUpdate] = useState<Asset | null>(null);
  const [isDuplicateModalOpen, setIsDuplicateModalOpen] = useState(false);
  const [duplicateModalMessage, setDuplicateModalMessage] = useState("");

  const [manualLocations, setManualLocations] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem('app_manual_locations');
      return saved ? JSON.parse(saved) : [];
    } catch { return []; }
  });

  const handleAddNewLocation = useCallback(async (newLocation: string) => {
    const normalized = String(newLocation || '').trim().toUpperCase();
    if (!normalized) return;
    // Grava no índice que alimenta o ENDEREÇO FÍSICO (não só em localStorage):
    // sem esta linha a localidade criada nunca aparecia na lista para escolher.
    if (selectedUnit) {
      await localDb.assets.ensureLocalAddress(selectedUnit, normalized);
    }
    setManualLocations(prev => {
      const next = prev.includes(normalized) ? prev : [...prev, normalized];
      try { localStorage.setItem('app_manual_locations', JSON.stringify(next)); } catch { /* ignore */ }
      return next;
    });
  }, [selectedUnit]);

  const userRef = useRef<User | null>(user);
  // SINCRONIZA userRef com o usuário logado atual. Sem isso, o guard anti-loop
  // do processSession (que compara userRef.current) nunca retorna cedo, e cada
  // re-registro do listener de auth (INITIAL_SESSION/TOKEN_REFRESHED) reprocessa
  // o login e seta o usuário de novo → loop infinito do overlay "Processando
  // Login" + tela piscando (relatado 2026-08-13).
  useEffect(() => {
    userRef.current = user;
  }, [user]);
  const saveTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dirtyAssetsRef = useRef<Set<string>>(new Set());
  const inventoryRef = useRef<InventoryState>(inventory);

  // ETAPA 5b (FLUXO_ACESSO_INICIAL) — fix do timing do boot: o auto-aplicar
  // (Etapa 4) pode disparar o sync ANTES de o boot terminar o loadInventory.
  // Um deferred resolve quando o init conclui, para o sync aguardar e decidir
  // delta vs full sobre a base REAL em memória (nunca refazer pull completo
  // por causa de uma corrida de inicialização).
  const baseLoadResolveRef = useRef<(() => void) | null>(null);
  const baseLoadReadyRef = useRef<Promise<void> | null>(null);
  if (!baseLoadReadyRef.current) {
    baseLoadReadyRef.current = new Promise<void>(resolve => {
      baseLoadResolveRef.current = resolve;
    });
  }
  // Guarda de re-execução do Boot Loader (Etapa 1 do FLUXO_ACESSO_INICIAL):
  // o effect que baixa a base vazia re-roda quando o `user` muda durante o
  // processSession — isso iniciava pulls REPETIDOS do contrato inteiro.
  // Uma vez iniciado o download, as re-execuções do efeito são ignoradas.
  const bootLoaderStartedRef = useRef<boolean>(false);

  const setSqliteStatus = useCallback((val: unknown) => {
    setSqliteStatusState(prev => {
      if (typeof val === 'string' || typeof val === 'number') {
        const isConnected = val === 'ACTIVE' || val === DatabaseStatus.ACTIVE;
        return {
          ...prev,
          status: String(val),
          connected: isConnected,
          loading: false
        };
      }
      if (typeof val === 'function') {
        const next = val(prev) as unknown;
        if (typeof next === 'string' || typeof next === 'number') {
          const isConnected = next === 'ACTIVE' || next === DatabaseStatus.ACTIVE;
          return {
            ...prev,
            status: String(next),
            connected: isConnected,
            loading: false
          };
        }
        return { ...prev, ...(next as Record<string, unknown>) };
      }
      return { ...prev, ...(val as Record<string, unknown>) };
    });
  }, []);



  const handleReconnectFile = async () => {
    if (isReconnecting) return;
    setIsReconnecting(true);
    
    try {
      logger.info(">>> [DBA] Iniciando processo de reconexão manual...");
      // v24.50.6 - Correção SRE: Captura Dinâmica de Diretório via File System Access API para Windows/Desktop
      if (!Capacitor.isNativePlatform()) {
        const isIframe = window.self !== window.top;
        if (isIframe) {
          logger.info(">>> [DBA-iFrame] Executando dentro de iFrame. Simulando vínculo sob DIRETÓRIO C:\\GBR_Inventario (Virtual) para estabilização de runtime...");
          const virtualFolderName = 'GBR_Inventario_Virtual';
          await sqliteService.init(true);
          sessionStorage.setItem('gbr_physical_folder_name', virtualFolderName);
          localStorage.setItem('gbr_physical_link_active', 'true');
          const loaded = await loadInventory(databaseMode);
          if (loaded) setInventory(loaded);
          setFileStatus({
            status: 'granted',
            path: virtualFolderName,
            folderName: virtualFolderName
          });
          setIsDataLoaded(true);
          setShowReconnectOverlay(false);
          setSqliteStatus('ACTIVE');
          return;
        }

        try {
          logger.info(">>> [DBA-Desktop] Abrindo seletor dinâmico de diretório do Windows...");
          
          // Invoca a API nativa do navegador para o usuário selecionar a pasta local de trabalho
          const directoryHandle = await (window as any).showDirectoryPicker({ // eslint-disable-line @typescript-eslint/no-explicit-any
            mode: 'readwrite'
          });

          if (directoryHandle) {
            logger.info(`>>> [DBA-Desktop] Pasta vinculada com sucesso: ${directoryHandle.name}`);
            
            await sqliteService.init(true);
            
            // Captura o endereço/nome e persiste no contexto para operações subsequentes (ler, gravar, expurgar)
            sessionStorage.setItem('gbr_physical_folder_name', directoryHandle.name);
            localStorage.setItem('gbr_physical_link_active', 'true');
            
            const loaded = await loadInventory(databaseMode);
            if (loaded) setInventory(loaded);
            
            setFileStatus({
              status: 'granted',
              path: directoryHandle.name,
              folderName: directoryHandle.name
            });
            
            setIsDataLoaded(true);
            setShowReconnectOverlay(false);
            setSqliteStatus('ACTIVE');
            return;
          }
        } catch (pickerErr: any) { // eslint-disable-line @typescript-eslint/no-explicit-any
          logger.error(">>> [DBA-Security] Usuário cancelou ou Windows bloqueou o seletor:", pickerErr);
          
          if (pickerErr?.name === 'SecurityError' || String(pickerErr?.message || '').includes('Cross origin') || String(pickerErr?.message || '').includes('sub frames')) {
            logger.warn(">>> [DBA-Security] Falha de segurança/iFrame detectada no catch. Ativando pasta virtual de fallback.");
            const virtualFolderName = 'GBR_Inventario_Virtual';
            await sqliteService.init(true);
            sessionStorage.setItem('gbr_physical_folder_name', virtualFolderName);
            localStorage.setItem('gbr_physical_link_active', 'true');
            const loaded = await loadInventory(databaseMode);
            if (loaded) setInventory(loaded);
            setFileStatus({
              status: 'granted',
              path: virtualFolderName,
              folderName: virtualFolderName
            });
            setIsDataLoaded(true);
            setShowReconnectOverlay(false);
            setSqliteStatus('ACTIVE');
            return;
          }

          setSqliteStatus('ERROR');
          return;
        }
      }
      const success = await sqliteService.requestFilePermission();
      if (success) {
        await sqliteService.init(true);
        await new Promise(r => setTimeout(r, 800));
        const loaded = await loadInventory(databaseMode);
        
        // v25.01: Se carregou dados (mesmo que do cache), atualizamos o estado
        if (loaded && (loaded as InventoryState).status !== DatabaseStatus.ERROR) {
          // Garantir que empresas estão extraídas
          if (loaded.companies.length === 0 && loaded.assets.length > 0) {
             logger.info(">>> [DBA] Extraindo unidades de " + loaded.assets.length + " ativos...");
             loaded.companies = [...new Set(loaded.assets.map(a => {
               return (a.filial || a._unidade || a._unitid || '').toString().trim().toUpperCase();
             }))].filter(Boolean);
          }
          
          if (loaded.assets.length > 0 && loaded.companies.length === 0) {
            logger.error(">>> [DBA] CRÍTICO: Ativos carregados mas nenhuma unidade operacional mapeada!");
            showModal("Atenção", "Os dados foram carregados, mas nenhuma 'Unidade Operacional' foi identificada. Verifique se as colunas da planilha Excel estão corretas (Ex: UNIDADE, LOCAL, FILIAL).", "warning");
          } else {
            logger.info(">>> [DBA] Carga de unidades OK: " + loaded.companies.length + " encontradas.");
          }
          
          // v24.50.1: Refresh unit list using optimized query
          if (loaded.assets.length > 0) {
             const units = await sqliteService.getOperationalUnits();
             if (units && units.length > 0) {
                logger.info(`>>> [DBA] Unidades sincronizadas via Query: ${units.length}`);
                loaded.companies = units;
             }
          }
          
          setInventory(loaded);
          setIsDataLoaded(true);
          setShowReconnectOverlay(false);
          setIntegrityFailed(false); 
          
          // v24.50.5: Tenta extrair unidades mesmo que o fallback de assets tenha falhado
          const units = await sqliteService.getOperationalUnits();
          if (units && units.length > 0) {
             logger.info(`>>> [DBA] Unidades sincronizadas via Query Real-Time: ${units.length}`);
             setInventory(prev => ({ ...prev, companies: units }));
          } else {
             logger.warn(">>> [DBA] Nenhuma unidade encontrada via Query após reconexão.");
          }
          
          if (loaded.assets.length > 0 || units.length > 0) {
            setSqliteStatus('ACTIVE');
            await sqliteService.setSystemStatus(DatabaseStatus.ACTIVE);
          }
          logger.info(`>>> [DBA] Reconexão manual concluída: ${loaded.assets.length} ativos carregados.`);
        } else {
          logger.error(">>> [DBA] Falha ao recarregar inventário após permissão.");
        }
      } else {
        // Se falhou ou usuário cancelou, não fazemos nada, o overlay permanece.
        logger.warn(">>> [DBA] Permissão não concedida ou negada.");
      }
    } catch (err) {
      logger.error('Erro ao reconectar arquivo:', err);
    } finally {
      setIsReconnecting(false);
    }
  };

  // `useCallback` porque os handlers que abrem o modal entram em dependências
  // de `useCallback` (ex.: `permanentDeleteAsset`).
  const showModal = useCallback((title: string, message: string, type: 'success' | 'error' | 'info' | 'confirm' | 'warning') => {
    setModalConfig({
      isOpen: true,
      title,
      message,
      type,
    });
  }, []);

  // Monitor de Sincronização Offline
  useEffect(() => {
    // 🚀 CORREÇÃO DE ENGENHARIA CONTRA RACE CONDITION:
    // Bloqueia a execução se o SQLite local não estiver fisicamente pronto na memória
    if (!dbInitialized || sqliteStatus.loading || !sqliteService.getIsInitialized()) {
      return;
    }

    if (databaseMode === DatabaseMode.INTERNAL) {
      setSyncQueueLength(0);
      setPendingPhotosCount(0);
      setAuditoriaPendenteCount(0);
      setIsSyncLocked(false);
      return;
    }

    const checkSyncQueue = async () => {
      try {
        const { getSyncQueueLength, getUnsyncedAssetsCount } = await import('./services/syncService');
        const len = await getSyncQueueLength();
        setSyncQueueLength(len);

        const unsyncedCount = await getUnsyncedAssetsCount();
        setUnsyncedAssetsCount(unsyncedCount);

        // Trilha por subir: só se conta quando há remetente (`canPushToCloud`).
        // Em BASE LOCAL a fila é local por desenho e no browser não sobe — uma
        // contagem fixa em >0 voltava a transformar a guarda num aviso eterno.
        setAuditoriaPendenteCount(canPushToCloud() ? await contarAuditoriaPendente() : 0);

        const totalPending = len + unsyncedCount;
        if (totalPending >= MAX_SYNC_QUEUE_SIZE && !isSyncLocked) {
          setIsSyncLocked(true);
          logger.warn(`>>> [Bootstrap Guard] Sincronização travada: fila de sincronização excedeu o limite de segurança (${MAX_SYNC_QUEUE_SIZE} itens).`);
        } else if (totalPending < MAX_SYNC_QUEUE_SIZE && isSyncLocked) {
          setIsSyncLocked(false);
        }
      } catch (err) {
        logger.warn(">>> [Sync] Falha ao verificar fila:", err);
      }
    };

    checkSyncQueue();
    const interval = setInterval(checkSyncQueue, 15000); // Polling menos agressivo

     const handleSynced = () => checkSyncQueue();
     window.addEventListener('gbr_photo_synced', handleSynced);
     return () => {
       clearInterval(interval);
       window.removeEventListener('gbr_photo_synced', handleSynced);
     };
  }, [isSyncLocked, databaseMode, dbInitialized, sqliteStatus.loading]);

  // Ciclo oculto de sincronização (hook próprio, testável com temporizadores falsos).
  // O segundo argumento faz o ciclo correr na hora da troca para a Base
  // Oficial (e não só no minuto seguinte).
  useBackgroundSyncTimer(user, isOnlineDatabaseMode(databaseMode));

  // SESSÃO DO APARELHO: em Base Oficial o telemóvel abre sozinho a sua sessão
  // anónima. É ela que alimenta o envio automático — o operador não escreve
  // senha da nuvem. Em Base Local nada é aberto (a base é hermética).
  useEffect(() => {
    if (!isOnlineDatabaseMode(databaseMode)) return;
    void (async () => {
      try {
        await garantirSessaoDoAparelho();
      } catch (err) {
        logger.warn('[SRE_APARELHO] Sessão do aparelho indisponível:', err);
      }
    })();
  }, [databaseMode]);

  // Rastreamento Autônomo v24.50
  //
  // O watch corre SÓ enquanto o ecrã aberto é de conferência — os que gravam
  // `latitude`/`longitude` no ativo (ver `deveRastrearGpsContinuo`). Ligado o
  // dia inteiro gastava bateria sem nada a carimbar.
  //
  // Antes disto o efeito estava invertido (`if (!isFieldMode) start()` com
  // `else stop()`): o watch morria exactamente no Modo de Campo, quando o
  // auditor está a inventariar. Sem posição em cache, cada conferência dependia
  // de uma leitura fria do sensor, que em recinto fechado não fecha dentro dos
  // 10 s nativo / 5 s web e devolvia `null` — o ativo era gravado sem
  // `latitude`/`longitude`.
  const inventariandoAgora = deveRastrearGpsContinuo(screen);
  useEffect(() => {
    if (!inventariandoAgora) return;
    startAutonomousTracking();
    return () => {
      void stopAutonomousTracking();
    };
  }, [inventariandoAgora]);


  // Monitor de Segurança e Integridade (Blindagem Técnica)
  useEffect(() => {
    if (!isEngineReady) return;
    
    // Só monitora sessão do Supabase se estivermos em um modo que utilize a nuvem
    if (supabase && databaseMode.startsWith('SUPABASE')) {
      // Adicionado timeout de 5s para evitar travamento em redes instáveis
      const sessionPromise = supabase.auth.getSession();
      const timeoutPromise = new Promise((_, reject) => setTimeout(() => reject(new Error('TIMEOUT')), 5000));

      Promise.race([sessionPromise, timeoutPromise])
        .then((result) => {
          const { error } = result as { error: { message: string } | null; data: { session: unknown; user: unknown } };
          if (error && (error.message.includes('refresh_token_not_found') || error.message.includes('Refresh Token Not Found'))) {
            logger.warn('[Supabase] Sessão inválida detectada. Limpando...');
            sessionStorage.removeItem('app_current_user');
            
            const hasReloaded = sessionStorage.getItem('app_session_error_reloaded');
            if (!hasReloaded) {
              sessionStorage.setItem('app_session_error_reloaded', 'true');
              supabase?.auth.signOut().finally(() => {
                window.location.reload();
              });
            } else {
              logger.error('[Supabase] Loop detectado. Mantendo offline.');
              setUser(null);
              setTimeout(() => sessionStorage.removeItem('app_session_error_reloaded'), 5000);
            }
          } else {
            sessionStorage.removeItem('app_session_error_reloaded');
          }
        })
        .catch(err => {
          logger.warn('[Supabase] Falha ao verificar sessão (Timeout ou Rede):', err);
        });
    }
  }, [databaseMode, isEngineReady]);


  useEffect(() => {
    // Vigia do arranque: se o init do SQLite/IndexedDB (ou a sessão) travar, a
    // tela tem de ser libertada. O splash é a soma de TRÊS sinais —
    // `sqliteStatus.loading || isInitializing || authLoading` — e o antigo
    // timeout de 6 s só limpava dois: o `authLoading` continuava a segurar o
    // splash para sempre (o F5 ficava preso mesmo depois de o init falhar).
    return vigiarArranque({
      atrasoMs: 6000,
      estaBloqueado: () => isInitializing && !bootstrapError,
      aoExpirar: () => {
        logger.warn(">>> [App] Inicializacao excedeu o limite de 6s. Liberando a tela (authLoading incluido).");
      },
      liberar: () => {
        setDbInitialized(true);
        setSqliteStatus('ACTIVE');
        setIsInitializing(false);
        setAuthLoading(false);
      },
    });
  }, [isInitializing, bootstrapError, setSqliteStatus]);

  useEffect(() => {
    let isMounted = true;
    
    if (isEngineReady) return;
    
    logger.info(">>> [App] Iniciando inicialização da infraestrutura local com proteção robusta ferveg...");

    const initApp = async () => {
      try {
        // BOOT RESILIENTE: Antes de limpar sessionStorage, validamos o estado de autenticação e progresso físico no IndexedDB/Dexie
        let isSessionValid = false;
        try {
          if (typeof sessionStorage !== 'undefined') {
            const savedUserStr = sessionStorage.getItem('app_current_user');
            if (savedUserStr) {
              const parsedUser = JSON.parse(savedUserStr);
              if (parsedUser && parsedUser.email) {
                // Validar integridade via Dexie/IndexedDB antes de limpar (busca atômica sub-12ms)
                const dbUser = await (localDb.users as unknown as { get: (criteria: { email: string }) => Promise<User | null> }).get({ email: parsedUser.email });
                // A regra do boot tem de ser a MESMA dos outros pontos de
                // arranque (DEMO/ADMIN/MASTER/MOBILE_SINGLE ou ADMIN_EMAIL).
                // Com a lista estreita anterior (só MASTER/ADMIN_EMAIL), um
                // ADMIN num aparelho sem base local via o sessionStorage ser
                // apagado aqui — e recarregar devolvia-o ao login.
                const hasLocalUsers = !!dbUser || isLocalSessionProfile(parsedUser, ADMIN_EMAIL);
                
                // Progresso da auditoria física: verificar se há ativos carregados no Dexie ou SQLite
                const assetCount = await sqliteService.getAssetCount();
                
                if (hasLocalUsers || assetCount > 0) {
                  // Sessão legítima e progressos existentes no IndexedDB. Não limpar!
                  isSessionValid = true;
                  logger.info(`>>> [SRE-REBOOT] Boot Resiliente (F5): Autenticação de ${parsedUser.email} e progresso físico (${assetCount} ativos) validados no IndexedDB. Preservando sessão.`);
                }
              }
            }
          }
        } catch (err) {
          logger.warn(">>> [SRE-REBOOT] Falha na validação prévia de boot:", err);
        }

        // COMPORTAMENTO ANTI-SESSÃO FANTASMA: limpa dados residuais se NÃO for um boot resiliente (F5 legítimo).
        // Uma sessão local reposta no arranque não é fantasma: limpá-la aqui
        // devolvia o utilizador ao login a meio do boot.
        if (!isSessionValid && !hasLocalSessionInCache()) {
          try {
            if (typeof sessionStorage !== 'undefined') {
              sessionStorage.clear();
            }
          } catch {
            // ignorar falha se não suportado
          }
        }

        // Remoção física absoluta de qualquer chamada ao sensor ou checkPastPermissions no boot
        setPermissionsGranted(true);
        sqliteService.setPermissionsGranted(true);
        
        let success = false;
        const isNative = Capacitor.isNativePlatform();
        
        if (!isNative) {
          logger.info(">>> [App] Ambiente WEB / iFrame detectado. Inicialização instantânea.");
          success = await sqliteService.init(true);
          if (!success) {
            // GARANTIA SRE: nunca avançar com o motor local não inicializado.
            // Uma segunda tentativa evita a tela congelada "RE-INICIALIZANDO
            // SISTEMA GBR" no Inventory quando o primeiro db.open() falha.
            logger.warn(">>> [App] Primeira tentativa de init do Dexie falhou no Web. Tentando novamente...");
            success = await sqliteService.init(true);
          }
          if (isMounted) {
            setDbInitialized(true);
            setSqliteStatus('ACTIVE');
            setIsEngineReady(true);
            setIsInitializing(false);
            setAuthLoading(false);
            // Com sessão local reposta ancora no contrato (ou na tela pedida
            // pela URL), nunca no login.
            setHistory(
              hasLocalSessionInCache()
                ? historicoDeAncoragem(AppScreen.WORK_CONTEXT_SELECTION)
                : [AppScreen.LOGIN]
            );
            removerLoaderEstatico();
          }
          return;
        }

        try {
          logger.info(">>> [App] Tentando inicializar SQLite Nativo (Primeira tentativa)...");
          success = await sqliteService.init(false);
        } catch (firstErr) {
          logger.warn(">>> [App - Warning] Falha na primeira tentativa de bootstrap do SQLite Nativo:", firstErr);
          try {
            logger.info(">>> [App] Tentando inicializar SQLite Nativo (Segunda e última tentativa)...");
            success = await sqliteService.init(true);
          } catch (secondErr) {
            logger.error(">>> [App - Failsafe] Falha crítica na segunda tentativa do SQLite Nativo.", secondErr);
            throw new Error(`Falha crítica de inicialização do Banco de Dados Local: ${secondErr instanceof Error ? secondErr.message : String(secondErr)}`);
          }
        }
        
        if (success) {
          setDbInitialized(true);
          setSqliteStatus('ACTIVE');
        } else {
          setDbInitialized(false);
          setSqliteStatus('ERROR');
        }

        if (!isMounted) return;

        if (success) {
          logger.info(">>> [App] SQLite pronto em ambiente seguro. Validando Schema...");
          
          try {
              // 1. GARANTIA SRE: Validação física estrita antes de liberar isEngineReady
              await localDb.users.toArray();
              logger.info(">>> [MOBILE-SHIELD] Schema local 100% íntegro. Liberando concorrência (Engine Ready).");
              setIsEngineReady(true);
              
              if (!isMounted) return;
              
              const fileStatus = await sqliteService.getFileStatus();
              const isFilePresent = fileStatus.status === 'linked' || fileStatus.status === 'granted';
              const isDbLocked = isSystemLocked();

              if (isDbLocked && databaseMode !== DatabaseMode.INTERNAL) {
                logger.info(">>> [BOOT BLINDADO] Forçando modalidade de dados para INTERNAL devido à blindagem de campo.");
                setDatabaseMode(DatabaseMode.INTERNAL);
                localStorage.setItem('app_database_mode', DatabaseMode.INTERNAL);
              }

              if (databaseMode === DatabaseMode.INTERNAL || isDbLocked) {
                const dbUsers = await localDb.users.toArray();
                if (dbUsers.length > 0) {
                  setUsers(dbUsers);
                  logger.info(`>>> [App] ${dbUsers.length} usuários carregados do SQLite.`);
                }

                if (isFilePresent && isDbLocked) {
                  logger.info(">>> [BOOT BLINDADO] Arquivo físico gbr_kardek.db encontrado e Status de Blindagem como PROTEGIDO.");
                  logger.info(">>> [BOOT BLINDADO] Reutilização obrigatória ativa: pulando todas as verificações online.");
                }
                try {
                  const savedUser = sessionStorage.getItem('app_current_user');
                  const parsedUser = savedUser ? JSON.parse(savedUser) : null;

                  if (isFilePresent && isDbLocked) {
                    setInventory(prev => ({
                      ...prev,
                      status: DatabaseStatus.LOADED
                    }));
                  }
                  
                  const activeSession = await sqliteService.obterContextoAtivo();
                  let recoveredUnit = activeSession.selectedUnit;
                  let recoveredCampaign = activeSession.currentCampaignId;
                  
                  if (!recoveredUnit) {
                    const tid = (parsedUser?.tenantid || '').toString().trim();
                    if (tid) {
                      const sqlConfigs = await sqliteService.getUnitConfigs(tid);
                      if (sqlConfigs && sqlConfigs.length > 0) {
                        recoveredUnit = String(sqlConfigs[0].selectedUnit ?? '');
                        recoveredCampaign = String(sqlConfigs[0].currentCampaignId ?? '');
                      }
                    }
                  }
                  
                  if (recoveredUnit) {
                    logger.info(`>>> [Boot] Recobrimento de contexto de unidade ativo do SQLite: ${recoveredUnit}, Campanha: ${recoveredCampaign}`);
                    setSelectedUnit(recoveredUnit);
                    
                    if (recoveredCampaign) {
                      setInventory(prev => ({
                        ...prev,
                        currentCampaignId: recoveredCampaign || undefined,
                        status: DatabaseStatus.LOADED
                      }));
                    }
                    
                    // Comentado para cumprir com o Regime v4.50-PROD: remoção de bypass automatizado no primeiro render
                    /*
                    if (parsedUser && recoveredUnit && recoveredCampaign) {
                      logger.info(`>>> [Boot] Pulando a triagem de Unidade Operacional. Direcionando direto para MAIN_MENU.`);
                      setHistory([AppScreen.MAIN_MENU]);
                    } else if (parsedUser) {
                      logger.info(`>>> [Boot] Sessão incompleta no banco. Direcionando para seleção de unidade.`);
                      setHistory([AppScreen.LOGIN, AppScreen.WORK_CONTEXT_SELECTION]);
                    }
                    */
                    setHistory([AppScreen.LOGIN]);
                  } else {
                    /*
                    if (parsedUser) {
                      logger.info(`>>> [Boot] Sem unidade ativa no banco. Direcionando para seleção de unidade.`);
                      setHistory([AppScreen.LOGIN, AppScreen.WORK_CONTEXT_SELECTION]);
                    }
                    */
                    setHistory([AppScreen.LOGIN]);
                  }
                } catch (bootErr) {
                  logger.error(">>> [Boot] Erro ao recuperar contexto de unidade:", bootErr);
                  setBootstrapError(new AppBootstrapError(bootErr instanceof Error ? bootErr.message : String(bootErr)));
                }
              }

              // REQUISITO 2: Encadeamento Seguro de Autenticação (Soberania de Nuvem) pós-boot
              if (!isInternalMode) {
                const currentUserStr = sessionStorage.getItem('app_current_user');
                const hasCachedUser = !!currentUserStr;
                const isNetworkOffline = !navigator.onLine;

                if (isNetworkOffline && hasCachedUser) {
                  logger.info(">>> [Boot Offline Bypass] Conexão indisponível mas usuário em cache detectado. Efetuando bypass na nuvem!");
                  try {
                    const parsed = JSON.parse(currentUserStr || '');
                    setUser(parsed);
                  } catch (e) {
                    logger.warn("Falha ao carregar usuário temporário:", e);
                  }
                  setIsSessionValid(true);
                } else {
                  try {
                    logger.info(">>> [Boot - Supabase JWT Check] Verificando sessão na nuvem...");
                    
                    const sessionPromise = supabase.auth.getSession();
                    const timeoutPromise = new Promise<{ data: { session: null } }>(resolve => 
                      setTimeout(() => resolve({ data: { session: null } }), 3500)
                    );
                    
                    const { data: { session } } = await Promise.race([sessionPromise, timeoutPromise]);
                    
                    // REQUISITO 1: Checagem Estrita do Objeto de Sessão
                    const isValid = !!session && !!session.user && typeof session.user.id === "string";
                    setIsSessionValid(isValid);
                    
                    if (!isValid) {
                      // SOBERANIA OFFLINE: Se o usuário logou local/offline anteriormente, mantém logado!
                      // Sessão gerida pelo app (login com credencial local) não tem
                      // token do Supabase por definição — não é fantasma.
                      //
                      // A verificação da nuvem pode terminar DEPOIS do login local
                      // (getSession lento, SQLite a inicializar). O helper relê o
                      // cache e só purga quando não há sessão local — sem isso, um
                      // login recém-concluído era apagado e o contrato ficava sem
                      // utilizador (ecrã vazio).
                      // Sem token válido: a nuvem pode simplesmente não ter respondido
                      // (Wi-Fi sem internet). A sondagem decide antes de purgar.
                      const { manter, sessao } = await manterSessaoDoAparelhoSemNuvem(undefined, { adminEmail: ADMIN_EMAIL });

                      if (manter) {
                        logger.info("[Boot - Supabase JWT Check] Mantendo usuário local offline soberano (bypass Supabase login check).");
                        setIsSessionValid(true);
                        if (sessao) {
                          try {
                            const parsed = JSON.parse(sessao);
                            setUser(parsed);
                          } catch (e) {
                            logger.warn("Erro ao fazer parse de currentUserStr:", e);
                          }
                        }
                      } else {
                        logger.warn('[Boot - Supabase JWT Check] Sem JWT válido no dispositivo. Forçando formulário de Login Unificado.');
                        removerLoaderEstatico();
                        setIsDataLoaded(true);
                        setUser(null);
                        setHistory([AppScreen.LOGIN]);
                      }
                    } else {
                      logger.info(">>> [Boot - Supabase JWT Check] Sessão ativa na nuvem válida para:", session.user?.email);
                    }
                  } catch (jwtErr) {
                    logger.error("[Boot - Supabase JWT Check] Falha ao verificar JWT ativo, verificando se há usuário local soberano para ignorar e reter sessão:", jwtErr);

                    // Falha de canal (`Failed to fetch`, `fetch failed`) ou nuvem
                    // inalcançável na sondagem: retém a sessão. Mesma releitura do
                    // ramo acima — o login local pode ter concluído enquanto a
                    // verificação da nuvem estava em voo.
                    const { manter, sessao } = await manterSessaoDoAparelhoSemNuvem(jwtErr, {
                      adminEmail: ADMIN_EMAIL
                    });

                    if (manter) {
                      logger.info("[Boot - Supabase JWT Check] Reteve sessão local ativa após falha de rede/Supabase.");
                      if (sessao) {
                        try {
                          const parsed = JSON.parse(sessao);
                          setUser(parsed);
                        } catch (e) {
                          logger.warn("Falha no parse ao reter sessão local:", e);
                        }
                      }
                      setIsSessionValid(true);
                    } else {
                      // REQUISITO 3: Purga de Cache de Inicialização
                      removerLoaderEstatico();
                      setIsDataLoaded(true);
                      setIsSessionValid(false);
                      setUser(null);
                      setHistory([AppScreen.LOGIN]);
                    }
                  }
                }
              }
            } catch (asyncErr) {
              logger.error(">>> [App - Async Boot Error] Erro crítico no fluxo assíncrono pós-boot (Acionando Rota de Escape SRE):", asyncErr);
              if (isMounted) {
                setBootstrapError(null);
                setIsInitializing(false);
                setAuthLoading(false);
                setDbInitialized(true);
                setSqliteStatus('ACTIVE');
                
                setUser(null);
                setHistory([AppScreen.LOGIN]);
              }
            } finally {
              // GARANTIA SRE REQUISITO 2: Assegura desativação das flags de loading em QUALQUER cenário assíncrono
              setIsInitializing(false);
              setAuthLoading(false);
              setDbInitialized(true);
              setSqliteStatus('ACTIVE');
            }
        } else {
          throw new Error("Falha ao inicializar o motor SQL.");
        }
      } catch (err) {
        logger.error(">>> [App] Erro fatal na inicialização (Acionando Rota de Escape SRE):", err);
        if (isMounted) {
          setBootstrapError(null);
          setIsInitializing(false);
          setAuthLoading(false);
          setDbInitialized(true);
          setSqliteStatus('ACTIVE');
          
          setUser(null);
          setHistory([AppScreen.LOGIN]);
        }
      } finally {
        if (isMounted) {
          setIsInitializing(false);
          setAuthLoading(false);
          setDbInitialized(true);
          setSqliteStatus('ACTIVE');
        }
      }
    };

    initApp();

    const handleInitFailed = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      logger.error(">>> [App] Evento de falha capturado (Acionando Rota de Escape SRE):", detail?.error);
      if (isMounted) {
        setBootstrapError(null);
        setIsInitializing(false);
        setAuthLoading(false);
        setDbInitialized(true);
        setSqliteStatus('ACTIVE');
        
        setUser(null);
        setHistory([AppScreen.LOGIN]);
      }
    };

    window.addEventListener('gbr_db_init_failed', handleInitFailed);
    return () => {
      isMounted = false;
      window.removeEventListener('gbr_db_init_failed', handleInitFailed);
    };
  }, [databaseMode, isEngineReady, setHistory, setSqliteStatus]);

  useEffect(() => {
    const handleSessionExpired = (e: Event) => {
      try {
        logger.warn(">>> [Session] Evento de Sessão Expirada capturado. Inicializando canal assíncrono de proteção de hardware...");
        
        const eventDetail = (e as CustomEvent)?.detail;
        const customMessage = eventDetail?.message || "Sua sessão expirou ou o identificador de Contrato foi perdido. Por favor, faça login novamente.";
        
        // Fila de Expiração Assíncrona e Proteção de Hardware
        const waitBatchAndSave = () => {
          return new Promise<void>((resolve) => {
            let elapsedTime = 0;
            const checkAndResolve = async () => {
              const isImporting = sqliteService.isImportingBatch || (typeof window !== 'undefined' && !!((window as unknown) as { __isImportingBatch?: boolean }).__isImportingBatch);
              if (isImporting && elapsedTime < 5000) {
                logger.warn(`>>> [Session] Escrevendo lote em andamento (isImportingBatch). Aguardando conclusão para garantir integridade física do SQLite... (${elapsedTime}ms/5000ms)`);
                elapsedTime += 200;
                setTimeout(checkAndResolve, 200);
              } else {
                if (elapsedTime >= 5000) {
                  logger.warn(">>> [Session] Limite de segurança de 5 segundos esgotado no escape do lote. Forçando gravação atômica emergencial.");
                }
                try {
                  logger.info(">>> [Session] Gravando estado físico atômico (saveDatabase)...");
                  await sqliteService.saveDatabase();
                } catch (dbErr) {
                  logger.error(">>> [Session] Falha ao persistir alterações antes do encerramento da sessão:", dbErr);
                }
                resolve();
              }
            };
            checkAndResolve();
          });
        };

        waitBatchAndSave().then(() => {
          // Limpa estados e chaves de sessão síncronas após a segurança dos arquivos ser assegurada
          setUser(null);
          sessionStorage.clear();

          setModalConfig({
            isOpen: true,
            title: "Sessão Expirada",
            message: customMessage,
            type: "error"
          });

          setHistory([AppScreen.LOGIN]);
        }).catch((err) => {
          logger.error(">>> [Session] Erro inesperado na segurança física de expiração:", err);
          setUser(null);
          sessionStorage.clear();
          setHistory([AppScreen.LOGIN]);
        });

      } catch (redirectErr) {
        logger.error(">>> [Session] Falha crítica de ciclo de vida ao tentar redirecionar no handleSessionExpired:", redirectErr);
        try {
          showModal("Sessão Expirada", "Sua sessão expirou. Por favor, re-autentique o aplicativo.", "error");
        } catch { /* ignore */ }
      }
    };

    window.addEventListener('gbr_session_expired', handleSessionExpired);
    return () => {
      window.removeEventListener('gbr_session_expired', handleSessionExpired);
    };
  }, [setHistory, showModal]);

  // GUARDA DE ENVIO (utils/cloudPushGuard): a nuvem recusa um payload com
  // cópias locais. O aviso sobe para a barra de sincronização em vez de ficar
  // só no console — sem isso o operador veria "PENDENTE NUVEM" para sempre.
  useEffect(() => {
    const handleCloudPushBlocked = (event: Event) => {
      const detail = (event as CustomEvent<{ message?: string }>).detail;
      const message = detail?.message || 'Envio à nuvem bloqueado: a base local tem cópias repetidas.';
      // Mesmo aviso repetido não volta a mexer no estado.
      setSyncError(prev => (prev === message ? prev : message));
      // Sem sessão da nuvem os pendentes passam a «à espera de sessão» nos
      // cartões (utils/sessaoNuvem). Outros bloqueios não mexem neste estado.
      if (message === MENSAGEM_SESSAO_AUSENTE) setSessaoNuvemAusente(true);
    };
    window.addEventListener('gbr_cloud_push_blocked', handleCloudPushBlocked);
    return () => window.removeEventListener('gbr_cloud_push_blocked', handleCloudPushBlocked);
  }, [setSessaoNuvemAusente]);

  // SELO DE GERAÇÃO (utils/baseGeneration): a nuvem foi reiniciada e este
  // aparelho ainda tem a base antiga. O envio é recusado antes de qualquer
  // upsert; o aviso tem de chegar ao operador com a ação que o resolve.
  useEffect(() => {
    const handleBaseGenerationBlocked = (event: Event) => {
      const detail = (event as CustomEvent<{ message?: string }>).detail;
      const message = detail?.message
        || 'Envio bloqueado: este aparelho tem uma base de geração anterior. Abra o Gestor de Base → «Preparar Nova Carga».';
      setSyncError(prev => (prev === message ? prev : message));
    };
    window.addEventListener('gbr_base_generation_blocked', handleBaseGenerationBlocked);
    return () => window.removeEventListener('gbr_base_generation_blocked', handleBaseGenerationBlocked);
  }, []);

  // Adoção explícita da geração (restauro de pacote): o aviso de bloqueio deixa
  // de fazer sentido assim que o selo é adotado no Gestor de Base.
  useEffect(() => {
    const handleBaseGenerationAdopted = () => setSyncError(null);
    window.addEventListener('gbr_base_generation_adopted', handleBaseGenerationAdopted);
    return () => window.removeEventListener('gbr_base_generation_adopted', handleBaseGenerationAdopted);
  }, []);

  // CICLO DE FUNDO LIMPO: a fila ficou vazia, logo o erro da tentativa antiga
  // já não descreve o estado. Só o ciclo o pode retirar — ele não mostra erros
  // na tela —, senão «Erro» e «Envio parado» ficavam acesos com tudo enviado.
  useEffect(() => {
    const handleCicloLimpo = () => setSyncError(null);
    window.addEventListener(EVENTO_CICLO_SEM_PENDENTES, handleCicloLimpo);
    return () => window.removeEventListener(EVENTO_CICLO_SEM_PENDENTES, handleCicloLimpo);
  }, []);

  // ÁREA NÃO GRAVADA NA NUVEM: o envio retirou `area_id` do lote (a coluna ainda
  // não existe) e o ativo subiu sem a área. O aviso tem de aparecer, senão o
  // operador acredita que a área está na base oficial.
  useEffect(() => {
    const handleAreaNaoSincronizou = () => setAvisoAreaNaNuvem(true);
    window.addEventListener(EVENTO_AREA_NAO_SINCRONIZOU, handleAreaNaoSincronizou);
    return () => window.removeEventListener(EVENTO_AREA_NAO_SINCRONIZOU, handleAreaNaoSincronizou);
  }, []);

  // A espera de sessão termina quando deixa de haver erro de sincronização
  // (login novo que abriu sessão, ciclo aceite): o cartão volta ao selo normal.
  useEffect(() => {
    if (!syncError) setSessaoNuvemAusente(false);
  }, [syncError, setSessaoNuvemAusente]);

  // REENTRADA NA NUVEM a partir do aviso da barra de sincronização: fecha a
  // sessão (se existir), limpa o contexto local e devolve o operador ao
  // formulário de entrada — o login volta a abrir a sessão do Supabase.
  /**
   * «ENTRAR» DO AVISO DA NUVEM — sessão em falta resolvida no próprio ecrã.
   *
   * Antes este botão saía da conta da nuvem e mandava o operador ao LOGIN. O
   * login seguinte valida a credencial LOCAL e tenta abrir a sessão do Supabase
   * com a mesma senha; quando a senha local não é a da nuvem, o ciclo repetia
   * sem fim (Entrar → LOGIN → contrato → «sem sessão» → Entrar) e nada subia.
   *
   * Agora abre o formulário da nuvem no sítio (`EntrarNaNuvemModal`), com
   * e-mail e senha do Supabase: é a única credencial que abre o token de envio.
   */
  const reautenticarNaNuvem = useCallback(async () => {
    setEntradaNaNuvemAberta(true);
  }, []);

  useEffect(() => {
    // Check inicial
    const initialCheck = checkRuntimeIntegrity();
    if (!initialCheck.isSafe) {
      setIsSafeMode(false);
      setSecurityThreats(initialCheck.threats);
    }

    // Monitor contínuo de segurança
    const monitorId = startSecurityMonitor((threats) => {
      setIsSafeMode(false);
      setSecurityThreats(threats);
      
      if (threats.includes('DEBUGGER_DETECTED') || threats.includes('SUSPICIOUS_SCRIPTS')) {
        setModalConfig({
          isOpen: true,
          title: 'Violação de Segurança Detectada',
          message: 'O sistema detectou uma tentativa de depuração ou scripts não autorizados. Por segurança, sua sessão será encerrada.',
          type: 'error',
          onConfirm: () => {
             sessionStorage.removeItem('app_current_user');
             window.location.reload();
          }
        });
      }
    });

    return () => clearInterval(monitorId);
  }, []);



  // Restore session context from SYSTEM_CONTEXT or localStorage backup
  useEffect(() => {
    const restoreContextFromDb = async () => {
      let recoveredUnit: string | null = null;
      let recoveredCampaign: string | null = null;

      try {
        if (databaseMode === DatabaseMode.INTERNAL) {
          // Busca a unidade selecionada
          recoveredUnit = await sqliteService.getContextValue('selected_unit');
          if (recoveredUnit === '') recoveredUnit = null;

          // Busca a campanha ativa
          recoveredCampaign = await sqliteService.getContextValue('active_campaign');
          if (recoveredCampaign === '') recoveredCampaign = null;
          
          logger.info(`>>> [SYSTEM_CONTEXT] Recuperado via getContextValue: Unidade=${recoveredUnit}, Campanha=${recoveredCampaign}`);
        }
      } catch (err) {
        logger.error(">>> [SYSTEM_CONTEXT] Erro ao ler contexto do SQLite:", err);
      }

      // Tratamento com coalescência elegante prático
      const candidato = recoveredUnit || 
                        sessionStorage.getItem('filial') || 
                        localStorage.getItem('filial') || 
                        sessionStorage.getItem('selectedUnit') || 
                        localStorage.getItem('app_selected_unit') || null;
      // A sentinela do dono (`TODAS`) não é unidade de trabalho: vale a filial
      // escolhida no CONTRATO DE TRABALHO. Sem escolha guardada fica nulo e o
      // contrato pede a filial, em vez de a sessão ficar «em todas».
      const finalUnit = candidato && isFilialSentinela(candidato)
        ? (filialInicialDoDono(sessionStorage.getItem('tenantid'), readLastWorkContext()) || null)
        : candidato;
      setSelectedUnit(finalUnit);

      const finalCampaign = recoveredCampaign || 
                            sessionStorage.getItem('activeCampaignId') || 
                            localStorage.getItem('app_current_campaign') || null;
      if (finalUnit) {
        localStorage.setItem('app_selected_unit', finalUnit);
        if (finalCampaign) {
          localStorage.setItem('app_current_campaign', finalCampaign);
          setInventory(prev => ({
            ...prev,
            currentCampaignId: finalCampaign,
            status: DatabaseStatus.LOADED
          }));
        }
      } else {
        localStorage.removeItem('app_selected_unit');
      }
    };

    const currentStatus = typeof sqliteStatus === 'object' && sqliteStatus ? sqliteStatus.status : sqliteStatus;
    if (currentStatus === 'ACTIVE' || isDataLoaded) {
      restoreContextFromDb();
    } else {
      const localUnit = localStorage.getItem('app_selected_unit') || null;
      setSelectedUnit(localUnit);
    }
  }, [sqliteStatus, isDataLoaded, databaseMode]);

  // Persists the unit to SQLite & localStorage on changes
  useEffect(() => {
    const persistSelectedUnit = async () => {
      if (selectedUnit === "CARREGANDO...") return;

      if (selectedUnit) {
        localStorage.setItem('app_selected_unit', selectedUnit);
        localStorage.setItem('app_current_unit', selectedUnit);
      } else {
        localStorage.removeItem('app_selected_unit');
        localStorage.removeItem('app_current_unit');
      }

      if (databaseMode === DatabaseMode.INTERNAL) {
        try {
          await sqliteService.setContextValue('selected_unit', selectedUnit || '');
          logger.info(`>>> [SYSTEM_CONTEXT] Persistido com sucesso no SQLite: '${selectedUnit}'`);
        } catch (err) {
          logger.error(">>> [SYSTEM_CONTEXT] Erro ao persistir no SQLite:", err);
        }
      }
    };

    persistSelectedUnit();
  }, [selectedUnit, databaseMode]);

  const filteredAssetsByUnit = useMemo(() => {
    const isDbReady = !!(
      sqliteStatus && (
        (typeof sqliteStatus === 'object' && (
          (sqliteStatus as { connected?: boolean; status?: string }).connected === true ||
          String((sqliteStatus as { connected?: boolean; status?: string }).status || '').toUpperCase() === 'LOADED' ||
          String((sqliteStatus as { connected?: boolean; status?: string }).status || '').toUpperCase() === 'ACTIVE'
        )) ||
        (typeof sqliteStatus === 'string' && (
          String((sqliteStatus as unknown)).toUpperCase() === 'LOADED' ||
          String((sqliteStatus as unknown)).toUpperCase() === 'ACTIVE'
        ))
      )
    );

    if (databaseMode === DatabaseMode.INTERNAL && !isDbReady) {
      logger.warn(">>> [Bootstrap Failsafe] sqliteStatus não está totalmente inicializado/conectado ainda. Retornando array vazio.");
      return [];
    }
    if (!selectedUnit) return inventory.assets; 

    // v24.50: No modo interno SQLite, as duas fontes de verdade estão perfeitamente sincronizadas de forma indexada
    if (databaseMode === DatabaseMode.INTERNAL) {
      return sqliteUnitAssets;
    }

    const filtered = [];
    for (let i = 0; i < inventory.assets.length; i++) {
      const a = inventory.assets[i];
      // A pertença é decidida por `pertenceAUnidade` (a mesma unidade que
      // `getAssetUnit` extrai: filial/_unitid; o `tenantid` é o contrato e
      // nunca identifica uma unidade).
      if (pertenceAUnidade(a, selectedUnit)) {
        const statusUpper = String(a.status || '').toUpperCase();
        const isBaixado = statusUpper.includes('BAIXA') || !!a.databaixa;
        // Registro Ativo: Não pode estar baixado
        if (!isBaixado) {
          filtered.push(a);
        }
      }
    }
    return filtered;
  }, [inventory.assets, selectedUnit, databaseMode, sqliteUnitAssets, sqliteStatus]);

  useEffect(() => {
    let active = true;
    const fetchActiveCount = async () => {
      if (!dbInitialized || sqliteStatus.loading) {
        return;
      }
      if (!user) {
        if (active) setActiveUnitAssetCount(0);
        return;
      }
      if (databaseMode !== DatabaseMode.INTERNAL) {
        if (active) {
          setActiveUnitAssetCount(filteredAssetsByUnit.length);
        }
        return;
      }
      if (!selectedUnit) {
        if (active) setActiveUnitAssetCount(0);
        return;
      }
      try {
        // A unidade desce pelo índice canónico da v18 (`_pUnid` + `_pCod`):
        // só as linhas da unidade, com a regra de `pertenceAUnidade` — filial
        // exata ou código. Antes vinham as linhas do contrato (ou a tabela
        // toda) e o `includes` decidia em memória.
        const contractTenant = String(user?.tenantid || readSessionTenantId() || '').trim().toUpperCase();
        const linhasDaUnidadeAtual = await linhasDaUnidade(
          db.ativos as unknown as TabelaPorUnidade<DexieAsset>,
          selectedUnit
        );
        let filtered = linhasDaUnidadeAtual.filter(a => {
          const tenant = String(a.tenantid || '').trim().toUpperCase();
          return !contractTenant || !tenant || tenant === contractTenant;
        });

        filtered = filtered.filter(a => !normalizeFlag(a._is_deleted));

        if (inventory.currentCampaignId) {
          filtered = filtered.filter(a => a.currentCampaignId === inventory.currentCampaignId);
        }

        const count = filtered.length;
        if (active) {
          setActiveUnitAssetCount(count);
          logger.info(`>>> [ActiveCount] ${count} ativos para Unidade: ${selectedUnit}, Campanha: ${inventory.currentCampaignId}`);
        }
      } catch (err) {
        logger.error(">>> [ActiveCount] Erro ao obter contagem:", err);
      }
    };
    fetchActiveCount();
    return () => {
      active = false;
    };
  }, [selectedUnit, inventory.currentCampaignId, databaseMode, refreshVersion, sqliteStatus, filteredAssetsByUnit.length, user, dbInitialized]);

  useEffect(() => {
    if (selectedUnit) {
      setCurrentUnit(selectedUnit);
      localStorage.setItem('app_current_unit', selectedUnit);
    } else {
      setCurrentUnit(null);
      localStorage.removeItem('app_current_unit');
    }
  }, [selectedUnit]);

  useEffect(() => {
    let active = true;
    const fetchUnitAssets = async () => {
      if (!dbInitialized || sqliteStatus.loading) {
        logger.info("⏸️ [Bootstrap Guard] Aguardando inicialização física do banco antes de buscar dados...");
        return;
      }
      if (!user) {
        logger.info("⏸️ [Bootstrap Guard] Aguardando login do operador antes de buscar dados locais...");
        if (active) setSqliteUnitAssets([]);
        return;
      }
      if (!currentUnit || currentUnit.toUpperCase().trim() === 'CARREGANDO...' || currentUnit.toUpperCase().trim() === 'CARREGANDO') {
        logger.info("⏸️ [Kardek Guard] Ignorando busca prematura de ativos locais porque a unidade está em estado de carregamento.");
        if (active) setSqliteUnitAssets([]);
        return;
      }
      try {
        logger.info(`>>> [KARDEK] Buscando ativos via SQLite indexado para filial: "${currentUnit}", Campanha: "${inventory.currentCampaignId || 'Nenhuma'}"`);
        const contractTenant = String(user?.tenantid || readSessionTenantId() || '').trim().toUpperCase();
        // A leitura desce pelo índice canónico da v18 (`_pUnid` + `_pCod`): só
        // as linhas da unidade. Antes vinham as linhas do contrato (ou a tabela
        // `local_assets` toda) e a unidade era decidida em memória.
        const linhasDaUnidadeAtual = await linhasDaUnidade(
          db.local_assets as unknown as TabelaPorUnidade<DexieAsset>,
          currentUnit
        );
        const contractAssets = contractTenant
          ? uniqueAssetsForDisplay(
              linhasDaUnidadeAtual.filter(item => {
                const itemTenant = String(item.tenantid || '').trim().toUpperCase();
                return !itemTenant || itemTenant === contractTenant;
              }),
              contractTenant
            )
          : linhasDaUnidadeAtual;

        const currentAddr = sessionStorage.getItem('current_selected_address') || selectedAddress;

        const results = contractAssets.filter(item => {
          if (normalizeFlag(item._is_deleted)) return false;
          
          // Só isola campanhas quando o ativo TEM campanha gravada. Base recém-carregada
          // (sem vínculo de campanha) continuaria vendo a tela vazia em todos os endereços.
          if (
            inventory.currentCampaignId &&
            item.currentCampaignId &&
            item.currentCampaignId !== inventory.currentCampaignId
          ) {
            return false;
          }
          
          if (currentAddr && currentAddr.trim() !== '') {
            const addrVal = String((item as unknown as Record<string, unknown>).endereco || item.endereco || '').trim().toUpperCase();
            if (currentAddr === 'GERAL - NÃO ESPECIFICADO') {
              if (addrVal !== '' && addrVal !== 'GERAL - NÃO ESPECIFICADO') {
                return false;
              }
            } else {
              if (addrVal !== currentAddr.toUpperCase().trim()) {
                return false;
              }
            }
          }
          
          return true;
        });
        
        // Passa pelo ponto ÚNICO de leitura (`toReactAsset`): antes este ecrã
        // repetia o mapeamento à mão e ficava sem as normalizações da base —
        // foi por aqui que `conta_contabil` chegava vazio à conciliação, com o
        // canónico `contacontabil` preenchido na linha.
        const parsedAssets = results.map(row => toReactAsset(row));

        if (active) {
          setSqliteUnitAssets(parsedAssets);
          logger.info(`>>> [KARDEK] Sucesso: ${parsedAssets.length} ativos carregados do SQLite indexado para o endereço "${currentAddr || 'TODOS'}".`);
        }
      } catch (e) {
        logger.error(">>> [KARDEK] Erro ao carregar ativos para a unidade via SQLite:", e);
      }
    };

    fetchUnitAssets();
    return () => {
      active = false;
    };
  }, [currentUnit, refreshVersion, sqliteStatus, inventory.currentCampaignId, selectedAddress, user, dbInitialized]);

  useEffect(() => {
    // Escuta eventos de teclado se estiver no modo nativo (Capacitor)
    const setupKeyboardListeners = async () => {
      try {
        const { Keyboard } = await import('@capacitor/keyboard');
        
        const showListener = await Keyboard.addListener('keyboardWillShow', () => {
          setIsKeyboardVisible(true);
        });
        
        const hideListener = await Keyboard.addListener('keyboardWillHide', () => {
          setIsKeyboardVisible(false);
        });
        
        return () => {
          showListener.remove();
          hideListener.remove();
        };
      } catch {
        // Provavelmente não estamos em ambiente Capacitor Nativo, ignorar
        return undefined;
      }
    };
    
    let cleanup: (() => void) | undefined;
    setupKeyboardListeners().then(cb => { cleanup = cb; });
    
    return () => {
      if (cleanup) cleanup();
    };
  }, []);



  const currentTenantid = useMemo(() => {
    // 1. Prioridade: Tenant do usuário logado → sessão → armazenamento local.
    // O admin global (ex.: admin/admin) não tem tenantid no perfil: sem esta
    // cadeia o contrato da filial escolhida na Unidade Operacional se perdia e
    // telas como Campanhas/Gestor de Base bloqueavam com "tenant não identificado".
    let t = (user?.tenantid || readSessionTenantId() || readLocalTenantId() || '').trim();
    
    // 2. Governança: o tenant é dado — vem 100% do fluxo de dados (perfil/sessão).
    // Ausência não é preenchida com valor fixo; é sinalizada como vazio.
    // v25.70: apenas sentinelas de valor ausente contam como vazio; qualquer
    // tenant real da base (ex.: 'default') é honrado literalmente.
    if (['NULL', 'UNDEFINED'].includes(t.trim().toUpperCase())) t = '';
    
    // 3. Segurança v25.10: Se ainda estiver vazio e houver ativos carregados, 
    // tenta extrair o tenant do primeiro ativo válido para manter o contexto
    if (!t && inventory.assets.length > 0) {
      const firstValid = inventory.assets.find(a => a.tenantid || a.GRUPO_EMPRESARIAL);
      if (firstValid) t = (firstValid.tenantid || firstValid.GRUPO_EMPRESARIAL || '').trim();
    }

    if (t === "UNIDADE_DEFAULT_KARDEK" || t === "CARREGANDO...") return '';

    return t || '';
  }, [user, inventory.assets]);

  // TÍTULO DA BARRA = filial em uso. O perfil global (dono/admin) entra com a
  // sentinela `TODAS`; mostrar isso na barra dizia ao auditor que ele trabalhava
  // em «todas as filiais», quando a sessão usa a filial do CONTRATO DE TRABALHO.
  const filialDaBarra = useMemo(
    () => nomeDaFilialDaBarra(selectedUnit, readLastWorkContext(), user?.filial),
    [selectedUnit, user]
  );

  const currentUnitId = useMemo(() => {
    const val = (selectedUnit || user?._unitid || user?.unitid || '').trim();
    if (val === "UNIDADE_DEFAULT_KARDEK" || val === "CARREGANDO...") return '';
    return val;
  }, [selectedUnit, user]);

  useEffect(() => {
    inventoryRef.current = inventory;
  }, [inventory]);

  // Monitor de Soberania de Arquivos (Modo Físico)
  useEffect(() => {
    if (databaseMode === DatabaseMode.INTERNAL) {
      const isNative = Capacitor.isNativePlatform();
      if (!isNative) {
        // No Web/iFrame, o banco Dexie está sempre disponível e imune a bloqueios físicos.
        // Força o fechamento permanente do overlay para garantir fluidez.
        if (showReconnectOverlay) {
          setShowReconnectOverlay(false);
        }
        return;
      }

      const checkFileStatus = async () => {
        // Evita polling agressivo durante tentativa de reconexão ou link manual, ou quando na tela de carga dedicada ou inicialização
        if (isReconnecting || isInitializing || !dbInitialized || !isEngineReady || screen === AppScreen.DATABASE_MANAGER) return;

        const result = await sqliteService.getFileStatus();
        if (result.status === 'busy') return; // Ignora pacificamente se houver gravação em curso
        
        setFileStatus(result as { status: string; path: string; fileName?: string });
        
        const isRestricted = result.status === 'permission_denied' || result.status === 'prompt' || result.status === 'expired';
        
        if (isRestricted && !isReconnecting) {
          // Só abrimos o overlay se NÃO houver dados carregados ou se estivermos em Dashboard (onde integridade é vital)
          // v24.5.1: Se o sistema JA está inicializado (isInitialized), ignoramos status 'prompt' temporários do navegador
          const isReallyDisconnected = !sqliteService.getIsInitialized() || result.status === 'permission_denied' || result.status === 'expired';
          
          if (!showReconnectOverlay && isReallyDisconnected && (!isDataLoaded || inventoryRef.current.assets.length === 0 || screen === 'DASHBOARD')) {
            logger.warn(`>>> [DBA] Vínculo expirado ou inacessível (${result.status}). Abrindo overlay.`);
            setShowReconnectOverlay(true);
          }
        } else if (result.status === 'linked' || result.status === 'granted') {
          if (showReconnectOverlay) {
            logger.info(">>> [DBA] Vínculo reestabelecido. Fechando overlay.");
            setShowReconnectOverlay(false);
          }
          
          // Sincronização reativa e proteção contra UI vazia
          if (!isDataLoaded || inventoryRef.current.assets.length === 0) {
            const status = sqliteService.getDbStatus();
            if (status === DatabaseStatus.ACTIVE) {
              logger.info(">>> [DBA] Permissão reestabelecida. Recarregando banco físico com soberania...");
              const loaded = await loadInventory(databaseMode);
              if (loaded && loaded.assets && loaded.assets.length > 0) {
                setInventory(prev => ({ ...prev, ...loaded, assets: loaded.assets }));
                setSqliteStatus('ACTIVE');
                setIsDataLoaded(true);
                setShowReconnectOverlay(false);
              }
            }
          }
        }
      };
      
      checkFileStatus();
      const interval = setInterval(checkFileStatus, 5000); // Polling mais frequente (5s) para melhor UX
      return () => clearInterval(interval);
    }
  }, [databaseMode, isReconnecting, showReconnectOverlay, screen, isDataLoaded, isInitializing, dbInitialized, isEngineReady, setSqliteStatus]);



  /**
   * Campanhas ACTIVE do banco local, sem filtro de tenant/ecrã.
   *
   * O mapa de liberação não pode depender de `campaigns` (lista filtrada pela
   * unidade/ecrã e só recarregada em algumas telas): a campanha gravada em
   * GESTÃO DE CAMPANHAS tem de liberar o chip no contrato de trabalho mesmo
   * que a lista visível não a inclua. Lê já o registro persistido — mesma
   * regra para administrador e auditor.
   */
  const loadActiveCampaignUnits = useCallback(async () => {
    try {
      // Local SEM filtro (registros antigos sem contrato seguem valendo) + as
      // campanhas do CONTRATO (local + nuvem, sem filtro de unidade). Ler só o
      // banco local escondia a campanha que existe apenas na nuvem: o cartão da
      // unidade ficava vermelho («falta campanha») com a campanha já ativa.
      // Em modo INTERNAL a segunda fonte devolve só o local (soberania): a
      // campanha que só exista na nuvem não liberta a unidade nesse aparelho.
      const scope = String(currentTenantid || user?.tenantid || '').trim();
      const units = await loadCampaignUnitsForRelease({
        scope,
        readLocal: () => sqliteService.getCampaigns(),
        fetchScoped: tenant => fetchCampaigns(tenant, null)
      });
      setActiveCampaignUnits(units.active);
      setRecordedCampaignUnits(units.recorded);
    } catch (err) {
      logger.warn('>>> [Governance] Falha ao ler campanhas persistidas para a liberação:', err);
    }
  }, [currentTenantid, user?.tenantid]);

  useEffect(() => {
    if (!dbInitialized) return;
    loadActiveCampaignUnits();
  }, [dbInitialized, loadActiveCampaignUnits]);

  // Carregamento de Campanhas e Configurações de GPS
  const refreshCampaigns = useCallback(async () => {
    // Antes de qualquer guarda: a liberação da unidade tem de reflectir o que
    // está gravado no banco, não o que o ecrã actual decidiu carregar.
    await loadActiveCampaignUnits();
    if (!dbInitialized || sqliteStatus.loading || !sqliteService.getIsInitialized()) {
      logger.info("⏸️ [Bootstrap Guard] Aguardando inicialização física do banco antes de buscar dados...");
      return;
    }
    let tenantid = currentTenantid;
    const unitId = currentUnitId;
    
    // Fallback de segurança para Tenant caso o useMemo esteja em delay
    if (!tenantid) {
      // Governança: o tenant vem 100% do fluxo de dados (perfil/usuário).
      // Nenhum valor fixo é injetado quando ausente — o app sinaliza a carência.
      tenantid = (user?.tenantid || '').trim();
    }

    logger.info(`>>> [Governance] refreshCampaigns INICIADO em ${new Date().toLocaleTimeString()}`);
    logger.info(`>>> [Governance] Contexto: Tenant=${tenantid}, Unidade=${unitId || 'TODAS'}, Modo=${databaseMode}`);
    
    if (!tenantid) {
      logger.warn(">>> [Governance] refreshCampaigns ABORTADO: Sem tenantid!");
      return;
    }

    try {
      // v25.60: Garantia de Soberania - Se banco local, força re-leitura do binário para evitar limbo de cache desincronizado
      if (databaseMode === DatabaseMode.INTERNAL) {
        await sqliteService.forceSync();
        logger.info(">>> [Governance] Motor SQL sincronizado com persistência física/cache.");

        // v24.50: Recuperação de Contexto (Auto-Select Unit se vindo do SQL)
        if (!selectedUnit) {
          const sqlConfigs = await sqliteService.getUnitConfigs(tenantid);
          if (sqlConfigs && sqlConfigs.length > 0 && sqlConfigs[0].selectedUnit) {
            logger.info(`>>> [Governance] Contexto recuperado do SQL: ${sqlConfigs[0].selectedUnit}`);
            const unidadeSql = String(sqlConfigs[0].selectedUnit);
            // Contexto gravado com a sentinela do dono: vale a filial do
            // CONTRATO DE TRABALHO (nunca «TODAS» como unidade de trabalho).
            setSelectedUnit(
              isFilialSentinela(unidadeSql)
                ? (filialInicialDoDono(tenantid, readLastWorkContext()) || null)
                : unidadeSql
            );
          }
        }
      }

      // Configurações de GPS
      const gpsData = await fetchUnitConfigs(tenantid);
      setUnitConfigs(gpsData);
      setInventory(prev => ({ ...prev, unitConfigs: gpsData }));

      // Campanhas (Soberania SQL Local / Supabase)
      // v25.50: Se estivermos na tela de gestão central, ignoramos o filtro de unidade para ver tudo
      const fetchUnitId = screen === AppScreen.CAMPAIGN_MANAGEMENT ? null : unitId;
      const campaignData = await fetchCampaigns(tenantid, fetchUnitId);
      const resultMsg = `Campanhas encontradas: ${campaignData?.length || 0}`;
      logger.info(`>>> [Governance] ${resultMsg} (Filtro Unidade: ${fetchUnitId || 'SEM FILTRO'})`);
      setLastQueryLog(resultMsg);
      
      setCampaigns([...(campaignData || [])]);

      // v24.50: Busca Unidades Operacionais via SQL para performance
      if (databaseMode === DatabaseMode.INTERNAL) {
        const sqlUnits = await sqliteService.getOperationalUnitsWithStats(tenantid);
        setSqliteOperationalUnits(sqlUnits);
        logger.info(`>>> [Governance] ${sqlUnits.length} Unidades carregadas via SQL.`);

        // Busca métricas do Dashboard se houver unidade selecionada
        if (selectedUnit) {
          const stats = await sqliteService.getDashboardStats(selectedUnit, inventory.currentCampaignId || undefined);
          setSqlDashboardStats(stats);
        } else {
          // Métricas globais se não houver unidade (Master view)
          const stats = await sqliteService.getDashboardStats(undefined, inventory.currentCampaignId || undefined);
          setSqlDashboardStats(stats);
        }
      }

      setRefreshVersion(prev => prev + 1);
    } catch (err) {
      logger.error('>>> [Governance] ERRO CRÍTICO no Refresh:', err);
    }
  }, [currentTenantid, currentUnitId, databaseMode, user, screen, dbInitialized, inventory.currentCampaignId, selectedUnit, sqliteStatus.loading, loadActiveCampaignUnits]);

  // Hook simplificado para garantir que configs de GPS estejam no inventory (usado por guards)
  useEffect(() => {
    if (!dbInitialized || sqliteStatus.loading || !sqliteService.getIsInitialized()) {
      return;
    }
    if (user?.tenantid) {
       fetchUnitConfigs(user.tenantid).then(configs => {
         setUnitConfigs(configs);
         setInventory(prev => ({ ...prev, unitConfigs: configs }));
       }).catch(err => {
         logger.error(">>> [App] Erro ao carregar UnitConfigs:", err);
         setModalConfig({
           isOpen: true,
           title: "Erro de Geocerca",
           message: err instanceof Error ? err.message : "Falha ao carregar configurações de unidade (GPS).",
           type: "error"
         });
       });
    }
  }, [user?.tenantid, databaseMode, dbInitialized, sqliteStatus.loading]);

  // Sincronização Reativa Obrigatória no Foco (Governança GBR)
  useEffect(() => {
    const criticalScreens = [
      AppScreen.MAIN_MENU, 
      AppScreen.WORK_CONTEXT_SELECTION, 
      AppScreen.CAMPAIGN_MANAGEMENT,
      // O contrato de trabalho mostra o chip CAMPANHA: ao voltar de GESTÃO DE
      // CAMPANHAS a releitura é obrigatória, senão o cartão fica preso no estado
      // anterior (campanha já ATIVA mas chip apagado).
      AppScreen.WORK_CONTEXT_SELECTION,
      AppScreen.DASHBOARD
    ];
    
    if (criticalScreens.includes(screen)) {
      logger.info(`>>> [Governance] Re-leitura obrigatória do banco ao focar: ${screen}`);
      refreshCampaigns();
    }
  }, [screen, refreshCampaigns]);

  // Monitoramento síncrono da transição de isolamento ao fim da carga em lote (Vantagem Capacitor SQLite)
  useEffect(() => {
    let lastImportingState = sqliteService.isImportingBatch || (typeof window !== 'undefined' && (window as unknown as { __isImportingBatch?: boolean }).__isImportingBatch);
    setIsImportingBatchState(!!lastImportingState);
    // Relógio da importação para o watchdog (ver intervalo abaixo).
    let importingSince: number | null = lastImportingState ? Date.now() : null;

    const interval = setInterval(async () => {
      let currentState = sqliteService.isImportingBatch || (typeof window !== 'undefined' && (window as unknown as { __isImportingBatch?: boolean }).__isImportingBatch);
      // WATCHDOG: uma exceção no import/pull deixava a flag presa e a Unidade
      // Operacional eternamente em "MODO IMPORTAÇÃO ATIVO" (0 entidades).
      // Sem conclusão em 10 minutos, liberta as leituras e registra o incidente.
      if (currentState) {
        if (importingSince === null) importingSince = Date.now();
        else if (Date.now() - importingSince > 10 * 60 * 1000) {
          logger.error('>>> [SRE] Importação sem conclusão há mais de 10 minutos. Liberando leituras (watchdog).');
          sqliteService.isImportingBatch = false;
          if (typeof window !== 'undefined') {
            (window as unknown as { __isImportingBatch?: boolean }).__isImportingBatch = false;
          }
          importingSince = null;
          currentState = false;
        }
      } else {
        importingSince = null;
      }
      setIsImportingBatchState(!!currentState);

      if (lastImportingState && !currentState) {
        logger.info(">>> [Re-calibração Mobile] Fim do isolamento detectado! Re-executando queries de contagem síncronas...");
        const tenantid = user?.tenantid || readSessionTenantId() || '';
        
        // Se for Mobile Nativo, força salvar para flush total
        const { Capacitor } = await import('@capacitor/core');
        if (Capacitor.isNativePlatform()) {
          try {
            await sqliteService.saveDatabase();
            logger.info(">>> [Re-calibração Mobile] Banco de dados salvo com sucesso.");
          } catch (e) {
            logger.error(">>> [Re-calibração Mobile] Erro ao salvar banco:", e);
          }
        }
        
        // Sincroniza os contadores
        try {
          const sqlUnits = await sqliteService.getOperationalUnitsWithStats(tenantid);
          setSqliteOperationalUnits(sqlUnits);
          logger.info(`>>> [Re-calibração Mobile] Contadores atualizados via SQL do disco: ${sqlUnits.length} filiais encontradas.`);
        } catch (e) {
          logger.error(">>> [Re-calibração Mobile] Erro ao refrescar unidades de contagem:", e);
        }
        
        setRefreshVersion(prev => prev + 1);
        await refreshCampaigns();
      }
      lastImportingState = !!currentState;
    }, 500);

    return () => clearInterval(interval);
  }, [user, refreshCampaigns]);

  // GBR v24.50 KARDEK: Route Guard de Inicialização Técnica
  useEffect(() => {
    const publicScreens = [
      AppScreen.LOGIN,
      AppScreen.REGISTER,
      AppScreen.ONBOARDING,
      AppScreen.WORK_CONTEXT_SELECTION,
      AppScreen.UNIT_CONFIGURATOR,
      AppScreen.CAMPAIGN_MANAGEMENT,
      AppScreen.MODULE_SELECTION,
      AppScreen.ASSET_CONTROL_HOME,
      AppScreen.DATABASE_MANAGER,
      AppScreen.LOAD_HISTORY,
      AppScreen.BIOMETRIC_REGISTRATION,
      AppScreen.STRESS_TEST,
      AppScreen.CHANGE_PASSWORD,
      AppScreen.TENANT_WORK_SELECTION,
      // CONTRATO DE TRABALHO (/contexto): é a tela onde a unidade é ESCOLHIDA,
      // portanto existe antes de existir `selectedUnit`. Sem esta exceção o
      // guard devolvia todo mundo para a Unidade Operacional logo após o login
      // (auditor nunca via o contrato) e o "trocar filial" (hub → /contexto)
      // era rebatido de volta para /unit.
      AppScreen.WORK_CONTEXT_SELECTION,
      // Gestão de acessos é administrativa e transversal: criar o auditor da
      // filial acontece ANTES de existir unidade selecionada. Sem esta exceção
      // o guard devolvia o dono para a Unidade Operacional e a tela nunca abria.
      AppScreen.USER_MANAGEMENT,
      // Telas de GOVERNAÇA abertas pelo PAINEL DE CONTROLE do hub: não leem
      // `selectedUnit` e já são protegidas por RBAC na renderização. Sem a
      // exceção o guard rebatia o clique em "Configurar QR Code" (e nos
      // demais) para a Unidade Operacional — a tela nunca abria.
      AppScreen.FIELD_CONFIGURATOR,
      AppScreen.QR_CODE_CONFIGURATOR,
      AppScreen.LICENSE_PROVISIONING,
      AppScreen.AUDIT_LOGS
    ];

    // A antiga UNIDADE OPERACIONAL (/unit) foi fundida no CONTRATO DE TRABALHO:
    // não há mais tela administrativa a proibir para o auditor — a filial dele
    // é escolhida em /contexto, entre as liberadas.
        // HUB ("Auditoria Inteligente", #/menu) exige CONTEXTO ATIVO — Fase 1 da
    // padronização do acesso. O hub era a única tela isenta da trava de unidade
    // e virava destino de qualquer atalho sem filial (URL directa, reentrada,
    // pós-troca de senha). Os PAINÉIS DE GOVERNAÇA abertos a partir do contrato
    // (`openPanel`) ficam isentos: não leem a unidade e já têm RBAC próprio.
    if (user && shouldReturnHubToWorkContext(screen, selectedUnit, !!menuPanelToOpen)) {
      logger.warn('>>> [RouteGuard] Hub sem contexto ativo: devolvendo ao contrato de trabalho.');
      setScreenParams(null);
      pushScreen(AppScreen.WORK_CONTEXT_SELECTION);
      return;
    }

    if (user && !publicScreens.includes(screen) && screen !== AppScreen.MAIN_MENU) {
      const campaignId = inventory.currentCampaignId;
      // Alinhado à regra de Soberania Admin, se a unidade física ou string literal existir e for compatível com a filial ativa,
      // o RouteGuard libere a navegação e suspenda o redirecionamento imperativo para o CONTRATO.
      const isConfigValid = !!selectedUnit;
      if (!isConfigValid) {
        logger.warn(`>>> [RouteGuard] Bloqueio técnico: Sem unidade (${selectedUnit}) ou campanha (${campaignId}) selecionada. Redirecionando para o CONTRATO DE TRABALHO.`);
        setScreenParams(null);
        setHistory([AppScreen.LOGIN, AppScreen.WORK_CONTEXT_SELECTION]);
      }
    }
  }, [screen, selectedUnit, inventory.currentCampaignId, user, databaseMode, setHistory, pushScreen, menuPanelToOpen]);

  // NÃO existe preenchimento automático do GPS dos ativos a partir da âncora da
  // unidade. `assets.latitude/longitude` (nuvem: gps_lat/gps_lng) só é gravado
  // na conferência do inventário: se estava vazio, continua vazio. Repartir a
  // âncora pela base inteira inventava coordenadas para ativos que nunca foram
  // lidos e ia parar à nuvem no envio seguinte.

  const currentUnitConfig = useMemo(() => {
    if (!selectedUnit || !inventory.unitConfigs) return null;
    const target = normalizeKey(selectedUnit);
    return inventory.unitConfigs.find(c => normalizeKey(c.unit_id || c.filial || '') === target) || null;
  }, [inventory.unitConfigs, selectedUnit]);

  /**
   * Envia as alterações locais e devolve QUANTAS chaves a Nuvem aceitou.
   * O número é a prova que o cartão usa para a caixa verde: este caminho sobe
   * linhas que a fila da nuvem não vê (edições desta sessão), por isso tem de
   * entrar na conta do mesmo envio.
   */
  const pushLocalChanges = useCallback(async (skipLoadingState = false): Promise<number> => {
    if (!skipLoadingState && isSyncing) return 0;
    if (databaseMode === DatabaseMode.INTERNAL) return 0;
    
    // GUARD: Check if online
    if (!navigator.onLine) {
      logger.info('Push ignorado: Dispositivo offline.');
      return 0;
    }
    
    const hasSupabase = !!(import.meta.env.VITE_SUPABASE_URL && import.meta.env.VITE_SUPABASE_ANON_KEY);
    if (!hasSupabase) return 0;

    const effectiveTenantid = user?.tenantid;

    const dirtyIds = Array.from(dirtyAssetsRef.current);
    if (dirtyIds.length === 0) return 0;

    const dirtyAssets = dirtyIds.map(id => inventoryRef.current.assets.find(a => String(a.id) === id)).filter(Boolean) as Asset[];

    if (dirtyAssets.length > 0) {
      if (!skipLoadingState) setIsSyncing(true);
      try {
        // Sincroniza os ativos e recebe os IDs processados com sucesso (Push).
        // A variante AndMark devolve o estado local ao da nuvem (_is_synced = 1).
        const syncedIds = await syncAssetsToCloudAndMark(dirtyAssets, effectiveTenantid);
        
        // Sincroniza a config também para garantir que o timestamp suba
        const configToSync = { ...inventoryRef.current };
        // @ts-expect-error - assets is removed for sync
        delete configToSync.assets;
        await syncConfigToCloud(configToSync as Omit<InventoryState, 'assets'>, effectiveTenantid);

        // Remove apenas os que foram sincronizados com sucesso (Resiliência)
        syncedIds.forEach(id => dirtyAssetsRef.current.delete(id));
        
        if (syncedIds.length === dirtyAssets.length) {
          setLastSyncTime(new Date().toISOString());
          setSyncError(null);
        } else {
          setSyncError(`Sincronização parcial: ${syncedIds.length}/${dirtyAssets.length} enviados.`);
        }

        // Log de Auditoria na Nuvem
        if (databaseMode === DatabaseMode.SUPABASE) {
          logAuditEvent({
            user_email: user?.email || 'unknown',
            action: 'SYNC_PUSH',
            details: `Sincronização de ${dirtyAssets.length} alterações locais para a nuvem.`,
            tenantid: user?.tenantid || readSessionTenantId() || ''
          });
        }
        return syncedIds.length;
      } catch (err) {
        // Bloqueio por cópias é política, não falha: o operador tem de ver o
        // número e a instrução de DIAGNÓSTICO DE CÓPIAS, não um "erro" genérico.
        setSyncError(
          err instanceof CloudPushPolicyError
            ? err.message
            : `Erro ao enviar alterações locais: ${descreverErroNuvem(err)}`
        );
        logger.error('Push error:', err);
        throw err;
      } finally {
        if (!skipLoadingState) setIsSyncing(false);
      }
    }
    return 0;
  }, [databaseMode, user?.tenantid, isSyncing, user?.email]);

  const toggleFieldMode = useCallback(() => {
    const next = !isFieldMode;
    setIsFieldMode(next);
    localStorage.setItem('app_field_mode', String(next));
    
    setModalConfig({
      isOpen: true,
      title: next ? 'Modo de Campo Ativado' : 'Modo de Campo Desativado',
      message: next 
        ? 'O Modo de Campo (Offline) foi ativado. O sistema priorizará o uso local e suspenderá tentativas automáticas de sincronização até que você retorne.' 
        : 'O Modo de Campo foi desativado. O sistema retomará a sincronização automática com a nuvem.',
      type: 'info'
    });
  }, [isFieldMode]);

  const syncFromCloud = useCallback(async (explicitTenantid?: string | string[], explicitMode?: DatabaseMode, explicitUnitId?: string, explicitForceFull?: boolean, avisarSemRede = true) => {
    if (isSyncing || isSyncingRef.current) return;
    isSyncingRef.current = true;

    // SELO DE REENTRÂNCIA: TODA a saída tem de o devolver. Antes, os `return`
    // antecipados (sistema blindado, modo interno, offline, login, sem sessão,
    // escopo sem filial) deixavam o selo em `true` para o resto da sessão: a
    // partir daí NENHUMA sincronização voltava a correr — e o ecrã podia ficar
    // em «SINCRONIZANDO BASE» sem nada estar a decorrer. `abortarSync` é a
    // única porta de saída antecipada.
    const abortarSync = (motivo: string) => {
      logger.info(motivo);
      isSyncingRef.current = false;
    };

    const mode = explicitMode || databaseMode;
    const isDbLocked = isSystemLocked();

    if (isDbLocked) {
      abortarSync('>>> [Sync] Sincronização abortada: O sistema está no modo de Blindagem Física (is_system_locked: true). Nenhuma sincronização na rede ocorrerá.');
      return;
    }
    
    // BLINDAGEM TOTAL: Se o modo for INTERNAL ou isInternalMode for true, não permite nenhuma chamada de rede
    if (mode === DatabaseMode.INTERNAL || isInternalMode) {
      abortarSync('>>> [Sync] Sincronização abortada: Modo INTERNO (Mobile Puro) ativo.');
      return;
    }

    // GUARD: Check if online
    if (!navigator.onLine) {
      abortarSync('Sincronização ignorada: Dispositivo offline.');
      return;
    }

    // GUARD: Check if on login screen (unless explicitTenantid is provided)
    if (screen === AppScreen.LOGIN && !explicitTenantid) {
      abortarSync('Sincronização ignorada: Usuário na tela de login.');
      return;
    }

    // GUARD: Check if user is logged in (unless explicitTenantid is provided, which happens during login/auth check)
    if (!user && !explicitTenantid) {
      abortarSync('Sincronização ignorada: Usuário não autenticado.');
      return;
    }
    
    const isGlobalAdmin = user?.email?.toLowerCase() === ADMIN_EMAIL.toLowerCase();
    const rawTenantid = explicitTenantid || user?.tenantid;
    
    // O tenantid agora segue estritamente o perfil do usuário ou o ID explícito fornecido
    const tenantid = Array.isArray(rawTenantid) ? rawTenantid : (rawTenantid ? [rawTenantid] : undefined);

    // BACKUP PARA MOBILE_SINGLE
    if (user && user.role === ('MOBILE_SINGLE' as unknown as UserRole)) {
      logger.info('>>> [Sync] Perfil MOBILE_SINGLE detectado. Iniciando backup automático em cloud...');
      setIsSyncing(true);
      try {
        const { backupService } = await import('./services/backupService');
        // `explicitTenantid` chega como string OU lista (perfil multi-filial):
        // sem normalizar, o caminho saía «photos/A,B/backups/...» e a política
        // do bucket (uma só pasta de tenant) negava o upload. Fica a primeira.
        const backupTenant = firstTenantid(explicitTenantid || user.tenantid);
        const res = await backupService.performMobileSingleBackup(user.id || user.email, backupTenant);
        if (res.success) {
          setLastSyncTime(new Date().toISOString());
          setSyncError(null);
          setRecoverySource('CLOUD');
          setShowRecoveryToast(true);
          setTimeout(() => setShowRecoveryToast(false), 5000);
        } else {
          setSyncError(res.error || 'Falha no backup cloud');
        }
      } catch (backupErr) {
        logger.error('[Sync] Falha crítica ao executar backup do Mobile Single:', backupErr);
        setSyncError(String(backupErr));
      } finally {
        setIsSyncing(false);
      }
      // Esta saída também é antecipada: sem devolver o selo, o perfil
      // MOBILE_SINGLE ficava sem nenhuma sincronização no resto da sessão.
      isSyncingRef.current = false;
      return;
    }
    
    logger.info(`>>> [Sync] Iniciando pull da nuvem. isGlobalAdmin: ${isGlobalAdmin}, rawTenantid: ${JSON.stringify(rawTenantid)}, effectiveTenantid: ${tenantid || 'Global'}`);

    // NUNCA descer o contrato inteiro num pull automático. Sem filial pedida,
    // sem filial no perfil e sem última escolha válida, o pull fica BLOCKED e a
    // filial é escolhida no CONTRATO DE TRABALHO — antes, o login/sessão
    // restaurada chamava isto com a filial indefinida e baixava as 12.636
    // linhas do contrato (congelava o ecrã e deixava a base local a «ter» o
    // contrato, o estado que fechava o CONTRATO DE TRABALHO). Só a acção
    // explícita do dono («Sincronizar tudo») pode pedir o contrato inteiro.
    const escopoPull = resolveSyncPullScope({
      tenantid: rawTenantid,
      explicitUnitId,
      explicitForceFull,
      filialDoPerfil: user?.filial,
      lastCtx: readLastWorkContext()
    });
    if (escopoPull.type === 'blocked') {
      abortarSync('>>> [Sync] Contrato sem filial resolvida: o contrato inteiro NÃO é baixado. A filial é escolhida no CONTRATO DE TRABALHO.');
      return;
    }
    const unitDoPull = escopoPull.type === 'unit' ? escopoPull.unit : explicitUnitId;

    setIsSyncing(true);
    setIsCloudUpdatePending(false); // Reset pending flag immediately
    setSyncIniciadoEm(Date.now());
    setSyncAtivosBaixados(0);
    zerarAceitesDoEnvio();
    setSyncEtapa('A preparar a sincronização…');
    try {
      // 1. REGRA DE OURO: SINCRONISMO DE SAÍDA PRIMEIRO (AUDITOR -> SERVIDOR)
      // Tentamos enviar as alterações locais, mas não bloqueamos o pull se falhar
      // Isso resolve casos de RLS ou conflitos que impedem o push mas permitem o pull
      let aceitesNoPush = 0;
      try {
        setSyncEtapa('A enviar as alterações deste aparelho…');
        // O envio e a fila de fotos falam com a nuvem e com o nativo: sem tecto,
        // um pedido pendurado prendia o ecrã «SINCRONIZANDO BASE» antes de o
        // pull sequer começar. Esgotado o tempo, o pull segue — é ele que
        // interessa ao operador.
        // As chaves aceites aqui entram na conta do envio: sem elas, um envio
        // que só subiu por este caminho ficava sem prova nenhuma.
        aceitesNoPush = await comTecto(pushLocalChanges(true), 60_000, 'envio das alterações locais');
        // FILA REAL (v3.1.1): o `pushLocalChanges` só envia os ativos editados
        // NESTA sessão (`dirtyAssetsRef`). Os pendentes que vieram da carga da
        // planilha, de outro arranque ou de uma conferência antiga ficavam fora
        // do botão «Enviar» do cartão — ele recomeçava o pull e não drenava
        // nada, e o selo «N por enviar» nunca descia. `processDataSyncQueue`
        // percorre o Dexie com os MESMOS portões do ciclo de fundo (Base
        // Oficial, blindagem, sessão, selo de geração e recuo da outbox).
        setSyncEtapa('A drenar a fila de ativos pendentes…');
        const filaDeAtivos = await comTecto(
          processDataSyncQueue(),
          120_000,
          'fila de ativos pendentes'
        );
        if (filaDeAtivos.error) {
          logger.warn(`>>> [Sync] Fila de ativos pendentes: ${filaDeAtivos.error}`);
        } else if (filaDeAtivos.processedCount > 0) {
          logger.info(`>>> [Sync] Fila de ativos pendentes: ${filaDeAtivos.processedCount} enviado(s) neste ciclo.`);
        }
        // `processedCount` só conta as chaves que a Nuvem aceitou: a soma com
        // as do push é a prova que o cartão usa para a caixa verde. A conta
        // vive em `aceitesDoEnvio` para o ciclo de fundo usar a mesma estrada.
        registarAceitesDoEnvio(aceitesNoPush, filaDeAtivos);
        await comTecto(processSyncQueue(), 60_000, 'fila de sincronização');
      } catch (pushErr) {
        logger.warn('[Sync] Falha ao enviar alterações locais antes do pull. Continuando pull para restaurar integridade...', pushErr);
      }
      
      const pendingItems = await comTecto(getPendingSyncItems(), 15_000, 'fila de fotos').catch(() => []);
      setPendingPhotosCount(pendingItems.length);

      // 2. SINCRONISMO DE ENTRADA (SERVIDOR -> AUDITOR)
      // Passamos o tenantid e o unitid se fornecido
      // ETAPA 5b (FLUXO_ACESSO_INICIAL): delta sync — quando existe checkpoint
      // do [tenant|filial] E a base local já tem dados, baixa apenas o delta
      // (updated_at > checkpoint). "Sincronizar tudo" (explicitForceFull)
      // limpa o checkpoint e refaz o pull completo. Muro SRE: o checkpoint é
      // sempre chaveado por [tenant|filial], nunca global.
      const firstTenant = Array.isArray(tenantid) ? tenantid[0] : tenantid;
      const ckKey = syncCheckpointKey(firstTenant, unitDoPull);
      if (explicitForceFull) clearSyncCheckpoint(ckKey);
      const inMemoryCount = inventoryRef.current?.assets?.length ?? 0;
      const hasLocalData = hasLocalBaseData(inMemoryCount);
      // ETAPA 5b (fix do timing): se a persistência diz que há dados mas a base
      // ainda não carregou em memória (auto-aplicar antes do boot terminar o
      // loadInventory), aguarda o boot (máx 12s) — a decisão delta/full passa
      // a operar sobre a base REAL, sem refazer pull completo por corrida.
      if (hasLocalData && inMemoryCount === 0 && baseLoadReadyRef.current) {
        logger.info(`>>> [Sync] Base ainda carregando no boot. Aguardando loadInventory para decidir delta (Etapa 5b fix).`);
        await Promise.race([
          baseLoadReadyRef.current,
          new Promise<void>(r => setTimeout(r, 12000))
        ]);
      }
      // ANTI-LOOP DE SYNC_PULL: dedup centralizado no próprio sync — cobre TODOS
      // os entry points (processSession, onLogin, CloudUpdatePending, auto-aplicar)
      // que pedem o MESMO [tenant|filial] já puxado nesta sessão. Antes, só o Boot
      // Loader marcava o pull; cada caller gravava um SYNC_PULL novo no audit_logs
      // (97 eventos / 713.431 ativos num dia de testes). "Sincronizar tudo"
      // (explicitForceFull) ignora o dedup de propósito.
      const settledCount = inventoryRef.current?.assets?.length ?? 0;
      const settledHasData = hasLocalBaseData(settledCount);
      if (!explicitForceFull && shouldSkipPull(wasPullCompleted(firstTenant, unitDoPull), settledHasData)) {
        logger.info(`>>> [Sync] Pull de ${ckKey} já concluído nesta sessão. Pulando sincronização duplicada (anti-loop SYNC_PULL).`);
        return;
      }
      // O checkpoint do CONTRATO (`TENANT|`) também serve de piso para a filial:
      // foi o pull do Boot Loader que cobriu todas as filiais dela. Sem esta
      // tolerância, o boot de contrato gravava `TENANT|`, o sync procurava
      // `TENANT|FILIAL` e não achava — caía em pull completo e a base inteira
      // descia outra vez.
      const { since, incremental } = resolveDeltaMode(
        hasLocalData ? readCheckpointForDelta(firstTenant, unitDoPull) : null,
        !!explicitForceFull
      );
      if (incremental) {
        logger.info(`>>> [Sync] Delta ativo para ${ckKey} (checkpoint ${String(since)}). Baixando apenas o que mudou desde o último pull (Etapa 5b).`);
      }
      setSyncEtapa(`A ler a nuvem${unitDoPull ? ` (filial ${unitDoPull})` : ''}…`);
      const cloudData = await fetchFullInventory(
        tenantid,
        unitDoPull,
        baixados => setSyncAtivosBaixados(baixados),
        undefined,
        { since, trackCheckpoint: true }
      );
      setSyncEtapa('A gravar a base no aparelho…');
      const syncTimestamp = new Date().toISOString();

      logger.info(`>>> [Sync] Dados recebidos da nuvem: ${cloudData?.assets?.length || 0} ativos.`);

      // A PENDÊNCIA VEM DO DISCO, NÃO DA CÓPIA EM MEMÓRIA. O envio marca
      // `_is_synced = 1` no Dexie e só depois o estado acompanha; um pull que
      // corresse nesse intervalo confiava na cópia antiga, repunha
      // `_is_synced = 0` e a caixa amarela voltava com os ativos que a nuvem já
      // aceitou. `null` (falha de leitura) mantém o comportamento antigo.
      const chavesPendentesNoDisco = await sqliteService.lerChavesPendentes();

      if (cloudData) {
        // Auditoria única por sync — capturada dentro do updater (para casar com
        // o caminho incremental/full real) e gravada FORA dele, uma única vez.
        // logAuditEvent dentro de setInventory(prev => …) é side-effect em updater
        // (anti-padrão React): podia gravar o SYNC_PULL 2× por sync. E pull que
        // não traz ativos (0) não gera evento — no-op não polui o histórico.
        let syncAuditDetails: string | null = null;
        setInventory(prev => {
          // Se a config da nuvem não trouxer a lista de empresas, extraímos dos ativos
          const cloudCompanies = cloudData.config.companies || [];
          // Ativo que veio da nuvem ESTÁ na nuvem: chega marcado como sincronizado.
          // Sem isto, tudo o que é descarregado ficava "PENDENTE NUVEM" para
          // sempre — o upsert só envia colunas do schema remoto, nunca `_is_synced`.
          const cloudAssets: Asset[] = (cloudData.assets || []).map(a => ({ ...a, _is_synced: 1 }));
          // Os merges abaixo decidem a pendência por esta cópia: linha que o
          // disco já não tem por enviar entra como sincronizada e não é
          // reescrita com `_is_synced = 0`.
          const estadoParaMerge = estadoComPendenciaDoDisco(prev.assets, chavesPendentesNoDisco);
          
          // SEGURANÇA + ISOLAMENTO SRE: Se a nuvem retornou 0 ativos mas temos
          // dados locais, mantemos a base local SOMENTE se ela pertencer ao
          // tenant do usuário logado (protege contra perda por falha de rede).
          // Se a base local pertencer a OUTRO tenant (ex.: cache de sessão
          // anterior do CICOPAL), ela é descartada — jamais exibimos dados de
          // um contrato para outro (regra de isolamento por tenantid).
          if (cloudAssets.length === 0 && prev.assets.length > 0 && !isGlobalAdmin) {
            const userTenant = String((user?.tenantid || readSessionTenantId() || '').trim()).toUpperCase();
            const leaksForeignTenant = prev.assets.some(a => {
              const t = String((a as Record<string, unknown>).tenantid || '').trim().toUpperCase();
              return !userTenant || (t && t !== userTenant);
            });
            if (!leaksForeignTenant) {
              logger.warn('[Sync] Nuvem retornou 0 ativos para este tenantid. Mantendo base local do MESMO tenant para evitar perda de dados.');
              return prev;
            }
            logger.warn('>>> [SRE ISOLAMENTO] Base local pertence a outro tenantid. Descartando dados locais para preservar isolamento entre contratos.');
            return {
              ...prev,
              assets: [],
              companies: [],
              status: DatabaseStatus.EMPTY
            };
          }

          // ETAPA 5b (FLUXO_ACESSO_INICIAL): pull INCREMENTAL (delta) — os ativos
          // recebidos da nuvem são apenas os atualizados desde o checkpoint;
          // UPSERT no inventário local (nunca substituir a base pelo delta).
          // As alterações locais pendentes continuam prevalecendo sobre a nuvem.
          // Guarda defensiva: delta só faz sentido sobre uma base REAL em memória
          // (prev.assets > 0). Se a base seguir vazia apesar do checkpoint (caso
          // raro: base limpa com flag/checkpoint obsoletos), cai no merge completo
          // abaixo — substituição é segura, jamais perde dados de outro contrato.
          if (incremental && prev.assets.length > 0) {
            // O merge do delta é uma regra só (`mergeDeltaPull`): devolve o
            // estado remontado E as linhas cuja decisão local venceu a da
            // nuvem — as únicas que precisam de voltar ao disco, porque o
            // download já gravou o resto (`fetchFullInventory`).
            const { assets: mergedAssets, decisaoLocal } = mergeDeltaPull({
              prevAssets: estadoParaMerge,
              cloudAssets,
              // Um toque desta sessão que o disco já marcou como sincronizado
              // não volta a vencer a nuvem no merge (ver `utils/pendenciaDoDisco`).
              dirtyIds: idsPendentesNoDisco(dirtyAssetsRef.current, chavesPendentesNoDisco)
            });
            const extractedCompanies = Array.from(new Set(mergedAssets.map(a => (a.filial || '').trim().toUpperCase()))).filter(Boolean);
            const finalCompanies = cloudCompanies.length > 0 ? cloudCompanies : extractedCompanies;
            const newState: InventoryState = {
              ...prev,
              assets: mergedAssets.length > 0 ? mergedAssets : prev.assets,
              companies: finalCompanies.length > 0 ? finalCompanies : prev.companies,
              status: mergedAssets.length > 0 ? DatabaseStatus.LOADED : prev.status,
              lastUpdated: syncTimestamp
            };
            saveInventory(newState, undefined, false, true).catch(e => logger.error('Erro ao salvar inventário sincronizado:', e));
            // O pull só lê: as linhas do delta têm de ser gravadas aqui, com o
            // selo do download. Sem isto o checkpoint avançava e elas não
            // voltavam nunca (o delta seguinte já as considerava vistas).
            if (cloudAssets.length > 0) {
              sqliteService.persistAssetsBatch(cloudAssets as unknown as Record<string, unknown>[])
                .catch(e => logger.error('Erro ao gravar o delta do pull:', e));
            }
            // A decisão local precisa de uma escrita própria (é um punhado de
            // linhas), por cima das que acabaram de ser gravadas.
            if (decisaoLocal.length > 0) {
              sqliteService.persistAssetsBatch(decisaoLocal as unknown as Record<string, unknown>[])
                .catch(e => logger.error('Erro ao regravar a decisão local do delta:', e));
            }
            if (cloudAssets.length > 0) {
              syncAuditDetails = `Sincronização incremental de ${cloudAssets.length} ativos da nuvem para o local (delta).`;
            }
            return newState;
          }

          // MERGE: Preserva alterações locais que ainda não foram sincronizadas
          // Etiqueta honesta: o ativo desceu da nuvem, mas se existe localmente
          // com _is_synced = 0 há alteração deste aparelho que ainda não subiu —
          // nesse caso continua a valer "PENDENTE NUVEM".
          const localById = new Map(estadoParaMerge.map(a => [String(a.id), a]));
          // Linhas cuja decisão local (GPS mais recente, pendência, edição não
          // enviada) vencem a linha da nuvem: são as únicas que precisam de
          // voltar ao disco depois do merge. O resto já foi gravado pelo
          // download — reescrever os 12.636 × 3 espelhos outra vez era o custo
          // do pull que este item mede.
          const decisaoLocal: Asset[] = [];
          const mergedAssets = cloudAssets.map(cloudAsset => {
            const local = localById.get(String(cloudAsset.id));
            // O pull não apaga a pendência local — nem a data do toque que a
            // originou, que é o que o selo mostra como idade, nem o carimbo da
            // falha de envio, que é o que o cartão mostra como motivo. Pendentes
            // anteriores a `_lastUpdated` ficam sem data (o selo omite a idade)
            // em vez de receberem «agora» a cada descarga, que reiniciava a
            // contagem; o carimbo só sobrevive quando já existia.
            // EXCLUSÃO VENCE: com a linha apagada na nuvem não se preserva a
            // pendência — preservá-la reactivava o registo no estado e o envio
            // seguinte tentava subir a cópia de um ativo apagado, em ciclo.
            // GPS: a linha da nuvem pode trazer um ponto mais antigo do que a
            // leitura de campo deste aparelho (envio anterior, outro aparelho).
            // O ponto local mais recente repõe-se por cima, nas duas grafias.
            const { registo: merged, decisaoLocal: precisaDeRegravar } = mesclarLinhaDoPull(cloudAsset, local);
            if (precisaDeRegravar) decisaoLocal.push(merged);
            return merged;
          });
          const dirtyIds = idsPendentesNoDisco(dirtyAssetsRef.current, chavesPendentesNoDisco);
          
          if (dirtyIds.length > 0) {
            logger.info(`>>> [Sync] Mesclando ${dirtyIds.length} alterações locais pendentes no pull da nuvem.`);
            dirtyIds.forEach(id => {
              const localDirty = estadoParaMerge.find(a => String(a.id) === id);
              if (localDirty) {
                const index = mergedAssets.findIndex(a => String(a.id) === id);
                if (index !== -1) {
                  const cloudAsset = mergedAssets[index];
                  // EXCLUSÃO VENCE A EDIÇÃO PENDENTE: a cópia local é reaplicada
                  // por cima da nuvem para não perder alterações por subir — mas
                  // um aparelho que ficou com `_is_deleted = 0` (offline durante
                  // a exclusão, ou `delete` que falhou antes) desfazia a
                  // exclusão em TODOS os aparelhos no ciclo seguinte. A exclusão
                  // é do registo inteiro: quando a nuvem diz «apagado», a cópia
                  // local perde e a pendência é largada.
                  const decisao = mesclarComExclusao(cloudAsset, localDirty);
                  if (decisao.exclusaoVenceu) {
                    logger.warn(`>>> [Sync] Exclusão da nuvem vence a edição local pendente do ativo ${cloudAsset.etiqueta || id}.`);
                    logAuditEvent({
                      user_email: user?.email || 'system',
                      action: 'SYNC_DELETE_WINS',
                      record_id: String(id),
                      table_name: 'assets',
                      old_data: cloudAsset,
                      new_data: localDirty,
                      details: `Exclusão na nuvem prevalece sobre a alteração local pendente do ativo ${cloudAsset.etiqueta || id}: a cópia local foi descartada e o registo fica excluído.`,
                      tenantid: user?.tenantid || readSessionTenantId() || ''
                    });
                    dirtyAssetsRef.current.delete(id);
                    mergedAssets[index] = decisao.registo;
                    // Exclusão vence: a linha da nuvem já é a que fica gravada.
                    return;
                  }

                  // CONFLITO POR CAMPO (item 24b): a conferência e o ponto de
                  // GPS decidem-se por tempo, para o trabalho de dois auditores
                  // no mesmo ativo não se atropelar; o resto dos campos é deste
                  // aparelho. Antes, a cópia local pendente entrava inteira e a
                  // conferência feita por outro auditor desaparecia com ela
                  // (ver `utils/mergePorCampo`).
                  const porCampo = mesclarConflitoPorCampo(
                    cloudAsset as unknown as Record<string, unknown>,
                    localDirty as unknown as Record<string, unknown>
                  );

                  if (porCampo.conflitos.length > 0) {
                    logger.warn(`>>> [Sync] Conflito por campo no ativo ${localDirty.etiqueta || id}: ${porCampo.conflitos.join(', ')}.`);
                    logAuditEvent({
                      user_email: user?.email || 'system',
                      action: 'SYNC_CONFLICT',
                      record_id: String(id),
                      table_name: 'assets',
                      old_data: cloudAsset,
                      new_data: localDirty,
                      details: `Conflito de sincronização (${porCampo.conflitos.join(', ')}): a conferência e o ponto ficam com a leitura mais recente — a da nuvem por ${cloudAsset._auditor || 'outro auditor'} em ${cloudAsset._dataLeitura || 'sem data'}, ou a deste aparelho — e os restantes campos ficam com a alteração local pendente do ativo ${localDirty.etiqueta || id}.`,
                      tenantid: user?.tenantid || readSessionTenantId() || ''
                    });
                  }

                  mergedAssets[index] = porCampo.registo as unknown as Asset;
                  decisaoLocal.push(porCampo.registo as unknown as Asset);
                } else {
                  mergedAssets.push(localDirty);
                }
              }
            });
          }

          const extractedCompanies = Array.from(new Set(mergedAssets.map(a => (a.filial || '').trim().toUpperCase()))).filter(Boolean);
          const finalCompanies = cloudCompanies.length > 0 ? cloudCompanies : extractedCompanies;

          const newState: InventoryState = {
            ...prev,
            ...cloudData.config,
            assets: mergedAssets.length > 0 ? mergedAssets : prev.assets,
            companies: finalCompanies.length > 0 ? finalCompanies : prev.companies,
            status: (mergedAssets.length > 0 || prev.assets.length > 0) ? DatabaseStatus.LOADED : DatabaseStatus.EMPTY,
            lastUpdated: syncTimestamp
          };
          saveInventory(newState, undefined, false, true)
            .then(() => {
              if (!incremental) {
                autoRegisterPerfBaseline('pull.full', Array.isArray(firstTenant) ? firstTenant[0] : firstTenant);
              }
            })
            .catch(e => logger.error('Erro ao salvar inventário sincronizado:', e));
          // O pull só lê: a base que desceu grava-se aqui, uma vez, com o selo
          // que `mapCloudAssetRow` não produz (`_is_synced: 1`).
          if (cloudAssets.length > 0) {
            sqliteService.persistAssetsBatch(cloudAssets as unknown as Record<string, unknown>[])
              .catch(e => logger.error('Erro ao gravar a base do pull:', e));
          }
          // Uma escrita só, e só das linhas com decisão local.
          if (decisaoLocal.length > 0) {
            sqliteService.persistAssetsBatch(decisaoLocal as unknown as Record<string, unknown>[])
              .catch(e => logger.error('Erro ao regravar a decisão local do pull:', e));
          }
          if (cloudAssets.length > 0) {
            syncAuditDetails = `Sincronização de ${cloudAssets.length} ativos da nuvem para o local.`;
          }

          return newState;
        });
        // Grava o SYNC_PULL UMA única vez (fora do updater) e marca o dedup para
        // os próximos callers da sessão pularem — fecha o ciclo do anti-loop.
        if (syncAuditDetails && mode === DatabaseMode.SUPABASE) {
          logAuditEvent({
            user_email: user?.email || 'unknown',
            action: 'SYNC_PULL',
            details: syncAuditDetails,
            tenantid: user?.tenantid || readSessionTenantId() || ''
          });
        }
        markPullCompleted(firstTenant, unitDoPull);
        setLastSyncTime(syncTimestamp);
        setSyncError(null);
        if (cloudData.assets && cloudData.assets.length > 0) {
          setRecoverySource('CLOUD');
          setShowRecoveryToast(true);
          setTimeout(() => setShowRecoveryToast(false), 5000);
        }
      } else {
        // Mesmo se não houver dados, atualizamos o lastSyncTime para evitar loops de auto-sync
        const syncTimestamp = new Date().toISOString();
        setInventory(prev => ({ ...prev, lastUpdated: syncTimestamp }));
        setLastSyncTime(syncTimestamp);
        setSyncError(null);
        if (!explicitTenantid) { // Só mostra modal se não for o sync automático do login
          setModalConfig({
            isOpen: true,
            title: 'Sincronização Concluída',
            message: 'A sincronização foi finalizada, mas nenhum dado foi encontrado na nuvem para este modo.',
            type: 'info'
          });
        }
      }
    } catch (error) {
      // SESSÃO EXPIRADA: a descida pára aqui, o ecrã de sincronização fecha no
      // `finally` e abre-se o formulário de e-mail e senha. Nada da base do
      // aparelho é apagado. Antes, este 42501 caía no ramo genérico: ficava o
      // ecrã «SINCRONIZANDO BASE» e «permission denied» sem saída à vista.
      if (error instanceof SessaoNuvemAusenteError) {
        logger.warn(`>>> [Sync] ${error.message}`);
        setSyncError(MENSAGEM_SESSAO_EXPIRADA_DESCIDA);
        setSessaoNuvemAusente(true);
        setEntradaNaNuvemExpirada(true);
        setEntradaNaNuvemAberta(true);
        return;
      }
      // TECTO ESGOTADO: a nuvem não respondeu no tempo previsto. Não é uma
      // falha de dados e NÃO se troca de modo por isto: a base que está no
      // aparelho mantém-se intacta e o operador pode tentar de novo.
      if (error instanceof TempoEsgotadoError) {
        logger.error(`>>> [Sync] ${error.message}. Base local preservada; nada foi apagado.`);
        setSyncError('A nuvem não respondeu a tempo. A base local mantém-se — toque em SINCRONIZAR para tentar novamente.');
        // Envio automático (login, contrato, filial): a falha fica no selo e no
        // cartão de pendentes, sem tapar o trabalho com uma janela. Só um envio
        // pedido pelo operador mostra a janela.
        if (avisarSemRede) {
          setModalConfig({
            isOpen: true,
            title: 'Sincronização sem resposta',
            message: 'A nuvem não respondeu dentro do tempo previsto. Nada foi apagado: a base que já está no aparelho continua disponível. Verifique a ligação e toque em SINCRONIZAR para tentar novamente.',
            type: 'warning'
          });
        }
        return;
      }
      const motivo = descreverErroNuvem(error);
      logger.error(`>>> [Sync] Erro ao sincronizar da nuvem: ${motivo}`, error);
      const isSuspendedNetwork = pareceFalhaDeCanal(error);

      // FALHA DE CANAL NÃO TROCA DE MODO.
      //
      // Antes, qualquer falha de rede com o modo na Base Oficial gravava
      // `INTERNAL` e mudava a app para Base Local. O operador via «MODO NUVEM
      // SUPABASE», o ecrã «SINCRONIZANDO BASE» e, no arranque seguinte, o cartão
      // outra vez em «N ativos guardados aqui» — a app saía sozinha da Base
      // Oficial e, em Base Local, o «Sincronizar agora» recusa sempre: nada era
      // enviado. A base do aparelho não perde nada por continuar na Base
      // Oficial, por isso o modo fica e o envio diz o que aconteceu.
      if (isSuspendedNetwork) {
        logger.warn('>>> [Sync] Falha de canal: o modo de base mantém-se e a base do aparelho fica intacta.');
        setSyncError(
          `A nuvem não respondeu (${motivo}). O modo atual mantém-se — toque em Enviar para repetir.`
        );
        if (avisarSemRede) {
          setModalConfig({
            isOpen: true,
            title: 'Nuvem sem resposta',
            message: `A ligação à Base Oficial falhou. Nada foi apagado e o modo de base NÃO mudou: o aparelho continua na Base Oficial e pode repetir o envio quando o sinal voltar.\n\nMotivo: ${motivo}`,
            type: 'warning'
          });
        }
      } else {
        // A recusa da nuvem (42501, tabela ausente, política de RLS) não é
        // falha de rede: mostrar o código e o motivo reais.
        setSyncError(`Falha ao baixar a base da nuvem: ${motivo}. A base do aparelho mantém-se.`);
        if (avisarSemRede) {
          setModalConfig({
            isOpen: true,
            title: 'A nuvem recusou a base',
            message: `A nuvem não entregou a base do inventário. Nada foi apagado: a base que já está no aparelho mantém-se.\n\nMotivo: ${motivo}`,
            type: 'error'
          });
        }
      }
    } finally {
      isSyncingRef.current = false;
      setIsSyncing(false);
      setSyncIniciadoEm(null);
      setSyncEtapa('');
    }
  }, [databaseMode, screen, isSyncing, pushLocalChanges, user, setSessaoNuvemAusente]);

  // VIGIA DO ECRÃ DE SINCRONIZAÇÃO — a última linha de defesa.
  // Os passos que falam com a nuvem têm tecto de tempo (`comTecto`), mas o
  // overlay não pode depender de cada um deles: se algo ficar pendurado, o
  // operador fica com o ecrã tapado e sem saber porquê. Ao fim de 3 minutos o
  // ecrã liberta-se, diz o que aconteceu e a base local fica como está.
  useEffect(() => {
    if (!isSyncing) return;
    const VIGIA_MS = 3 * 60_000;
    const vigia = setTimeout(() => {
      logger.warn('>>> [Sync] Vigia: 3 minutos com o ecrã de sincronização aberto. Liberando o ecrã; a base local mantém-se.');
      isSyncingRef.current = false;
      setIsSyncing(false);
      setSyncIniciadoEm(null);
      setSyncEtapa('');
      setSyncError('A sincronização excedeu 3 minutos e foi interrompida. A base local mantém-se.');
      setModalConfig({
        isOpen: true,
        title: 'Sincronização interrompida',
        message: 'A sincronização demorou mais de 3 minutos e foi interrompida para devolver o controlo. Nada foi apagado: a base que já está no aparelho continua disponível. Verifique a ligação e tente SINCRONIZAR novamente.',
        type: 'warning'
      });
    }, VIGIA_MS);
    return () => clearTimeout(vigia);
  }, [isSyncing]);

  // RELÓGIO DO ECRÃ DE SINCRONIZAÇÃO — o operador vê o tempo a passar e o
  // passo em que o sync está. Sem isto, «BAIXANDO DADOS DA NUVEM» era
  // indistinguível de um ecrã parado.
  useEffect(() => {
    if (!isSyncing || !syncIniciadoEm) {
      setSyncDecorridoS(0);
      return;
    }
    const decorrido = () => Math.max(0, Math.floor((Date.now() - syncIniciadoEm) / 1000));
    setSyncDecorridoS(decorrido());
    const tique = setInterval(() => setSyncDecorridoS(decorrido()), 1000);
    return () => clearInterval(tique);
  }, [isSyncing, syncIniciadoEm]);

  // SAÍDA À MÃO DO ECRÃ DE SINCRONIZAÇÃO — a rede pode ser pior do que
  // qualquer tecto prevê. Ao fim de alguns segundos o operador tem um botão
  // real: a descarga é adiada, NADA é apagado e o Inventário abre com a base
  // que já está gravada no aparelho. O pull que ficou a correr continua e, se
  // chegar ao fim, os dados entram na mesma.
  const handleContinuarSemNuvem = useCallback(() => {
    logger.warn('>>> [Sync] Operador escolheu continuar com a base do aparelho com o ecrã de sincronização aberto.');
    isSyncingRef.current = false;
    setIsSyncing(false);
    setSyncIniciadoEm(null);
    setSyncEtapa('');
    setSyncError('Descarga da nuvem adiada. A base do aparelho mantém-se.');
    setModalConfig({
      isOpen: true,
      title: 'A continuar com a base do aparelho',
      message: 'Nada foi apagado. A descarga da nuvem foi adiada e o Inventário abre com a base que já está gravada neste aparelho. Quando a ligação estiver melhor, toque em SINCRONIZAR para voltar a tentar.',
      type: 'warning'
    });
  }, []);

  // Contrato ativo dos canais de tempo real: só muda quando muda o contrato,
  // para o canal não ser desligado e religado a cada sincronização.
  const realtimeTenantId = user?.tenantid || '';

  // `pushScreen` não é estável (depende de databaseMode/selectedUnit): o efeito
  // realtime usa a versão atual por ref, senão mudar de unidade reabria o canal.
  const realtimePushScreenRef = useRef(pushScreen);
  useEffect(() => {
    realtimePushScreenRef.current = pushScreen;
  }, [pushScreen]);

  // Real-time Cloud Sync Listener
  useEffect(() => {
    // Só ativamos os listeners se houver contrato e em modo nuvem
    if (!realtimeTenantId || databaseMode === DatabaseMode.INTERNAL) return;

    // Update pending photos count
    const updatePendingCount = async () => {
      const items = await getPendingSyncItems();
      setPendingPhotosCount(items.length);
    };

    updatePendingCount();

    // Listen for sync events
    const handlePhotoSynced = (e: Event) => {
      const customEvent = e as CustomEvent<{ assetId: string; photoUrl: string }>;
      const { assetId, photoUrl } = customEvent.detail;
      // Update local state with the real cloud URL
      setInventory(prev => {
        const assets = prev.assets.map(a =>
          String(a.id) === String(assetId) ? { ...a, _photoUrl: photoUrl } : a
        );
        // ESCRITA SÓ DA LINHA DA FOTO: `saveInventory(newState)` sem lista
        // regrava a base inteira por cada foto sincronizada. Só o ativo cuja
        // `_photoUrl` mudou volta ao disco — o mesmo caminho do pull, da
        // reconciliação e do evento do canal (`skipSqlAssetsInsert` +
        // `persistAssetsBatch`), sem reenvio à nuvem. Foto repetida ou ativo
        // inexistente não gravam nada.
        const alteradas = linhasQueMudaram(prev.assets, assets, [assetId]);
        if (alteradas.length === 0) return prev;
        const newState = { ...prev, assets };
        // Persist localmente para substituir o blob URL pela URL da nuvem no storage
        saveInventory(newState, undefined, false, true)
          .catch(err => logger.error('[Sync] Erro ao persistir expurgo de foto:', err));
        sqliteService.persistAssetsBatch(alteradas as unknown as Record<string, unknown>[])
          .catch(err => logger.error('[Sync] Erro ao regravar a linha da foto sincronizada:', err));
        return newState;
      });
      updatePendingCount();
    };

    window.addEventListener('gbr_photo_synced', handlePhotoSynced);
    
    // Expose map opener for Dashboard
    (window as unknown as { onOpenMap: () => void }).onOpenMap = () => realtimePushScreenRef.current(AppScreen.ASSET_MAP);

    // Check periodically
    const interval = setInterval(updatePendingCount, 10000);

    // A config do contrato vive em config_<TENANT>; global_config fica como reserva.
    const subscription = subscribeToInventoryChanges((payload) => {
      // BLINDAGEM: com o «Pronto para Campo» ligado (mesmo depois de o app já
      // estar aberto), nenhum aviso de carga alheia entra na base de campo.
      if (isSystemLocked()) return;
      // O evento traz só a política do contrato; as listas de dados nunca vêm
      // por aqui. Passa na mesma pela regra única: quem receber este objeto não
      // pode ficar com `companies`/`assets` indefinidos — o que falta cai na base.
      const newConfig = { ...payload, ...listasDoEstado(payload, inventoryRef.current) };
      if (newConfig && newConfig.lastUpdated) {
        const cloudTime = new Date(newConfig.lastUpdated).getTime();
        // Referência sempre atual (o efeito já não depende de inventory.lastUpdated,
        // senão o canal era desligado/religado a cada sincronização).
        const localTime = inventoryRef.current.lastUpdated
          ? new Date(inventoryRef.current.lastUpdated).getTime()
          : 0;

        // Se o tempo na nuvem for maior que o local, significa que houve uma carga externa (Admin)
        if (cloudTime > localTime + 5000) { // Margem de 5s para evitar auto-sync do próprio update
          setIsCloudUpdatePending(true);
        }
      }
    }, realtimeTenantId);

    // RECONCILIAÇÃO POR CHECKPOINT (H1 · Fase 4): um evento emitido enquanto o
    // canal está em baixo não volta a ser entregue. Ao reconectar, o que mudou
    // desde o último carimbo conhecido é relido da nuvem e aplicado com o mesmo
    // merge do delta (`mergeDeltaPull`) — a janela de perda deixa de existir. O
    // piso é o checkpoint do último pull; sem ele, o arranque do canal. Só
    // corre depois do primeiro `SUBSCRIBED`: a abertura normal já vem coberta
    // pelo pull de arranque.
    let checkpointRealtime =
      readCheckpointForDelta(realtimeTenantId)?.lastUpdatedAt || new Date().toISOString();
    let canalJaLigou = false;

    const reconciliarPorCheckpoint = async () => {
      // A blindagem também vale aqui: com «Pronto para Campo» ligado nenhuma
      // linha alheia entra na base de campo, nem pela reconciliação.
      if (isSystemLocked()) {
        logger.info('>>> [Sync] Reconciliação do tempo real ignorada: sistema blindado (Pronto para Campo).');
        return;
      }
      const desde = checkpointRealtime;
      const linhas = await fetchAssetsChangedSince(realtimeTenantId, desde);
      // `null` = a leitura falhou: o checkpoint NÃO avança, para a próxima
      // reconexão voltar a tentar a mesma janela.
      if (linhas === null) return;
      // Só o carimbo da nuvem conta; nunca a hora deste aparelho (que pode
      // estar adiantada e abrir um buraco na janela).
      checkpointRealtime = avancarCheckpoint(checkpointRealtime, computeMaxUpdatedAt(linhas));
      if (linhas.length === 0) return;

      logger.info(`>>> [Sync] Reconciliação do tempo real: ${linhas.length} ativo(s) alterado(s) desde ${desde}.`);
      setInventory(prev => {
        const resultado = mergeDeltaPull({
          prevAssets: prev.assets,
          cloudAssets: linhas,
          dirtyIds: idsComPendencia(prev.assets, dirtyAssetsRef.current)
        });
        const newState = { ...prev, assets: resultado.assets };
        // ESCRITA SÓ DO DELTA: `saveInventory(newState)` sem lista regrava a
        // base inteira a cada reconexão. Aqui seguem só as linhas que a nuvem
        // tocou e cujo registo final mudou — o mesmo caminho do pull
        // (`skipSqlAssetsInsert` + `persistAssetsBatch`), sem reenvio de nuvem.
        const alteradas = linhasQueMudaram(
          prev.assets,
          resultado.assets,
          linhas.map(linha => String(linha.id))
        );
        if (alteradas.length > 0) {
          saveInventory(newState, undefined, false, true)
            .catch(e => logger.error('Erro ao salvar a reconciliação do tempo real:', e));
          sqliteService.persistAssetsBatch(alteradas as unknown as Record<string, unknown>[])
            .catch(e => logger.error('Erro ao regravar as linhas da reconciliação do tempo real:', e));
        }
        return newState;
      });
    };

    const assetSubscription = subscribeToAssetChanges(realtimeTenantId, (payload) => {
      // BLINDAGEM NOS DOIS SENTIDOS (H1 · Fase 3): a subida já estava fechada,
      // mas o realtime continuava a aplicar a linha da nuvem ao estado e ao
      // disco a cada evento. A decisão é tomada por evento, porque a chave
      // pode ser ligada com a subscription já aberta.
      if (isSystemLocked()) {
        logger.info('>>> [Sync] Evento em tempo real ignorado: sistema blindado (Pronto para Campo).');
        return;
      }
      const { eventType, new: newAssetData, old: oldAssetData } = payload;
      // O payload do canal é a linha CRUA do Postgres: passa pelo mesmo
      // mapeamento do pull, senão o estado recebia `gps_lat`/`data_leitura`
      // em vez de `latitude`/`_dataLeitura` e a ficha e o mapa ficavam vazios.
      const nuvem = mapCloudAssetRow((newAssetData || {}) as Record<string, unknown>);
      checkpointRealtime = avancarCheckpoint(checkpointRealtime, (newAssetData || {}).updated_at);
      // A linha que este evento toca: num DELETE o payload `new` vem vazio e o
      // id só existe no registo antigo.
      const idDoEvento = eventType === 'DELETE' ? (oldAssetData || {}).id : nuvem.id;

      setInventory(prev => {
        let updatedAssets = [...prev.assets];
        let hasChanges = false;
        
        if (eventType === 'INSERT' || eventType === 'UPDATE') {
          // O mesmo caminho para INSERT e UPDATE, com o ativo conhecido ou não:
          // o id da nuvem pode não ser o id local, por isso o registo procura-se
          // pelo id e depois pelo par contrato + primarykey. O valor de
          // aquisição e a prova da planilha que só este aparelho tem não se
          // perdem no evento (regra única `mesclarEventoDeAtivo`).
          const index = indiceDoAtivoLocal(updatedAssets, nuvem);
          const local = index !== -1 ? updatedAssets[index] : undefined;
          const decisao = mesclarEventoDeAtivo(
            local,
            nuvem,
            local
              ? ativoTemPendencia(
                  local as unknown as Record<string, unknown>,
                  dirtyAssetsRef.current.has(String(local.id))
                )
              : false
          );
          if (decisao.conflitos.length > 0) {
            logger.warn(`>>> [Sync] Conflito por campo em tempo real no ativo ${nuvem.etiqueta || nuvem.id}: ${decisao.conflitos.join(', ')}.`);
          }
          if (index !== -1) {
            if (decisao.alterou) {
              updatedAssets[index] = decisao.registo;
              hasChanges = true;
            }
          } else {
            // Se o item não existe localmente mas chegou da nuvem, adicionamos
            updatedAssets.push(decisao.registo);
            hasChanges = true;
          }
        } else if (eventType === 'DELETE') {
          const initialLength = updatedAssets.length;
          updatedAssets = updatedAssets.filter(a => String(a.id) !== String((oldAssetData || {}).id));
          if (updatedAssets.length !== initialLength) {
            hasChanges = true;
          }
        }
        
        if (!hasChanges) return prev;

        const newState = { ...prev, assets: updatedAssets };
        // ESCRITA SÓ DA LINHA DO EVENTO: `saveInventory(newState)` sem lista
        // regrava a base inteira a cada evento do canal. Aqui segue só a linha
        // que este evento tocou e cujo registo final ficou diferente do que já
        // estava no estado — o mesmo caminho do pull e da reconciliação
        // (`skipSqlAssetsInsert` + `persistAssetsBatch`), sem reenvio à nuvem.
        // Num DELETE não sobra linha para regravar (`persistAssetsBatch` é
        // upsert), por isso não há escrita nenhuma.
        const alteradas = linhasQueMudaram(prev.assets, updatedAssets, [String(idDoEvento ?? '')]);
        if (alteradas.length > 0) {
          saveInventory(newState, undefined, false, true)
            .catch(e => logger.error('Erro ao salvar o evento do tempo real:', e));
          sqliteService.persistAssetsBatch(alteradas as unknown as Record<string, unknown>[])
            .catch(e => logger.error('Erro ao regravar a linha do evento do tempo real:', e));
        }
        return newState;
      });
    }, (estado) => {
      // Ao RECONECTAR (segundo `SUBSCRIBED`), relê o que passou enquanto o canal
      // esteve em baixo. O primeiro é a abertura normal, já coberta pelo pull.
      if (estado !== 'SUBSCRIBED') return;
      if (canalJaLigou) void reconciliarPorCheckpoint();
      canalJaLigou = true;
    });

    return () => {
      window.removeEventListener('gbr_photo_synced', handlePhotoSynced);
      delete (window as unknown as { onOpenMap?: () => void }).onOpenMap;
      clearInterval(interval);
      if (subscription) subscription.unsubscribe();
      if (assetSubscription) assetSubscription.unsubscribe();
    };
  }, [databaseMode, realtimeTenantId]);

  // Efeito para forçar sincronização se houver atualização pendente
  // Cloud Update Pending Handler
  useEffect(() => {
    // Só processamos atualizações pendentes se o usuário estiver logado
    if (!user || !isCloudUpdatePending || isSyncing || databaseMode === DatabaseMode.INTERNAL) return;

    if (isSystemLocked()) {
      logger.info('>>> [Sync] Sincronização pendente abortada: Sistema blindado.');
      return;
    }

    if (user?.isAdmin || user?.email === ADMIN_EMAIL) {
      // Admins sincronizam automaticamente sem modal
      syncFromCloud(undefined, undefined, undefined, false, false);
    } else {
      // Auditores recebem confirmação para não perder trabalho local
      setModalConfig({
        isOpen: true,
        title: 'Atualização do Banco de Dados',
        message: 'O Administrador realizou uma nova carga de dados. Para não perder seu trabalho, enviaremos suas alterações locais para a nuvem antes de baixar a nova base.',
        type: 'confirm',
        onConfirm: async () => {
          try {
            // 1. Envia o que tiver de local primeiro
            await pushLocalChanges();
            // 2. Baixa a nova base
            await syncFromCloud(undefined, undefined, undefined, false, false);
          } catch (e) {
            logger.error("Falha na sincronização segura:", e);
            setModalConfig({
              isOpen: true,
              title: 'Erro na Sincronização',
              message: 'Não foi possível garantir a segurança dos seus dados locais. Verifique sua conexão e tente novamente.',
              type: 'error'
            });
          }
        }
      });
    }
  }, [isCloudUpdatePending, isSyncing, databaseMode, user, syncFromCloud, pushLocalChanges]);



  // Apply theme class to body based on databaseMode, darkMode and environment
  useEffect(() => {
    const body = document.body;
    body.classList.remove('theme-internal', 'theme-supabase', 'theme-dark');
    
    if (inventory.darkMode) {
      body.classList.add('theme-dark');
    } else {
      if (databaseMode === DatabaseMode.SUPABASE) {
        body.classList.add('theme-supabase');
      } else {
        body.classList.add('theme-internal');
      }
    }

    // Barra de estado do Android (PWA e casco Capacitor) e chrome do navegador
    // seguem o token do tema ativo — sem isto a barra ficava clara sobre o ecrã
    // escuro. O valor vem do CSS; aqui não se fixa nenhuma cor.
    const corDoTema = getComputedStyle(body).getPropertyValue('--color-bg-main').trim();
    document
      .getElementById('gbr-theme-color')
      ?.setAttribute('content', corDoTema || '#F8FAFC');
  }, [databaseMode, inventory.darkMode]);

  // Load inventory from IndexedDB on mount only after the user session is synchronously established
  useEffect(() => {
    if (!user) {
      logger.info("App init - Aguardando confirmação síncrona do estado do usuário antes de iniciar o carregamento de dados...");
      return;
    }
    const init = async () => {
      // Solicita persistência durável para evitar perda de dados em limpeza de cache
      await requestPersistentStorage();
      
      logger.info(`App init - Iniciando carregamento de dados para o modo ${databaseMode}...`);
      let savedInventory: InventoryState | null = null;
      try {
        savedInventory = await loadInventory(databaseMode);
        const saved = savedInventory;
        
        // Se não houver dados locais e estivermos em modo nuvem, não sincronizamos automaticamente no init
        // Deixamos que a navegação para WORK_CONTEXT_SELECTION ou MODULE_SELECTION trate disso
        // if ((!saved || !saved.assets || saved.assets.length === 0) && databaseMode !== DatabaseMode.INTERNAL && user) {
        //   await syncFromCloud();
        //   return;
        // }

        // AUDITORIA DE PERSISTÊNCIA: Executa um SELECT global para garantir que os dados estão presentes
        if (databaseMode === DatabaseMode.INTERNAL && savedInventory) {
          try {
            const count = await sqliteService.getAssetCount();
            logger.info(`>>> [Auditoria] Verificação de Persistência SQLite: ${count} itens encontrados no banco físico.`);
            
            if (savedInventory.status === DatabaseStatus.ERROR && Capacitor.isNativePlatform()) {
              logger.warn(">>> [Auditoria] Banco de dados bloqueado ou aguardando permissão.");
              setShowReconnectOverlay(true);
              return; 
            }

            // Discrepância real: O loadInventory trouxe dados (do cache?) mas o banco físico executado agora reporta 0
            if (count === 0 && savedInventory.assets.length > 0) {
              logger.warn(">>> [Auditoria SRE] Discrepância detectada: Dados em cache mas Banco Físico acessível está VAZIO. Iniciando Autorreparação de Emergência...");
              try {
                // Inserir os ativos cacheados diretamente no banco físico SQLite de alta performance
                await sqliteService.bulkInsertAssets(savedInventory.assets);
                await sqliteService.saveInventoryConfig(savedInventory as unknown as Record<string, unknown>);
                const countPosReparo = await sqliteService.getAssetCount();
                logger.info(`>>> [Auditoria SRE] Autorreparação concluída! Registros reinseridos na camada nativa: ${countPosReparo}`);
                setIntegrityFailed(false);
              } catch (reparoErr) {
                logger.error(">>> [Auditoria SRE ERR] Falha gravíssima ao autorreparar barramento SQL físico com cache local:", reparoErr);
                setIntegrityFailed(true);
              }
            } else if (count > 0) {
              // SUCESSO: Banco físico validado com dados. Silenciamos alerta de integridade se houver.
              if (integrityFailed) {
                 logger.info(">>> [Auditoria] Silenciando alerta de integridade: Banco físico validado com sucesso.");
                 setIntegrityFailed(false);
              }
            }

            // Validação de Schema Detalhada em caso de falha
            if (count > 0) {
               // Verificação física de integridade
               const isHealthy = await sqliteService.checkIntegrity();
               if (!isHealthy) {
                 logger.error(">>> [Auditoria] FALHA CRÍTICA: Banco SQLite corrompido fisicamente.");
                 setIntegrityFailed(true);
                 return;
               }

               const schema = await sqliteService.checkTableSchema('ativos');
               if (schema && Array.isArray(schema)) {
                  const required = ['ETIQUETA', 'DESCRICAODOATIVO', 'TAG_INVENTARIO'];
                  const missing = required.filter(col => !schema.find((s) => s['name'] === col));
                  if (missing.length > 0) {
                    logger.error(">>> [Auditoria] FALHA DE SCHEMA: Colunas ausentes no arquivo físico:", missing);
                    setIntegrityFailed(true);
                  }
               }
            }
          } catch (sqlErr) {
            logger.error(">>> [Auditoria] Falha ao verificar banco SQLite:", sqlErr);
          }
        }

        if (saved && (saved as InventoryState & { _integrity_failed?: boolean })._integrity_failed) {
          setIntegrityFailed(true);
        }

        // Recupera o status do SQLite para Soberania de Dados
        if (databaseMode === DatabaseMode.INTERNAL) {
          const status = sqliteService.getDbStatus();
          const source = sqliteService.getStorageSource();
          setSqliteStatus(status);
          setRecoverySource(source === 'PHYSICAL' ? 'PHYSICAL' : 'CACHE');
          logger.info(`>>> [Boot] Status do Banco SQLite: ${status} (Source: ${source})`);
        }

        if (saved && saved.assets && saved.assets.length > 0) {
          // NORMALIZAÇÃO UMA VEZ: datas de leitura anteriores ao alvo passam a
          // «ontem» (15/03/2026). A regra é idempotente — o que já está no
          // alvo não volta a mudar, por isso o arranque seguinte não reescreve
          // nada (antes, a data gravada era sempre «anterior a hoje»).
          const { assets: normalizados, alteradas } = normalizarLeiturasDeConferencia(saved.assets);
          if (alteradas.length > 0) {
            saved.assets = normalizados;
            // ESCRITA SÓ DAS LINHAS NORMALIZADAS: `saveInventory(saved)` sem
            // lista regravava a base inteira nos dois espelhos para corrigir
            // um punhado de linhas.
            await saveInventory(saved, undefined, false, true);
            await sqliteService.persistAssetsBatch(
              alteradas as unknown as Record<string, unknown>[]
            );
          }

          setInventory(prev => ({
            ...prev,
            ...saved,
            editableFields: saved.editableFields || prev.editableFields,
            qrCodeFields: saved.qrCodeFields || prev.qrCodeFields,
            autoConfirmOnScan: saved.autoConfirmOnScan ?? prev.autoConfirmOnScan,
            scanFeedbackMode: saved.scanFeedbackMode || prev.scanFeedbackMode,
            inventorySearchMode: saved.inventorySearchMode || prev.inventorySearchMode,
            immersiveMode: saved.immersiveMode ?? prev.immersiveMode
          }));
          
          // Se for modo nuvem ou se não definimos source ainda, definimos como CACHED por padrão
          if (!recoverySource) setRecoverySource('CACHE');
          
          if (Capacitor.isNativePlatform()) {
            setShowRecoveryToast(true);
            setTimeout(() => setShowRecoveryToast(false), 5000);
          }
        } else {
          // Fallback to localStorage for migration
          const legacy = localStorage.getItem('inventory_data');
          if (legacy) {
            setRecoverySource('LEGACY');
            const parsed = JSON.parse(legacy);
            if (parsed && parsed.assets && parsed.assets.length > 0) {
              // Mesma normalização do arranque (agora idempotente): o JSON
              // legado é a base inteira e é gravado como veio.
              parsed.assets = normalizarLeiturasDeConferencia(parsed.assets).assets;

              // O JSON legado pode não trazer `companies`: a lista sai daqui
              // como array, senão o memo das unidades rebentava no `.map`.
              const legado = { ...parsed, ...listasDoEstado(parsed) };
              setInventory(prev => ({ ...prev, ...legado }));
              await saveInventory(legado);
              if (Capacitor.isNativePlatform()) {
                setShowRecoveryToast(true);
                setTimeout(() => setShowRecoveryToast(false), 5000);
              }
            }
          }
        }

        // CORREÇÃO DO GATILHO 'GBR-Emergency' NO LOADER & ADIAMENTO DO SALVAMENTO 'Fast Path'
        // Se a base local estiver vazia e estivermos em modo nuvem com rede disponível,
        // sincroniza de forma SÍNCRONA dentro da inicialização para que o loader e a tela de Splash
        // permaneçam ativos até que a busca e os 12.636 ativos sejam concluídos de fato!
        const isLocalEmpty = !savedInventory || !savedInventory.assets || savedInventory.assets.length === 0;
        const justCleared = sessionStorage.getItem('app_just_cleared_data') === 'true';
        // SRE ISOLAMENTO: o Boot Loader só baixa com tenantid RESOLVIDO. Se o
        // perfil ainda não foi processado (corrida com o auto-login), aguarda —
        // o effect re-executa quando o user ganhar o tenantid (deps [user]).
        const bootTenant = String(user?.tenantid || '').trim().toUpperCase();
        if (isLocalEmpty && databaseMode !== DatabaseMode.INTERNAL && navigator.onLine && !justCleared && user && bootTenant && bootLoaderStartedRef.current) {
          logger.info('>>> [Boot Loader] Download já iniciado nesta sessão. Pulando re-execução do efeito (Etapa 1 — anti-loop).');
        } else if (isLocalEmpty && databaseMode !== DatabaseMode.INTERNAL && navigator.onLine && !justCleared && user && bootTenant) {
          bootLoaderStartedRef.current = true;
          logger.info(`>>> [Boot Loader] Base local vazia detectada. Baixando ativos do contrato ${bootTenant} via busca paginada antes de dispensar o splash...`);
          // Define flag indicando gravação em andamento para bloquear salvamentos parciais fast path
          if (typeof window !== 'undefined') {
            ((window as unknown) as { __isImportingBatch?: boolean }).__isImportingBatch = true;
          }
          // ETAPA 2 (FLUXO_ACESSO_INICIAL): quando o perfil define UMA filial
          // (ex.: auditor de campo), o Boot Loader baixa SÓ essa filial em vez
          // do contrato inteiro — menos tráfego e dados sob demanda.
          // ETAPA 5a (FLUXO_ACESSO_INICIAL): quando o perfil NÃO fixa filial
          // (dono/admin com TODAS), usa a filial da ÚLTIMA ESCOLHA do usuário
          // (app_last_work_context, Etapa 4) — a carga inicial baixa só a
          // filial escolhida (ex.: 010201 SNACKS PA = 2.066) em vez do
          // contrato inteiro (12.636). Muro SRE: só vale para o MESMO contrato.
          // NUNCA baixar o contrato inteiro. Sem filial no perfil e sem última
          // escolha válida, a carga é ABORTADA e o usuário escolhe a filial:
          // antes, `bootFilial` indefinido fazia o pull trazer os 12.636 ativos
          // do contrato (e marcar todos como sincronizados).
          try {
          const bootFilial = resolveBootPullPlan(user?.filial, readLastWorkContext(), user?.tenantid).unit;
          if (!bootFilial) {
            // A filial é escolhida no CONTRATO DE TRABALHO (fluxo único de
            // acesso). Empurrar a UNIDADE OPERACIONAL aqui fazia o arranque
            // depender de haver (ou não) uma última escolha guardada: com
            // `app_last_work_context` o pull corria e o ecrã ficava no
            // contrato; sem ela, o mesmo arranque desviava para `/unit`.
            logger.warn('>>> [Boot Loader] Sem filial no perfil e sem última escolha: contrato inteiro NÃO é baixado. A filial é escolhida no contrato de trabalho.');
            setHistoryRef.current(prev => (
              prev[prev.length - 1] === AppScreen.WORK_CONTEXT_SELECTION ? prev : [...prev, AppScreen.WORK_CONTEXT_SELECTION]
            ));
            return;
          }
          logger.info(`>>> [Boot Loader] Filial definida (${bootFilial}). Baixando somente os ativos desta filial (Etapa 2/5a).`);
          const cloudData = await fetchFullInventory(
            user?.tenantid, 
            bootFilial, 
            undefined, 
            async (loadedConfig) => {
              // Mova a chamada de persistência de configuração para ser executada uma única vez, de forma atômica, junto ao método onComplete() no final de toda a paginação de registros
              try {
                logger.info(">>> [onComplete] Persistindo configuração do tenant de forma única e atômica no final da paginação.");
                await saveConfigOnly(loadedConfig);
              } catch (e) {
                logger.warn(">>> [onComplete Fast Path Error] Falha ao persistir a configuração:", e);
              }
            },
            // ETAPA 5b (FLUXO_ACESSO_INICIAL): o pull completo do boot grava o
            // checkpoint de [tenant|filial] — o próximo login/sync vira delta.
            { trackCheckpoint: true }
          );
          if (cloudData && cloudData.assets && cloudData.assets.length > 0) {
            logger.info(`>>> [Boot Loader] ${cloudData.assets.length} ativos baixados com sucesso. Salvando no banco de dados físico local...`);
            // RASTREIO DE CARGAS: registra o pull do boot loader no audit_logs da
            // nuvem — antes disso, as cargas do CICOPAL passavam invisíveis pelo boot.
            try {
              await logAuditEvent({
                user_email: user.email || 'unknown',
                action: 'SYNC_PULL',
                table_name: 'assets',
                details: `Sincronização de ${cloudData.assets.length} ativos da nuvem para o local (boot loader)${user.tenantid ? ` (contrato ${user.tenantid})` : ''}.`,
                tenantid: user.tenantid || undefined
              });
            } catch (auditErr) {
              logger.warn('[Boot Loader] Falha ao registrar pull no audit_logs:', auditErr);
            }
            // ETAPA 1 (FLUXO_ACESSO_INICIAL): registra que o pull completo deste
            // contrato+filial já foi realizado — o sync do auto-login não vai repetir.
            // ETAPA 5a: marca o filtro EFETIVO (perfil ou última escolha) para o
            // dedup casar exatamente com o que foi baixado.
            markPullCompleted(user?.tenantid, bootFilial);
            // O PULL SÓ LÊ: `fetchFullInventory` não escreve no Dexie. Quem
            // grava a base no aparelho é este passo, com o selo do download —
            // a premissa antiga («o download já gravou») deixava as linhas só
            // em memória, e o blob só entra quando o cache está vazio.
            const baixados = (cloudData.assets as Asset[]).map(a => ({ ...a, _is_synced: 1 }));
            await sqliteService.persistAssetsBatch(baixados as unknown as Record<string, unknown>[]);
            const novoEstado: InventoryState = {
              ...inventoryRef.current,
              ...cloudData.config,
              assets: baixados,
              status: DatabaseStatus.LOADED,
              lastUpdated: new Date().toISOString()
            };
            // A config da nuvem pode vir sem `companies` (ou com `null`): as
            // listas entram seguras no estado, com a base atual como reserva.
            const newState: InventoryState = {
              ...novoEstado,
              ...listasDoEstado(novoEstado, inventoryRef.current)
            };
            setInventory(newState);
            // SÓ CONFIGURAÇÃO: as linhas foram gravadas acima, com o selo.
            await saveInventory(newState, undefined, false, true);
            savedInventory = newState;
            setLastSyncTime(new Date().toISOString());
            setRecoverySource('CLOUD');
            setShowRecoveryToast(true);
            setTimeout(() => setShowRecoveryToast(false), 5000);
          }
          } finally {
            // Sempre limpa a flag, inclusive no `return` sem filial e em erro de
            // rede: antes, uma falha do pull deixava a tela presa em
            // "MODO IMPORTAÇÃO ATIVO" com 0 entidades.
            if (typeof window !== 'undefined') {
              ((window as unknown) as { __isImportingBatch?: boolean }).__isImportingBatch = false;
            }
          }
        }
      } catch (e) {
        // Este `try` cobre o pull E as gravações locais do arranque: o aviso
        // não pode culpar a nuvem pelo que falhou no aparelho.
        const motivo = descreverErroNuvem(e);
        logger.error(`Data load failed: ${motivo}`, e);
        setSyncError(`Falha ao carregar a base: ${motivo}`);
      } finally {
        // ETAPA 5b (fix do timing): libera os syncs que aguardavam o boot
        // terminar o loadInventory antes de decidir delta vs full.
        baseLoadResolveRef.current?.();
        logger.info("App init - Finalizando carregamento de dados. isDataLoaded -> true");
        setIsDataLoaded(true);
        const checkCount = savedInventory?.assets?.length || 0;
        if (!bootPerfRecorded) {
          bootPerfRecorded = true;
          recordPerf('boot', APP_BOOT_STARTED_AT, { count: checkCount });
          autoRegisterPerfBaseline('boot', user?.tenantid || null);
        }
        if (checkCount > 0) {
          sessionStorage.setItem('isDatabaseLoaded', 'true');
          localStorage.setItem('isDatabaseLoaded', 'true');
          setIsDatabaseLoaded(true);
        }
        
        // Sinaliza que a busca foi concluída
        if (typeof window !== 'undefined') {
          ((window as unknown) as { gbr_search_concluded?: boolean }).gbr_search_concluded = true;
          ((window as unknown) as { appStarted?: boolean }).appStarted = true;
        }
        // Remove o loader do index.html o mais rápido possível
        // ATENÇÃO: corrigido ID do gbr-initial-loader para buscar o loader real do index.html!
        removerLoaderEstatico();

        // Verifica se há atualizações na nuvem logo após o carregamento inicial (em background) - Apenas se não acabamos de baixar
        if (databaseMode !== DatabaseMode.INTERNAL && navigator.onLine && user) {
          try {
            // Se já inicializamos acima com sucesso, não precisamos buscar de novo, apenas agenda se houver update pendente
            const currentAssetsCount = savedInventory?.assets?.length || 0;
            // Mesma regra do boot: sem filial resolvida, nada de pull do contrato.
            const verifyUnit = resolveBootPullPlan(user?.filial, readLastWorkContext(), user?.tenantid).unit;
            if (currentAssetsCount === 0 && verifyUnit) {
              const cloudData = await Promise.race([
                fetchFullInventory(user?.tenantid, verifyUnit),
                new Promise<null>((_, reject) => setTimeout(() => reject(new Error('TIMEOUT')), 8000))
              ]).catch((erro) => {
                logger.warn(`>>> [Boot Loader] Verificação em segundo plano da nuvem falhou: ${descreverErroNuvem(erro)}`);
                return null;
              });

              if (cloudData && cloudData.config && cloudData.config.lastUpdated) {
                const cloudTime = new Date(cloudData.config.lastUpdated).getTime();
                const localTime = savedInventory?.lastUpdated ? new Date(savedInventory.lastUpdated).getTime() : 0;
                
                const isLocalEmptySec = !savedInventory || !savedInventory.assets || savedInventory.assets.length === 0;
                const justClearedSec = sessionStorage.getItem('app_just_cleared_data') === 'true';

                if (isLocalEmptySec && cloudData.assets && cloudData.assets.length > 0 && !justClearedSec) {
                  logger.info('Base local vazia detectada em verificação secundária. Sincronizando com a nuvem...');
                  const baixados = (cloudData.assets as Asset[]).map(a => ({ ...a, _is_synced: 1 }));
                  const novoEstado: InventoryState = {
                    ...inventoryRef.current,
                    ...cloudData.config,
                    assets: baixados,
                    status: DatabaseStatus.LOADED,
                    lastUpdated: new Date().toISOString()
                  };
                  // Mesma regra do arranque principal: nenhuma lista indefinida.
                  const newState: InventoryState = {
                    ...novoEstado,
                    ...listasDoEstado(novoEstado, inventoryRef.current)
                  };
                  // Mesmo caso do arranque principal: o pull só lê, por isso as
                  // linhas são gravadas antes do save, com o selo do download.
                  await sqliteService.persistAssetsBatch(baixados as unknown as Record<string, unknown>[]);
                  setInventory(newState);
                  await saveInventory(newState, undefined, false, true);
                  setLastSyncTime(new Date().toISOString());
                  setRecoverySource('CLOUD');
                  setShowRecoveryToast(true);
                  setTimeout(() => setShowRecoveryToast(false), 5000);
                } else if (isLocalEmptySec && (!cloudData.assets || cloudData.assets.length === 0)) {
                  logger.warn(`Nenhum dado encontrado na nuvem para a unidade: ${user?.tenantid}`);
                  if (!(user?.tenantid)) {
                    setSyncError(`Unidade não definida. Verifique se o Tenant ID do usuário está correto.`);
                  } else {
                    setSyncError(`Erro ao sincronizar dados da nuvem.`);
                  }
                } else if (cloudTime > localTime + 5000) {
                  setIsCloudUpdatePending(true);
                }
              }
            } else {
              // Se já temos ativos locais, apenas verifica em background se a nuvem é mais nova sem puxar todos os ativos de novo
              // de uma só vez (otimização)
              const tenantidStr = user?.tenantid || '';
              const { data: configData } = await supabase
                .from('inventory_config')
                .select('last_updated')
                .eq('id', tenantidStr ? `config_${tenantidStr}` : 'global_config')
                .maybeSingle();

              if (configData && configData.last_updated) {
                const cloudTime = new Date(configData.last_updated).getTime();
                const localTime = savedInventory?.lastUpdated ? new Date(savedInventory.lastUpdated).getTime() : 0;
                if (cloudTime > localTime + 5000) {
                  setIsCloudUpdatePending(true);
                }
              }
            }
          } catch (err) {
            logger.warn('Falha ao verificar atualizações na nuvem no início:', err);
          }
        }
      }
    };
    init();
  }, [user, databaseMode, integrityFailed, recoverySource, setSqliteStatus]);



  // Ref para popScreen (declarado mais abaixo no componente): evita TDZ ao listá-lo
  // no array de deps do efeito abaixo (e mantém a navegação sempre na versão atual).
  const popScreenRef = useRef<() => void>(() => {});
  useEffect(() => {
    popScreenRef.current = popScreen;
  });
  // Safety check to prevent getting stuck on screens with missing state
  useEffect(() => {
    if (!isDataLoaded) return;

    // Check for URL parameters (e.g., ?etq=006731)
    const params = new URLSearchParams(window.location.search);
    const etqParam = params.get('etq');

    if (params.has('d')) {
      // QR antigos punham o ativo INTEIRO em base64 no URL (descrição, série,
      // valores, endereço). O Kardex público foi fechado: o parâmetro é
      // descartado e o URL limpo, para não ficar no histórico.
      logger.warn('[Kardex] Parâmetro legado ?d= recusado: o payload do ativo não viaja em URL.');
      const url = new URL(window.location.href);
      url.searchParams.delete('d');
      window.history.replaceState({}, document.title, url.pathname + url.search);
    } else if (etqParam && !publicAsset && user?.tenantid) {
      // 1. Tenta encontrar no inventário local primeiro (mais rápido)
      const foundLocal = inventoryRef.current.assets.find(a => normalizeKey(a.etiqueta || "") === normalizeKey(etqParam));
      if (foundLocal) {
        setPublicAsset(foundLocal);
      } else {
        // 2. Se não estiver local, tenta buscar no Supabase (para novos usuários/dispositivos)
        //    Sempre com o tenant do utilizador: a consulta sem tenant lia a
        //    primeira etiqueta que aparecesse na tabela.
        getAssetByTag(etqParam, user.tenantid).then(foundCloud => {
          if (foundCloud) {
            setPublicAsset(foundCloud);
          }
        });
      }
    } else if (etqParam && !publicAsset) {
      logger.warn('[Kardex] Consulta por etiqueta recusada: é preciso sessão com tenant.');
    }

    const currentScreen = history[history.length - 1] || AppScreen.LOGIN;

    // 1. If not authenticated, must be at LOGIN, REGISTER or ONBOARDING or STRESS_TEST
    if (!isUserAuthenticated && currentScreen !== AppScreen.LOGIN && currentScreen !== AppScreen.REGISTER && currentScreen !== AppScreen.ONBOARDING && currentScreen !== AppScreen.STRESS_TEST) {
      setHistory([AppScreen.LOGIN]);
      return;
    }

    // 1.2 Administrative Guard for Database Manager screen
    if (currentScreen === AppScreen.DATABASE_MANAGER && !canAccessDatabaseManager(user)) {
      pushScreen(AppScreen.LOGIN);
      return;
    }

    // 1.2.1 Administrative Guard for Load History screen (same RBAC gate)
    if (currentScreen === AppScreen.LOAD_HISTORY && !canAccessDatabaseManager(user)) {
      pushScreen(AppScreen.LOGIN);
      return;
    }

    // 1.5 If user is logged in but on LOGIN or REGISTER, go to appropriate screen
    // Comentado para cumprir com o Regime de eliminação de bypass fantasma no boot
    /*
    if (user && (currentScreen === AppScreen.LOGIN || currentScreen === AppScreen.REGISTER)) {
      const isAdmin = user.role === UserRole.ADMIN || user.role === UserRole.MASTER || user.isAdmin || (user.email && user.email.toLowerCase() === ADMIN_EMAIL);
      setHistory([isAdmin ? AppScreen.MODULE_SELECTION : AppScreen.WORK_CONTEXT_SELECTION]);
      return;
    }
    */

    // 1.6 Removido redirecionamento forçado do ONBOARDING para permitir visualização manual

    // 2. If ASSET_DETAIL but no assets selected, go back
    if (currentScreen === AppScreen.ASSET_DETAIL && selectedAssets.length === 0) {
      popScreenRef.current();
      return;
    }

    // 3. If on a company-specific screen but no company selected, go to selection
    const companyRequiredScreens = [
      AppScreen.INVENTORY
    ];
    if (user && !selectedUnit && companyRequiredScreens.includes(currentScreen)) {
      pushScreen(AppScreen.WORK_CONTEXT_SELECTION);
    }

    // 3.1 ENDEREÇO FÍSICO sem unidade ativa: a tela some do DOM (render
    // condicionado a selectedUnit) e deixava uma área branca. Volta para o
    // contrato de trabalho, onde a filial é escolhida.
    if (user && !selectedUnit && currentScreen === AppScreen.ADDRESS_SELECTION) {
      logger.warn('>>> [SRE_NAV] Endereço físico sem unidade ativa: retornando ao contrato de trabalho.');
      pushScreen(AppScreen.WORK_CONTEXT_SELECTION);
    }
  }, [isDataLoaded, user, history, selectedAssets.length, selectedUnit, pushScreen, isUserAuthenticated, publicAsset, setHistory]);

  // 🏷️ Filiais reais por contrato encontradas na base local — fonte do seletor
  // de contrato de trabalho quando o perfil não declara units/filial (ex.:
  // CICOPAL com 6 filiais na base → o seletor aparece para o auditor).
  const workContextFiliais = useMemo(() => {
    const map: Record<string, string[]> = {};
    for (const a of inventory.assets) {
      const t = String((a as Record<string, unknown>).tenantid || '').trim().toUpperCase();
      const f = String((a as Record<string, unknown>).filial || '').trim().toUpperCase();
      if (!t || !f || f === 'DEFAULT' || f === 'NULL' || f === '0' || f === 'TODAS') continue;
      if (!map[t]) map[t] = [];
      if (!map[t].includes(f)) map[t].push(f);
    }
    return map;
  }, [inventory.assets]);

  // 🚀 SEQUENTIAL POST-LOGIN ROUTING DISPATCHER (DESACOPLAMENTO SRE v4.90)
  useEffect(() => {
    if (!isUserAuthenticated || !user) return;
    
    const currentScreen = history[history.length - 1] || AppScreen.LOGIN;
    if (currentScreen !== AppScreen.LOGIN && currentScreen !== AppScreen.REGISTER) return;
    
    const executePostLoginRouting = async () => {
      logger.info(">>> [SRE_NAV] Usuário autenticado consolidado. Iniciando roteamento pós-login sequencial...");

      // ETAPA 2 DA TRILHA ÚNICA (Fase 2 do acesso padronizado, vale para TODOS
      // os perfis exceto DEMO): a segurança biométrica é um passo da esteira,
      // antes do contrato de trabalho — não um aviso disparado por timer.
      // Onde o aparelho pode verificar a biometria, o cadastro é OBRIGATÓRIO.
      // Onde não pode (WebView do app nativo, hardware sem autenticador), a
      // tela abre na mesma e o acesso segue por uma dispensa EXPLÍCITA — o
      // passo nunca desaparece em silêncio.
      if (!biometricGateDone) {
        let biometricDecision: BiometricDecision;
        try {
          const bioSupported = await isBiometricSupported();
          const isNativeApp = isNativeAppShell();
          // Fase 2b: no casco nativo quem responde é o plugin — e a resposta
          // entra na política (disponível → cadastro nativo; indisponível →
          // fallback com o motivo real; sem resposta → fallback do WebView).
          const nativeFacts = isNativeApp
            ? await checkNativeBiometry()
            : { status: 'unknown' as const };
          const bioUser = String(user.username || user.email || '').toLowerCase().trim();
          const bioRegistered = !!bioUser && (await hasBiometricRegistered(bioUser));
          biometricDecision = resolveBiometricStep({
            supported: bioSupported,
            registered: bioRegistered,
            isNativeApp,
            nativeBiometry: nativeFacts.status,
            fallbackAccepted: false,
            role: user.role
          });
        } catch (bioErr) {
          logger.warn('[Biometric] Falha ao checar biometria:', bioErr);
          // Sem conseguir verificar o aparelho, a etapa não é saltada: abre o
          // fallback com o motivo real e a dispensa fica auditada.
          biometricDecision = {
            step: 'fallback',
            reason: isNativeAppShell() ? 'webview-without-webauthn' : 'device-without-authenticator'
          };
        }
        if (biometricDecision.step !== 'proceed') {
          logger.info(`>>> [SRE_NAV] Passo biométrico (${biometricDecision.step}): ${biometricReasonText(biometricDecision.reason)}`);
          setBiometricRequirement({ mode: biometricDecision.step, reason: biometricDecision.reason });
          await pushScreen(AppScreen.BIOMETRIC_REGISTRATION);
          return;
        }
      }
      
      // SELEÇÃO DE CONTRATO DE TRABALHO (multi-contrato): se o usuário está
      // autorizado em mais de um contexto (tenantid + filial), exige a escolha
      // ANTES de qualquer roteamento — a carga de dados só ocorre para o
      // contrato selecionado (isolamento SRE por contrato).
      const workContexts = buildWorkContexts(user, users, workContextFiliais);

      // ETAPA 4 REVISADA (Fase 1 do acesso padronizado): a última escolha NÃO
      // salta mais o contrato. Ela entra no seletor apenas como PRÉ-SELEÇÃO
      // (`resolveWorkContextPreselection` → `initialSelection`), e o utilizador
      // confirma em "Acessar o Módulo". Assim todo o acesso segue a mesma
      // esteira: biometria → contrato → SaaS.
      // FLUXO ÚNICO DE ACESSO: a autenticação não escolhe mais filial — a tela
      // de contrato de trabalho (/contexto) faz contrato + filial + módulo para
      // todo perfil com contrato autorizado.
      if (workContexts.length > 0) {
        logger.info(`>>> [SRE_NAV] Usuário autorizado em ${workContexts.length} contexto(s). Exigindo seleção de contrato/filial/módulo.`);
        await pushScreen(AppScreen.WORK_CONTEXT_SELECTION);
        return;
      }
      
      const activeTenant = user.tenantid || null;
      const profile: SupabaseUserProfile = {
        userId: user.id || '',
        email: user.email,
        role: user.role,
        tenantid: activeTenant
      };
      
      const customNavigate = async (path: string) => {
        logger.info('[App] customNavigate interceptou rota pós-login:', path);
        
        if (user.mustChangePassword) { 
          await pushScreen(AppScreen.CHANGE_PASSWORD); 
          return;
        }
        
        // Mapeia o path para a tela correta, respeitando a rota definida
        // por processarRoteamentoPosLoginSaas
        const pathToScreen: Record<string, AppScreen> = {
          '/load-database': AppScreen.DATABASE_MANAGER,
          '/dashboard-demo': AppScreen.DASHBOARD,
          // Etapa 3: base preenchida → tela única (contrato + filial + módulo)
          // em vez do passeio Módulos → Unidade Operacional.
          '/saas/painel-global': AppScreen.WORK_CONTEXT_SELECTION,
          '/admin/painel-controle': AppScreen.WORK_CONTEXT_SELECTION,
          '/auditor/aguardando-carga': AppScreen.MODULE_SELECTION,
          '/auditor/selecionar-filial': AppScreen.WORK_CONTEXT_SELECTION,
        };
        const targetScreen = pathToScreen[path] || AppScreen.MODULE_SELECTION;
        await pushScreen(targetScreen);
      };
      
      try {
        await processarRoteamentoPosLoginSaas(profile, customNavigate);
      } catch (routeErr: unknown) {
        logger.error('[Routing] Roteamento pós-login falhou:', routeErr);
        setModalConfig({
          isOpen: true,
          title: 'Erro de Consistência',
          message: routeErr instanceof Error ? routeErr.message : String(routeErr),
          type: 'error',
          onConfirm: () => {}
        });
        setUser(null);
        sessionStorage.removeItem('app_current_user');
        setHistory([AppScreen.LOGIN]);
        return;
      }
    };
    
    executePostLoginRouting();
  }, [isUserAuthenticated, user, setHistory, pushScreen, history, users, workContextFiliais, biometricGateDone]);

  // O gate biométrico é por USUÁRIO: ao entrar com outra conta (ou sair), a
  // etapa de segurança volta a ser exigida.
  useEffect(() => {
    setBiometricGateDone(false);
    setBiometricRequirement(null);
  }, [user?.email]);

  // Senhas antigas em texto que ficaram no aparelho: a sessão do separador e a
  // cópia persistida são limpas já (e regravadas sem `password`) e os registos
  // de `localDb.users` são convertidos para verificador (PBKDF2) no arranque —
  // o login local deixa de aceitar o texto guardado.
  useEffect(() => {
    sanitizeSessionUserCache();
    sanitizePersistedSession();
    void localDb.users
      .migrateLocalUserPasswords()
      .then((migrated) => {
        if (migrated > 0) {
          logger.info(`[Acessos] ${migrated} senha(s) local(is) convertida(s) para verificador.`);
        }
      })
      .catch((err) => logger.warn('[Acessos] Falha ao migrar senhas locais:', err));
  }, []);

  // Sincronização automática de usuários com o Supabase e persistência local
  useEffect(() => {
    // Nunca escreve senha em texto: converte em verificador (PBKDF2) antes de
    // gravar, e a guarda de sequência garante que a última lista pedida é a que
    // fica no disco. Quando havia texto antigo, a memória passa também a ter o
    // hash.
    void writeAppUsersCache(users).then((stored) => {
      if (!stored) return;
      if (users.some((u) => typeof u.password === 'string' && u.password !== '')) {
        setUsers(stored);
      }
    });
    
    if (users.length > 0 && databaseMode === DatabaseMode.SUPABASE && hasFetchedUsers) {
      const isAdmin = user?.role === UserRole.ADMIN || user?.role === UserRole.MASTER || user?.isAdmin || user?.email?.toLowerCase() === ADMIN_EMAIL.toLowerCase();
      if (isAdmin) {
        syncUsersToCloud(users).catch(err => {
          logger.warn('[Supabase] Falha na sincronização silenciosa de usuários:', err);
        });
      }
    }
  }, [users, databaseMode, hasFetchedUsers, user?.email, user?.isAdmin, user?.role]);

  // Busca usuários da nuvem ao carregar para admins
  useEffect(() => {
    const isAdmin = user?.role === UserRole.ADMIN || user?.role === UserRole.MASTER || user?.isAdmin || user?.email?.toLowerCase() === ADMIN_EMAIL.toLowerCase();
    if (isAdmin && databaseMode === DatabaseMode.SUPABASE && user?.email) {
      logger.info("🔄 Buscando usuários da nuvem para sincronização...");
      // Se for MASTER, busca apenas do seu tenant. Se for ADMIN global, busca todos.
      const fetchTenantid = user.role === UserRole.MASTER ? user.tenantid : undefined;
      fetchUsersFromCloud(fetchTenantid).then(cloudUsers => {
        if (cloudUsers && cloudUsers.length > 0) {
          logger.info(`✅ ${cloudUsers.length} usuários encontrados na nuvem.`);
          setUsers(prev => {
            // Criamos um mapa dos usuários locais para preservar dados locais (como senhas e nomes recém editados)
            const localMap = new Map(prev.map(u => [u.email.toLowerCase(), u]));
            
            // Mesclamos: prioridade para a nuvem em permissões, mas preservamos dados locais se existirem
            const merged = cloudUsers.map(cloud => {
              const local = localMap.get(cloud.email.toLowerCase());
              if (local) {
                return {
                  ...cloud,
                  // Se o nome local for diferente do da nuvem, pode ser uma edição recente
                  // Mas a nuvem deve ser a verdade eventual. 
                  // Para evitar o "revert" imediato, poderíamos preferir o local se for diferente.
                  // No entanto, syncUsersToCloud já deve ter enviado o local para a nuvem.
                  passwordHash: local.passwordHash,
                  passwordSalt: local.passwordSalt,
                  mustChangePassword: local.mustChangePassword
                };
              }
              return cloud;
            });
            
            // Adicionamos usuários locais que ainda não estão na nuvem
            const cloudEmails = new Set(cloudUsers.map(u => u.email.toLowerCase()));
            prev.forEach(local => {
              if (!cloudEmails.has(local.email.toLowerCase())) {
                merged.push(local);
              }
            });
            
            return merged;
          });
        }
        setHasFetchedUsers(true);
      }).catch(err => {
        logger.error("❌ Erro ao buscar usuários da nuvem:", err);
        setHasFetchedUsers(true); // Permite sync mesmo em erro para não travar
      });
    } else {
      setHasFetchedUsers(true); // Se não for admin ou não estiver em modo supabase, permite sync
    }
  }, [user?.email, databaseMode, user?.isAdmin, user?.role, user?.tenantid]);


  const toggleFullscreen = useCallback(() => {
    try {
      if (!document.fullscreenElement) {
        // Verifica se o modo tela cheia é suportado/permitido no ambiente atual
        const doc = document as Document & {
          webkitFullscreenEnabled?: boolean;
          mozFullScreenEnabled?: boolean;
          msFullscreenEnabled?: boolean;
        };

        const isFullscreenEnabled = doc.fullscreenEnabled || 
                                   doc.webkitFullscreenEnabled || 
                                   doc.mozFullScreenEnabled || 
                                   doc.msFullscreenEnabled;

        if (!isFullscreenEnabled) {
          logger.warn("O modo tela cheia não está habilitado ou permitido neste ambiente (comum em visualizações dentro de iframes).");
          // Ativamos o modo imersivo apenas no estado interno para ocultar elementos da UI se necessário
          setInventory(prev => ({ ...prev, immersiveMode: true }));
          return;
        }

        const docEl = document.documentElement as HTMLElement & {
          webkitRequestFullScreen?: (options?: { navigationUI: 'hide' }) => Promise<void>;
          mozRequestFullScreen?: (options?: { navigationUI: 'hide' }) => Promise<void>;
          msRequestFullscreen?: (options?: { navigationUI: 'hide' }) => Promise<void>;
        };
        
        const options = { navigationUI: 'hide' as const };

        if (docEl.requestFullscreen) {
          docEl.requestFullscreen(options).catch((err: Error) => {
            logger.warn(`Falha ao solicitar tela cheia: ${err.message}. Isso pode ocorrer em ambientes de visualização.`);
          });
        } else if (docEl.webkitRequestFullScreen) {
          docEl.webkitRequestFullScreen(options);
        } else if (docEl.mozRequestFullScreen) {
          docEl.mozRequestFullScreen(options);
        } else if (docEl.msRequestFullscreen) {
          docEl.msRequestFullscreen(options);
        }
        
        setInventory(prev => ({ ...prev, immersiveMode: true }));
      } else {
        const doc = document as Document & {
          webkitExitFullscreen?: () => Promise<void>;
          mozCancelFullScreen?: () => Promise<void>;
          msExitFullscreen?: () => Promise<void>;
        };
        if (doc.exitFullscreen) {
          doc.exitFullscreen();
        } else if (doc.webkitExitFullscreen) {
          doc.webkitExitFullscreen();
        } else if (doc.mozCancelFullScreen) {
          doc.mozCancelFullScreen();
        } else if (doc.msExitFullscreen) {
          doc.msExitFullscreen();
        }
        
        setInventory(prev => ({ ...prev, immersiveMode: false }));
      }
    } catch (e) {
      logger.error("Fullscreen toggle failed", e);
    }
  }, []);

  // Sync isFullscreen state with document
  useEffect(() => {
    const handleFullscreenChange = () => {
      setIsFullscreen(!!document.fullscreenElement);
    };
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    document.addEventListener('webkitfullscreenchange', handleFullscreenChange);
    return () => {
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
      document.removeEventListener('webkitfullscreenchange', handleFullscreenChange);
    };
  }, []);
  
  // Estados para Modal de Duplicidade

  /**
   * Confirmação de saída: só quando há escritas por enviar.
   *
   * Antes bastava haver ativos carregados — com a base toda sincronizada o F5
   * abria o diálogo nativo à mesma e, sem resposta, a recarga ficava retida (o
   * «reload quente prende» investigado a 23/11). A condição passa a ser o que
   * as três filas ainda não subiram: ativos, fotos e eventos da trilha.
   */
  useEffect(() => {
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (sessionStorage.getItem('__gbr_allow_reload') === 'true') {
        sessionStorage.removeItem('__gbr_allow_reload');
        return;
      }
      const pendentes = {
        ativos: unsyncedAssetsCount,
        fotos: syncQueueLength,
        auditoria: auditoriaPendenteCount,
      };
      if (!devePedirConfirmacaoAoFechar(pendentes)) return;
      const mensagem = mensagemDeSaida(totalDeEscritasPendentes(pendentes));
      e.preventDefault();
      e.returnValue = mensagem;
      return mensagem;
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [unsyncedAssetsCount, syncQueueLength, auditoriaPendenteCount]);


  const { allLocations, uniqueCentrosDeCusto } = useMemo(() => {
    const locationsSet = new Set<string>(manualLocations);
    const centrosDeCustoSet = new Set<string>();
    
    const currentCompKey = selectedUnit ? normalizeKey(selectedUnit) : '';
    
    for (let i = 0; i < inventory.assets.length; i++) {
      const a = inventory.assets[i];
      
      // Centro de Custo
      if (a.centrodecusto) {
        centrosDeCustoSet.add(String(a.centrodecusto).trim().toUpperCase());
      }

      const assetFilial = normalizeKey(a.filial || '');
      const assetUnitId = normalizeKey(a._unitid || '');
      const assetTenant = normalizeKey(a.tenantid || a.GRUPO_EMPRESARIAL || '');
      
      // Se houver unidade selecionada, o ativo deve pertencer a ela (por ID ou Nome)
      if (currentCompKey && 
          assetFilial !== currentCompKey && 
          assetUnitId !== currentCompKey && 
          assetTenant !== currentCompKey) {
        continue;
      }

      const effectiveLoc = effectiveAssetAddress(a);
      const locDisplay = String(effectiveLoc).trim().toUpperCase();
      
      if (locDisplay) locationsSet.add(locDisplay);
    }

    return { 
      allLocations: Array.from(locationsSet).sort(),
      uniqueCentrosDeCusto: Array.from(centrosDeCustoSet).sort()
    };
  }, [inventory.assets, selectedUnit, manualLocations]);

  // REATIVAÇÃO E REFINAMENTO DAS REGRAS DE OURO (FLAGS)
  // Fonte única das regras: `determineAssetTag` (tagService) — a mesma usada pela
  // lista, pela ficha e pela conferência individual. Aqui só mantemos o efeito
  // colateral de marcar a divergência crítica no próprio registro.
  const determineTag = useCallback((asset: Asset, targetLocation: string): TagInventario => {
    const statusUpper = String(asset.status || '').toUpperCase();
    asset._is_divergent_baixa = !statusUpper.includes('BAIXA') && !!asset.databaixa;
    return determineAssetTag(asset, targetLocation, selectedUnit);
  }, [selectedUnit]);

  useEffect(() => {
    if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current);
    saveTimeoutRef.current = setTimeout(async () => {
      if (isSyncing) return;
      
      try {
        if (isDataLoaded) {
          const dirtyIds = Array.from(dirtyAssetsRef.current);
          const dirtyAssets = dirtyIds.map(id => inventory.assets.find(a => String(a.id) === id)).filter(Boolean) as Asset[];
          
          const hasSupabase = !!(import.meta.env.VITE_SUPABASE_URL && import.meta.env.VITE_SUPABASE_ANON_KEY);
          
          // Sincroniza se houver ativos sujos OU se a config mudou (lastUpdated mudou)
          // APENAS se estiver em modo SUPABASE e houver conexão configurada
          const shouldSyncCloud = hasSupabase && databaseMode === DatabaseMode.SUPABASE && (dirtyAssets.length > 0 || inventory.lastUpdated !== lastSyncTime);
          
          if (shouldSyncCloud) {
            // Autosave de fundo: não usa `isSyncing`, que abre o ecrã inteiro
            // "SINCRONIZANDO BASE / baixando dados da nuvem" — texto que aqui
            // nem é verdade (grava-se o retrato local e os ativos sujos). O
            // overlay bloqueava o operador 3 s depois de cada conferência, e é
            // isso que se sentia como "sincronizar a base toda".
            try {
              await saveInventory(inventory, dirtyAssets, true);
              setLastSyncTime(inventory.lastUpdated || new Date().toISOString());
              setSyncError(null);
            } catch (err) {
              setSyncError(`Erro na sincronização: ${descreverErroNuvem(err)}`);
              logger.error('Sync error:', err);
            }
          } else {
            // FAST PATH: Salva apenas a config se não houver necessidade de sync pesado
            // Os ativos já estão sendo salvos incrementalmente via saveAssetIncremental
            const config = { ...inventory, assets: undefined } as unknown as Omit<InventoryState, 'assets'>;
            const isImporting = sqliteService.isImportingBatch || (typeof window !== 'undefined' && !!((window as unknown) as { __isImportingBatch?: boolean }).__isImportingBatch);
            if (!isImporting) {
              await saveConfigOnly(config);
            } else {
              logger.info(">>> [Persistence] Ignorando persistência Fast Path de configuração durante importação massiva/ingestão.");
            }
          }
          
          dirtyAssetsRef.current.clear();
        }
        localStorage.setItem('app_screen_history', safeStringify(history));
        // `null` nunca pode substituir a sessão: no arranque o utilizador ainda
        // não foi reidratado e esta gravação apagava o login do separador.
        if (user) {
          sessionStorage.setItem('app_current_user', safeStringify(stripUserSecrets(user)));
        }
        void writeAppUsersCache(users);
        localStorage.setItem('app_selected_unit', selectedUnit || '');
        localStorage.setItem('app_inventory_location', inventoryLocation || '');
        localStorage.setItem('app_consultation_filters', safeStringify(consultationFilters));
        localStorage.setItem('app_committed_consultation_filters', safeStringify(committedConsultationFilters));
        localStorage.setItem('app_dark_mode', String(inventory.darkMode || false));
        localStorage.setItem('app_battery_saver', String(inventory.batterySaver || false));
        localStorage.setItem('app_mandatory_photo_divergence', String(inventory.mandatoryPhotoOnDivergence || false));
        localStorage.setItem('app_mandatory_photo_new', String(inventory.mandatoryPhotoOnNewItem || false));
      } catch { logger.warn("Storage cap reached"); }
    }, 3000); // Reduzido de 10s para 3s para maior segurança de dados
    return () => { if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current); };
  }, [inventory, history, user, users, selectedUnit, inventoryLocation, isDataLoaded, consultationFilters, committedConsultationFilters, databaseMode, isSyncing, lastSyncTime]);

  const updateConfig = useCallback((updates: Partial<InventoryState>) => {
    setInventory(prev => {
      // A regra única das listas vale também aqui: um `updates` parcial vindo da
      // configuração (ou um `assets: undefined` explícito) não pode apagar
      // `assets`/`companies` — o painel e a auditoria percorrem-nas com `.map`.
      const merged = { ...prev, ...updates, lastUpdated: new Date().toISOString() };
      return { ...merged, ...listasDoEstado(merged, prev) };
    });
  }, []);



  // Blindagem de Base Vazia: Redireciona para Carga Inicial se o banco físico
  // estiver vazio APÓS a inicialização terminar. Correção do roteamento do boot
  // (2026-08-14): o check não pode rodar no meio do load — com isDataLoaded=false
  // a base aparece vazia (count 0) enquanto o pull do contrato está em andamento,
  // e o redirect forçado para a Unidade Operacional sequestrava o hub da filial
  // (auto-aplicar da Etapa 4) ou o seletor de contexto, mesmo para o dono.
  useEffect(() => {
    if (!dbInitialized || !user) return;
    // Só avalia a base vazia depois que o load/sync do boot terminou
    // (isDataLoaded=true é setado no fim do carregamento).
    if (!isDataLoaded) return;

    const checkDatabaseEmptiness = async () => {
      try {
        const count = databaseMode === DatabaseMode.INTERNAL ? await sqliteService.getAssetCount() : inventory.assets.length;
        const isReallyEmpty = count === 0;
        setIsDatabaseEmpty(isReallyEmpty);
        
        const isBypass = user?.email?.trim().toLowerCase() === ADMIN_EMAIL.toLowerCase();
        if (shouldForceUnitOnEmptyBase(screen, { vazio: isReallyEmpty, dono: isBypass })) {
          logger.warn(">>> [BLINDAGEM] Banco vazio detectado pós-init. Redirecionando forçadamente para Seleção de Unidade.");
          pushScreen(AppScreen.WORK_CONTEXT_SELECTION);
        }
      } catch (e) {
        logger.error(">>> [BLINDAGEM] Erro ao checar integridade de carga na inicialização:", e);
      }
    };
    
    checkDatabaseEmptiness();
  }, [dbInitialized, user, screen, databaseMode, inventory.assets.length, sqliteStatus, pushScreen, isDataLoaded]);

  // 🎯 SELEÇÃO DE CONTRATO DE TRABALHO (pós-login, multi-contrato)
  // O usuário escolhe o contrato (tenantid) e a filial com que vai operar;
  // a escolha define QUAL base é carregada — isolamento SRE por contrato.
  const handleSelectWorkContext = useCallback(async (ctx: WorkContext) => {
    const prevTenant = String(user?.tenantid || '').trim().toUpperCase();
    const newTenant = normalizeWorkTenant(ctx.tenantid);
    const newFilial = normalizeWorkFilial(ctx.filial);
    const changedTenant = !!prevTenant && prevTenant !== newTenant;

    logger.info(`>>> [SRE_NAV] Contrato de trabalho escolhido: ${newTenant}${newFilial ? ' / ' + newFilial : ''}${changedTenant ? ' (troca de contrato)' : ''}`);

    // SRE ISOLAMENTO: troca de contrato → zera o inventário em memória para
    // jamais exibir dados de outro contrato (o sync seguinte repopula apenas
    // com os dados do contrato escolhido).
    if (changedTenant) {
      setInventory(prev => ({ ...prev, assets: [], companies: [], status: DatabaseStatus.EMPTY }));
    }

    // Persiste o contexto nas chaves canônicas (sessão + local)
    persistWorkContext(ctx);
    setSelectedUnit(newFilial || null);

    // A escolha define a unidade ATIVA (`filial`), não o escopo da autorização:
    // as filiais liberadas no perfil são preservadas para que um auditor
    // autorizado em várias filiais possa alternar entre elas sem perder acesso.
    const declaredUnits = Array.isArray(user?.units) && user.units.length > 0
      ? user.units
      : (newFilial ? [newFilial] : []);
    const updatedUser: User = {
      ...(user as User),
      tenantid: newTenant,
      filial: newFilial,
      units: declaredUnits
    };
    setUser(updatedUser);
    sessionStorage.setItem('app_current_user', safeStringify(updatedUser));

    // Sincroniza APENAS o contrato escolhido
    if (databaseMode !== DatabaseMode.INTERNAL && !isInternalMode) {
      syncFromCloud(newTenant, DatabaseMode.SUPABASE, newFilial || undefined, false, false).catch(err => {
        logger.warn('[Sync] Sincronização do contrato escolhido falhou:', err);
      });
    }

    // Trilha única (todos os perfis): contrato escolhido → hub do módulo, sem
    // ramificação por papel (admin não passa por Módulos/Unidade de novo).
    await pushScreen(resolveModuleEntryScreen(AppModule.INVENTORY, newFilial));
  }, [user, databaseMode, syncFromCloud, setInventory, setUser, setSelectedUnit, pushScreen]);

  // 🎯 TELA ÚNICA PÓS-LOGIN (Etapa 3 do FLUXO_ACESSO_INICIAL):
  // contrato (tenantid) + filial + módulo num único passo. A escolha persiste
  // o contexto, sincroniza SÓ a filial escolhida e roteia direto para o hub do
  // módulo — substitui o passeio Módulos → Unidade Operacional do fluxo antigo.
  const handleWorkContextModuleSelect = useCallback(async (ctx: WorkContext, module: AppModule) => {
    const prevTenant = String(user?.tenantid || '').trim().toUpperCase();
    const newTenant = normalizeWorkTenant(ctx.tenantid);
    const newFilial = normalizeWorkFilial(ctx.filial);
    const changedTenant = !!prevTenant && prevTenant !== newTenant;

    logger.info(`>>> [SRE_NAV] Contexto escolhido: ${newTenant}${newFilial ? ' / ' + newFilial : ''} módulo=${module}`);

    // LIBERAÇÃO DA UNIDADE (governança): o auditor só entra em unidade
    // LIBERADA — âncora GPS e campanha configuradas pelo admin/master na tela
    // UNIDADE OPERACIONAL (/unit), que não é da trilha dele. O reconhecimento
    // da Etapa 4 ("lembrar escolha") passa por aqui também, então a trava vale
    // para a reentrada directa no hub.
    if (module === AppModule.INVENTORY && newFilial) {
      const release = readUnitRelease(unitReleaseRef.current, newTenant, newFilial);
      if (release && !release.released) {
        const pending = describeUnitReleaseMissing(release);
        logger.warn(`>>> [SRE_NAV] Unidade ${newFilial} aguardando liberação: falta ${pending}.`);
        setModalConfig({
          isOpen: true,
          title: 'Unidade aguardando liberação',
          message: isAdminUser(user)
            ? `A unidade ${newFilial} ainda não foi liberada para inventário. Falta ${pending} — resolva pelo cartão da filial no CONTRATO DE TRABALHO.`
            : `A unidade ${newFilial} ainda não foi liberada para inventário. O administrador precisa resolver: ${pending}.`,
          type: 'error',
          onConfirm: () => {}
        });
        setSelectedUnit(null);
        await pushScreen(AppScreen.WORK_CONTEXT_SELECTION);
        return;
      }
    }

    // SRE ISOLAMENTO: troca de contrato → zera o inventário em memória para
    // jamais exibir dados de outro contrato (o sync seguinte repopula apenas
    // com os dados do contrato/filial escolhidos).
    if (changedTenant) {
      setInventory(prev => ({ ...prev, assets: [], companies: [], status: DatabaseStatus.EMPTY }));
    }

    // Persiste o contexto nas chaves canônicas (sessão + local)
    persistWorkContext(ctx);
    // Etapa 4 (FLUXO_ACESSO_INICIAL): lembra a escolha para pular o seletor
    // na próxima sessão (reentrada offline instantânea).
    persistLastWorkContext(ctx, module);
    setSelectedUnit(newFilial || null);

    // A escolha define a unidade ATIVA (`filial`), não o escopo da autorização:
    // as filiais liberadas no perfil são preservadas para que um auditor
    // autorizado em várias filiais possa alternar entre elas sem perder acesso.
    const declaredUnits = Array.isArray(user?.units) && user.units.length > 0
      ? user.units
      : (newFilial ? [newFilial] : []);
    const updatedUser: User = {
      ...(user as User),
      tenantid: newTenant,
      filial: newFilial,
      units: declaredUnits
    };
    setUser(updatedUser);
    sessionStorage.setItem('app_current_user', safeStringify(updatedUser));

    // Sincroniza APENAS a filial escolhida (Etapa 2/3) — dados sob demanda.
    // Etapa 1/4: se o Boot Loader já baixou este [tenant+unidade] nesta sessão
    // (pull do contrato cobre as filiais) E a base local tem dados, pula o
    // pull — reentrada offline instantânea; a troca de contrato zera o
    // inventário acima, então o sync volta a ocorrer.
    const unitFilter = resolveUnitFilter(newFilial);
    const bootPulled = shouldSkipPull(
      wasPullCompleted(newTenant, unitFilter),
      hasLocalBaseData(inventoryRef.current?.assets?.length ?? 0)
    );
    if (!bootPulled && databaseMode !== DatabaseMode.INTERNAL && !isInternalMode) {
      syncFromCloud(newTenant, DatabaseMode.SUPABASE, unitFilter, false, false).catch(err => {
        logger.warn('[Sync] Sincronização da filial escolhida falhou:', err);
      });
    }

    setCurrentModule(module);
    localStorage.setItem('app_current_module', module);

    // Roteia direto para o módulo escolhido. A entrada é a MESMA para todos os
    // perfis: depende do módulo + filial escolhidos, nunca do papel.
    await pushScreen(resolveModuleEntryScreen(module, newFilial));
  }, [user, databaseMode, syncFromCloud, setInventory, setUser, setSelectedUnit, pushScreen]);

  // HUB → INVENTÁRIO: última porta antes do endereço físico. O auditor só passa
  // se a unidade ATIVA estiver liberada (âncora GPS + campanha configuradas
  // pelo admin/master). Reavalia aqui porque o mapa de liberação pode ficar
  // completo só depois da carga da filial.
  const handleHubNavigate = useCallback((target: AppScreen, params?: NavigationParams) => {
    // Atalho "Novo usuário" do PAINEL DE CONTROLE: abre o cadastro já no formulário.
    // Qualquer outra entrada em Acessos chega com o formulário fechado.
    if (target === AppScreen.USER_MANAGEMENT) setOpenAddUserOnEntry(!!params?.openAddUser);
    if (target === AppScreen.ADDRESS_SELECTION && selectedUnit) {
      const release = readUnitRelease(unitReleaseRef.current, user?.tenantid || '', selectedUnit);
      if (release && !release.released) {
        const pending = describeUnitReleaseMissing(release);
        logger.warn(`>>> [SRE_NAV] Unidade ${selectedUnit} aguardando liberação: falta ${pending}.`);
        setModalConfig({
          isOpen: true,
          title: 'Unidade aguardando liberação',
          message: isAdminUser(user)
            ? `A unidade ${selectedUnit} ainda não foi liberada para inventário. Falta ${pending} — resolva pelo cartão da filial no CONTRATO DE TRABALHO.`
            : `A unidade ${selectedUnit} ainda não foi liberada para inventário. O administrador precisa resolver: ${pending}.`,
          type: 'error',
          onConfirm: () => {}
        });
        pushScreen(AppScreen.WORK_CONTEXT_SELECTION);
        return;
      }
    }
    pushScreen(target, params);
  }, [pushScreen, selectedUnit, user]);

  // Contextos de trabalho do usuário logado (fonte do seletor)
  const workContexts = useMemo(() => buildWorkContexts(user, users, workContextFiliais), [user, users, workContextFiliais]);

  // Etapa 4 revisada: a última escolha chega ao CONTRATO como pré-seleção —
  // nunca como navegação automática. Recalculada a cada entrada na tela para
  // apanhar alterações de autorização feitas pelo admin entretanto.
  const workContextPreselection = useMemo(
    () => screen === AppScreen.WORK_CONTEXT_SELECTION
      ? resolveWorkContextPreselection(readLastWorkContext(), workContexts, user)
      : null,
    [screen, workContexts, user]
  );

  // 1. Auth Listener para Supabase (Magic Link, Convites, Sessão)
  useEffect(() => {
    if (!isEngineReady || !supabase || databaseMode === DatabaseMode.INTERNAL) return;

    // Função para processar o login a partir de uma sessão
    const processSession = async (session: Session) => {
      if (!session?.user) return;

      // Sessão vinda do link de recuperação não é um login: só serve para
      // `auth.updateUser`. Sem este guarda, o utilizador entrava com a senha
      // antiga e o ecrã de nova senha nunca aparecia.
      if (emRecuperacaoDeSenha()) {
        logger.info('[Auth] Sessão de recuperação de senha: login suspenso até definir a nova senha.');
        setIsLoading(false);
        return;
      }
      
      const currentUser = userRef.current;
      
      // Se já temos um usuário no estado e é o mesmo, e já tem tenantid válido, não fazemos nada para evitar loop
      if (currentUser && currentUser.email === session.user.email && currentUser.tenantid) return;

      setIsLoading(true);
      try {
        // Garante que o usuário tenha um perfil na tabela user_permissions
        // Passamos os metadados para garantir que o tenantid e role sejam preservados
        // Unificamos user_metadata e app_metadata para garantir que o tenantid seja encontrado
        const unifiedMetadata = { 
          ...(session.user.user_metadata || {}), 
          ...(session.user.app_metadata || {}) 
        };
        const permissions = await ensureUserProfile(session.user.email!, unifiedMetadata, session.user.id);
        const permissionsObj = permissions as unknown as Record<string, unknown>;
        const unifiedMetadataObj = unifiedMetadata as unknown as Record<string, unknown>;
        logger.info(`[Auth] Perfil carregado para ${session.user.email}:`, { 
          dbTenant: permissions.tenantid || (permissionsObj.tenantid as string), 
          metaTenant: unifiedMetadata.tenantid || (unifiedMetadataObj.tenantid as string),
          finalTenant: permissions.tenantid || (permissionsObj.tenantid as string) || ''
        });
        
        let resolvedTenantid = (resolveTenantId(permissions) || resolveTenantId(permissionsObj) || resolveTenantId(unifiedMetadataObj) || readLocalTenantId() || readSessionTenantId() || '').trim().toUpperCase();
        // A filial pode estar gravada como `filial` (provisionamento em
        // Acessos) ou `unitid/_unitid` (perfis antigos) — ler as duas grafias
        // evita declarar o auditor "sem filial" e derrubar a sessão dele.
        let resolvedUnitId = resolveProfileUnitId(
          permissionsObj,
          unifiedMetadataObj,
          { filial: localStorage.getItem('filial') || '' },
          { filial: sessionStorage.getItem('filial') || '' },
        );

        if (session.user.email?.toLowerCase() === ADMIN_EMAIL.toLowerCase()) {
          // DONO GLOBAL: o tenant vem EXCLUSIVAMENTE da base (user_permissions).
          // NUNCA de storage/cache de sessão anterior — evita que o dono herde o
          // contrato de uma sessão velha (ex.: CLIENTETESTE após purga/logout).
          const baseTenant = resolveTenantId(permissions) || resolveTenantId(permissionsObj) || '';
          resolvedTenantid = baseTenant.trim().toUpperCase() === 'GBR_SUPER_ADMIN_CORINGA' ? '' : baseTenant;
          // Sessão do dono na filial do CONTRATO DE TRABALHO (nunca `TODAS`).
          resolvedUnitId = filialInicialDoDono(resolvedTenantid, readLastWorkContext());
        }

        const isOwnerAccount = session.user.email?.toLowerCase() === ADMIN_EMAIL.toLowerCase();
        // Fail-safe de escopo (SRE ISOLAMENTO). Faltar CONTRATO e faltar FILIAL
        // não são o mesmo problema e não podem ter o mesmo desfecho:
        //  - sem contrato não há banco a isolar → a sessão é encerrada;
        //  - com contrato e sem filial a credencial é válida e o contrato existe.
        //    Encerrar aqui (signOut + «Sessão Expirada · reautentique») era um
        //    beco sem saída — reautenticar nunca preenche a filial do perfil. O
        //    fluxo documentado (FLUXO_ACESSO_INICIAL) manda abrir o CONTRATO DE
        //    TRABALHO, que lista as filiais da nuvem desse contrato; a carga de
        //    dados espera a escolha (o arranque nunca baixa o contrato inteiro).
        const semContrato = !resolvedTenantid || resolvedTenantid === 'NULL' || resolvedTenantid === 'UNDEFINED';
        const semFilial = !resolvedUnitId || resolvedUnitId === 'NULL' || resolvedUnitId === 'UNDEFINED';

        if (semContrato && !isOwnerAccount) {
          if (isAppManagedSession()) {
            // Quem entrou por credencial local continua dentro: o fail-safe da
            // nuvem não pode encerrar uma sessão que ele próprio abriu.
            logger.info('[Auth Fail-Safe] Perfil sem escopo na nuvem, mas sessão local do app ativa — mantendo acesso.');
            setIsLoading(false);
            return;
          }
          logger.warn(`[Auth Fail-Safe] Usuário logado sem tenantid associado: ${session.user.email}`);
          setIsSessionValid(false);
          clearPersistedSession();
          setUser(null);
          sessionStorage.removeItem('app_current_user');
          sessionStorage.clear();
          setHistory([AppScreen.LOGIN]);
          
          if (supabase) {
            await supabase.auth.signOut();
          }

          setModalConfig({
            isOpen: true,
            title: 'Acesso sem contrato',
            message: 'O seu perfil não tem Contrato (tenantid) na tabela user_permissions. Sem contrato o banco não pode ser isolado (RLS). Peça ao administrador para vincular o seu usuário a um contrato e entre de novo.',
            type: 'error',
            onConfirm: () => {}
          });
          setIsLoading(false);
          return;
        }

        if (semFilial && !isOwnerAccount) {
          // Perfil com contrato mas sem filial (user_permissions.filial/units
          // vazios): entra e escolhe a filial no CONTRATO DE TRABALHO.
          logger.warn(`[Auth Fail-Safe] Perfil de ${session.user.email} tem o contrato ${resolvedTenantid} mas nenhuma filial em user_permissions (filial/units). Acesso segue para o CONTRATO DE TRABALHO; a carga de dados espera a escolha da filial.`);
        }

        const loggedUser: User = {
          id: session.user.id,
          email: session.user.email || '',
          username: permissions.username || unifiedMetadata.username || session.user.email?.split('@')[0] || 'user',
          name: permissions.name || unifiedMetadata.name || permissions.username || unifiedMetadata.username || session.user.email?.split('@')[0] || 'User',
          role: (permissions.role as UserRole) || (session.user.app_metadata?.role as UserRole) || (session.user.user_metadata?.role as UserRole) || UserRole.AUDITOR,
          is_admin: !!permissions.is_admin || session.user.app_metadata?.isAdmin === true || session.user.user_metadata?.isAdmin === true || session.user.app_metadata?.role === 'ADMIN',
          isAdmin: !!permissions.is_admin || session.user.app_metadata?.isAdmin === true || session.user.user_metadata?.isAdmin === true || session.user.app_metadata?.role === 'ADMIN',
          mustChangePassword: false,
          tenantid: resolvedTenantid,
          filial: resolvedUnitId,
          units: permissions.units || unifiedMetadata.units || (resolvedUnitId ? [resolvedUnitId] : [])
        };

        // Só atualizamos se houver mudança real para evitar loops de renderização
        const hasChanged = !currentUser || 
                          currentUser.email !== loggedUser.email || 
                          currentUser.tenantid !== loggedUser.tenantid || 
                          currentUser.role !== loggedUser.role;

        if (hasChanged) {
          setUser(loggedUser);
          sessionStorage.setItem('app_current_user', safeStringify(loggedUser));
        }

        // SRE ISOLAMENTO: se o inventário carregado no boot (cache de sessão
        // anterior) pertence a outro tenant, zera o estado imediatamente para
        // jamais exibir dados de outro contrato ao usuário logado. O sync
        // seguinte repopula com os dados DO tenant dele (ou fica vazio, e o
        // roteamento pós-login o direciona à primeira carga).
        const bootTenant = (inventoryRef.current.assets.find(a => a.tenantid) as Asset | undefined)?.tenantid || '';
        if (loggedUser.tenantid && bootTenant && bootTenant.trim().toUpperCase() !== loggedUser.tenantid.trim().toUpperCase()) {
          logger.warn(`>>> [SRE ISOLAMENTO] Inventário carregado pertence a '${bootTenant}' mas o usuário é '${loggedUser.tenantid}'. Zerando estado local.`);
          setInventory(prev => ({ ...prev, assets: [], companies: [] }));
        }
        
        // Log de Auditoria na Nuvem
        try {
          logAuditEvent({
            user_email: loggedUser.email,
            action: 'LOGIN',
            details: `Usuário logado no sistema (${loggedUser.role})`,
            tenantid: loggedUser.tenantid
          });
        } catch (logErr) {
          logger.warn('[SRE Failsafe] Falha ao registrar log de auditoria na inicialização:', logErr);
        }
        
        // Se logou via Supabase, garante que o modo está correto
        if (!isInternalMode) {
          if (databaseMode !== DatabaseMode.SUPABASE) {
            setDatabaseMode(DatabaseMode.SUPABASE);
            localStorage.setItem('app_database_mode', DatabaseMode.SUPABASE);
          }
          // Sincroniza dados da nuvem para este usuário (Tenant + Unit).
          // Multi-contrato: o sync fica para a escolha no seletor pós-login,
          // evitando puxar dados de um contrato que o usuário não escolheu.
          const multiContextProfile = buildWorkContexts(loggedUser, undefined, workContextFiliais).length > 1;
          if (semFilial) {
            logger.info('>>> [SRE_NAV] Perfil com contrato e sem filial: sync adiado até a escolha da filial no CONTRATO DE TRABALHO.');
          } else if (!multiContextProfile) {
            // ETAPA 1 (FLUXO_ACESSO_INICIAL): se o Boot Loader já baixou o
            // contrato inteiro nesta sessão, o auto-login não repete o pull.
            // ETAPA 2 (FLUXO_ACESSO_INICIAL): o auto-login respeita o filtro de
            // filial do perfil (auditor de filial única baixa só a filial dela).
            // ETAPA 5a: perfil TODAS (dono/admin) → usa a filial da última
            // escolha para não puxar o contrato inteiro de novo.
            const unitFilter = resolveBootUnitFilter(resolvedUnitId, readLastWorkContext(), loggedUser.tenantid);
            const bootPulled = shouldSkipPull(
              wasPullCompleted(loggedUser.tenantid, unitFilter),
              hasLocalBaseData(inventoryRef.current?.assets?.length ?? 0)
            );
            if (bootPulled) {
              logger.info(`>>> [Sync] Boot Loader já baixou ${String(loggedUser.tenantid || '')}/${String(unitFilter || 'GERAL')} nesta sessão. Pulando pull duplicado do auto-login (Etapa 1).`);
            } else {
              syncFromCloud(loggedUser.tenantid, DatabaseMode.SUPABASE, unitFilter, false, false);
            }
          } else {
            logger.info(`>>> [SRE_NAV] Perfil multi-contrato detectado. Sync adiado até a escolha do contrato no seletor.`);
          }
        } else {
          if ((databaseMode as DatabaseMode) !== DatabaseMode.INTERNAL) {
            setDatabaseMode(DatabaseMode.INTERNAL);
            localStorage.setItem('app_database_mode', DatabaseMode.INTERNAL);
          }
        }
      } catch (err) {
        logger.error('Erro ao processar login automático:', err);
        // Fallback: se falhar a busca de permissões, tenta logar com dados básicos do Auth
        const fallbackUser: User = {
          username: session.user.email?.split('@')[0] || 'Usuário',
          email: session.user.email!,
          role: UserRole.AUDITOR,
          isAdmin: false,
          mustChangePassword: false,
          tenantid: readSessionTenantId() || ''
        };
        setUser(fallbackUser);
        sessionStorage.setItem('app_current_user', safeStringify(fallbackUser));
        if (!isInternalMode) {
          setDatabaseMode(DatabaseMode.SUPABASE);
        } else {
          setDatabaseMode(DatabaseMode.INTERNAL);
        }
        pushScreen(AppScreen.MODULE_SELECTION);
      } finally {
        setIsLoading(false);
      }
    };

    // Verifica erros no hash ou query da URL (Magic Link expirado, etc)
    const handleUrlErrors = () => {
      const hash = window.location.hash;
      const search = window.location.search;
      
      let errorCode: string | null = null;
      let errorDescription: string | null = null;

      if (hash && hash.includes('error=')) {
        const params = new URLSearchParams(hash.substring(1));
        errorCode = params.get('error_code');
        errorDescription = params.get('error_description');
      } else if (search && search.includes('error=')) {
        const params = new URLSearchParams(search);
        errorCode = params.get('error_code');
        errorDescription = params.get('error_description');
      }
      
      if (errorCode) {
        // Se o usuário já estiver logado, ignoramos erros de OTP expirado (clique redundante)
        if (userRef.current && (errorCode === 'otp_expired' || errorDescription?.includes('expired'))) {
          window.history.replaceState(null, '', window.location.pathname);
          return;
        }

        if (errorCode === 'otp_expired' || errorDescription?.includes('expired')) {
          setModalConfig({
            isOpen: true,
            title: 'Link de Acesso Expirado',
            message: 'Este link de acesso (Magic Link) já expirou ou foi utilizado. Por favor, retorne à tela de login e solicite um novo link. Lembre-se que o link é de uso único e expira em 5 minutos.',
            type: 'error'
          });
        } else if (errorCode === 'access_denied') {
          setModalConfig({
            isOpen: true,
            title: 'Acesso Negado',
            message: 'O link de acesso é inválido ou foi recusado pelo servidor. Verifique se você está utilizando o link mais recente enviado para seu e-mail.',
            type: 'error'
          });
        } else {
          setModalConfig({
            isOpen: true,
            title: 'Erro de Autenticação',
            message: `Ocorreu um erro ao processar seu login: ${errorDescription || errorCode}. Tente novamente ou entre em contato com o suporte.`,
            type: 'error'
          });
        }
        // Limpa a URL para não mostrar o erro novamente
        window.history.replaceState(null, '', window.location.pathname);
      }
    };

    handleUrlErrors();

    // Verifica sessão atual ao montar
    const currentUserStr = sessionStorage.getItem('app_current_user');
    const isNetworkOffline = !navigator.onLine;

    // MODO AVIÃO (regra de ouro): sem rede, a sessão já autenticada no
    // aparelho continua a valer. Antes este ramo apagava o cache e mandava o
    // operador a um login que, sem rede, não podia concluir — o ciclo infinito
    // do aviso «a autenticar». A nuvem só é consultada quando há rede.
    if (isNetworkOffline && currentUserStr) {
      logger.info('>>> [Boot SRE] Sem rede: mantendo a sessão autenticada do aparelho (modo avião).');
      setIsSessionValid(true);
      removerLoaderEstatico();
      setIsDataLoaded(true);
      try {
        const perfil = JSON.parse(currentUserStr);
        if (perfil?.email) setUser(perfil);
      } catch {
        // Perfil ilegível: o arranque segue e o login resolve.
      }
    } else {
      supabase.auth.getSession().then(async ({ data: { session }, error }: { data: { session: Session | null }; error?: unknown }) => {
        // A sessão anónima do aparelho não é um login de operador: sem e-mail,
        // não pode abrir a app nem trocar o utilizador guardado.
        const isValid = !!session && !!session.user && typeof session.user.id === "string" && !ehSessaoDeAparelho(session);
        setIsSessionValid(isValid);
        if (isValid) {
          processSession(session);
        } else {
          // Soberania Nativa: usuário local (proprietário/offline-first) é mantido mesmo
          // sem sessão de nuvem. O login local não cria token Supabase; destruí-lo
          // aqui deslogaria o proprietário sempre que o modo mudasse.
          //
          // A verificação da nuvem pode terminar DEPOIS de um login local (getSession
          // lento). O helper relê o cache e só purga quando não há sessão local — sem
          // isso, o login recém-concluído era apagado e a URL ficava num ecrã de
          // estado sem utilizador (página em branco, o E2E de `contextoUnidade`).
          //
          // Wi-Fi sem internet: `navigator.onLine` fica `true`, mas o pedido ao
          // Supabase devolve erro de canal (`Failed to fetch`) ou nem responde.
          // A sondagem curta decide: só com resposta HTTP a sessão é purgada.
          const { manter } = await manterSessaoDoAparelhoSemNuvem(error, {
            adminEmail: ADMIN_EMAIL
          });

          if (manter) {
            logger.info('[Boot SRE] Usuário local autenticado (Soberania Nativa). Mantendo sessão offline...');
            setIsSessionValid(true);
            removerLoaderEstatico();
            setIsDataLoaded(true);
            // A hidratação do perfil é feita pela restauração do arranque:
            // chamar setUser aqui re-disparava este efeito (deps incluem
            // workContextFiliais) e ciclava no teste.
          } else {
            // GBR KARDEK SRE: Proibido recuperar sessões locais fantasmas em nova montagem (F5)
            logger.warn('[Boot SRE] Nenhuma sessão de nuvem autenticada. Resetando cache e forçando LOGIN...');
            removerLoaderEstatico();
            setIsDataLoaded(true);
            setUser(null);
            setIsSessionValid(false);
            sessionStorage.removeItem('app_current_user');
            sessionStorage.removeItem('filial');
            sessionStorage.removeItem('tenantid');
            setHistory([AppScreen.LOGIN]);
            escreverHash('/login');
          }
        }
      }).catch(async (err: unknown) => {
        logger.error('[Boot] Erro ao obter sessão atual na montagem (Purga de Cache):', err);
        // Falha de rede na checagem da nuvem não pode derrubar uma sessão de
        // credencial local: só purga quando não há login gerido pelo app.
        if (isAppManagedSession()) {
          logger.info('[Boot SRE] Checagem da nuvem falhou, mas a sessão local do app segue válida.');
          setIsSessionValid(true);
          return;
        }
        // Sessão da nuvem no aparelho + pedido falhado por rede (Wi-Fi sem
        // internet): mantém a sessão em vez de expulsar para o login.
        const { manter } = await manterSessaoDoAparelhoSemNuvem(err, { adminEmail: ADMIN_EMAIL });
        if (manter) {
          logger.info('[Boot SRE] Checagem da nuvem falhou por rede. Mantendo a sessão do aparelho.');
          setIsSessionValid(true);
          return;
        }
        // GBR KARDEK SRE: Em qualquer falha de boot ou sessão, destruir fantasma e exigir login
        setIsSessionValid(false);
        setUser(null);
        sessionStorage.removeItem('app_current_user');
        sessionStorage.removeItem('filial');
        sessionStorage.removeItem('tenantid');
        setHistory([AppScreen.LOGIN]);
        escreverHash('/login');
      });
    }

    const { data: { subscription } } = supabase.auth.onAuthStateChange(async (event: AuthChangeEvent, session: Session | null) => {
      logger.info('[App] Evento de Autenticação Supabase:', event, session?.user?.email);

      // Envio em massa da BASE LOCAL: a sessão aberta pelo Gestor serve só
      // para subir a base. O login, o modo e o pull deste App não podem ser
      // reprocessados por esses eventos (o Gestor encerra a sessão no fim).
      if (isSessaoDeEnvioEmMassa()) {
        logger.info('[Supabase Auth Listener] Evento da sessão de envio em massa ignorado:', event);
        return;
      }

      // Sessão anónima do aparelho: serve só para o sync. Um evento dela não
      // entra, não sai e não muda o modo de base do operador.
      if (ehSessaoDeAparelho(session)) {
        logger.info('[Supabase Auth Listener] Sessão do aparelho ignorada no login da app:', event);
        return;
      }

      // PASSWORD_RECOVERY: o link do e-mail abriu uma sessão temporária. Login
      // suspenso até a senha nova ser definida no ecrã de recuperação.
      if (event === 'PASSWORD_RECOVERY') {
        marcarRecuperacaoDeSenha();
        setIsPasswordRecovery(true);
        setIsSessionValid(false);
        setIsLoading(false);
        return;
      }
      const isValid = !!session && !!session.user && typeof session.user.id === "string";

      // Sessão gerida pelo app: sem token do Supabase, ou com token de OUTRO
      // perfil (ex.: sessão do dono que ficou aberta neste navegador), ela não
      // pode ser trocada nem destruída — o login local manda.
      if (isAppManagedSession()) {
        const cachedEmail = (() => {
          try {
            return String(JSON.parse(sessionStorage.getItem('app_current_user') || '{}').email || '').toLowerCase();
          } catch {
            return '';
          }
        })();
        const sessionEmail = (session?.user?.email || '').toLowerCase();
        if (!isValid || (cachedEmail && sessionEmail && cachedEmail !== sessionEmail)) {
          logger.info('[Supabase Auth Listener] Sessão da nuvem ignorada: login ativo veio de credencial local do app.', event);
          setIsSessionValid(true);
          return;
        }
      }

      setIsSessionValid(isValid);
      
      if (isValid && (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED')) {
        processSession(session);
      } else if (event === 'SIGNED_OUT' || (event as string) === 'TOKEN_REFRESH_FAILED' || !isValid) {
        // Limpa estado se deslogar no Supabase ou se o refresh do token falhar
        const currentUserStr = sessionStorage.getItem('app_current_user');
        let isLocalUser = isAppManagedSession();
        try {
          if (currentUserStr) {
            const parsed = JSON.parse(currentUserStr);
            const lowerEmail = (parsed.email || '').toLowerCase();
                        if (parsed.role === 'DEMO' || parsed.role === 'ADMIN' || parsed.role === 'MASTER' || parsed.role === 'MOBILE_SINGLE' || lowerEmail === ADMIN_EMAIL.toLowerCase()) {
              isLocalUser = true;
            }
          }
        } catch { /* ignore */ }

        if (isLocalUser) {
          logger.info('[Supabase Auth Listener] Sincronização offline/Soberania Nativa ativa. Ignorando evento auth da nuvem para o usuário local:', currentUserStr);
          setIsSessionValid(true); // Garante validação da sessão local
          return;
        }

        // MODO AVIÃO: sem rede não há token novo para obter. O operador que
        // perdeu a ligação no meio do trabalho fica na sessão do aparelho; o
        // login só volta quando houver rede. Antes, a falha de refresh do
        // Supabase expulsava-o para o login no exacto momento em que ficou
        // sem rede — e ali não podia autenticar.
        //
        // Wi-Fi sem internet: `navigator.onLine` fica `true` e o pedido ao
        // Supabase falha com `Failed to fetch`. A sondagem curta distingue
        // «nuvem inalcançável» de «sessão revogada». Um `SIGNED_OUT` explícito
        // (botão «Sair») continua a sair mesmo sem rede: o helper nunca o retém.
        const reter = await reterSessaoNoEventoDeAuth(event, {
          temSessaoGuardada: !!currentUserStr
        });
        if (reter) {
          logger.info('[Supabase Auth Listener] Sem rede para a nuvem: mantendo a sessão autenticada do aparelho.');
          setIsSessionValid(true);
          return;
        }

        if (currentUserStr && databaseMode === DatabaseMode.SUPABASE && !isLocalUser && navigator.onLine) {
          logger.warn('[Supabase] Sessão expirada ou Token inválido. Forçando logout...');
          setModalConfig({
            isOpen: true,
            title: 'Sessão Expirada',
            message: 'Sua sessão na nuvem expirou ou o token de acesso é inválido. Por favor, faça login novamente.',
            type: 'error',
            onConfirm: () => {
              import('./services/supabaseService').then(m => m.signOut());
              setIsSessionValid(false);
              setUser(null);
              sessionStorage.removeItem('app_current_user');
              setHistory([AppScreen.LOGIN]);
            }
          });
        } else if (event === 'SIGNED_OUT' || !isValid) {
          setIsSessionValid(false);
          setUser(null);
          sessionStorage.removeItem('app_current_user');
          setHistory([AppScreen.LOGIN]);
        }
      }
    });

    return () => {
      subscription.unsubscribe();
    };
  }, [databaseMode, isEngineReady, pushScreen, setHistory, syncFromCloud, workContextFiliais]); // Removido 'user' para evitar loops infinitos de re-processamento de sessão

  const handleClearMultipleCompanies = async (companiesToClear: string[]) => {
    if (companiesToClear.length === 0) return;

    const now = new Date();
    const dateStr = now.toLocaleDateString('pt-BR').replace(/\//g, '');
    const timeStr = now.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }).replace(/:/g, '');
    
    // Backup de segurança antes da limpeza em massa
    const backupFileName = `INVENTARIO_MOBILE+KBP+LIMPEZA_MASSA+${dateStr}+${timeStr}`;
    await backupInventory(databaseMode, backupFileName);

    setIsSyncing(true);
    try {
      // 1. Limpa localmente todas as empresas selecionadas em uma única operação
      await clearMultipleInventories(companiesToClear, databaseMode);

      // 2. Se estiver no modo Supabase, limpa a nuvem também em uma única operação
      if (databaseMode === DatabaseMode.SUPABASE) {
        const isGlobalAdmin = user?.email?.toLowerCase() === ADMIN_EMAIL.toLowerCase();
        const effectiveTenantid = isGlobalAdmin ? undefined : (user?.tenantid);
        await clearCloudInventory(companiesToClear, effectiveTenantid);
        
        // Atualiza o timestamp na nuvem - envolvemos em try/catch para não falhar a limpeza se apenas o log falhar
        try {
          const configToSync = { ...inventory };
          // @ts-expect-error - assets is removed for sync
          delete configToSync.assets;
          await syncConfigToCloud({ 
            ...configToSync, 
            lastUpdated: new Date().toISOString() 
          } as Omit<InventoryState, 'assets'>, effectiveTenantid);
        } catch (syncErr) {
          logger.warn('Limpeza concluída, mas falha ao atualizar timestamp na nuvem:', syncErr);
        }

        // Log de Auditoria na Nuvem
        logAuditEvent({
          user_email: user?.email || 'unknown',
          action: 'DELETE',
          table_name: 'assets',
          details: `Limpeza em massa de banco de dados (Unidades: ${companiesToClear.join(', ')})`,
          tenantid: user?.tenantid || readSessionTenantId() || ''
        });
      }

      // 3. Atualiza o estado local
      sessionStorage.setItem('app_just_cleared_data', 'true');
      const normalizedToClear = companiesToClear.map(c => c.toUpperCase().trim());
      const remainingAssets = inventory.assets.filter(a => !normalizedToClear.includes((a.filial || '').toUpperCase().trim()));
      
      setInventory(prev => {
        const normalizedToClear = companiesToClear.map(c => c.toUpperCase().trim());
        const remainingCompanies = prev.companies.filter(c => !normalizedToClear.includes(c.toUpperCase().trim()));
        
        return {
          ...prev,
          assets: remainingAssets,
          companies: remainingCompanies,
          lastUpdated: new Date().toISOString(),
          status: remainingAssets.length > 0 ? DatabaseStatus.LOADED : DatabaseStatus.EMPTY
        };
      });

      setModalConfig({
        isOpen: true,
        title: 'Limpeza em Massa Concluída',
        message: `${companiesToClear.length} unidades foram limpas com sucesso. Um backup de segurança foi gerado: ${backupFileName}`,
        type: 'info'
      });
    } catch (error: unknown) {
      logger.error('Erro na limpeza em massa:', error);
      
      let errorMessage = 'Erro desconhecido';
      if (error instanceof Error) {
        errorMessage = error.message;
      } else if (error && typeof error === 'object') {
        const errObj = error as Record<string, unknown>;
        errorMessage = String(errObj.message || errObj.details || errObj.hint || safeStringify(error));
      } else if (typeof error === 'string') {
        errorMessage = error;
      }

      setModalConfig({
        isOpen: true,
        title: 'Erro na Limpeza',
        message: `Ocorreu um erro ao tentar limpar as unidades selecionadas: ${errorMessage}`,
        type: 'error'
      });
    } finally {
      setIsSyncing(false);
    }
  };

  const handleCheckIntegrity = async (): Promise<ResultadoDaVerificacaoDeIntegridade> => {
    try {
      logger.info('>>> [Integrity] Iniciando verificação manual...');
      const loaded = await loadInventory(databaseMode);
      
      if (!loaded) {
        return { success: false, estado: 'falha', message: "Não foi possível carregar os dados para verificação." };
      }

      if (loaded._integrity_failed) {
        return { 
          success: false, 
          estado: 'falha',
          message: "ALERTA: A integridade dos dados foi comprometida! O checksum SHA-256 atual não corresponde ao gravado. Isso pode indicar corrupção de dados ou alteração externa não autorizada." 
        };
      }

      const verificacao = await checkInventoryIntegrity(databaseMode, loaded.assets);

      if (verificacao.status === 'confere') {
        return {
          success: true,
          estado: 'confere',
          message: `Integridade verificada com sucesso! Todos os ${verificacao.total} ativos correspondem ao checksum SHA-256 gravado no último salvamento.`
        };
      }

      if (verificacao.status === 'divergente') {
        // §A.4: o hash é o do último salvamento completo. Conferências,
        // importações incrementais e envios mudam o conjunto sem o reescrever,
        // por isso o aviso diz «Diferença Esperada» e não «Falha de
        // Integridade». `success` continua falso: a verificação não confere.
        return {
          success: false,
          estado: 'esperado',
          message: `O checksum SHA-256 gravado no último salvamento não corresponde ao conjunto atual de ${verificacao.total} ativos (gravado ${verificacao.gravado.slice(0, 12)}… · atual ${verificacao.atual.slice(0, 12)}…). Se houve conferências, importações ou envios depois desse salvamento, a diferença é esperada; sem alterações conhecidas, investigue. O pacote de segurança (F7) confirma tabela a tabela.`
        };
      }

      if (verificacao.status === 'erro') {
        return {
          success: false,
          estado: 'indisponivel',
          message: "Não foi possível calcular o checksum SHA-256 neste dispositivo (crypto.subtle indisponível)."
        };
      }

      return {
        success: false,
        estado: 'sem-registo',
        message: `Ainda não há checksum gravado nesta base (${verificacao.total} ativos). O checksum é calculado em segundo plano logo após um salvamento — repita a verificação depois de guardar o inventário.`
      };
    } catch (error) {
      logger.error('Erro ao verificar integridade:', error);
      return { success: false, estado: 'falha', message: "Erro técnico durante a verificação de integridade." };
    }
  };

  /**
   * Fecho determinístico da troca de base (ver `utils/baseModeRestart`).
   * O `flushSync` aplica o fecho no DOM antes de o app reiniciar — sem espera
   * fixa e sem deixar o overlay a meio da navegação.
   */
  const fecharModalDeTroca = useCallback(() => {
    flushSync(() => {
      setModalConfig((prev: ModalConfig) => ({ ...prev, isOpen: false }));
    });
  }, []);

  /** Reinício da troca: autoriza a saída para o guard de fecho não perguntar. */
  const reiniciarAposTroca = useCallback(() => {
    sessionStorage.setItem('__gbr_allow_reload', 'true');
    window.location.reload();
  }, []);

  const handleUpdateDatabaseMode = async (
    mode: DatabaseMode,
    options?: { sealSovereignty?: boolean; silentSuccess?: boolean; pendingAudit?: Promise<unknown> }
  ) => {
    // Sem as chaves do Supabase (build INTERNAL) a Base Oficial não existe: o
    // arranque seguinte voltaria a resolver INTERNAL e a troca seria um
    // no-op que ainda anunciava «MODO NUVEM». Falha antes de gravar o modo.
    if (mode !== DatabaseMode.INTERNAL && isInternalMode) {
      setModalConfig({
        isOpen: true,
        title: 'Base Oficial indisponível',
        message: 'Este build não foi compilado com as chaves do Supabase (VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY). O sistema continua a operar na Base Local. Use um APK ou uma versão web com as chaves configuradas.',
        type: 'warning'
      });
      return;
    }

    setIsSyncing(true);
    try {
      // 1. Salva o estado atual no modo atual antes de trocar para garantir persistência
      logger.info(`>>> [ModeSwitch] Salvando estado atual (${databaseMode}) antes da troca...`);
      // SÓ CONFIGURAÇÃO: o que muda aqui é `databaseMode` (e as chaves de cache
      // que dele derivam); os ativos são os mesmos e vivem nas mesmas tabelas do
      // Dexie, independentes do modo. Regravá-los seria a base inteira por uma
      // flag.
      await saveInventory(inventory, undefined, false, true);

      // 2. Troca o modo no localStorage e no estado de controle
      setDatabaseMode(mode);
      localStorage.setItem('app_database_mode', mode);

      // Base Local: a blindagem entra sozinha, DEPOIS de o modo local estar
      // gravado (nunca com a Base Oficial ativa) — sem um clique à parte.
      if (mode === DatabaseMode.INTERNAL && options?.sealSovereignty) {
        await applyLocalSovereigntySeal('troca para Base Local');
      }

      // Log de Auditoria — no fluxo guiado o evento é aguardado antes do
      // reinício (`fecharComAuditoriaGravada`), para o reload não o perder.
      const auditoriaDoModo = logAuditEvent({
        user_email: user?.email || 'unknown',
        action: 'UPDATE',
        table_name: 'config',
        details: `Alteração do modo de banco de dados para: ${mode}`,
        tenantid: user?.tenantid || readSessionTenantId() || ''
      });

      // 3. Tenta carregar o estado do novo modo do IndexedDB
      logger.info(`>>> [ModeSwitch] Carregando dados do novo modo (${mode})...`);
      const loaded = await loadInventory(mode);
      
      if (loaded && loaded.assets && loaded.assets.length > 0) {
        logger.info(`>>> [ModeSwitch] Dados encontrados para ${mode}. Restaurando...`);
        setInventory(loaded);
      } else {
        logger.info(`>>> [ModeSwitch] Nenhum dado local para ${mode}. Iniciando base limpa.`);
        const cleanState = getInitialInventoryState(mode);
        setInventory(cleanState);
      }

      // TROCA PARA A OFICIAL SOBE SOZINHA: o pendente feito em Base Local vive
      // nas mesmas tabelas do aparelho, por isso a troca dispara o envio sem o
      // operador ter de adivinhar onde carregar. Se faltar rede, sessão ou
      // filial, o `syncFromCloud` aborta e o cartão «Enviar» mostra o motivo.
      if (mode.startsWith('SUPABASE') && user) {
        logger.info(`>>> [ModeSwitch] Modo Nuvem detectado. A enviar os pendentes da Base Local...`);
        await syncFromCloud(undefined, mode);
      }

      // BASE OFICIAL SEM SESSÃO: abre já o formulário da nuvem. Antes só havia
      // o texto «verá a base vazia até fazer login», sem porta de entrada — o
      // operador ficava na base vazia até sair da conta.
      if (mode !== DatabaseMode.INTERNAL && (await estadoDaSessaoNuvem()) === 'ausente') {
        logger.info('>>> [ModeSwitch] Base Oficial sem sessão: a pedir e-mail e senha da nuvem.');
        setEntradaNaNuvemAberta(true);
        return;
      }
      
      // Fluxo guiado (blindagem removida + troca): o único modal já foi o de
      // confirmação. O fecho é determinístico — espera a auditoria do
      // desbloqueio e a da troca ficarem gravadas, fecha o diálogo no DOM e só
      // então reinicia. Antes havia um `setTimeout(350)`, que podia reiniciar
      // antes de o Dexie gravar o evento.
      if (options?.silentSuccess) {
        await fecharComAuditoriaGravada({
          pendentes: [options.pendingAudit, auditoriaDoModo],
          fechar: fecharModalDeTroca,
          reiniciar: reiniciarAposTroca,
          aoFalhar: (origem, erro) =>
            logger.warn(`>>> [ModeSwitch] Fecho da troca falhou (${origem}):`, erro)
        });
        return;
      }

      setModalConfig({
        isOpen: true,
        title: 'Modo Alterado',
        message: mode === DatabaseMode.INTERNAL 
          ? 'O sistema agora está operando na Base Local. A blindagem foi aplicada automaticamente e as conexões com a nuvem ficaram suspensas.' 
          : 'O sistema agora está operando em Modo NUVEM (Supabase). A sincronização automática foi reativada.',
        type: 'success',
        onConfirm: () => {
          // Recarrega a página para garantir que todos os serviços (Supabase, Sync, etc) 
          // sejam reinicializados com as novas flags de blindagem técnica.
          sessionStorage.setItem('__gbr_allow_reload', 'true');
          window.location.reload();
        }
      });
    } catch (error) {
      logger.error('Erro ao trocar modo de banco de dados:', error);
      setModalConfig({
        isOpen: true,
        title: 'Erro na Troca de Modo',
        message: 'Não foi possível alternar o modo de banco de dados com segurança. Tente novamente.',
        type: 'error'
      });
    } finally {
      setIsSyncing(false);
    }
  };

  /**
   * CARGA LOCAL → MODO LOCAL.
   *
   * A carga de planilha (e a restauração de backup) do Gestor de Base grava na
   * BASE LOCAL do dispositivo — é essa base que o Gestor conta ao mostrar os
   * ativos do contrato. Se o app estivesse em "Base Oficial", a Unidade
   * Operacional e o Inventário liam a nuvem e a tela dizia "nenhum dado
   * importado" com a base local cheia (ex.: 7.061 ativos do CICOPAL).
   *
   * Aqui o modo acompanha onde os dados estão e o inventário é recarregado na
   * hora, sem reload do app.
   */
  const handleLocalBaseLoaded = async (info: { count: number; tenantids: string[] }) => {
    const switched = databaseMode !== DatabaseMode.INTERNAL;
    if (switched) {
      logger.info('>>> [ModeSwitch] Carga na base local detectada. Alternando para BASE LOCAL.');
      setDatabaseMode(DatabaseMode.INTERNAL);
      localStorage.setItem('app_database_mode', DatabaseMode.INTERNAL);
    }

    const loaded = await loadInventory(DatabaseMode.INTERNAL);
    if (loaded && loaded.assets.length > 0) {
      setInventory(loaded);
    } else {
      // Fallback: o guard de soberania pode recusar o loadInventory quando o
      // arquivo físico está bloqueado, mas a carga acabou de gravar no Dexie.
      const assets = await sqliteService.getAllAssets();
      if (assets.length > 0) {
        const companies = Array.from(new Set(
          assets.map((a) => String((a as { filial?: unknown }).filial ?? '').toUpperCase().trim()).filter(Boolean)
        ));
        setInventory(prev => ({
          ...prev,
          databaseMode: DatabaseMode.INTERNAL,
          assets: assets as unknown as Asset[],
          companies
        }));
      }
    }

    setIsDataLoaded(true);
    setSqliteStatus('ACTIVE');
    setRefreshVersion(prev => prev + 1);

    if (switched) {
      setModalConfig({
        isOpen: true,
        title: 'Operando na Base Local',
        message: `A carga de ${info.count.toLocaleString('pt-BR')} ativos foi gravada na base deste dispositivo` +
          `${info.tenantids[0] ? ` (contrato ${info.tenantids[0]})` : ''}. ` +
          'O sistema passou para o modo BASE LOCAL para que a Unidade Operacional e o Inventário leiam esses ativos. ' +
          'Para operar na Base Oficial, espelhe a base para a nuvem e troque o modo em Gestão e Manutenção.',
        type: 'success'
      });
    }
  };

  /**
   * SELO AUTOMÁTICO AO ENTRAR NA BASE LOCAL.
   *
   * A blindagem («Pronto para Campo») passou a acompanhar o modo: escolher a
   * Base Local sela o aparelho nos bastidores, sem botão técnico e sem clique
   * extra. O invariante é verificado aqui — o modo local tem de estar gravado
   * antes de selar, para nunca existir blindagem com a Base Oficial ativa.
   */
  const applyLocalSovereigntySeal = async (origem: string) => {
    if (localStorage.getItem('app_database_mode') !== DatabaseMode.INTERNAL) {
      logger.warn('>>> [Soberania] Selo recusado: o modo gravado não é a Base Local.');
      return;
    }
    if (isSovereigntyLocked(localStorage)) return;

    let contarAtivos = 0;
    try {
      contarAtivos = await sqliteService.getAssetCount();
    } catch (err) {
      logger.warn('>>> [Soberania] Não foi possível contar os ativos para o selo:', err);
    }

    const integrityKey = sealSovereignty(localStorage, contarAtivos);
    if (!integrityKey) return;

    notifySovereigntyChanged();
    logger.info(`>>> [Soberania] Blindagem aplicada automaticamente (${origem}).`);
    void logAuditEvent({
      user_email: user?.email || 'unknown',
      action: 'UPDATE',
      table_name: 'config',
      details: 'Blindagem física aplicada automaticamente na troca para Base Local',
      tenantid: user?.tenantid || readSessionTenantId() || ''
    });

    // A validação de soberania fecha com a gravação física no disco.
    try {
      await sqliteService.forceSync();
    } catch (err) {
      logger.warn('>>> [Soberania] Disk flush após selar falhou:', err);
    }
  };

  /**
   * Pedido de troca de modo vindo do hub (painel DADOS).
   *
   * A decisão é única (`planBaseModeSwitch`): mesmo modo, build sem chaves,
   * offline, desbloqueio guiado ou troca. O que o utilizador vê corresponde ao
   * que o App executa — e nenhum caminho altera a blindagem «pela metade»:
   *   • Base Oficial offline → recusa, blindagem e modo intactos;
   *   • Base Oficial blindada → UM modal e, ao confirmar, desbloqueio +
   *     auditoria + troca na mesma sequência;
   *   • Base Local → troca imediata e selo automático (funciona offline).
   */
  const handleRequestDatabaseModeSwitch = (mode: DatabaseMode) => {
    const atual = databaseMode === DatabaseMode.INTERNAL ? 'Base Local' : 'Base Oficial (Nuvem)';
    const destino = mode === DatabaseMode.INTERNAL ? 'Base Local' : 'Base Oficial (Nuvem)';

    const plan = planBaseModeSwitch({
      current: databaseMode,
      target: mode,
      hasCloudKeys: !isInternalMode,
      isOnline: navigator.onLine,
      isLocked: isSovereigntyLocked(localStorage)
    });

    if (plan.action === 'same') {
      setModalConfig({
        isOpen: true,
        title: 'Modo já ativo',
        message: `O sistema já está operando na ${atual}.`,
        type: 'info'
      });
      return;
    }

    if (plan.action === 'missing-keys') {
      setModalConfig({
        isOpen: true,
        title: 'Base Oficial indisponível',
        message: 'Este build não foi compilado com as chaves do Supabase (VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY). A Base Oficial só pode ser aberta em um APK/versão web com essas chaves configuradas. O sistema continua na Base Local.',
        type: 'warning'
      });
      return;
    }

    // BLINDAGEM FÍSICA × NUVEM: o selo «Pronto para Campo» suspende a
    // sincronização e mantém o app na Base Local. A regra do PR #204 vive agora
    // dentro do plano: com o aparelho blindado `planBaseModeSwitch` nunca
    // devolve `switch` para a nuvem — devolve `unseal-and-switch`, que só troca
    // depois de uma confirmação explícita e com a remoção do selo na auditoria.
    // Este ramo é o caso sem rede, que recusa a troca sem tocar no modo nem na
    // blindagem.
    if (plan.action === 'offline') {
      setModalConfig({
        isOpen: true,
        title: 'Sem internet',
        message: 'Você está sem internet. Conecte-se a uma rede de dados ou Wi-Fi para acessar a Base Oficial. ' +
          'Nada foi alterado: a base local, o modo atual e a blindagem continuam como estavam.',
        type: 'warning'
      });
      return;
    }

    if (plan.action === 'unseal-and-switch') {
      setModalConfig({
        isOpen: true,
        title: 'Conectar à Base Oficial?',
        message: 'Este aparelho está com a blindagem local ativa para trabalhar em campo. ' +
          'Para usar a Base Oficial, essa blindagem será pausada e o sistema passará a sincronizar com a nuvem pela sua internet. ' +
          'Sua base local, as fotos e o histórico continuam guardados no aparelho. Deseja conectar agora?',
        type: 'confirm',
        confirmText: 'Conectar',
        onConfirm: () => {
          const removida = unsealSovereignty(localStorage);
          let auditoriaDoDesbloqueio: Promise<unknown> | undefined;
          if (removida) {
            notifySovereigntyChanged();
            logger.info('>>> [Soberania] Blindagem removida automaticamente na troca para Base Oficial.');
            auditoriaDoDesbloqueio = logAuditEvent({
              user_email: user?.email || 'unknown',
              action: 'UPDATE',
              table_name: 'config',
              details: 'Blindagem física removida automaticamente na troca para Base Oficial',
              tenantid: user?.tenantid || readSessionTenantId() || ''
            });
          }
          // Mesma sequência, sem segundo modal: ativa a Base Oficial já. A
          // auditoria do desbloqueio segue como pendência do fecho — fica
          // gravada antes de o app reiniciar.
          void handleUpdateDatabaseMode(mode, {
            silentSuccess: true,
            pendingAudit: auditoriaDoDesbloqueio
          });
        }
      });
      return;
    }

    if (mode === DatabaseMode.INTERNAL) {
      // Offline-first: voltar para a Base Local não pede rede nem confirmação;
      // o selo automático entra no executor, com o modo local já gravado.
      void handleUpdateDatabaseMode(mode, { sealSovereignty: true });
      return;
    }

    setModalConfig({
      isOpen: true,
      title: `Trocar para ${destino}?`,
      message: `O trabalho da ${atual} fica guardado neste aparelho e sobe para a ${destino} ao sincronizar (cartão «Enviar» / sincronização automática). ` +
        'Na Base Oficial os dados vêm da nuvem e exigem sessão autenticada no Supabase — se ainda não autenticou, você verá a base vazia até fazer login. ' +
        'Deseja continuar?',
      type: 'confirm',
      onConfirm: () => {
        // `mode` já não é INTERNAL aqui, mas o selo pode ter entrado entre
        // abrir o diálogo e confirmar (outra aba, evento de soberania): a Base
        // Oficial nunca ativa com o aparelho blindado. Regra do PR #204,
        // aplicada no último passo antes de o modo ser gravado.
        if (isSystemLocked()) {
          setModalConfig({
            isOpen: true,
            title: 'Blindagem ativa — Base Oficial bloqueada',
            message: 'Este aparelho está blindado («Pronto para Campo») e a blindagem suspende a sincronização com a nuvem. ' +
              'Enquanto ela estiver ativa, o app opera na Base Local e a Base Oficial não pode ser ativada. ' +
              'Peça a troca outra vez: com o selo ativo, o app pede confirmação e remove a blindagem com registo de auditoria. ' +
              'Nada foi alterado: o modo atual e a base local continuam intactos.',
            type: 'warning'
          });
          return;
        }
        handleUpdateDatabaseMode(mode);
      }
    });
  };

  const handleResetGPS = () => {
    localStorage.removeItem('gbr_gps_bypass');
    setModalConfig({
      isOpen: true,
      title: 'GPS Resetado',
      message: 'O bypass de GPS foi removido. O sistema tentará obter a localização real na próxima operação.',
      type: 'success'
    });
  };

  const handleToggleGpsBypass = (val: boolean) => {
    localStorage.setItem('gbr_gps_bypass', String(val));
    updateConfig({ isFieldMode: val }); 
    window.location.reload(); 
  };

  const popScreen = useCallback(() => {
    setHistory(prev => {
      // Regra única (`historicoAposVoltar`): recua um passo no histórico; sem
      // histórico, a raiz da trilha é o CONTRATO DE TRABALHO — nunca a tela
      // legada de módulos (`/modules`), que antecede o contrato e deixaria o
      // utilizador fora do contexto que já escolheu.
      const newHistory = historicoAposVoltar(prev);
      const newScreen = newHistory[newHistory.length - 1];
      logger.info(`>>> [Navigation] Popping screen back to: ${newScreen}`);
      if (newScreen !== AppScreen.ASSET_DETAIL) {
        setSelectedAssets([]);
      }
      return newHistory;
    });
  }, [setHistory]);

  // VOLTAR da configuração da unidade (âncora GPS e campanha): a raiz da
  // trilha é o CONTRATO DE TRABALHO. O `popScreen` genérico devolvia a tela
  // intermediária do histórico (lista de unidades) e, quando o histórico tinha
  // sido reconstruído (boot guard / login), caía no hub da filial — a tela
  // "Auditoria Inteligente" — sem unidade escolhida. O retorno aqui é
  // explícito: volta para a ocorrência mais recente do contrato e descarta as
  // telas de configuração que estavam por cima.
  const returnToWorkContext = useCallback(() => {
    setScreenParams(null);
    setHistory(prev => {
      const lastContract = prev.lastIndexOf(AppScreen.WORK_CONTEXT_SELECTION);
      if (lastContract >= 0) {
        logger.info('>>> [Navigation] Voltar da configuração da unidade para o CONTRATO DE TRABALHO.');
        return prev.slice(0, lastContract + 1);
      }
      logger.info('>>> [Navigation] Voltar da configuração da unidade sem contrato no histórico: abrindo o CONTRATO DE TRABALHO.');
      return [...prev, AppScreen.WORK_CONTEXT_SELECTION];
    });
  }, [setHistory]);

  const handleUpdateUnitConfigs = useCallback((configs: UnitConfig[]) => {
    setInventory(prev => ({ ...prev, unitConfigs: configs }));
    setUnitConfigs(configs);
    refreshCampaigns();
  }, [refreshCampaigns]);

  const completeOnboarding = useCallback(() => {
    try {
      logger.info("Finalizando onboarding - Início da função");
      
      // 1. Persistência imediata
      localStorage.setItem('app_onboarding_completed', 'true');
      logger.info("Finalizando onboarding - LocalStorage persistido");
      
      // 2. Atualização de estado
      setInventory(prev => {
        logger.info("Finalizando onboarding - Atualizando estado do inventário");
        const newState = { ...prev, hasCompletedOnboarding: true };
        // SÓ CONFIGURAÇÃO: o onboarding muda uma flag do estado, não os ativos.
        saveInventory(newState, undefined, false, true)
          .catch(e => logger.error('Erro ao salvar no IndexedDB:', e));
        return newState;
      });
      
      // 3. Navegação forçada se necessário
      const currentScreen = history[history.length - 1];
      if (currentScreen === AppScreen.ONBOARDING || currentScreen === AppScreen.LOGIN) {
        logger.info("Finalizando onboarding - Redirecionando usuário para MODULE_SELECTION");
        setHistory([AppScreen.MODULE_SELECTION]);
      }
    } catch (error) {
      logger.error("Erro crítico no completeOnboarding:", error);
    }
  }, [history, setHistory]);

  // ---------------------------------------------------------------------------
  // FILA DE ENVIO À NUVEM (coalescida, fora do caminho visual)
  // ---------------------------------------------------------------------------
  // Tela C: cada conferência disparava o seu próprio upsert e, no fim, pedia um
  // recarregamento completo da base (dois effects a reler os ativos da unidade).
  // Agora o Dexie e o estado visual são escritos no toque; este buffer junta as
  // confirmações de uma janela curta num único lote e, quando o Postgres aceita,
  // marca `_is_synced = 1` localmente — é isso que apaga "PENDENTE NUVEM".
  const cloudQueueRef = useRef<Map<string, Asset>>(new Map());
  const cloudQueueTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flushCloudQueueRef = useRef<() => Promise<void>>(async () => {});
  const CLOUD_FLUSH_DELAY_MS = 1200;
  // Guarda de cópias (utils/cloudPushGuard): enquanto a base local tiver cópias
  // a fila fica retida e o recuo cresce — 1,2 s só repetia o mesmo aviso.
  const cloudBlockedBackoffRef = useRef<number>(0);
  // Sem sessão da nuvem não há envio possível. A fila pára e espera o login:
  // sem esta marca o ciclo repetia o lote a cada 5 s, cada repetição disparava
  // o aviso «sem sessão» de novo e o operador via uma fila que nunca sossega.
  const cloudSessionBlockedRef = useRef<boolean>(false);

  const scheduleCloudFlush = useCallback((delayMs: number = CLOUD_FLUSH_DELAY_MS) => {
    if (cloudSessionBlockedRef.current) return;
    if (cloudQueueTimerRef.current) return;
    cloudQueueTimerRef.current = setTimeout(() => {
      cloudQueueTimerRef.current = null;
      void flushCloudQueueRef.current();
    }, delayMs);
  }, []);

  const flushCloudQueue = useCallback(async () => {
    if (cloudQueueTimerRef.current) {
      clearTimeout(cloudQueueTimerRef.current);
      cloudQueueTimerRef.current = null;
    }
    // SUPABASE_PLUS é o modo em memória com credenciais presentes: exigir a
    // igualdade exacta a 'SUPABASE' desligava a fila nesse arranque.
    if (!databaseMode.startsWith('SUPABASE')) {
      cloudQueueRef.current.clear();
      return;
    }
    const pending = Array.from(cloudQueueRef.current.values());
    cloudQueueRef.current.clear();
    if (pending.length === 0) return;

    try {
      const synced = await syncAssetsToCloudAndMark(pending, user?.tenantid);
      const syncedSet = new Set(synced.map(String));
      if (syncedSet.size > 0) {
        // Envio aceito: o episódio de bloqueio fecha — o próximo recomeça o
        // recuo e volta a avisar. (Sem ids aceitos nada foi enviado: offline.)
        cloudBlockedBackoffRef.current = 0;
        resetCloudPushBlockedNotice();
        const mark = (a: Asset) => (syncedSet.has(String(a.id)) ? marcarSincronizadoLocal(a) : a);
        // Patch local do estado: sem setRefreshVersion, sem reler a base inteira.
        setInventory(prev => ({ ...prev, assets: prev.assets.map(mark) }));
        setSqliteUnitAssets(prev => prev.map(mark));
        logger.info(`>>> [Sync Queue] ${synced.length}/${pending.length} ativos confirmados na nuvem e marcados como sincronizados.`);
      }
      const unsent = pending.filter(a => !syncedSet.has(String(a.id)));
      if (unsent.length > 0) {
        // Offline (syncAssetsToCloud devolve []): fica em fila e só volta com o
        // evento `online` — sem temporizador a bater na rede a cada 1,2 s.
        unsent.forEach(a => cloudQueueRef.current.set(String(a.id), a));
        if (navigator.onLine) scheduleCloudFlush();
      }
    } catch (err) {
      pending.forEach(a => cloudQueueRef.current.set(String(a.id), a));
      if (err instanceof CloudPushPolicyError) {
        // Política, não rede: a fila espera em vez de repetir a cada 1,2 s.
        const delay = nextCloudPushBlockedBackoff(cloudBlockedBackoffRef.current);
        cloudBlockedBackoffRef.current = delay;
        logger.warn(
          `>>> [Sync Queue] Envio bloqueado por cópias locais; nova tentativa em ${Math.round(delay / 1000)} s.`
        );
        if (navigator.onLine) scheduleCloudFlush(delay);
        return;
      }
      if (err instanceof SessaoNuvemAusenteError) {
        // SESSÃO AUSENTE: não é falha de rede. O lote já foi devolvido à fila e
        // aqui ele espera — sem recuo, sem nova tentativa, sem martelar a nuvem.
        // O aviso «sem sessão · entrar» sobe pelo portão do envio; quando o
        // operador entrar, `sessaoNuvemAusente` volta a falso e a fila retoma.
        cloudSessionBlockedRef.current = true;
        logger.warn('>>> [Sync Queue] Sem sessão da nuvem: envio parado e pendentes guardados até nova entrada.');
        return;
      }
      logger.warn('>>> [Sync Queue] Lote não enviado; mantido em fila para nova tentativa:', err);
      // Recuo: 5 s para não martelar a nuvem em erro persistente.
      if (navigator.onLine) scheduleCloudFlush(5000);
    }
  }, [databaseMode, user?.tenantid, scheduleCloudFlush]);

  useEffect(() => {
    flushCloudQueueRef.current = flushCloudQueue;
  }, [flushCloudQueue]);

  // Entrada nova na nuvem destranca a fila que parou por falta de sessão.
  useEffect(() => {
    if (sessaoNuvemAusente) return;
    if (!cloudSessionBlockedRef.current) return;
    cloudSessionBlockedRef.current = false;
    logger.info('>>> [Sync Queue] Sessão da nuvem presente: fila retomada.');
    if (cloudQueueRef.current.size > 0 && navigator.onLine) scheduleCloudFlush();
  }, [sessaoNuvemAusente, scheduleCloudFlush]);

  const queueCloudSync = useCallback((assets: Asset[]) => {
    if (!databaseMode.startsWith('SUPABASE') || assets.length === 0) return;
    assets.forEach(a => cloudQueueRef.current.set(String(a.id), a));
    // Com um bloqueio ativo, a fila respeita o recuo em vez de o atropelar.
    scheduleCloudFlush(cloudBlockedBackoffRef.current || undefined);
  }, [databaseMode, scheduleCloudFlush]);

  // Reenvia a fila quando a rede volta e fecha o timer no desmonte.
  // `modeRef` evita fechar o listener com o modo do arranque: em BASE LOCAL a
  // reconexão continua a gravar a base local no disco, sem interromper o ecrã.
  const databaseModeRef = useRef(databaseMode);
  useEffect(() => {
    databaseModeRef.current = databaseMode;
  }, [databaseMode]);

  useEffect(() => {
    const onOnline = () => {
      logger.info('>>> [Network Guard] Rede restaurada: retomando sincronização pendente em segundo plano.');
      if (databaseModeRef.current === DatabaseMode.INTERNAL) {
        // Base Local: não há nuvem a contactar (a blindagem suspende-a). O
        // pendente é a gravação física; falha em silêncio para não interromper
        // o operador no meio do inventário.
        void sqliteService.forceSync()
          .then(() => logger.info('>>> [Network Guard] Base Local gravada no disco após reconexão.'))
          .catch((err) => logger.warn('>>> [Network Guard] Falha ao gravar a base local após reconexão:', err));
        return;
      }
      if (cloudQueueRef.current.size > 0) void flushCloudQueueRef.current();
      // F5: a âncora marcada sem rede (ou em BASE LOCAL) sobe quando a ligação volta.
      void flushAncorasPendentes();
    };
    window.addEventListener('online', onOnline);
    return () => {
      window.removeEventListener('online', onOnline);
      if (cloudQueueTimerRef.current) clearTimeout(cloudQueueTimerRef.current);
    };
  }, []);

  const commitAssetUpdate = useCallback(async (updatedAsset: Asset, options?: { deferCloud?: boolean }): Promise<Asset> => {
    dirtyAssetsRef.current.add(String(updatedAsset.id));
    
    // Identificar a origem da transação (Código Fixo de 4 dígitos)
    let origin: TransactionOrigin | undefined;
    const currentScreen = history[history.length - 1];
    const previousScreen = history.length > 1 ? history[history.length - 2] : null;

    if (currentScreen === AppScreen.INVENTORY || previousScreen === AppScreen.INVENTORY) {
      origin = TransactionOrigin.INVENTORY;
    } else if (currentScreen === AppScreen.LABELING || previousScreen === AppScreen.LABELING) {
      origin = TransactionOrigin.LABELING;
    } else if (currentScreen === AppScreen.ACCOUNT_RECONCILIATION || previousScreen === AppScreen.ACCOUNT_RECONCILIATION) {
      origin = TransactionOrigin.ACCOUNT_RECONCILIATION;
    }

    const isReconciliationWorkflow = history.includes(AppScreen.ACCOUNT_RECONCILIATION);
    const targetLoc = isReconciliationWorkflow
      ? (updatedAsset.endereco || "")
      : (inventoryLocation 
          ? inventoryLocation.toUpperCase().trim() 
          : (updatedAsset.endereco || "").toString().toUpperCase().trim());
    
    const index = inventory.assets.findIndex(a => String(a.id) === String(updatedAsset.id));
    const existingAsset = index !== -1 ? inventory.assets[index] : null;
    const updates = { ...updatedAsset } as Asset;
    // A EDIÇÃO LOCAL NÃO ZERA O VALOR DE AQUISIÇÃO: quando o registo editado
    // chega sem valor, fica o que o aparelho já tem (regra única do pull, do
    // tempo real e da carga).
    Object.assign(
      updates,
      preservarValorDeAquisicaoLocal(
        updatedAsset as unknown as Record<string, unknown>,
        existingAsset as unknown as Record<string, unknown> | undefined
      )
    );
    // Se vier com _conferido explicitamente definido, respeitamos (para permitir desmarcar no bumerangue)
    if (updates._conferido === undefined) {
      Object.assign(updates, marcarConferido(updates._dataLeitura));
    }
    if (!updates._dataLeitura) {
      updates._dataLeitura = new Date().toISOString();
    }
    updates._auditor = user?.name || user?.username || user?.email || 'SISTEMA';
    // `origin` só existe quando o ecrã que grava é um dos que conferem; sem
    // ele, o código que o ativo já tinha fica (antes um spread apagava-o).
    updates._origemTransacao = origin ?? updates._origemTransacao;

    // O LOCAL DA CONFERÊNCIA NÃO PODE FICAR SÓ NO HISTÓRICO
    // O `targetLoc` acima já alimentava a linha de auditoria; o registo ficava
    // sem `_localMaster` quando a conferência chegava pela ficha do ativo (o
    // inventário e o lote escrevem-no no próprio patch). Resultado: data,
    // auditor e TAG preenchidos, «LOCAL ONDE FOI ENCONTRADO» vazio. Regra única
    // em `localDaConferencia`, que nunca reescreve um local já registado.
    if (isConferido(updates)) {
      const localAuditado = localDaConferencia(updates, targetLoc);
      if (localAuditado) updates._localMaster = localAuditado;
    }
    
    // Garantir que tenant e unit estão definidos de forma dinâmica
    if (!updates.tenantid) {
      updates.tenantid = user?.tenantid || readLocalTenantId() || readSessionTenantId() || '';
    }
    if (!updates.filial) {
      updates.filial = user?.filial || localStorage.getItem('filial') || sessionStorage.getItem('filial') || '';
    }
    
    // Log de Auditoria
    const historyEntry: AuditLogEntry = {
      timestamp: new Date().toISOString(),
      user: user?.name || user?.username || user?.email || 'SISTEMA',
      action: index === -1 ? 'CREATE' : 'UPDATE',
      details: `Item ${index === -1 ? 'criado' : 'atualizado'} no local ${targetLoc} via ${currentScreen}`,
      tenantid: user?.tenantid || '',
      origin: origin // Aplica o código fixo no log
    };
    updates._history = [...(updates._history || []), historyEntry];
    
    const alteredFields = new Set<string>(updates._camposAlterados || []);
    const originalValues = { ...(existingAsset?._valoresOriginais || {}) };

    // ORIGEM DO INVENTÁRIO: a tela que conferiu o item, carimbada só na
    // passagem para conferido (um item da conciliação aberto no inventário
    // continua a dizer CONCILIAÇÃO).
    const carimboDeOrigem = origemAoConferir(existingAsset, updates, origin);
    if (carimboDeOrigem._origemConferencia) {
      updates._origemConferencia = carimboDeOrigem._origemConferencia;
    }

    if (existingAsset) {
      const wasLabelingCandidate = 
        String(existingAsset.etiqueta || '').toUpperCase().includes('ETIQUETAR') || 
        String(existingAsset._plaquetaMaster || '').toUpperCase() === 'ETIQUETAR' ||
        existingAsset.TAG_INVENTARIO === TagInventario.FALTA_ETIQUETAR ||
        normalizeFlag(existingAsset._plaquetado);

      Object.keys(updates).forEach(key => {
        if (key.startsWith('_') || key === 'id' || key === 'TAG_INVENTARIO') return;
        const k = key as keyof Asset;
        if (String(updates[k]) !== String(existingAsset[k])) {
          alteredFields.add(key);
          if (originalValues[key] === undefined) {
            originalValues[key] = existingAsset[k] as string | number | boolean | null;
          }
        }
      });

      if (wasLabelingCandidate) {
        updates._plaquetado = true;
      }
    }
    updates._valoresOriginais = originalValues;
    updates._camposAlterados = Array.from(alteredFields);

    // 1) Sincronizar o estado da UI imediatamente para reatividade máxima sem travar
    setInventory(prev => {
      const newAssets = [...prev.assets];
      const idx = newAssets.findIndex(a => String(a.id) === String(updates.id));
      if (idx !== -1) {
        newAssets[idx] = updates;
      } else {
        newAssets.push(updates);
      }
      return {
        ...prev,
        assets: newAssets,
        lastUpdated: new Date().toISOString()
      };
    });

    setSqliteUnitAssets(prev => {
      const newAssets = [...prev];
      const idx = newAssets.findIndex(a => String(a.id) === String(updates.id));
      if (idx !== -1) {
        newAssets[idx] = updates;
      } else {
        const isSameUnit = String(updates.filial || '').toUpperCase().trim() === String(currentUnit || '').toUpperCase().trim();
        if (isSameUnit) {
          newAssets.push(updates);
        }
      }
      return newAssets;
    });

    setLastLocalSave(new Date().toISOString());

    // 2) Gravação assíncrona/background para o DB nativo ou Sync em nuvem
    if (databaseMode === DatabaseMode.INTERNAL) {
      logger.info(`>>> [KARDEK] Persistindo no SQLite em background sem bloquear a UI...`);
      Promise.resolve().then(async () => {
        try {
          if (existingAsset) {
            // Registrar delta de auditoria síncrona/local-first no SQLite imediatamente antes da persistência
            try {
              await auditService.logAssetChange(
                user?.email || 'SISTEMA',
                existingAsset,
                updates
              );
            } catch (auditErr) {
              logger.error(">>> [Audit Error] Erro ao registrar trilha em background:", auditErr);
            }

            const changedFields: { field: string; oldValue: string | null; newValue: string | null }[] = [];
            Object.keys(updates).forEach(key => {
              if (key.startsWith('_') || key === 'id' || key === 'TAG_INVENTARIO' || key === 'latitude' || key === 'longitude' || key === 'timestamp_gravacao') return;
              
              const oldValue = existingAsset[key as keyof Asset];
              const newValue = updates[key as keyof Asset];
              
              if (String(oldValue || '') !== String(newValue || '')) {
                changedFields.push({
                  field: key,
                  oldValue: oldValue !== undefined && oldValue !== null ? String(oldValue) : null,
                  newValue: newValue !== undefined && newValue !== null ? String(newValue) : null
                });
              }
            });

            if (changedFields.length > 0) {
              for (const change of changedFields) {
                await sqliteService.bufferFieldChange(
                  updates,
                  change.field,
                  change.oldValue,
                  change.newValue,
                  user?.email || 'SISTEMA'
                );
              }
            } else {
              await localDb.assets.put(updates, user?.email || 'SISTEMA');
            }
          } else {
            await localDb.assets.put(updates, user?.email || 'SISTEMA');
          }
          logger.info(`>>> [KARDEK] Persistido com sucesso no SQLite para id: ${updates.id}`);
        } catch (err) {
          logger.error(">>> [KARDEK] Falha ao persistir alterações no SQLite:", err);
        }
      });
    } else {
      // SUPABASE MODE: salvar localmente primeiro (local-first), depois sincronizar nuvem em background
      Promise.resolve().then(async () => {
        try {
          // 1) Persistir localmente (Dexie) — garante que dados não se perdem se a rede falhar
          if (existingAsset) {
            try {
              await auditService.logAssetChange(user?.email || 'SISTEMA', existingAsset, updates);
            } catch (auditErr) {
              logger.error(">>> [Audit Error] Erro ao registrar trilha em background:", auditErr);
            }
            const changedFields: { field: string; oldValue: string | null; newValue: string | null }[] = [];
            Object.keys(updates).forEach(key => {
              if (key.startsWith('_') || key === 'id' || key === 'TAG_INVENTARIO' || key === 'latitude' || key === 'longitude' || key === 'timestamp_gravacao') return;
              const oldValue = existingAsset[key as keyof Asset];
              const newValue = updates[key as keyof Asset];
              if (String(oldValue || '') !== String(newValue || '')) {
                changedFields.push({ field: key, oldValue: oldValue != null ? String(oldValue) : null, newValue: newValue != null ? String(newValue) : null });
              }
            });
            if (changedFields.length > 0) {
              for (const change of changedFields) {
                await sqliteService.bufferFieldChange(updates, change.field, change.oldValue, change.newValue, user?.email || 'SISTEMA');
              }
            } else {
              await localDb.assets.put(updates, user?.email || 'SISTEMA');
            }
          } else {
            await localDb.assets.put(updates, user?.email || 'SISTEMA');
          }
          logger.info(`>>> [KARDEK] Persistido localmente (Dexie) para id: ${updates.id}`);
        } catch (localErr) {
          logger.error(">>> [KARDEK] Falha ao persistir localmente:", localErr);
        }

        // 2) Envio à nuvem coalescido. Não bloqueia, não recarrega a base e não
        // duplica o pedido que a auto-sincronização já faria 3 s depois.
        if (!options?.deferCloud) queueCloudSync([updates]);
      });
    }

    return updates;
  }, [history, inventoryLocation, databaseMode, user, inventory.assets, currentUnit, queueCloudSync]);

  /**
   * Tela C: captura de GPS fora do caminho crítico. Depois do commit local o
   * registro é completado com a posição (e a entrada de auditoria) e só então
   * entra na fila da nuvem, para o Postgres receber as coordenadas corretas.
   */
  const enrichAssetWithGps = useCallback(async (baseAsset: Asset, alreadySynced = false) => {
    try {
      const metrics = await telemetryService.getDeviceMetrics();
      const isGpsBypassed = localStorage.getItem('gbr_gps_bypass') === 'true';

      // Sem leitura real não há coordenada: a âncora da unidade não é GPS do
      // ativo. O PERFIL já não decide nada aqui — admin/master lê o sensor como
      // qualquer operador; só o bypass explícito (`gbr_gps_bypass`) e a bateria
      // crítica dispensam a captura. E `persistableAssetGps` recusa qualquer
      // posição marcada como bypass (âncora), venha de onde vier.
      let loc: import('./utils/gpsUtils').GpsMediaLocation | null = null;
      if (shouldAttemptAssetGpsCapture({ bypassed: isGpsBypassed, battery: metrics.battery })) {
        // A captura corre DEPOIS do commit local, fora do caminho do toque: não
        // há razão para a cortar aos 3 s. `getCurrentLocation` já tem os seus
        // próprios limites (10 s nativo, 5 s web) e devolve `null` sem fix;
        // cortar aqui só perdia a leitura que estava prestes a chegar.
        //
        // `forceRefresh` = true: cada ativo conferido leva uma leitura nova do
        // sensor. Sem isto valia a memória de 30 s e vários ativos seguidos
        // ficavam com a coordenada do primeiro toque.
        // O desvio fixo medido no endereço (toque no canto no ecrã do contorno)
        // corrige o ponto: a média sozinha não tira um erro de sistema de 17 m.
        loc = await capturarGpsDoAtivo(lerCalibracao(inventoryLocation || '')).catch(e => {
          logger.warn('>>> [GPS] Falha na captura; registro segue sem coordenada:', e);
          return null;
        });
      } else {
        logger.info('>>> [GPS] Captura dispensada (bypass explícito ou bateria crítica): registro segue sem coordenada.');
      }

      if (!loc || !persistableAssetGps(loc)) {
        queueCloudSync([baseAsset]);
        return;
      }
      const history: AuditLogEntry[] = entradasDoHistorico(baseAsset._history);
      const lastIndex = history.length - 1;
      if (lastIndex >= 0) {
        history[lastIndex] = {
          ...history[lastIndex],
          details: `${history[lastIndex].details} [GPS: ${loc.lat.toFixed(6)}, ${loc.lng.toFixed(6)}${
            loc.desvioM ? ` · desvio ${Math.round(loc.desvioM)} m corrigido` : ''
          }]`
        };
      }

      const patch = {
        latitude: loc.lat,
        longitude: loc.lng,
        // Espelho local na grafia da nuvem: o envio prefere `latitude`, mas a
        // linha antiga guardava o ponto anterior em `gps_lat`/`gps_lng` — sem
        // esta actualização os dois pares divergiam no mesmo registo.
        gps_lat: loc.lat,
        gps_lng: loc.lng,
        // Proveniência do ponto (docs/GPS_ANCORA_E_MAPA_DE_CALOR.md §3.3): é o
        // que permite ao mapa descartar coordenadas sintéticas e ruído de rede.
        // `getCurrentLocation` só devolve leitura do sensor — o bypass é
        // recusado antes por `persistableAssetGps`.
        _gps_accuracy: loc.accuracy ?? null,
        _gps_source: 'sensor',
        _gps_at: new Date().toISOString(),
        // A altitude fica como metadado bruto; o andar NÃO sai dela — vem do
        // cadastro do ativo ou da escolha do auditor.
        _altitude_metros: loc.altitude || 0,
        _history: history
      };

      await sqliteService.patchAsset(
        String(baseAsset.tenantid || user?.tenantid || ''),
        String(baseAsset.primarykey || baseAsset.id || ''),
        patch
      );

      const patched = { ...baseAsset, ...patch, _is_synced: alreadySynced ? 1 : baseAsset._is_synced } as Asset;
      setInventory(prev => ({
        ...prev,
        assets: prev.assets.map(a => (String(a.id) === String(baseAsset.id) ? { ...a, ...patch } as Asset : a))
      }));
      setSqliteUnitAssets(prev => prev.map(a => (String(a.id) === String(baseAsset.id) ? { ...a, ...patch } as Asset : a)));

      queueCloudSync([patched]);
      logger.info(`>>> [GPS] Registro ${baseAsset.id} completado em background: ${loc.lat}, ${loc.lng}.`);
    } catch (e) {
      logger.warn('>>> [GPS] Captura em background falhou; envio do registro segue sem coordenadas:', e);
      queueCloudSync([baseAsset]);
    }
  }, [inventoryLocation, queueCloudSync, user]);

  const updateAsset = useCallback(async (updatedAsset: Asset) => {
    // ALERTA DE DUPLICIDADE DE ETIQUETA
    const newEtiqueta = String(updatedAsset.etiqueta || '').trim().toUpperCase();
    if (newEtiqueta && newEtiqueta !== 'ETIQUETAR') {
      const existing = inventory.assets.find(a => String(a.id) === String(updatedAsset.id));
      const oldEtiqueta = String(existing?.etiqueta || '').trim().toUpperCase();

      if (newEtiqueta !== oldEtiqueta) {
        const duplicate = inventory.assets.find(a => 
          String(a.id) !== String(updatedAsset.id) && 
          String(a.etiqueta || '').trim().toUpperCase() === newEtiqueta
        );
        if (duplicate) {
          setPendingAssetUpdate(updatedAsset);
          setDuplicateModalMessage(`ALERTA DE DUPLICIDADE!\n\nA etiqueta "${newEtiqueta}" já está em uso pelo item:\n"${duplicate.descricaodoativo}"\n\nDeseja continuar mesmo assim?`);
          setIsDuplicateModalOpen(true);
          return;
        }
      }
    }

    const assetWithGps = { ...updatedAsset };
    
    const existing = inventory.assets.find(a => String(a.id) === String(updatedAsset.id));
    const isNew = !existing;

    // Incrementa versão para controle de concorrência (Optimistic Concurrency Control)
    const nextVersion = (updatedAsset._version || 1) + (isNew ? 0 : 1);

    // Adiciona entrada na trilha de auditoria
    const auditEntry: AuditLogEntry = {
      timestamp: new Date().toISOString(),
      user: user?.email || 'unknown',
      action: isNew ? 'INSERT' : 'UPDATE',
      details: isNew ? 'Criação de novo item' : `Alteração de campos: ${Object.keys(updatedAsset).filter(k => !k.startsWith('_')).join(', ')}`,
      tenantid: user?.tenantid,
      origin: updatedAsset._origemTransacao as TransactionOrigin | undefined
    };
    
    const assetWithHistory: Asset & Record<string, unknown> = {
      ...assetWithGps,
      // PONTO ÚNICO: toda a gravação que passa por aqui é alteração DESTE
      // aparelho, logo pendente de nuvem. Sem este reset, quem edita a ficha,
      // etiqueta, concilia ou confirma pela leitura deixava o item com
      // `_is_synced = 1` vindo do pull e o cartão dizia "Sincronizado" antes de
      // a fila enviar (ou para sempre, offline). A fila só volta a marcar 1
      // depois do upsert confirmado.
      ...marcarAlteracaoLocal(),
      currentCampaignId: inventory.currentCampaignId || assetWithGps.currentCampaignId,
      _version: nextVersion,
      _history: [...entradasDoHistorico(assetWithGps._history), auditEntry],
      _auditor: user?.email || assetWithGps._auditor,
      _dataLeitura: new Date().toISOString()
    };

    // Commit local + estado visual imediatamente; GPS e nuvem não bloqueiam o
    // toque. A captura de posição corre depois e completa o registro.
    const committed = await commitAssetUpdate(assetWithHistory, { deferCloud: isConferido(updatedAsset) });
    dirtyAssetsRef.current.add(String(assetWithHistory.id));

    // Ponto manual (pino no satélite) prevalece: editar a ficha não volta a
    // pedir GPS ao sensor e não apaga o ajuste feito pelo auditor.
    if (isConferido(updatedAsset) && !temPontoManual(updatedAsset)) {
      void enrichAssetWithGps(committed, Boolean(updatedAsset._is_synced));
    }
  }, [inventory.assets, commitAssetUpdate, user, enrichAssetWithGps, inventory.currentCampaignId]);

  const unitizeAsset = useCallback(async (parentAsset: Asset, numberOfUnits: number, percentages?: number[]) => {
    if (numberOfUnits < 2) return;

    const newAssets: Asset[] = [];
    const timestamp = new Date().toISOString();
    const auditor = user?.name || user?.username || user?.email || 'AUDITOR';

    // Campos de valor que devem ser rateados
    const valueFields = [
      '_valor_aquisicao',
      '_valor_residual',
      '_depreciacao_acumulada',
      '_perda_impairment',
      '_valor_recuperavel',
      '_valor_justo',
      '_valor_em_uso'
    ] as const;

    // Função auxiliar para rateio com ajuste de arredondamento na última unidade
    const calculateSplit = (total: number, units: number, index: number, pcts?: number[]) => {
      if (pcts && pcts.length === units) {
        // Rateio por Percentual
        const pct = pcts[index] / 100;
        const val = Math.round(total * pct * 100) / 100;
        
        if (index === units - 1) {
          // Ajuste fino na última unidade para bater o total exato
          let sumPrevious = 0;
          for (let j = 0; j < units - 1; j++) {
            sumPrevious += Math.round(total * (pcts[j] / 100) * 100) / 100;
          }
          return Math.round((total - sumPrevious) * 100) / 100;
        }
        return val;
      }

      // Rateio Igual (Default)
      const baseValue = Math.floor((total / units) * 100) / 100;
      if (index === units - 1) {
        // Última unidade recebe a diferença de arredondamento
        return Math.round((total - (baseValue * (units - 1))) * 100) / 100;
      }
      return baseValue;
    };

    // 1. Marcar o pai como unitarizado (Valor contábil do pai permanece para histórico, mas ele sai do giro)
    const updatedParent: Asset = {
      ...parentAsset,
      _is_unitized: true,
      ...marcarConferido(timestamp),
      // Unitarizar altera o pai neste aparelho: pendente de nuvem como qualquer
      // outra conferência (o pai sai do giro e sobe unitarizado).
      ...marcarAlteracaoLocal(timestamp),
      _auditor: auditor,
      TAG_INVENTARIO: TagInventario.CONFERIDO,
      _history: [
        ...entradasDoHistorico(parentAsset._history),
        {
          timestamp,
          user: auditor,
          action: 'UNITARIZAÇÃO',
          details: `Ativo desmembrado em ${numberOfUnits} unidades. Método: ${percentages ? 'Percentual' : 'Igual'}.`
        }
      ]
    };

    // 2. Criar os filhos com rateio de valores
    for (let i = 0; i < numberOfUnits; i++) {
      const childId = `UNIT-${parentAsset.id}-${i + 1}-${Date.now()}`;
      
      // Inicializa o objeto do filho
      const child: Asset = {
        ...parentAsset,
        id: childId,
        _parent_id: parentAsset.id,
        _isNew: true,
        _conferido: false,
        // A unidade criada não nasce conferida: herdar o `status` CONFERIDO do
        // pai fazia o envio gravá-la conferida na nuvem (o status é marcador).
        status: statusAoDesmarcar(parentAsset.status),
        etiqueta: 'ETIQUETAR',
        qt: 1,
        _plaquetaMaster: 'ETIQUETAR',
        _dataLeitura: undefined,
        _auditor: undefined,
        TAG_INVENTARIO: TagInventario.FALTA_ETIQUETAR,
        _history: [
          {
            timestamp,
            user: auditor,
            action: 'CRIAÇÃO POR UNITARIZAÇÃO',
            details: `Unidade ${i + 1} de ${numberOfUnits} gerada a partir do ativo ${parentAsset.etiqueta}. ${percentages ? `Percentual: ${percentages[i]}%` : ''}`
          }
        ]
      };

      // Rateia os campos numéricos
      valueFields.forEach(field => {
        const totalValue = Number(parentAsset[field] || 0);
        if (totalValue > 0) {
          child[field] = calculateSplit(totalValue, numberOfUnits, i, percentages);
        }
      });

      // Rateia o valor de aquisição (regra única de leitura)
      const vlrAquisicTotal = valorDeAquisicao(parentAsset);
      
      if (!isNaN(vlrAquisicTotal) && vlrAquisicTotal > 0) {
        const splitVlr = calculateSplit(vlrAquisicTotal, numberOfUnits, i, percentages);
        child.vlraquisic = typeof parentAsset.vlraquisic === 'number' ? splitVlr : Number(splitVlr.toFixed(2));
      }

      newAssets.push(child);
    }

    // 3. Atualizar estado APÓS confirmação (Pesimismo Saudável)
    setIsProcessing(true);
    try {
      if (databaseMode === DatabaseMode.INTERNAL) {
        // No modo interno salvamos os novos ativos 
        await sqliteService.bulkInsertAssets([updatedParent, ...newAssets]);
      } else {
        await syncAssetsToCloud([updatedParent, ...newAssets], user?.tenantid || '');
      }

      setInventory(prev => ({
        ...prev,
        assets: [
          ...prev.assets.map(a => String(a.id) === String(parentAsset.id) ? updatedParent : a),
          ...newAssets
        ],
        lastUpdated: timestamp
      }));

      setModalConfig({
        isOpen: true,
        title: 'Unitarização Concluída',
        message: `${numberOfUnits} novas fichas foram geradas com valores rateados (${percentages ? 'por percentual' : 'igualmente'}). O total dos filhos é 100% igual ao valor do pai.`,
        type: 'success'
      });
    } catch (err) {
      logger.error('>>> [DATABASE] Erro ao unitarizar ativo:', err);
      showModal("Erro de Unitarização", "ERRO SQL (Unitarização): " + (err instanceof Error ? err.message : String(err)), "error");
    } finally {
      setIsProcessing(false);
    }
  }, [user, databaseMode, showModal]);

  const restoreAsset = useCallback(async (assetId: string) => {
    const assetToRestore = inventory.assets.find(a => String(a.id) === String(assetId));
    if (!assetToRestore) return;

    const restoredAsset: Asset = {
      ...assetToRestore,
      _is_deleted: false,
      ...marcarAlteracaoLocal(),
      _version: (assetToRestore._version || 1) + 1,
      _history: [
        ...entradasDoHistorico(assetToRestore._history),
        {
          timestamp: new Date().toISOString(),
          user: user?.email || 'unknown',
          action: 'RESTORE',
          details: 'Restauração de ativo previamente excluído'
        }
      ]
    };

    setInventory(prev => ({
      ...prev,
      assets: prev.assets.map(a => String(a.id) === String(assetId) ? restoredAsset : a),
      lastUpdated: new Date().toISOString()
    }));

    // O restauro também tem de sobreviver ao reinício: sem esta gravação o
    // registo voltava `_is_deleted = 1` do disco e o ativo continuava apagado
    // aqui, mesmo depois de restaurado na nuvem.
    await sqliteService.bulkInsertAssets([restoredAsset]);

    if (databaseMode === DatabaseMode.SUPABASE) {
      // O restauro é a ÚNICA operação que pode dizer «vivo» sobre uma linha
      // apagada na nuvem: a guarda «exclusão vence a subida» é dispensada aqui.
      await syncAssetsToCloud([restoredAsset], user?.tenantid || '', undefined, { allowUndelete: true });
    }
  }, [inventory.assets, user, databaseMode]);

  const permanentDeleteAsset = useCallback(async (assetId: string) => {
    if (!window.confirm('Deseja realmente excluir permanentemente este ativo? Esta ação não pode ser desfeita.')) return;

    // PORTÃO DE SESSÃO: excluir é um pedido destrutivo à Nuvem. Sem sessão o
    // pedido chega como `anon`, o RLS recusa (ou apaga zero linhas) e o ativo
    // voltava no pull seguinte — com o operador a achar que já o tinha apagado.
    // A pergunta é feita antes de mexer no ecrã: nada desaparece sem a Nuvem
    // aceitar.
    if (databaseMode === DatabaseMode.SUPABASE) {
      try {
        await garantirSessaoNuvemParaEnvio();
      } catch (error) {
        if (error instanceof SessaoNuvemAusenteError) {
          showModal(
            'Sessão da Nuvem expirada',
            'A exclusão precisa da Nuvem. Entre com e-mail e senha e tente outra vez. O ativo continua na base.',
            'error'
          );
          return;
        }
        throw error;
      }
    }

    // A exclusão e a saída da lista seguem a mesma ordem: primeiro a Nuvem
    // aceita, só depois o ativo sai do ecrã. Se o pedido falhar, o ativo fica.
    if (databaseMode === DatabaseMode.SUPABASE && supabase) {
      const { error } = await supabase
        .from('assets')
        .delete()
        .eq('id', assetId);

      if (error) {
        logger.error('Erro ao excluir permanentemente:', error);
        showModal('Erro de Exclusão', 'A Nuvem não aceitou a exclusão. O ativo continua na base do aparelho.', 'error');
        return;
      }
    }

    // O REGISTO LOCAL SAI TAMBÉM. Sem esta remoção, a linha ficava no disco e o
    // ativo voltava ao reiniciar — e voltava marcado como pendente de subida,
    // porque a cópia local ainda guardava `_is_synced = 0`.
    const alvoLocal = inventory.assets.find(a => String(a.id) === String(assetId)) as unknown as
      | Record<string, unknown>
      | undefined;
    const chaveLocal = String(alvoLocal?.primarykey ?? assetId).trim();
    const contratoLocal = String(alvoLocal?.tenantid ?? user?.tenantid ?? '');
    try {
      await sqliteService.deleteLocalAssetByPrimaryKey(chaveLocal, contratoLocal);
    } catch (error) {
      logger.error('Erro ao apagar o registo local do ativo:', error);
      showModal(
        'Exclusão incompleta',
        'A Nuvem aceitou a exclusão, mas o registo local não saiu. Reinicie a app e tente outra vez.',
        'error'
      );
      return;
    }

    setInventory(prev => ({
      ...prev,
      assets: prev.assets.filter(a => String(a.id) !== String(assetId)),
      lastUpdated: new Date().toISOString()
    }));
  }, [databaseMode, showModal, inventory.assets, user]);

  const deleteAsset = useCallback(async (assetId: string) => {
    const isAdmin = user?.role === UserRole.ADMIN || user?.role === UserRole.MASTER || user?.isAdmin || user?.email?.toLowerCase() === ADMIN_EMAIL.toLowerCase();
    
    if (!isAdmin) {
      showModal("Permissão Negada", "Apenas administradores podem excluir ativos.", "error");
      return;
    }

    const assetToDelete = inventory.assets.find(a => String(a.id) === String(assetId));
    if (!assetToDelete) return;

    // Soft Delete: Marca como deletado e incrementa versão
    const deletedAsset: Asset = {
      ...assetToDelete,
      _is_deleted: true,
      // Toque deste aparelho: fica `_is_synced = 0` até a nuvem aceitar a
      // exclusão, para a fila de fundo voltar a tentar se este envio falhar.
      ...marcarAlteracaoLocal(),
      _version: (assetToDelete._version || 1) + 1,
      _dataLeitura: new Date().toISOString(),
      _auditor: user?.email || 'unknown'
    };

    // Log de Auditoria
    const auditEntry: AuditLogEntry = {
      timestamp: new Date().toISOString(),
      user: user?.email || 'unknown',
      action: 'DELETE',
      details: 'Exclusão lógica (Soft Delete) do ativo',
      tenantid: user?.tenantid
    };
    deletedAsset._history = [...entradasDoHistorico(deletedAsset._history), auditEntry];

    setIsProcessing(true);
    try {
      // 1. TENTA SALVAR NO BANCO PRIMEIRO
      // A gravação local acontece nos DOIS modos: o `saveInventory` seguinte
      // grava só os ativos que ficaram na lista e não apaga esta linha. Sem
      // ela, o registo voltava `_is_deleted = 0` do disco ao reiniciar e o
      // envio seguinte ressuscitava-o na nuvem.
      await sqliteService.bulkInsertAssets([deletedAsset]);

      if (databaseMode !== DatabaseMode.INTERNAL) {
        // Sobe a exclusão (`is_deleted`) para os outros aparelhos a receberem
        // no pull delta.
        await syncAssetsToCloud([deletedAsset], user?.tenantid);
        
        // Log de Auditoria Global
        await logAuditEvent({
          user_email: user?.email || 'unknown',
          action: 'DELETE',
          table_name: 'assets',
          record_id: assetId,
          old_data: assetToDelete,
          details: `Exclusão lógica do ativo: ${assetToDelete.etiqueta} - ${assetToDelete.descricaodoativo}`,
          tenantid: user?.tenantid || readSessionTenantId() || ''
        });
      }

      // 2. SÓ ATUALIZA A UI APÓS CONFIRMAÇÃO DO BANCO
      setInventory(prev => ({
        ...prev,
        assets: prev.assets.filter(a => String(a.id) !== String(assetId)),
        lastUpdated: new Date().toISOString()
      }));

      // Se estiver no detalhe do ativo, volta
      if (history[history.length - 1] === AppScreen.ASSET_DETAIL) {
        popScreen();
      }
      
      logger.info(`>>> [DATABASE] Exclusão confirmada para id: ${assetId}`);
    } catch (err) {
      logger.error('>>> [DATABASE] Falha ao excluir ativo:', err);
      showModal("Erro de Exclusão", "ERRO SQL (Exclusão): " + (err instanceof Error ? err.message : String(err)), "error");
    } finally {
      setIsProcessing(false);
    }
  }, [inventory, user, databaseMode, history, popScreen, showModal]);

  const bulkUpdateAssets = useCallback(async (ids: string[], manualUpdates?: Partial<Asset>) => {
    const idSet = new Set(ids.map(id => String(id)));

    // O endereço do inventário (o mesmo que a tela tem aberto via
    // `selectedLocation` → `setInventoryLocation`) é o alvo de `_localMaster`
    // e da TAG abaixo. Sem ele, `targetLoc` cai no endereço de CADA item e a
    // TAG vira CONFERIDO no endereço de origem em vez de ADOTADO.
    if (!inventoryLocation && !history.includes(AppScreen.ACCOUNT_RECONCILIATION)) {
      logger.warn('>>> [Lote] Endereço do inventário não definido: a TAG será calculada contra o endereço de cada item (risco de CONFERIDO em vez de ADOTADO).');
    }
    const isReconciliationWorkflow = history.includes(AppScreen.ACCOUNT_RECONCILIATION);
    
    // Identificar a origem da transação (Código Fixo de 4 dígitos)
    let origin: TransactionOrigin | undefined;
    const currentScreen = history[history.length - 1];
    const previousScreen = history.length > 1 ? history[history.length - 2] : null;

    if (currentScreen === AppScreen.INVENTORY || previousScreen === AppScreen.INVENTORY) {
      origin = TransactionOrigin.INVENTORY;
    } else if (currentScreen === AppScreen.LABELING || previousScreen === AppScreen.LABELING) {
      origin = TransactionOrigin.LABELING;
    } else if (currentScreen === AppScreen.ACCOUNT_RECONCILIATION || previousScreen === AppScreen.ACCOUNT_RECONCILIATION) {
      origin = TransactionOrigin.ACCOUNT_RECONCILIATION;
    }

    // Sem leitura real não há coordenada a aplicar: a âncora da unidade não é
    // GPS do ativo. O merge abaixo só escreve latitude/longitude quando existe
    // fix — coordenada vazia continua vazia, e a que já existia não é apagada.
    let gpsCoords: { lat: number; lng: number } | null = null;
    let gpsAccuracy: number | null = null;
    try {
      const metrics = await telemetryService.getDeviceMetrics();
      if (metrics.battery > 5) {
        const fix = await capturarGpsDoAtivo(lerCalibracao(inventoryLocation || ''));
        gpsCoords = persistableAssetGps(fix);
        const acc = Number(fix?.accuracy);
        gpsAccuracy = Number.isFinite(acc) && acc > 0 ? acc : null;
      } else {
        logger.warn('>>> [GPS Lote] Bloqueio crítico de GPS por bateria de', metrics.battery, '% ou inferior!');
      }
    } catch (e) {
      logger.warn('GPS não capturado para lote; segue sem coordenada:', e);
    }

    // 1. CALCULAMOS OS NOVOS OBJETOS (MERGE NÃO DESTRUTIVO)
    const updatedAssetsList: Asset[] = [];
    const allAssets = inventory.assets.map(a => {
      if (idSet.has(String(a.id))) {
        const updates: Asset & Record<string, unknown> = { 
          ...a, 
          ...(manualUpdates || {}), 
          ...(gpsCoords
            ? {
                latitude: gpsCoords.lat,
                longitude: gpsCoords.lng,
                // O trio de qualidade viaja sempre junto do ponto (§4.3 do doc de GPS).
                _gps_accuracy: gpsAccuracy,
                _gps_source: 'sensor',
                _gps_at: new Date().toISOString(),
              }
            : {}),
          // Sem ecrã de conferência identificado, preserva o código que o
          // ativo já tinha em vez de o apagar com `undefined`.
          _origemTransacao: origin ?? a._origemTransacao
        };
        // Edição local em lote também não zera o valor de aquisição: quando o
        // patch não traz valor, fica o que o aparelho já tem.
        Object.assign(
          updates,
          preservarValorDeAquisicaoLocal(
            updates as unknown as Record<string, unknown>,
            a as unknown as Record<string, unknown>
          )
        );
        
        // Garantir que tenant e unit estão definidos de forma dinâmica
        if (!updates.tenantid) {
          updates.tenantid = user?.tenantid || readLocalTenantId() || readSessionTenantId() || '';
        }
        if (!updates.filial) {
          updates.filial = user?.filial || localStorage.getItem('filial') || sessionStorage.getItem('filial') || '';
        }
        
        // Log de Auditoria para atualização em lote
        const historyEntry: AuditLogEntry = {
          timestamp: new Date().toISOString(),
          user: user?.name || user?.username || user?.email || 'SISTEMA',
          action: 'BULK_UPDATE',
          details: `Atualização em lote via ${currentScreen}: ${Object.keys(manualUpdates || {}).join(', ')}`,
          tenantid: user?.tenantid || readLocalTenantId() || readSessionTenantId() || '',
          origin: origin // Aplica o código fixo no log
        };
        updates._history = [...(updates._history || []), historyEntry];
        
        // REGRA DE OURO: Respeita o local do inventário se houver
        // O LOCAL ONDE FOI ENCONTRADO já gravado NUNCA é substituído pelo
        // endereço da base: a conciliação de contas não é auditoria de local e
        // reescrevia `_localMaster` com `endereco`, apagando-o em todos os
        // ativos confirmados em lote (2.648 conferidos, nenhum local).
        // Precedência: local do inventário aberto → local enviado pelo
        // chamador → local já gravado no ativo → endereço da base.
        const targetLoc = localDoLote(
          a,
          isReconciliationWorkflow ? '' : inventoryLocation,
          (manualUpdates as Partial<Asset> | undefined)?._localMaster
        );

        Object.assign(updates, marcarConferido());
        const carimboDoLote = origemAoConferir(a, updates, origin);
        if (carimboDoLote._origemConferencia) {
          updates._origemConferencia = carimboDoLote._origemConferencia;
        }
        updates._auditor = user?.name || user?.username || user?.email || 'SISTEMA';
        
        const wasLabelingCandidate = 
          String(a.etiqueta || '').toUpperCase().includes('ETIQUETAR') || 
          String(a._plaquetaMaster || '').toUpperCase() === 'ETIQUETAR' ||
          a.TAG_INVENTARIO === TagInventario.FALTA_ETIQUETAR ||
          normalizeFlag(a._plaquetado);

        if (wasLabelingCandidate) {
          updates._plaquetado = true;
        }

        const alteredFields = new Set<string>(updates._camposAlterados || []);
        const originalValues = { ...(a._valoresOriginais || {}) };

        if (manualUpdates) {
          Object.keys(manualUpdates).forEach(key => {
            if (key.startsWith('_') || key === 'id' || key === 'TAG_INVENTARIO') return;
            const k = key as keyof Asset;
            if (String((manualUpdates as Record<string, unknown>)[key]) !== String(a[k])) {
              alteredFields.add(key);
              if (originalValues[key] === undefined) {
                originalValues[key] = a[k] as string | number | boolean | null;
              }
            }
          });
        }
        
        if (!isReconciliationWorkflow && normalizeKey(String(a.endereco || '')) !== normalizeKey(String(targetLoc || ''))) {
          alteredFields.add('endereco');
          if (originalValues['endereco'] === undefined) {
            originalValues['endereco'] = a.endereco;
          }
        }
        updates._localMaster = targetLoc;
        // Alteração deste aparelho = pendente de nuvem. Sem este reset, um item
        // que veio do pull (_is_synced = 1) ficava marcado como "Sincronizado"
        // no cartão assim que fosse conferido — e continuava a mentir enquanto
        // estivesse offline, mesmo com a alteração ainda na fila. É a mesma
        // regra que a conferência item a item já aplicava (InventoryCard).
        updates._is_synced = 0;
        
        // O De/Para lê o ativo ANTES deste patch (`a`): depois de
        // `_localMaster = targetLoc` o endereço efetivo já é o do inventário
        // aberto e a conta dizia sempre «SEM ALTERAÇÃO» — a mudança de
        // endereço não ficava registada.
        updates.DE_PARA = deParaDaConferencia(a, targetLoc);
        
        updates.TAG_INVENTARIO = determineTag({ ...a, ...updates }, targetLoc);
        // A coluna de auditoria diz se o item foi conferido — não é o rótulo da
        // etiqueta. Gravar ali `TAG_INVENTARIO` («ETIQUETAR», «ADOTADO»…)
        // apagava a prova 'SIM' de quem já tinha conferido o ativo.
        updates.AUDITOR_STATUS_CONFERENCIA = isConferido({ ...a, ...updates }) ? 'SIM' : 'NAO';
        updates._camposAlterados = Array.from(alteredFields);
        updates._valoresOriginais = originalValues;

        updatedAssetsList.push(updates);
        return updates;
      }
      return a;
    });

    // 2. PESIMISMO SAUDÁVEL: PERSISTÊNCIA ANTES DA UI
    setIsProcessing(true);
    try {
      logger.info(`>>> [DATABASE] Iniciando persistência em lote para ${updatedAssetsList.length} itens...`);
      if (databaseMode === DatabaseMode.INTERNAL) {
        // SOBERANIA SQLITE: Transação atômica que NÃO sobrescreve dados antigos sem intenção (merge via spread)
        await sqliteService.bulkInsertAssets(updatedAssetsList);
      } else {
        // SUPABASE MODE: salvar localmente primeiro (local-first), depois sincronizar nuvem em background
        try {
          await sqliteService.bulkInsertAssets(updatedAssetsList);
          logger.info(`>>> [DATABASE] ${updatedAssetsList.length} itens persistidos localmente (Dexie) para sync posterior.`);
        } catch (localErr) {
          logger.error(">>> [DATABASE] Falha ao persistir localmente em lote:", localErr);
        }

        // Nuvem em background pelo buffer coalescido: o lote grande não segura
        // mais a UI à espera da rede (7.000 ativos = 14 pedidos de 500).
        queueCloudSync(updatedAssetsList);
        logAuditEvent({
          user_email: user?.email || 'unknown',
          action: 'BULK_UPDATE',
          table_name: 'assets',
          details: `Atualização em lote de ${ids.length} itens via ${currentScreen}: ${Object.keys(manualUpdates || {}).join(', ')}`,
          tenantid: user?.tenantid || readSessionTenantId() || '',
          origin: origin
        }).catch(syncErr => logger.warn('>>> [DATABASE] Falha ao registar auditoria do lote:', syncErr));
      }

      // 3. SÓ APÓS CONFIRMAÇÃO DO BANCO ATUALIZAMOS A UI
      setInventory(prev => ({
        ...prev,
        assets: allAssets,
        lastUpdated: new Date().toISOString(),
        status: DatabaseStatus.IN_USE
      }));
      setLastLocalSave(new Date().toISOString());
      setRefreshVersion(prev => prev + 1);
      
      // MARCA IDs como sujos para back-sync
      ids.forEach(id => dirtyAssetsRef.current.add(String(id)));
      
      logger.info(`>>> [DATABASE] Operação em lote concluída com sucesso.`);
    } catch (err) {
      logger.error('>>> [DATABASE] Falha Crítica no Lote:', err);
      showModal("Erro no Banco", `ERRO CRÍTICO NO BANCO:\n${err instanceof Error ? err.message : String(err)}`, "error");
    } finally {
      setIsProcessing(false);
    }
  }, [inventoryLocation, determineTag, user, databaseMode, history, inventory.assets, queueCloudSync, showModal]);

  const handleUpdateScannerMode = useCallback((mode: ScannerMode) => {
    setInventory(prev => ({ ...prev, scannerMode: mode }));
  }, []);

  const handleSelectAsset = useCallback((asset: Asset) => {
    // Se viemos da tela de consulta, o detalhe deve ser apenas leitura
    const currentScreen = history[history.length - 1];
    setIsReadOnlyDetail(currentScreen === AppScreen.CONSULTATION);

    // A ficha abre SOMENTE o registro tocado. Antes juntávamos todo registro
    // com a mesma `etiqueta` num "lote", e a ficha de 000753 exibia um segundo
    // item que apenas contém esse número noutro campo do cadastro. A
    // identidade do detalhe é a ETIQUETA do registro escolhido.
    setSelectedAssets([asset]);
    pushScreen(AppScreen.ASSET_DETAIL);
  }, [history, pushScreen]);

  const handleExport = () => {
    if (inventory.assets.length === 0) return;
    const wsData = inventory.assets.map(a => {
      const res: { [key: string]: string | number | boolean | null | undefined } = {};
      
      // Mapeia campos normais (PARA)
      Object.keys(a).forEach(k => { 
        if (!k.startsWith('_') && k !== 'id') {
          const val = a[k];
          const colName = `PARA_${k}`;
          if (Array.isArray(val) || (typeof val === 'object' && val !== null)) {
            res[colName] = safeStringify(val);
          } else {
            res[colName] = val as string | number | boolean | null | undefined;
          }
          // Mantém também o nome original para compatibilidade
          res[k] = res[colName];
        }
      });
      
      // Mapeia campos originais (DE)
      const originalValues = a._valoresOriginais;
      if (originalValues) {
        Object.keys(originalValues).forEach(key => {
          const val = originalValues[key];
          const colName = `DE_${key}`;
          if (Array.isArray(val) || (typeof val === 'object' && val !== null)) {
            res[colName] = safeStringify(val);
          } else {
            res[colName] = val as string | number | boolean | null | undefined;
          }
        });
      } else {
        // Se não foi alterado, o DE é igual ao PARA
        Object.keys(a).forEach(k => {
          if (!k.startsWith('_') && k !== 'id') {
            res[`DE_${k}`] = a[k] as string | number | boolean | null | undefined;
          }
        });
      }

      res['AUDITOR_LOCAL_ORIGINAL'] = a.endereco;
      res['AUDITOR_LOCAL_AUDITADO'] = a._localMaster || a.endereco;
      // A exportação é a prova que sai para fora: lê a conferência pelo mesmo
      // predicado dos ecrãs, senão um item conferido pela coluna de auditoria
      // sai como PENDENTE/NAO.
      const conferido = isConferido(a);
      res['AUDITOR_DE_PARA'] = rotuloDePara(a, conferido);
      res['AUDITOR_STATUS_CONFERENCIA'] = conferido ? 'SIM' : 'NAO';
      res['AUDITOR_TAG_REGRA_OURO'] = tagParaSaida(a);
      // REGISTRO ADOTADO: rótulo rad_<UNIDADE>_<DISPOSITIVO>_<SEQUENCIA> do item
      // criado por cópia de outra unidade (vazio em tudo o que não é adotado).
      res['AUDITOR_RAD_RECNO'] = (a.rad_recno as string | undefined) || '';
      return res;
    });
    const ws = XLSX.utils.json_to_sheet(wsData);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "INVENTARIO_AUDIT");
    XLSX.writeFile(wb, `INVENTARIO_AUDIT_${new Date().getTime()}.xlsx`);

    // Log de Auditoria na Nuvem
    if (databaseMode === DatabaseMode.SUPABASE) {
      logAuditEvent({
        user_email: user?.email || 'unknown',
        action: 'EXPORT',
        table_name: 'assets',
        details: `Exportação de ${inventory.assets.length} ativos para Excel.`,
        tenantid: user?.tenantid || readSessionTenantId() || ''
      });
    }
  };

  const handleBackup = async () => {
    const success = await backupInventory(databaseMode);
    if (success) {
      // Log de Auditoria
      logAuditEvent({
        user_email: user?.email || 'unknown',
        action: 'EXPORT',
        details: 'Backup manual do sistema realizado.',
        tenantid: user?.tenantid || readSessionTenantId() || ''
      });

      setModalConfig({
        isOpen: true,
        title: 'Backup Concluído',
        message: 'O arquivo de backup foi gerado com sucesso. Guarde-o em um local seguro.',
        type: 'info'
      });
    } else {
      setModalConfig({
        isOpen: true,
        title: 'Erro no Backup',
        message: 'Não foi possível gerar o arquivo de backup. Verifique se há dados no sistema.',
        type: 'error'
      });
    }
  };

  const handleRestore = async (file: File) => {
    const newState = await restoreInventory(file, databaseMode);
    if (newState) {
      setInventory(newState);
      setModalConfig({
        isOpen: true,
        title: 'Backup Restaurado',
        message: `O backup foi restaurado com sucesso. ${newState.assets.length} ativos carregados.`,
        type: 'info'
      });

      // Log de Auditoria na Nuvem
      if (databaseMode === DatabaseMode.SUPABASE) {
        logAuditEvent({
          user_email: user?.email || 'unknown',
          action: 'RESTORE',
          details: `Restauração de backup: ${newState.assets.length} ativos carregados.`,
          tenantid: user?.tenantid || readSessionTenantId() || ''
        });
      }
    } else {
      setModalConfig({
        isOpen: true,
        title: 'Erro na Restauração',
        message: 'Não foi possível restaurar o backup. Verifique se o arquivo é um JSON válido do sistema.',
        type: 'error'
      });
    }
  };

  const handleDownloadCloudData = async () => {
    if (databaseMode === DatabaseMode.INTERNAL) {
      setModalConfig({
        isOpen: true,
        title: 'Modo Interno',
        message: 'Você está no modo de banco de dados interno. Mude para o modo Supabase para baixar dados da nuvem.',
        type: 'info'
      });
      return;
    }

    setModalConfig({
      isOpen: true,
      title: 'Baixando Dados',
      message: 'Aguarde enquanto buscamos os dados na nuvem...',
      type: 'info'
    });

    try {
      // Ação EXPLÍCITA do dono (backup completo da nuvem): permitida sem filtro.
      // O boot/sync automático NUNCA usa allowUnscoped (muro de isolamento SRE).
      const cloudData = await fetchFullInventory(undefined, undefined, undefined, undefined, { allowUnscoped: true });
      if (cloudData && cloudData.assets && cloudData.assets.length > 0) {
        const backupData = {
          assets: cloudData.assets,
          config: cloudData.config,
          timestamp: new Date().toISOString(),
          source: 'Supabase Cloud Export'
        };

        const blob = new Blob([JSON.stringify(backupData, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `backup_nuvem_${new Date().toISOString().split('T')[0]}.json`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);

        setModalConfig({
          isOpen: true,
          title: 'Download Concluído',
          message: `Foram baixados ${cloudData.assets.length} ativos da nuvem com sucesso.`,
          type: 'success'
        });

        // Log de Auditoria na Nuvem
        if (databaseMode === DatabaseMode.SUPABASE) {
          logAuditEvent({
            user_email: user?.email || 'unknown',
            action: 'DOWNLOAD',
            details: `Download de ${cloudData.assets.length} ativos da nuvem.`,
            tenantid: user?.tenantid || readSessionTenantId() || ''
          });
        }
      } else {
        setModalConfig({
          isOpen: true,
          title: 'Nenhum Dado',
          message: 'Não foram encontrados dados na nuvem para baixar.',
          type: 'info'
        });
      }
    } catch (error) {
      const motivo = descreverErroNuvem(error);
      logger.error(`Erro ao baixar dados da nuvem: ${motivo}`, error);
      setModalConfig({
        isOpen: true,
        title: 'Erro no Download',
        message: `O download da nuvem falhou: ${motivo}`,
        type: 'error'
      });
    }
  };

  // --- Handlers de Transição e Workflow ---

  const handleClearDatabase = async () => {
    if (isSystemLocked()) {
      setModalConfig({
        isOpen: true,
        title: "Sistema Blindado",
        message: "A limpeza ou remoção da base local foi desativada. O sistema está congelado no modo 'Pronto para Campo' pelo Administrador para blindar o Auditor em campo.",
        type: "warning"
      });
      return;
    }

    try {
      const now = new Date();
      const dateStr = now.toLocaleDateString('pt-BR').replace(/\//g, '');
      const timeStr = now.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }).replace(/:/g, '');
      const unitName = selectedUnit ? selectedUnit.toUpperCase().trim() : 'GERAL';
      
      // Nome do arquivo conforme especificação: [INVENTARIO_MOBILE+KBP+DADOS+NOMEUNIDADEOPERACIONAL+DATA+HORA]
      const backupFileName = `INVENTARIO_MOBILE+KBP+DADOS+${unitName}+${dateStr}+${timeStr}`;
      
      // 1. Realiza backup automático antes de limpar
      await backupInventory(databaseMode, backupFileName);
      
      // 2. Limpa localmente (apenas a unidade selecionada se houver)
      await clearInventory(databaseMode, selectedUnit || undefined); 
      
      if (!selectedUnit) {
        await db.delete();
        await db.open();
      }
      
      // 3. FASE 1 (SRE): Nuvem Congelada. Expurgo 100% Offline via File System API
      if (databaseMode === DatabaseMode.SUPABASE) {
        logger.warn(">>> [SRE] Integração Supabase CONGELADA. Operando exclusão puramente local no disco físico.");
      }
      try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const dirHandle = (window as any).globalSreDirectoryHandle;
        if (dirHandle) {
          await dirHandle.removeEntry(`PLANILHA_${unitName}.json`);
          logger.info(`>>> [SRE] Arquivo físico PLANILHA_${unitName}.json expurgado silenciosamente.`);
        }
      } catch (ioErr) {
        logger.warn(">>> [SRE] Arquivo físico não encontrado ou já deletado:", ioErr);
      }

      // Atualiza o estado local removendo apenas os ativos da empresa limpa
      sessionStorage.setItem('app_just_cleared_data', 'true');
      
      // GBR v25: Reset de alertas e sanitização se for limpeza total
      if (!selectedUnit) {
        localStorage.setItem('app_excluded_accounts', '[]');
        sessionStorage.removeItem('isDatabaseLoaded');
        localStorage.removeItem('isDatabaseLoaded');
        // ETAPA 5b: higienização total zera os checkpoints de delta — a base
        // local ficou vazia e um pull incremental (updated_at > checkpoint)
        // nunca poderia reconstruí-la.
        clearAllSyncCheckpoints();
        setIsDatabaseLoaded(false);
        setInventory(prev => ({ 
          ...prev, 
          assets: [], 
          companies: [], 
          excludedAccounts: [],
          status: DatabaseStatus.EMPTY 
        }));
        setIntegrityFailed(false);
        setIsDataLoaded(false);
      } else {
        const normalizedSel = selectedUnit.toUpperCase().trim();
        // ETAPA 5b: limpeza de UMA unidade também invalida o checkpoint daquela
        // [tenant|filial] — a próxima sincronização da unidade refaz o pull.
        clearSyncCheckpoint(syncCheckpointKey(user?.tenantid || readSessionTenantId(), normalizedSel));
        const remainingAssets = inventory.assets.filter(a => (a.filial || '').toUpperCase().trim() !== normalizedSel);
        
        setInventory(prev => ({
          ...prev,
          assets: remainingAssets,
          companies: prev.companies.filter(c => c.toUpperCase().trim() !== normalizedSel),
          lastUpdated: new Date().toISOString(),
          status: remainingAssets.length > 0 ? DatabaseStatus.LOADED : DatabaseStatus.EMPTY
        }));

        if (remainingAssets.length === 0) {
          setSqliteStatus('EMPTY');
          sessionStorage.removeItem('isDatabaseLoaded');
          localStorage.removeItem('isDatabaseLoaded');
          setIsDatabaseLoaded(false);
          await sqliteService.setSystemStatus(DatabaseStatus.EMPTY);
        }
      }
      
      setModalConfig({
        isOpen: true,
        title: 'Limpeza Concluída',
        message: `A unidade operacional "${selectedUnit}" foi limpa com sucesso (Local${databaseMode === DatabaseMode.SUPABASE ? ' e Nuvem' : ''}). Um backup de segurança foi gerado: ${backupFileName}`,
        type: 'info'
      });
    } catch (error: unknown) {
      logger.error('Erro na limpeza do banco:', error);
      let errorMessage = 'Erro desconhecido';
      if (error instanceof Error) {
        errorMessage = error.message;
      } else if (error && typeof error === 'object') {
        const errObj = error as Record<string, unknown>;
        errorMessage = String(errObj.message || errObj.details || errObj.hint || safeStringify(error));
      }

      setModalConfig({
        isOpen: true,
        title: 'Erro na Limpeza',
        message: `Ocorreu um erro ao tentar limpar a unidade selecionada: ${errorMessage}`,
        type: 'error'
      });
    }
  };

  const isAdmin = useMemo(() => checkIsAdmin(user), [user]);

  // filteredAssetsByUnit defined above to avoid hosting temporal dead zone issues

  const handleSignatureConfirm = useCallback(async (signature: string) => {
    if (!selectedUnit) return;

    const confirmedAssets = filteredAssetsByUnit.filter(a => isConferido(a));
    if (confirmedAssets.length === 0) {
      setModalConfig({
        isOpen: true,
        title: 'Nenhum Item Conferido',
        message: 'Não há itens conferidos para assinar nesta unidade.',
        type: 'error'
      });
      return;
    }

    const now = new Date().toISOString();
    const aprovador = user?.email || 'Auditor';

    const ids = confirmedAssets.map(a => String(a.id));
    const updates: Partial<Asset> = {
      _aprovado: true,
      _dataAprovacao: now,
      _aprovador: aprovador,
      _assinatura: signature
    };

    try {
      await bulkUpdateAssets(ids, updates);
      setModalConfig({
        isOpen: true,
        title: 'Inventário Finalizado',
        message: `O inventário da unidade ${selectedUnit} foi assinado e aprovado com sucesso.`,
        type: 'success'
      });
      popScreen();
    } catch (error) {
      logger.error('Erro ao salvar assinatura:', error);
      setModalConfig({
        isOpen: true,
        title: 'Erro ao Finalizar',
        message: 'Ocorreu um erro ao tentar salvar a assinatura. Verifique sua conexão.',
        type: 'error'
      });
    }
  }, [selectedUnit, filteredAssetsByUnit, user, bulkUpdateAssets, popScreen]);
  
  // Escopo da lista = utilizador + contrato. A lista guardada carrega o escopo
  // em que nasceu, por isso uma lista de outra conta/contrato nunca é usada —
  // nem chega ao ecrã no render em que o utilizador muda.
  const activeTenant = String(user?.tenantid || '').trim().toUpperCase();
  const cloudUnitNamesScope = unitListScope(user?.email, activeTenant);
  // Só cresce: qualquer resposta de um pedido anterior é descartada.
  const cloudUnitNamesRequestRef = useRef(0);
  // A base local só dispensa a nuvem quando já responde pelas filiais DESTE
  // contrato. Booleano memoizado: o efeito depende dele (e não da identidade
  // das listas, renovada a cada leitura do SQL) para não repetir o pedido.
  const temFiliaisLocaisDoContrato = useMemo(
    () => hasFiliaisLocaisDoContrato(activeTenant, workContextFiliais, sqliteOperationalUnits),
    [activeTenant, workContextFiliais, sqliteOperationalUnits]
  );

  useEffect(() => {
    const acao = decideUnitListAction({
      storedScope: cloudUnitNames?.scope ?? null,
      scope: cloudUnitNamesScope,
      tenantid: activeTenant,
      isLocalDatabase: databaseMode === DatabaseMode.INTERNAL,
      online: navigator.onLine,
      // «Base local» só conta quando ela já diz QUAIS são as filiais DESTE
      // contrato: ativos de outro contrato (ou sem `filial`) não são uma lista
      // e não podem dispensar a consulta à nuvem.
      hasLocalBase: temFiliaisLocaisDoContrato
    });

    const lerCacheDeFiliais = (escopo: string): string | null => {
      try { return localStorage.getItem(unitNamesCacheKey(escopo)); } catch { return null; }
    };
    const guardarCacheDeFiliais = (escopo: string, nomes: string[]) => {
      try { localStorage.setItem(unitNamesCacheKey(escopo), writeUnitNamesCache(escopo, nomes)); } catch { /* sem cota: a lista em memória continua válida */ }
    };
    const usarCacheDeFiliais = (motivo: string): boolean => {
      const guardada = readUnitNamesCache(lerCacheDeFiliais(cloudUnitNamesScope), cloudUnitNamesScope);
      if (!guardada) return false;
      logger.info(`>>> [Unidades] ${motivo}: ${guardada.names.length} filial(is) servida(s) da cache de ${cloudUnitNamesScope}.`);
      setCloudUnitNames({ scope: cloudUnitNamesScope, names: guardada.names });
      setUnitNamesOrigem('cache');
      return true;
    };

    if (acao.type === 'clear') {
      const escopoAnterior = cloudUnitNames?.scope;
      setCloudUnitNames(null);
      setUnitNamesOrigem(null);
      if (escopoAnterior) {
        try { localStorage.removeItem(unitNamesCacheKey(escopoAnterior)); } catch { /* nada a limpar */ }
      }
      return;
    }

    if (acao.type === 'idle') {
      // Sem rede não há a quem perguntar: a última lista conhecida DESTE escopo
      // abre o CONTRATO em vez de uma seleção vazia. A chave e o `scope`
      // garantem que nunca é a lista de outra conta/contrato, e a base local
      // (quando já responde pelo contrato) continua a mandar.
      const cacheServe = !navigator.onLine
        && !!activeTenant
        && databaseMode !== DatabaseMode.INTERNAL
        && !temFiliaisLocaisDoContrato
        && cloudUnitNames?.scope !== cloudUnitNamesScope;
      if (cacheServe) usarCacheDeFiliais('Sem rede');
      return;
    }

    const pedido = ++cloudUnitNamesRequestRef.current;
    void fetchUnitNamesFromCloud(acao.tenant)
      .then(nomes => {
        if (cloudUnitNamesRequestRef.current !== pedido) return; // escopo anterior
        if (nomes.length > 0) {
          guardarCacheDeFiliais(cloudUnitNamesScope, nomes);
          logger.info(`>>> [Unidades] Lista de filiais do contrato carregada da nuvem: ${nomes.length} unidade(s).`);
          setCloudUnitNames({ scope: cloudUnitNamesScope, names: nomes });
          setUnitNamesOrigem('nuvem');
          setUnitNamesConsultadosEm(Date.now());
          setUnitNamesErroDeRede(null);
          return;
        }
        // Resposta sem nomes (função/paginação falharam ou contrato vazio): o
        // que já se sabia deste escopo serve melhor do que uma seleção vazia.
        if (cloudUnitNames?.scope !== cloudUnitNamesScope) usarCacheDeFiliais('Resposta sem filiais');
      })
      .catch(err => {
        setUnitNamesErroDeRede(err instanceof Error ? err.message : String(err));
        logger.warn('>>> [Unidades] Falha ao listar filiais do contrato:', err);
      });
  }, [activeTenant, cloudUnitNamesScope, cloudUnitNames, databaseMode, temFiliaisLocaisDoContrato, inventory.assets.length]);

  const fullCompaniesWithStatus = useMemo(() => {
    if (sqliteService.isImportingBatch || isImportingBatchState) {
      logger.info('>>> [fullCompaniesWithStatus] Importando em lote. Bloqueando leituras pesadas.');
      return [];
    }

    // Contrato resolvido (perfil → sessão → base): o dono global não declara
    // tenantid no perfil e a lista precisa da mesma chave usada na liberação.
    const userTenant = (user?.tenantid || currentTenantid || '').trim().toUpperCase();
    const userUnits = user?.units || (userTenant ? [userTenant] : []);
    const isAuditor = isFieldAuditorRole(user?.role);
    const assets = inventory.assets;
    
    if (assets.length === 0) {
      logger.info('>>> [fullCompaniesWithStatus] Inventory assets is empty.');
    } else {
      logger.info(`>>> [fullCompaniesWithStatus] Processing ${assets.length} assets.`);
    }

    if (inventory.companies && inventory.companies.length > 0) {
      logger.info(`>>> [fullCompaniesWithStatus] Inventory companies: ${JSON.stringify(inventory.companies)}`);
    } else {
      logger.info('>>> [fullCompaniesWithStatus] Inventory companies is empty.');
    }

    // 1. Agrupar estatísticas e campanhas por empresa em um único loop O(N)
    // Isso evita loops aninhados que causavam travamentos com grandes volumes de dados
    const companyStatsMap = new Map<string, { tenantid: string; hasData: boolean; hasActiveAssets: boolean; unitIds: Set<string>; hasAssetCampaign: boolean }>();
    
    // v24.50: Se temos unidades via SQL (Modo Interno), usamos elas como base prioritária
    if (databaseMode === DatabaseMode.INTERNAL && sqliteOperationalUnits.length > 0) {
      sqliteOperationalUnits.forEach(u => {
        const companyName = (u.filial || '').toUpperCase().replace(/_/g, ' ');
        if (!companyName) return;
        const tenant = (u.tenantid || '').toUpperCase().trim();
        companyStatsMap.set(unitContextKey(tenant, companyName), {
          tenantid: tenant,
          hasData: true,
          hasActiveAssets: (u.total || 0) > 0,
          unitIds: new Set(),
          hasAssetCampaign: false // Será verificado nos ativos abaixo se necessário
        });
      });
    }

    // Processamos os ativos para pegar campanhas e outras flags
    for (let i = 0; i < assets.length; i++) {
      const a = assets[i];
      const company = getAssetUnit(a).replace(/_/g, ' ');
      if (!company || company === 'UNIT_UNDEFINED' || company === 'UNIT UNDEFINED' || company === 'DEFAULT' || company === 'NULL' || company === 'UNDEFINED') continue;
      const tenant = String(a.tenantid || '').toUpperCase().trim();
      const statsKey = unitContextKey(tenant, company);
      
      let stats = companyStatsMap.get(statsKey);
      if (!stats) {
        stats = { tenantid: tenant, hasData: true, hasActiveAssets: false, unitIds: new Set(), hasAssetCampaign: false };
        companyStatsMap.set(statsKey, stats);
      }
      
      const status = String(a.status || '').toUpperCase();
      // REGRA v25.01: Consideramos como ativo qualquer item que não esteja baixado ou que seja 'PENDENTE' (padrão de carga)
      const isActiveStatus = status === '' || status === 'PENDENTE' || status.includes('ATIVO') || status.includes('USO') || status.includes('NOVO') || status.includes('CONFERIDO');
      
      if (!stats.hasActiveAssets && isActiveStatus) {
        stats.hasActiveAssets = true;
      }
      
      if (a._unitid) {
        stats.unitIds.add(normalizeKey(a._unitid));
      }

      if (!stats.hasAssetCampaign && !!a.currentCampaignId) {
        stats.hasAssetCampaign = true;
      }
    }

    // Pre-calculate units with direct campaigns for O(1) lookup.
    //  · `unitsWithDirectCampaign`: só ACTIVE libera o inventário;
    //  · `unitsWithRecordedCampaign`: CREATED ou ACTIVE — a campanha já existe
    //    (abre a ficha em vez do cadastro em branco).
    const unitsWithDirectCampaign = new Set<string>();
    const unitsWithRecordedCampaign = new Set<string>();
    campaigns.forEach(c => {
      // Todas as grafias da unidade (`filial`/`unit_id`/`_unitid`): comparar só
      // o primeiro campo escondia campanha gravada e o cartão pedia "criar".
      for (const key of campaignUnitKeys(c)) {
        unitsWithRecordedCampaign.add(key);
        if (isActiveCampaign(c)) unitsWithDirectCampaign.add(key);
      }
    });

    // Cache local de activação (gravado por qualquer ecrã que active campanha).
    const cachedActiveCampaignUnits = readActiveCampaignCache(
      typeof localStorage !== 'undefined' ? localStorage : null
    );

    // Pré-cálculo das unidades com âncora CONFIGURADA — é daqui que saem a
    // liberação da unidade e o chip de GPS. O pino fixado à mão no mapa
    // (`source: 'manual'`) conta: FIXAR ÂNCORA GPS é o ato administrativo que
    // configura a filial. A proveniência (`source`) não decide mais nada aqui.
    const unitsWithGps = new Set<string>();
    unitConfigs.forEach(c => {
      const uId = c.filial || c._unitid || c.unit_id;
      if (uId && isConfiguredAnchorRecord(c)) {
        const norm = normalizeKey(uId);
        unitsWithGps.add(norm);
      }
    });

    // FIX(CRITICO): leitura direta das ancoras persistidas no navegador (imune a
    // estado obsoleto do React) — logica em utils/gpsAnchors (coberta por testes).
    collectGpsAnchorsFromStorage(localStorage, sessionStorage)
      .forEach(norm => unitsWithGps.add(norm));

    if (unitConfigs.length > 0) {
      logger.info(`>>> [App] GPS Configs: ${unitConfigs.length}, Units with GPS: ${Array.from(unitsWithGps).join(', ')}`);
    }

    // 2. Definir a lista base de empresas
    const baseCompaniesSet = new Set<string>();
    if (inventory.companies) {
      inventory.companies.forEach(c => baseCompaniesSet.add(c.toUpperCase().replace(/_/g, ' ').trim()));
    }
    // Chaves compostas [tenantid+filial] entram apenas pela FILIAL (o contrato já
    // é resolvido no 4a) — nunca como nome literal com o separador.
    for (const c of companyStatsMap.keys()) {
      baseCompaniesSet.add(splitUnitContextKey(c).filial);
    }
    
    const isAdmin = user?.role === UserRole.ADMIN || user?.role === UserRole.MASTER || user?.isAdmin || (user?.email && user.email.toLowerCase() === ADMIN_EMAIL);
    
    // Unidades autorizadas do perfil aparecem mesmo sem ativos na base — regra
    // idêntica na nuvem e na BASE LOCAL (antes só valia no modo nuvem).
    if (isAuditor || isAdmin) {
      for (const u of userUnits) {
        if (u) {
          const cleanU = u.toUpperCase().replace(/_/g, ' ').trim();
          baseCompaniesSet.add(cleanU);
        }
      }
    }

    // Unidades que existem na CONFIGURAÇÃO OPERACIONAL (âncora GPS e campanha)
    // entram na lista mesmo quando a tabela de ativos do contrato ainda não foi
    // carregada — são filiais reais, com cartão para conferir/liberar. Sem isto
    // o seletor dizia «Nenhuma filial na base deste contrato» num contrato com
    // âncoras e campanhas gravadas. O escopo do auditor é aplicado no 4b.
    collectConfiguredUnitNames([unitConfigs, campaigns], userTenant).forEach(name => {
      baseCompaniesSet.add(name);
    });
    // Âncoras persistidas no aparelho (leitura durável, independente do estado
    // React) também provam a existência da filial. Só entram para ADMIN/MASTER:
    // o auditor continua limitado às unidades do perfil (filtro do 4b).
    if (isAdmin) {
      unitsWithGps.forEach(norm => baseCompaniesSet.add(norm));
    }
    
    const baseCompanies = Array.from(baseCompaniesSet);

    // 4. Agrupar e Mesclar empresas por CHAVE COMPOSTA [tenantid+filial] — o muro
    // multi-tenant: a mesma filial em contratos diferentes é uma unidade DISTINTA.
    // A normalização por nome (ex: "UNIDADE A" vs "UNIDADE_A") continua valendo DENTRO
    // do mesmo contrato.
    const mergedCompanies = new Map<string, { name: string; tenantid: string; hasData: boolean; hasActiveAssets: boolean; hasAssetCampaign: boolean }>();

    // Filtragem por permissão (Auditor) — regra única (utils/unitScope), sem
    // exceção por modo: nuvem e base local entregam exatamente as mesmas filiais.
    const isUnitAllowed = (norm: string) => isUnitInScope(user, norm, userTenant);

    // 4a. Unidades detectadas nos ativos/SQL (chave composta com tenantid real)
    companyStatsMap.forEach((stats, statsKey) => {
      const { tenantid, filial } = splitUnitContextKey(statsKey);
      const rawName = filial.replace(/_/g, ' ');
      const norm = normalizeKey(rawName);
      if (!norm) return;
      if (!isUnitAllowed(norm)) return;

      const existing = mergedCompanies.get(statsKey);
      // Preferir nome legível (sem underscore, com espaços)
      const isBetterName = !existing ||
        ((existing.name.includes('_') || !existing.name.includes(' ')) && (!rawName.includes('_') && rawName.includes(' '))) ||
        (userUnits.includes(rawName) && !userUnits.includes(existing.name));

      if (!existing || isBetterName || stats.hasData) {
        mergedCompanies.set(statsKey, {
          name: isBetterName ? rawName : (existing?.name || rawName),
          tenantid,
          hasData: (existing?.hasData || stats.hasData),
          hasActiveAssets: (existing?.hasActiveAssets || stats.hasActiveAssets || false),
          hasAssetCampaign: (existing?.hasAssetCampaign || stats.hasAssetCampaign || false)
        });
      }
    });

    // 4b. Empresas da lista base sem stats (ex.: unidades autorizadas do usuário) —
    // amarradas ao tenant do usuário logado (contrato do perfil)
    baseCompanies.forEach(company => {
      const rawName = (company || '').trim().toUpperCase().replace(/_/g, ' ');
      if (!rawName) return;
      // Chave composta vazada (ex.: "CICOPAL|010101 CICOPAL GO") — já coberta no 4a
      if (rawName.includes(UNIT_SEPARATOR)) return;
      
      const norm = normalizeKey(rawName);
      if (!norm) return;
      if (!isUnitAllowed(norm)) return;

      const key = unitContextKey(userTenant, rawName);
      if (mergedCompanies.has(key)) return;
      // Anti-fantasma: se a MESMA filial já foi detectada em QUALQUER contrato
      // (ex.: dado legado sem tenantid), não criamos uma cópia vazia do contrato
      // do usuário — ela só duplicaria a lista sem dados reais.
      const sameNameExists = Array.from(mergedCompanies.values()).some(u => normalizeKey(u.name) === norm);
      if (sameNameExists) return;
      mergedCompanies.set(key, {
        name: rawName,
        tenantid: userTenant,
        hasData: false,
        hasActiveAssets: false,
        hasAssetCampaign: false
      });
    });

    // 4c. Filiais do CONTRATO vindas da nuvem (aparelho sem base local).
    // Sem elas a seleção de filial abria vazia e o boot travava o usuário.
    const cloudNamesForScope = cloudUnitNames && cloudUnitNames.scope === cloudUnitNamesScope
      ? cloudUnitNames.names
      : [];
    cloudNamesForScope.forEach(nome => {
      const norm = normalizeKey(nome);
      if (!norm || !isUnitAllowed(norm)) return;
      const key = unitContextKey(userTenant, nome);
      if (mergedCompanies.has(key)) return;
      mergedCompanies.set(key, {
        name: nome,
        tenantid: userTenant,
        hasData: false,
        hasActiveAssets: false,
        hasAssetCampaign: false
      });
    });

    const sqlCountsMap = new Map<string, number>();
    sqliteOperationalUnits.forEach(u => {
      const key = unitContextKey(u.tenantid || '', u.filial || '');
      sqlCountsMap.set(key, (sqlCountsMap.get(key) || 0) + (u.total || 0));
    });

    const localCountsMap = new Map<string, number>();
    if (inventory.databaseMode !== DatabaseMode.INTERNAL) {
      assets.forEach(a => {
        const company = getAssetUnit(a).replace(/_/g, ' ');
        if (!company) return;
        const key = unitContextKey(String(a.tenantid || ''), company);
        localCountsMap.set(key, (localCountsMap.get(key) || 0) + 1);
      });
    }

    const result = Array.from(mergedCompanies.values()).map(unit => {
      const norm = normalizeKey(unit.name);
      const unitTenant = (unit.tenantid || '').toUpperCase().trim();
      
      // Três espelhos da mesma verdade (lista do ecrã, banco persistido e cache
      // de activação) — qualquer um liberta, para que a ordem das telas não
      // decida se o auditor entra. A comparação é tolerante a `_`/prefixo.
      const hasDirectCampaign =
        isUnitInReleaseSet(unitsWithDirectCampaign, unit.name) ||
        isUnitInReleaseSet(activeCampaignUnits, unit.name) ||
        isUnitInReleaseSet(cachedActiveCampaignUnits, unit.name);
      // Campanha já GRAVADA na filial: inclui a criada e ainda não ativada.
      const hasCampaignRecord =
        hasDirectCampaign ||
        isUnitInReleaseSet(unitsWithRecordedCampaign, unit.name) ||
        isUnitInReleaseSet(recordedCampaignUnits, unit.name);
      const hasGps = unitsWithGps.has(norm);

      let assetCount = 0;
      if (inventory.databaseMode === DatabaseMode.INTERNAL) {
        for (const [sqlKey, count] of sqlCountsMap.entries()) {
          const { tenantid: kTenant, filial: kFilial } = splitUnitContextKey(sqlKey);
          if (matchTenantUnit(unitTenant, unit.name, kTenant, kFilial)) {
            assetCount += count;
          }
        }
      } else {
        for (const [localKey, count] of localCountsMap.entries()) {
          const { tenantid: kTenant, filial: kFilial } = splitUnitContextKey(localKey);
          if (matchTenantUnit(unitTenant, unit.name, kTenant, kFilial)) {
            assetCount += count;
          }
        }
      }

      return {
        name: unit.name,
        tenantid: unit.tenantid,
        hasData: unit.hasData,
        hasActiveAssets: unit.hasActiveAssets,
        hasCampaign: hasDirectCampaign, // Só ACTIVE libera o inventário.
        hasCampaignRecord, // CREATED ou ACTIVE: a campanha já existe (ficha, não cadastro).
        hasGps,
        assetCount
      };
    });

    // REGRA DE OURO v25.01: Se o banco físico carregou ativos (assets.length > 0) mas a lista 
    // de empresas resultou vazia (talvez por filtro de permissão equivocado), forçamos
    // a inclusão de todas as unidades encontradas nos ativos para evitar o bloqueio do app.
    if (result.length === 0 && assets.length > 0) {
      logger.warn('>>> [fullCompaniesWithStatus] CRITICAL: Assets exist but no units were extracted! Applying EMERGENCY extraction.');
      const emergencyUnits = new Map<string, { name: string; tenantid: string }>();
      for (let i = 0; i < assets.length; i++) {
        const a = assets[i];
        const company = (a.filial || a._unitid || '').toString().trim().toUpperCase();
        if (company && company !== 'DEFAULT' && company !== 'NULL' && company !== '0') {
          const tenant = String(a.tenantid || '').toUpperCase().trim();
          emergencyUnits.set(unitContextKey(tenant, company), { name: company.replace(/_/g, ' '), tenantid: tenant });
        }
      }
      
      if (emergencyUnits.size > 0) {
        return Array.from(emergencyUnits.values()).map(({ name, tenantid }) => {
          const assetCount = inventory.databaseMode === DatabaseMode.INTERNAL 
            ? (sqlCountsMap.get(unitContextKey(tenantid, name)) || 0)
            : (localCountsMap.get(unitContextKey(tenantid, name)) || 0);
          return {
            name,
            tenantid,
            hasData: true,
            hasActiveAssets: true,
            hasCampaign: false,
            hasCampaignRecord: false,
            hasGps: false,
            assetCount
          };
        });
      }
    }

    const finalResult = result.filter(r => {
      const nameUpper = r.name.toUpperCase().trim();
      if (nameUpper === 'MATRIZ') {
        const otherUnitsExist = result.some(o => o.name.toUpperCase().trim() !== 'MATRIZ');
        if (otherUnitsExist) return false;
      }
      return true;
    });

    logger.info(`>>> [fullCompaniesWithStatus] Total units calculated: ${finalResult.length}`);
    return finalResult;
  }, [inventory.companies, inventory.assets, inventory.databaseMode, user, currentTenantid, campaigns, activeCampaignUnits, recordedCampaignUnits, unitConfigs, isImportingBatchState, databaseMode, sqliteOperationalUnits, cloudUnitNames, cloudUnitNamesScope]);

  // DIAGNÓSTICO DE ACESSO (PAINEL DE CONTROLE): tudo o que o ecrã mostra é decidido
  // em `utils/accessDiagnostics.ts`; aqui só se recolhem os sinais que o App já
  // tem em memória — e a chave de sessão do aparelho, que revela se recarregar
  // volta ao login.
  const accessDiagnostic = useMemo(() => {
    const nomesEmMemoria = cloudUnitNames && cloudUnitNames.scope === cloudUnitNamesScope
      ? cloudUnitNames.names.length
      : 0;

    let nomesDaCacheGuardada = 0;
    try {
      const guardada = readUnitNamesCache(localStorage.getItem(unitNamesCacheKey(cloudUnitNamesScope)), cloudUnitNamesScope);
      nomesDaCacheGuardada = guardada?.names.length ?? 0;
    } catch {
      nomesDaCacheGuardada = 0;
    }

    let sessaoPersistida = false;
    try {
      // Sessão do app (credencial local) não cria `sb-*`; a marca em
      // `sessionStorage` prova que recarregar mantém o login.
      sessaoPersistida = sessaoPersistidaNasChaves(Object.keys(localStorage)) || appManagedSession;
    } catch {
      sessaoPersistida = false;
    }

    return buildAccessDiagnostic({
      contrato: activeTenant || String(currentTenantid || '').trim().toUpperCase(),
      modo: databaseMode === DatabaseMode.INTERNAL ? 'INTERNAL' : 'SUPABASE',
      contextos: fullCompaniesWithStatus.length,
      filiaisNaBase: temFiliaisLocaisDoContrato,
      filiaisDaNuvem: unitNamesOrigem === 'nuvem' ? nomesEmMemoria : 0,
      filiaisDaCache: unitNamesOrigem === 'cache' ? nomesEmMemoria : nomesDaCacheGuardada,
      unidadesComAncora: fullCompaniesWithStatus.filter((unidade) => unidade.hasGps).length,
      unidadesComCampanha: fullCompaniesWithStatus.filter((unidade) => unidade.hasCampaign).length,
      // O mesmo ativo pode ter duas linhas (contrato do perfil + resíduo sem
      // contrato): a `primarykey` é a identidade do bem e chaves diferentes são
      // ativos diferentes. O número do ecrã é de ATIVOS, não de linhas. As
      // linhas a mais e a divisão
      // «mesma primarykey × primarykeys diferentes» vão também para o
      // diagnóstico, para o dono confirmar o caso no aparelho.
      ativosLocais: uniqueAssetsForDisplay(inventory.assets, activeTenant).length,
      linhasNoAparelho: inventory.assets.length,
      ativosRepetidos: summarizeDuplicateAssetKeys(inventory.assets),
      // De onde vem o excedente acima da nuvem: chaves com o contrato ativo ×
      // chaves que só existem sem contrato (carga antiga) × outro contrato.
      chavesDistintas: summarizeDistinctKeys(inventory.assets, activeTenant),
      nomesConsultadosEm: unitNamesConsultadosEm,
      ultimoErroDeRede: unitNamesErroDeRede,
      sessaoPersistida
    });
  }, [activeTenant, currentTenantid, databaseMode, fullCompaniesWithStatus, temFiliaisLocaisDoContrato, cloudUnitNames, cloudUnitNamesScope, unitNamesOrigem, appManagedSession, inventory.assets, unitNamesConsultadosEm, unitNamesErroDeRede]);

  // LIBERAÇÃO DA UNIDADE OPERACIONAL: âncora GPS + campanha configuradas pelo
  // admin/master liberam a unidade para o inventário do auditor. Vive em ref
  // porque o handler do contrato de trabalho (declarado antes deste memo) é
  // quem aplica a trava de entrada.
  const unitReleaseRef = useRef<UnitReleaseMap>({});

  // CATÁLOGO DE FILIAIS POR CONTRATO que o APP já conhece — a MESMA lista que
  // alimenta o mapa de liberação. O seletor de contrato recebia apenas uma
  // varredura do catálogo local, que pode vir vazia (configuração operacional
  // gravada sem contrato, base interna ainda não espelhada), e então dizia
  // «Nenhuma filial na base deste contrato» enquanto o próprio aviso apontava
  // uma filial existente. Com esta lista, cartão e liberação nunca divergem.
  const unitsByContract = useMemo(() => {
    const map: Record<string, string[]> = {};
    for (const unit of fullCompaniesWithStatus) {
      const tenantid = String(unit.tenantid || user?.tenantid || '').trim().toUpperCase();
      const name = String(unit.name || '').trim().toUpperCase();
      if (!tenantid || !name) continue;
      if (!map[tenantid]) map[tenantid] = [];
      if (!map[tenantid].includes(name)) map[tenantid].push(name);
    }
    return map;
  }, [fullCompaniesWithStatus, user?.tenantid]);


  const unitReleaseMap = useMemo(
    () =>
      buildUnitReleaseMap(
        fullCompaniesWithStatus.map(c => ({
          name: c.name,
          tenantid: c.tenantid,
          hasAnchor: c.hasGps,
          hasCampaign: c.hasCampaign,
          hasCampaignRecord: c.hasCampaignRecord
        }))
      ),
    [fullCompaniesWithStatus]
  );
  useEffect(() => {
    unitReleaseRef.current = unitReleaseMap;
  }, [unitReleaseMap]);

  const unitNames = useMemo(() => fullCompaniesWithStatus.map(c => c.name), [fullCompaniesWithStatus]);

  const unitsByTenant = useMemo(() => {
    const map = new Map<string, Set<string>>();
    
    // 1. De Ativos (Fonte mais confiável de relação: filial real)
    inventory.assets.forEach(a => {
      const t = (a.tenantid || a.GRUPO_EMPRESARIAL || '').toUpperCase();
      const u = a.filial; // Usar apenas a unidade operacional real da base
      
      if (u && u.toUpperCase() !== 'DEFAULT' && u.toUpperCase() !== 'NULL' && u !== '0') {
        if (!map.has(t)) map.set(t, new Set());
        map.get(t)!.add(u);
      }
    });

    // 2. De Usuários (Apenas para garantir que unidades já atribuídas apareçam, se forem válidas)
    users.forEach(u => {
      const t = (u.tenantid || '').toUpperCase();
      const isValidUnit = (unit: string) => {
        if (!unit) return false;
        const upper = unit.toUpperCase();
        return upper !== 'DEFAULT' && upper !== 'NULL' && upper !== '0' && upper !== t;
      };

      if (u.unitid && isValidUnit(u.unitid)) {
        if (!map.has(t)) map.set(t, new Set());
        map.get(t)!.add(u.unitid);
      }
      if (u.units) {
        u.units.forEach(unit => {
          if (isValidUnit(unit)) {
            if (!map.has(t)) map.set(t, new Set());
            map.get(t)!.add(unit);
          }
        });
      }
    });

    return map;
  }, [inventory.assets, users]);

  const availableUnits = useMemo(() => {
    const fromAssets = inventory.assets
      .map(a => getAssetUnit(a))
      .filter(u => u && u !== 'UNIT_UNDEFINED');
    const fromCompanies = inventory.companies.map(c => c.toLowerCase().replace(/\s/g, '_')).filter(Boolean);
    const fromUsers = users.flatMap(u => {
      const t = [];
      if (u.unitid) t.push(u.unitid);
      if (u.units) t.push(...u.units);
      return t;
    }).filter(Boolean);
    
    const allUnits = Array.from(new Set([...fromAssets, ...fromCompanies, ...fromUsers])) as string[];
    
    // Se a base estiver vazia, mostramos todas para permitir atribuição inicial
    if (inventory.assets.length === 0) return allUnits;
    
    // Filtrar apenas unidades que possuem ativos com status "ATIVO"
    return allUnits.filter(unit => {
      // Procurar na lista de empresas com status
      const companyInfo = fullCompaniesWithStatus.find(c => c.name.toUpperCase() === unit.toUpperCase());
      return companyInfo ? companyInfo.hasActiveAssets : false;
    });
  }, [inventory.assets, inventory.companies, users, fullCompaniesWithStatus]);

  // Auto-sync on Company Selection has been disabled per Senior Offline-First architecture.
  // The user initiates any synchronization or database loads manually via physical buttons.
  useEffect(() => {
    logger.info('>>> [Offline-First] Auto-sync e redirecionamentos automáticos desativados. Aguardando ação física do operador.');
  }, [screen]);

  // REMOVIDO (trilha única): o antigo "auto-select unit for the auditor" pulava
  // a Unidade Operacional e empurrava o auditor para o hub. Combinado com o
  // botão "Sair" do hub (que voltava para /unit), gerava o vaivém
  // UNIDADE OPERACIONAL ↔ AUDITORIA INTELIGENTE. Agora todos os perfis seguem
  // a mesma esteira: contrato (/contexto) → hub → endereço físico.

  const showCompanyHeader = !!selectedUnit && screen === AppScreen.DASHBOARD;

  const showSlimHeader = !!selectedUnit && [
    AppScreen.INVENTORY,
    AppScreen.LABELING,
    AppScreen.CONSULTATION,
    AppScreen.ASSET_DETAIL,
    AppScreen.ASSET_MAP,
    AppScreen.ACTIVE_SEARCH,
    AppScreen.ACCOUNT_RECONCILIATION,
    AppScreen.IMPAIRMENT_REPORT,
    AppScreen.SYNC_MANAGER,
    AppScreen.AUDIT_LOGS,
    AppScreen.SIGNATURE
  ].includes(screen);
  
  logger.info(">>> [MOBILE-SHIELD] Render State & Auth Check:", {
    sqliteStatus: sqliteStatus.status,
    sqliteLoading: sqliteStatus.loading,
    isInitializing,
    authLoading,
    dbInitialized,
    isInternalMode,
    isSessionValid,
    isSessionCurrentlyValid,
    isUserAuthenticated,
    hasUser: !!user,
    currentScreen: screen
  });

  if (sqliteStatus.loading || isInitializing || authLoading) {
    logger.info(">>> [MOBILE-SHIELD] Renderizando BLOCO LOADER (Splash Screen).");
    return (
      <div className="w-full h-screen bg-slate-950 flex flex-col items-center justify-center p-10 text-white font-sans">
        <div className="relative mb-10">
          <div className="w-20 h-20 border-4 border-emerald-500/10 rounded-full"></div>
          <div className="absolute top-0 left-0 w-20 h-20 border-4 border-t-emerald-500 rounded-full animate-spin"></div>
          <Building2 className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 text-emerald-500 opacity-50" size={24} />
        </div>
        <div className="flex flex-col items-center space-y-2">
          <p className="text-[10px] font-black uppercase tracking-[0.4em] text-emerald-400">Inventariador GBR {APP_VERSION_LABEL}</p>
          <p className="text-[9px] text-ink-muted font-medium uppercase tracking-[0.2em] animate-pulse">
            Carregando Ecossistema GBR...
          </p>
        </div>
      </div>
    );
  }

  logger.info(">>> [MOBILE-SHIELD] Renderizando BLOCO DA APLICAÇÃO PRINCIPAL. Screen:", screen);

  // INTERCEPTOR DE EXPIRAÇÃO DA DEMONSTRAÇÃO (PERFIL DEMO)
  if (user && user.role === ('DEMO' as unknown as UserRole) && demoService.checkDemoStatus().expired) {
    const status = demoService.checkDemoStatus();
    return (
      <div className="w-full h-screen bg-slate-950 flex flex-col items-center justify-center p-8 text-white font-sans">
        <div className="bg-red-500/10 border border-red-500/30 p-8 rounded-3xl max-w-sm w-full text-center shadow-2xl">
          <AlertTriangle size={44} className="text-red-500 mx-auto mb-4 animate-bounce" />
          <h2 className="text-sm font-black uppercase tracking-[0.2em] text-red-400 mb-2">Demonstração Expirada</h2>
          <p className="text-[11px] text-slate-300 leading-relaxed mb-6 uppercase tracking-wider font-semibold">
            {status.reason === 'days' 
              ? 'Seu período de degustação de 7 dias expirou.' 
              : `Você atingiu o limite de 30 auditorias no modo demonstração (${status.auditsCount}/30).`}
            <br />
            Para continuar utilizando o GBR Kardex de maneira profissional no galpão, realize o upgrade do seu licenciamento.
          </p>
          <div className="space-y-3">
            <button
              onClick={() => {
                // Simula upgrade de demonstração para Mobile Single
                setModalConfig({
                  isOpen: true,
                  title: 'Parabéns!',
                  message: 'Upgrade simulado realizado com sucesso! Você agora possui uma licença MOBILE SINGLE ativa ilimitada.',
                  type: 'success',
                  onConfirm: () => {
                    // Transiciona o usuário para MOBILE_SINGLE
                    const updatedUser: User = {
                      ...user,
                      role: 'MOBILE_SINGLE' as unknown as UserRole,
                      tenantid: user.id || 'MOBILE_USER',
                    };
                    setUser(updatedUser);
                    sessionStorage.setItem('app_current_user', safeStringify(updatedUser));
                    // Salva no SQLite local
                    localDb.users.add(stripUserSecrets(updatedUser) as User);
                  }
                });
              }}
              className="w-full bg-[#10B981] hover:bg-emerald-600 text-white font-black py-4 rounded-2xl text-[10px] uppercase tracking-widest transition-all hover:scale-[1.02] active:scale-95 shadow-md shadow-emerald-500/20"
            >
              Fazer Upgrade para Mobile Single (Ilimitado)
            </button>
            <button
              onClick={async () => {
                if (supabase) {
                  await supabase.auth.signOut();
                }
                sessionStorage.removeItem('app_current_user');
                clearPersistedSession();
                clearTenantContext();
                setUser(null);
                setHistory([AppScreen.LOGIN]);
              }}
              className="w-full bg-slate-900 border border-slate-800 hover:bg-slate-850 text-slate-400 font-bold py-3 rounded-2xl text-[9px] uppercase tracking-wider transition-all"
            >
              Voltar ao Login
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (bootstrapError) {
    return (
      <div className="w-full h-screen bg-[#1a0000] flex flex-col items-center justify-center p-10 text-white font-sans">
        <AlertTriangle size={48} className="text-red-600 mb-8 animate-pulse" />
        <h2 className="text-sm font-black uppercase tracking-[0.4em] mb-10 text-center">Erro de Inicialização</h2>
        <div className="bg-red-900/10 border border-red-500/20 p-6 rounded-3xl max-w-sm w-full mb-10 text-center shadow-2xl">
          <p className="text-[10px] text-red-200/70 font-medium leading-relaxed font-mono break-all mb-4">{bootstrapError.message}</p>
          <p className="text-[9px] text-yellow-200/50 uppercase tracking-wider">Abaixo, escolha recarregar a página ou executar uma limpeza geral do motor local.</p>
        </div>
        <div className="flex flex-col gap-4 w-full max-w-[240px]">
          <button 
            onClick={() => window.location.reload()}
            className="bg-slate-950 border border-slate-850 text-white w-full py-4 rounded-2xl text-[10px] font-black uppercase tracking-[0.2em] shadow-2xl active:scale-95 transition-all hover:bg-slate-900"
          >
            Reiniciar Aplicação
          </button>
          
          <button 
            onClick={async () => {
              logger.info(">>> [SRE Failsafe] Forçando expurgo físico emergencial por travamento de boot...");
              try {
                // 1. Limpa todas as instâncias de fallback e chaves do localforage/localStorage/sessionStorage
                //    A sessão da nuvem (`sb-*-auth-token`) fica: a purga é de
                //    cache, não de conta. Sem isso, reiniciar depois de uma
                //    atualização obrigava a entrar outra vez na nuvem.
                await localforage.clear().catch(() => {});
                const sessaoPreservada = limparLocalStoragePreservandoSessaoNuvem();
                if (sessaoPreservada.length) {
                  logger.info(`>>> [SRE Failsafe] Sessão da nuvem preservada na purga: ${sessaoPreservada.join(', ')}`);
                }
                sessionStorage.clear();
                
                // 2. Executa a purga física do banco de dados Dexie de forma limpa
                await localDb.purgeDatabase();
                
                logger.info(">>> [SRE Failsafe] Cache e descritores limpos. Forçando reload completo da página.");
                // 3. Força o recarregamento total limpando a memória do iFrame
                window.location.reload();
              } catch (err) {
                logger.error("Falha ao executar Failsafe Purge:", err);
                window.location.reload();
              }
            }}
            className="bg-red-600 border border-red-700 text-white w-full py-4 rounded-2xl text-[10px] font-black uppercase tracking-[0.2em] shadow-2xl active:scale-95 transition-all hover:bg-red-700"
          >
            FORÇAR RE-SINCRONIZAÇÃO LIMPA
          </button>
        </div>
      </div>
    );
  }
  if (showAccessRequest) {
    return (
      <div className="flex flex-col min-h-screen">
        <PermissionGate 
          onPermissionsGranted={() => {
            setPermissionsGranted(true);
            setShowAccessRequest(false);
          }} 
          setBootError={(errStr) => setBootstrapError(new AppBootstrapError(errStr || 'Erro de Permissão'))} 
        />
        <footer className="bg-slate-900 px-6 py-4 text-center border-t border-white/5 shrink-0">
          <p className="text-[10px] font-black text-white/40 uppercase tracking-[0.3em]">Inventariador GBR {APP_VERSION_LABEL} • MOBILE SOBERANO</p>
        </footer>
      </div>
    );
  }

  if (publicAsset) {
    return (
      <ErrorBoundary>
        <PublicKardex 
          asset={publicAsset} 
          onClose={() => {
            setPublicAsset(null);
            const url = new URL(window.location.href);
            url.searchParams.delete('etq');
            url.searchParams.delete('d');
            window.history.replaceState({}, document.title, url.pathname + url.search);
          }} 
        />
      </ErrorBoundary>
    );
  }

  // O Onboarding e os Termos agora são estritamente manuais via botão de ajuda (FloatingHelp).
  // Isso evita que o app fique travado na abertura para usuários que já conhecem o sistema.

  return (
    <ErrorBoundary>
      <div className={`w-full h-full min-h-[100dvh] ${screen === AppScreen.LOGIN ? 'bg-surface' : 'bg-bg-main'} overflow-hidden relative font-sans max-w-full flex flex-col ${screen === AppScreen.LOGIN ? '' : 'safe-area-p'}`}>
        {showCompanyHeader && (
          <div className="bg-surface border-b border-border z-[200] flex-shrink-0">
            <div className="px-5 py-3 flex items-center justify-between">
               <div className="flex flex-col">
                 <div className="flex items-center space-x-2">
                   <div className="w-5 h-5 rounded-lg bg-bg-main border border-border flex items-center justify-center text-ink-muted shrink-0">
                     <Building2 size={10} />
                   </div>
                   <p className="text-[8px] font-black text-slate-400 uppercase tracking-[0.2em]">Auditoria Inteligente</p>
                 </div>
                 <h2 className="text-xs font-bold text-ink-muted uppercase tracking-tight mt-1">
                   {selectedUnit}
                 </h2>
               </div>
               
               <div className="flex items-center space-x-2">
                 <SyncBadge />
                 <div className="flex items-center space-x-1 bg-bg-main p-1 rounded-xl border border-border">
                  <div 
                    className={`flex items-center space-x-1 px-2 py-0.5 rounded-lg border transition-all ${isSafeMode ? 'bg-emerald-50 border-emerald-100 text-emerald-600' : 'bg-red-50 border-red-100 text-red-600'}`} 
                    title={isSafeMode ? "Banco de Dados Protegido" : `Ameaças Detectadas: ${securityThreats.join(', ')}`}
                  >
                    <ShieldCheck size={10} />
                    <span className="text-[7px] font-black uppercase tracking-widest">{isSafeMode ? 'SAFE' : 'RISK'}</span>
                  </div>
                  <div className="px-2 py-0.5 bg-blue-50 border border-blue-100 rounded-lg text-blue-600">
                    <span className="text-[7px] font-bold uppercase tracking-[0.1em]">Inventariador GBR {APP_VERSION_LABEL}</span>
                  </div>
                  <div className="px-2 py-0.5 bg-indigo-50 border border-indigo-100 rounded-lg flex items-center space-x-1 text-indigo-600">
                    <Activity size={10} />
                    <span className="text-[7px] font-black uppercase tracking-widest">DEV</span>
                  </div>
                  <div className={`px-2 py-0.5 ${permissionsGranted ? 'bg-emerald-50 text-emerald-600 border-emerald-100' : 'bg-red-50 text-red-600 border-red-100'} border rounded-lg flex items-center space-x-1`}>
                    <ShieldCheck size={10} />
                    <span className="text-[7px] font-black uppercase tracking-widest">{permissionsGranted ? 'OPERACIONAL' : 'BLOQUEADO'}</span>
                  </div>
               </div>
               </div>
            </div>
          </div>
        )}

        {showSlimHeader && (
          <div className="bg-surface border-b border-border z-[200] flex-shrink-0 animate-fadeIn">
            <div className="px-5 py-2.5 flex items-center justify-between">
              <button
                onClick={popScreen}
                className="flex items-center space-x-1 px-3 py-1.5 bg-bg-main hover:bg-accent-soft border border-border text-ink font-bold rounded-xl text-xs transition-all active:scale-95 cursor-pointer"
                id="slim-header-back-btn"
              >
                <span>←</span>
                <span className="text-[10px] uppercase tracking-wider font-extrabold font-sans">Voltar</span>
              </button>
              
              <div className="flex-1 text-center font-sans px-4">
                {/* A filial em uso — nunca a sentinela `TODAS` do perfil
                    global (ver `nomeDaFilialDaBarra`). */}
                <span className="text-xs font-black text-ink uppercase tracking-tight">
                  {filialDaBarra}
                </span>
              </div>
              
              <div className="flex items-center shrink-0">
                <span className="px-2.5 py-1 bg-slate-900 border border-slate-950 rounded-lg text-white font-extrabold text-[8px] uppercase tracking-widest shadow-sm font-sans">
                  GBR {APP_VERSION_LABEL}
                </span>
              </div>
            </div>
          </div>
        )}

        {/* SELO GLOBAL: base ativa + estado da sincronização, presente em todas
            as telas do shell (as telas que devolvem cedo têm as suas próprias
            barras). Sem toques: não tapa botões nem diálogos. */}
        <BaseModeBeacon
          isOnlineMode={isOnlineDatabaseMode(databaseMode)}
          isSyncing={isSyncing}
          pendingData={unsyncedAssetsCount + auditoriaPendenteCount}
          pendingPhotos={pendingPhotosCount}
          isSyncLocked={isSyncLocked}
          syncError={syncError}
        />

        {/* BASE LOCAL é hermética: aviso permanente de que nada sai do aparelho. */}
        {!isOnlineDatabaseMode(databaseMode) && screen !== AppScreen.LOGIN && (
          <div className="flex items-center space-x-2 px-4 py-1.5 bg-amber-50 border-b border-amber-200 text-amber-800 shrink-0 z-[200]">
            <HardDrive size={11} className="shrink-0" />
            <p className="text-[8px] font-black uppercase tracking-widest leading-tight">
              Base Local — nada sai deste aparelho. Desinstalar ou limpar os dados apaga a base, a trilha de auditoria e as fotos pendentes.
            </p>
          </div>
        )}

        {/* CARTÃO GLOBAL DE PENDENTES: em todos os ecrãs e para todos os níveis
            de acesso, diz quantos ativos ainda não estão na Base Oficial e envia
            num toque (em Base Local, explica e oferece o modo oficial). */}
        {user && screen !== AppScreen.LOGIN && (
          <NuvemPendentesCard
            databaseMode={databaseMode}
            hasSupabase={!!(import.meta.env.VITE_SUPABASE_URL && import.meta.env.VITE_SUPABASE_ANON_KEY)}
            isSyncing={isSyncing}
            syncError={syncError}
            aceitesNoUltimoEnvio={aceitesNoUltimoEnvio}
            onSync={() => { void syncFromCloud(); }}
            onReautenticar={reautenticarNaNuvem}
            onAtivarBaseOficial={() => handleRequestDatabaseModeSwitch(DatabaseMode.SUPABASE)}
            onAbrirGestor={() => { void pushScreen(AppScreen.SYNC_MANAGER); }}
            onRetryFailed={async () => {
              // Pedido dirigido: só as chaves com carimbo de recusa, sem
              // esperar o recuo da outbox. As aceites contam para a caixa.
              const chaves = await chavesComFalhaDeEnvio();
              if (chaves.length === 0) return;
              const resultado = await comTecto(
                processDataSyncQueue({ apenasChaves: chaves }),
                120_000,
                'reenvio dos ativos com falha'
              );
              registarAceitesDoEnvio(0, resultado);
            }}
          />
        )}
        
        <div className="flex-1 w-full flex flex-col relative overflow-y-auto z-[500] no-scrollbar min-h-0">
          {avisoAreaNaNuvem && screen !== AppScreen.LOGIN && (
            <div className="fixed top-36 left-4 right-4 z-[100] bg-amber-600 text-white p-4 rounded-2xl shadow-2xl border-2 border-white/20 flex items-center space-x-3">
              <AlertTriangle className="flex-shrink-0" size={24} />
              <div className="flex-1">
                <p className="text-xs font-black uppercase tracking-widest">Área não gravada na nuvem</p>
                <p className="text-[10px] opacity-90 font-medium">{AVISO_AREA_NAO_SUBIU}</p>
              </div>
              <button
                onClick={() => { limparAvisoAreaNaNuvem(); setAvisoAreaNaNuvem(false); }}
                aria-label="Fechar aviso da área"
                className="p-1 hover:bg-white/10 rounded-lg"
              >
                <X size={20} />
              </button>
            </div>
          )}

          {integrityFailed && (
        <div className="fixed top-20 left-4 right-4 z-[100] bg-red-600 text-white p-4 rounded-2xl shadow-2xl border-2 border-white/20 animate-bounce flex items-center space-x-3">
          <AlertTriangle className="flex-shrink-0" size={24} />
          <div className="flex-1">
            <p className="text-xs font-black uppercase tracking-widest">Alerta de Integridade</p>
            <p className="text-[10px] opacity-90 font-medium">Dados locais podem estar corrompidos ou foram alterados fora do App. Verifique seu inventário.</p>
          </div>
          <button onClick={() => setIntegrityFailed(false)} className="p-1 hover:bg-white/10 rounded-lg">
            <X size={20} />
          </button>
        </div>
      )}

      {showRecoveryToast && (screen === AppScreen.DATABASE_MANAGER || screen === AppScreen.DASHBOARD || screen === AppScreen.INVENTORY) && (
            <div className={`fixed bottom-24 left-1/2 -translate-x-1/2 z-[10000] ${recoverySource === 'PHYSICAL' ? 'bg-blue-600' : 'bg-emerald-600'} text-white px-6 py-3 rounded-2xl shadow-2xl flex items-center space-x-3 border border-white/20 animate-bounce w-[90%] max-w-xs`}>
              {recoverySource === 'PHYSICAL' ? <FileText size={20} className="shrink-0" /> : <ShieldCheck size={20} className="shrink-0" />}
              <div className="flex flex-col">
                <span className="text-[10px] font-black uppercase tracking-widest text-center">
                  {recoverySource === 'PHYSICAL' ? 'Banco de Dados Blindado' : 
                   recoverySource === 'CLOUD' ? 'Sincronização com Nuvem' :
                   'Base de Dados Recuperada'}
                </span>
                <span className="text-[8px] opacity-80 font-medium text-center">
                  {recoverySource === 'PHYSICAL' ? 'Conectado diretamente ao arquivo .db do usuário' : 
                   recoverySource === 'CLOUD' ? 'Dados baixados e sincronizados com sucesso' :
                   recoverySource === 'LEGACY' ? 'Restaurado do cache legado local' : 'Dados carregados do cache seguro'}
                </span>
              </div>
            </div>
          )}
          {screen === AppScreen.STRESS_TEST && (
            <StressTestManager 
              onBack={() => setHistory([AppScreen.LOGIN])} 
              onShowModal={(config) => setModalConfig((prev: ModalConfig) => ({ ...prev, ...config, isOpen: true }))}
            />
          )}
          <Routes>
          {/* Phase 2 — URL-driven lazy-loaded routes */}
          <Route path="/login" element={<Login
            users={users}
            databaseMode={databaseMode}
            isDatabaseEmpty={isDatabaseEmpty}
            isKeyboardVisible={isKeyboardVisible}
            onOpenPrivacyCenter={() => setIsPrivacyCenterOpen(true)}
            onUpdateScreen={(s) => setHistory([s])}
            onShowModal={(config) => setModalConfig((prev) => ({ ...prev, ...config, isOpen: true }))}
            onUpdateDatabaseMode={handleUpdateDatabaseMode}
            isInitializing={isInitializing}
            dbInitialized={dbInitialized}
            onLogin={async (u) => {
              setUser(u);
              // Login concluído = sessão válida, independentemente da origem
              // (Dexie/local, barreira local ou Supabase). Sem isto, um perfil
              // criado no app (auditor local) autenticava e ficava preso no
              // formulário porque a sessão só era validada pela nuvem.
              setIsSessionValid(true);
              sessionStorage.setItem('app_current_user', safeStringify(u));
              if (databaseMode !== DatabaseMode.INTERNAL && !isInternalMode) {
                setDatabaseMode(DatabaseMode.SUPABASE);
              } else {
                setDatabaseMode(DatabaseMode.INTERNAL);
              }
              const defaultTenant = String(u.tenantid || '').toUpperCase().trim();
              const defaultUnit = String(u.filial || u.unitid || u._unitid || '').toUpperCase().trim();
              const multiContextLogin = buildWorkContexts(u, users, workContextFiliais).length > 1;
              setSelectedUnit(defaultUnit);
              sessionStorage.setItem('tenantid', defaultTenant);
              sessionStorage.setItem('filial', defaultUnit);
              // Sessão de credencial local (auditor criado em ACESSOS) não tem
              // token do Supabase: o pull da nuvem rodaria sem autorização e só
              // geraria erro de RLS. A base dele já está no dispositivo.
              if (isAppManagedSession()) {
                logger.info('[App] Login por credencial local do app: sincronização da nuvem adiada (sem token Supabase).');
              } else if (databaseMode !== DatabaseMode.INTERNAL && !isInternalMode && !multiContextLogin) {
                // ETAPA 1/2 (FLUXO_ACESSO_INICIAL): o onLogin não repete o pull do
                // Boot Loader para o mesmo contrato+filial, e o pull respeita o
                // filtro de filial do perfil (dados sob demanda da filial).
                // ETAPA 5a: perfil TODAS (dono/admin) → usa a filial da última
                // escolha (app_last_work_context) para puxar só a filial.
                const unitFilter = resolveBootUnitFilter(defaultUnit, readLastWorkContext(), defaultTenant);
                const bootPulled = shouldSkipPull(
                  wasPullCompleted(defaultTenant, unitFilter),
                  hasLocalBaseData(inventoryRef.current?.assets?.length ?? 0)
                );
                if (bootPulled) {
                  logger.info(`>>> [Sync] Pull já realizado nesta sessão para ${String(defaultTenant || '')}/${String(unitFilter || 'GERAL')}. Pulando sincronização silenciosa do login (Etapa 1).`);
                } else {
                  logger.info('[App] Login detectado. Iniciando sincronizacao silenciosa...');
                  syncFromCloud(defaultTenant, DatabaseMode.SUPABASE, unitFilter, false, false).catch(err => {
                    logger.warn('[Sync] Sincronizacao em background falhou:', err);
                  });
                }
              } else if (multiContextLogin) {
                logger.info(">>> [SRE_NAV] Login multi-contrato: sync adiado até a escolha do contrato/filial no seletor.");
              }
              // A biometria NÃO é mais disparada por timer depois do login: ela
              // é a Etapa 2 da trilha única, roteada pelo dispatcher pós-login
              // (LOGIN → BIOMÉTRICA → CONTRATO), igual para todos os perfis.
            }}
          />} />
          <Route path="/menu" element={<MainMenu
            onOpenHelp={() => setIsHelpMenuOpen(true)}
            onNavigate={handleHubNavigate}
            onLogout={() => { setSelectedUnit(null); setStartWithDataMenu(false); pushScreen(AppScreen.WORK_CONTEXT_SELECTION); }}
            onChangeUnit={() => { setSelectedUnit(null); pushScreen(AppScreen.WORK_CONTEXT_SELECTION); }}
            onExport={handleExport}
            onBackup={handleBackup}
            onDownloadCloudData={handleDownloadCloudData}
            onRestore={handleRestore}
            onClearDatabase={handleClearDatabase}
            onClearMultipleUnits={handleClearMultipleCompanies}
            showModal={showModal}
            user={user}
            units={fullCompaniesWithStatus.map(c => ({ name: c.name, hasData: c.hasData }))}
            databaseMode={databaseMode}
            onUpdateDatabaseMode={handleRequestDatabaseModeSwitch}
            inventoryInfo={{ count: activeUnitAssetCount, totalDatabase: selectedUnit ? activeUnitAssetCount : inventory.assets.length, date: inventory.lastUpdated }}
            autoConfirmOnScan={inventory.autoConfirmOnScan ?? true}
            onUpdateAutoConfirm={(val) => updateConfig({ autoConfirmOnScan: val })}
            isFullscreen={isFullscreen}
            onToggleFullscreen={toggleFullscreen}
            scanFeedbackMode={inventory.scanFeedbackMode || ScanFeedbackMode.BOTH}
            onUpdateScanFeedbackMode={(mode) => updateConfig({ scanFeedbackMode: mode })}
            scannerMode={inventory.scannerMode || ScannerMode.BARCODE}
            onUpdateScannerMode={handleUpdateScannerMode}
            initialDataMenuOpen={startWithDataMenu}
            initialOpenPanel={menuPanelToOpen}
            selectedUnit={selectedUnit}
            darkMode={inventory.darkMode || false}
            onUpdateDarkMode={(val) => updateConfig({ darkMode: val })}
            batterySaver={inventory.batterySaver || false}
            onUpdateBatterySaver={(val) => updateConfig({ batterySaver: val })}
            mandatoryPhotoOnDivergence={inventory.mandatoryPhotoOnDivergence || false}
            onUpdateMandatoryPhotoOnDivergence={(val) => updateConfig({ mandatoryPhotoOnDivergence: val })}
            mandatoryPhotoOnNewItem={inventory.mandatoryPhotoOnNewItem || false}
            onUpdateMandatoryPhotoOnNewItem={(val) => updateConfig({ mandatoryPhotoOnNewItem: val })}
            onSyncCloud={syncFromCloud}
            onSyncAllCloud={() => syncFromCloud(user?.tenantid, DatabaseMode.SUPABASE, undefined, true)}
            isSyncing={isSyncing}
            lastSyncTime={lastSyncTime}
            syncError={syncError}
            onReautenticar={reautenticarNaNuvem}
            hasSupabase={!!(import.meta.env.VITE_SUPABASE_URL && import.meta.env.VITE_SUPABASE_ANON_KEY)}
            pendingPhotosCount={pendingPhotosCount}
            syncQueueLength={syncQueueLength}
            unsyncedAssetsCount={unsyncedAssetsCount}
            deletedAssetsCount={inventory.assets.filter(a => normalizeFlag(a._is_deleted)).length}
            impairmentAssetsCount={inventory.assets.filter(a => Number(a._perda_impairment || 0) > 0 && !normalizeFlag(a._is_deleted)).length}
            excludedAccounts={inventory.excludedAccounts}
            onUpdateExcludedAccounts={(accounts) => { localStorage.setItem('app_excluded_accounts', safeStringify(accounts)); updateConfig({ excludedAccounts: accounts }); }}
            protheusIntegrationEnabled={inventory.protheusIntegrationEnabled || false}
            onUpdateProtheusIntegration={(val) => { localStorage.setItem('app_protheus_enabled', String(val)); updateConfig({ protheusIntegrationEnabled: val }); }}
            protheusApiUrl={inventory.protheusApiUrl || ''}
            onUpdateProtheusApiUrl={(val) => { localStorage.setItem('app_protheus_url', val); updateConfig({ protheusApiUrl: val }); }}
            onResetGPS={handleResetGPS}
            onToggleGpsBypass={handleToggleGpsBypass}
            isGpsBypassed={localStorage.getItem('gbr_gps_bypass') === 'true'}
            onCheckIntegrity={handleCheckIntegrity}
            campaignsCount={campaigns.length}
            currentCampaignId={inventory.currentCampaignId}
            accessDiagnostic={accessDiagnostic}
          />} />
          {/* «Voltar» do GESTOR DE BASE: recua no histórico e devolve o hub
              (`MAIN_MENU`), que reabre o PAINEL DE CONTROLE de onde se veio; sem
              histórico ancora no CONTRATO DE TRABALHO. Nunca em `/modules`. */}
          <Route path="/db-manager" element={<DatabaseManagerScreen
            onBack={popScreen}
            onLocalBaseLoaded={handleLocalBaseLoaded}
            onOpenSyncManager={() => { void pushScreen(AppScreen.SYNC_MANAGER); }}
          />} />
          <Route path="/dashboard" element={<Dashboard
            assets={filteredAssetsByUnit}
            allAssets={inventory.assets}
            currentCampaignId={inventory.currentCampaignId}
            onBack={popScreen}
            onChangeUnit={() => { setSelectedUnit(null); pushScreen(AppScreen.WORK_CONTEXT_SELECTION); }}
            onOpenInventory={() => selectedUnit ? pushScreen(AppScreen.ADDRESS_SELECTION) : pushScreen(AppScreen.WORK_CONTEXT_SELECTION)}
            onOpenLabeling={() => pushScreen(AppScreen.LABELING)}
            onOpenActiveSearch={() => pushScreen(AppScreen.ACTIVE_SEARCH)}
            user={user}
            sqlStats={databaseMode === DatabaseMode.INTERNAL ? sqlDashboardStats : null}
            onNavigate={pushScreen}
            selectedUnit={selectedUnit}
          />} />
              <Route path="*" element={(
                <>
          {screen === AppScreen.BIOMETRIC_REGISTRATION && (
            <BiometricRegistration 
              username={user?.username || user?.email || ''} 
              mode={biometricRequirement?.mode === 'fallback' ? 'fallback' : 'required'}
              reason={biometricRequirement?.reason}
              onComplete={() => {
                // Etapa 2 concluída: libera o gate e devolve ao LOGIN, de onde o
                // dispatcher pós-login retoma a trilha (CONTRATO DE TRABALHO →
                // hub do módulo → ENDEREÇO), para qualquer perfil.
                setBiometricGateDone(true);
                logAuditEvent({
                  user_email: user?.email || 'unknown',
                  action: BIOMETRIC_REGISTER_ACTION,
                  details: isNativeAppShell()
                    ? 'Biometria registada neste aparelho (plugin nativo).'
                    : 'Biometria registada neste aparelho (autenticador de plataforma).',
                  tenantid: user?.tenantid || ''
                });
                popScreen();
              }}
              onSkip={(skipReason) => {
                // Fallback da Fase 2: dispensa explícita, válida só nesta sessão
                // e registada na auditoria com o motivo real — aparelho incapaz
                // (WebView/sem sensor) ou cadastro obrigatório que falhou.
                setBiometricGateDone(true);
                logAuditEvent({
                  user_email: user?.email || 'unknown',
                  action: BIOMETRIC_FALLBACK_ACTION,
                  details: biometricReasonText(skipReason),
                  tenantid: user?.tenantid || ''
                });
                popScreen();
              }}
            />
          )}
          {screen === AppScreen.REGISTER && (
            <Register 
              databaseMode={databaseMode}
              onRegister={() => { 
                pushScreen(AppScreen.LOGIN);
              }} 
              onGoToLogin={popScreen} 
            />
          )}
          {screen === AppScreen.CHANGE_PASSWORD && (
            <ChangePassword 
              onPasswordChanged={async (p) => { 
                const credentials = await createPasswordVerifier(p);
                const upd = users.map(u => u.email === user?.email ? { ...stripUserSecrets(u), ...credentials, mustChangePassword: false } : u); 
                setUsers(upd); 
                // Persiste a nova senha na tabela local (localforage/Dexie). Sem
                // isto o perfil trocava a senha na tela, mas o login local
                // continuava exigindo a senha antiga (e o acesso ficava travado).
                if (user) {
                  const updatedUser: User = { ...stripUserSecrets(user), ...credentials, mustChangePassword: false };
                  sessionStorage.setItem('app_current_user', safeStringify(updatedUser));
                  try {
                    await localDb.users.add(stripUserSecrets(updatedUser) as User);
                  } catch (persistErr) {
                    logger.warn('[ChangePassword] Falha ao persistir a nova senha localmente:', persistErr);
                  }
                }
                const isAdmin = user?.role === UserRole.ADMIN || user?.role === UserRole.MASTER || user?.isAdmin || user?.email?.toLowerCase() === ADMIN_EMAIL;
                const isEmpty = inventory.assets.length === 0;

                if (isEmpty && isAdmin) {
                  setStartWithDataMenu(true);
                  pushScreen(AppScreen.MAIN_MENU);
                } else {
                  pushScreen(AppScreen.WORK_CONTEXT_SELECTION); 
                }
              }} 
            />
          )}
          {/* Permission Modal removed in favor of PermissionGate */}

          {screen === AppScreen.INVENTORY && (
            <GPSComplianceGuard 
              userRole={user?.role} 
              unitConfig={currentUnitConfig}
              isFieldMode={isFieldMode}
            >
              {isSyncLocked && !isAdmin ? (
                <div className="h-screen w-full flex flex-col items-center justify-center p-8 bg-bg-main text-center animate-fadeIn">
                  <div className="w-20 h-20 bg-red-50 border border-red-100 rounded-3xl flex items-center justify-center mb-6 shadow-lg shadow-red-500/10">
                    <ShieldAlert size={40} className="text-red-500" />
                  </div>
                  <h2 className="text-xl font-bold text-ink uppercase tracking-tight mb-2">Sistema Bloqueado</h2>
                  <p className="text-xs text-ink-muted uppercase font-bold tracking-widest mb-8 max-w-xs leading-relaxed">
                    Fila de sincronização excedeu o limite de segurança ({MAX_SYNC_QUEUE_SIZE} itens). 
                    Aguarde a conclusão do upload para continuar.
                  </p>
                  <button 
                    onClick={popScreen}
                    className="w-full max-w-xs py-4 bg-accent text-white rounded-2xl font-bold uppercase tracking-widest shadow-lg shadow-accent/20 active:scale-95 transition-all"
                  >
                    Voltar ao Menu
                  </button>
                </div>
              ) : (
                <Inventory 
                  assets={filteredAssetsByUnit}
                  allAssets={inventory.assets}
                  onUpdateAsset={updateAsset}
                  onSelectAsset={handleSelectAsset}
                  selectedLocation={inventoryLocation}
                  selectedUnit={selectedUnit}
                  scannerMode={inventory.scannerMode || ScannerMode.BARCODE}
                  searchMode={inventory.inventorySearchMode || InventorySearchMode.MANUAL}
                  onUpdateSearchMode={(mode) => setInventory(prev => ({ ...prev, inventorySearchMode: mode }))}
                  onUpdateScannerMode={handleUpdateScannerMode}
                  autoConfirmOnScan={inventory.autoConfirmOnScan ?? true}
                  scanFeedbackMode={inventory.scanFeedbackMode || ScanFeedbackMode.BOTH}
                  onUpdateAutoConfirm={(val) => updateConfig({ autoConfirmOnScan: val })}
                  onUpdateScanFeedbackMode={(mode) => updateConfig({ scanFeedbackMode: mode })}
                  darkMode={inventory.darkMode || false}
                  onUpdateDarkMode={(val) => updateConfig({ darkMode: val })}
                  onUpdateBatterySaver={(val) => updateConfig({ batterySaver: val })}
                  onOpenConsultation={() => { setIsConsultationFromInventory(true); pushScreen(AppScreen.CONSULTATION); }}
                  onOpenSignature={() => pushScreen(AppScreen.SIGNATURE)}
                  inventorySearchValue={inventorySearchValue}
                  clearInventorySearchValue={() => setInventorySearchValue(null)}
                  batterySaver={inventory.batterySaver || false}
                  onSyncFromCloud={syncFromCloud}
                  onAssetSynced={() => setRefreshVersion((v) => v + 1)}
                  user={user}
                  currentCampaignId={inventory.currentCampaignId}
                  qrCodeFields={inventory.qrCodeFields || ['ETIQUETA']}
                />
              )}
            </GPSComplianceGuard>
          )}
          {screen === AppScreen.LABELING && (
            <GPSComplianceGuard 
              userRole={user?.role}
              isFieldMode={isFieldMode}
            >
              <Labeling 
                assets={filteredAssetsByUnit} 
                selectedUnit={selectedUnit ?? undefined}
                onBack={popScreen} 
                onUpdateAsset={updateAsset} 
                onBulkUpdateAssets={bulkUpdateAssets} 
                onSelectAsset={handleSelectAsset} 
                uniqueCentrosDeCusto={uniqueCentrosDeCusto} 
                scannerMode={inventory.scannerMode || ScannerMode.BARCODE} 
                onUpdateScannerMode={handleUpdateScannerMode} 
                scanFeedbackMode={inventory.scanFeedbackMode || ScanFeedbackMode.BOTH} 
              />
            </GPSComplianceGuard>
          )}
          {screen === AppScreen.CONSULTATION && (
            <Consultation 
              assets={filteredAssetsByUnit} 
              onBack={() => { setIsConsultationFromInventory(false); popScreen(); }} 
              onSelectAsset={handleSelectAsset} 
              qrCodeFields={inventory.qrCodeFields || ['ETIQUETA']} 
              scannerMode={inventory.scannerMode || ScannerMode.BARCODE} 
              onUpdateScannerMode={handleUpdateScannerMode} 
              scanFeedbackMode={inventory.scanFeedbackMode || ScanFeedbackMode.BOTH} 
              isReturnMode={isConsultationFromInventory} 
              onReturnToInventory={(etq) => { setInventorySearchValue(etq); setIsConsultationFromInventory(false); popScreen(); }} 
              filters={consultationFilters}
              onUpdateFilters={setConsultationFilters}
              committedFilters={committedConsultationFilters}
              onUpdateCommittedFilters={setCommittedConsultationFilters}
            />
          )}
          {screen === AppScreen.ASSET_DETAIL && selectedAssets.length > 0 && (
            <AssetDetail 
              assets={selectedAssets} 
              onBack={popScreen} 
              onUpdate={updateAsset} 
              onDelete={isAdmin ? deleteAsset : undefined}
              onUnitize={unitizeAsset}
              onBulkUpdate={bulkUpdateAssets} 
              editableFields={inventory.editableFields || []} 
              qrCodeFields={inventory.qrCodeFields || ['ETIQUETA']} 
              uniqueEnderecos={allLocations} 
              uniqueCentrosDeCusto={uniqueCentrosDeCusto} 
              readOnly={isReadOnlyDetail}
              unit={selectedUnit || undefined}
              protheusIntegrationEnabled={inventory.protheusIntegrationEnabled || false}
              protheusApiUrl={inventory.protheusApiUrl || ''}
              tenantid={resolveTenantId(user) || currentUnitConfig?.tenantid || readSessionTenantId() || ''}
              mandatoryPhotoOnDivergence={inventory.mandatoryPhotoOnDivergence}
              mandatoryPhotoOnNewItem={inventory.mandatoryPhotoOnNewItem}
              databaseMode={databaseMode}
            />
          )}
          {screen === AppScreen.ASSET_REPORT_PRINT && (
            <AssetPrintView 
              assets={screenParams?.assets || filteredAssetsByUnit} 
              unitName={screenParams?.unitName || selectedUnit || 'UNIDADE GERAL'}
              onBack={popScreen}
              campaign={screenParams?.campaign}
              mode={screenParams?.mode}
              responsibleName={screenParams?.responsibleName || user?.name || user?.email}
            />
          )}
          {screen === AppScreen.SOFT_DELETE_REPORT && (userHasPermission(user, 'view_soft_delete') ? (
            <SoftDeleteReport 
              assets={inventory.assets}
              onBack={popScreen}
              onRestore={restoreAsset}
              onPermanentDelete={permanentDeleteAsset}
              isAdmin={isAdmin}
            />
          ) : <div className="flex items-center justify-center h-full"><p className="text-ink-muted uppercase font-bold tracking-widest">Acesso Restrito</p></div>)}
          {screen === AppScreen.IMPAIRMENT_REPORT && (userHasPermission(user, 'view_impairment') ? (
            <ImpairmentReport 
              assets={inventory.assets}
              onBack={() => setHistory([AppScreen.MAIN_MENU])}
              onSelectAsset={(asset) => {
                setSelectedAssets([asset]);
                pushScreen(AppScreen.ASSET_DETAIL);
              }}
            />
          ) : <div className="flex items-center justify-center h-full"><p className="text-ink-muted uppercase font-bold tracking-widest">Acesso Restrito</p></div>)}{screen === AppScreen.SIGNATURE && (userHasPermission(user, 'sign_documents') ? (
            <Signature 
              assets={filteredAssetsByUnit.filter(a => isConferido(a))}
              onBack={popScreen}
              onConfirm={handleSignatureConfirm}
              unitName={selectedUnit || ''}
            />
          ) : <div className="flex items-center justify-center h-full"><p className="text-ink-muted uppercase font-bold tracking-widest">Acesso Restrito</p></div>)}
          {screen === AppScreen.TENANT_WORK_SELECTION && user && (
            <TenantWorkSelector
              user={user}
              contexts={workContexts}
              onSelect={handleSelectWorkContext}
              onLogout={async () => {
                if (supabase) {
                  await logAuditEvent({
                    user_email: user.email || 'unknown',
                    action: 'LOGOUT',
                    details: 'Usuário saiu do sistema (seleção de contrato).',
                    tenantid: user.tenantid || readSessionTenantId() || ''
                  }).catch(() => {});
                  await supabase.auth.signOut();
                }
                clearPersistedSession();
                setUser(null);
                setCurrentModule(null);
                localStorage.removeItem('app_current_module');
                clearTenantContext();
                pushScreen(AppScreen.LOGIN);
              }}
            />
          )}
          {screen === AppScreen.WORK_CONTEXT_SELECTION && user && (
            <WorkContextSelector
              user={user}
              contexts={workContexts}
              unitRelease={unitReleaseMap}
              availableFiliais={unitsByContract}
              initialSelection={workContextPreselection}
              onSelect={handleWorkContextModuleSelect}
              onOpenAdmin={(target, params) => pushScreen(target, params)}
              onOpenDatabase={() => pushScreen(AppScreen.DATABASE_MANAGER)}
              onLoadDatabase={() => pushScreen(AppScreen.DATABASE_MANAGER)}
              databaseMode={databaseMode}
              isSyncing={isSyncing}
              isImportingBatch={isImportingBatchState}
              onSync={(tenantid, filial) => {
                syncFromCloud(tenantid, DatabaseMode.SUPABASE, filial).catch((err) => {
                  logger.warn('[Sync] Sincronização do contrato escolhido falhou:', err);
                });
              }}
              onLogout={async () => {
                if (supabase) {
                  await logAuditEvent({
                    user_email: user.email || 'unknown',
                    action: 'LOGOUT',
                    details: 'Usuário saiu do sistema (seleção de contexto de trabalho).',
                    tenantid: user.tenantid || readSessionTenantId() || ''
                  }).catch(() => {});
                  await supabase.auth.signOut();
                }
                clearPersistedSession();
                setUser(null);
                setCurrentModule(null);
                localStorage.removeItem('app_current_module');
                clearTenantContext();
                pushScreen(AppScreen.LOGIN);
              }}
            />
          )}
          {screen === AppScreen.ADDRESS_SELECTION && selectedUnit && (
            <AddressSelector 
              selectedUnit={selectedUnit}
              onSelect={(addr) => {
                setSelectedAddress(addr);
                // O motor do inventário lê `selectedLocation` (prop). Esta é a
                // ÚNICA seleção de endereço da esteira: entra em INVENTORY já
                // com o local escolhido, sem segunda tela de mapeamento.
                setInventoryLocation(addr);
                // Modo imersivo: a escolha do local era o que pedia o ecrã cheio.
                if (inventory.immersiveMode && !document.fullscreenElement) {
                  toggleFullscreen();
                }
                pushScreen(AppScreen.INVENTORY);
              }}
              onBack={popScreen}
              isImportingBatch={isImportingBatchState}
              unitConfig={currentUnitConfig}
              user={user}
              databaseMode={databaseMode}
              onAddNewLocation={handleAddNewLocation}
              onConfigureAnchor={() => pushScreen(AppScreen.UNIT_CONFIGURATOR, { unitName: selectedUnit })}
            />
          )}
          {screen === AppScreen.UNIT_CONFIGURATOR && user && (userHasPermission(user, 'configure_units') || isAdminUser(user) ? (
            <UnitConfigurator 
              user={user}
              units={unitNames}
              onBack={returnToWorkContext}
              onUpdateConfigs={handleUpdateUnitConfigs}
              onNavigate={pushScreen}
              initialUnit={screenParams?.unitName || selectedUnit}
              onBypassApplied={(unit) => {
                // Bypass de seguranca (Fase Ancora GPS): abre a campanha para liberar a
                // esteira operacional (ADDRESS_SELECTION > INVENTORY) SEM gravar coordenada —
                // a filial segue em FALTA ANCORA GPS e nenhum ativo recebe GPS inventado.
                const unitKey = unit || selectedUnit || ("UNIDADE");
                const bypassCampaignId = `BYPASS_${unitKey}_${Date.now()}`;
                setInventory(prev => ({ ...prev, currentCampaignId: bypassCampaignId }));
                sessionStorage.setItem("kardek_campaign_open", bypassCampaignId);
                sessionStorage.setItem(`kardek_campaign_open_${unitKey}`, bypassCampaignId);
                logger.info(`>>> [GPS Bypass] Campanha de contingencia aberta para ${unitKey}: ${bypassCampaignId}`);
                pushScreen(AppScreen.ADDRESS_SELECTION);
              }}
            />
          ) : <div className="flex items-center justify-center h-full"><p className="text-ink-muted uppercase font-bold tracking-widest">Acesso Restrito</p></div>)}
          {screen === AppScreen.LICENSE_PROVISIONING && (canAccessDatabaseManager(user) ? <LicenseProvisioning onBack={popScreen} /> : <div className="flex items-center justify-center h-full"><p className="text-ink-muted uppercase font-bold tracking-widest">Acesso Restrito</p></div>)}
          {screen === AppScreen.ASSET_MAP && (
            <AssetMap 
              assets={selectedUnit ? filteredAssetsByUnit : inventory.assets} 
              onBack={popScreen} 
              databaseMode={databaseMode} 
              initialMode={screenParams?.mapMode}
              // O endereço escolhido no inventário não recorta o mapa do hub:
              // em modo só leitura a vista abre na unidade toda. Só a abertura
              // depois de escolher o endereço leva o local para o enquadramento.
              initialLocation={screenParams?.mapReadOnly ? undefined : inventoryLocation ?? undefined}
              readOnly={screenParams?.mapReadOnly === true}
              tenantid={currentTenantid || user?.tenantid}
              filial={selectedUnit || undefined}
              filiaisConhecidas={inventory.companies}
              // Em modo só leitura (hub) a saída para o inventário nem é oferecida.
              onSelectLocation={screenParams?.mapReadOnly ? undefined : (loc) => {
                setInventoryLocation(loc);
                pushScreen(AppScreen.INVENTORY);
              }}
            />
          )}
          {screen === AppScreen.ACTIVE_SEARCH && (
            <ActiveSearch 
              assets={filteredAssetsByUnit} 
              onBack={popScreen} 
              onSelectAsset={(asset) => {
                handleSelectAsset(asset);
              }}
            />
          )}
          {screen === AppScreen.MODULE_SELECTION && (
            <ModuleSelector 
              username={user?.username || ''}
              userRole={user?.role}
              isDatabaseEmpty={isDatabaseEmpty}
              tenantid={user?.tenantid || ''}
              isOwner={user?.email?.toLowerCase() === ADMIN_EMAIL.toLowerCase()}
              onOpenDatabaseManager={() => pushScreen(AppScreen.DATABASE_MANAGER)}
              onOpenUserManagement={() => pushScreen(AppScreen.USER_MANAGEMENT)}
              onLogout={async () => {
                if (supabase) {
                  await logAuditEvent({
                    user_email: user?.email || 'unknown',
                    action: 'LOGOUT',
                    details: 'Usuário saiu do sistema.',
                    tenantid: user?.tenantid || readSessionTenantId() || ''
                  });
                  await supabase.auth.signOut();
                }
                clearPersistedSession();
                setUser(null);
                setCurrentModule(null);
                localStorage.removeItem('app_current_module');
                clearTenantContext();
                pushScreen(AppScreen.LOGIN);
              }}
              onSelect={(module) => {
                setCurrentModule(module);
                localStorage.setItem('app_current_module', module);
                if (module === AppModule.INVENTORY) {
                  pushScreen(AppScreen.WORK_CONTEXT_SELECTION);
                } else {
                  pushScreen(AppScreen.ASSET_CONTROL_HOME);
                }
              }}
            />
          )}
          {screen === AppScreen.ASSET_CONTROL_HOME && (
            <AssetControlModule 
              username={user?.username || ''}
              tenantid={user?.tenantid || readSessionTenantId() || ''}
              databaseMode={databaseMode}
              onBack={() => {
                setCurrentModule(null);
                localStorage.removeItem('app_current_module');
                pushScreen(AppScreen.MODULE_SELECTION);
              }}
            />
          )}
          {screen === AppScreen.USER_MANAGEMENT && (isAdmin ? <UserManagement users={users} setUsers={setUsers} onBack={() => { setOpenAddUserOnEntry(false); popScreen(); }} currentUser={user} setUser={setUser} availableUnits={availableUnits} unitsByTenant={unitsByTenant} databaseMode={databaseMode} initialAddOpen={openAddUserOnEntry} /> : <div className="flex items-center justify-center h-full"><p className="text-ink-muted uppercase font-bold tracking-widest">Acesso Restrito</p></div>)}
          {screen === AppScreen.FIELD_CONFIGURATOR && (isAdmin ? <FieldConfigurator assets={inventory.assets} currentEditable={inventory.editableFields || []} onSave={(f) => setInventory(prev => ({ ...prev, editableFields: f }))} onBack={popScreen} /> : <div className="flex items-center justify-center h-full"><p className="text-ink-muted uppercase font-bold tracking-widest">Acesso Restrito</p></div>)}
          {screen === AppScreen.QR_CODE_CONFIGURATOR && (isAdmin ? <QrCodeConfigurator assets={inventory.assets} currentQrCodeFields={inventory.qrCodeFields || ['ETIQUETA']} onSave={(f) => setInventory(prev => ({ ...prev, qrCodeFields: f }))} onBack={popScreen} /> : <div className="flex items-center justify-center h-full"><p className="text-ink-muted uppercase font-bold tracking-widest">Acesso Restrito</p></div>)}
          {screen === AppScreen.AUDIT_LOGS && (userHasPermission(user, 'view_audit_logs') ? <AuditLogs user={user} onBack={() => setHistory([AppScreen.MAIN_MENU])} databaseMode={databaseMode} /> : <div className="flex items-center justify-center h-full"><p className="text-ink-muted uppercase font-bold tracking-widest">Acesso Restrito</p></div>)}
          {screen === AppScreen.LOAD_HISTORY && (userHasPermission(user, 'manage_database') ? <LoadHistoryScreen onBack={popScreen} tenantid={(user?.tenantid || readSessionTenantId() || '').toString().trim().toUpperCase()} /> : <div className="flex items-center justify-center h-full"><p className="text-ink-muted uppercase font-bold tracking-widest">Acesso Restrito</p></div>)}
          {screen === AppScreen.CAMPAIGN_MANAGEMENT && (userHasPermission(user, 'manage_campaigns') || isAdminUser(user) ? (
            <CampaignManager 
              user={user} 
              onBack={returnToWorkContext} 
              onActivate={async (id) => {
                // Unified v2.6 Keys & Session Metadata
                const tid = (user?.tenantid || readSessionTenantId() || '').toString().trim();
                sessionStorage.setItem('tenantid', tid);
                localStorage.setItem('tenantid', tid);
                if (selectedUnit) {
                  sessionStorage.setItem('filial', selectedUnit);
                  localStorage.setItem('filial', selectedUnit);
                }
                sessionStorage.setItem('activeCampaignId', id);
                sessionStorage.setItem('activeCampaignStatus', 'ACTIVE');
                localStorage.setItem('app_current_campaign', id);

                // Cache do chip CAMPANHA no cartão da unidade: vale para os DOIS modos.
                // Antes só era gravado no ramo da nuvem; em INTERNAL (APK offline) o
                // cartão continuava com o chip apagado mesmo com a campanha ATIVA.
                if (selectedUnit) {
                  localStorage.setItem(`kardek_campanha_ativa_${normalizeKey(selectedUnit)}`, 'true');
                }

                if (selectedUnit && databaseMode === DatabaseMode.INTERNAL) {
                  try {
                    await sqliteService.salvarCampanhaAtiva(selectedUnit, id);
                  } catch (err) {
                    logger.error(">>> [App] Erro ao salvar campanha ativa corporativa no sqlite:", err);
                  }
                }

                setInventory(prev => ({ 
                  ...prev, 
                  currentCampaignId: id,
                  status: DatabaseStatus.LOADED 
                }));
                // Força atualização das estatísticas e estado reactivo antes de navegar
                await refreshCampaigns();
                pushScreen(AppScreen.INVENTORY);
              }}
              currentCampaignId={inventory.currentCampaignId}
              availableUnits={fullCompaniesWithStatus.map(c => c.name)}
              campaigns={campaigns}
              onRefresh={refreshCampaigns}
              // Manutenção do contrato: o dono vê as campanhas de TODAS as
              // filiais (a tela agrupa por filial). Sem a sentinela `TODAS` na
              // sessão, a unidade ativa não pode limitar esta tela.
              initialUnit={screenParams?.unitName || (isAdminUser(user) ? null : selectedUnit)}
              initialAction={screenParams?.campaignAction}
              tenantid={currentTenantid}
              unitId={currentUnitId}
              databaseMode={databaseMode}
            />
          ) : <div className="flex items-center justify-center h-full"><p className="text-ink-muted uppercase font-bold tracking-widest">Acesso Restrito</p></div>)}
          {/* Relatório do contrato inteiro: o dono lê todas as filiais carregadas;
              os outros perfis continuam limitados à sua unidade. */}
          {screen === AppScreen.GLOBAL_PERFORMANCE && (userHasPermission(user, 'view_global_performance') ? <GlobalPerformance assets={isAdminUser(user) ? inventory.assets : filteredAssetsByUnit} onBack={() => setHistory([AppScreen.MAIN_MENU])} /> : <div className="flex items-center justify-center h-full"><p className="text-ink-muted uppercase font-bold tracking-widest">Acesso Restrito</p></div>)}
          {screen === AppScreen.ACCOUNT_RECONCILIATION && (userHasPermission(user, 'view_reconciliation') ? <AccountReconciliation assets={filteredAssetsByUnit} onBack={popScreen} onUpdateAsset={updateAsset} onBulkUpdateAssets={bulkUpdateAssets} /> : <div className="flex items-center justify-center h-full"><p className="text-ink-muted uppercase font-bold tracking-widest">Acesso Restrito</p></div>)}
          {screen === AppScreen.SYNC_MANAGER && (
            <SyncManager 
              onBack={popScreen} 
              onSyncSuccess={async () => {
                const items = await getPendingSyncItems();
                setPendingPhotosCount(items.length);
                setSyncQueueLength(items.length);
              }}
              isFieldMode={isFieldMode}
              onToggleFieldMode={toggleFieldMode}
            />
          )}
          {screen === AppScreen.ONBOARDING && (
            <OnboardingWizard onComplete={completeOnboarding} onCancel={popScreen} />
          )}
                </>
              )} />
          </Routes>
        </div>
  
        {/* FloatingHelp agora é renderizado sempre que os termos forem aceitos, 
            permitindo acesso ao onboarding manual mesmo que não tenha sido completado automaticamente. */}
        <FloatingHelp 
          currentScreen={screen} 
          onCloseOnboarding={() => {
            localStorage.setItem('app_show_onboarding', 'false');
          }} 
          onOpenOnboarding={() => {
            pushScreen(AppScreen.ONBOARDING);
          }}
          onOpenPalette={() => setIsPaletteOpen(true)}
          isOpen={isHelpMenuOpen}
          onToggle={setIsHelpMenuOpen}
        />

        <PrivacyCenter 
          isOpen={isPrivacyCenterOpen} 
          onClose={() => setIsPrivacyCenterOpen(false)} 
        />

        {/* Indicador de Banco de Dados Local (Soberania) */}
        {databaseMode === DatabaseMode.INTERNAL && (screen !== AppScreen.LOGIN || (fileStatus?.status === 'expired' && !Capacitor.isNativePlatform())) && !isKeyboardVisible && (
          <motion.div 
            initial={{ x: -20, opacity: 0 }}
            animate={{ x: 0, opacity: 1 }}
            className="fixed bottom-[max(1.5rem,env(safe-area-inset-bottom))] left-[max(1.5rem,env(safe-area-inset-left))] z-[60] flex flex-col gap-2"
          >
            <div 
              onClick={handleReconnectFile}
              className="bg-[#1e293b]/95 backdrop-blur-xl px-4 py-3 rounded-2xl border border-white/10 shadow-[0_20px_50px_rgba(0,0,0,0.5)] flex items-center gap-3 cursor-pointer hover:bg-[#334155] transition-all group scale-95 md:scale-100"
            >
              <div className="relative">
                {sqliteService.getStorageSource() === 'PHYSICAL' ? (
                  <Database size={18} className="text-green-400 group-hover:scale-110 transition-transform" />
                ) : sqliteService.getStorageSource() === 'CACHE' ? (
                  <Database size={18} className="text-amber-400 animate-pulse" />
                ) : (
                  <Database size={18} className="text-red-400" />
                )}
                {sqliteService.getStorageSource() === 'PHYSICAL' && (
                  <motion.div 
                    initial={{ scale: 0 }}
                    animate={{ scale: 1 }}
                    className="absolute -top-1 -right-1"
                  >
                    <CheckCircle2 size={10} className="text-green-400 fill-[#1e293b]" />
                  </motion.div>
                )}
              </div>
              
              <div className="flex flex-col min-w-[80px]">
                <span className="text-[10px] font-black uppercase tracking-widest leading-none text-white flex items-center gap-1.5">
                  {sqliteService.getStorageSource() === 'PHYSICAL' ? 'SOBERANIA NATIVA' : 
                   sqliteService.getStorageSource() === 'CACHE' ? 'BANCO PERSISTENTE' : 'ARMAZENAMENTO LOCAL SEGURO'}
                  {(sqliteService.getStorageSource() === 'PHYSICAL' || sqliteService.getStorageSource() === 'CACHE') && (
                    <span className="w-1.5 h-1.5 bg-green-500 rounded-full animate-pulse shadow-[0_0_8px_rgba(34,197,94,0.6)]" />
                  )}
                </span>
                <div className="flex items-center gap-2 mt-1">
                  <span className="text-[8px] font-bold text-white/50 uppercase tracking-tighter truncate max-w-[120px]">
                    {sqliteService.getStorageSource() === 'PHYSICAL' 
                      ? 'Disco Android (Nativo)' 
                      : sqliteService.getStorageSource() === 'CACHE' ? 'MOTOR LOCAL INDEPENDENTE' : 'Aguardando Arquivo .db'}
                  </span>
                  {lastQueryLog && (
                    <span className="text-[8px] font-black text-blue-400 uppercase tracking-widest border-l border-white/10 pl-2">
                       {lastQueryLog}
                    </span>
                  )}
                </div>
                {sqliteService.getNativePath() && (
                  <span className="text-[7px] font-mono text-emerald-400 truncate max-w-[140px] mt-1 opacity-80">
                    {sqliteService.getNativePath()}
                  </span>
                )}
              </div>

              {lastLocalSave && (
                <div className="ml-2 pl-3 border-l border-white/10 flex flex-col">
                   <span className="text-[7px] font-black text-white/40 uppercase tracking-widest leading-none">Gravado</span>
                   <span className="text-[8px] font-bold text-green-400 uppercase tracking-tighter mt-0.5">
                     {new Date(lastLocalSave).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                   </span>
                </div>
              )}
            </div>
          </motion.div>
        )}

        {/* Indicador de Sincronização Offline (Fotos) */}
        {syncQueueLength > 0 && !isKeyboardVisible && (
          <motion.div 
            initial={{ y: 100, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            className="fixed bottom-[max(1.5rem,env(safe-area-inset-bottom))] left-1/2 -translate-x-1/2 z-[50] bg-ink text-white px-4 py-3 rounded-2xl shadow-2xl flex items-center gap-3 border border-white/10 backdrop-blur-md"
          >
            <div className="relative">
              <RefreshCw size={16} className="animate-spin text-accent" />
              <div className="absolute -top-1 -right-1 w-2 h-2 bg-accent rounded-full animate-ping"></div>
            </div>
            <div className="flex flex-col">
              <span className="text-[10px] font-black uppercase tracking-widest leading-none">Sincronizando Fotos</span>
              <span className="text-[8px] font-bold text-white/60 uppercase tracking-tighter mt-0.5">
                {syncQueueLength} {syncQueueLength === 1 ? 'item pendente' : 'itens pendentes'} na fila
              </span>
            </div>
          </motion.div>
        )}

        {/* Immersive Mode handled automatically on first interaction */}
      </div>

      {isPaletteOpen && (
        <div className="fixed inset-0 z-[2000] bg-bg-main/80 backdrop-blur-xl flex items-center justify-center p-4 sm:p-6 overflow-y-auto">
          <motion.div 
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            className="bg-surface border border-border rounded-[2.5rem] shadow-2xl w-full max-w-5xl relative max-h-[90vh] overflow-y-auto"
          >
            <button 
              onClick={() => setIsPaletteOpen(false)}
              className="absolute top-6 right-6 z-[2001] p-3 bg-surface border border-border text-ink rounded-full shadow-lg active:scale-95 transition-all"
            >
              <X size={20} />
            </button>
            <ThemePalette />
          </motion.div>
        </div>
      )}

      <Modal
        isOpen={modalConfig.isOpen}
        onClose={() => {
          if (modalConfig.onCancel) modalConfig.onCancel();
          setModalConfig((prev: ModalConfig) => ({ ...prev, isOpen: false }));
        }}
        onConfirm={() => {
          if (modalConfig.onConfirm) modalConfig.onConfirm();
          setModalConfig((prev: ModalConfig) => ({ ...prev, isOpen: false }));
        }}
        title={modalConfig.title}
        message={modalConfig.message}
        type={modalConfig.type}
        showCancel={modalConfig.showCancel}
        confirmText={modalConfig.confirmText}
        cancelText={modalConfig.cancelText}
      />

      {entradaNaNuvemAberta && (
        <EntrarNaNuvemModal
          emailInicial={user?.email || ''}
          onSucesso={() => {
            setEntradaNaNuvemAberta(false);
            setEntradaNaNuvemExpirada(false);
            logger.info('>>> [ModeSwitch] Sessão da nuvem aberta na troca; a reiniciar a app.');
            reiniciarAposTroca();
          }}
          onCancelar={() => {
            setEntradaNaNuvemAberta(false);
            if (entradaNaNuvemExpirada) {
              setEntradaNaNuvemExpirada(false);
              setModalConfig({
                isOpen: true,
                title: 'Sessão da Nuvem expirada',
                message: 'A descida parou e a base que já está no aparelho mantém-se. Para baixar a base oficial, toque em SINCRONIZAR e entre com o e-mail e a senha da nuvem.',
                type: 'warning'
              });
              return;
            }
            setModalConfig({
              isOpen: true,
              title: 'Base Oficial sem sessão',
              message: 'O modo já está na Base Oficial, mas sem a sua sessão a base aparece vazia. Entre quando tiver internet e a senha da nuvem para ver os dados.',
              type: 'warning'
            });
          }}
        />
      )}

      <Modal
        isOpen={isDuplicateModalOpen}
        onClose={() => {
          setIsDuplicateModalOpen(false);
          setPendingAssetUpdate(null);
        }}
        onConfirm={() => {
          if (pendingAssetUpdate) {
            commitAssetUpdate(pendingAssetUpdate);
          }
          setIsDuplicateModalOpen(false);
          setPendingAssetUpdate(null);
        }}
        title="Duplicidade Detectada"
        message={duplicateModalMessage}
        type="confirm"
        confirmText="Continuar"
        cancelText="Cancelar"
      />

      {isSyncing && (
        <div className="fixed inset-0 z-[10000] bg-surface/80 backdrop-blur-md flex flex-col items-center justify-center animate-fadeIn px-8 text-center">
          <div className="relative w-24 h-24 mb-6">
            <div className="absolute inset-0 border-4 border-accent/10 rounded-full"></div>
            <div className="absolute inset-0 border-4 border-accent border-t-transparent rounded-full animate-spin"></div>
            <div className="absolute inset-0 flex items-center justify-center text-accent">
              <Cloud size={32} className="animate-pulse" />
            </div>
          </div>
          <h3 className="text-sm font-black text-ink uppercase tracking-[0.2em] mb-2">
            {databaseMode === DatabaseMode.INTERNAL ? 'Processando Local' : 'Sincronizando Base'}
          </h3>
          <p className="text-[9px] font-bold text-ink-muted uppercase tracking-widest animate-pulse">
            {databaseMode === DatabaseMode.INTERNAL ? 'Aguarde, alternando modo de dados...' : 'Aguarde, baixando dados da nuvem...'}
          </p>
          {/* PASSO + RELÓGIO: o ecrã diz o que está a acontecer e há quanto
              tempo. Depois de alguns segundos dá ao operador uma saída real. */}
          <div className="mt-4 w-full max-w-xs">
            <p className="text-[10px] font-bold text-ink uppercase tracking-wider">
              {syncEtapa || 'A preparar…'}
            </p>
            <p className="mt-1 text-[10px] font-medium text-ink-muted">
              {syncDecorridoS}s{syncAtivosBaixados > 0 ? ` · ${syncAtivosBaixados} ativos já baixados` : ''}
            </p>
            {syncDecorridoS >= 12 && (
              <>
                <button
                  type="button"
                  onClick={handleContinuarSemNuvem}
                  className="mt-5 w-full py-3 bg-ink text-white rounded-xl text-[10px] font-black uppercase tracking-widest active:scale-95 transition-all"
                >
                  Continuar com a base do aparelho
                </button>
                <p className="mt-2 text-[9px] font-medium text-ink-muted leading-snug">
                  Nada é apagado. O Inventário abre com o que já está gravado; a descarga continua a correr e entra assim que concluir.
                </p>
              </>
            )}
          </div>
        </div>
      )}

      {isLoading && (
        <div className="fixed inset-0 z-[10000] bg-surface/80 backdrop-blur-md flex flex-col items-center justify-center animate-fadeIn">
          <div className="relative w-24 h-24 mb-6">
            <div className="absolute inset-0 border-4 border-accent/10 rounded-full"></div>
            <div className="absolute inset-0 border-4 border-accent border-t-transparent rounded-full animate-spin"></div>
            <div className="absolute inset-0 flex items-center justify-center text-accent">
              <Loader2 size={32} className="animate-spin" />
            </div>
          </div>
          <h3 className="text-sm font-black text-ink uppercase tracking-[0.2em] mb-2">Processando Login</h3>
          <p className="text-[9px] font-bold text-ink-muted uppercase tracking-widest animate-pulse">Aguarde, validando credenciais...</p>
        </div>
      )}

      {/* Overlay de Reconexão e Processamento (Pessimismo Saudável) */}
      {(showReconnectOverlay || isProcessing) && (
        <div className="fixed inset-0 z-[20000] bg-slate-900/95 backdrop-blur-2xl flex flex-col items-center justify-center p-8 text-center animate-fadeIn">
          <div className="w-24 h-24 bg-blue-600 rounded-[2rem] flex items-center justify-center mb-8 shadow-2xl shadow-blue-500/40 relative overflow-hidden">
            {isProcessing ? (
              <Activity className="text-white relative z-10 animate-pulse" size={48} />
            ) : (
              <HardDrive className="text-white relative z-10" size={48} />
            )}
            <motion.div 
              animate={{ rotate: 360 }}
              transition={{ duration: 4, repeat: Infinity, ease: "linear" }}
              className="absolute inset-0 border-[8px] border-white/20 border-t-white/80 rounded-full"
            />
          </div>
          
          <h2 className="text-2xl font-black text-white uppercase tracking-tighter mb-4">
            {isProcessing ? 'Persistindo no Banco SQL...' : 'Reconectando ao Banco de Dados Local...'}
          </h2>
          
          <p className="text-slate-400 text-sm max-w-md mb-10 leading-relaxed font-medium">
            {isProcessing ? (
              <>
                GBR Governança: Aguardando o <span className="text-blue-400 font-bold">COMMIT</span> físico no SQLite para garantir a integridade da auditoria. 
                Sua interface será liberada somente após o sucesso operacional.
              </>
            ) : (
              fileStatus?.linkType === 'DIRECTORY' ? (
                <>
                  O navegador precisa de permissão para acessar a pasta:<br/>
                  <span className="text-blue-400 font-bold">&quot;{fileStatus?.folderName}&quot;</span><br/>
                  onde o arquivo <span className="text-slate-300 italic">{fileStatus?.fileName}</span> está localizado.
                </>
              ) : (
                <>
                  O navegador perdeu o vínculo físico com o arquivo individual:<br/>
                  <span className="text-blue-400 font-bold">&quot;{fileStatus?.fileName}&quot;</span>.
                </>
              )
            )}
          </p>
          
          <div className="bg-slate-800/50 p-4 rounded-xl border border-slate-700/50 mb-8 max-w-sm">
             <p className="text-[10px] text-slate-400 leading-normal text-left">
               <span className="text-blue-400 font-black">SEGURANÇA DO NAVEGADOR:</span> Por restrições de privacidade (&quot;Sandbox&quot;), o navegador não revela o caminho absoluto do seu disco (Ex: C:\Usuarios\...). Ele identifica apenas o nome da pasta selecionada por você. O vínculo permanece intacto no diretório que você mapeou originalmente.
             </p>
          </div>
          
          <button 
            onClick={handleReconnectFile}
            disabled={isReconnecting}
            className="w-full max-w-xs py-5 bg-blue-600 text-white rounded-[1.5rem] font-bold uppercase tracking-widest shadow-xl shadow-blue-500/20 active:scale-95 transition-all flex items-center justify-center gap-3 disabled:opacity-70"
          >
            {isReconnecting ? (
              <Loader2 size={24} className="animate-spin" />
            ) : (
              <>
                <RefreshCw size={20} className="animate-spin-slow" />
                Reconfirmar Permissão
              </>
            )}
          </button>
          
          <button 
            onClick={async () => {
               if (window.confirm("Isso removerá o vínculo com a pasta atual. Você precisará vincular novamente. Deseja prosseguir?")) {
                  await sqliteService.hardResetDatabase();
                  window.location.reload();
               }
            }}
            className="mt-4 text-[10px] text-red-400 font-bold uppercase tracking-widest hover:underline"
          >
            Desvincular e Reiniciar Sistema
          </button>
          
          <p className="mt-8 text-[10px] text-ink-muted font-bold uppercase tracking-widest opacity-50">
            Soberania de Dados Ativa (Modo Interno)
          </p>
        </div>
      )}

      {isPasswordRecovery && (
        <RecoveryPassword
          onDone={() => {
            limparRecuperacaoDeSenha();
            setIsPasswordRecovery(false);
            setUser(null);
            setIsSessionValid(false);
            pushScreen(AppScreen.LOGIN);
            setModalConfig({
              isOpen: true,
              title: 'Senha Alterada',
              message: 'A nova senha foi definida. Entre com ela para continuar.',
              type: 'info'
            });
          }}
          onCancel={() => {
            limparRecuperacaoDeSenha();
            setIsPasswordRecovery(false);
            // Desistir tem de matar a sessão temporária do link: sem isto ela
            // sobrevivia ao ecrã e podia voltar como login normal no reload.
            if (supabase) void supabase.auth.signOut();
            pushScreen(AppScreen.LOGIN);
          }}
        />
      )}
    </ErrorBoundary>
  );
};

export default App;
