
/**
 * GBR v24.50 KARDEK - REGISTRADOR DE SOBERANIA NATIVA
 * 
 * Query Principal de Alimentação da Unidade Operacional Selecionada (Filtro Estrito SQLite):
 * SELECT * FROM ativos WHERE TRIM(filial) = ? AND _is_deleted = 0;
 * 
 * Assinatura do Componente de Listagem de Ativos (Garantia de Isolamento Total):
 * export const Inventory: React.FC<InventoryProps>
 */

import React, { useState, useMemo, useCallback, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Virtuoso, VirtuosoHandle } from 'react-virtuoso';
import { Asset, TagInventario, ScannerMode, InventorySearchMode, ScanFeedbackMode, User } from '../types';
import Scanner from './Scanner';
import { recordConfirmationPhase, resetScanDiagnostics } from '../utils/scanDiagnostics';
import { useThermalBudget } from '../hooks/useThermalBudget';
import { extractEtiquetaFromQrData, QR_FIELD_ORDER } from '../utils/qrUtils';
import {
  effectiveAssetAddress,
  localDoLote,
  pickAssetAddress,
  rotuloDePara
} from '../utils/assetAddress';
import { assetGpsPair } from '../utils/assetGps';
import { marcarAlteracaoLocal } from '../utils/pendencia';
import { generateUUID } from '../services/supabaseService';
import { telemetryService } from '../services/telemetryService';
import { useDeviceMetrics } from '../hooks/useDeviceMetrics';
import { localDb } from '../services/localDbService';
import { queueAssetBackupMirror } from '../services/persistenceService';
import { sqliteService } from '../services/sqliteService';
import { MemoryGuardService } from '../services/MemoryGuardService';
import { normalizeKey } from '../utils/schema';
import { comPrazoDeLeitura } from '../utils/prazoDeLeitura';
import { SEM_LOCAL_LABEL } from '../constants/addressLabels';
import { isConferido, marcarConferido } from '../utils/conferencia';
import { LEITURA_ABRIU_PAINEL } from '../utils/scanOutcome';
import type { ScanOptions, ScanResult } from './scannerTypes';
import {
  MOTIVO_LEITURA_REPETIDA,
  MOTIVO_LEITOR_PARADO,
  MOTIVO_PAINEL_ABERTO,
  registarMotivoDaLeitura,
  limparMotivoDaLeitura
} from '../utils/motivoDaLeitura';
import {
  ACAO_INVENTARIADO_EM_OUTRA_FILIAL,
  etiquetaDeCopiaDeOutraFilial,
  marcarOrigemInventariadaEmOutraFilial,
} from '../utils/copiaDeOutraFilial';
import { canonicalKey } from '../utils/normalize';
import { formatDateBR, formatCurrency, formatEtiqueta } from '../utils/formatUtils';
import { valorDeAquisicao } from '../utils/valorAquisicao';
import { findSerialDuplicates } from '../utils/assetDuplicates';
import { duplicadoDaInclusaoManual, rascunhoDaInclusaoManual } from '../utils/rascunhoInclusaoManual';
import { findBatchGroup, findBatchGroupBySearch, splitByAddress, batchLabel, addressKey, plaquetaKey, unitKey } from '../utils/etiquetaGroup';
import {
  buildCopyForNewItem,
  getDeviceCode,
  radSequenceOf,
  readRadCounter,
  writeRadCounter,
} from '../utils/copyAssetForNewItem';
import { AssetListItem } from './AssetListItem';
import PreferencesPanel from './PreferencesPanel';
import { resolvePersistedTag } from '../services/tagService';
import { assetRepository } from '../services/assetRepository';
import {
  INVENTARIO_AREAS_TRAVA,
  semAreaEscolhida,
  vincularAreaAoAtivo,
} from './InventoryAreaGuard';

import { reverseGeocode } from '../services/geocodingService';
import { getCurrentLocation } from '../utils/gpsUtils';
import { 
  MapPin, 
  Check,
  CheckCircle2,
  ChevronRight,
  CheckSquare,
  Plus,
  Search,
  X,
  AlertTriangle,
  FilePlus2,
  Camera,
  Loader2,
  Database,
  Mic,
  ShieldAlert,
  ArrowLeft,
  Settings2,
  ChevronDown,
  Thermometer,
  BatteryFull,
  FileText
} from 'lucide-react';

import { QRCodeSVG } from 'qrcode.react';


interface AssetCardProps {
  asset: Asset;
  selectedLocation: string | null;
  onSelect: (a: Asset) => void;
  onMakeDecision: (id: string, decision: 'YES' | 'NO') => void;
  selectedUnit: string | null;
  hasLocalPhoto?: boolean;
  onShowQr?: (asset: Asset) => void;
  mostrarGps?: boolean;
  onAddPhoto?: (asset: Asset) => void;
  onEnviarAgora?: (asset: Asset) => Promise<{ sincronizado: boolean; mensagem: string }>;
}

const normalizeKeyFast = (s: string | null | undefined) => {
  if (!s) return '';
  return s.toString().toUpperCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Z0-9]/g, '')
    .trim();
};

/**
 * Endereço efetivo do ativo — MESMA regra de `getLocationsWithStats`, do
 * `AddressSelector`, do App e da busca ativa (`utils/assetAddress`): o local
 * auditado (`_localMaster`) vence o endereço da base.
 */
const assetAddressKey = (a: Asset): string => normalizeKeyFast(effectiveAssetAddress(a));

/**
 * Sentinela do seletor de área: escolher esta opção troca a lista pelo campo
 * digitado, para uma área NOVA entrar sem existir na base (o operador pode
 * estar a abrir uma sala que só existe no papel).
 */
const VALOR_AREA_LIVRE = '__area_livre__';

/**
 * Pertence à unidade em auditoria? Tolera divergência de grafia entre `filial`
 * (texto) e `_unitid`/código numérico — mesma tolerância da carga indexada de
 * `fetchUnitAssets` no App.tsx, para a lista não desaparecer por um detalhe de nome.
 */
const belongsToUnit = (a: Asset, activeFilial: string): boolean => {
  const target = normalizeKeyFast(activeFilial);
  if (!target) return true;
  const keys = [normalizeKeyFast(String(a.filial || '')), normalizeKeyFast(String(a._unitid || ''))].filter(Boolean);
  if (keys.some(k => k === target)) return true;
  const targetCode = target.match(/^\d+/)?.[0];
  return !!targetCode && keys.some(k => k.match(/^\d+/)?.[0] === targetCode);
};

const AssetCard = React.memo(({ 
  asset, selectedLocation, onSelect, onMakeDecision, selectedUnit, hasLocalPhoto, onShowQr, mostrarGps, onAddPhoto, onEnviarAgora
}: AssetCardProps) => {
  return (
    <AssetListItem 
      asset={asset}
      selectedLocation={selectedLocation}
      onSelect={onSelect}
      onMakeDecision={onMakeDecision}
      selectedUnit={selectedUnit}
      hasLocalPhoto={hasLocalPhoto}
      onShowQr={onShowQr}
      mostrarGps={mostrarGps}
      onAddPhoto={onAddPhoto}
      onEnviarAgora={onEnviarAgora}
    />
  );
});

AssetCard.displayName = 'AssetCard';

import { getAllLocalPhotoIds, saveLocalPhoto } from '../services/photoService';
import { addToSyncQueue, enviarAtivoAgora } from '../services/syncService';
import { compressImage } from '../utils/imageUtils';
import { getDatabaseMode } from '../services/supabaseService';
import { logger } from '../utils/logger';

interface InventoryProps {
  assets: Asset[];
  allAssets: Asset[];
  onUpdateAsset: (asset: Asset) => void | Promise<void>;
  onSelectAsset: (asset: Asset) => void;
  selectedLocation: string | null;
  selectedUnit: string | null;
  scannerMode: ScannerMode;
  searchMode: InventorySearchMode;
  onUpdateSearchMode: (mode: InventorySearchMode) => void;
  onUpdateScannerMode: (mode: ScannerMode) => void;
  autoConfirmOnScan: boolean;
  onUpdateAutoConfirm: (val: boolean) => void;
  scanFeedbackMode: ScanFeedbackMode;
  onUpdateScanFeedbackMode: (mode: ScanFeedbackMode) => void;
  darkMode: boolean;
  onUpdateDarkMode: (val: boolean) => void;
  onUpdateBatterySaver: (val: boolean) => void;
  onOpenConsultation: () => void;
  onOpenSignature: () => void;
  inventorySearchValue: string | null;
  clearInventorySearchValue: () => void;
  batterySaver: boolean;
  onSyncFromCloud: () => Promise<void>;
  /** Recarrega a lista depois de um ativo subir para a Base Oficial. */
  onAssetSynced?: () => void;
  user: User | null;
  currentCampaignId?: string;
  /** Campos escolhidos em PAINEL DE CONTROLE → Configurar QR Code. */
  qrCodeFields?: string[];
}

