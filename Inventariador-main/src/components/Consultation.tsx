
import React, { useState, useMemo, useRef } from 'react';
import { Asset, ScannerMode, ScanFeedbackMode, SearchFilters } from '../types';
import { matchesConsultationFilters } from '../utils/consultationFilters';
import Scanner from './Scanner';
import { AssetListItem } from './AssetListItem';
import { extractEtiquetaFromQrData, QR_FIELD_ORDER } from '../utils/qrUtils';
import { canonicalKey } from '../utils/normalize';
import { formatDateBR, formatCurrency, parseAssetDate } from '../utils/formatUtils';
import { valorDeAquisicao } from '../utils/valorAquisicao';
import { 
  Search, 
  AlertCircle,
  Barcode,
  Filter,
  X,
  FileText,
  Camera,
  ArrowUp,
  ArrowLeft
} from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { Virtuoso, VirtuosoHandle } from 'react-virtuoso';
import { carregarAtivosDaBaseLocal } from '../services/consultationLocalSource';
import { useLeituraLocal } from '../hooks/useLeituraLocal';
import { LEITURA_PREENCHEU_CAMPO } from '../utils/scanOutcome';

interface ConsultationProps {
  assets: Asset[];
  tenantid?: string;
  filial?: string;
  onBack: () => void;
  onSelectAsset: (asset: Asset) => void;
  qrCodeFields: string[];
  scannerMode: ScannerMode;
  onUpdateScannerMode: (mode: ScannerMode) => void;
  scanFeedbackMode: ScanFeedbackMode;
  isReturnMode?: boolean;
  onReturnToInventory?: (etiqueta: string) => void;
  filters: SearchFilters;
  onUpdateFilters: (filters: SearchFilters) => void;
  committedFilters: SearchFilters | null;
  onUpdateCommittedFilters: (filters: SearchFilters | null) => void;
}

const NumericKeypad = ({ 
  value, 
  label, 
  onInput, 
  onDelete, 
  onClose, 
  onSearch 
}: { 
  value: string, 
  label: string, 
  onInput: (val: string) => void, 
  onDelete: () => void, 
  onClose: () => void, 
  onSearch: () => void 
}) => {
  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'C', '0', '⌫'];
  
  return (
    <div className="bg-surface border-t border-border p-4 pb-8 flex flex-col animate-slideUp z-[100] shadow-[0_-20px_50px_rgba(0,0,0,0.15)] rounded-t-[2.5rem]">
      {/* Keypad Header - Context for the user */}
      <div className="flex flex-col items-center mb-4 px-2">
        <div className="w-12 h-1.5 bg-border rounded-full mb-4" />
        <div className="w-full flex items-center justify-between mb-1">
          <span className="text-[10px] font-black text-accent uppercase tracking-[0.2em]">{label}</span>
          <button onClick={onClose} className="p-2 text-slate-400 hover:text-ink-muted">
            <X size={18} />
          </button>
        </div>
        <div className="w-full bg-bg-main border border-border rounded-2xl py-3 px-4 flex items-center justify-center min-h-[56px] shadow-inner">
          <span className="text-2xl font-mono font-bold text-ink tracking-wider">
            {value || <span className="text-slate-300">---</span>}
          </span>
        </div>
      </div>

      <div className="grid grid-cols-3 gap-3">
        {keys.map((key) => (
          <button
            key={key}
            onClick={() => {
              if (key === '⌫') onDelete();
              else if (key === 'C') onClose();
              else onInput(key);
            }}
            className={`h-14 rounded-2xl flex items-center justify-center text-xl font-bold transition-all active:scale-90 ${
              key === 'C' ? 'bg-accent-soft text-slate-400' : 
              key === '⌫' ? 'bg-accent-soft text-slate-400' : 
              'bg-surface border border-border text-ink shadow-sm'
            }`}
          >
            {key === 'C' ? <X size={20} /> : key}
          </button>
        ))}
        <button 
          onClick={onSearch}
          className="col-span-3 h-14 bg-accent text-white rounded-2xl flex items-center justify-center text-sm font-bold uppercase tracking-[0.2em] shadow-lg active:scale-95 transition-all mt-1 border-b-4 border-black/20"
        >
          <Search size={18} className="mr-3" strokeWidth={3} /> Confirmar Busca
        </button>
      </div>
    </div>
  );
};

