// src/components/ScanDiagnosticsPanel.tsx
// A1b — painel do diagnóstico de leitura no Gestor de Base.
//
// Lê o ring que o Scanner alimenta (`recentScanAttempts`), agrega por motivo e
// deixa o SRE limpar. O painel não guarda cópia própria do histórico: se o ring
// é limpo (por aqui ou pelo arranque de uma sessão de inventário, A2), o painel
// mostra o mesmo vazio.
import React, { useCallback, useState } from 'react';
import { Activity, Check, Copy, FileText, RefreshCw, Trash2 } from 'lucide-react';
import {
  boxGeometryText,
  boxReadCounts,
  cameraRescanCount,
  cameraRestartCount,
  cameraStopCounts,
  confirmationLatencyMedian,
  confirmationLatencySamples,
  confirmationPhaseMedian,
  confirmationPhaseSamples,
  CONFIRMATION_PHASES,
  manualCameraRetryCount,
  NO_REGION_REARM_DELAY_MS,
  noRegionRearmCount,
  noRegionRearmResolvedCount,
  readLatencyMedian,
  readLatencySamples,
  readingSaveCounts,
  recentScanAttempts,
  resetScanDiagnostics,
  saveLatencyMedian,
  saveLatencySamples,
  startToFirstReadMedian,
  startToFirstReadSamples
} from '../utils/scanDiagnostics';
import { thermalBudgetMedian, thermalBudgetSamples } from '../utils/thermalBudget';
import {
  formatBoxReadLine,
  formatCameraCycleLine,
  formatCameraStartLine,
  formatConfirmationLatency,
  formatConfirmationPhase,
  formatReadLatency,
  formatReadingSaveCounts,
  formatSaveLatency,
  formatScanDiagnosticsReport,
  formatStartToFirstRead,
  formatThermalBudget,
  summarizeScanAttempts,
  VOTES_UNAVAILABLE_LINE
} from '../utils/scanDiagnosticsReport';
import {
  buildScanDiagnosticsExport,
  copyScanDiagnosticsToClipboard
} from '../utils/scanDiagnosticsExport';
import { exportarDiario } from '../utils/diarioDeBordo';
import {
  formatMlKitDiagnostic,
  isMlKitReaderEnabled,
  setMlKitReaderEnabled
} from '../utils/mlkitScanner';

/**
 * O que o painel mostra do ring: agregado das tentativas, o par de rearmes do
 * A9b e as recuperações do arranque (retomadas do A9 e toques manuais).
 */
const lerDiagnostico = () => ({
  report: summarizeScanAttempts(recentScanAttempts()),
  rearms: noRegionRearmCount(),
  resolvidos: noRegionRearmResolvedCount(),
  retomadas: cameraRescanCount(),
  manuais: manualCameraRetryCount(),
  cicloCamara: formatCameraCycleLine(cameraStopCounts(), cameraRestartCount()),
  latencia: formatReadLatency(readLatencySamples(), readLatencyMedian()),
  arranque: formatStartToFirstRead(startToFirstReadSamples(), startToFirstReadMedian()),
  gravacoes: formatReadingSaveCounts(readingSaveCounts().saved, readingSaveCounts().refused),
  tempoGravacao: formatSaveLatency(saveLatencySamples(), saveLatencyMedian()),
  notaVotos: VOTES_UNAVAILABLE_LINE,
  caixa: formatBoxReadLine(boxReadCounts()),
  geometria: boxGeometryText(),
  confirmacao: formatConfirmationLatency(confirmationLatencySamples(), confirmationLatencyMedian()),
  fases: CONFIRMATION_PHASES.map(phase =>
    formatConfirmationPhase(phase, confirmationPhaseSamples(phase), confirmationPhaseMedian(phase))
  ),
  termico: formatThermalBudget(thermalBudgetSamples(), thermalBudgetMedian()),
  mlkit: formatMlKitDiagnostic()
});