const Inventory: React.FC<InventoryProps> = ({ 
  assets, 
  allAssets, 
  onUpdateAsset, 
  onSelectAsset, 
  selectedLocation, 
  selectedUnit, 
  scannerMode, 
  searchMode, 
  onUpdateSearchMode, 
  onUpdateScannerMode, 
  autoConfirmOnScan, 
  onUpdateAutoConfirm,
  scanFeedbackMode, 
  onUpdateScanFeedbackMode,
  darkMode,
  onUpdateDarkMode,
  onUpdateBatterySaver,
  onOpenConsultation, 
  onOpenSignature,
  inventorySearchValue, 
  clearInventorySearchValue, 
  batterySaver,
  onAssetSynced,
  user,
  currentCampaignId,
  qrCodeFields = ['ETIQUETA']
}) => {
  const [displayValue, setDisplayValue] = useState('');
  const [committedSearch, setCommittedSearch] = useState('');
  const [activeFilter, setActiveFilter] = useState<'pending' | 'checked'>('pending');
  const [globalSearchResults, setGlobalSearchResults] = useState<Asset[]>([]);
  // Etiqueta cuja busca nas OUTRAS filiais já terminou: distingue «ainda não
  // perguntei» de «perguntei e não há nenhum ativo com esta plaqueta».
  const [globalSearchTerm, setGlobalSearchTerm] = useState<string | null>(null);
  const [sreNotification, setSreNotification] = useState<{ type: 'success' | 'warning' | 'error' | 'info'; message: string; subText?: string } | null>(null);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);

  // INVENTÁRIO POR ÁREA — a área é o `endereco` do ativo (o mesmo nome que o
  // cartão de áreas usa). O operador escolhe na lista; sem escolha vale o
  // endereço já aberto no inventário (`selectedLocation`). Unidade sem nenhum
  // `endereco` não fica trancada: a tela passa a pedir a área digitada.
  const [areaEscolhida, setAreaEscolhida] = useState('');
  // Área digitada à mão: mantém a saída para uma área que ainda não existe na
  // base, mesmo quando a lista do ENDEREÇO FÍSICO tem endereços.
  const [areaLivre, setAreaLivre] = useState(false);
  const areaEfetiva = String(areaEscolhida || selectedLocation || '').trim();
  const areaEfetivaRef = useRef(areaEfetiva);
  useEffect(() => {
    areaEfetivaRef.current = areaEfetiva;
  }, [areaEfetiva]);

  // PONTO ÚNICO DO CARIMBO DA ÁREA. Os três destinos de escrita desta tela
  // (o ativo da conferência, a linha do Dexie logo na leitura e o lote) usam
  // este objeto. Fora daqui ninguém carimba área: `cleanAndCapitalizeAsset` só
  // limpa identidade e não inventa campo de gravação.
  const carimboDaArea = useCallback(
    (): { areaId?: string; areaName?: string } => vincularAreaAoAtivo(areaEfetivaRef.current),
    []
  );

  // Auto-dismiss SRE notification after 4 seconds
  useEffect(() => {
    if (sreNotification) {
      const timer = setTimeout(() => {
        setSreNotification(null);
      }, 4000);
      return () => clearTimeout(timer);
    }
  }, [sreNotification]);

  // A2 — o diagnóstico de leitura é da sessão, não do aparelho: o ring (30
  // tentativas, em memória) nasce limpo ao entrar no inventário, para a linha
  // do rodapé do leitor (A1a) não mostrar um motivo do local anterior. Fica aqui
  // e não no Scanner: fechar e abrir a câmara é a mesma sessão.
  useEffect(() => {
    resetScanDiagnostics();
  }, []);

  // 3. ISOLAMENTO DE CONCORRÊNCIA E MEMÓRIA (MUTEX & MEMGUARD)
  // No evento de desmonte do componente (useEffect cleanup), invoque MemoryGuardService.releaseMassiveArray
  useEffect(() => {
    return () => {
      logger.info(">>> [MemoryGuard] Componente Inventory desmontado. Limpando arrays massivos de cache...");
      MemoryGuardService.releaseMassiveArray(globalSearchResults);
    };
  }, [globalSearchResults]);

  const cleanAndCapitalizeAsset = useCallback((rawAsset: Asset): Asset => {
    const cleanTenantid = String(rawAsset.tenantid || user?.tenantid || '').trim().toUpperCase();
    const cleanFilial = String(rawAsset.filial || selectedUnit || user?.filial || '').trim().toUpperCase();
    
    if (!cleanTenantid || cleanTenantid === 'NULL' || cleanTenantid === 'UNDEFINED' || cleanTenantid === '') {
      alert("Erro de Governança: tenantid inválido ou não autenticado.");
      throw new Error("tenantid inválido ou não autenticado para gravação.");
    }

    if (!cleanFilial || cleanFilial === 'NULL' || cleanFilial === 'UNDEFINED' || cleanFilial === '') {
      alert("Erro de Governança: filial inválido.");
      throw new Error("Filial inválido para gravação.");
    }

    const trimmedAsset = { ...rawAsset } as unknown as Record<string, unknown>;
    delete trimmedAsset.tenantid;
    delete trimmedAsset.tenantid;
    delete trimmedAsset.tenantid;
    delete trimmedAsset._unitid;
    delete trimmedAsset.unitid;

    return {
      ...trimmedAsset,
      tenantid: cleanTenantid,
      filial: cleanFilial
    } as Asset;
  }, [user, selectedUnit]);

  // MECANISMO DE PERSISTÊNCIA ESPELHADA (DUPLO GRAVADOR)
  const handleUpdateAssetWithBackup = useCallback(async (cleanAsset: Asset) => {
    // INVENTÁRIO POR ÁREA: todo o ativo de UMA conferência é escrito por aqui,
    // por isso a área entra neste ponto e em mais nenhum.
    cleanAsset = {
      ...cleanAsset,
      ...carimboDaArea()
    };
    // O resguardo em localStorage é coalescido (uma escrita por janela em vez de
    // um parse/stringify de todo o array a cada conferência). A gravação local
    // (Dexie) e o estado visual correm imediatamente, sem esperar a rede.
    try {
      const activeTenantid = String(cleanAsset.tenantid || user?.tenantid || '').trim().toUpperCase();
      const activeFilial = String(cleanAsset.filial || selectedUnit || user?.filial || 'MATRIZ').trim().toUpperCase();
      queueAssetBackupMirror(cleanAsset, activeTenantid, activeFilial);
    } catch (e) {
      logger.warn(">>> [Persistência Espelhada] Erro ao agendar backup de contingência:", e);
    }
    
    await onUpdateAsset(cleanAsset);
  }, [onUpdateAsset, user, selectedUnit, carimboDaArea]);

  const hasRecoveredRef = useRef(false);

  // ROTINA AUTÔNOMA DE RETOMADA (RECOVERY BOOT)
  useEffect(() => {
    const runRecoveryBoot = async () => {
      if (hasRecoveredRef.current) return;
      hasRecoveredRef.current = true;
      
      const activeTenantid = String(user?.tenantid || '').trim().toUpperCase();
      const activeFilial = String(selectedUnit || user?.filial || 'MATRIZ').trim().toUpperCase();
      const backupKey = `gbr_backup_${activeTenantid}_${activeFilial}`;
      
      const rawBackup = localStorage.getItem(backupKey);
      if (!rawBackup) return;
      
      try {
        const backupArray: Asset[] = JSON.parse(rawBackup);
        if (!Array.isArray(backupArray) || backupArray.length === 0) return;
        
        logger.info(`>>> [Recovery Boot] Encontrados ${backupArray.length} registros remanescentes de contingência no localStorage.`);
        
        let recoveredCount = 0;
        for (const backedAsset of backupArray) {
          const currentLocalObj = allAssetsRef.current.find(a => String(a.id) === String(backedAsset.id));
          const isAlreadyConferido = !!currentLocalObj && isConferido(currentLocalObj);
          
          if (!isAlreadyConferido) {
            logger.info(`>>> [Recovery Boot] Recuperando ativo órfão/pendente de gravação local: ${backedAsset.id} (Etiqueta: ${backedAsset.etiqueta})`);
            await onUpdateAsset(backedAsset);
            recoveredCount++;
          }
        }
        
        logger.info(`>>> [Recovery Boot] Rotina concluída. ${recoveredCount} ativos recuperados e reinseridos.`);
        localStorage.removeItem(backupKey);
      } catch (err) {
        logger.warn('>>> [Recovery Boot] Erro durante processamento da rotina autônoma de retomada:', err);
        hasRecoveredRef.current = false;
      }
    };
    
    if (allAssets.length > 0) {
      runRecoveryBoot();
    }
  }, [allAssets.length, onUpdateAsset, user, selectedUnit]);
  

  const [localPhotoIds, setLocalPhotoIds] = useState<Set<string>>(new Set());
  const [qrModalAsset, setQrModalAsset] = useState<Asset | null>(null);

  // QR DO ATIVO = ETIQUETA + os campos definidos em "Configurar QR Code".
  // A etiqueta vem SEMPRE primeiro (é o que o leitor usa para localizar o
  // ativo); os demais seguem a ordem oficial de `QR_FIELD_ORDER`.
  const qrFieldKeys = useMemo(() => {
    const keys: string[] = ['ETIQUETA'];
    for (const raw of qrCodeFields || []) {
      const field = String(raw || '').trim();
      if (!field) continue;
      if (!keys.some(k => k.toUpperCase() === field.toUpperCase())) keys.push(field);
    }
    const rank = (field: string) => {
      const index = QR_FIELD_ORDER.findIndex(o => o.toUpperCase() === field.toUpperCase());
      return index === -1 ? QR_FIELD_ORDER.length : index;
    };
    return keys.sort((a, b) => rank(a) - rank(b));
  }, [qrCodeFields]);

  // Valores já formatados (data/moeda) na mesma ordem do QR — o modal mostra
  // exatamente o que foi codificado, campo a campo.
  const qrModalFieldValues = useMemo(() => {
    if (!qrModalAsset) return [] as Array<{ field: string; value: string }>;
    const record = qrModalAsset as unknown as Record<string, unknown>;
    const out: Array<{ field: string; value: string }> = [];
    for (const field of qrFieldKeys) {
      const key = canonicalKey(field);
      const raw = record[key] ?? record[field] ?? record[field.toUpperCase()];
      const upper = field.toUpperCase();
      // O valor de aquisição sai da regra única (texto literal incluído).
      let value = upper === 'VLRAQUISIC'
        ? String(valorDeAquisicao(qrModalAsset))
        : String(raw ?? '').trim();
      if (!value) continue;
      if (upper === 'DATAAQUISIC' || upper === 'DATABAIXA') value = formatDateBR(value);
      if (upper === 'VLRAQUISIC') value = formatCurrency(value);
      out.push({ field, value });
    }
    return out;
  }, [qrModalAsset, qrFieldKeys]);

  const qrModalData = useMemo(
    () => qrModalFieldValues.map(item => item.value).join('\n'),
    [qrModalFieldValues]
  );

  // BARREIRA DE PROTEÇÃO CONTRA REFRESH (F5 SEGURO)
  // AUTO-REPARO SRE: além de observar o flag, tenta inicializar o motor Dexie
  // quando ele não estiver pronto (init() é idempotente e db.open() em banco já
  // aberto é no-op). Isso impede o congelamento eterno em "RE-INICIALIZANDO
  // SISTEMA GBR" quando isInitialized estiver false por qualquer motivo.
  const [isDbReady, setIsDbReady] = useState(sqliteService.getIsInitialized());

  useEffect(() => {
    let isMounted = true;
    let checkTimer: NodeJS.Timeout | null = null;
    const verifyDatabaseInit = async () => {
      if (!isMounted) return;
      if (!sqliteService.getIsInitialized()) {
        try {
          await sqliteService.init(true);
        } catch (err) {
          logger.warn('>>> [Inventory] Falha na inicialização de emergência do motor Dexie:', err);
        }
      }
      if (!isMounted) return;
      const initialized = sqliteService.getIsInitialized();
      if (initialized) {
        setIsDbReady(true);
      } else {
        checkTimer = setTimeout(verifyDatabaseInit, 100);
      }
    };
    verifyDatabaseInit();
    return () => {
      isMounted = false;
      if (checkTimer) clearTimeout(checkTimer);
    };
  }, []);

  // Telemetria e Hardware — métricas vêm do poller partilhado (5 s), que também
  // alimenta o cabeçalho. Aqui só interessa a regra térmica.
  const deviceMetrics = useDeviceMetrics();
  const [torch, setTorch] = useState<'on' | 'off'>('off');
  const [isPersistingScan, setIsPersistingScan] = useState(false);

  // Regra térmica e captura 7a vivem juntas no `useThermalBudget`
  // (abaixo, depois de `isScannerOpen`): bloqueio aos 48 °C, libertação aos
  // 45 °C e o relógio do orçamento térmico que vai decidir o degrau de fps
  // (7b). Separados, a regra que pára as leituras e a medição podiam divergir.

  // Controle de Lanterna (Auto-off 15s)
  useEffect(() => {
    let timer: NodeJS.Timeout;
    if (torch === 'on') {
      timer = setTimeout(() => setTorch('off'), 15000);
    }
    return () => clearTimeout(timer);
  }, [torch]);

  useEffect(() => {
    const fetchLocalPhotoIds = async () => {
      const ids = await getAllLocalPhotoIds();
      setLocalPhotoIds(new Set(ids));
    };
    fetchLocalPhotoIds();
    
    // Listener para atualizações de fotos
    const handlePhotoUpdate = () => fetchLocalPhotoIds();
    window.addEventListener('gbr_photo_synced', handlePhotoUpdate);
    return () => window.removeEventListener('gbr_photo_synced', handlePhotoUpdate);
  }, []);

  // FOTO PELO CARTÃO (aba CONFERIDOS): o inventariador escolhe o item e a
  // câmara abre já para esse ativo. O ficheiro segue o mesmo caminho da ficha:
  // comprime, guarda no aparelho e entra na fila de envio para a nuvem.
  const photoInputRef = useRef<HTMLInputElement>(null);
  const photoTargetRef = useRef<Asset | null>(null);

  const handleCardAddPhoto = useCallback((asset: Asset) => {
    photoTargetRef.current = asset;
    photoInputRef.current?.click();
  }, []);

  // ENVIAR ESTE ATIVO AGORA: o selo do cartão abre o motivo e este botão corre
  // a fila normal para o registo escolhido. Quando sobe, a lista é recarregada
  // para o cartão mostrar o estado novo.
  const handleEnviarAgora = useCallback(async (asset: Asset) => {
    const resultado = await enviarAtivoAgora(String(asset.primarykey || asset.id || ''));
    if (resultado.sincronizado) onAssetSynced?.();
    return resultado;
  }, [onAssetSynced]);

  const handleCardPhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    const asset = photoTargetRef.current;
    photoTargetRef.current = null;
    if (!file || !asset) return;

    try {
      const compressed = await compressImage(file);
      await saveLocalPhoto(String(asset.id), compressed);
      if (!String(getDatabaseMode()).startsWith('INTERNAL')) {
        await addToSyncQueue(
          String(asset.id),
          compressed,
          String(asset.tenantid || user?.tenantid || '')
        );
      }
      setLocalPhotoIds((prev) => {
        const next = new Set(prev);
        next.add(String(asset.id));
        return next;
      });
      setSreNotification({
        type: 'success',
        message: `Foto adicionada ao ativo ${formatEtiqueta(asset.etiqueta)}`,
        subText: 'Guardada no aparelho. Sobe para a nuvem quando houver rede.'
      });
    } catch (err) {
      logger.error('>>> [Inventory] Falha ao adicionar foto ao ativo:', err);
      setSreNotification({
        type: 'error',
        message: 'Não foi possível adicionar a foto.'
      });
    }
  };
  const [isManualEntryOpen, setIsManualEntryOpen] = useState(false);
  const [isSavingManualEntry, setIsSavingManualEntry] = useState(false);
  const [isListening, setIsListening] = useState<string | null>(null);

  const [manualAsset, setManualAsset] = useState<Partial<Asset>>({});
  // FICHA DO ATIVO em modo LEITURA, aberta a partir de "não localizado" ou da
  // busca em outras unidades. Nada aqui altera o registo de origem: só existe
  // para o auditor ver o bem e, se quiser, copiar os dados para o item novo
  // desta unidade/endereço. ADOTADO EXTERNO deixa de ser criado por padrão.
  const [fichaPreview, setFichaPreview] = useState<Asset | null>(null);
  const [isScannerOpen, setIsScannerOpen] = useState(false);

  // Captura 7a — os três sinais que já mandavam no ecrã mandam também no
  // relógio: a temperatura do poller, o leitor aberto e o standby. O relógio só
  // anda com o leitor a correr (standby, pausa e bloqueio são tempo fora).
  const isThermalBlocked = useThermalBudget({
    tempC: deviceMetrics.temp,
    measured: deviceMetrics.source === 'device',
    scannerOpen: isScannerOpen,
    // Sem o standby automático de 30 s, o leitor só pára pelo bloqueio térmico;
    // o hook já exclui esse tempo pelo sinal `blocked`.
    paused: false
  });
  const [duplicateAsset, setDuplicateAsset] = useState<Asset | null>(null);
  // Gravação de novo de um ativo já inventariado neste endereço (sobrescreve).
  const [reconferindo, setReconferindo] = useState(false);

  // Conferência em lote disparada pelo clique no item (plaqueta repetida).
  const [batchGroup, setBatchGroup] = useState<Asset[]>([]);
  const [batchCheckedIds, setBatchCheckedIds] = useState<Set<string>>(new Set());
  const [isBatchGroupSaving, setIsBatchGroupSaving] = useState(false);
  const [scannedAsset, setScannedAsset] = useState<Asset | null>(null);
  const [scannedResult, setScannedResult] = useState<string | null>(null);

  // ALERTA DE DUPLICIDADE DE SERIAL: o cadastro manual de NOVO ITEM não pode
  // criar um segundo registro com o mesmo número de série de outro ativo.
  const manualSerialConflicts = useMemo(
    () => (isManualEntryOpen ? findSerialDuplicates(manualAsset.serial, allAssets, manualAsset.id) : []),
    [isManualEntryOpen, manualAsset.serial, manualAsset.id, allAssets]
  );
  const [isGeocoding, setIsGeocoding] = useState(false);
  const [showGlobalSearchResolution, setShowGlobalSearchResolution] = useState<string | null>(null);
  const [isHierarchyLoading, setIsHierarchyLoading] = useState(false);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const virtuosoRef = useRef<VirtuosoHandle>(null);

  // v24.50: Restauração de Scroll (UX de Campo)
  useEffect(() => {
    const savedIndex = sessionStorage.getItem(`gbr_scroll_index_${selectedUnit}_${selectedLocation || 'all'}`);
    if (savedIndex && virtuosoRef.current) {
      const index = parseInt(savedIndex, 10);
      if (index > 0) {
        logger.info(`>>> [UX] Restaurando posição de scroll para o índice: ${index}`);
        // Pequeno delay para garantir que a renderização do Virtuoso completou
        const timer = setTimeout(() => {
          virtuosoRef.current?.scrollToIndex({ index, align: 'start' });
        }, 300);
        return () => clearTimeout(timer);
      }
    }
  }, [selectedUnit, selectedLocation]);

  const handleRangeChanged = useCallback((range: { startIndex: number }) => {
    if (range.startIndex > 0) {
      sessionStorage.setItem(`gbr_scroll_index_${selectedUnit}_${selectedLocation || 'all'}`, range.startIndex.toString());
    }
  }, [selectedUnit, selectedLocation]);

  // Refs para manter callbacks estáveis e evitar reinício do scanner a cada atualização de estado
  const allAssetsRef = useRef(allAssets);
  const selectedLocationRef = useRef(selectedLocation);
  const selectedUnitRef = useRef(selectedUnit);
  const onUpdateAssetRef = useRef(handleUpdateAssetWithBackup);
  const autoConfirmOnScanRef = useRef(autoConfirmOnScan);
  const scanFeedbackModeRef = useRef(scanFeedbackMode);
  const lastScanTime = useRef<number>(0);
  const lastScanResult = useRef<string>('');
  const lastBusyNoticeAtRef = useRef(0);
  const isModalOpenRef = useRef(false);

  useEffect(() => { allAssetsRef.current = allAssets; }, [allAssets]);
  useEffect(() => { selectedLocationRef.current = selectedLocation; }, [selectedLocation]);
  useEffect(() => { selectedUnitRef.current = selectedUnit; }, [selectedUnit]);
  useEffect(() => { onUpdateAssetRef.current = handleUpdateAssetWithBackup; }, [handleUpdateAssetWithBackup]);
  useEffect(() => { autoConfirmOnScanRef.current = autoConfirmOnScan; }, [autoConfirmOnScan]);
  useEffect(() => { scanFeedbackModeRef.current = scanFeedbackMode; }, [scanFeedbackMode]);
  
  // PONTO ÚNICO DA CONFIRMAÇÃO DA LEITURA.
  // A leitura normal e a regravação de um ativo já inventariado repetiam esta
  // conta em separado e podiam divergir na TAG, na baixa e no carimbo da área.
  // Aqui decide-se uma só vez. A TAG é calculada sobre o estado ANTERIOR (com o
  // `_localMaster` antigo) para o RE-ADOTADO sair certo; BAIXA é permanente e o
  // status não volta a CONFERIDO; a área do inventário entra carimbada.
  const prepararConfirmacao = useCallback((
    asset: Asset,
    opcoes?: { adotarFilial?: boolean }
  ) => {
    const isBaixado = String(asset.status || '').toUpperCase().includes('BAIXA') || !!asset.databaixa;
    const auditLocation = localDoLote(asset, selectedLocationRef.current || '');
    const auditTag = resolvePersistedTag(
      { ...asset, ...marcarConferido() },
      auditLocation,
      selectedUnit
    );
    const unidadeDoAtivo = normalizeKey(asset.filial || asset._unitid || '');
    const unidadeAtual = normalizeKey(selectedUnit || '');
    const adotaFilial = !!opcoes?.adotarFilial
      && unidadeDoAtivo !== ''
      && unidadeDoAtivo !== unidadeAtual;

    // Campos que a confirmação escreve na linha local e no ativo.
    const alteracoes: Partial<Asset> = {
      ...marcarConferido(),
      ...(isBaixado ? {} : { status: 'CONFERIDO' }),
      TAG_INVENTARIO: auditTag,
      _localMaster: auditLocation,
      // INVENTÁRIO POR ÁREA: a linha local guarda a área logo na leitura.
      ...carimboDaArea(),
      ...marcarAlteracaoLocal()
    };

    const assetConfirmado = cleanAndCapitalizeAsset({
      ...asset,
      ...(adotaFilial ? { filial: selectedUnit || asset.filial } : {}),
      ...alteracoes
    });

    return { alteracoes, assetConfirmado, isBaixado, auditLocation, auditTag };
  }, [selectedUnit, carimboDaArea, cleanAndCapitalizeAsset]);

  // A confirmação completa: linha local, log de auditoria e estado da app, na
  // mesma ordem nos dois caminhos. `aoGravarFase` leva só a medida de tempo da
  // captura 2c (gravação, auditoria e callback).
  const confirmarLeitura = useCallback(async (
    asset: Asset,
    opcoes: {
      acao: 'CONFERENCIA' | 'RECONFERENCIA';
      detalhes: string;
      adotarFilial?: boolean;
      aoGravarFase?: (fase: 'write' | 'audit' | 'callback', duracaoMs: number) => void;
    }
  ) => {
    const preparado = prepararConfirmacao(asset, opcoes);
    const id = String(asset.id || asset.primarykey);

    const inicioGravacao = Date.now();
    await localDb.assets.update(id, preparado.alteracoes, user?.email || 'operador');
    opcoes.aoGravarFase?.('write', Date.now() - inicioGravacao);

    const inicioAuditoria = Date.now();
    await localDb.auditLogs.add({
      timestamp: new Date().toISOString(),
      user: user?.email || 'operador',
      action: opcoes.acao,
      table_name: 'local_assets',
      record_id: id,
      details: opcoes.detalhes,
      tenantid: user?.tenantid || ''
    });
    opcoes.aoGravarFase?.('audit', Date.now() - inicioAuditoria);

    const inicioCallback = Date.now();
    await handleUpdateAssetWithBackup(preparado.assetConfirmado);
    opcoes.aoGravarFase?.('callback', Date.now() - inicioCallback);

    return preparado;
  }, [prepararConfirmacao, handleUpdateAssetWithBackup, user]);

  // Lote: cada item passa pelo MESMO `confirmarLeitura`. Antes o lote tinha uma
  // conta própria (TAG por `determineTag`, sem preservar a BAIXA nem carimbar a
  // área) e podia divergir da conferência de um item só.
  const confirmarLote = useCallback(async (
    ativos: Asset[],
    detalhesDe: (asset: Asset) => string
  ) => {
    for (const ativo of ativos) {
      await confirmarLeitura(ativo, {
        acao: 'CONFERENCIA',
        detalhes: detalhesDe(ativo)
      });
    }
  }, [confirmarLeitura]);

  // Valor de render: além de travar a gravação, diz ao leitor nativo que há um
  // modal por cima. Sem isso a ficha abria por baixo da câmara e o operador
  // não a via (teste de campo de 21/12/2026).
  const isModalAberto = !!(
    scannedAsset ||
    scannedResult ||
    duplicateAsset ||
    isManualEntryOpen ||
    showGlobalSearchResolution ||
    fichaPreview ||
    batchGroup.length > 0 ||
    isSettingsOpen
  );

  useEffect(() => {
    isModalOpenRef.current = isModalAberto;
  }, [isModalAberto]);

  // Auto-close duplicate asset modal removed per user request to allow manual interaction
  useEffect(() => {
    if (duplicateAsset) {
      // Timer removed to allow user to see the item and decide next action
    }
  }, [duplicateAsset]);

  // Handle returned search value from Consultation
  useEffect(() => {
    if (inventorySearchValue) {
      setDisplayValue(inventorySearchValue);
      setCommittedSearch(inventorySearchValue);
      setIsScannerOpen(false);
      onUpdateSearchMode(InventorySearchMode.MANUAL);
      clearInventorySearchValue();
    }
  }, [inventorySearchValue, clearInventorySearchValue, onUpdateSearchMode]);

  // ÁREAS DA BASE = a MESMA lista do ecrã ENDEREÇO FÍSICO. O seletor parte dos
  // ativos carregados (existe no primeiro render) e completa-se com
  // `getLocationsWithStats` — o índice `addresses` da filial, mais «SEM LOCAL»
  // para os ativos sem endereço. Ler só `ativo.endereco` deixava a lista sem os
  // locais que só existem no índice e sem os ativos sem endereço, embora o
  // `addressAssets` já os encontre pela chave partilhada.
  // Lista vazia = filial sem endereço nem ativo: aí a área é digitada, para o
  // leitor não ficar trancado sem saída.
  const [areasDoEnderecoFisico, setAreasDoEnderecoFisico] = useState<string[]>([]);

  useEffect(() => {
    const unidade = String(selectedUnit ?? '').trim();
    if (!unidade) {
      setAreasDoEnderecoFisico([]);
      return;
    }
    let activo = true;
    // A lista das áreas parte dos ativos já carregados; o índice completo só
    // a completa. Correr a leitura contra um prazo impede que uma base que não
    // responde deixe o seletor de área pendurado a meio do inventário.
    comPrazoDeLeitura(
      localDb.assets.getLocationsWithStats(unidade),
      'a leitura das áreas da filial'
    )
      .then((locais) => {
        if (!activo) return;
        setAreasDoEnderecoFisico(
          (locais || [])
            .map((local) => String(local.displayName ?? '').trim())
            .filter(Boolean)
        );
      })
      .catch((erro) => {
        logger.warn('>>> [INVENTARIO] Não foi possível ler as localidades da filial:', erro);
        if (activo) setAreasDoEnderecoFisico([]);
      });
    return () => {
      activo = false;
    };
  }, [selectedUnit]);

  const areasDaBase = useMemo(() => {
    const nomes = new Set<string>();
    for (const ativo of allAssets) {
      if (!ativo || ativo._is_deleted) continue;
      // Endereço efetivo do ativo (o local auditado vence o da base). «SEM
      // LOCAL» só entra vindo de `getLocationsWithStats`: é essa função que
      // decide que os ativos sem endereço formam uma localidade.
      const nome = pickAssetAddress(ativo);
      if (nome) nomes.add(nome);
    }
    for (const nome of areasDoEnderecoFisico) nomes.add(nome);
    const aberto = String(selectedLocation ?? '').trim();
    if (aberto) nomes.add(aberto);
    return Array.from(nomes).sort((a, b) => a.localeCompare(b, 'pt-BR'));
  }, [allAssets, selectedLocation, areasDoEnderecoFisico]);

  const areasDoInventario = useMemo(() => {
    const escolhida = String(areaEscolhida || '').trim();
    if (!escolhida || areasDaBase.includes(escolhida)) return areasDaBase;
    return [escolhida, ...areasDaBase].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  }, [areasDaBase, areaEscolhida]);

  // Valor mostrado no seletor: a área em vigor, quando ela está na lista.
  const areaNaLista = areasDoInventario.includes(areaEfetiva) ? areaEfetiva : '';

  const handleScannerOpen = useCallback(() => {
    // TRAVA DE ÁREA: sem área escolhida o leitor não abre nem lê.
    if (semAreaEscolhida(areaEfetivaRef.current)) {
      setSreNotification({
        type: 'warning',
        message: 'Área Obrigatória',
        subText: INVENTARIO_AREAS_TRAVA
      });
      return;
    }
    onUpdateSearchMode(InventorySearchMode.SCANNER);
    setIsScannerOpen(true);
  }, [onUpdateSearchMode]);

  // Saída da leitura para digitação: fecha a câmera e devolve o foco ao campo
  // de busca. "Digitar Código Manualmente" NÃO cria ativo — quem cria é
  // "Incluir novo registro" no estado vazio/resultado não localizado.
  const closeScannerForTyping = useCallback(() => {
    setIsScannerOpen(false);
    onUpdateSearchMode(InventorySearchMode.MANUAL);
    setTimeout(() => searchInputRef.current?.focus(), 100);
  }, [onUpdateSearchMode]);

  const handleScan = useCallback(async (
    result: string,
    opcoes?: ScanOptions
  ): Promise<ScanResult> => {
    // Leitura nova, motivo novo: o motivo da leitura anterior morre aqui, para
    // o cartão âmbar nunca mostrar a razão de uma leitura que já passou. Quem
    // recusar esta leitura escreve o motivo dela a seguir.
    limparMotivoDaLeitura();
    // `false` (captura 3) = não houve gravação. O leitor só confirma «Lido!»
    // quando a gravação acontece mesmo; uma promessa resolvida não é uma
    // gravação. Calado fica também o painel que se explica sozinho: a
    // superfície que abre por cima do leitor mostra ao operador o que falta.
    // TRAVA DE ÁREA: uma leitura que chegue sem área escolhida não grava nada.
    // O leitor trata `false` como «não houve gravação».
    if (semAreaEscolhida(areaEfetivaRef.current)) {
      setSreNotification({
        type: 'warning',
        message: 'Área Obrigatória',
        subText: INVENTARIO_AREAS_TRAVA
      });
      // O aviso já diz o que falta: o cartão âmbar «não gravado» seria uma
      // segunda resposta para a mesma leitura.
      return LEITURA_ABRIU_PAINEL;
    }

    if (isThermalBlocked) {
      registarMotivoDaLeitura(MOTIVO_LEITOR_PARADO);
      return false;
    }

    // Gravação em curso: a leitura anterior ainda não terminou. Avisa uma vez
    // para o operador saber que o código foi recebido, sem repetir o aviso em
    // cada tentativa.
    if (isPersistingScan) {
      const now = Date.now();
      if (now - lastBusyNoticeAtRef.current >= 1000) {
        lastBusyNoticeAtRef.current = now;
        setSreNotification({
          type: 'info',
          message: 'Leitura recebida',
          subText: 'Aguarde — a anterior ainda está a ser gravada.'
        });
      }
      // «Leitura recebida — aguarde» é o aviso certo. O cartão «não gravado»
      // dizia outra coisa sobre a mesma leitura.
      return LEITURA_ABRIU_PAINEL;
    }

    // Se já houver algum modal aberto, ignora novas leituras para evitar sobreposição
    if (isModalOpenRef.current) {
      registarMotivoDaLeitura(MOTIVO_PAINEL_ABERTO);
      return false;
    }

    // Debounce para evitar múltiplas leituras do mesmo código em sequência rápida (2 segundos)
    // O toque em «Repetir gravação» traz `repeticao`: é uma ordem do operador
    // para gravar a etiqueta retida, não uma leitura repetida da câmara.
    const now = Date.now();
    if (!opcoes?.repeticao && result === lastScanResult.current && now - lastScanTime.current < 2000) {
      registarMotivoDaLeitura(MOTIVO_LEITURA_REPETIDA);
      // A leitura já foi tratada há instantes: o aviso diz o motivo real e o
      // cartão âmbar «não gravado» seria uma segunda resposta para a mesma
      // leitura. `LEITURA_ABRIU_PAINEL` deixa o leitor calado por baixo dele.
      setSreNotification({
        type: 'info',
        message: 'Leitura repetida',
        subText: MOTIVO_LEITURA_REPETIDA
      });
      return LEITURA_ABRIU_PAINEL;
    }
    
    lastScanTime.current = now;
    lastScanResult.current = result;

    // Trava imediatamente contra cliques duplos e concorrência de hardware
    setIsPersistingScan(true);

    const extractedEtiqueta = extractEtiquetaFromQrData(result);
    const term = normalizeKey(extractedEtiqueta);
    setCommittedSearch(extractedEtiqueta);
    setDisplayValue(extractedEtiqueta);

    // Log de Telemetria (Throttle de Log)
    if (user && extractedEtiqueta) {
      telemetryService.logTelemetry(user.id || 'unknown', extractedEtiqueta || null, torch === 'on');
    }
    
    setIsHierarchyLoading(true);
    try {
      const currentUnit = selectedUnitRef.current || '';

      // 1. COMPORTAMENTO E CAPTURA DE LEITURA (SCANNER CONTRATO)
      // Executa consulta parametrizada de forma fluente e nativa no IndexedDB
      // `scanAsset` já cobre etiqueta, `primarykey`, `_unitid`, padding e
      // filial com `_`/espaço/caixa: as consultas indexadas são as MESMAS.
      // A segunda busca (`findByEtiquetaInUnit`) procurava as mesmas tabelas e
      // repetia a varredura — saiu do caminho da leitura.
      const lookupStartedAt = Date.now();
      let foundAsset = await localDb.assets.scanAsset(term, currentUnit);
      const lookupMs = Date.now() - lookupStartedAt;

      // A LISTA EM MEMÓRIA É O MESMO CADASTRO QUE O OPERADOR VÊ. Se o Dexie
      // não devolveu o bem mas ele está na lista (ex.: linha vinda da nuvem que
      // ainda não foi espelhada nesta consulta), a leitura não pode dizer «não
      // consta» e abrir a inclusão de um duplicado. O desfecho é o mesmo da
      // leitura encontrada, com a actualização a tentar o registo real.
      if (!foundAsset) {
        const etiquetaLida = plaquetaKey({ etiqueta: extractedEtiqueta });
        const unidadeLida = unitKey({ filial: currentUnit });
        if (etiquetaLida && unidadeLida) {
          foundAsset = allAssetsRef.current.find(
            (a) =>
              !a._is_deleted &&
              plaquetaKey(a) === etiquetaLida &&
              unitKey(a) === unidadeLida
          ) ?? null;
          if (foundAsset) {
            logger.warn(
              '>>> [Inventory] Leitura não veio do Dexie; o bem existe na lista em memória — a usar o mesmo caminho de confirmação.'
            );
          }
        }
      }

        if (foundAsset) {
          // Lote por plaqueta: se a mesma etiqueta tem 2+ pendentes, aborta a
          // confirmação à cegas.
          // Lote da LEITURA: só a filial de trabalho do contrato. Um irmão da
          // mesma plaqueta noutra filial não entra neste lote — a leitura
          // consulta primeiro a filial do contrato. Quem quer ver as outras
          // filiais responde ao pedido do «bem não localizado», onde nada é
          // adotado sem confirmação.
          const etiquetaLida = normalizeKey(foundAsset.etiqueta || '');
          const unidadeLida = unitKey({ filial: currentUnit });
          const grupoFiltrado = etiquetaLida && etiquetaLida !== 'ETIQUETAR'
            ? allAssetsRef.current.filter(a => {
                const mesmaEtiqueta = normalizeKey(String(a.etiqueta || '')) === etiquetaLida;
                const naoConferido = !isConferido(a);
                const naoBaixado = !String(a.status || '').toUpperCase().includes('BAIXA') && !a.databaixa;
                const filialDoAtivo = unitKey(a);
                const mesmaFilial = !unidadeLida || !filialDoAtivo || filialDoAtivo === unidadeLida;
                return mesmaEtiqueta && naoConferido && naoBaixado && mesmaFilial;
              })
            : [];
          if (grupoFiltrado.length >= 2) {
            setBatchGroup(grupoFiltrado);
            setBatchCheckedIds(new Set(grupoFiltrado.map(a => String(a.id)).filter(Boolean)));
            setCommittedSearch('');
            setIsHierarchyLoading(false);
            // O lote é a superfície que explica a leitura: o leitor não mostra
            // o cartão âmbar «não gravado» por cima dele.
            return LEITURA_ABRIU_PAINEL;
          }

        // Campanha activa: o scanner só confirma activos desta campanha. Um
        // registo que o Dexie devolve com `currentCampaignId` definido e
        // diferente da campanha activa é tratado como «não encontrado para esta
        // campanha» — igual à regra da inclusão manual (`saveManualEntry`):
        // nem se completa, nem se barra, nem se confirmou pelo scan.
        const campanhaDoActivo = String(foundAsset.currentCampaignId ?? '').trim();
        const campanhaActiva = String(currentCampaignId ?? '').trim();
        const eOutraCampanha = campanhaDoActivo && campanhaActiva && campanhaDoActivo !== campanhaActiva;

        if (eOutraCampanha) {
          setIsHierarchyLoading(false);
          logger.info(
            `>>> [Inventory] Leitura não confirmada — activo ${String(foundAsset.id || foundAsset.primarykey)} é de outra campanha (${campanhaDoActivo}) que não a activa (${campanhaActiva}).`
          );
          // Campanha diferente: o scanner não confirma nem atualiza. O aviso
          // «Ativo de Outra Campanha» é a superfície que explica a leitura;
          // `LEITURA_ABRIU_PAINEL` evita o cartão âmbar genérico por cima dele.
          await localDb.auditLogs.add({
            timestamp: new Date().toISOString(),
            user: user?.email || 'operador',
            action: 'DIVERGENCIA_CAMPANHA',
            table_name: 'local_assets',
            record_id: String(foundAsset.id || foundAsset.primarykey),
            details: `Ativo de outra campanha não confirmado via scanner: ${extractedEtiqueta} (campanha do Dexie: ${campanhaDoActivo}, campanha activa: ${campanhaActiva})`,
            tenantid: user?.tenantid || ''
          });
          setSreNotification({
            type: 'warning',
            message: 'Ativo de Outra Campanha',
            subText: `Etiqueta ${extractedEtiqueta} consta na base, mas não nesta campanha.`
          });
          return LEITURA_ABRIU_PAINEL;
        }

        // Já conferido: não grava de novo nem gera outro log de conferência.
        // Devolve `LEITURA_ABRIU_PAINEL` para o leitor não dar «Lido!» nem
        // dizer «não gravado»: o painel que abre é que explica o motivo.
        if (isConferido(foundAsset)) {
          setIsHierarchyLoading(false);
          setCommittedSearch('');
          setDisplayValue('');
          // Já inventariado: no MESMO endereço a leitura abre a janela que
          // pergunta se o operador quer gravar de novo (sobrescrever). Fora
          // do endereço do inventário só se informa — ali não há o que
          // atualizar sem mexer no relatório De/Para.
          const localDoInventariado = normalizeKey(
            foundAsset._localMaster || foundAsset.endereco || ''
          );
          if (localDoInventariado && localDoInventariado === normalizeKey(selectedLocationRef.current || '')) {
            setDuplicateAsset(foundAsset);
          } else {
            setSreNotification({
              type: 'info',
              message: 'Já conferido',
              subText: `Etiqueta ${extractedEtiqueta} já foi conferida.`
            });
          }
          // O painel «ITEM JÁ CONFERIDO» diz que o item está registado: o
          // cartão «não gravado» diria o contrário sobre a mesma leitura.
          return LEITURA_ABRIU_PAINEL;
        }

        // AUTO-CONFERÊNCIA DESLIGADA (Ajustes de Campo): a leitura abre a ficha
        // de confirmação e só grava depois do toque do auditor. A persistência
        // fica a cargo do modal, que reutiliza o mesmo fluxo de atualização.
        if (!autoConfirmOnScanRef.current) {
          setIsHierarchyLoading(false);
          setScannedAsset(foundAsset);
          // A gravação fica para o toque em «Confirmar» da ficha: até lá o item
          // continua por conferir e o leitor não pode dizer «Lido!». A ficha é
          // a única resposta, por isso o desfecho é `painel`.
          return LEITURA_ABRIU_PAINEL;
        }

        // 2. REGRAS DE VALIDAÇÃO E ATUALIZAÇÃO SRE & 3. ISOLAMENTO DE CONCORRÊNCIA (DEXIE)
        // Ativo localizado: a confirmação inteira vem de `confirmarLeitura`
        // (TAG, baixa permanente, área carimbada e registo pendente de envio).
        // Captura 2c — fases da confirmação, medidas no aparelho. Só este
        // caminho conta (a ficha à espera do toque e a divergência não gravam,
        // logo não têm confirmação — a mesma regra do total da 2b). A soma
        // pode ser menor que o total: há trabalho entre as fases.
        recordConfirmationPhase('lookup', lookupMs);

        const confirmado = await confirmarLeitura(foundAsset, {
          acao: 'CONFERENCIA',
          detalhes: `Ativo conferido via scanner: ${extractedEtiqueta}`,
          aoGravarFase: recordConfirmationPhase
        });

        setIsHierarchyLoading(false);

        setSreNotification({
          type: confirmado.isBaixado ? 'warning' : 'success',
          message: confirmado.isBaixado ? 'BAIXADO Registrado' : 'Ativo Conferido com Sucesso',
          subText: `Etiqueta: ${extractedEtiqueta} | Status: ${confirmado.isBaixado ? 'BAIXADO (permanente)' : confirmado.auditTag}`
        });

        // SEMPRE auto-confirma ativos conhecidos — sem modal, agilidade total
        setCommittedSearch('');
        setDisplayValue('');
        // `true` é o sinal explícito de gravação confirmada: só com ele o
        // leitor fecha as amostras do total e das fases (capturas 2b/2c).
        return true;
      }

      // Se o ativo NÃO for localizado (Item sem plaqueta/Divergente):
      // Grave um registro de aviso imediatamente na tabela local 'audit_logs' via transação protegida para auditoria futura
      await localDb.auditLogs.add({
        timestamp: new Date().toISOString(),
        user: user?.email || 'operador',
        action: 'DIVERGENCIA',
        table_name: 'local_assets',
        record_id: extractedEtiqueta,
        details: `Ativo divergente isolado via scanner: ${extractedEtiqueta}`,
        tenantid: user?.tenantid || ''
      });

      setIsHierarchyLoading(false);

      // Atualize o estado de UI informando 'Ativo Divergente Isolado'
      setSreNotification({
        type: 'warning',
        message: 'Ativo Divergente Isolado',
        subText: `Etiqueta ${extractedEtiqueta} não foi localizada na base local.`
      });

      // Abre opções de busca global ou cadastro de divergência
      setShowGlobalSearchResolution(extractedEtiqueta);
      // Só o log de divergência foi gravado: nenhum ativo foi conferido, logo
      // não há gravação a confirmar no leitor (que a resolução pausa). O pedido
      // do bem não localizado é a superfície que diz o que falta.
      return LEITURA_ABRIU_PAINEL;

    } catch (err) {
      logger.error(">>> [Inventory SRE] Erro físico ou de consulta Dexie:", err);
      setIsHierarchyLoading(false);
      
      // 4. BANIMENTO DE RECHARGES E ALERTS:
      // Capture qualquer exceção física no bloco 'catch', grave silenciosamente o erro na tabela local de auditoria
      // e exiba uma notificação estilizada em HTML dentro da própria UI para manter a viewport do operador estável.
      try {
        await localDb.auditLogs.add({
          timestamp: new Date().toISOString(),
          user: user?.email || 'SRE_SYSTEM',
          action: 'SQL_ERROR',
          table_name: 'local_assets',
          record_id: term,
          details: `Exception in scan query: ${err instanceof Error ? err.message : String(err)}`,
          tenantid: user?.tenantid || ''
        });
      } catch (innerErr) {
        logger.error(">>> [Inventory SRE] Falha ao gravar log de erro físico:", innerErr);
      }

      setSreNotification({
        type: 'error',
        message: 'Falha no Motor Dexie',
        subText: `Ocorreu uma exceção física: ${err instanceof Error ? err.message : String(err)}`
      });

      // Relança para o Scanner: só ele está por cima da câmara e pode dizer ao
      // operador que o código foi lido MAS não gravado. Engolir o erro aqui
      // deixava o scanner a apitar e a mostrar "Lido!" sobre um registo que
      // nunca entrou na base.
      throw err;
    } finally {
      setIsPersistingScan(false);
    }
  }, [isThermalBlocked, isPersistingScan, torch, user, currentCampaignId, confirmarLeitura]);

  const handlePerformGlobalSearch = async () => {
    if (!showGlobalSearchResolution) return;
    setIsHierarchyLoading(true);
    try {
      // «Sim» no pedido do «bem não localizado»: mostra TODOS os ativos com a
      // mesma plaqueta nas outras filiais (ou diz que não há nenhum) — a
      // inclusão de item novo é escolha do operador, não um salto automático.
      const results = await assetRepository.findAllByEtiqueta(showGlobalSearchResolution);
      setGlobalSearchResults(results);
      setGlobalSearchTerm(showGlobalSearchResolution);
    } catch (err) {
      logger.error(">>> [Inventory] Erro na busca global:", err);
      alert(`Falha ao realizar a busca global de ativos: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setIsHierarchyLoading(false);
    }
  };

  const handleCreateNewFromHierarchy = () => {
    const etiqueta = showGlobalSearchResolution || '';
    setShowGlobalSearchResolution(null);
    setGlobalSearchResults([]);
    setGlobalSearchTerm(null);
    setManualAsset({
      etiqueta: etiqueta,
      filial: selectedUnit || "",
      status: "ATIVO",
      dataaqusic: new Date().toLocaleDateString('pt-BR'),
      AUDITOR_LOCAL_AUDITADO: selectedLocation || "",
      TAG_INVENTARIO: TagInventario.NOVO_ITEM,
      qt: 1,
      descricaodoativo: '',
      serial: '',
      endereco: selectedLocation || ""
    });
    setIsManualEntryOpen(true);
  };

  /**
   * COPIA os dados de um bem de outra unidade para o formulário do item novo.
   * O registo de origem NÃO é alterado (nada de mudar filial/endereço dele):
   * o que este bem tem de identidade e de auditoria fica de fora da cópia.
   */
  const handleCopyToNewItem = (origem: Asset) => {
    // LISTA BRANCA (utils/copyAssetForNewItem): só campos descritivos viajam.
    // `primarykey`, `_is_synced` e `sn1_recno` não — o registo novo tem de ser
    // um registo novo. O recno da origem fica em `rad_recno` (REGISTRO ADOTADO)
    // e o registro original só em `_copiadoDeRegistro`, para não colidir.
    // Código curto desta instalação: sem ele dois aparelhos na mesma unidade
    // emitiam o mesmo `rad_..._000001`.
    const dispositivo = getDeviceCode();
    const copia = buildCopyForNewItem(
      origem,
      {
        unidade: selectedUnit,
        endereco: selectedLocation,
        etiqueta: showGlobalSearchResolution || origem.etiqueta,
        dispositivo,
        // Contador persistido: a série continua mesmo que o item anterior
        // tenha sido apagado ou a gravação falhado.
        ultimoContador: readRadCounter(selectedUnit, dispositivo),
        hoje: new Date().toLocaleDateString('pt-BR'),
      },
      // Base carregada: a sequência continua a partir dos rótulos já gravados.
      allAssets,
    );
    const sequenciaRad = radSequenceOf(copia.rad_recno);
    if (sequenciaRad !== null) writeRadCounter(selectedUnit, dispositivo, sequenciaRad);

    setManualAsset({
      ...copia,
      TAG_INVENTARIO: TagInventario.NOVO_ITEM,
    });
    setIsManualEntryOpen(true);
    setFichaPreview(null);
    setShowGlobalSearchResolution(null);
    setGlobalSearchResults([]);
    setCommittedSearch('');
    setDisplayValue('');
  };

  /**
   * CONFIRMAR AQUI (bem encontrado em outra filial): grava na filial de
   * contrato um registo NOVO com os dados descritivos do bem, etiquetado com
   * `CMD_R_<FILIAL DE ORIGEM>_*` e com o seu próprio registro adotado, e marca
   * o registo de ORIGEM como já inventariado em outra filial.
   *
   * O registo de origem não é movido nem tem a filial/endereço alterados: fica
   * com a prova de conferência, com o vínculo para a filial de contrato e o
   * código que lá recebeu, e com a entrada de histórico que regista data,
   * auditor, filial de contrato e código atribuído no destino.
   */
  const handleConfirmOutrasFiliais = async (origem: Asset) => {
    if (!selectedUnit) {
      alert('Selecione a filial de contrato antes de confirmar a cópia.');
      return;
    }
    setIsHierarchyLoading(true);
    try {
      const dispositivo = getDeviceCode();
      const filialOrigem = origem.filial || origem._unitid || '';
      const copia = buildCopyForNewItem(
        origem,
        {
          unidade: selectedUnit,
          endereco: selectedLocation,
          etiqueta: etiquetaDeCopiaDeOutraFilial(filialOrigem),
          dispositivo,
          ultimoContador: readRadCounter(selectedUnit, dispositivo),
          hoje: new Date().toLocaleDateString('pt-BR'),
        },
        allAssets,
      );
      const sequenciaRad = radSequenceOf(copia.rad_recno);
      if (sequenciaRad !== null) writeRadCounter(selectedUnit, dispositivo, sequenciaRad);

      const novoAsset: Asset = {
        ...copia,
        id: generateUUID(),
        tenantid: origem.tenantid || user?.tenantid || '',
        filial: selectedUnit,
        _localMaster: selectedLocation || '',
        currentCampaignId: currentCampaignId || origem.currentCampaignId,
        // O destino leva a legenda da adoção (ADOTADO EXTERNO): é o único
        // registo com direito a ela — o bem foi localizado noutra filial e o
        // utilizador confirmou a cópia. Sem `_isNew` — a cópia é adotada, não é
        // item novo (o painel contava-a em «novos itens»).
        TAG_INVENTARIO: TagInventario.ADOTADO_EXTERNO,
        ...marcarConferido(),
        ...marcarAlteracaoLocal(),
      } as Asset;

      await handleUpdateAssetWithBackup(novoAsset);

      // ORIGEM: o bem não foi movido — fica marcado como inventariado em outra
      // filial (conferência, vínculo e histórico: data · auditor · filial de
      // contrato · código atribuído no destino).
      const agora = new Date().toISOString();
      const auditor = user?.email || user?.name || 'operador';
      const codigoAtribuidoDestino = String(novoAsset.etiqueta || '');
      const filialContrato = selectedUnit;

      await handleUpdateAssetWithBackup(
        marcarOrigemInventariadaEmOutraFilial(origem, {
          filialContrato,
          codigoAtribuidoDestino,
          auditor,
          filialOrigem,
          agora,
        }),
      );

      await localDb.auditLogs.add({
        timestamp: agora,
        user: auditor,
        action: ACAO_INVENTARIADO_EM_OUTRA_FILIAL,
        table_name: 'ativos',
        record_id: String(origem.id || origem.primarykey || origem.registro || ''),
        details: `Bem ${origem.etiqueta || '(sem plaqueta)'} de ${filialOrigem || 'filial não informada'} inventariado em ${filialContrato}; código atribuído no destino: ${codigoAtribuidoDestino}`,
        tenantid: origem.tenantid || user?.tenantid || '',
      });

      setSreNotification({
        type: 'success',
        message: 'Cópia gravada na filial de contrato',
        subText: `${novoAsset.etiqueta} · registro ${String(novoAsset.registro || '')} (origem ${filialOrigem || 'não informada'}, marcada como inventariada em ${filialContrato})`,
      });
      setFichaPreview(null);
      setShowGlobalSearchResolution(null);
      setGlobalSearchResults([]);
      setGlobalSearchTerm(null);
      setCommittedSearch('');
      setDisplayValue('');
    } catch (err) {
      logger.error('>>> [Inventory] Falha ao copiar bem de outra filial:', err);
      alert(`Falha ao copiar o bem para esta filial: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setIsHierarchyLoading(false);
    }
  };

  const renderHierarchyResolutionModals = () => {
    if (!showGlobalSearchResolution) return null;

    return createPortal(
      <div className="fixed inset-0 z-[11000] flex items-center justify-center p-6 bg-slate-950/60 backdrop-blur-md animate-fadeIn">
        <div className="bg-surface w-full max-w-sm rounded-[2.5rem] border border-border shadow-2xl overflow-hidden relative animate-scaleIn flex flex-col max-h-[90vh]">
          {/* Header */}
          <div className="bg-slate-900 p-8 text-white text-center relative shrink-0">
             <div className="w-16 h-16 bg-white/10 rounded-full flex items-center justify-center mx-auto mb-4 border border-white/20">
               <Database size={32} className="text-white" />
             </div>
             <h3 className="text-xl font-black uppercase italic tracking-tighter leading-none">Bem não localizado</h3>
             <p className="text-[10px] font-bold text-white/50 uppercase tracking-widest mt-2 px-4 italic leading-relaxed">
               A etiqueta <span className="text-amber-400">{showGlobalSearchResolution}</span> não foi localizada na filial de trabalho{selectedUnit ? ` (${selectedUnit})` : ''}. Deseja consultar nas outras filiais? Nada é movido de outra filial: você só copia os dados se confirmar.
             </p>
          </div>

          <div className="flex-1 overflow-y-auto p-6 space-y-4">
            {globalSearchResults.length === 0 && globalSearchTerm !== showGlobalSearchResolution ? (
              // NÍVEL 2 - Escolha inicial
              <div className="space-y-3">
                <button 
                  onClick={handlePerformGlobalSearch}
                  disabled={isHierarchyLoading}
                  className="w-full p-6 bg-blue-600 text-white rounded-3xl flex flex-col items-center text-center space-y-2 active:scale-95 transition-all shadow-xl hover:bg-blue-700 disabled:opacity-50"
                >
                  {isHierarchyLoading ? (
                    <Loader2 size={18} className="animate-spin" />
                  ) : (
                    <Search size={18} />
                  )}
                  <span className="text-[10px] font-black uppercase tracking-widest">Sim · consultar nas outras filiais</span>
                  <span className="text-[8px] opacity-70 font-bold uppercase">Ativos com a mesma plaqueta nas outras filiais</span>
                </button>

                <button 
                  onClick={handleCreateNewFromHierarchy}
                  className="w-full p-6 bg-emerald-600 text-white rounded-3xl flex flex-col items-center text-center space-y-2 active:scale-95 transition-all shadow-xl hover:bg-emerald-700"
                >
                  <FilePlus2 size={18} />
                  <span className="text-[10px] font-black uppercase tracking-widest">Não · incluir item novo</span>
                  <span className="text-[8px] opacity-70 font-bold uppercase">Incluir novo registro nesta filial</span>
                </button>

                <div className="pt-4">
                  <button 
                    onClick={() => setShowGlobalSearchResolution(null)}
                    className="w-full py-4 text-slate-400 font-black uppercase text-[9px] tracking-[0.2em] hover:text-ink-muted transition-colors"
                  >
                    Cancelar / Voltar
                  </button>
                </div>
              </div>
            ) : (
              // NÍVEL 3 - Resultados da Busca Global
              <div className="space-y-4">
                {globalSearchResults.length > 0 && (
                <p className="text-[9px] font-black text-slate-400 uppercase tracking-widest text-center">Ativos com a mesma plaqueta nas outras filiais ({globalSearchResults.length})</p>
                )}
                {globalSearchResults.length === 0 && (
                <p className="text-[9px] font-black text-slate-400 uppercase tracking-widest text-center leading-relaxed">
                  Nenhum ativo com a plaqueta {showGlobalSearchResolution} nas outras filiais.
                </p>
                )}
                
                <div className="space-y-2">
                  {globalSearchResults.map((asset) => (
                    <div key={String(asset.id)} className="bg-bg-main border border-border p-4 rounded-2xl space-y-3">
                      <div className="flex justify-between items-start">
                        <div className="min-w-0 flex-1">
                          <p className="text-[8px] font-black text-blue-600 uppercase tracking-widest">{asset.filial || asset._unitid || 'SEM UNIDADE'}</p>
                          <h4 className="text-[11px] font-bold text-ink line-clamp-2 mt-0.5">{asset.descricaodoativo}</h4>
                        </div>
                        <span className="text-[9px] font-black text-slate-400 ml-2">#{String(asset.registro || '').slice(-4)}</span>
                      </div>
                      
                      <div className="flex space-x-2 pt-1">
                        <button 
                          onClick={() => setFichaPreview(asset)}
                          className="flex-1 py-3 bg-blue-600 text-white rounded-xl text-[9px] font-black uppercase tracking-widest active:scale-95 transition-all shadow-md"
                        >
                          Ver Ficha do Ativo
                        </button>
                        <button 
                          onClick={() => handleConfirmOutrasFiliais(asset)}
                          disabled={isHierarchyLoading}
                          className="flex-1 py-3 bg-emerald-600 text-white rounded-xl text-[9px] font-black uppercase tracking-widest active:scale-95 transition-all shadow-md disabled:opacity-50"
                        >
                          Confirmar aqui
                        </button>
                      </div>
                    </div>
                  ))}
                </div>

                <div className="pt-4 space-y-2">
                  <button 
                    onClick={handleCreateNewFromHierarchy}
                    className="w-full py-4 bg-emerald-600/10 text-emerald-600 border border-emerald-600/20 rounded-2xl flex items-center justify-center space-x-2 active:scale-95 transition-all font-black uppercase text-[9px] tracking-widest"
                  >
                    <Plus size={14} />
                    <span>Incluir Manualmente</span>
                  </button>
                  <button 
                    onClick={() => { setGlobalSearchResults([]); setShowGlobalSearchResolution(null); }}
                    className="w-full py-3 text-slate-400 font-bold uppercase text-[9px] tracking-widest"
                  >
                    Cancelar
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>,
      document.body
    );
  };

  /**
   * FICHA DO ATIVO em modo LEITURA para um bem que não está nesta unidade.
   * Fecha o ciclo do "não localizado": o auditor vê os dados completos e
   * escolhe copiar para um item novo desta unidade/endereço ou voltar ao
   * formulário de origem. O registo consultado nunca é alterado.
   */
  const renderFichaPreview = () => {
    if (!fichaPreview) return null;
    const a = fichaPreview;
    const campos: Array<[string, string]> = [
      ['Registro', String(a.registro || '—')],
      ['Descrição', String(a.descricaodoativo || '—')],
      ['Série', String(a.serial || '—')],
      ['Quantidade', String(a.qt ?? 1)],
      ['Endereço (origem)', String(a.endereco || a._localMaster || '—')],
      ['Fornecedor', String(a.nomefornecedor || '—')],
      ['Nota fiscal', String(a.notafiscal || '—')],
      ['Data de aquisição', String(a.dataaqusic || '—')],
      ['Valor de aquisição', valorDeAquisicao(a) > 0 ? formatCurrency(valorDeAquisicao(a)) : '—'],
    ];

    return createPortal(
      <div className="fixed inset-0 z-[12000] flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-md animate-fadeIn">
        <div className="bg-surface w-full max-w-md rounded-[2rem] border border-border shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
          <div className="bg-slate-900 p-5 text-white shrink-0">
            <div className="flex items-center gap-2">
              <Database size={16} />
              <span className="text-[9px] font-black uppercase tracking-widest text-white/60">Ficha do Ativo · somente leitura</span>
            </div>
            <h3 className="text-lg font-black uppercase italic tracking-tighter leading-none mt-1 font-mono">
              {a.etiqueta || 'SEM PLAQUETA'}
            </h3>
            <p className="text-[10px] font-bold text-white/70 uppercase tracking-widest mt-2">
              Unidade de origem: {a.filial || a._unitid || 'NÃO INFORMADA'}
            </p>
          </div>

          <div className="p-4 overflow-y-auto space-y-1.5">
            {campos.map(([rotulo, valor]) => (
              <div key={rotulo} className="flex items-start justify-between gap-3 px-3 py-2 rounded-xl bg-bg-main border border-border">
                <span className="text-[8px] font-black uppercase tracking-wider text-ink-muted shrink-0 pt-0.5">{rotulo}</span>
                <span className="text-[11px] font-bold text-ink text-right break-words min-w-0">{valor}</span>
              </div>
            ))}
            <p className="text-[9px] font-bold text-ink-muted uppercase tracking-wide leading-relaxed px-1 pt-2">
              Copiar cria um item NOVO em {selectedUnit || 'esta unidade'} / {selectedLocation || 'este endereço'}. O registo de {a.filial || 'origem'} não é alterado nem movido.
            </p>
          </div>

          <div className="p-4 pt-2 space-y-2 shrink-0">
            <button
              onClick={() => handleCopyToNewItem(a)}
              className="w-full py-4 bg-emerald-600 text-white rounded-xl font-black uppercase text-[10px] tracking-widest active:scale-95 transition-all flex items-center justify-center gap-2 shadow-lg shadow-emerald-600/20"
            >
              <FilePlus2 size={16} />
              <span>Copiar dados para novo item</span>
            </button>
            <button
              onClick={() => setFichaPreview(null)}
              className="w-full py-4 bg-bg-main text-ink-muted rounded-xl font-black uppercase text-[10px] tracking-widest active:scale-95 transition-all flex items-center justify-center gap-2"
            >
              <ArrowLeft size={16} />
              <span>Voltar</span>
            </button>
          </div>
        </div>
      </div>,
      document.body
    );
  };

  const handleReverseGeocoding = async () => {
    setIsGeocoding(true);
    try {
      // Porta única do GPS: leitura fresca e validada de gpsUtils.
      const pos = await getCurrentLocation(true);
      if (!pos) {
        alert('Sem sinal de GPS. Aproxime-se de uma janela ou tente ao ar livre.');
        return;
      }
      const result = await reverseGeocode(pos.lat, pos.lng);
      setManualAsset(prev => ({
        ...prev,
        endereco: result.address
      }));
    } catch (err) {
      logger.error('Erro ao obter endereço:', err);
      alert('Erro ao obter endereço automático.');
    } finally {
      setIsGeocoding(false);
    }
  };

  // SOBERANIA DE FILIAL: filial recuperada da session/local ou do prop.
  const activeFilialKey = useMemo(() => (
    localStorage.getItem('filial') || sessionStorage.getItem('filial') || selectedUnit || user?.filial || ''
  ).trim().toUpperCase(), [selectedUnit, user?.filial]);

  /**
   * Universo da tela: os ativos DO ENDEREÇO selecionado.
   * `assets` é o subconjunto indexado da unidade (pode vir vazio por campanha/sync);
   * `allAssets` é a base completa carregada — usada para completar, sem duplicar.
   * A chave de endereço é a mesma do AddressSelector (`_localMaster` vence `endereco`).
   */
  const addressAssets = useMemo(() => {
    if (!selectedLocation) return [] as Asset[];
    const target = normalizeKeyFast(selectedLocation);
    const seen = new Set<string>();
    const out: Asset[] = [];
    const push = (a: Asset) => {
      if (assetAddressKey(a) !== target) return;
      const id = String(a.id || a.primarykey || '');
      if (id) {
        if (seen.has(id)) return;
        seen.add(id);
      }
      out.push(a);
    };
    for (const a of assets) push(a);
    for (const a of allAssets) push(a);
    return out;
  }, [assets, allAssets, selectedLocation]);

  const filteredAssets = useMemo(() => {
    if (!selectedLocation) return [];

    const term = normalizeKeyFast(committedSearch);
    const searchUpper = committedSearch.toUpperCase().trim();
    // Busca manual continua varrendo a unidade inteira (necessário para adoção e
    // busca global); sem termo, a lista é estritamente o endereço selecionado.
    const source = term ? (allAssets.length > 0 ? allAssets : assets) : addressAssets;
    const result: Asset[] = [];

    for (const a of source) {
      if (!belongsToUnit(a, activeFilialKey)) continue;

      const conferido = isConferido(a);

      if (term) {
        const etq = normalizeKeyFast(a.etiqueta || '');
        const reg = normalizeKeyFast(a.registro || '');
        const descText = String(a.descricaodoativo || '').toUpperCase();
        if (!(etq === term || etq.includes(term) || reg === term || reg.includes(term) || descText.includes(searchUpper))) continue;
      } else {
        // Baixado não conferido não entra no giro (o hub só o conta quando localizado).
        const isBaixado = String(a.status || '').toUpperCase().includes('BAIXA') || !!a.databaixa;
        if (isBaixado && !conferido) continue;
      }

      if (activeFilter === 'checked' ? conferido : !conferido) result.push(a);
    }

    return result.sort((a, b) => {
      if (activeFilter === 'checked') {
        const dateA = a._dataLeitura ? new Date(a._dataLeitura).getTime() : 0;
        const dateB = b._dataLeitura ? new Date(b._dataLeitura).getTime() : 0;
        if (dateA !== dateB) return dateB - dateA;
      }

      const etqA = String(a.etiqueta || '').padStart(10, '0');
      const etqB = String(b.etiqueta || '').padStart(10, '0');
      return activeFilter === 'checked'
        ? etqB.localeCompare(etqA, undefined, { numeric: true })
        : etqA.localeCompare(etqB, undefined, { numeric: true });
    });
  }, [addressAssets, assets, allAssets, selectedLocation, committedSearch, activeFilter, activeFilialKey]);

  const isSearchResultBatch = useMemo(() => {
    if (!committedSearch || filteredAssets.length <= 1) return false;
    const pendingInSearch = filteredAssets.filter(a => !isConferido(a));
    if (pendingInSearch.length <= 1) return false;
    
    const firstEtq = normalizeKey(pendingInSearch[0].etiqueta || "");
    if (!firstEtq || firstEtq === "ETIQUETAR") return false;
    
    return pendingInSearch.every(a => normalizeKey(a.etiqueta || "") === firstEtq);
  }, [committedSearch, filteredAssets]);

  // Progresso da localidade aberta (mesma regra do hub: baixados só contam se conferidos).
  const locationStats = useMemo(() => {
    if (!selectedLocation) return { total: 0, checked: 0 };
    let total = 0;
    let checked = 0;
    for (const a of addressAssets) {
      if (!belongsToUnit(a, activeFilialKey)) continue;
      const conferido = isConferido(a);
      const isBaixado = String(a.status || '').toUpperCase().includes('BAIXA') || !!a.databaixa;
      if (isBaixado && !conferido) continue;
      if (!isBaixado) total++;
      if (conferido) {
        checked++;
        if (isBaixado) total++;
      }
    }
    return { total, checked };
  }, [addressAssets, activeFilialKey, selectedLocation]);

  /**
   * Conferidos deste endereço que ficaram SEM ponto no mapa.
   *
   * A captura de GPS pode não ter 3 leituras boas, e o registo é gravado na
   * mesma. Sem um total à vista o auditor assume que a posição foi gravada. O
   * número conta o endereço inteiro, não só a aba aberta: é o que ainda falta.
   * Pino manual conta como ponto — o ativo tem posição, só não é do sensor.
   */
  const conferidosSemGps = useMemo(
    () =>
      addressAssets.filter(
        (a) => belongsToUnit(a, activeFilialKey) && isConferido(a) && !assetGpsPair(a)
      ).length,
    [addressAssets, activeFilialKey]
  );

  const locationProgress = locationStats.total > 0
    ? Math.round((locationStats.checked / locationStats.total) * 100)
    : 0;
  const pendingSearchCount = filteredAssets.filter(a => !isConferido(a)).length;

  /**
   * Leitura digitada e clique no item usam o MESMO modal de conferência em
   * lote (`batchGroup`): a barra do resultado da busca só monta o grupo e abre
   * a lista para o auditor ver e confirmar, em vez de conferir às cegas.
   */
  const handleConfirmSearchBatch = () => {
    const pendingInSearch = filteredAssets.filter(a => !isConferido(a));
    if (pendingInSearch.length === 0) return;
    // Lote = mesma etiqueta consultada, por CONTER o código digitado (`0058`
    // acha `A 005830`) e em qualquer endereço. Sem 2+ pendentes dessa etiqueta
    // não há lote: a lista continua a mostrar o resultado, mas não confere em bloco.
    const grupo = findBatchGroupBySearch(committedSearch, allAssets, selectedUnit || activeFilialKey);
    if (grupo.length < 2) return;
    setBatchGroup(grupo);
    setBatchCheckedIds(new Set(grupo.map(a => String(a.id)).filter(Boolean)));
    setCommittedSearch('');
    setDisplayValue('');
  };

  /**
   * Leitura digitada: quando o código digitado casa (por conter) com a ETIQUETA
   * de 2+ pendentes, abre o modal com todos eles — inclusive os que estão em
   * outro endereço, que passam a ser conferidos no endereço do inventário.
   * Busca por registro não abre lote: registro repetido junta plaquetas
   * diferentes, que é justamente o que não pode entrar no mesmo lote.
   */
  useEffect(() => {
    const grupo = findBatchGroupBySearch(committedSearch || '', allAssets, selectedUnit || activeFilialKey);
    if (grupo.length < 2) return;
    setBatchGroup(grupo);
    setBatchCheckedIds(new Set(grupo.map(a => String(a.id)).filter(Boolean)));
  }, [committedSearch, allAssets, activeFilialKey, selectedUnit]);


  const handleMakeDecision = useCallback(async (id: string, decision: 'YES' | 'NO') => {
    if (decision === 'NO') return;

    const asset = allAssets.find(a => String(a.id) === id);
    if (!asset) return;
    
    const etq = normalizeKey(asset.etiqueta || "");
    const isBatch = asset.TAG_DUPLICIDADE === 'ETIQUETA+1REGISTRO';
    const currentCompKey = normalizeKey(selectedUnit || '');
    
    if (isBatch && etq && etq !== "ETIQUETAR") {
      // Restrito à UNIDADE ATUAL e STATUS ATIVO
      const related = allAssets.filter(a => {
        const sameEtq = normalizeKey(a.etiqueta || "") === etq;
        const sameComp = normalizeKey(a.filial || a._unitid || "") === currentCompKey;
        const sUpper = String(a.status || '').toUpperCase();
        const isNotB = !sUpper.includes('BAIXA') && !a.databaixa;
        return sameEtq && sameComp && isNotB && !isConferido(a);
      });

      if (related.length > 1) {
        // Lote pela plaqueta: mesma conferência do item único, item a item.
        await confirmarLote(
          related,
          (ativo) => `Conferência em lote pela plaqueta ${formatEtiqueta(ativo.etiqueta)}`
        );
        setDisplayValue('');
        return;
      }
    }

    // Ativo clicado: a conferência inteira vem de `confirmarLeitura` (TAG,
    // baixa, área e log), a mesma da leitura.
    await confirmarLeitura(asset, {
      acao: 'CONFERENCIA',
      detalhes: `Conferência do ativo confirmado na lista: ${formatEtiqueta(asset.etiqueta)}`
    });
    setDisplayValue('');
  }, [allAssets, selectedUnit, confirmarLeitura, confirmarLote]);

  const handleAssetClick = useCallback(async (asset: Asset) => {
    const currentCompKey = normalizeKey(selectedUnit || '');
    const assetCompKey = normalizeKey(asset.filial || asset._unitid || '');

    // BLOQUEIO DE SEGURANÇA: Se já foi conferido, mostra modal de duplicidade e impede abertura
    if (isConferido(asset)) {
      setDuplicateAsset(asset);
      return;
    }

    // CONFERÊNCIA EM LOTE PELA PLAQUETA (mesma regra da leitura digitada).
    // Antes dependia da coluna `TAG_DUPLICIDADE = 'ETIQUETA+1REGISTRO'` — que a
    // maioria das bases não traz — e exigia a mesma filial, então clicar nos
    // itens conferia um a um e os irmãos da plaqueta ficavam pendentes.
    // Agora: 2+ registros pendentes com a mesma plaqueta, em QUALQUER unidade,
    // abrem a lista para o auditor ver e confirmar. Agrupa também o item de
    // outra filial (antes ele era adotado direto, sem mostrar os irmãos).
    const grupoLote = findBatchGroup(asset, allAssets, selectedUnit || activeFilialKey);
    if (grupoLote.length >= 2) {
      setBatchGroup(grupoLote);
      setBatchCheckedIds(new Set(grupoLote.map(a => String(a.id)).filter(Boolean)));
      setCommittedSearch('');
      return;
    }

    // Regra C: bem de outra unidade NÃO é adotado automaticamente (ADOTADO
    // EXTERNO deixa de existir por padrão). Só se mostra a ficha em leitura,
    // de onde o auditor pode copiar os dados para um item novo desta unidade.
    if (assetCompKey !== "" && assetCompKey !== currentCompKey) {
      setFichaPreview(asset);
      return;
    }

    onSelectAsset(asset);
  }, [allAssets, onSelectAsset, selectedUnit, activeFilialKey]);

  const handleConfirmBatchGroup = async () => {
    // Sem endereço de inventário o App calcula a TAG contra o endereço de cada
    // item e o lote cairia como CONFERIDO no endereço de origem, em vez de
    // ADOTADO no endereço aberto. Melhor recusar do que gravar errado.
    if (!selectedLocation) {
      alert('Selecione o endereço do inventário antes de confirmar em lote.');
      return;
    }

    const selecionados = batchGroup.filter(a => batchCheckedIds.has(String(a.id)));
    if (selecionados.length === 0) {
      setBatchGroup([]);
      setBatchCheckedIds(new Set());
      return;
    }

    // Cada item do lote passa por `confirmarLeitura`: grava no ENDEREÇO DO
    // INVENTÁRIO (`_localMaster`) e resolve a TAG na mesma regra da leitura —
    // mesmo endereço → CONFERIDO; endereço diferente → ADOTADO; outra unidade →
    // ADOTADO EXTERNO — sem mexer no endereço de origem.
    setIsBatchGroupSaving(true);
    try {
      await confirmarLote(
        selecionados,
        (ativo) => `Conferência em lote da plaqueta ${formatEtiqueta(ativo.etiqueta)}`
      );
      setDisplayValue('');
      setCommittedSearch('');
    } catch (err) {
      logger.error(">>> [Inventory] Erro na conferência em lote da plaqueta:", err);
      alert(`Falha na conferência em lote: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setIsBatchGroupSaving(false);
      setBatchGroup([]);
      setBatchCheckedIds(new Set());
    }
  };

  const handleCreateNew = () => {
    setManualAsset({
        etiqueta: committedSearch || "",
        filial: selectedUnit || "",
        status: "ATIVO",
        dataaqusic: new Date().toLocaleDateString('pt-BR'),
        AUDITOR_LOCAL_AUDITADO: selectedLocation || "",
        TAG_INVENTARIO: TagInventario.NOVO_ITEM,
        qt: 1,
        descricaodoativo: '',
        serial: '',
        endereco: selectedLocation || ''
    });
    setIsManualEntryOpen(true);
  };

  const handleVoiceTyping = (field: string) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const SpeechRecognition = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    
    if (!SpeechRecognition) {
      alert('Seu navegador não suporta reconhecimento de voz.');
      return;
    }

    const recognition = new SpeechRecognition();
    recognition.lang = 'pt-BR';
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;

    recognition.onstart = () => {
      setIsListening(field);
    };

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    recognition.onresult = (event: any) => {
      const transcript = event.results[0][0].transcript;
      setManualAsset(prev => ({
        ...prev,
        [field]: (prev[field as keyof Asset] || '') + transcript.toUpperCase()
      }));
    };

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    recognition.onerror = (event: any) => {
      logger.error('Erro no reconhecimento de voz:', event.error);
      setIsListening(null);
    };

    recognition.onend = () => {
      setIsListening(null);
    };

    recognition.start();
  };

  const saveManualEntry = async () => {
    if (manualSerialConflicts.length > 0 || isSavingManualEntry) return;

    // O formulário é a verdade: os valores digitados são lidos aqui e escritos
    // por cima de tudo o resto, para nenhum espalhamento posterior os apagar.
    const etiqueta = String(manualAsset.etiqueta || '').trim().toUpperCase();
    const descricao = String(manualAsset.descricaodoativo || '').trim();
    const serial = String(manualAsset.serial || '').trim();
    const quantidade = Number(manualAsset.qt) > 0 ? Number(manualAsset.qt) : 1;

    // Registo da mesma etiqueta que ficou sem descrição nem série: o texto
    // digitado completa-o em vez de ser barrado como «etiqueta duplicada».
    let rascunho = descricao || serial
      ? rascunhoDaInclusaoManual(allAssets, {
          etiqueta,
          unidade: selectedUnit,
          endereco: selectedLocation,
          exceptoId: manualAsset.id,
        })
      : undefined;

    // A ETIQUETA É ÚNICA POR UNIDADE: se já existe o mesmo código na mesma
    // unidade, não entra um segundo — a mensagem «o primeiro registro foi
    // mantido» tem de ser verdade. Antes o segundo era gravado.
    let existente = rascunho
      ? undefined
      : duplicadoDaInclusaoManual(allAssets, {
          etiqueta,
          unidade: selectedUnit,
          endereco: selectedLocation,
          exceptoId: manualAsset.id,
        });

    // A lista em memória pode estar desactualizada (sync, filtro ou consulta
    // aberta antes de outro registo chegar). A base local é a fonte que a
    // leitura usa: sem esta consulta, a etiqueta ainda duplicava quando só o
    // Dexie tinha o registo.
    if (!existente && !rascunho && etiqueta && selectedUnit) {
      const noBanco = await localDb.assets.scanAsset(etiqueta, selectedUnit);
      // Um registo de OUTRA campanha não é este código de inventário: não se
      // completa nem se barra à conta dele. O `scanAsset` lê a etiqueta na
      // unidade sem filtrar a campanha, por isso a campanha é comparada aqui
      // com a mesma tolerância das leituras do inventário (`getMapData`): só é
      // de outra campanha o registo que TEM campanha gravada e diferente da
      // activa. Completá-lo perdia o texto digitado e barrava a inclusão que a
      // campanha activa ainda não tem.
      const campanhaDoBanco = String(noBanco?.currentCampaignId ?? '').trim();
      const deOutraCampanha = !!noBanco && !!campanhaDoBanco && !!currentCampaignId
        && campanhaDoBanco !== String(currentCampaignId);
      const noBancoDaCampanha = deOutraCampanha ? null : noBanco;
      const idBanco = String(noBancoDaCampanha?.id ?? noBancoDaCampanha?.primarykey ?? '');
      if (noBancoDaCampanha && idBanco !== String(manualAsset.id ?? '')) {
        // O rascunho em branco pode existir só na base local (a gente em
        // memória pode não ter esse registo ainda): completa-se da mesma
        // forma, em vez de o barrar e perder o texto digitado.
        const rascunhoNoBanco = descricao || serial
          ? rascunhoDaInclusaoManual([noBancoDaCampanha], {
              etiqueta,
              unidade: selectedUnit,
              endereco: selectedLocation,
              exceptoId: manualAsset.id,
            })
          : undefined;
        if (rascunhoNoBanco) {
          rascunho = rascunhoNoBanco;
        } else {
          existente = noBancoDaCampanha;
        }
      }
    }

    if (existente) {
      setDuplicateAsset(existente);
      setIsManualEntryOpen(false);
      return;
    }

    const rawAsset: Asset = {
        ...(rascunho || {}),
        ...manualAsset,
        etiqueta,
        descricaodoativo: descricao,
        serial,
        qt: quantidade,
        id: rascunho?.id || generateUUID(),
        TAG_INVENTARIO: TagInventario.NOVO_ITEM,
        ...marcarConferido(),
        _isNew: true,
        // Item criado no aparelho: tem de subir, então nasce pendente.
        ...marcarAlteracaoLocal(),
        currentCampaignId: currentCampaignId,
        _localMaster: selectedLocation || ""
    } as Asset;

    const newAsset = cleanAndCapitalizeAsset(rawAsset);

    // A gravação tem de ser esperada: antes, uma falha (tenant/filial inválidos,
    // gravação local recusada) fechava o formulário e deitava fora o que o
    // auditor tinha escrito, sem uma palavra.
    setIsSavingManualEntry(true);
    try {
      await handleUpdateAssetWithBackup(newAsset);
      setIsManualEntryOpen(false);
      setManualAsset({});
      setCommittedSearch('');
      setDisplayValue('');
      if (rascunho) {
        setSreNotification({
          type: 'info',
          message: 'Registo completado',
          subText: `A descrição e a série digitadas ficaram no registo ${formatEtiqueta(etiqueta)}, que estava em branco.`
        });
      }
      onSelectAsset(newAsset);
    } catch (err) {
      logger.error('>>> [Inventory] Falha ao gravar a inclusão manual:', err);
      alert(
        `O item ${etiqueta || '(sem etiqueta)'} não foi gravado: ${err instanceof Error ? err.message : String(err)}. Os dados continuam no formulário — corrija e tente de novo.`
      );
    } finally {
      setIsSavingManualEntry(false);
    }
  };

 

  useEffect(() => {
    // Modo scanner persistido (reentrada no inventário): reabre a leitura.
    // A permissão da câmera é pedida pelo próprio Scanner — a pré-checagem com
    // getUserMedia abria um segundo stream e podia derrubar o start real.
    if (searchMode === InventorySearchMode.SCANNER) {
      setIsScannerOpen(true);
    }
  }, [searchMode]); // Só dispara quando entra no inventário de um local ou muda para scanner

  useEffect(() => {
    const searchTimeout = setTimeout(() => {
      setCommittedSearch(displayValue);
    }, 500);

    return () => clearTimeout(searchTimeout);
  }, [displayValue]);

  useEffect(() => {
    if (filteredAssets.length === 1 && committedSearch && !isConferido(filteredAssets[0])) {
      searchInputRef.current?.blur();
    }
  }, [filteredAssets, committedSearch]);

  // Ativo já inventariado NESTE endereço: o operador confirmou gravar de novo.
  // Segue as regras da leitura: BAIXADO permanece, a TAG é recalculada e a
  // área entra carimbada. Os dados do registro são sobrescritos por inteiro.
  const handleReconfirmarConferido = useCallback(async (asset: Asset) => {
    if (reconferindo) return;
    setReconferindo(true);
    try {
      await confirmarLeitura(asset, {
        acao: 'RECONFERENCIA',
        detalhes: `Ativo já inventariado neste endereço gravado de novo: ${formatEtiqueta(asset.etiqueta)}`
      });
      setDuplicateAsset(null);
      setSreNotification({
        type: 'success',
        message: 'Ativo Atualizado',
        subText: `Etiqueta ${formatEtiqueta(asset.etiqueta)} sobrescrita neste endereço.`
      });
    } catch (err) {
      logger.error('>>> [Inventory] Falha ao gravar de novo um ativo já conferido:', err);
      setSreNotification({
        type: 'error',
        message: 'Falha ao atualizar',
        subText: 'O registro anterior foi mantido.'
      });
    } finally {
      setReconferindo(false);
    }
  }, [reconferindo, confirmarLeitura]);

  // Helper para renderizar os modais de confirmação/erro de leitura
  const renderConfirmationModals = () => {
    return (
      <React.Fragment>
        {/* Modal de Item Duplicado */}
        {duplicateAsset && createPortal(
          <div className="fixed inset-0 z-[10001] flex items-center justify-center p-6 bg-slate-950/40 backdrop-blur-md animate-fadeIn">
            <div className="bg-surface w-full max-w-sm rounded-[3rem] border border-border shadow-2xl overflow-hidden relative animate-scaleIn">
              <button 
                onClick={() => setDuplicateAsset(null)}
                className="absolute top-4 right-4 z-10 p-2 bg-white/20 hover:bg-white/30 rounded-full text-white transition-colors"
              >
                <X size={20} />
              </button>
              {(() => {
                const isSameLocation = normalizeKey(pickAssetAddress(duplicateAsset)) === normalizeKey(selectedLocation || "");
                const isAlreadyChecked = isConferido(duplicateAsset);
                return (
                  <React.Fragment>
                    <div className={`${isSameLocation ? 'bg-success' : 'bg-warning'} p-8 text-white text-center transition-colors`}>
                      <div className="w-20 h-20 bg-white/20 rounded-full flex items-center justify-center mx-auto mb-4 border border-white/30">
                        {isSameLocation ? <Check size={40} className="text-white" /> : <AlertTriangle size={40} className="text-white" />}
                      </div>
                      <h3 className="text-2xl font-black uppercase italic tracking-tighter leading-none">
                        {!isAlreadyChecked
                          ? 'Item já Cadastrado'
                          : isSameLocation ? 'Item já Conferido' : 'Conflito de Localização'}
                      </h3>
                      <p className="text-[10px] font-bold text-white/70 uppercase tracking-widest mt-2">
                        {!isAlreadyChecked
                          ? 'Duplicado barrado — primeiro registro mantido'
                          : isSameLocation ? 'Registro Confirmado neste Local' : 'Bloqueio: Item em outro endereço'}
                      </p>
                    </div>
                    
                    <div className="p-8 space-y-4">
                      <div className="bg-accent-soft p-4 rounded-2xl border border-accent/10">
                        <p className="text-[8px] font-black text-ink-muted uppercase tracking-widest mb-1">Etiqueta</p>
                        <p className="text-xl font-black text-ink font-mono">{duplicateAsset.etiqueta}</p>
                        <p className="text-[10px] font-bold text-ink-muted mt-2 uppercase leading-tight line-clamp-2">{duplicateAsset.descricaodoativo}</p>
                        <div className="mt-3 pt-3 border-t border-accent/10 flex items-center justify-between">
                          <span className="text-[8px] font-black text-ink-muted uppercase tracking-widest">Local do Registro:</span>
                          <span className={`text-[9px] font-black uppercase ${isSameLocation ? 'text-success' : 'text-warning'}`}>
                            {effectiveAssetAddress(duplicateAsset)}
                          </span>
                        </div>
                        {!isSameLocation && (
                          <div className="mt-3 pt-3 border-t border-accent/10 flex flex-col gap-1.5">
                            <span className="text-[8px] font-black text-ink-muted uppercase tracking-widest">De / Para (Inventário)</span>
                            <span className="text-[9px] font-black uppercase">
                              {effectiveAssetAddress(duplicateAsset)} → {selectedLocation || SEM_LOCAL_LABEL}
                            </span>
                            <span className="text-[8px] font-bold uppercase text-ink-muted">
                              Rótulo: {rotuloDePara(duplicateAsset, isAlreadyChecked)}
                            </span>
                          </div>
                        )}
                      </div>

                      <div className={`${isSameLocation ? 'bg-success/5 border-success/20' : 'bg-warning/5 border-warning/20'} p-4 rounded-2xl border`}>
                        <p className={`text-[10px] font-bold uppercase tracking-tight leading-relaxed text-center ${isSameLocation ? 'text-success' : 'text-warning'}`}>
                          {!isAlreadyChecked
                            ? "Este item já existe na base com a mesma etiqueta e os mesmos dados. O primeiro registro foi mantido para não duplicar o cadastro."
                            : isSameLocation 
                              ? "Este item já foi inventariado neste endereço. Pode gravar de novo e sobrescrever a conferência, ou abrir a ficha para ver todos os dados."
                              : "Este item já foi registrado em OUTRO endereço durante este inventário. Para preservar a integridade do relatório De/Para, o primeiro registro foi mantido."
                          }
                        </p>
                      </div>

                      <div className="pt-2 space-y-2">
                        {isAlreadyChecked && isSameLocation && (
                          <button
                            onClick={() => handleReconfirmarConferido(duplicateAsset)}
                            disabled={reconferindo}
                            className="w-full py-4 bg-success text-white rounded-xl font-black uppercase text-xs tracking-widest shadow-lg active:scale-95 transition-all disabled:opacity-60 flex items-center justify-center gap-2"
                          >
                            {reconferindo ? <Loader2 size={16} className="animate-spin" /> : <Check size={16} />}
                            {reconferindo ? 'A gravar…' : 'Atualizar dados'}
                          </button>
                        )}
                        <button
                          onClick={() => {
                            const alvo = duplicateAsset;
                            setDuplicateAsset(null);
                            onSelectAsset(alvo);
                          }}
                          className="w-full py-4 bg-accent-soft text-ink border border-border rounded-xl font-black uppercase text-xs tracking-widest active:scale-95 transition-all flex items-center justify-center gap-2"
                        >
                          <FileText size={16} />
                          Ficha do ativo
                        </button>
                        <button 
                          onClick={() => setDuplicateAsset(null)} 
                          className="w-full py-3 text-ink-muted rounded-xl font-black uppercase text-[10px] tracking-widest active:scale-95 transition-all"
                        >
                          Entendido
                        </button>
                      </div>
                    </div>
                    
                    {/* Barra de progresso para auto-fechamento removida */}
                  </React.Fragment>
                );
              })()}
            </div>
          </div>,
          document.body
        )}

      {/* Modal de Conferência em Lote — mesma ETIQUETA consultada (clique e leitura) */}
      {batchGroup.length > 0 && createPortal(
        <div className="fixed inset-0 z-[10001] flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-md animate-fadeIn">
          <div className="bg-surface w-full max-w-md rounded-[2rem] border border-border shadow-2xl overflow-hidden relative animate-scaleIn flex flex-col max-h-[90vh]">
            <button
              onClick={() => { setBatchGroup([]); setBatchCheckedIds(new Set()); }}
              className="absolute top-3 right-3 z-10 p-2 rounded-full text-ink-muted hover:bg-accent-soft transition-colors"
            >
              <X size={18} />
            </button>

            <div className="bg-accent p-5 text-white">
              <div className="flex items-center gap-2">
                <CheckSquare size={18} />
                <span className="text-[9px] font-black uppercase tracking-widest text-white/70">{batchLabel(batchGroup).titulo} — conferência em lote</span>
              </div>
              <h3 className="text-xl font-black uppercase italic tracking-tighter leading-none mt-1">
                {batchLabel(batchGroup).subtitulo || 'Lote'}
              </h3>
              <p className="text-[10px] font-bold text-white/80 uppercase tracking-widest mt-2">
                {batchGroup.length} registros · {splitByAddress(batchGroup, selectedLocation).outroEndereco.length} de outro endereço
              </p>
            </div>

            <div className="p-4 overflow-y-auto space-y-2">
              <p className="text-[10px] font-bold text-ink-muted uppercase tracking-wide leading-relaxed px-1">
                Marque só os itens fisicamente conferidos. O item de outro endereço é registado no endereço do inventário ao confirmar (ADOTADO).
              </p>
              {batchGroup.map(item => {
                const id = String(item.id);
                const enderecoInventario = normalizeKey(selectedLocation || '');
                const outroEndereco = !!enderecoInventario && addressKey(item) !== enderecoInventario;
                return (
                  <label
                    key={id}
                    className="flex items-start gap-3 p-3 rounded-xl border border-border bg-bg-main cursor-pointer active:scale-[0.995] transition-all"
                  >
                    <input
                      type="checkbox"
                      checked={batchCheckedIds.has(id)}
                      onChange={() => setBatchCheckedIds(prev => {
                        const novo = new Set(prev);
                        if (novo.has(id)) novo.delete(id); else novo.add(id);
                        return novo;
                      })}
                      className="mt-1 w-4 h-4 accent-[color:var(--accent,#0f766e)] shrink-0"
                    />
                    <span className="flex-1 min-w-0">
                      <span className="block text-[11px] font-black text-ink font-mono truncate">{item.etiqueta || '—'} · {String(item.registro || id)}</span>
                      <span className="block text-[10px] font-bold text-ink-muted leading-snug line-clamp-2">{item.descricaodoativo || 'Sem descrição'}</span>
                      {item.item != null && String(item.item).trim() !== '' && (
                        <span className="block text-[9px] font-black text-ink-muted tracking-wide mt-0.5">{String(item.item).trim()}</span>
                      )}
                      <span className="flex flex-wrap items-center gap-1.5 mt-1">
                        <span className="text-[8px] font-black uppercase tracking-wider text-ink-muted">{item.filial || 'SEM UNIDADE'}</span>
                        {item.endereco && (
                          <span className="text-[8px] font-black uppercase tracking-wider text-ink-muted">· {item.endereco}</span>
                        )}
                        {outroEndereco && (
                          <span className="text-[8px] font-black uppercase tracking-wider px-1.5 py-0.5 rounded bg-warning/10 text-warning border border-warning/20">Outro endereço · ADOTADO</span>
                        )}
                      </span>
                    </span>
                  </label>
                );
              })}
            </div>

            <div className="p-4 border-t border-border flex items-center gap-3">
              <button
                type="button"
                onClick={() => { setBatchGroup([]); setBatchCheckedIds(new Set()); }}
                className="flex-1 py-3.5 rounded-xl border border-border text-ink-muted font-black uppercase text-[10px] tracking-widest active:scale-95 transition-all"
              >
                Fechar
              </button>
              <button
                type="button"
                onClick={handleConfirmBatchGroup}
                disabled={isBatchGroupSaving || batchCheckedIds.size === 0}
                className="flex-1 py-3.5 rounded-xl bg-success text-white font-black uppercase text-[10px] tracking-widest shadow-lg active:scale-95 transition-all disabled:opacity-40 flex items-center justify-center gap-2"
              >
                {isBatchGroupSaving ? <Loader2 size={14} className="animate-spin" /> : <CheckSquare size={14} />}
                Conferir {batchCheckedIds.size}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {isSettingsOpen && (
        <PreferencesPanel
          onClose={() => setIsSettingsOpen(false)}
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
          contextLabel={selectedLocation || selectedUnit || undefined}
        />
      )}

        {/* Modal de Confirmação de Item Lido */}
        {scannedAsset && createPortal(
          <div className="fixed inset-0 z-[10001] flex items-center justify-center p-6 bg-slate-950/40 backdrop-blur-md animate-fadeIn">
            <div className="bg-surface w-full max-w-sm rounded-[2.5rem] border border-border shadow-2xl overflow-hidden relative animate-scaleIn">
              <div className={`${scannedAsset._is_divergent_baixa ? 'bg-red-600' : 'bg-accent'} p-8 text-white text-center transition-colors`}>
                <div className="w-20 h-20 bg-surface rounded-full flex items-center justify-center mx-auto mb-4 border border-white/30 overflow-hidden p-2">
                  {scannedAsset._is_divergent_baixa ? (
                    <AlertTriangle className="text-red-600" size={40} />
                  ) : (
                    <Check className="text-accent" size={40} />
                  )}
                </div>
                <h3 className="text-2xl font-black uppercase italic tracking-tighter leading-none">
                  {scannedAsset._is_divergent_baixa ? 'Divergência Crítica' : 'Confirmar Inventário'}
                </h3>
                <p className="text-[10px] font-bold text-white/70 uppercase tracking-widest mt-2">
                  {scannedAsset._is_divergent_baixa ? 'Item ATIVO com DATA DE BAIXA na base' : 'Verifique os dados antes de registrar'}
                </p>
              </div>
              
        <div className="p-8 space-y-4">
                {/* Info de Local de Origem se for diferente */}
                {(normalizeKey(scannedAsset.filial || scannedAsset._unitid || '') !== normalizeKey(selectedUnit || '') || 
                  normalizeKey(scannedAsset._localMaster || scannedAsset.endereco || '') !== normalizeKey(selectedLocation || '')) && (
                  <div className="bg-amber-50 border border-amber-200 p-3 rounded-2xl space-y-2">
                    <div className="flex items-center space-x-2 text-amber-700">
                      <MapPin size={14} />
                      <span className="text-[9px] font-black uppercase tracking-widest">Local de Origem (Base)</span>
                    </div>
                    <div className="space-y-1">
                      <p className="text-[10px] font-bold text-ink uppercase">
                        {scannedAsset.filial || 'Unidade não informada'}
                      </p>
                      <p className="text-[9px] text-ink-muted font-medium uppercase italic">
                        {scannedAsset.endereco || 'Endereço não informado'}
                      </p>
                    </div>
                    <div className="pt-2 border-t border-amber-200">
                      <div className="flex items-center space-x-2 text-emerald-700">
                        <CheckCircle2 size={14} />
                        <span className="text-[9px] font-black uppercase tracking-widest">Novo Local (Inventariado)</span>
                      </div>
                      <p className="text-[10px] font-bold text-emerald-800 uppercase mt-1">
                        {selectedUnit} / {selectedLocation}
                      </p>
                    </div>
                  </div>
                )}

                <div className={`${scannedAsset._is_divergent_baixa ? 'bg-red-50 border-red-100' : 'bg-accent-soft border-accent/10'} p-4 rounded-2xl border transition-colors`}>
                  <p className="text-[8px] font-black text-ink-muted uppercase tracking-widest mb-1">Etiqueta</p>
                  <p className={`text-xl font-black font-mono ${scannedAsset._is_divergent_baixa ? 'text-red-700' : 'text-ink'}`}>{scannedAsset.etiqueta}</p>
                  <p className="text-[10px] font-bold text-ink-muted mt-2 uppercase leading-tight line-clamp-2">{scannedAsset.descricaodoativo}</p>
                </div>

                {scannedAsset._is_divergent_baixa && (
                  <div className="p-3 bg-red-600 text-white rounded-xl flex items-center space-x-3 animate-pulse">
                    <AlertTriangle size={20} />
                    <p className="text-[9px] font-black uppercase tracking-tight leading-tight">
                      Atenção: Este item consta como ATIVO mas possui DATA DE BAIXA ({scannedAsset.databaixa}). Proceda com cautela.
                    </p>
                  </div>
                )}

                <div className="flex space-x-3 pt-2">
                  <button 
                    disabled={isPersistingScan}
                    onClick={() => setScannedAsset(null)} 
                    className="flex-1 py-4 bg-bg-main text-ink-muted rounded-xl font-black uppercase text-xs tracking-widest active:scale-95 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    Cancelar
                  </button>
                  <button 
                    disabled={isPersistingScan}
                    onClick={async () => {
                      if (isPersistingScan) return;
                      setIsPersistingScan(true);
                      try {
                        const { assetConfirmado } = prepararConfirmacao(scannedAsset, { adotarFilial: true });
                        await handleUpdateAssetWithBackup(assetConfirmado);
                        setScannedAsset(null);
                        setCommittedSearch('');
                        setDisplayValue('');
                        onSelectAsset(assetConfirmado); // Abre detalhes para foto
                      } catch (err) {
                        logger.error('>>> Erro na persistência de ativo com foto:', err);
                        alert('Falha crítica na persistência: ' + (err instanceof Error ? err.message : String(err)));
                      } finally {
                        setIsPersistingScan(false);
                      }
                    }} 
                    className="flex-1 py-4 bg-emerald-500 text-white rounded-xl font-black uppercase text-[9px] tracking-widest shadow-lg shadow-emerald-500/20 active:scale-95 transition-all flex flex-col items-center justify-center leading-none disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <Camera size={14} className="mb-1" />
                    <span>Confirmar + Foto</span>
                  </button>
                  <button 
                    disabled={isPersistingScan}
                    onClick={async () => {
                      if (isPersistingScan) return;
                      setIsPersistingScan(true);
                      try {
                        const { assetConfirmado } = prepararConfirmacao(scannedAsset, { adotarFilial: true });
                        await handleUpdateAssetWithBackup(assetConfirmado);
                        setScannedAsset(null);
                        setCommittedSearch('');
                        setDisplayValue('');
                      } catch (err) {
                        logger.error('>>> Erro na persistência síncrona de ativo:', err);
                        alert('Falha crítica na persistência: ' + (err instanceof Error ? err.message : String(err)));
                      } finally {
                        setIsPersistingScan(false);
                      }
                    }} 
                    className="flex-1 py-4 bg-accent text-white rounded-xl font-black uppercase text-[9px] tracking-widest shadow-lg shadow-accent/20 active:scale-95 transition-all flex flex-col items-center justify-center leading-none disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <Check size={14} className="mb-1" />
                    <span>Confirmar</span>
                  </button>
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}

        {/* Modal de Item Não Localizado */}
        {scannedResult && !scannedAsset && createPortal(
          <div className="fixed inset-0 z-[10001] flex items-center justify-center p-6 bg-slate-950/40 backdrop-blur-md animate-fadeIn">
            <div className="bg-surface w-full max-w-sm rounded-[2.5rem] border border-border shadow-2xl overflow-hidden relative animate-scaleIn">
              <div className="bg-warning p-8 text-white text-center">
                <div className="w-20 h-20 bg-white/20 rounded-full flex items-center justify-center mx-auto mb-4 border border-white/30">
                  <AlertTriangle size={40} className="text-white" />
                </div>
                <h3 className="text-2xl font-black uppercase italic tracking-tighter leading-none">Não Localizado</h3>
                <p className="text-[10px] font-bold text-white/70 uppercase tracking-widest mt-2">Etiqueta não encontrada na base</p>
              </div>
              
              <div className="p-8 space-y-4">
                <div className="bg-accent-soft p-4 rounded-2xl border border-accent/10 text-center">
                  <p className="text-[8px] font-black text-ink-muted uppercase tracking-widest mb-1">Código Lido</p>
                  <p className="text-xl font-black text-ink font-mono">{scannedResult}</p>
                </div>

                <div className="flex flex-col space-y-3 pt-2">
                  <button 
                    onClick={() => {
                      setManualAsset({
                        etiqueta: scannedResult,
                        filial: selectedUnit || "",
                        status: "ATIVO",
                        dataaqusic: new Date().toLocaleDateString('pt-BR'),
                        AUDITOR_LOCAL_AUDITADO: selectedLocation || "",
                        TAG_INVENTARIO: TagInventario.NOVO_ITEM,
                        qt: 1,
                        descricaodoativo: '',
                        serial: '',
                        endereco: selectedLocation || ''
                      });
                      setIsManualEntryOpen(true);
                      setScannedResult(null);
                    }} 
                    className="w-full py-4 bg-accent text-white rounded-xl font-black uppercase text-xs tracking-widest active:scale-95 transition-all flex items-center justify-center space-x-2 shadow-lg shadow-accent/20"
                  >
                    <FilePlus2 size={16} />
                    <span>Incluir Manual</span>
                  </button>
                  <button 
                    onClick={() => setScannedResult(null)} 
                    className="w-full py-4 bg-bg-main text-ink-muted rounded-xl font-black uppercase text-xs tracking-widest active:scale-95 transition-all"
                  >
                    Voltar
                  </button>
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}
      </React.Fragment>
    );
  };

  if (!isDbReady) {
    return (
      <div className="flex flex-col items-center justify-center h-[100dvh] bg-slate-900 text-emerald-400 font-mono p-6">
        <div className="text-center space-y-4">
          <div className="text-2xl font-black uppercase tracking-tight animate-pulse">⚙️ RE-INICIALIZANDO SISTEMA GBR</div>
          <p className="text-xs text-slate-400 max-w-xs uppercase tracking-widest leading-relaxed">
            Soberania Nativa Ativa: Aguardando reestabelecimento seguro do motor primordial SQLite MemoryDb-Engine...
          </p>
          <div className="w-16 h-1 mx-auto bg-emerald-800 rounded-full overflow-hidden">
            <div className="h-full bg-emerald-400" style={{ width: '60%' }} />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full bg-bg-main animate-fadeIn overflow-hidden">
      <input
        ref={photoInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        aria-label="Escolher foto do ativo"
        className="hidden"
        onChange={handleCardPhotoUpload}
      />
      {/* A confirmação vive DENTRO do leitor enquanto ele está aberto
          (`scanConfirmation`): aqui só aparece quando o scanner está fechado. */}
      {sreNotification && !isScannerOpen && (
        <div className={`mx-6 mt-4 p-4 rounded-2xl border flex items-start space-x-3 shadow-lg transition-all animate-slideDown z-[11000] relative shrink-0 ${
          sreNotification.type === 'success' ? 'bg-emerald-50 border-emerald-200 text-emerald-800' :
          sreNotification.type === 'warning' ? 'bg-amber-50 border-amber-200 text-amber-800' :
          sreNotification.type === 'error' ? 'bg-rose-50 border-rose-200 text-rose-800' :
          'bg-blue-50 border-blue-200 text-blue-800'
        }`}>
          <div className="shrink-0 mt-0.5">
            {sreNotification.type === 'success' && <CheckCircle2 className="w-5 h-5 text-emerald-600" />}
            {sreNotification.type === 'warning' && <AlertTriangle className="w-5 h-5 text-amber-600" />}
            {sreNotification.type === 'error' && <ShieldAlert className="w-5 h-5 text-rose-600" />}
            {sreNotification.type === 'info' && <Database className="w-5 h-5 text-blue-600" />}
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-sm font-bold leading-tight">{sreNotification.message}</p>
            {sreNotification.subText && <p className="text-xs text-ink-muted mt-1 font-mono leading-tight">{sreNotification.subText}</p>}
          </div>
          <button onClick={() => setSreNotification(null)} className="shrink-0 p-1 hover:bg-black/5 rounded-lg active:scale-90">
            <X className="w-4 h-4 text-slate-400" />
          </button>
        </div>
      )}

      <div className="flex flex-col h-[100dvh] bg-bg-main animate-fadeIn overflow-hidden">
      {/* Topo: contadores + telemetria, depois o seletor «ENDEREÇO» e por fim a
          busca. A telemetria e a bateria saíram da faixa verde em marquee, que
          passava sem parar e gastava uma linha inteira. */}
      <div className="bg-surface px-6 pt-3 pb-2 shrink-0 space-y-2.5">
        {/* CONFERIDOS + TELEMETRIA + BATERIA — uma linha só, baixa e parada.
            O número e a percentagem repetem o valor que só a barra mostrava. */}
        <div className="flex items-center gap-2">
          <span className="text-[8px] font-black text-ink-muted uppercase tracking-widest shrink-0">Conferidos</span>
          <span className="text-[10px] font-black text-ink leading-none tabular-nums shrink-0">
            {locationStats.checked}/{locationStats.total}
          </span>
          <div
            className="h-1 flex-1 min-w-6 bg-accent-soft rounded-full overflow-hidden"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={locationProgress}
            aria-label="Progresso dos conferidos nesta área"
          >
            <div
              className={`h-full rounded-full transition-all duration-500 ${locationProgress === 100 ? 'bg-emerald-500' : 'bg-accent'}`}
              style={{ width: `${locationProgress}%` }}
            />
          </div>
          <span className={`text-[10px] font-black leading-none tabular-nums shrink-0 ${locationProgress === 100 ? 'text-emerald-600' : 'text-accent'}`}>
            {locationProgress}%
          </span>
          <span className="w-px h-3.5 bg-border shrink-0" aria-hidden="true" />
          <span
            className="flex items-center gap-1 shrink-0"
            aria-label={`Telemetria: ${Math.round(deviceMetrics.temp)} graus${deviceMetrics.source === 'device' ? '' : ' (simulada)'}. Bateria: ${deviceMetrics.battery} por cento.`}
          >
            <Thermometer size={11} className={deviceMetrics.temp >= 48 ? 'text-red-500' : 'text-ink-muted'} aria-hidden="true" />
            <span className={`text-[9px] font-black leading-none tabular-nums ${deviceMetrics.temp >= 48 ? 'text-red-500' : 'text-ink'}`}>
              {Math.round(deviceMetrics.temp)}°C
            </span>
            <BatteryFull size={12} className={deviceMetrics.battery <= 15 ? 'text-red-500' : 'text-ink-muted'} aria-hidden="true" />
            <span className={`text-[9px] font-black leading-none tabular-nums ${deviceMetrics.battery <= 15 ? 'text-red-500' : 'text-ink'}`}>
              {deviceMetrics.battery}%
            </span>
          </span>
        </div>

        {/* ENDEREÇO — a área do inventário numa linha só: o nome completo
            quebra linha dentro do cartão (antes era um <select> que cortava o
            texto). O <select> nativo fica invisível por cima do nome, para o
            toque abrir a lista de áreas da base. */}
        <div className="space-y-1">
          {/* O <select> é invisível: o foco aparece na LINHA (`focus-within`),
              senão não se vê onde está o cursor do teclado. */}
          <label
            className={`relative flex items-start gap-2 rounded-2xl border px-2.5 py-2 bg-bg-main/50 transition-shadow focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/40 ${semAreaEscolhida(areaEfetiva) ? 'border-amber-300' : 'border-border'}`}
          >
            <MapPin size={12} className={`mt-[3px] shrink-0 ${semAreaEscolhida(areaEfetiva) ? 'text-amber-500' : 'text-accent'}`} />
            <span className="text-[7.5px] font-black text-accent uppercase tracking-widest leading-none shrink-0 select-none mt-[5px]">Endereço:</span>
            <div className="relative flex-1 min-w-0 pr-4">
              {areasDaBase.length === 0 || areaLivre ? (
                <input
                  value={areaEfetiva}
                  onChange={(e) => setAreaEscolhida(e.target.value)}
                  aria-label="Área do inventário"
                  placeholder="Digite a área (a base não tem endereço)"
                  className="w-full bg-transparent text-[9px] font-extrabold uppercase tracking-tight text-ink outline-none placeholder:font-bold"
                />
              ) : (
                <>
                  <span aria-hidden="true" className="block text-[9px] font-extrabold uppercase tracking-tight leading-tight break-words text-ink">
                    {areaEfetiva || <span className="text-ink-muted">Escolher área…</span>}
                  </span>
                  <select
                    value={areaNaLista}
                    onChange={(e) => {
                      if (e.target.value === VALOR_AREA_LIVRE) {
                        setAreaLivre(true);
                        setAreaEscolhida('');
                        return;
                      }
                      setAreaEscolhida(e.target.value);
                    }}
                    aria-label="Área do inventário"
                    className="absolute inset-0 h-full w-full cursor-pointer appearance-none opacity-0"
                  >
                    <option value="">Escolher área…</option>
                    {areasDoInventario.map((nome) => (
                      <option key={nome} value={nome}>{nome}</option>
                    ))}
                    <option value={VALOR_AREA_LIVRE}>Outra área (digitar)…</option>
                  </select>
                  <ChevronDown size={12} className="absolute right-0 top-0.5 text-ink-muted pointer-events-none" />
                </>
              )}
            </div>
            {areaLivre && areasDaBase.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setAreaLivre(false);
                  setAreaEscolhida('');
                }}
                aria-label="Voltar à lista de áreas"
                className="shrink-0 self-center rounded-lg border border-border px-2 py-1 text-[9px] font-black uppercase tracking-widest text-ink-muted active:scale-95 transition-all"
              >
                Lista
              </button>
            )}
          </label>
          {semAreaEscolhida(areaEfetiva) && (
            <p className="text-[9px] font-bold uppercase tracking-wider text-amber-600 px-1">
              {INVENTARIO_AREAS_TRAVA}
            </p>
          )}
        </div>
      </div>

      {/* Header Fixo Blindado */}
      <div className="bg-surface border-b border-border px-3 py-3 sticky top-0 z-50 shrink-0">
        <div className="flex items-center gap-2">
          {/* Sem seta «Voltar» própria: a barra do topo já tem «VOLTAR» e faz
              a mesma ação (`popScreen`). Dois botões iguais no mesmo ecrã
              confundiam e o primeiro Tab parava num deles ao acaso. */}

          {/* CONSULTA POR ETIQUETA — na mesma linha dos ícones */}
          <div className="relative flex-1 min-w-0">
            <div className="absolute inset-y-0 left-2.5 flex items-center pointer-events-none">
              <Search size={14} className="text-ink-muted" />
            </div>
            <input
              ref={searchInputRef}
              type="text"
              autoComplete="off"
              autoCapitalize="characters"
              disabled={isPersistingScan}
              onChange={(e) => setDisplayValue(e.target.value.toUpperCase())}
              value={displayValue}
              className="w-full bg-bg-main border border-border pl-8 pr-9 py-2.5 font-mono text-[13px] font-bold rounded-xl text-ink outline-none focus:border-accent transition-all disabled:opacity-50 disabled:cursor-not-allowed"
              placeholder={isPersistingScan ? "GRAVANDO..." : "ETIQUETA"}
              aria-label="Consultar por etiqueta"
            />
            <div className="absolute inset-y-0 right-1 flex items-center">
              {displayValue && (
                <button
                  onClick={() => { setDisplayValue(''); setCommittedSearch(''); }}
                  className="p-1.5 text-ink-muted hover:bg-surface rounded-lg transition-all"
                  title="Limpar consulta"
                >
                  <X size={16} />
                </button>
              )}
            </div>
          </div>

          <div className="flex items-center gap-0.5 shrink-0">
            <button
              onClick={onOpenConsultation}
              className="w-9 h-9 flex items-center justify-center text-slate-400 hover:bg-bg-main rounded-xl transition-colors"
              title="Consulta de ativos"
            >
              <Database size={18} />
            </button>

            <button
              onClick={handleScannerOpen}
              disabled={semAreaEscolhida(areaEfetiva)}
              className={`w-9 h-9 flex items-center justify-center rounded-xl transition-all disabled:opacity-40 disabled:cursor-not-allowed ${searchMode === InventorySearchMode.SCANNER ? 'bg-accent text-white shadow-lg' : 'text-slate-400 hover:bg-bg-main'}`}
              title={semAreaEscolhida(areaEfetiva) ? INVENTARIO_AREAS_TRAVA : 'Leitor de código de barras / QR'}
            >
              <Camera size={18} />
            </button>

            {/* Ajustes de campo: preferências de leitura, conferência e energia */}
            <button
              onClick={() => setIsSettingsOpen(true)}
              className="relative w-9 h-9 flex items-center justify-center rounded-xl text-slate-400 hover:bg-bg-main transition-colors"
              title="Ajustes de campo"
              aria-label="Abrir ajustes de campo"
            >
              <Settings2 size={18} />
              {!autoConfirmOnScan && (
                <span className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-amber-500" />
              )}
            </button>
          </div>
        </div>
      </div>

      {/* Aviso FIXO: fica fora da lista que rola, por isso o total acompanha o
          auditor até ao fim do endereço. */}
      {conferidosSemGps > 0 && (
        <div
          role="status"
          data-testid="aviso-sem-gps"
          className="mx-4 mt-2 shrink-0 rounded-xl border border-danger/30 bg-danger/10 px-3 py-2 flex items-center gap-2"
        >
          <AlertTriangle size={14} className="text-danger shrink-0" aria-hidden="true" />
          <p className="text-[10px] font-black uppercase tracking-wide text-danger leading-tight">
            {conferidosSemGps} conferido{conferidosSemGps === 1 ? '' : 's'} sem GPS neste endereço
          </p>
          <span className="ml-auto text-[9px] font-bold text-danger/80 uppercase tracking-tight shrink-0">
            Sem posição
          </span>
        </div>
      )}

      <div className="flex-1 flex flex-col min-h-0 overflow-y-auto">
        <div className="bg-surface px-6 py-3 border-b border-border shrink-0">
          <div className="space-y-3">
            {/* Segmented Control */}
            <div className="flex bg-accent-soft/50 p-1 rounded-xl border border-border">
              <button 
                onClick={() => { setActiveFilter('pending'); setCommittedSearch(''); setDisplayValue(''); }} 
                className={`flex-1 py-2.5 text-[11px] font-bold uppercase tracking-widest rounded-lg transition-all ${activeFilter === 'pending' ? 'bg-surface text-accent shadow-sm' : 'text-ink-muted'}`}
              >
                Ativos
              </button>
              <button 
                onClick={() => { setActiveFilter('checked'); setCommittedSearch(''); setDisplayValue(''); }} 
                className={`flex-1 py-2.5 text-[11px] font-bold uppercase tracking-widest rounded-lg transition-all ${activeFilter === 'checked' ? 'bg-surface text-accent shadow-sm' : 'text-ink-muted'}`}
              >
                Conferidos
              </button>
            </div>

            {isSearchResultBatch && (
              <button
                type="button"
                onClick={handleConfirmSearchBatch}
                className="w-full py-3 rounded-xl bg-emerald-500 text-white font-black uppercase text-[10px] tracking-widest shadow-lg shadow-emerald-500/20 active:scale-[0.98] transition-all flex items-center justify-center gap-2"
              >
                <CheckSquare size={14} />
                Conferir os {pendingSearchCount} registros do resultado
              </button>
            )}
          </div>
        </div>

        <div className="flex-1 bg-bg-main relative min-h-0">
          {filteredAssets.length > 0 ? (
            <Virtuoso
              ref={virtuosoRef}
              style={{ height: '100%' }}
              data={filteredAssets}
              increaseViewportBy={300}
              rangeChanged={handleRangeChanged}
              components={{
                Footer: () => <div className="h-40" />
              }}
              itemContent={(index, asset) => (
                <div className="px-4 pt-1.5">
                  <AssetCard 
                    asset={asset} 
                    selectedLocation={selectedLocation} 
                    onSelect={() => handleAssetClick(asset)} 
                    onMakeDecision={handleMakeDecision} 
                    selectedUnit={selectedUnit} 
                    hasLocalPhoto={localPhotoIds.has(String(asset.id))}
                    onShowQr={activeFilter === 'checked' ? (a) => setQrModalAsset(a) : undefined}
                    mostrarGps={activeFilter === 'checked'}
                    onAddPhoto={activeFilter === 'checked' ? handleCardAddPhoto : undefined}
                    onEnviarAgora={handleEnviarAgora}
                  />
                </div>
              )}
            />
          ) : (
            <div className="py-24 flex flex-col items-center justify-center text-center px-8">
              <Search size={64} className="mb-6 text-ink-muted opacity-30" />
              <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-ink-muted opacity-60 text-center">
                {activeFilter === 'checked'
                  ? 'Nenhum ativo conferido neste endereço'
                  : 'Nenhum ativo pendente neste endereço'}
              </p>
              {selectedLocation && (
                <p className="mt-2 mb-1 max-w-[16rem] truncate text-[9px] font-black uppercase tracking-widest text-slate-400">
                  {selectedLocation}
                </p>
              )}
              {committedSearch && (
                <div className="mt-6 w-full max-w-xs space-y-2">
                  <p className="text-[9px] font-bold uppercase tracking-widest text-ink-muted">
                    Nenhum ativo para “{committedSearch}”
                  </p>
                  <button
                    type="button"
                    onClick={handleCreateNew}
                    className="w-full py-3.5 rounded-xl bg-accent text-white font-black uppercase text-[10px] tracking-widest shadow-lg shadow-accent/20 active:scale-[0.98] transition-all flex items-center justify-center gap-2"
                  >
                    <FilePlus2 size={14} />
                    Incluir novo registro
                  </button>
                  {/* NÃO LOCALIZADO: nada é adotado de outra unidade. A busca só
                      abre a Ficha do Ativo em leitura, de onde o auditor copia os
                      dados para um item novo DESTA unidade — ou volta ao formulário. */}
                  <button
                    type="button"
                    onClick={() => setShowGlobalSearchResolution(committedSearch)}
                    className="w-full py-3.5 rounded-xl bg-slate-950 text-amber-300 border border-amber-400 font-black uppercase text-[10px] tracking-widest active:scale-[0.98] transition-all flex items-center justify-center gap-2"
                  >
                    <Database size={14} />
                    Consultar nas outras filiais
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Barra de ação: só o encerramento. O progresso já está na linha dos
          contadores do topo; repeti-lo aqui era uma segunda cópia. */}
      <div className="bg-surface border-t border-border px-4 py-3 flex items-center justify-end gap-3 shrink-0">
          <button
            type="button"
            onClick={onOpenSignature}
            className="px-5 py-3 rounded-xl bg-accent text-accent-ink font-black uppercase text-[10px] tracking-widest active:scale-[0.98] transition-all flex items-center gap-2"
          >
            <CheckCircle2 size={14} />
            Finalizar lote
          </button>
        </div>

      <footer className="bg-slate-900 px-6 py-2 text-center border-t border-white/5 shrink-0">
        <p className="text-[9px] font-black text-white/40 uppercase tracking-[0.3em]">GBR KARDEK • MOBILE SOBERANO</p>
      </footer>

      </div>

      {/* Modal de Inclusão Manual removido daqui pois estava duplicado */}

      {/* Scanner Full-Screen.
          `scanContext` (captura 3) diz onde as leituras serão gravadas: com uma
          gravação recusada à espera, mudar de unidade ou local torna o texto
          retido não repetível — repeti-lo gravaria no sítio errado. */}
      {isScannerOpen && (
        <Scanner 
          mode={scannerMode}
          onModeChange={onUpdateScannerMode}
          onScan={handleScan}
          onClose={closeScannerForTyping}
          scanContext={`${selectedUnit || ''}|${selectedLocation || ''}`}
          unit={selectedUnit || ''}
          scanConfirmation={sreNotification}
          // Só o bloqueio térmico pára a câmara. Janelas abertas bloqueiam a
          // gravação pelo `isModalOpenRef` no `handleScan`, sem desligar e
          // religar o sensor a cada modal — isso somava espera e podia deixar
          // o ecrã preto na volta.
          isPaused={isThermalBlocked}
          isCoveredByModal={isModalAberto}
          scanFeedbackMode={scanFeedbackMode}
          batterySaver={batterySaver}
          torch={torch}
          onTorchToggle={() => setTorch(torch === 'on' ? 'off' : 'on')}
          onManualInput={closeScannerForTyping}
        >
          {isThermalBlocked && (
            <div className="bg-red-600 p-6 rounded-[2rem] text-white text-center animate-pulse border-4 border-white/20 shadow-2xl">
              <ShieldAlert size={48} className="mx-auto mb-4" />
              <h3 className="text-xl font-black uppercase tracking-tighter">Resfriamento Necessário</h3>
              <p className="text-[10px] font-bold uppercase tracking-widest mt-2 opacity-80">
                Temperatura Crítica ({deviceMetrics.temp.toFixed(1)}°C).<br/>
                Aguarde 60 segundos para dissipação de calor.
              </p>
            </div>
          )}
          {/* Sem `backdrop-blur`: o desfoque sobre o vídeo em direto é recalculado
              a cada frame pelo GPU. O fundo já é 80% opaco, o efeito não se nota. */}
          <div className="absolute bottom-12 left-1/2 -translate-x-1/2 flex items-center space-x-2 z-50">              <div className={`px-4 py-2 rounded-full flex items-center space-x-3 shadow-2xl border border-white/20 ${isThermalBlocked ? 'bg-amber-500/80' : 'bg-success/80'}`}>
                <div className="w-2.5 h-2.5 bg-surface rounded-full animate-pulse"></div>
                <span className="text-xs font-black text-white uppercase tracking-[0.2em]">
                  {isThermalBlocked ? 'Scanner Pausado' : 'Scanner Ativo'}
                </span>
              </div>
          </div>
        </Scanner>
      )}

      {/* Modais de Confirmação e Erro de Leitura */}
      {renderConfirmationModals()}

      {renderHierarchyResolutionModals()}
      {renderFichaPreview()}

      {/* Outros Modais do Sistema */}

      {qrModalAsset && createPortal(
        <div className="fixed inset-0 z-[10000] flex items-center justify-center p-6 bg-slate-950/40 backdrop-blur-md animate-fadeIn">
          <div className="bg-surface w-full max-w-sm rounded-[2.5rem] border border-border shadow-2xl overflow-hidden relative animate-scaleIn">
            <button 
              onClick={() => setQrModalAsset(null)}
              className="absolute top-4 right-4 z-10 p-2 bg-border hover:bg-slate-300 rounded-full text-ink-muted transition-colors"
            >
              <X size={20} />
            </button>
            <div className="bg-accent-soft p-8 text-center border-b border-border">
               <div className="qr-paper p-6 rounded-3xl shadow-xl inline-block mb-4 border border-border">
                 <QRCodeSVG value={qrModalData || String(qrModalAsset.etiqueta || qrModalAsset.id || '')} size={180} />
               </div>
               <h3 className="text-xl font-black text-ink uppercase tracking-tighter leading-none mb-1">{qrModalAsset.etiqueta}</h3>
               <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest">{qrModalAsset.descricaodoativo}</p>
               {/* Campos definidos em "Configurar QR Code" — o que está no QR. */}
               {qrModalFieldValues.some(item => item.field.toUpperCase() !== 'ETIQUETA') && (
                 <div className="mt-4 w-full space-y-1.5 text-left">
                   {qrModalFieldValues
                     .filter(item => item.field.toUpperCase() !== 'ETIQUETA')
                     .map(item => (
                       <div key={item.field} className="flex items-start justify-between gap-3 border-b border-border/70 pb-1">
                         <span className="text-[8px] font-black uppercase tracking-widest text-slate-400 shrink-0">{item.field}</span>
                         <span className="text-[10px] font-bold text-ink text-right break-words min-w-0">{item.value}</span>
                       </div>
                     ))}
                 </div>
               )}
            </div>
            <div className="p-6 bg-surface">
               <button 
                 onClick={() => setQrModalAsset(null)}
                 className="w-full py-4 bg-accent text-accent-ink rounded-2xl font-black uppercase text-xs tracking-widest active:scale-95 transition-all shadow-lg"
               >
                 Fechar
               </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {scannedAsset && createPortal(
        <div className="fixed inset-0 z-[10000] flex items-center justify-center p-6 bg-slate-950/40 backdrop-blur-md animate-fadeIn">
          <div className="bg-surface w-full max-w-sm rounded-[2.5rem] border border-border shadow-2xl overflow-hidden relative animate-scaleIn">
            <button 
              onClick={() => setScannedAsset(null)}
              className="absolute top-4 right-4 z-10 p-2 bg-white/20 hover:bg-white/30 rounded-full text-white transition-colors"
            >
              <X size={20} />
            </button>
            <div className="bg-accent p-8 text-white text-center">
              <div className="w-20 h-20 bg-surface rounded-full flex items-center justify-center mx-auto mb-4 border border-white/30 overflow-hidden p-2">
                <Check className="text-accent" size={40} />
              </div>
              <h3 className="text-2xl font-black uppercase italic tracking-tighter leading-none">Confirmar Inventário</h3>
              <p className="text-[10px] font-bold text-white/70 uppercase tracking-widest mt-2">Verifique os dados antes de registrar</p>
            </div>
            
            <div className="p-8 space-y-4">
              <div className="bg-accent-soft p-4 rounded-2xl border border-accent/10 space-y-3">
                <div>
                  <p className="text-[8px] font-black text-ink-muted uppercase tracking-widest mb-1">Etiqueta</p>
                  <p className="text-xl font-black text-ink font-mono">{scannedAsset.etiqueta}</p>
                  <p className="text-[10px] font-bold text-ink-muted mt-1 uppercase leading-tight line-clamp-2">{scannedAsset.descricaodoativo}</p>
                </div>

                <div className="pt-3 border-t border-accent/10 space-y-2">
                  <div className="flex items-start justify-between">
                    <div className="flex flex-col">
                      <span className="text-[7px] font-black text-ink-muted uppercase tracking-widest">Local de Origem</span>
                      <span className="text-[9px] font-black text-amber-600 uppercase">
                        {scannedAsset._localMaster || scannedAsset.endereco || 'NÃO DEFINIDO'}
                      </span>
                    </div>
                    <ChevronRight size={14} className="text-slate-300 mt-2" />
                    <div className="flex flex-col items-end">
                      <span className="text-[7px] font-black text-ink-muted uppercase tracking-widest">Local Inventariado</span>
                      <span className="text-[9px] font-black text-emerald-600 uppercase">
                        {selectedLocation}
                      </span>
                    </div>
                  </div>

                  {normalizeKey(scannedAsset.filial || scannedAsset._unitid || '') !== normalizeKey(selectedUnit || '') && (
                    <div className="p-2 bg-amber-50 rounded-lg border border-amber-100 flex items-center space-x-2">
                      <AlertTriangle size={12} className="text-amber-600 shrink-0" />
                      <span className="text-[8px] font-bold text-amber-700 uppercase leading-none">
                        Divergência de Empresa detectada. O Ativo será adotado por esta unidade.
                      </span>
                    </div>
                  )}
                </div>
              </div>

              <div className="flex space-x-3 pt-2">
                <button 
                  onClick={() => setScannedAsset(null)} 
                  className="flex-1 py-4 bg-bg-main text-ink-muted rounded-xl font-black uppercase text-xs tracking-widest active:scale-95 transition-all"
                >
                  Cancelar
                </button>
                <button 
                  onClick={() => {
                    const { assetConfirmado } = prepararConfirmacao(scannedAsset, { adotarFilial: true });
                    handleUpdateAssetWithBackup(assetConfirmado);
                    setScannedAsset(null);
                  }} 
                  className="flex-1 py-4 bg-accent text-white rounded-xl font-black uppercase text-xs tracking-widest shadow-lg shadow-accent/20 active:scale-95 transition-all"
                >
                  Confirmar
                </button>
              </div>
            </div>
          </div>
        </div>,
        document.body
      )}

      {scannedResult && !scannedAsset && createPortal(
        <div className="fixed inset-0 z-[10000] flex items-center justify-center p-6 bg-slate-950/40 backdrop-blur-md animate-fadeIn">
          <div className="bg-surface w-full max-w-sm rounded-[2.5rem] border border-border shadow-2xl overflow-hidden relative animate-scaleIn">
            <button 
              onClick={() => setScannedResult(null)}
              className="absolute top-4 right-4 z-10 p-2 bg-white/20 hover:bg-white/30 rounded-full text-white transition-colors"
            >
              <X size={20} />
            </button>
            <div className="bg-warning p-8 text-white text-center">
              <div className="w-20 h-20 bg-white/20 rounded-full flex items-center justify-center mx-auto mb-4 border border-white/30">
                <AlertTriangle size={40} className="text-white" />
              </div>
              <h3 className="text-2xl font-black uppercase italic tracking-tighter leading-none">Não Localizado</h3>
              <p className="text-[10px] font-bold text-white/70 uppercase tracking-widest mt-2">Etiqueta não encontrada na base</p>
            </div>
            
            <div className="p-8 space-y-4">
              <div className="bg-accent-soft p-4 rounded-2xl border border-accent/10 text-center">
                <p className="text-[8px] font-black text-ink-muted uppercase tracking-widest mb-1">Código Lido</p>
                <p className="text-xl font-black text-ink font-mono">{scannedResult}</p>
              </div>

              <div className="flex flex-col space-y-3 pt-2">
                <button 
                  onClick={() => {
                    setManualAsset({
                      etiqueta: scannedResult,
                      filial: selectedUnit || "",
                      status: "ATIVO",
                      dataaqusic: new Date().toLocaleDateString('pt-BR'),
                      AUDITOR_LOCAL_AUDITADO: selectedLocation || "",
                      TAG_INVENTARIO: TagInventario.NOVO_ITEM,
                      qt: 1,
                      descricaodoativo: '',
                      serial: ''
                    });
                    setIsManualEntryOpen(true);
                    setScannedResult(null);
                  }} 
                  className="w-full py-4 bg-accent text-white rounded-xl font-black uppercase text-xs tracking-widest active:scale-95 transition-all flex items-center justify-center space-x-2 shadow-lg shadow-accent/20"
                >
                  <FilePlus2 size={16} />
                  <span>Incluir Manual</span>
                </button>
                <button
                  onClick={() => {
                    const codigo = scannedResult;
                    setScannedResult(null);
                    setCommittedSearch('');
                    setDisplayValue('');
                    if (codigo) setShowGlobalSearchResolution(codigo);
                  }}
                  className="w-full py-4 bg-blue-600 text-white rounded-xl font-black uppercase text-xs tracking-widest active:scale-95 transition-all flex items-center justify-center space-x-2 shadow-lg shadow-blue-600/20"
                >
                  <Search size={16} />
                  <span>Consultar nas outras filiais</span>
                </button>
                <button 
                  onClick={() => setScannedResult(null)} 
                  className="w-full py-4 bg-bg-main text-ink-muted rounded-xl font-black uppercase text-xs tracking-widest active:scale-95 transition-all"
                >
                  Voltar
                </button>
              </div>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* REMOVIDO BARRA INFERIOR PARA EVITAR SCROLL */}

      {isManualEntryOpen && createPortal(
        <div className="fixed inset-0 z-[10000] flex items-start justify-center p-4 sm:p-6 bg-slate-950/40 backdrop-blur-md animate-fadeIn overflow-y-auto pt-10 sm:pt-20">
          <div className="absolute inset-0" onClick={() => setIsManualEntryOpen(false)} />
          <div className="bg-surface w-full max-w-md rounded-[2.5rem] border border-border shadow-2xl overflow-hidden relative z-10 animate-scaleIn flex flex-col mb-20">
            <div className="bg-accent px-8 py-6 text-white shrink-0">
              <div className="flex items-center justify-between mb-4">
                <div className="flex items-center space-x-2 bg-white/20 px-4 py-2 rounded-full border border-white/10">
                  <FilePlus2 size={14} className="fill-white" />
                  <span className="text-[10px] font-black uppercase tracking-widest">Inclusão Manual</span>
                </div>
                <button onClick={() => setIsManualEntryOpen(false)} className="p-2 bg-white/10 rounded-xl active:scale-90"><X size={20} /></button>
              </div>
              <h3 className="text-2xl font-black uppercase tracking-tighter italic leading-none">Novo Registro</h3>
              <p className="text-[10px] font-black text-white/60 uppercase tracking-widest mt-1">Preencha os dados do ativo encontrado</p>
            </div>

            <div className="flex-1 p-8 space-y-6 pb-[40vh]">
               <div className="space-y-4">
                  <div>
                    <label className="text-[8px] font-black text-ink-muted uppercase tracking-[0.2em] mb-2 block">Etiqueta</label>
                    <div className="relative">
                      <input 
                        type="text" 
                        value={manualAsset.etiqueta || ''} 
                        onChange={(e) => setManualAsset(prev => ({...prev, etiqueta: e.target.value.toUpperCase()}))}
                        className="w-full bg-accent-soft border border-accent/10 rounded-xl px-4 py-3 pr-12 text-ink font-black font-mono text-lg outline-none focus:border-accent"
                      />
                      <button 
                        onClick={() => handleVoiceTyping('etiqueta')}
                        className={`absolute right-2 top-1/2 -translate-y-1/2 p-2 rounded-lg transition-all ${isListening === 'etiqueta' ? 'bg-danger text-white animate-pulse' : 'bg-surface text-accent shadow-sm'}`}
                      >
                        <Mic size={18} />
                      </button>
                    </div>
                  </div>
                  <div>
                    <label className="text-[8px] font-black text-ink-muted uppercase tracking-[0.2em] mb-2 block">Descrição do Ativo</label>
                    <div className="relative">
                      <textarea 
                        rows={3}
                        value={manualAsset.descricaodoativo || ''} 
                        onChange={(e) => setManualAsset(prev => ({...prev, descricaodoativo: e.target.value.toUpperCase()}))}
                        className="w-full bg-accent-soft border border-accent/10 rounded-xl px-4 py-3 pr-12 text-ink font-bold text-xs outline-none focus:border-accent uppercase"
                        placeholder="DESCREVA O BEM..."
                      />
                      <button 
                        onClick={() => handleVoiceTyping('descricaodoativo')}
                        className={`absolute right-2 top-2 p-2 rounded-lg transition-all ${isListening === 'descricaodoativo' ? 'bg-danger text-white animate-pulse' : 'bg-surface text-accent shadow-sm'}`}
                      >
                        <Mic size={18} />
                      </button>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <label className="text-[8px] font-black text-ink-muted uppercase tracking-[0.2em] mb-2 block">Nº de Série</label>
                      <div className="relative">
                        <input 
                          type="text" 
                          value={manualAsset.serial || ''} 
                          onChange={(e) => setManualAsset(prev => ({...prev, serial: e.target.value.toUpperCase()}))}
                          className="w-full bg-accent-soft border border-accent/10 rounded-xl px-4 py-3 pr-12 text-ink font-bold text-xs outline-none focus:border-accent"
                        />
                        <button 
                          onClick={() => handleVoiceTyping('serial')}
                          className={`absolute right-2 top-1/2 -translate-y-1/2 p-2 rounded-lg transition-all ${isListening === 'serial' ? 'bg-danger text-white animate-pulse' : 'bg-surface text-accent shadow-sm'}`}
                        >
                          <Mic size={18} />
                        </button>
                      </div>
                    </div>
                    <div>
                      <label className="text-[8px] font-black text-ink-muted uppercase tracking-[0.2em] mb-2 block">Quantidade</label>
                      <input 
                        type="number" 
                        value={manualAsset.qt || 1} 
                        onChange={(e) => setManualAsset(prev => ({...prev, qt: Number(e.target.value) || 1}))}
                        className="w-full bg-accent-soft border border-accent/10 rounded-xl px-4 py-3 text-ink font-bold text-xs outline-none focus:border-accent"
                      />
                    </div>
                  </div>
                  {manualSerialConflicts.length > 0 && (
                    <div className="p-4 bg-red-50 border border-red-200 rounded-2xl animate-fadeIn">
                      <div className="flex items-center gap-2 mb-1">
                        <AlertTriangle size={12} className="text-red-600 shrink-0" />
                        <span className="text-[9px] font-black text-red-700 uppercase tracking-widest">Serial duplicado na base</span>
                      </div>
                      <p className="text-[10px] font-bold text-red-600 leading-snug break-words">
                        {manualSerialConflicts.slice(0, 3).map(a =>
                          `${formatEtiqueta(a.etiqueta)}${a.filial ? ` · ${a.filial}` : ''}`
                        ).join(' | ')}
                        {manualSerialConflicts.length > 3 && ` +${manualSerialConflicts.length - 3}`}
                      </p>
                      <p className="text-[9px] text-red-500 font-bold uppercase mt-1">
                        Corrija o serial ou confira o registro existente antes de salvar.
                      </p>
                    </div>
                  )}
                  <div className="p-4 bg-accent-soft border border-accent/10 rounded-2xl space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[8px] font-black text-ink-muted uppercase tracking-widest">Unidade Operacional:</span>
                      <span className="text-[9px] font-black text-accent uppercase">{manualAsset.filial}</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-[8px] font-black text-ink-muted uppercase tracking-widest">Local:</span>
                      <div className="flex items-center space-x-2">
                        <span className="text-[9px] font-black text-accent uppercase">{manualAsset.endereco}</span>
                        <button 
                          onClick={handleReverseGeocoding}
                          disabled={isGeocoding}
                          className="p-1.5 bg-accent/10 text-accent rounded-lg border border-accent/10 active:scale-90 transition-all disabled:opacity-50"
                          title="Capturar endereço via GPS"
                        >
                          {isGeocoding ? <Loader2 size={12} className="animate-spin" /> : <MapPin size={12} />}
                        </button>
                      </div>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-[8px] font-black text-ink-muted uppercase tracking-widest">Status:</span>
                      <span className="text-[8px] font-black text-accent uppercase text-right leading-tight">NOVO ITEM (MANUAL)</span>
                    </div>
                  </div>
                  {manualAsset._copiadoDe && (
                    <div className="p-4 bg-blue-50 border border-blue-200 rounded-2xl">
                      <p className="text-[9px] font-black text-blue-700 uppercase tracking-widest">
                        Dados copiados de {manualAsset._copiadoDe}
                      </p>
                      <p className="text-[9px] font-bold text-blue-600 leading-snug mt-1">
                        {manualAsset._copiadoDeEtiqueta ? `Plaqueta ${manualAsset._copiadoDeEtiqueta}. ` : ''}
                        O registo de origem não foi alterado. Confira descrição, série e quantidade antes de salvar.
                      </p>
                      {manualAsset.rad_recno && (
                        <p className="text-[8px] font-bold text-blue-500 uppercase tracking-wider mt-1">
                          Registro adotado {String(manualAsset.rad_recno)} · sub {String(manualAsset.subreg || '0001')}
                          {manualAsset._copiadoDeRegistro ? ` · origem ${manualAsset._copiadoDeRegistro}` : ''}
                        </p>
                      )}
                    </div>
                  )}
               </div>
            </div>

            <div className="p-8 bg-surface border-t border-accent/10 shrink-0 sticky bottom-0">
               <button 
                 onClick={saveManualEntry}
                 disabled={manualSerialConflicts.length > 0 || isSavingManualEntry}
                 className="w-full bg-accent text-white py-5 rounded-2xl text-xs font-black uppercase tracking-widest shadow-xl active:scale-95 transition-all shadow-accent/20 disabled:opacity-40 disabled:cursor-not-allowed"
               >
                 {manualSerialConflicts.length > 0
                   ? 'Serial duplicado — corrija para salvar'
                   : isSavingManualEntry
                     ? 'A gravar...'
                     : 'Salvar e Conferir'}
               </button>
            </div>
          </div>
        </div>,
        document.body
      )}

          {/* Modal de Contingência GPS Removido v24.50 */}


    </div>
  );
};

export default Inventory;
