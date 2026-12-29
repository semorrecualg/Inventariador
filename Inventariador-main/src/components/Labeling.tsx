
import React, { useState, useMemo, useCallback } from 'react';
import { Asset, TagInventario, ScannerMode, ScanFeedbackMode } from '../types';
import Scanner from './Scanner';
import { extractEtiquetaFromQrData } from '../utils/qrUtils';
import { formatEtiqueta, formatMonthYearBR } from '../utils/formatUtils';
import { Virtuoso } from 'react-virtuoso';
import { localDb } from '../services/localDbService';
import { useLeituraLocal } from '../hooks/useLeituraLocal';
import { isConferido, marcarConferido } from '../utils/conferencia';
import { LEITURA_PREENCHEU_CAMPO } from '../utils/scanOutcome';

import { 
  Check,
  Filter,
  ListChecks,
  Square,
  CheckSquare,
  Camera,
  ArrowLeft,
} from 'lucide-react';

interface LabelingProps {
  assets: Asset[];
  selectedUnit?: string;
  onBack: () => void;
  onUpdateAsset: (asset: Asset) => void;
  onBulkUpdateAssets: (ids: string[], updates?: Partial<Asset>) => void;
  onSelectAsset: (asset: Asset) => void;
  uniqueCentrosDeCusto: string[];
  scannerMode: ScannerMode;
  onUpdateScannerMode: (mode: ScannerMode) => void;
  scanFeedbackMode: ScanFeedbackMode;
}

const normalizeText = (value: unknown): string =>
  String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');

/** Item sem plaqueta: `etiqueta` = "ETIQUETAR" em qualquer caixa/espaço. */
const needsLabel = (asset: Asset): boolean => normalizeText(asset.etiqueta) === 'ETIQUETAR';

