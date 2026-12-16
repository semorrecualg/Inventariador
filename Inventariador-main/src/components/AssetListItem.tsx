
import React, { useMemo } from 'react';
import { Asset, TagInventario } from '../types';
import { resolvePersistedTag, getTagMetadata } from '../services/tagService';
import { formatMonthYearBR, formatEtiqueta, formatDateBR, formatCurrency } from '../utils/formatUtils';
import { valorDeAquisicao } from '../utils/valorAquisicao';
import { assetGpsPair } from '../utils/assetGps';
import { isConferido } from '../utils/conferencia';
import { syncBadgeState, syncPendingInfo } from '../utils/syncBadge';
import { syncFailureInfo } from '../utils/syncFalha';
import { MENSAGEM_ESPERA_SESSAO, pareceFaltaDeSessao } from '../utils/sessaoNuvem';
import { useSyncStore } from '../stores/syncStore';
import { 
  Camera, 
  Check, 
  QrCode,
  AlertTriangle,
  AlertCircle,
  ExternalLink,
  ArrowDown,
  MapPin
} from 'lucide-react';

interface AssetListItemProps {
  asset: Asset;
  selectedLocation?: string | null;
  selectedUnit?: string | null;
  onSelect?: (asset: Asset) => void;
  onMakeDecision?: (id: string, decision: 'YES' | 'NO') => void;
  hasLocalPhoto?: boolean;
  extraAction?: React.ReactNode;
  onShowQr?: (asset: Asset) => void;
  /** Aba CONFERIDOS: mostra as coordenadas lidas ou já registadas no ativo. */
  mostrarGps?: boolean;
  /** Aba CONFERIDOS: botão de câmara para acrescentar foto ao ativo. */
  onAddPhoto?: (asset: Asset) => void;
}

/** Campo da base do cartão: rótulo pequeno em cima e o valor numa linha. */
const CardField: React.FC<{ label: string; value?: string | number | null }> = ({ label, value }) => {
  const texto = String(value ?? '').trim();
  return (
    <div className="min-w-0">
      <div className="truncate text-[8px] font-bold uppercase tracking-wider text-ink-muted">{label}</div>
      <div className="line-clamp-2 break-words text-[10px] font-bold leading-tight text-ink" title={texto || undefined}>
        {texto || '—'}
      </div>
    </div>
  );
};

const formatReadingTime = (isoStr?: string) => {
  if (!isoStr) return '';
  const date = new Date(isoStr);
  return date.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
};