const Consultation: React.FC<ConsultationProps> = ({ 
  assets, 
  tenantid,
  filial,
  onBack, 
  onSelectAsset, 
  scannerMode, 
  onUpdateScannerMode, 
  scanFeedbackMode,
  isReturnMode = false,
  onReturnToInventory,
  filters,
  onUpdateFilters,
  committedFilters,
  onUpdateCommittedFilters,
  qrCodeFields
}) => {
  // Dexie fallback: consulta direta no IndexedDB quando o array da prop
  // estiver vazio. Ponto único de leitura da base local: sem ele a linha crua
  // do Dexie chegava aqui sem o alias `conta_contabil` e a lista de contas a
  // escolher no filtro ficava vazia com `contacontabil` preenchido.
  // O prazo e o aviso vivem em `useLeituraLocal`: a lista não fica presa.
  const leituraDaBase = useLeituraLocal<Asset[]>(
    assets.length === 0 && tenantid && filial ? `${tenantid}|${filial}` : '',
    () => carregarAtivosDaBaseLocal(String(tenantid), String(filial)),
    'a consulta de ativos na base local'
  );
  const dexieAssets = leituraDaBase.dados ?? [];
  const isDexieLoading = leituraDaBase.isLoading;

  const sourceAssets = dexieAssets.length > 0 ? dexieAssets : assets;
  const [isQrModalOpen, setIsQrModalOpen] = useState(false);
  const [selectedAssetForQr, setSelectedAssetForQr] = useState<Asset | null>(null);
  const [activeField, setActiveField] = useState<keyof SearchFilters | null>(null);
  const [showScrollTop, setShowScrollTop] = useState(false);
  const virtuosoRef = useRef<VirtuosoHandle>(null);
  
  if (isReturnMode && onReturnToInventory) {
    // console.log("Retorno de inventário habilitado");
  }

  const qrCodeData = useMemo(() => {
    if (!selectedAssetForQr) return '';
    const lines: string[] = [];
    
    // Filtra os campos selecionados que existem no ativo e os ordena conforme a regra oficial
    const activeFields = QR_FIELD_ORDER.filter(field => {
      const v = field === 'VLRAQUISIC'
        ? valorDeAquisicao(selectedAssetForQr) || undefined
        : (selectedAssetForQr as unknown as Record<string, unknown>)[canonicalKey(field)];
      return qrCodeFields.includes(field) && v !== undefined && v !== null && v !== '';
    });

    activeFields.forEach(field => {
      let value = field === 'VLRAQUISIC'
        ? String(valorDeAquisicao(selectedAssetForQr))
        : String((selectedAssetForQr as unknown as Record<string, unknown>)[canonicalKey(field)] ?? '');
      
      if (field === 'DATAAQUISIC' || field === 'DATABAIXA') value = formatDateBR(value);
      if (field === 'VLRAQUISIC') value = formatCurrency(value);
      
      lines.push(value);
    });
    return lines.join('\n');
  }, [selectedAssetForQr, qrCodeFields]);
  const [showNumericKeypad, setShowNumericKeypad] = useState(false);
  const [isScannerOpen, setIsScannerOpen] = useState(false);
  const [isFilterOpen, setIsFilterOpen] = useState(true);
  
  // Selection list state
  const [selectionModal, setSelectionModal] = useState<{ field: 'conta_contabil' | 'CENTRODECUSTO' | null, searchTerm: string }>({ field: null, searchTerm: '' });

  const uniqueValues = useMemo(() => {
    const contabilidade = new Set<string>();
    const custos = new Set<string>();
    
    sourceAssets.forEach(asset => {
      const conta = asset.conta_contabil;
      if (conta) contabilidade.add(String(conta).trim());
      if (asset.centrodecusto) custos.add(String(asset.centrodecusto).trim());
    });
    
    return {
      conta_contabil: Array.from(contabilidade).sort(),
      CENTRODECUSTO: Array.from(custos).sort()
    };
  }, [sourceAssets]);

  const filteredSelectionValues = useMemo(() => {
    if (!selectionModal.field) return [];
    const values = uniqueValues[selectionModal.field];
    if (!selectionModal.searchTerm) return values;
    const term = selectionModal.searchTerm.toUpperCase();
    return values.filter(v => v.toUpperCase().includes(term));
  }, [selectionModal, uniqueValues]);

  const filteredAssets = useMemo(() => {
    if (!committedFilters) return [];
    
    return sourceAssets.filter(asset => {
      // Filtros textuais: chaves UPPER do contrato × chaves canônicas do ativo
      if (!matchesConsultationFilters(asset, committedFilters)) return false;

      // Date range filter
      const assetDate = parseAssetDate(asset.dataaqusic);
      if (!assetDate) {
        // If asset has no date but user is filtering by date, it's a mismatch
        return !committedFilters.DATAAQUISIC_START && !committedFilters.DATAAQUISIC_END;
      }

      if (committedFilters.DATAAQUISIC_START) {
        const start = new Date(committedFilters.DATAAQUISIC_START);
        if (!isNaN(start.getTime()) && assetDate < start) return false;
      }

      if (committedFilters.DATAAQUISIC_END) {
        const end = new Date(committedFilters.DATAAQUISIC_END);
        if (!isNaN(end.getTime()) && assetDate > end) return false;
      }

      return true;
    }).sort((a, b) => {
      // Prioridade 1: Divergência Crítica (Regra de Ouro)
      if (a._is_divergent_baixa && !b._is_divergent_baixa) return -1;
      if (!a._is_divergent_baixa && b._is_divergent_baixa) return 1;
      
      // Prioridade 2: Ordem Numérica de Etiqueta
      return String(a.etiqueta || '').localeCompare(String(b.etiqueta || ''), undefined, { numeric: true });
    });
  }, [sourceAssets, committedFilters]);

  const triggerSearch = () => {
    onUpdateCommittedFilters({ ...filters });
    setShowNumericKeypad(false);
    setActiveField(null);
    setIsFilterOpen(false);
  };

  const handleInputChange = (field: keyof SearchFilters, value: string) => {
    onUpdateFilters({ ...filters, [field]: value });
  };

  const isNumericField = (field: keyof SearchFilters) => {
    return ['ETIQUETA', 'CNPJ', 'NOTAFISCAL', 'Sn1_recno', 'Sn3_recno'].includes(field);
  };

  const clearFilters = () => {
    onUpdateFilters({
      ETIQUETA: '',
      DESCRICAODOATIVO: '',
      SERIAL: '',
      CNPJ: '',
      NOMEFORNECEDOR: '',
      NOTAFISCAL: '',
      ENDERECO: '',
      conta_contabil: '',
      CENTRODECUSTO: '',
      DATAAQUISIC_START: '',
      DATAAQUISIC_END: '',
      Sn1_recno: '',
      Sn3_recno: ''
    });
    onUpdateCommittedFilters(null);
  };

  const renderInput = (field: keyof SearchFilters, label: string, icon: React.ReactNode) => {
    const isNumeric = isNumericField(field);
    const isSelectable = field === 'conta_contabil' || field === 'CENTRODECUSTO';
    
    return (
      <div className="space-y-1.5">
        <label className="text-[9px] font-bold text-slate-400 uppercase tracking-widest ml-1">{label}</label>
        <div className="relative group">
          <div className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 group-focus-within:text-accent transition-colors">
            {icon}
          </div>
          <input 
            type="text"
            readOnly={isNumeric || isSelectable}
            value={filters[field] || ''}
            onChange={(e) => !isNumeric && !isSelectable && handleInputChange(field, e.target.value)}
            onClick={() => {
              if (isNumeric) {
                setActiveField(field);
                setShowNumericKeypad(true);
              } else if (isSelectable) {
                setSelectionModal({ field: field as 'conta_contabil' | 'CENTRODECUSTO', searchTerm: '' });
              } else {
                setShowNumericKeypad(false);
                setActiveField(null);
              }
            }}
            onFocus={() => {
              if (isNumeric) {
                setActiveField(field);
                setShowNumericKeypad(true);
              }
            }}
            className={`w-full pl-10 pr-12 py-3 bg-bg-main border border-border rounded-xl outline-none focus:border-accent focus:bg-surface transition-all text-xs font-bold text-ink shadow-inner ${(isNumeric || isSelectable) ? 'cursor-pointer' : ''}`}
            placeholder={isSelectable ? `Selecionar...` : `Buscar...`}
          />
          {field === 'ETIQUETA' && (
            <button 
              onClick={() => setIsScannerOpen(true)}
              className="absolute right-3 top-1/2 -translate-y-1/2 p-3 bg-accent text-white rounded-xl shadow-sm active:scale-95 transition-all"
            >
              <Camera size={20} />
            </button>
          )}
          {filters[field] && field !== 'ETIQUETA' && (
            <button 
              onClick={() => handleInputChange(field, '')}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-300 hover:text-ink-muted"
            >
              <X size={16} />
            </button>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="flex flex-col h-[100dvh] bg-bg-main animate-fadeIn relative overflow-hidden">
      {/* Header Fixo Blindado */}
      <div className="bg-surface border-b border-accent/10 px-6 pt-12 pb-6 sticky top-0 z-50 shrink-0 shadow-sm">
        <div className="flex items-center justify-between mb-4">
          <button 
            onClick={onBack}
            aria-label="Voltar"
            title="Voltar"
            className="p-3 bg-bg-main text-ink rounded-2xl active:scale-90 transition-all border border-border shadow-sm"
          >
            <ArrowLeft size={20} strokeWidth={3} />
          </button>

          <div className="flex items-center space-x-2">
             <button onClick={clearFilters} className="p-3 bg-bg-main text-slate-400 rounded-xl active:scale-95 transition-all text-[9px] font-black uppercase tracking-widest">Reset</button>
             <button onClick={() => setIsFilterOpen(!isFilterOpen)} className={`p-3 rounded-xl border transition-all shadow-sm active:scale-90 ${isFilterOpen ? 'bg-accent text-white' : 'bg-bg-main border-border text-slate-400'}`}>
               {isFilterOpen ? <X size={20} /> : <Filter size={20} />}
             </button>
          </div>
        </div>
      </div>

      <div className="flex-1 flex flex-col min-h-0 overflow-y-auto">
        {/* SEARCH FORM - DYNAMIC PANEL */}
        {isFilterOpen && (
          <div className="p-6 space-y-6 bg-surface border-b border-accent/10 shadow-lg shrink-0">
             <div className="grid grid-cols-1 gap-4">
               {renderInput('ETIQUETA', 'Etiqueta', <Barcode size={16} />)}
               {renderInput('DESCRICAODOATIVO', 'Descrição', <FileText size={16} />)}
             </div>
             <button 
               onClick={triggerSearch}
               className="w-full bg-accent text-white py-4 rounded-2xl font-black uppercase text-xs tracking-widest shadow-xl shadow-accent/20 active:scale-95 transition-all"
             >
               Confirmar Critérios
             </button>
          </div>
        )}

        <div className="flex-1 min-h-0 relative">
          {committedFilters ? (
            filteredAssets.length > 0 ? (
              <Virtuoso
            ref={virtuosoRef}
            style={{ height: '100%' }}
            data={filteredAssets}
            components={{
              Footer: () => <div className="h-32" />
            }}
            atTopStateChange={(isAtTop) => setShowScrollTop(!isAtTop)}
            itemContent={(index, asset) => (
              <div className="px-6 py-2">
                <AssetListItem 
                  asset={asset}
                  onSelect={onSelectAsset}
                  onShowQr={(a) => {
                    setSelectedAssetForQr(a);
                    setIsQrModalOpen(true);
                  }}
                />
              </div>
            )} 
          />
            ) : leituraDaBase.erro ? (
              <div id="consultation-read-error" role="alert" className="flex flex-col items-center justify-center text-center py-16 px-6">
                <div className="w-20 h-20 bg-amber-50 rounded-[2rem] flex items-center justify-center text-amber-500 mb-5 border border-amber-100">
                  <AlertCircle size={40} />
                </div>
                <h3 className="text-sm font-black uppercase tracking-tight text-ink">Falha ao Ler a Base Local</h3>
                <p className="text-[10px] font-bold text-ink-muted uppercase tracking-widest mt-2 max-w-[260px] leading-relaxed">
                  A consulta não respondeu. A base pode ter os ativos — a leitura é que falhou.
                </p>
                <p className="text-[9px] font-mono font-bold text-amber-600 break-words mt-3 max-w-full">
                  {leituraDaBase.erro}
                </p>
                <button
                  id="consultation-read-retry"
                  onClick={leituraDaBase.recarregar}
                  className="mt-4 px-5 py-3 rounded-xl bg-slate-900 text-white font-black uppercase text-[9px] tracking-widest active:scale-95 transition-all"
                >
                  Tentar novamente
                </button>
              </div>
            ) : isDexieLoading ? (
              <div className="flex flex-col px-6 py-8 space-y-4 animate-pulse">
                {[1,2,3,4,5].map((i) => (
                  <div key={i} className="bg-surface rounded-2xl p-5 border border-border shadow-sm flex items-center space-x-4">
                    <div className="w-14 h-14 bg-accent-soft rounded-xl" />
                    <div className="flex-1 space-y-3">
                      <div className="h-4 bg-accent-soft rounded-lg w-3/4" />
                      <div className="h-3 bg-bg-main rounded-lg w-1/2" />
                    </div>
                  </div>
                ))}
                <div className="flex items-center justify-center py-6">
                  <div className="flex items-center space-x-3 text-accent">
                    <div className="w-3 h-3 border-2 border-accent border-t-transparent rounded-full animate-spin" />
                    <span className="text-[10px] font-black uppercase tracking-widest text-accent">Carregando ativos...</span>
                  </div>
                </div>
              </div>
            ) : (
              <div className="flex flex-col items-center justify-center text-center py-20">
                <div className="w-24 h-24 bg-bg-main rounded-[2.5rem] flex items-center justify-center text-slate-200 mb-6 border border-border">
                  <AlertCircle size={48} />
                </div>
                <h3 className="text-lg font-bold text-ink uppercase tracking-tight">Nenhum Registro</h3>
                <p className="text-[11px] font-bold text-slate-400 uppercase tracking-widest mt-2 max-w-[200px]">Não encontramos ativos com os critérios informados.</p>
              </div>
            )
          ) : (
            <div className="flex flex-col items-center justify-center text-center py-20 opacity-40">
              <div className="w-24 h-24 bg-bg-main rounded-[2.5rem] flex items-center justify-center text-slate-200 mb-8 border border-border">
                <Filter size={48} />
              </div>
              <p className="text-[10px] font-bold text-slate-400 uppercase tracking-[0.3em] max-w-[220px] leading-relaxed">Preencha os campos acima para iniciar sua consulta expert</p>
            </div>
          )}

          {/* Scroll to top button */}
          {showScrollTop && (
            <button
              onClick={() => virtuosoRef.current?.scrollToIndex({ index: 0, behavior: 'smooth' })}
              className="absolute bottom-24 right-6 w-12 h-12 bg-accent text-white rounded-full shadow-2xl flex items-center justify-center animate-bounce z-30 border-4 border-white active:scale-90 transition-all"
            >
              <ArrowUp size={24} strokeWidth={3} />
            </button>
          )}
        </div>
      </div>

      <footer className="bg-slate-900 px-6 py-4 text-center border-t border-white/5 shrink-0">
        <p className="text-[10px] font-black text-white/40 uppercase tracking-[0.3em]">GBR KARDEK • MOBILE SOBERANO</p>
      </footer>

      {/* MODALS */}
      {isQrModalOpen && selectedAssetForQr && (
        <div className="fixed inset-0 z-[500] flex items-center justify-center p-8 bg-slate-950/40 backdrop-blur-md animate-fadeIn" onClick={() => setIsQrModalOpen(false)}>
          <div className="bg-surface w-full max-w-sm rounded-[3rem] border border-accent/20 shadow-2xl p-10 flex flex-col items-center text-center" onClick={(e) => e.stopPropagation()}>
            <p className="text-xl font-bold text-ink uppercase tracking-tight font-mono mb-6">{selectedAssetForQr.filial || selectedAssetForQr._unitid}</p>
            <div className="qr-paper p-6 border-2 border-accent rounded-3xl shadow-inner mb-8">
              <QRCodeSVG 
                value={qrCodeData} 
                size={280} 
                level="M"
                includeMargin={true}
              />
            </div>
            <div className="text-center w-full">
              <p className="text-[10px] font-bold text-ink-muted uppercase tracking-[0.3em] mb-3">NÚMERO DO ATIVO</p>
              <p className="bg-accent text-white w-full py-5 rounded-2xl text-3xl font-bold uppercase tracking-tighter font-mono shadow-xl shadow-accent/20">{selectedAssetForQr.etiqueta}</p>
            </div>
            <button onClick={() => setIsQrModalOpen(false)} className="mt-10 w-full py-5 bg-accent-soft text-accent rounded-2xl font-bold uppercase text-[11px] tracking-[0.2em] active:scale-95 transition-all">Fechar</button>
          </div>
        </div>
      )}

      {showNumericKeypad && activeField && (
        <div className="fixed bottom-0 left-0 right-0 z-[600]">
          <NumericKeypad 
            value={filters[activeField] || ''}
            label={
              activeField === 'ETIQUETA' ? 'Etiqueta Patrimonial' :
              activeField === 'CNPJ' ? 'CNPJ do Fornecedor' :
              activeField === 'NOTAFISCAL' ? 'Número da Nota Fiscal' : 'Campo Numérico'
            }
            onInput={(val) => handleInputChange(activeField, (filters[activeField] || '') + val)}
            onDelete={() => handleInputChange(activeField, (filters[activeField] || '').slice(0, -1))}
            onClose={() => setShowNumericKeypad(false)}
            onSearch={triggerSearch}
          />
        </div>
      )}

      {/* SELECTION MODAL */}
      {selectionModal.field && (
        <div className="fixed inset-0 z-[700] flex flex-col bg-slate-950/40 backdrop-blur-md animate-fadeIn">
          <div className="mt-auto bg-surface w-full rounded-t-[3rem] shadow-2xl flex flex-col max-h-[85vh] animate-slideUp">
            <div className="p-8 border-b border-accent/10">
              <div className="flex items-center justify-between mb-6">
                <h3 className="text-xl font-bold text-ink uppercase tracking-tight">
                  {selectionModal.field === 'conta_contabil' ? 'Conta Contábil' : 'Centro de Custo'}
                </h3>
                <button 
                  onClick={() => setSelectionModal({ field: null, searchTerm: '' })}
                  className="p-3 bg-accent-soft rounded-2xl text-accent active:scale-90 transition-all"
                >
                  <X size={20} />
                </button>
              </div>
              
              <div className="relative">
                <Search className="absolute left-4 top-1/2 -translate-y-1/2 text-accent" size={18} />
                <input 
                  type="text"
                  autoFocus
                  value={selectionModal.searchTerm}
                  onChange={(e) => setSelectionModal(prev => ({ ...prev, searchTerm: e.target.value }))}
                  className="w-full pl-12 pr-4 py-4 bg-accent-soft border border-accent/10 rounded-2xl outline-none focus:border-accent focus:bg-surface transition-all text-sm font-bold text-ink"
                  placeholder="Filtrar lista..."
                />
              </div>
            </div>
            
            <div className="flex-1 overflow-y-auto p-6 space-y-2 no-scrollbar">
              {filteredSelectionValues.length > 0 ? (
                filteredSelectionValues.map((val, idx) => (
                  <button
                    key={idx}
                    onClick={() => {
                      handleInputChange(selectionModal.field!, val);
                      setSelectionModal({ field: null, searchTerm: '' });
                    }}
                    className="w-full text-left p-5 rounded-2xl border border-accent/10 hover:border-accent/30 hover:bg-accent-soft transition-all active:scale-[0.98]"
                  >
                    <span className="text-sm font-bold text-ink-muted uppercase tracking-tight">{val}</span>
                  </button>
                ))
              ) : (
                <div className="py-12 text-center">
                  <p className="text-sm font-bold text-ink-muted uppercase tracking-widest">Nenhum valor encontrado</p>
                </div>
              )}
            </div>
            
            <div className="p-8 bg-accent-soft border-t border-accent/10">
              <button 
                onClick={() => setSelectionModal({ field: null, searchTerm: '' })}
                className="w-full py-5 bg-surface border border-accent/10 text-ink rounded-2xl font-bold uppercase text-[11px] tracking-[0.2em] active:scale-95 transition-all shadow-sm"
              >
                Cancelar
              </button>
            </div>
          </div>
        </div>
      )}

      {isScannerOpen && (
        <Scanner 
          mode={scannerMode}
          onModeChange={onUpdateScannerMode}
          onScan={(result) => {
            const extracted = extractEtiquetaFromQrData(result);
            onUpdateFilters({ ...filters, ETIQUETA: extracted });
            setIsScannerOpen(false);
            // O leitor preencheu o filtro e fechou: nada havia para gravar.
            return LEITURA_PREENCHEU_CAMPO;
          }}
          onClose={() => setIsScannerOpen(false)}
          scanFeedbackMode={scanFeedbackMode}
        />
      )}
    </div>
  );
};

export default Consultation;
