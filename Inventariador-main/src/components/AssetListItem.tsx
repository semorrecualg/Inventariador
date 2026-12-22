
import React, { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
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
  MapPin,
  RefreshCw,
  Loader2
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
  /** Tenta enviar este ativo agora; devolve o que aconteceu para o cartão mostrar. */
  onEnviarAgora?: (asset: Asset) => Promise<{ sincronizado: boolean; mensagem: string }>;
}

/**
 * Campo da base do cartão: rótulo pequeno em cima e o valor numa só linha.
 * Os cinco campos partilham uma linha; o valor corta com «…» e o `title` mostra
 * o texto completo ao toque longo.
 */
const CardField: React.FC<{ label: string; value?: string | number | null; grow?: boolean }> = ({ label, value, grow }) => {
  const texto = String(value ?? '').trim();
  return (
    <div className={grow ? 'min-w-0 flex-1' : 'min-w-0 shrink-0'}>
      <div className="truncate text-[7px] font-bold uppercase tracking-wide text-ink-muted">{label}</div>
      <div
        className={`text-[9px] font-bold leading-tight text-ink ${grow ? 'truncate' : 'whitespace-nowrap'}`}
        title={texto || undefined}
      >
        {texto || '—'}
      </div>
    </div>
  );
};

type EstadoEnvio = {
  testId?: string;
  tom: 'success' | 'accent' | 'warning' | 'danger';
  rotulo: string;
  detalhe?: string;
  pulso: boolean;
};