export const AssetListItem: React.FC<AssetListItemProps> = ({ 
  asset, 
  selectedLocation, 
    selectedUnit, 
  onSelect, 
  onMakeDecision,
  hasLocalPhoto,
  extraAction,
  onShowQr,
  mostrarGps,
  onAddPhoto
}) => {
  const statusUpper = String(asset.status || '').toUpperCase();
  
  const isBaixado = useMemo(() => {
    return statusUpper.includes('BAIXA') || !!asset.databaixa;
  }, [statusUpper, asset.databaixa]);

  const visualStatus = useMemo(() => {
    return resolvePersistedTag(
      asset, 
      selectedLocation || asset._localMaster || asset.endereco || "", 
      selectedUnit || asset._unitid || null
    );
  }, [asset, selectedLocation, selectedUnit]);

  const meta = getTagMetadata(visualStatus);
  const StatusIcon = meta.icon;
  const conferido = isConferido(asset);
  // Par lido no campo (`latitude`/`longitude`) ou já registado na nuvem
  // (`gps_lat`/`gps_lng`): a mesma leitura válida da ponte `assetGpsPair`.
  const pontoGps = mostrarGps ? assetGpsPair(asset) : null;

  const fullDescription = [
    asset.qt || '1',
    asset.descricaodoativo || 'SEM DESCRIÇÃO',
    asset.serial ? `S/N: ${asset.serial}` : 'S/N',
    asset.dataaqusic ? formatMonthYearBR(asset.dataaqusic) : '',
  ].filter(Boolean).join('; ');

  const handleConfirm = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (onMakeDecision) {
      if (navigator.vibrate) navigator.vibrate(10);
      onMakeDecision(String(asset.id), 'YES');
    }
  };

  // Selo do cartão (ver utils/syncBadge): base vinda da nuvem não é "conferência".
  const seloSync = syncBadgeState(asset);
  // «Pendente Nuvem» sozinho não diz o motivo nem se é de agora ou da semana passada.
  const pendencia = syncPendingInfo(asset);
  // A nuvem recusou este registo: o aviso é vermelho e diz o motivo da recusa,
  // em vez do âmbar genérico de «por enviar» (ver utils/syncFalha).
  const falha = syncFailureInfo(asset);
  // SEM SESSÃO NÃO HÁ RECUSA: o envio nem chegou a correr como utilizador. O
  // registo continua pendente e o cartão diz que espera a entrada — o motivo de
  // falta de sessão (inclusive o carimbo de ciclos anteriores) lê-se assim, não
  // como «Falha de envio». Sem sessão no aparelho, todos os pendentes esperam.
  const sessaoAusente = useSyncStore((estado) => estado.sessaoNuvemAusente);
  // BASE LOCAL: nada sai do aparelho. Um carimbo de recusa antiga continua
  // guardado, mas não é uma falha de agora — o cartão diz que fica por subir.
  const baseLocal = useSyncStore((estado) => estado.baseLocal);
  const falhaDeSessao = Boolean(falha && pareceFaltaDeSessao(falha.motivo));
  const esperaDeSessao =
    Boolean(pendencia) && !baseLocal && (falhaDeSessao || (!falha && sessaoAusente));
  const idadeDaEspera = falha?.idade ?? pendencia?.idade ?? null;

  const isAdopted = visualStatus === TagInventario.ADOTADO || visualStatus === TagInventario.RE_ADOTADO;
  const isAdotadoExterno = visualStatus === TagInventario.ADOTADO_EXTERNO;

  return (
    <div 
      className={`mb-2.5 p-3.5 pl-4 bg-surface rounded-2xl border border-border relative overflow-hidden transition-all active:scale-[0.99] shadow-[0_2px_8px_rgba(0,0,0,0.04)] ${asset.subreg ? 'ml-5' : ''} ${isAdotadoExterno ? 'ring-2 ring-amber-400 shadow-lg' : ''}`} 
      onClick={() => onSelect?.(asset)}
    >
      {/* Faixa lateral permanente com a cor da TAG de auditoria */}
      <div className={`absolute left-0 top-0 bottom-0 w-1.5 ${meta.color.bg}`} />

      <div>
        <div className="min-w-0">
          {/* Topo: badge/TAG à esquerda, ações rápidas (QR) à direita */}
          <div className="flex items-start justify-between gap-2 mb-1.5">
            <div className="flex items-center gap-2 min-w-0">
              <div className="bg-bg-main border border-border px-1.5 py-0.5 rounded-[4px] shrink-0">
                <span className="text-[9px] font-extrabold text-ink-muted uppercase tracking-wider">ETIQUETA</span>
              </div>
              {(asset._photoUrl || hasLocalPhoto) && (
                <Camera size={12} className="text-accent shrink-0" />
              )}
              <h3 className="min-w-0 truncate text-base font-extrabold text-ink font-mono tracking-tight">
                {formatEtiqueta(asset.etiqueta)}
              </h3>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {/* TAG DE AUDITORIA — Regra de Ouro da conferência física */}
              <div className={`flex items-center gap-1 px-2 py-1 rounded-full border shadow-sm ${meta.color.badge}`}>
                <StatusIcon size={11} />
                <span className={`text-[9px] font-black uppercase tracking-wide ${meta.color.text}`}>
                  {meta.label}
                </span>
              </div>
              {onAddPhoto && (
                <button
                  onClick={(e) => { e.stopPropagation(); onAddPhoto(asset); }}
                  aria-label={`Adicionar foto ao ativo ${formatEtiqueta(asset.etiqueta)}`}
                  title="Adicionar foto"
                  className="w-8 h-8 flex items-center justify-center bg-bg-main border border-border text-slate-400 rounded-lg shadow-sm active:scale-90 hover:text-accent hover:border-accent/40 transition-colors"
                  id={`photo-btn-${asset.id}`}
                >
                  <Camera size={14} />
                </button>
              )}
              {onShowQr && (
                <button
                  onClick={(e) => { e.stopPropagation(); onShowQr(asset); }}
                  aria-label={`Ver QR Code do ativo ${formatEtiqueta(asset.etiqueta)}`}
                  className="w-8 h-8 flex items-center justify-center bg-bg-main border border-border text-slate-400 rounded-lg shadow-sm active:scale-90 hover:text-blue-600 hover:border-blue-200 transition-colors"
                  id={`qr-btn-${asset.id}`}
                >
                  <QrCode size={14} />
                </button>
              )}
              {extraAction}
            </div>
          </div>

          {isBaixado && (
            <div className="mb-2 flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-danger/10 border border-danger/30">
              <AlertCircle size={12} className="text-danger shrink-0" />
              <span className="text-[9px] font-black uppercase tracking-wide text-danger leading-tight">
                Baixado na base mestre — status permanente
              </span>
            </div>
          )}

          {isAdotadoExterno && (
            <div className="mb-2 flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-slate-950 border border-amber-400">
              <ExternalLink size={12} className="text-amber-300 shrink-0" />
              <span className="text-[9px] font-black uppercase tracking-wide text-amber-300 leading-tight">
                Adotado externo — registro de outra empresa
              </span>
            </div>
          )}
          
          {/* TÍTULO E CONFIRMAÇÃO NA MESMA LINHA: o texto ocupa o espaço que
              resta e o botão fica à direita, como no cartão de campo. */}
          <div className="mb-2 flex items-start justify-between gap-2">
            <p className="min-w-0 flex-1 text-sm font-extrabold text-ink uppercase leading-snug line-clamp-2">
              {fullDescription}
            </p>
            {onMakeDecision && !conferido && (
              <button
                onClick={handleConfirm}
                aria-label={`Confirmar ativo ${formatEtiqueta(asset.etiqueta)} no inventário`}
                title="Confirmar este ativo no inventário"
                className="shrink-0 px-2.5 py-2.5 rounded-xl bg-accent text-white flex items-center justify-center gap-1 shadow-md shadow-accent/25 active:scale-[0.98] hover:bg-accent/90 transition-all"
              >
                <Check size={14} strokeWidth={3.5} />
                <span className="text-[9px] font-black uppercase tracking-wider leading-none">Confirmar</span>
              </button>
            )}
          </div>
          
          {isAdopted && (
            <div className="mb-2 bg-accent/10 border border-accent/30 rounded-xl p-2.5 space-y-2 animate-fadeIn shadow-sm">
              <div className="flex items-center justify-between border-b border-accent/20 pb-1.5 mb-1.5">
                <span className="text-[9px] font-black text-accent uppercase tracking-[0.2em]">Situação: Adoção</span>
                <MapPin size={10} className="text-accent" />
              </div>
              
              <div className="flex items-start">
                <div className="w-5 h-5 rounded-lg bg-border flex items-center justify-center mr-2 shrink-0">
                  <MapPin size={10} className="text-ink-muted" />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-[7px] font-bold text-ink-muted uppercase tracking-widest leading-none mb-0.5">Origem (Base)</p>
                  <p className="text-[10px] font-black text-ink uppercase leading-tight truncate">
                    {asset.endereco || 'NÃO INFORMADO'}
                  </p>
                </div>
              </div>

              <div className="flex items-center justify-center -my-1 h-3">
                <ArrowDown size={10} className="text-accent animate-bounce" />
              </div>

              <div className="flex items-start">
                <div className="w-5 h-5 rounded-lg bg-accent flex items-center justify-center mr-2 shrink-0 shadow-lg shadow-accent/20">
                  <MapPin size={10} className="text-white" />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-[7px] font-bold text-accent uppercase tracking-widest leading-none mb-0.5">Encontrado (Inventário)</p>
                  <p className="text-[10px] font-black text-accent uppercase leading-tight truncate">
                    {asset._localMaster || selectedLocation || 'LOCAL ATUAL'}
                  </p>
                </div>
              </div>
            </div>
          )}

          <div className="flex items-center flex-wrap gap-x-3 gap-y-1">
            {/* Só o trabalho do auditor tem selo: ativo da base que veio da
                nuvem e nunca foi conferido fica sem nada (ver utils/syncBadge). */}
            {pontoGps && (
              <span
                data-testid="gps-coordenadas"
                title="Coordenadas GPS lidas ou registadas no ativo"
                className="text-[9px] font-bold tracking-tight px-1.5 py-0.5 rounded-md flex items-center gap-1 border text-ink-muted bg-bg-main border-border font-mono"
              >
                <MapPin size={9} />
                GPS {pontoGps.lat.toFixed(6)}, {pontoGps.lng.toFixed(6)}
              </span>
            )}
            {seloSync === 'sincronizado' && (
              <span className="text-[9px] font-bold text-success uppercase tracking-tight bg-success/10 border border-success/25 px-1.5 py-0.5 rounded-md flex items-center gap-1">
                <span className="w-1 h-1 bg-success rounded-full"></span>
                Sincronizado
              </span>
            )}
            {/* `pendencia` só existe quando o selo está pendente: uma condição, não duas.
                Com recusa da nuvem o cartão mostra a falha, não o motivo genérico. */}
            {esperaDeSessao && (
              <span
                data-testid="badge-espera-sessao"
                className="max-w-full text-[9px] font-bold text-accent uppercase tracking-tight bg-accent/10 border border-accent/25 px-1.5 py-0.5 rounded-md flex flex-wrap items-center gap-1"
              >
                <span className="w-1 h-1 shrink-0 bg-accent rounded-full" />
                {MENSAGEM_ESPERA_SESSAO.split(' — ')[0]}
                <span className="min-w-0 break-words text-accent/80 normal-case tracking-normal font-semibold">
                  · entre com e-mail e senha{idadeDaEspera ? ` · ${idadeDaEspera}` : ''}
                </span>
              </span>
            )}
            {baseLocal && (falha || pendencia) && (
              <span
                data-testid="badge-base-local"
                className="max-w-full text-[9px] font-bold text-warning uppercase tracking-tight bg-warning/10 border border-warning/30 px-1.5 py-0.5 rounded-md flex flex-wrap items-center gap-1"
              >
                <span className="w-1 h-1 shrink-0 bg-warning rounded-full" />
                Por subir
                <span className="min-w-0 break-words text-warning/80 normal-case tracking-normal font-semibold">
                  · BASE LOCAL — a nuvem não é consultada
                </span>
              </span>
            )}
            {falha && !esperaDeSessao && !baseLocal && (
              <span className="max-w-full text-[9px] font-bold text-danger uppercase tracking-tight bg-danger/10 border border-danger/30 px-1.5 py-0.5 rounded-md flex flex-wrap items-center gap-1 animate-pulse">
                <AlertTriangle size={10} className="shrink-0" />
                Falha de envio
                <span className="min-w-0 break-words text-danger/80 normal-case tracking-normal font-semibold">
                  · {falha.motivo}
                  {falha.idade ? ` · ${falha.idade}` : ''}
                </span>
              </span>
            )}
            {pendencia && !falha && !esperaDeSessao && !baseLocal && (
              <span className="max-w-full text-[9px] font-bold text-warning uppercase tracking-tight bg-warning/10 border border-warning/25 px-1.5 py-0.5 rounded-md flex flex-wrap items-center gap-1 animate-pulse">
                <span className="w-1 h-1 shrink-0 bg-warning rounded-full animate-ping"></span>
                Pendente Nuvem
                <span className="min-w-0 break-words text-warning/80 normal-case tracking-normal font-semibold">
                  · {pendencia.motivo}
                  {pendencia.idade ? ` · ${pendencia.idade}` : ''}
                </span>
              </span>
            )}
            {/* REGISTRO e SUBREG são complementares: o segundo identifica o
                sub-registro do mesmo registro e lê-se indentado, como um nível
                abaixo dele. */}
            {asset.registro && (
              <span className="text-[10px] font-bold text-ink-muted uppercase tracking-tight">
                REG: {asset.registro}
              </span>
            )}
            {asset._dataLeitura && !isAdopted && (
              <span className="text-[10px] font-bold text-ink-muted uppercase tracking-tight">
                {formatReadingTime(asset._dataLeitura)}
              </span>
            )}
            {asset._is_divergent_baixa && (
              <div className="flex items-center space-x-1 text-red-600 animate-pulse">
                <AlertTriangle size={12} />
                <span className="text-[9px] font-black uppercase">Divergência Crítica</span>
              </div>
            )}
          </div>
        </div>

        {/* BASE DO CARTÃO: estado de envio e os campos do bem — SUBREG,
            FORNECEDOR, AQUISIÇÃO e VALOR, como no cartão de campo. */}
        <div className="mt-2.5 flex items-center gap-2 border-t border-border pt-2.5">
          <div
            aria-hidden="true"
            className={`w-8 h-8 shrink-0 rounded-lg border flex items-center justify-center ${seloSync === 'sincronizado' ? 'bg-success/10 border-success/30 text-success' : 'bg-bg-main border-border text-ink-muted'}`}
          >
            {seloSync === 'sincronizado'
              ? <Check size={14} strokeWidth={3} />
              : <ArrowDown size={14} strokeWidth={2.5} />}
          </div>
          <div className="grid min-w-0 flex-1 grid-cols-4 gap-1.5">
            <CardField label="SUBREG." value={asset.subreg} />
            <CardField label="FORNECEDOR" value={asset.nomefornecedor} />
            <CardField label="AQUISIÇÃO" value={asset.dataaqusic ? formatDateBR(asset.dataaqusic) : ''} />
            <CardField label="VALOR" value={formatCurrency(valorDeAquisicao(asset))} />
          </div>
        </div>
      </div>
    </div>
  );
};