const Labeling: React.FC<LabelingProps> = ({ assets: initialAssets, selectedUnit, onBack, onUpdateAsset, onSelectAsset, scannerMode, onUpdateScannerMode, scanFeedbackMode }) => {
  const leituraDaBase = useLeituraLocal<Asset[]>(
    `${selectedUnit ?? ''}|${initialAssets.length}`,
    () => localDb.assets.getLabelingAssets(selectedUnit),
    'a leitura dos itens com etiqueta'
  );
  const dbAssets = useMemo(() => leituraDaBase.dados ?? [], [leituraDaBase.dados]);
  const [activeTab, setActiveTab] = useState<'pending' | 'checked'>('pending');
  const [isFilterOpen, setIsFilterOpen] = useState(true);
  const [isScannerOpen, setIsScannerOpen] = useState(false);


  
  // Lote
  const [isBatchMode, setIsBatchMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  const [advDesc, setAdvDesc] = useState('');

  // GBR v25: Carregamento Direto via SQLite (Regra de Negócio Estrita).
  // O hook dá prazo à leitura e transforma uma base que não responde em aviso
  // com «Tentar novamente» — nunca numa lista vazia em silêncio.

  const assetsToLabel = useMemo(() => {
    // A query lê o banco; o estado vivo da aplicação tem prioridade por id para
    // que uma plaqueta recém-gravada (ex.: "009120") não continue aparecendo
    // como "ETIQUETAR" caso a leitura do banco aconteça antes do flush.
    const liveById = new Map(initialAssets.map(a => [String(a.id), a]));
    const source = dbAssets.length > 0
      ? dbAssets.map(a => liveById.get(String(a.id)) ?? a)
      : initialAssets;
    const seen = new Set<string>();
    return source.filter(a => {
      if (!needsLabel(a)) return false;
      const key = String(a.id ?? a.etiqueta);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }, [dbAssets, initialAssets]);

  const filteredAssets = useMemo(() => {
    let base = [...assetsToLabel];
    if (activeTab === 'checked') base = base.filter(a => isConferido(a));
    else base = base.filter(a => !isConferido(a));

    if (advDesc) {
       const term = normalizeText(advDesc);
       base = base.filter(a => 
         normalizeText(a.descricaodoativo).includes(term) || 
         normalizeText(a.serial).includes(term) ||
         normalizeText(a.etiqueta).includes(term) ||
         normalizeText(a.notafiscal).includes(term) ||
         normalizeText(a.registro).includes(term)
       );
    }

    // GBR v25: Ordenação Absoluta por CENTRODECUSTO ASC (Query UI fallback)
    return base.sort((a, b) => 
      String(a.centrodecusto || '').localeCompare(String(b.centrodecusto || ''), undefined, { numeric: true })
    );
  }, [assetsToLabel, activeTab, advDesc]);

  const toggleSelect = useCallback((id: string) => {
    setSelectedIds(prev => {
      const newSet = new Set(prev);
      if (newSet.has(id)) newSet.delete(id);
      else newSet.add(id);
      return newSet;
    });
  }, []);

  const getColors = (tag: string) => {
    switch (tag) {
      case TagInventario.ETIQUETADO: 
        return { bg: 'bg-violet-50', border: 'border-violet-200', text: 'text-violet-700', badge: 'bg-violet-400', hex: '#a78bfa' };
      case TagInventario.FALTA_ETIQUETAR: 
        return { bg: 'bg-amber-50', border: 'border-amber-200', text: 'text-amber-700', badge: 'bg-amber-400', hex: '#fbbf24' };
      default:
        return { bg: 'bg-surface', border: 'border-border', text: 'text-ink', badge: 'bg-slate-400', hex: '#94a3b8' };
    }
  };

  return (
    <div className="flex flex-col h-[100dvh] bg-bg-main animate-fadeIn overflow-hidden">
      {/* Header Fixo Blindado */}
      <div className="bg-surface border-b border-border px-6 pt-12 pb-6 sticky top-0 z-50 shrink-0">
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
            <span className="text-[9px] font-black uppercase tracking-widest text-ink-muted bg-accent-soft border border-border px-2.5 py-1 rounded-full">
              {assetsToLabel.length} itens
            </span>
            <button onClick={() => setIsFilterOpen(!isFilterOpen)} className={`p-3 rounded-xl border transition-all shadow-sm active:scale-95 ${isFilterOpen ? 'bg-accent text-white' : 'bg-bg-main border-border text-slate-400'}`}>
              <Filter size={20} />
            </button>
            <button onClick={() => { setIsBatchMode(!isBatchMode); setSelectedIds(new Set()); }} className={`p-3 rounded-xl border transition-all shadow-sm active:scale-95 ${isBatchMode ? 'bg-amber-400 text-white shadow-lg' : 'bg-bg-main border-border text-slate-400'}`}>
              <ListChecks size={20} />
            </button>
          </div>
        </div>

        <div className="flex space-x-2">
          <button onClick={() => setActiveTab('pending')} className={`flex-1 py-3 rounded-xl text-[10px] font-black uppercase tracking-widest border transition-all ${activeTab === 'pending' ? 'bg-slate-900 text-white border-slate-900 shadow-lg' : 'bg-bg-main text-slate-400 border-border'}`}>Pendentes</button>
          <button onClick={() => setActiveTab('checked')} className={`flex-1 py-3 rounded-xl text-[10px] font-black uppercase tracking-widest border transition-all ${activeTab === 'checked' ? 'bg-indigo-500 text-white border-indigo-500 shadow-lg' : 'bg-bg-main text-slate-400 border-border'}`}>Concluídos</button>
        </div>
      </div>

      <div className="flex-1 flex flex-col min-h-0 overflow-y-auto bg-bg-main relative">
        {isFilterOpen && (
          <div className="p-6 bg-surface border-b border-border shadow-sm shrink-0">
            <div className="space-y-4">
               <div>
                 <label className="text-[8px] font-black text-slate-400 uppercase tracking-[0.2em] mb-2 block">Critério de Busca</label>
                 <div className="relative">
                   <input 
                     type="text" 
                     value={advDesc} 
                     onChange={(e) => setAdvDesc(e.target.value)} 
                     placeholder="PESQUISAR..." 
                     className="w-full bg-bg-main border border-border p-4 rounded-2xl text-[11px] font-bold uppercase text-ink outline-none focus:border-accent" 
                   />
                   <button 
                     onClick={() => setIsScannerOpen(true)}
                     className="absolute right-2 top-1/2 -translate-y-1/2 p-3 bg-accent text-white rounded-xl shadow-lg"
                   >
                     <Camera size={18} />
                   </button>
                 </div>
               </div>
            </div>
          </div>
        )}

        {leituraDaBase.erro && (
          <div id="labeling-read-error" role="alert" className="mx-4 mt-4 p-4 rounded-2xl bg-amber-50 border border-amber-200 flex items-start space-x-3">
            <div className="flex-1">
              <p className="text-[10px] font-black uppercase tracking-widest text-amber-700">Falha ao Ler a Base Local</p>
              <p className="text-[9px] font-bold text-amber-600 uppercase leading-snug mt-1 break-words">{leituraDaBase.erro}</p>
            </div>
            <button
              onClick={leituraDaBase.recarregar}
              className="shrink-0 px-3 py-2 rounded-xl bg-slate-900 text-white text-[8px] font-black uppercase tracking-widest active:scale-95 transition-all"
            >
              Tentar novamente
            </button>
          </div>
        )}

        <div className="flex-1 min-h-0 relative">
          <Virtuoso
            style={{ height: '100%' }}
            data={filteredAssets}
            components={{
              Footer: () => <div className="h-32" />
            }}
            itemContent={(index, asset) => {
              const isSelected = selectedIds.has(String(asset.id));
              const fullDescription = [asset.qt || '1', asset.descricaodoativo || 'SEM DESCRIÇÃO', asset.serial || 'S/N', formatMonthYearBR(asset.dataaqusic), asset.nomefornecedor || 'FORNECEDOR N/I'].join('; ');

              const conferido = isConferido(asset);
              // Esta lista é, por definição, de itens sem plaqueta: a tag exibida
              // reflete o estado real do emplaquetamento, não o valor persistido.
              const tagDisplay = conferido ? TagInventario.ETIQUETADO : TagInventario.FALTA_ETIQUETAR;
              const colors = getColors(tagDisplay);

              const statusUpper = String(asset.status || '').toUpperCase();
              const isBaixado = statusUpper.includes('BAIXA') || !!asset.databaixa;

              return (
                <div className="px-6 py-2">
                  <div 
                    onClick={() => isBatchMode ? toggleSelect(String(asset.id)) : onSelectAsset(asset)} 
                    className={`p-6 border-l-4 rounded-[2.5rem] relative overflow-hidden transition-all active:scale-[0.98] shadow-sm modern-card ${isBaixado ? 'bg-red-50 border-red-200' : colors.bg + ' ' + colors.border} ${isSelected ? 'ring-2 ring-amber-500' : ''}`}
                    style={{ borderLeftColor: isBaixado ? '#dc2626' : colors.hex }}
                  >
                    <div className={`absolute top-0 left-0 px-5 py-2 rounded-br-2xl text-[9px] font-bold uppercase ${isBaixado ? 'bg-red-600' : colors.badge} text-white shadow-md z-10 flex items-center space-x-2`}>
                      {isBatchMode ? (
                        isSelected ? <CheckSquare size={12} /> : <Square size={12} className="text-white/50" />
                      ) : null}
                      <span className="tracking-widest">{asset.registro || '---'} / {asset.subreg || '---'} | {isBaixado ? 'BAIXADO | ' : ''}{tagDisplay}</span>
                    </div>
                    
                    <div className="pt-8 flex flex-col space-y-3">
                      <div className="flex items-center space-x-2">
                        <span className="text-[9px] font-bold text-slate-400 uppercase tracking-widest">Etiqueta:</span>
                        <span className="text-xl font-bold font-mono tracking-tighter text-ink">{formatEtiqueta(asset.etiqueta) || 'SEM ETIQUETA'}</span>
                        {asset._photoUrl && (
                          <div className="bg-amber-100 p-1 rounded-lg animate-pulse">
                            <Camera size={12} className="text-amber-600" />
                          </div>
                        )}
                      </div>
                      <p className="text-[11px] font-bold text-ink-muted uppercase leading-relaxed tracking-tight line-clamp-3 italic">{fullDescription}</p>
                      
                      {asset._camposAlterados && asset._camposAlterados.length > 0 && (
                        <div className="mt-4 pt-4 border-t border-border space-y-2">
                          <p className="text-[9px] font-bold text-slate-400 uppercase tracking-widest">Auditoria DE/PARA:</p>
                          {asset._camposAlterados.map((field: string) => (
                            <div key={field} className="flex flex-col bg-bg-main p-2 rounded-xl border border-border">
                              <div className="flex items-center justify-between">
                                <span className="text-[8px] font-bold text-slate-400 uppercase">{String(field)}</span>
                                <span className="text-[10px] font-bold text-emerald-600 uppercase">PARA: {String(asset[field] || '---')}</span>
                              </div>
                              {asset._valoresOriginais?.[field] !== undefined && (
                                <span className="text-[9px] text-red-500 font-bold uppercase italic mt-1">DE: {String(asset._valoresOriginais[field] || '---')}</span>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    {!conferido && !isBatchMode && (
                      <button onClick={(e) => { 
                        e.stopPropagation(); 
                        onUpdateAsset({
                          ...asset,
                          ...marcarConferido(),
                          TAG_INVENTARIO: TagInventario.ETIQUETADO,
                          _plaquetado: true
                        });
                      }} className="absolute bottom-6 right-6 w-14 h-14 bg-accent text-white rounded-2xl flex items-center justify-center shadow-xl shadow-accent/20 active:scale-90 transition-all">
                        <Check size={32} strokeWidth={3} />
                      </button>
                    )}
                  </div>
                </div>
              );
            }}
          />
        </div>
      </div>

      <footer className="bg-slate-900 px-6 py-4 text-center border-t border-white/5 shrink-0">
        <p className="text-[10px] font-black text-white/40 uppercase tracking-[0.3em]">GBR KARDEK • MOBILE SOBERANO</p>
      </footer>

      {/* REMOVIDO BARRA INFERIOR PARA EVITAR SCROLL */}
      {isScannerOpen && (
        <Scanner 
          mode={scannerMode}
          onModeChange={onUpdateScannerMode}
          onScan={(result) => {
            const extracted = extractEtiquetaFromQrData(result);
            setAdvDesc(extracted);
            setIsScannerOpen(false);
            // O leitor preencheu a descrição e fechou: nada havia para gravar.
            return LEITURA_PREENCHEU_CAMPO;
          }}
          onClose={() => setIsScannerOpen(false)}
          scanFeedbackMode={scanFeedbackMode}
        />
      )}
    </div>
  );
};

export default Labeling;