/** Cor do selo de estado de envio (a mesma família usada no resto do cartão). */
const TOM_SELO: Record<EstadoEnvio['tom'], { caixa: string; ponto: string; texto: string }> = {
  success: { caixa: 'bg-success/10 border-success/25 text-success', ponto: 'bg-success', texto: 'text-success' },
  accent: { caixa: 'bg-accent/10 border-accent/25 text-accent', ponto: 'bg-accent', texto: 'text-accent' },
  warning: { caixa: 'bg-warning/10 border-warning/25 text-warning', ponto: 'bg-warning', texto: 'text-warning' },
  danger: { caixa: 'bg-danger/10 border-danger/30 text-danger', ponto: 'bg-danger', texto: 'text-danger' },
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
  onAddPhoto,
  onEnviarAgora
}) => {
  const [detalheEnvioAberto, setDetalheEnvioAberto] = useState(false);
  const [aEnviarAgora, setAEnviarAgora] = useState(false);
  const [resultadoEnvio, setResultadoEnvio] = useState<{ sincronizado: boolean; mensagem: string } | null>(null);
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
  const precisaoGps = Number((asset as unknown as Record<string, unknown>)._gps_accuracy);
  const temPrecisaoGps = Number.isFinite(precisaoGps) && precisaoGps > 0;
  const pinoManual =
    String((asset as unknown as Record<string, unknown>)._gps_source ?? '').trim().toLowerCase() === 'manual';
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

  // UM selo só, com linha própria a seguir ao topo: motivo e idade não cabem
  // ao lado da TAG nos 390 px do aparelho e cortavam com «…». A TAG fica
  // encostada à ETIQUETA (sem vazio) e o selo lê-se inteiro na linha de baixo.
  const estadoEnvio: EstadoEnvio | null = esperaDeSessao
    ? {
        testId: 'badge-espera-sessao',
        tom: 'accent',
        rotulo: MENSAGEM_ESPERA_SESSAO.split(' — ')[0],
        detalhe: `entre com e-mail e senha${idadeDaEspera ? ` · ${idadeDaEspera}` : ''}`,
        pulso: false
      }
    : baseLocal && (falha || pendencia)
      ? {
          testId: 'badge-base-local',
          tom: 'warning',
          rotulo: 'Por subir',
          detalhe: 'BASE LOCAL — a nuvem não é consultada',
          pulso: false
        }
      : falha
        ? {
            tom: 'danger',
            rotulo: 'Falha de envio',
            detalhe: `${falha.motivo}${falha.idade ? ` · ${falha.idade}` : ''}`,
            pulso: true
          }
        : pendencia
          ? {
              tom: 'warning',
              rotulo: 'Pendente Nuvem',
              detalhe: `${pendencia.motivo}${pendencia.idade ? ` · ${pendencia.idade}` : ''}`,
              pulso: true
            }
          : seloSync === 'sincronizado'
            ? { tom: 'success', rotulo: 'Sincronizado', pulso: false }
            : null;

  const isAdopted = visualStatus === TagInventario.ADOTADO || visualStatus === TagInventario.RE_ADOTADO;
  const isAdotadoExterno = visualStatus === TagInventario.ADOTADO_EXTERNO;

  const abrirDetalheEnvio = (e: React.MouseEvent) => {
    e.stopPropagation();
    setResultadoEnvio(null);
    setDetalheEnvioAberto(true);
  };

  const tentarEnviarAgora = async () => {
    if (!onEnviarAgora || aEnviarAgora) return;
    setAEnviarAgora(true);
    setResultadoEnvio(null);
    try {
      setResultadoEnvio(await onEnviarAgora(asset));
    } catch (erro) {
      setResultadoEnvio({
        sincronizado: false,
        mensagem: erro instanceof Error ? erro.message : 'O envio falhou.'
      });
    } finally {
      setAEnviarAgora(false);
    }
  };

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
          <div className="mb-1.5 flex flex-wrap items-center gap-x-1.5 gap-y-1">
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

            {/* TAG DE AUDITORIA — Regra de Ouro da conferência física. Fica
                logo a seguir à etiqueta, sem `ml-auto`: nada de vazio no topo. */}
            <div className={`flex shrink-0 items-center gap-1 rounded-full border px-1.5 py-1 shadow-sm ${meta.color.badge}`}>
              <StatusIcon size={10} />
              <span className={`text-[8px] font-black uppercase tracking-wide ${meta.color.text}`}>
                {meta.label}
              </span>
            </div>
            {(onAddPhoto || onShowQr || extraAction) && (
              <div className="ml-auto flex items-center gap-1.5">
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
            )}
          </div>

          {/* ESTADO DE ENVIO — a linha inteira do cartão, para o motivo e a
              idade se lerem completos em vez de cortarem com «…». É um botão:
              o toque abre o motivo completo e o «tentar enviar agora». */}
          {estadoEnvio && (
            <button
              type="button"
              data-testid={estadoEnvio.testId}
              onClick={abrirDetalheEnvio}
              aria-label={`Estado de envio: ${estadoEnvio.rotulo}${estadoEnvio.detalhe ? ` — ${estadoEnvio.detalhe}` : ''}. Toque para ver o detalhe.`}
              title={[estadoEnvio.rotulo, estadoEnvio.detalhe].filter(Boolean).join(' · ')}
              className={`mb-1.5 flex w-full items-start gap-1.5 rounded-lg border px-2 py-1 text-left leading-tight active:scale-[0.99] ${TOM_SELO[estadoEnvio.tom].caixa} ${estadoEnvio.pulso ? 'animate-pulse' : ''}`}
            >
              <span className={`mt-[3px] h-1.5 w-1.5 shrink-0 rounded-full ${TOM_SELO[estadoEnvio.tom].ponto}`} />
              <span className="min-w-0 break-words text-[9px] font-bold uppercase tracking-tight">
                {estadoEnvio.rotulo}
                {estadoEnvio.detalhe && (
                  <span className="ml-1 font-semibold normal-case tracking-normal opacity-80">
                    {estadoEnvio.detalhe}
                  </span>
                )}
              </span>
            </button>
          )}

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
          
          {/* TÍTULO À ESQUERDA, CONFIRMAR À DIREITA: o botão é grande (duas
              linhas de texto de altura) e fica no canto direito, como no cartão
              de campo. */}
          <div className="mb-2 flex items-stretch gap-2">
            <p className="min-w-0 flex-1 self-center text-sm font-extrabold text-ink uppercase leading-snug line-clamp-2">
              {fullDescription}
            </p>
            {onMakeDecision && !conferido && (
              <button
                onClick={handleConfirm}
                aria-label={`Confirmar ativo ${formatEtiqueta(asset.etiqueta)} no inventário`}
                title="Confirmar este ativo no inventário"
                className="shrink-0 w-28 min-h-[62px] px-2 rounded-xl bg-accent text-white flex items-center justify-center gap-1.5 shadow-md shadow-accent/25 active:scale-[0.98] hover:bg-accent/90 transition-all"
              >
                <Check size={16} strokeWidth={3.5} />
                <span className="text-[10px] font-black uppercase tracking-wider leading-none">Confirmar</span>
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
            {pinoManual && (
              <span
                title="Posição ajustada à mão no mapa de satélite"
                className="text-[9px] font-bold uppercase tracking-tight px-1.5 py-0.5 rounded-md flex items-center gap-1 border text-accent bg-accent-soft border-accent/30"
              >
                <MapPin size={9} />
                Pino manual
              </span>
            )}
            {/* Conferido sem ponto: o auditor tem de ver que este ativo ficou
                fora do GPS, senão assume que a posição foi gravada. */}
            {conferido && !assetGpsPair(asset) && !pinoManual && (
              <span
                data-testid="gps-ausente"
                title="Este ativo foi conferido sem posição: a leitura de GPS não alcançou o mínimo. Confira de novo perto de uma janela ou marque o pino no satélite."
                className="text-[9px] font-black uppercase tracking-tight px-1.5 py-0.5 rounded-md flex items-center gap-1 border text-danger bg-danger/10 border-danger/30"
              >
                <MapPin size={9} />
                Sem GPS
              </span>
            )}
            {temPrecisaoGps && (
              <span
                className={`text-[9px] font-bold uppercase tracking-tight px-1.5 py-0.5 rounded-md flex items-center gap-1 border ${
                  precisaoGps > 50
                    ? 'text-warning bg-warning/10 border-warning/30'
                    : 'text-ink-muted bg-bg-main border-border'
                }`}
              >
                <MapPin size={9} />
                GPS ±{Math.round(precisaoGps)} m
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

        {/* BASE DO CARTÃO: estado de envio e os cinco campos do bem — REG,
            SUBREG, FORNECEDOR, AQUISIÇÃO e VALOR — numa só linha, por esta ordem. */}
        <div className="mt-2.5 flex items-center gap-2 border-t border-border pt-2.5">
          <div
            aria-hidden="true"
            className={`w-7 h-7 shrink-0 rounded-lg border flex items-center justify-center ${seloSync === 'sincronizado' ? 'bg-success/10 border-success/30 text-success' : 'bg-bg-main border-border text-ink-muted'}`}
          >
            {seloSync === 'sincronizado'
              ? <Check size={13} strokeWidth={3} />
              : <ArrowDown size={13} strokeWidth={2.5} />}
          </div>
          <div className="flex min-w-0 flex-1 items-start justify-between gap-1.5">
            <CardField label="REG." value={asset.registro} />
            <CardField label="SUBREG." value={asset.subreg} />
            <CardField label="FORNECEDOR" value={asset.nomefornecedor} grow />
            <CardField label="AQUISIÇÃO" value={asset.dataaqusic ? formatDateBR(asset.dataaqusic) : ''} />
            <CardField label="VALOR" value={formatCurrency(valorDeAquisicao(asset))} />
          </div>
        </div>

      </div>

      {detalheEnvioAberto && estadoEnvio && createPortal(
        <div
          className="fixed inset-0 z-[10001] flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-sm animate-fadeIn"
          onClick={(e) => { e.stopPropagation(); setDetalheEnvioAberto(false); }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`Estado de envio do ativo ${formatEtiqueta(asset.etiqueta)}`}
            className="w-full max-w-sm rounded-2xl border border-border bg-surface p-4 text-ink shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <p className="text-[10px] font-black uppercase tracking-widest text-ink-muted">Estado de envio</p>
            <p className={`mt-0.5 text-sm font-extrabold uppercase ${TOM_SELO[estadoEnvio.tom].texto}`}>
              {estadoEnvio.rotulo}
            </p>
            <p className="mt-2 break-words text-[12px] font-semibold leading-snug text-ink">
              {estadoEnvio.detalhe || 'Este ativo já está igual à Base Oficial.'}
            </p>
            {resultadoEnvio && (
              <p
                data-testid="resultado-envio-agora"
                role="status"
                className={`mt-3 break-words rounded-lg border px-2 py-1.5 text-[11px] font-bold leading-snug ${resultadoEnvio.sincronizado ? 'border-success/30 bg-success/10 text-success' : 'border-danger/30 bg-danger/10 text-danger'}`}
              >
                {resultadoEnvio.mensagem}
              </p>
            )}
            <div className="mt-4 flex flex-col gap-2">
              {onEnviarAgora && estadoEnvio.tom !== 'success' && (
                <button
                  type="button"
                  onClick={tentarEnviarAgora}
                  disabled={aEnviarAgora}
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-accent px-3 py-3 text-[11px] font-black uppercase tracking-widest text-white shadow-md shadow-accent/25 transition-all active:scale-[0.98] disabled:opacity-60"
                >
                  {aEnviarAgora ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
                  {aEnviarAgora ? 'A enviar…' : 'Tentar enviar agora'}
                </button>
              )}
              <button
                type="button"
                onClick={() => setDetalheEnvioAberto(false)}
                className="w-full rounded-xl border border-border bg-bg-main px-3 py-2.5 text-[11px] font-black uppercase tracking-widest text-ink-muted active:scale-[0.98]"
              >
                Fechar
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
};