export const ScanDiagnosticsPanel: React.FC = () => {
  const [state, setState] = useState(lerDiagnostico);
  // Captura 4 — o texto exportado só existe depois do clique, e `copied` diz a
  // verdade: `null` enquanto não se tentou, `false` quando o navegador recusou.
  const [exportText, setExportText] = useState<string | null>(null);
  const [copied, setCopied] = useState<boolean | null>(null);
  // Diário de Bordo — o texto sai da tabela local no momento do clique.
  const [diaryText, setDiaryText] = useState<string | null>(null);
  const [diaryCopied, setDiaryCopied] = useState<boolean | null>(null);
  // Fase 8 — o leitor nativo ML Kit é o leitor por omissão no Android. Este
  // botão guarda a recusa e devolve o leitor antigo. Vale no próximo leitor
  // que abrir.
  const [nativo, setNativo] = useState<boolean>(() => isMlKitReaderEnabled());

  const alternarNativo = useCallback(() => {
    setNativo(anterior => {
      const seguinte = !anterior;
      setMlKitReaderEnabled(seguinte);
      return seguinte;
    });
  }, []);

  // O Scanner corre noutro ecrã: sem um botão, o painel só veria o histórico do
  // momento em que o Gestor abriu.
  const refresh = useCallback(() => {
    setState(lerDiagnostico());
  }, []);

  const clear = useCallback(() => {
    // Um só reset para a sessão inteira: o `resetScanDiagnostics` repõe também o
    // orçamento térmico (captura 7a), como o arranque do inventário. A «Limpar»
    // nunca pode limpar menos do que a entrada na sessão.
    resetScanDiagnostics();
    setState(lerDiagnostico());
    setExportText(null);
    setCopied(null);
  }, []);

  // Lê o ring no momento do clique: um relatório do momento em que o Gestor
  // abriu diria ao suporte o contrário do que o operador está a ver.
  const exportar = useCallback(async () => {
    const text = buildScanDiagnosticsExport();
    setExportText(text);
    setCopied(await copyScanDiagnosticsToClipboard(text));
  }, []);

  // Item 1 da agenda: as falhas do campo saem do aparelho como texto.
  const exportarDia = useCallback(async () => {
    const text = await exportarDiario();
    setDiaryText(text);
    setDiaryCopied(await copyScanDiagnosticsToClipboard(text));
  }, []);

  const { headline, rows } = formatScanDiagnosticsReport(state.report);

  return (
    <div
      id="scan-diagnostics-panel"
      className="p-5 bg-slate-900/40 border border-slate-800/60 rounded-2xl flex flex-col space-y-3"
    >
      <div className="flex items-center space-x-3">
        <div className="p-3 bg-sky-950/40 text-sky-400 rounded-full border border-sky-900/30">
          <Activity className="w-6 h-6" />
        </div>
        <div className="flex-1">
          <h3 className="text-xs font-black uppercase text-slate-200 tracking-wider">Diagnóstico de Leitura (Scanner)</h3>
          <p className="text-[9px] text-ink-muted font-bold uppercase tracking-wide mt-1">
            Últimas 30 tentativas desta sessão, por motivo. Fica no aparelho — nada é enviado.
          </p>
        </div>
      </div>

      <p id="scan-diagnostics-headline" className="text-[10px] font-mono font-black text-sky-300 break-words">
        {headline}
      </p>

      {/* A9b — o limiar de tempo só se afina com números: quantos rearmes a
          sessão já gastou. «Limpar» repõe este contador, como o ring. */}
      <p id="scan-diagnostics-rearms" className="text-[9px] font-mono text-slate-400 break-words">
        Rearmes por falta de recorte: {state.rearms} (resolveram: {state.resolvidos}) · dispara após{' '}
        {Math.round(NO_REGION_REARM_DELAY_MS / 1000)} s sem recorte
      </p>

      {/* Captura 5 — simetria do arranque: além do rearme do A9b contam-se a
          retomada automática do A9 e o toque em «Tentar Novamente». «3
          retomadas, 0 toques» diz que o leitor volta sozinho; «0 retomadas, 3
          toques» diz que só o operador o traz de volta. */}
      <p id="scan-diagnostics-camera" className="text-[9px] font-mono text-slate-400 break-words">
        {formatCameraStartLine(state.retomadas, state.manuais)}
      </p>

      {/* Etapa 6 — uma paragem por janela aberta. A janela deve custar uma
          paragem; duas no mesmo evento denunciam a pausa dupla. */}
      <p id="scan-diagnostics-camera-cycle" className="text-[9px] font-mono text-slate-400 break-words">
        {state.cicloCamara}
      </p>

      {/* Captura 2 — quanto tempo passa entre o primeiro quadro legível-mas-não-
          -lido e a leitura. É o número que separa «demorou» de «não lê». */}
      <p id="scan-diagnostics-latency" className="text-[9px] font-mono text-slate-400 break-words">
        {state.latencia}
      </p>

      {/* Etapa 1 da agenda do leitor — do arranque do leitor à primeira leitura
          entregue. É este número que diz se o operador espera pelo motor ou se
          demora a apontar. */}
      <p id="scan-diagnostics-start" className="text-[9px] font-mono text-slate-400 break-words">
        {state.arranque}
      </p>

      {/* Captura 2b — quanto tempo passa entre a descodificação e a confirmação
          da gravação. É este número que mede o ganho dos índices da v13. */}
      <p id="scan-diagnostics-confirmation" className="text-[9px] font-mono text-slate-400 break-words">
        {state.confirmacao}
      </p>

      {/* Captura 2c — onde o tempo de confirmação é gasto: leitura, gravação,
          auditoria e callback. É este desdobramento que diz o que optimizar. */}
      <div id="scan-diagnostics-confirmation-phases" className="space-y-0.5">
        {state.fases.map((linha, i) => (
          <p
            key={CONFIRMATION_PHASES[i]}
            data-testid="scan-diagnostics-confirmation-phase"
            className="text-[9px] font-mono text-ink-muted break-words"
          >
            {linha}
          </p>
        ))}
      </div>

      {/* Captura 7a — o orçamento térmico: quanto tempo de leitor até aos
          48 °C. É este número que decide o degrau de fps (7b); até haver
          amostras, diz que não há, para ninguém o ler como bloqueio imediato. */}
      <p id="scan-diagnostics-thermal" className="text-[9px] font-mono text-slate-400 break-words">
        {state.termico}
      </p>

      {/* Etapa 1 da agenda do leitor — o desfecho da gravação, que é o que o
          operador sente: a leitura entrou ou a base recusou. */}
      <p id="scan-diagnostics-saves" className="text-[9px] font-mono text-slate-400 break-words">
        {state.gravacoes}
      </p>

      {/* Etapa 4 — quanto tempo a chamada à base leva. Uma recusa lenta explica
          a espera do operador; uma gravação lenta justifica o aviso «a gravar…». */}
      <p id="scan-diagnostics-save-time" className="text-[9px] font-mono text-slate-400 break-words">
        {state.tempoGravacao}
      </p>

      {/* Etapa 2 — a caixa azul deixou de ser uma promessa do ecrã: estes três
          números dizem quantas leituras ela aceitou, quantas ignorou e quantas
          não pôde julgar. A geometria fica ao lado para corrigir sem adivinhar. */}
      <div id="scan-diagnostics-box" className="space-y-0.5">
        <p className="text-[9px] font-mono text-slate-400 break-words">{state.caixa}</p>
        {state.geometria && (
          <p className="text-[9px] font-mono text-ink-muted break-words">{state.geometria}</p>
        )}
      </div>

      {/* Etapa 1 — o número que ainda não existe, dito por palavras: um zero
          seria lido como «nunca acontece». */}
      <div id="scan-diagnostics-not-measured" className="space-y-0.5">
        <p className="text-[9px] font-mono text-ink-muted break-words">{state.notaVotos}</p>
      </div>

      {/* Fase 7 — diagnóstico de câmara do leitor nativo ML Kit (módulo,
          permissão, lanterna e zoom). Fase 8 — o leitor nativo é o leitor por
          omissão no Android; este botão devolve o leitor antigo. */}
      <p id="scan-diagnostics-mlkit" className="text-[9px] font-mono text-slate-400 break-words">
        {state.mlkit}
      </p>
      <button
        id="scan-diagnostics-toggle-mlkit"
        type="button"
        onClick={alternarNativo}
        aria-pressed={nativo}
        className={`px-4 py-2 font-bold text-[10px] uppercase tracking-widest rounded-xl transition-all border ${
          nativo
            ? 'bg-emerald-950/40 hover:bg-emerald-900/40 text-emerald-200 border-emerald-900/40'
            : 'bg-slate-800 hover:bg-slate-700 text-slate-200 border-slate-700/50'
        }`}
      >
        Leitor nativo (ML Kit): {nativo ? 'LIGADO' : 'DESLIGADO'}
      </button>

      {rows.length > 0 && (
        <div className="space-y-1">
          {rows.map(row => (
            <p key={row} data-testid="scan-diagnostics-row" className="text-[9px] font-mono text-slate-300 break-words">
              {row}
            </p>
          ))}
        </div>
      )}

      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={refresh}
          className="flex items-center justify-center space-x-2 px-4 py-3 bg-slate-800 hover:bg-slate-700 text-slate-100 font-bold text-[10px] uppercase tracking-widest rounded-xl transition-all border border-slate-700/50"
        >
          <RefreshCw size={14} />
          <span>ATUALIZAR</span>
        </button>
        <button
          type="button"
          onClick={clear}
          className="flex items-center justify-center space-x-2 px-4 py-3 bg-slate-800 hover:bg-slate-700 text-slate-100 font-bold text-[10px] uppercase tracking-widest rounded-xl transition-all border border-slate-700/50"
        >
          <Trash2 size={14} />
          <span>LIMPAR</span>
        </button>
      </div>

      {/* Captura 4 — o relatório em texto, para o suporte. Copiar pode ser
          recusado (contexto não seguro, WebView antiga): nesse caso o texto
          fica visível para se seleccionar à mão, e o botão diz que não copiou. */}
      <button
        type="button"
        onClick={exportar}
        className="flex items-center justify-center space-x-2 px-4 py-3 bg-sky-950/40 hover:bg-sky-900/40 text-sky-200 font-bold text-[10px] uppercase tracking-widest rounded-xl transition-all border border-sky-900/40"
      >
        {copied === true ? <Check size={14} /> : <Copy size={14} />}
        <span>{copied === true ? 'COPIADO' : copied === false ? 'NÃO COPIÁVEL' : 'COPIAR DIAGNÓSTICO'}</span>
      </button>

      {exportText !== null && (
        <pre
          id="scan-diagnostics-export"
          data-testid="scan-diagnostics-export"
          className="p-3 bg-slate-950/60 border border-slate-800/60 rounded-xl text-[9px] font-mono text-slate-300 whitespace-pre-wrap break-words select-all"
        >
          {exportText}
        </pre>
      )}

      {/* Diário de Bordo — as falhas do campo, numa tabela local própria.
          Mesma regra de cópia: quando o navegador recusa, o texto fica visível. */}
      <button
        type="button"
        onClick={exportarDia}
        className="flex items-center justify-center space-x-2 px-4 py-3 bg-amber-950/40 hover:bg-amber-900/40 text-amber-200 font-bold text-[10px] uppercase tracking-widest rounded-xl transition-all border border-amber-900/40"
      >
        {diaryCopied === true ? <Check size={14} /> : <FileText size={14} />}
        <span>{diaryCopied === true ? 'COPIADO' : diaryCopied === false ? 'NÃO COPIÁVEL' : 'EXPORTAR DIÁRIO'}</span>
      </button>

      {diaryText !== null && (
        <pre
          id="diario-de-bordo-export"
          data-testid="diario-de-bordo-export"
          className="p-3 bg-slate-950/60 border border-slate-800/60 rounded-xl text-[9px] font-mono text-slate-300 whitespace-pre-wrap break-words select-all"
        >
          {diaryText}
        </pre>
      )}
    </div>
  );
};

export default ScanDiagnosticsPanel;
