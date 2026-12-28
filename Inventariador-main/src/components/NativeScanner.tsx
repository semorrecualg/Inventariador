// src/components/NativeScanner.tsx
// Leitor nativo Android com ML Kit (agenda, fases 6 e 7).
//
// O plugin `@capacitor-mlkit/barcode-scanning` desenha a câmara POR TRÁS da
// WebView (`startScan`). O ecrã fica transparente e a app esconde-se com a
// classe `barcode-scanner-active`; a camada do leitor (`.native-scanner-layer`)
// continua visível e mostra a caixa azul, os botões e os avisos.
//
// O leitor web (html5-qrcode + ZXing) continua a existir como recuo. Desde a
// fase 8 este componente é o leitor por omissão no Android; se o arranque
// falhar, o botão «Usar leitor antigo» devolve o controlo ao leitor web.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X, Maximize, Minimize, Camera, RefreshCw, RotateCcw, ShieldCheck, ShieldAlert, AlertTriangle, Flashlight } from 'lucide-react';
import { ScannerMode, ScanFeedbackMode } from '../types';
import { logger } from '../utils/logger';
import { playScanFeedback } from '../utils/scanFeedback';
import { loadScannerZoomFactor, saveScannerZoomFactor } from '../utils/scannerZoomPreference';
import { formatZoomFactor, resolveStartZoom } from '../utils/scannerStartZoom';
import { classifyReadingOutcome, feedbackForOutcome } from '../utils/scanOutcome';
import { MOTIVO_TEXTO_FIXO, motivoDaUltimaLeitura } from '../utils/motivoDaLeitura';
import { normalizeScanLabel } from '../utils/scanLabel';
import { comPrazo, GRAVACAO_MAX_MS, TEXTO_GRAVACAO_LENTA } from '../utils/gravacaoComPrazo';
import {
  beginConfirmationMeasure,
  commitConfirmationMeasure,
  discardConfirmationMeasure,
  markReaderOpened,
  recordBoxRead,
  recordCameraRestart,
  recordCameraStop,
  type CameraStopReason,
  recordReadingRefused,
  recordReadingSaved,
  recordSaveLatency,
  recordStartToFirstRead
} from '../utils/scanDiagnostics';
import {
  boxFromViewport,
  centerOfCorners,
  describeBoxGeometry,
  selectBarcodeInBox
} from '../utils/scanBoxGeometry';
import {
  formatMlKitDiagnostic,
  getMlKitDiagnostic,
  mlkitFormatsFor,
  recordMlKitDiagnostic,
  type MlKitDiagnostic,
  type MlKitModuleState
} from '../utils/mlkitScanner';
import type { ScannerProps } from './scannerTypes';
import type {
  BarcodeFormat,
  BarcodeScannerPlugin,
  LensFacing,
  StartScanOptions
} from '@capacitor-mlkit/barcode-scanning';

/**
 * Os tipos vêm do plugin real (só tipos, sem código): o import do plugin é
 * dinâmico para a app web, o build de browser e os testes não carregarem o
 * módulo nativo. O compilador valida os métodos e eventos contra a versão
 * instalada.
 */
type MlKitPlugin = BarcodeScannerPlugin;

const REPEAT_SCAN_GUARD_MS = 2000;

// Etapa 4 — os dois motivos de «lido, não gravado». A base recusou, ou entregou
// a leitura sem gravar. O cartão diz qual dos dois foi.
const MOTIVO_RECUSA = 'A base não gravou esta leitura. Repita a leitura ou toque em «Repetir gravação».';
const MOTIVO_SEM_GRAVACAO = 'Código lido sem gravação. Toque em «Repetir gravação» ou aponte de novo.';

interface NativeScannerProps extends ScannerProps {
  /** Devolve o controlo ao leitor web (html5-qrcode + ZXing). */
  onFallback?: () => void;
}

const NativeScanner: React.FC<NativeScannerProps> = ({
  mode,
  onScan,
  onClose,
  onModeChange,
  onManualInput,
  isInline = false,
  isPaused = false,
  isCoveredByModal = false,
  children,
  scanFeedbackMode = ScanFeedbackMode.BOTH,
  batterySaver = false,
  torch = 'off',
  onTorchToggle,
  scanContext = '',
  scanConfirmation = null,
  onFallback
}) => {
  const isMounted = useRef(true);
  const pluginRef = useRef<MlKitPlugin | null>(null);
  const listenerRef = useRef<{ remove: () => Promise<void> } | null>(null);
  const currentModeRef = useRef<ScannerMode>(mode);
  const torchRef = useRef<'on' | 'off'>(torch);
  const onScanRef = useRef(onScan);
  const scanContextRef = useRef(scanContext);
  const runningRef = useRef(false);
  const isStartingRef = useRef(false);
  const lastReadRef = useRef<{ text: string; at: number }>({ text: '', at: 0 });
  const isHandlingScanRef = useRef(false);
  const onScanFallbackRef = useRef(onFallback);
  // Etapa 6 — o ciclo da câmara. `permissaoConcedidaRef` evita pedir a
  // permissão outra vez depois de uma janela; `aberturasRef` separa a primeira
  // abertura das reaberturas.
  const permissaoConcedidaRef = useRef(false);
  const aberturasRef = useRef(0);
  // Um `startScan` demora (import, permissão, módulo, câmara). Se a câmara for
  // parada a meio, este número muda e o arranque sabe que já não manda nada.
  const startTokenRef = useRef(0);

  const [torchSupported, setTorchSupported] = useState<boolean | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [zoomLevel, setZoomLevel] = useState(1);
  const [zoomRange, setZoomRange] = useState({ min: 1, max: 1 });
  const [zoomReady, setZoomReady] = useState(false);
  const [showSuccess, setShowSuccess] = useState(false);
  // Etapa 4 — o aviso «a gravar…»: a leitura já foi descodificada e o ecrã não
  // pode ficar mudo enquanto a base grava. Nenhum sinal de sucesso aparece
  // antes de `onScan` terminar.
  const [isSaving, setIsSaving] = useState(false);
  const [isFlashing, setIsFlashing] = useState(false);
  const [isFailureFlashing, setIsFailureFlashing] = useState(false);
  const [scanFailure, setScanFailure] = useState<string | null>(null);
  // A linha de diagnóstico é uma função do estado do módulo: guardada em estado
  // próprio para o ecrã a mostrar de imediato a cada leitura (contador).
  const [diagnosticLine, setDiagnosticLine] = useState<string>(() => formatMlKitDiagnostic());
  const [retainedRead, setRetainedRead] = useState<{ text: string; context: string } | null>(null);
  // Etapa 2 — a caixa azul medida em coordenadas do ecrã. O aviso de «fora da
  // caixa» existe para o operador saber que o leitor viu o código e o recusou,
  // em vez de achar que a câmara não lê.
  const boxRef = useRef<HTMLDivElement | null>(null);
  const [boxMiss, setBoxMiss] = useState(false);
  const boxMissTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Uma leitura que chega com o leitor ocupado não pode desaparecer em
  // silêncio: este aviso curto diz que o código foi recebido e está à espera.
  const [leituraOcupada, setLeituraOcupada] = useState(false);
  const avisoOcupadoRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const retainedForContext = retainedRead && retainedRead.context === scanContext ? retainedRead : null;

  const [isTabHidden, setIsTabHidden] = useState(false);
  const [isInactive, setIsInactive] = useState(false);
  const inactivityTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const isPausedRef = useRef(isPaused);
  const isTabHiddenRef = useRef(isTabHidden);
  const isInactiveRef = useRef(isInactive);
  const resetInactivityTimeoutRef = useRef<() => void>(() => {});
  const stopScannerRef = useRef<() => Promise<void>>(async () => {});
  const startScannerRef = useRef<() => Promise<void>>(async () => {});

  useEffect(() => {
    torchRef.current = torch;
    onScanRef.current = onScan;
    scanContextRef.current = scanContext;
    onScanFallbackRef.current = onFallback;
    isPausedRef.current = isPaused;
    isTabHiddenRef.current = isTabHidden;
    isInactiveRef.current = isInactive;
    resetInactivityTimeoutRef.current = resetInactivityTimeout;
    stopScannerRef.current = stopScanner;
    startScannerRef.current = startScanner;
  });

  const playBeep = useCallback(() => {
    playScanFeedback(scanFeedbackMode, batterySaver);
  }, [scanFeedbackMode, batterySaver]);

  /** Uma só porta: regista o diagnóstico e atualiza a linha visível. */
  const applyDiagnostic = useCallback((patch: Partial<MlKitDiagnostic>) => {
    recordMlKitDiagnostic(patch);
    if (isMounted.current) setDiagnosticLine(formatMlKitDiagnostic());
  }, []);

  const resetInactivityTimeout = useCallback(() => {
    if (inactivityTimeoutRef.current) clearTimeout(inactivityTimeoutRef.current);
    if (isInactive) setIsInactive(false);
    inactivityTimeoutRef.current = setTimeout(() => {
      if (isMounted.current) setIsInactive(true);
    }, batterySaver ? 60000 : 180000);
  }, [batterySaver, isInactive]);

  useEffect(() => {
    isMounted.current = true;
    const handleEvents = () => {
      if (!document.hidden && isMounted.current) {
        setIsTabHidden(false);
        resetInactivityTimeoutRef.current();
        if (isInactiveRef.current) setIsInactive(false);
      } else {
        setIsTabHidden(true);
      }
    };
    document.addEventListener('visibilitychange', handleEvents);
    window.addEventListener('focus', handleEvents);
    resetInactivityTimeoutRef.current();
    return () => {
      isMounted.current = false;
      document.removeEventListener('visibilitychange', handleEvents);
      window.removeEventListener('focus', handleEvents);
      if (inactivityTimeoutRef.current) clearTimeout(inactivityTimeoutRef.current);
      if (boxMissTimeoutRef.current) clearTimeout(boxMissTimeoutRef.current);
      if (avisoOcupadoRef.current) clearTimeout(avisoOcupadoRef.current);
      void stopScannerRef.current();
    };
  }, []);

  useEffect(() => {
    const handleInteraction = () => resetInactivityTimeout();
    window.addEventListener('touchstart', handleInteraction);
    window.addEventListener('mousedown', handleInteraction);
    resetInactivityTimeout();
    return () => {
      window.removeEventListener('touchstart', handleInteraction);
      window.removeEventListener('mousedown', handleInteraction);
    };
  }, [resetInactivityTimeout]);

  /** Mostra, por 1,5 s, que a leitura anterior ainda está a gravar. */
  const mostrarLeituraOcupada = useCallback(() => {
    setLeituraOcupada(true);
    if (avisoOcupadoRef.current) clearTimeout(avisoOcupadoRef.current);
    avisoOcupadoRef.current = setTimeout(() => {
      if (isMounted.current) setLeituraOcupada(false);
    }, 1500);
  }, []);

  /**
   * Regra única da leitura: a mesma do leitor web (guarda de repetição,
   * janela de confirmação, som/flash só depois de `onScan` não devolver `false`
   * e texto retido quando o banco recusa a gravação).
   */
  const handleDecodedText = useCallback(async (decodedText: string) => {
    if (!isMounted.current) return;
    if (isHandlingScanRef.current) {
      // O leitor está a gravar a leitura anterior: esta não entra, mas o
      // operador não fica sem sinal nenhum.
      mostrarLeituraOcupada();
      return;
    }
    const now = Date.now();
    // Etapa 7 — a comparação é pela etiqueta normalizada.
    const etiqueta = normalizeScanLabel(decodedText);
    const isRepeat = etiqueta === lastReadRef.current.text && now - lastReadRef.current.at < REPEAT_SCAN_GUARD_MS;
    if (isRepeat) return;
    lastReadRef.current = { text: etiqueta, at: now };
    beginConfirmationMeasure(Date.now());
    isHandlingScanRef.current = true;
    resetInactivityTimeout();
    setScanFailure(null);
    setRetainedRead(null);
    setIsFailureFlashing(false);

    /**
     * Uma só saída de «lido, não gravado»: sinal, cartão e texto retido.
     * O flash vermelho é só da recusa: numa leitura sem gravação nada falhou.
     */
    const marcarNaoGravado = (motivo: string, resultado: 'refused' | 'unsaved') => {
      if (resultado === 'refused') {
        setIsFailureFlashing(true);
        setTimeout(() => {
          if (isMounted.current) setIsFailureFlashing(false);
        }, 700);
      }
      playScanFeedback(scanFeedbackMode, batterySaver, feedbackForOutcome(resultado));
      setScanFailure(motivo);
      setRetainedRead({ text: decodedText, context: scanContextRef.current });
    };

    const gravacaoIniciadaEm = Date.now();
    setIsSaving(true);
    try {
      // A gravação tem prazo: uma gravação que não responde não pode deixar o
      // leitor fechado nem engolir as leituras seguintes em silêncio.
      const execucao = await comPrazo(Promise.resolve(onScanRef.current(decodedText)), GRAVACAO_MAX_MS, tarde => {
        if (!isMounted.current) return;
        if (classifyReadingOutcome(tarde) === 'saved') recordReadingSaved();
      });
      if (execucao.estado === 'prazo') {
        discardConfirmationMeasure();
        recordSaveLatency(Date.now() - gravacaoIniciadaEm);
        // A mesma etiqueta volta a poder ser lida: não se sabe se gravou.
        lastReadRef.current = { text: '', at: 0 };
        marcarNaoGravado(TEXTO_GRAVACAO_LENTA, 'unsaved');
        applyDiagnostic({ ultimoErro: 'gravação sem resposta' });
        return;
      }
      const desfecho = execucao.valor;
      const resultado = classifyReadingOutcome(desfecho);
      if (resultado === 'panel') {
        // A leitura abriu o painel que explica o que aconteceu (item já
        // conferido, lote, bem não localizado). Nada foi gravado, mas o cartão
        // âmbar diria o contrário do painel: não aparece. A etiqueta pode ser
        // lida outra vez logo que o painel feche.
        discardConfirmationMeasure();
        lastReadRef.current = { text: '', at: 0 };
        return;
      }
      // A leitura que só preenche um campo do ecrã (filtro da consulta,
      // descrição do rótulo) fez o que tinha de fazer. O cartão âmbar diria
      // «não gravado» de uma leitura que nunca ia gravar: fica calado.
      const preencheuCampo = resultado === 'field';
      // Etapa 4 — o tempo de gravação conta a resposta da base: gravou ou
      // recusou. Uma leitura sem gravação (`void`, `field`) não entra na amostra.
      if (resultado !== 'unsaved' && !preencheuCampo) {
        recordSaveLatency(Date.now() - gravacaoIniciadaEm);
      }
      if (resultado !== 'saved' && !preencheuCampo) {
        discardConfirmationMeasure();
        // Etapa 1 — a base recusou: conta-se à parte das gravadas.
        if (resultado === 'refused') recordReadingRefused();
        // Etapa 4 — nada de «Lido!»: sinal grave, cartão com o motivo e o
        // texto retido para «Repetir gravação».
        // A recusa traz o motivo escrito por quem recusou (painel aberto,
        // etiqueta repetida, leitor parado). Só sem motivo se usa o texto
        // genérico da base.
        marcarNaoGravado(
          resultado === 'refused'
            ? (motivoDaUltimaLeitura() ?? MOTIVO_RECUSA)
            : MOTIVO_SEM_GRAVACAO,
          resultado
        );
        return;
      }
      if (resultado === 'saved') {
        recordReadingSaved();
        recordStartToFirstRead();
        commitConfirmationMeasure(Date.now());
      } else {
        // Campo preenchido: não há gravação a fechar no tempo de confirmação.
        discardConfirmationMeasure();
      }
      playBeep();
      setIsFlashing(true);
      setShowSuccess(true);
      setTimeout(() => {
        if (isMounted.current) {
          setIsFlashing(false);
          setTimeout(() => setShowSuccess(false), 1000);
        }
      }, 150);
    } catch (err) {
      logger.error('>>> [NativeScanner] Falha na persistência pós-scan:', err);
      discardConfirmationMeasure();
      recordSaveLatency(Date.now() - gravacaoIniciadaEm);
      if (!isMounted.current) return;
      lastReadRef.current = { text: '', at: 0 };
      const reason = err instanceof Error ? err.message : String(err ?? '').trim();
      setIsFailureFlashing(true);
      setTimeout(() => {
        if (isMounted.current) setIsFailureFlashing(false);
      }, 700);
      recordReadingRefused();
      // Etapa 4 — a falha da base tem o sinal da recusa, nunca o do sucesso.
      marcarNaoGravado(reason || 'O registro não foi gravado na base local.', 'refused');
      applyDiagnostic({ ultimoErro: reason || 'gravação recusada' });
    } finally {
      isHandlingScanRef.current = false;
      if (isMounted.current) setIsSaving(false);
    }
  }, [playBeep, resetInactivityTimeout, applyDiagnostic, scanFeedbackMode, batterySaver, mostrarLeituraOcupada]);

  /**
   * Etapa 6 — uma só paragem por evento. O efeito do ciclo de vida corria o
   * cleanup e o corpo na mesma passagem, e o `startScanner` parava outra vez
   * por sua conta: uma janela aberta gastava duas paragens. Uma paragem pedida
   * sem câmara viva não faz nada e não conta.
   */
  const stopScanner = useCallback(async (motivo: CameraStopReason = 'fecho') => {
    // Cancela qualquer arranque a meio, mesmo o que ainda não abriu câmara.
    startTokenRef.current += 1;
    const tinhaCamara = runningRef.current || pluginRef.current !== null;
    runningRef.current = false;
    if (!isInline) document.body.classList.remove('barcode-scanner-active');
    const listener = listenerRef.current;
    listenerRef.current = null;
    if (listener) {
      await listener.remove().catch(() => {});
    }
    const plugin = pluginRef.current;
    pluginRef.current = null;
    if (plugin) {
      try {
        await plugin.stopScan();
        await plugin.removeAllListeners();
      } catch (err) {
        logger.warn('NativeScanner stop error (might already be stopped)', err);
      }
    }
    if (!tinhaCamara) return;
    recordCameraStop(motivo);
    applyDiagnostic({ ativo: false });
  }, [isInline, applyDiagnostic]);

  const startScanner = useCallback(async () => {
    if (isStartingRef.current) return;
    if (pluginRef.current && runningRef.current && currentModeRef.current === mode) return;
    await stopScanner('fecho');

    isStartingRef.current = true;
    const token = (startTokenRef.current += 1);
    currentModeRef.current = mode;
    setIsLoading(true);
    setError(null);
    try {
      const mod = await import('@capacitor-mlkit/barcode-scanning');
      const plugin: MlKitPlugin = mod.BarcodeScanner;
      if (!isMounted.current) return;

      const { supported } = await plugin.isSupported().catch(() => ({ supported: false }));
      if (!supported) throw new Error('Leitor nativo ML Kit não suportado neste aparelho.');

      // Etapa 6 — concedida uma vez nesta sessão, a permissão não volta a ser
      // pedida: uma janela aberta não pode abrir um diálogo do sistema.
      let camera: string;
      if (permissaoConcedidaRef.current) {
        camera = 'granted';
      } else {
        camera = (await plugin.checkPermissions().catch(() => ({ camera: 'denied' }))).camera;
        if (camera !== 'granted') {
          camera = (await plugin.requestPermissions().catch(() => ({ camera: 'denied' }))).camera;
        }
        if (camera === 'granted') permissaoConcedidaRef.current = true;
      }
      applyDiagnostic({ permissao: camera });
      if (camera !== 'granted') {
        throw new Error('Câmera bloqueada. Autorize o acesso nas permissões do aparelho e tente novamente.');
      }

      let modulo: MlKitModuleState = 'erro';
      try {
        const { available } = await plugin.isGoogleBarcodeScannerModuleAvailable();
        modulo = available ? 'ok' : 'ausente';
      } catch {
        modulo = 'erro';
      }

      pluginRef.current = plugin;
      const isBarcode = mode === ScannerMode.BARCODE;
      // Contador de campo: distingue «o leitor não leu» de «leu e a confirmação
      // não apareceu». Conta todos os eventos recebidos, mesmo sem texto.
      const barcodesHandle = await plugin.addListener('barcodesScanned', (event) => {
        const lista = event.barcodes ?? [];
        // Etapa 2 — a caixa do ecrã traduzida para o espaço das pontas do ML Kit
        // (pixels do aparelho). Sem caixa medida, aceita-se o primeiro código
        // como antes: nunca se perde uma leitura por falta de geometria.
        const caixaCss = boxRef.current?.getBoundingClientRect() ?? null;
        const pixelRatio = typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1;
        const caixa = caixaCss ? boxFromViewport(caixaCss, pixelRatio) : null;
        // Etapa 7 — sem geometria, escolhe-se o primeiro código com texto, não
        // o primeiro da lista: um código vazio não é leitura.
        const comTexto = lista.findIndex(b => (b.rawValue || b.displayValue || '').trim().length > 0);
        const escolha = caixa
          ? selectBarcodeInBox(lista.map(b => b.cornerPoints), caixa)
          : {
              chosenIndex: comTexto >= 0 ? comTexto : null,
              reason: comTexto >= 0 ? ('without-geometry' as const) : ('empty' as const),
              insideCount: 0,
              outsideCount: 0,
              withoutGeometryCount: lista.length
            };
        const geometria = describeBoxGeometry(
          caixa,
          escolha.chosenIndex === null ? null : centerOfCorners(lista[escolha.chosenIndex]?.cornerPoints)
        );
        const escolhido = escolha.chosenIndex === null ? undefined : lista[escolha.chosenIndex];
        // Etapa 7 — `rawValue` manda; `displayValue` é recurso e conta-se.
        const texto = escolhido?.rawValue || escolhido?.displayValue || '';
        const veioDeDisplayValue = !escolhido?.rawValue && !!escolhido?.displayValue;
        const anterior = getMlKitDiagnostic();
        applyDiagnostic({
          leituras: (anterior?.leituras ?? 0) + 1,
          displayValue: (anterior?.displayValue ?? 0) + (veioDeDisplayValue ? 1 : 0),
          ultimoTexto: texto || anterior?.ultimoTexto || null
        });
        if (escolha.chosenIndex === null) {
          // Nada com o centro dentro da caixa: não se entrega leitura nenhuma.
          if (escolha.reason === 'outside') {
            recordBoxRead('outside', geometria);
            logger.info('>>> [NativeScanner] Leitura ignorada: código fora da caixa azul');
            setBoxMiss(true);
            if (boxMissTimeoutRef.current) clearTimeout(boxMissTimeoutRef.current);
            boxMissTimeoutRef.current = setTimeout(() => {
              if (isMounted.current) setBoxMiss(false);
            }, 1200);
          }
          return;
        }
        recordBoxRead(escolha.reason === 'inside' ? 'inside' : 'unknown', geometria);
        if (texto) void handleDecodedText(texto);
      });
      const scanErrorHandle = await plugin.addListener('scanError', (event) => {
        const mensagem = event.message?.trim() || 'Erro de leitura do ML Kit.';
        logger.warn('>>> [NativeScanner] Erro de leitura ML Kit:', mensagem);
        applyDiagnostic({ ultimoErro: mensagem });
        void (async () => {
          await stopScanner('erro');
          if (!isMounted.current) return;
          setError(mensagem);
          setIsLoading(false);
        })();
      });
      listenerRef.current = {
        remove: async () => {
          await barcodesHandle.remove().catch(() => {});
          await scanErrorHandle.remove().catch(() => {});
        }
      };

      if (!isInline) document.body.classList.add('barcode-scanner-active');
      const opcoes: StartScanOptions = {
        formats: mlkitFormatsFor(isBarcode ? 'BARCODE' : 'QRCODE') as unknown as BarcodeFormat[],
        lensFacing: 'BACK' as unknown as LensFacing
      };
      await plugin.startScan(opcoes);
      // Etapa 6 — um arranque lento pode acabar depois de uma paragem, e nesse
      // caso a câmara ficaria viva por trás da app. A paragem já contou; aqui
      // desfaz-se o que este arranque abriu, sem contar outra.
      if (!isMounted.current || token !== startTokenRef.current) {
        await listenerRef.current?.remove().catch(() => {});
        listenerRef.current = null;
        await plugin.stopScan().catch(() => {});
        if (pluginRef.current === plugin) pluginRef.current = null;
        runningRef.current = false;
        if (!isInline) document.body.classList.remove('barcode-scanner-active');
        return;
      }

      runningRef.current = true;
      // Etapa 6 — reabertura depois de uma paragem: a primeira abertura da
      // sessão não conta como reinício.
      if (aberturasRef.current > 0) recordCameraRestart();
      aberturasRef.current += 1;
      // Etapa 1 — aqui começa a espera do operador pela primeira leitura.
      markReaderOpened();
      setIsLoading(false);
      setError(null);

      // Foco: o ML Kit faz foco automático contínuo no sensor; não há chamada
      // para fazer aqui. Lanterna e zoom são comandados pelos métodos do plugin.
      let lanternaDisponivel: boolean | null = null;
      try {
        const { available } = await plugin.isTorchAvailable();
        lanternaDisponivel = available;
        setTorchSupported(available);
        if (available && torchRef.current === 'on') await plugin.enableTorch();
      } catch (err) {
        logger.warn('>>> [NativeScanner] Lanterna nativa indisponível', err);
        setTorchSupported(false);
        lanternaDisponivel = false;
      }

      let zoomMin: number | null = null;
      let zoomMax: number | null = null;
      try {
        const min = (await plugin.getMinZoomRatio()).zoomRatio;
        const max = (await plugin.getMaxZoomRatio()).zoomRatio;
        if (Number.isFinite(min) && Number.isFinite(max) && max > min) {
          zoomMin = min;
          zoomMax = max;
          setZoomRange({ min, max });
          // Etapa 3 — o arranque é uma regra por modo (barras 1,0x, QR 1,5x),
          // limitada ao intervalo real do aparelho; a escolha guardada do
          // operador, se existir, ganha sempre.
          const alvo = resolveStartZoom({
            mode,
            range: { min, max },
            savedFactor: loadScannerZoomFactor(mode)
          });
          await plugin.setZoomRatio({ zoomRatio: alvo }).catch(() => {});
          setZoomLevel(alvo);
          setZoomReady(true);
          applyDiagnostic({ zoomArranque: alvo });
        }
      } catch (err) {
        logger.warn('>>> [NativeScanner] Zoom nativo indisponível', err);
        setZoomReady(false);
      }

      applyDiagnostic({
        ativo: true,
        modulo,
        permissao: camera,
        lanterna: lanternaDisponivel,
        zoomMin,
        zoomMax,
        ultimoErro: null
      });
    } catch (err) {
      if (pluginRef.current) {
        await stopScanner();
      }
      const errMsg = err instanceof Error ? err.message : typeof err === 'string' ? err : '';
      if (isMounted.current) {
        logger.error('NativeScanner start error', err);
        setError(errMsg || 'Erro ao abrir o leitor nativo ML Kit.');
        setIsLoading(false);
        applyDiagnostic({ ativo: false, ultimoErro: errMsg || 'erro ao arrancar' });
      }
    } finally {
      isStartingRef.current = false;
    }
  }, [mode, isInline, handleDecodedText, stopScanner, applyDiagnostic]);

  // A câmara nativa está POR TRÁS da WebView e a app fica escondida pela
  // classe do body: um modal aberto pelo ecrã de origem (ficha, lote,
  // divergência) não se veria e as leituras seguintes seriam descartadas pelo
  // guarda de modal. Com um modal aberto a leitura para, a classe do body sai
  // e a app volta a ser visível; quando o modal fecha, a câmara abre outra vez.
  //
  // Etapa 6 — o motivo da paragem vai no contador. O cleanup desta efeito não
  // pára nada: o desmonte já pára no efeito de arranque, e um segundo
  // `stopScanner` aqui era a pausa dupla que a etapa veio tirar.
  useEffect(() => {
    if (!isPaused && !isTabHidden && !isInactive && !isCoveredByModal) {
      void startScanner();
    } else {
      void stopScanner(isCoveredByModal ? 'janela' : 'pausa');
    }
  }, [startScanner, stopScanner, isPaused, isTabHidden, isInactive, isCoveredByModal]);

  // Lanterna: a prop `torch` é controlada pelo ecrã de origem. O plugin só
  // aceita o comando depois do `startScan` ter corrido.
  useEffect(() => {
    if (isLoading || !runningRef.current) return;
    const plugin = pluginRef.current;
    if (!plugin || torchSupported === false) {
      if (torch === 'on') logger.warn('>>> [NativeScanner] Lanterna não suportada por esta câmera');
      return;
    }
    let cancelled = false;
    const aplicar = async () => {
      try {
        if (torch === 'on') await plugin.enableTorch();
        else await plugin.disableTorch();
        logger.info(`>>> [NativeScanner] Lanterna: ${torch}`);
      } catch (err) {
        logger.warn('>>> [NativeScanner] Falha ao aplicar a lanterna', err);
        if (!cancelled) setTorchSupported(false);
      }
    };
    void aplicar();
    return () => { cancelled = true; };
  }, [torch, isLoading, torchSupported, mode]);

  const handleZoom = (direction: -1 | 1) => {
    const plugin = pluginRef.current;
    if (!plugin || !zoomReady) return;
    const { min, max } = zoomRange;
    const increment = Math.max(0.1, (max - min) / 10);
    // Etapa 3 — nunca abaixo de 1,0x, mesmo quando a câmara abre a 0,5x.
    const piso = Math.min(max, Math.max(1, min));
    const next = Math.max(piso, Math.min(max, zoomLevel + direction * increment));
    if (next === zoomLevel) return;
    setZoomLevel(next);
    void plugin.setZoomRatio({ zoomRatio: next }).catch((err) => {
      logger.warn('>>> [NativeScanner] Zoom falhou', err);
    });
    saveScannerZoomFactor(mode, min > 0 ? next / min : next);
  };

  // O número no ecrã é o zoom do aparelho (1,0x = sem ampliação), para bater
  // certo com o valor de arranque e com o do diagnóstico. Uma casa decimal.
  const zoomDisplay = formatZoomFactor(zoomLevel);

  const toggleMode = useCallback(() => {
    if (!onModeChange) return;
    onModeChange(mode === ScannerMode.BARCODE ? ScannerMode.QRCODE : ScannerMode.BARCODE);
  }, [onModeChange, mode]);

  const handleDoubleClick = (event: React.MouseEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest('button')) return;
    toggleMode();
  };

  const retryScan = async () => {
    const retained = retainedForContext;
    if (!retained) return;
    setScanFailure(null);
    const gravacaoIniciadaEm = Date.now();
    setIsSaving(true);
    try {
      const desfecho = await onScanRef.current(retained.text, { repeticao: true });
      const resultado = classifyReadingOutcome(desfecho);
      if (resultado === 'panel') {
        // A repetição voltou a abrir o painel: ele explica-se sozinho.
        lastReadRef.current = { text: '', at: 0 };
        return;
      }
      const preencheuCampo = resultado === 'field';
      if (resultado !== 'unsaved' && !preencheuCampo) {
        recordSaveLatency(Date.now() - gravacaoIniciadaEm);
      }
      if (resultado !== 'saved' && !preencheuCampo) {
        if (resultado === 'refused') recordReadingRefused();
        // A recusa da repetição tem o motivo real da leitura (painel aberto,
        // etiqueta repetida, gravação em curso), escrito por quem recusou.
        playScanFeedback(scanFeedbackMode, batterySaver, feedbackForOutcome(resultado));
        setScanFailure(motivoDaUltimaLeitura() ?? MOTIVO_TEXTO_FIXO);
        return;
      }
      if (resultado === 'saved') {
        recordReadingSaved();
        recordStartToFirstRead();
      }
      playBeep();
      setIsFlashing(true);
      setShowSuccess(true);
      setRetainedRead(null);
      setTimeout(() => {
        if (isMounted.current) {
          setIsFlashing(false);
          setTimeout(() => setShowSuccess(false), 1000);
        }
      }, 150);
    } catch (err) {
      logger.error('>>> [NativeScanner] Falha na repetição da gravação:', err);
      recordSaveLatency(Date.now() - gravacaoIniciadaEm);
      if (!isMounted.current) return;
      const reason = err instanceof Error ? err.message : String(err ?? '').trim();
      playScanFeedback(scanFeedbackMode, batterySaver, 'refused');
      setScanFailure(reason || 'O registro não foi gravado na base local.');
    } finally {
      if (isMounted.current) setIsSaving(false);
    }
  };

  const scannerContent = (
    <div
      onDoubleClick={handleDoubleClick}
      className={`native-scanner-layer ${isInline ? 'relative w-full h-64 rounded-3xl bg-black' : 'fixed inset-0 z-[9999] bg-transparent'} flex flex-col items-center justify-center overflow-hidden shadow-2xl transition-all duration-300`}
    >
      {isInactive && !isPaused && (
        <div className="absolute inset-0 z-[110] bg-black/80 backdrop-blur-md flex flex-col items-center justify-center p-8 text-center">
          <div className="w-16 h-16 bg-amber-500/20 rounded-full flex items-center justify-center mb-4 border border-amber-500/30">
            <RefreshCw size={32} className="text-amber-500" />
          </div>
          <h3 className="text-white font-black uppercase tracking-tighter text-lg mb-2">Standby Térmico</h3>
          <p className="text-slate-400 text-[10px] font-bold uppercase tracking-widest mb-6 px-4">
            O scanner foi pausado devido ao tempo de inatividade para evitar superaquecimento.
          </p>
          <div className="flex flex-col space-y-3 w-full max-w-xs">
            <button
              onClick={() => {
                setIsInactive(false);
                resetInactivityTimeout();
              }}
              className="px-8 py-4 bg-amber-500 text-black rounded-2xl font-black uppercase tracking-widest text-[10px] active:scale-95 transition-all shadow-xl shadow-amber-500/20 pointer-events-auto"
            >
              Retomar Leitura
            </button>
            {onClose && (
              <button
                onClick={onClose}
                className="px-8 py-3 bg-white/10 text-white rounded-2xl font-bold uppercase tracking-widest text-[9px] active:scale-95 transition-all pointer-events-auto"
              >
                Fechar Scanner
              </button>
            )}
          </div>
        </div>
      )}

      {isLoading && !error && !isPaused && (
        <div className="absolute inset-0 z-[100] bg-black flex flex-col items-center justify-center">
          <div className="w-12 h-12 border-4 border-blue-500/20 border-t-blue-500 rounded-full animate-spin mb-4"></div>
          <p className="text-white text-[10px] font-black uppercase tracking-widest animate-pulse">Iniciando Câmera...</p>
        </div>
      )}

      {/* O flash da câmara tem de ser branco em qualquer tema; não é cor de tema. */}
      {isFlashing && !isPaused && (
        <div
          className="absolute inset-0 z-[100] pointer-events-none animate-pulse"
          style={{ backgroundColor: '#FFFFFF' }}
        ></div>
      )}

      {isFailureFlashing && !isPaused && (
        <div id="scanner-save-failure-flash" className="absolute inset-0 bg-red-600/50 z-[100] pointer-events-none animate-pulse"></div>
      )}

      {scanConfirmation && !isPaused && !error && (
        <div
          id="scanner-scan-confirmation"
          role="status"
          className={`absolute ${isInline ? 'bottom-4' : ''} left-6 right-6 z-[120] p-4 rounded-2xl text-center shadow-2xl pointer-events-none border-2 backdrop-blur-md ${
            scanConfirmation.type === 'success' ? 'bg-emerald-500/25 border-emerald-400' :
            scanConfirmation.type === 'warning' ? 'bg-amber-500/25 border-amber-400' :
            scanConfirmation.type === 'error' ? 'bg-rose-500/25 border-rose-400' :
            'bg-blue-500/25 border-blue-400'
          }`}
          style={isInline ? undefined : { top: 'calc(var(--ion-safe-area-top, 0px) + 9rem)' }}
        >
          <div className="flex items-center justify-center gap-2 mb-1">
            {scanConfirmation.type === 'success' ? (
              <ShieldCheck size={16} className="text-emerald-300 shrink-0" />
            ) : (
              <AlertTriangle size={16} className="text-amber-300 shrink-0" />
            )}
            <p className="text-white text-xs font-black uppercase tracking-widest break-words">
              {scanConfirmation.message}
            </p>
          </div>
          {scanConfirmation.subText && (
            <p className="text-white/80 text-[9px] font-bold uppercase tracking-wider break-words">
              {scanConfirmation.subText}
            </p>
          )}
        </div>
      )}

      {showSuccess && !isPaused && (
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-[101] pointer-events-none">
          <div className="bg-emerald-500 text-white px-6 py-3 rounded-2xl shadow-2xl flex items-center space-x-3 border border-white/20 animate-bounce">
            <ShieldCheck size={24} />
            <span className="text-sm font-black uppercase tracking-widest">Lido!</span>
          </div>
        </div>
      )}

      <div className={`absolute inset-0 pointer-events-none flex flex-col items-center justify-center transition-opacity duration-300 ${isPaused ? 'opacity-0' : 'opacity-100'}`}>
        {/* Etapa 2 — o tamanho da caixa é o do recorte do leitor web (`qrbox`:
            largura do viewfinder e 200 px de altura para barras, 250×250 para
            QR). Os dois leitores marcam a mesma zona, e o número do diagnóstico
            vale para os dois. */}
        <div
          ref={boxRef}
          id="scanner-scan-box"
          className={`border-2 border-blue-500/50 rounded-2xl relative overflow-hidden shadow-[0_0_0_1000px_rgba(0,0,0,0.7)] ${
            mode === ScannerMode.BARCODE
              ? 'w-full h-[200px]'
              : (isInline ? 'w-[200px] h-[200px]' : 'w-[250px] max-w-[86vw] h-[250px] max-h-[86vw]')
          }`}
        >
          {!isPaused && (
            <div
              className="absolute left-0 right-0 top-0 h-0.5 bg-blue-500 shadow-[0_0_15px_rgba(59,130,246,0.8)] animate-scanLine"
              style={{
                '--scan-travel': mode === ScannerMode.BARCODE
                  ? '198px'
                  : (isInline ? '198px' : '248px')
              } as React.CSSProperties}
            />
          )}
          <div className="absolute top-0 left-0 w-4 h-4 border-t-4 border-l-4 border-blue-500 rounded-tl-lg"></div>
          <div className="absolute top-0 right-0 w-4 h-4 border-t-4 border-r-4 border-blue-500 rounded-tr-lg"></div>
          <div className="absolute bottom-0 left-0 w-4 h-4 border-b-4 border-l-4 border-blue-500 rounded-bl-lg"></div>
          <div className="absolute bottom-0 right-0 w-4 h-4 border-b-4 border-r-4 border-blue-500 rounded-br-lg"></div>
        </div>

        {isSaving && !isPaused && !error && (
          <p
            id="scanner-saving"
            role="status"
            className="mt-3 text-[10px] font-black uppercase tracking-widest text-blue-300 text-center px-6"
          >
            A gravar…
          </p>
        )}

        {leituraOcupada && !isPaused && (
          <p
            id="scanner-busy-notice"
            role="status"
            className="mt-3 text-[10px] font-black uppercase tracking-widest text-blue-300 text-center px-6"
          >
            Leitura recebida — a anterior ainda está a gravar
          </p>
        )}

        {boxMiss && !isPaused && (
          <p
            id="scanner-box-miss"
            role="status"
            className="mt-3 text-[10px] font-black uppercase tracking-widest text-amber-400 text-center px-6"
          >
            Código fora da caixa — aponte ao centro
          </p>
        )}

        {!isInline && (
          <div className="mt-12 text-center px-8">
            <p className="text-white text-xs font-bold uppercase tracking-[0.2em] mb-2">
              {mode === ScannerMode.BARCODE ? 'Modo Código de Barras' : 'Modo QR Code'}
            </p>
            <p className="text-slate-400 text-[10px] font-bold uppercase tracking-widest">
              Posicione o código dentro do quadro azul
            </p>
          </div>
        )}
      </div>

      <div
        className={`absolute left-0 right-0 px-3 z-50 flex flex-col items-center gap-2 pointer-events-none transition-opacity duration-300 ${isPaused ? 'opacity-20' : 'opacity-100'}`}
        style={{ top: isInline ? '0.75rem' : 'calc(var(--ion-safe-area-top, 0px) + 0.75rem)' }}
      >
        <div className="w-full flex items-center justify-between gap-2">
          {onClose && (
            <button
              onClick={onClose}
              className="p-3 bg-slate-900/70 rounded-2xl text-white active:scale-90 transition-all border border-white/10 pointer-events-auto"
              title="Fechar scanner"
            >
              <X size={isInline ? 20 : 24} />
            </button>
          )}

          <div className="flex flex-wrap items-center justify-end gap-2">
            {onModeChange && (
              <button
                onClick={toggleMode}
                className={`p-3 bg-slate-900/70 rounded-2xl text-white active:scale-90 transition-all border border-white/10 flex flex-col items-center justify-center ${isInline ? 'min-w-[48px]' : 'min-w-[64px]'} pointer-events-auto shadow-xl`}
              >
                <RefreshCw size={isInline ? 16 : 20} className="mb-1" />
                <span className={`font-black uppercase tracking-tighter ${isInline ? 'text-[6px]' : 'text-[8px]'}`}>
                  {mode === ScannerMode.BARCODE ? 'p/ QR' : 'p/ Barras'}
                </span>
              </button>
            )}

            <button
              onClick={() => {
                void stopScanner('fecho').then(() => startScannerRef.current());
              }}
              className={`p-3 bg-white/10 backdrop-blur-md rounded-2xl text-white active:scale-90 transition-all border border-white/10 flex flex-col items-center justify-center ${isInline ? 'min-w-[48px]' : 'min-w-[64px]'} pointer-events-auto shadow-xl`}
              title="Reiniciar Câmera"
            >
              <RotateCcw size={isInline ? 16 : 20} className={`mb-1 ${isLoading ? 'animate-spin' : ''}`} />
              <span className={`font-black uppercase tracking-tighter ${isInline ? 'text-[6px]' : 'text-[8px]'}`}>
                Reiniciar
              </span>
            </button>

            {onTorchToggle && (
              <button
                onClick={onTorchToggle}
                disabled={torchSupported === false}
                aria-pressed={torch === 'on'}
                className={`p-3 rounded-2xl active:scale-90 transition-all border shadow-xl pointer-events-auto ${
                  torch === 'on' ? 'bg-amber-500 border-amber-600 text-white' : 'bg-slate-900/70 border-white/10 text-white'
                } ${torchSupported === false ? 'opacity-40' : ''}`}
                title={torchSupported === false ? 'Lanterna não suportada por esta câmera' : 'Alternar Lanterna'}
              >
                <Flashlight size={isInline ? 16 : 20} className={torch === 'on' ? 'animate-pulse' : ''} />
              </button>
            )}
          </div>
        </div>

        {!isInline && (
          <div className={`p-1 bg-slate-900/70 rounded-2xl flex items-center border border-white/10 shadow-xl pointer-events-auto ${!zoomReady ? 'opacity-40' : ''}`}>
            <button
              onClick={() => handleZoom(-1)}
              disabled={!zoomReady}
              className="p-2 text-white active:scale-90"
              title="Reduzir zoom"
              aria-label="Reduzir zoom"
            >
              <Minimize size={20} />
            </button>
            <span
              id="scanner-zoom-factor"
              className="text-white text-[10px] font-bold w-10 text-center tabular-nums"
            >
              {zoomDisplay}
            </span>
            <button
              onClick={() => handleZoom(1)}
              disabled={!zoomReady}
              className="p-2 text-white active:scale-90"
              title="Aumentar zoom"
              aria-label="Aumentar zoom"
            >
              <Maximize size={20} />
            </button>
          </div>
        )}

        {batterySaver && (
          <div className="px-3 py-1 bg-amber-500/25 rounded-full border border-amber-500/30 flex items-center space-x-2 pointer-events-auto">
            <ShieldCheck size={12} className="text-amber-500" />
            <span className="text-[8px] font-black text-amber-500 uppercase tracking-widest">Modo Econômico Ativo</span>
          </div>
        )}
      </div>

      {children && (
        <div className="absolute inset-0 z-[200] pointer-events-none animate-fadeIn">
          {children}
        </div>
      )}

      {scanFailure && !isPaused && !error && (
        <div
          id="scanner-save-failure"
          role="alert"
          className={`absolute ${isInline ? 'bottom-4' : ''} left-6 right-6 z-[120] p-4 bg-amber-500/25 backdrop-blur-md border-2 border-amber-400 rounded-2xl text-center shadow-2xl pointer-events-none`}
          style={isInline ? undefined : { top: 'calc(var(--ion-safe-area-top, 0px) + 9rem)' }}
        >
          <div className="flex items-center justify-center gap-2 mb-1">
            <ShieldAlert size={16} className="text-amber-300" />
            <p className="text-white text-xs font-black uppercase tracking-widest">Código lido — NÃO gravado</p>
          </div>
          <p className="text-amber-100 text-[9px] font-bold uppercase tracking-wider break-words">
            {scanFailure}
          </p>
          {retainedForContext && (
            <button
              onClick={() => void retryScan()}
              className="mt-2 px-4 py-2 bg-surface text-ink rounded-xl font-black uppercase tracking-widest text-[9px] active:scale-95 transition-all pointer-events-auto"
              title="Repetir gravação"
            >
              Repetir gravação
            </button>
          )}
          <p className="text-white/70 text-[8px] font-bold uppercase tracking-widest mt-1">
            {retainedForContext ? 'Ou aponte novamente para reler' : 'Aponte novamente para repetir a gravação'}
          </p>
        </div>
      )}

      {error && !isPaused && (
        <div
          className={`absolute ${isInline ? 'bottom-4' : ''} left-6 right-6 z-[120] p-4 bg-red-500/20 backdrop-blur-md border border-red-500/50 rounded-2xl text-center pointer-events-auto`}
          style={isInline ? undefined : { top: 'calc(var(--ion-safe-area-top, 0px) + 9rem)' }}
        >
          <p className="text-white text-xs font-bold uppercase tracking-tight">{error}</p>
          <div className="flex items-center justify-center gap-4 mt-2">
            <button
              onClick={() => {
                setError(null);
                void startScanner();
              }}
              className="text-white text-[10px] font-bold underline uppercase tracking-widest"
            >
              Tentar Novamente
            </button>
            {onScanFallbackRef.current && (
              <button
                onClick={() => onScanFallbackRef.current?.()}
                className="text-amber-200 text-[10px] font-bold underline uppercase tracking-widest"
              >
                Usar leitor antigo
              </button>
            )}
          </div>
        </div>
      )}

      {diagnosticLine && !isPaused && (
        <div
          id="scanner-mlkit-diagnostic"
          className="absolute bottom-1 left-0 right-0 z-[60] flex justify-center pointer-events-none px-2"
        >
          <span className="text-[8px] font-bold uppercase tracking-widest text-white/50 text-center">
            {diagnosticLine}
          </span>
        </div>
      )}

      {!isInline && (
        <div className="absolute bottom-24 flex flex-col items-center space-y-4 pointer-events-auto">
          {onManualInput && (
            <button
              onClick={onManualInput}
              className="px-8 py-4 bg-slate-900/70 rounded-2xl text-white border border-white/20 flex items-center space-x-3 active:scale-95 transition-all shadow-2xl"
            >
              <RefreshCw size={20} className="text-blue-400" />
              <span className="text-[10px] font-black uppercase tracking-widest">Digitar Código Manualmente</span>
            </button>
          )}

          <div className="flex items-center space-x-2 text-white/40">
            <Camera size={14} />
            <span className="text-[9px] font-bold uppercase tracking-widest">Leitura nativa ML Kit</span>
          </div>
        </div>
      )}

      <style>{`
        @keyframes scanLine {
          0%, 100% { transform: translateY(0); }
          50% { transform: translateY(var(--scan-travel, 148px)); }
        }
        .animate-scanLine {
          animation: scanLine 3s ease-in-out infinite;
          will-change: transform;
        }
        /* A câmara nativa fica POR TRÁS da WebView: esconder a app sem esconder
           a camada do leitor (que está no body, por portal). */
        body.barcode-scanner-active {
          visibility: hidden !important;
          background: transparent !important;
        }
        body.barcode-scanner-active .native-scanner-layer {
          visibility: visible !important;
        }
        html:has(body.barcode-scanner-active),
        body.barcode-scanner-active {
          --ion-background-color: transparent !important;
          background-color: transparent !important;
        }
      `}</style>
    </div>
  );

  // Com um modal por cima não há camada para mostrar: a app tem de estar
  // visível e a câmara parada.
  if (isCoveredByModal) return null;
  if (isInline) return scannerContent;
  return createPortal(scannerContent, document.body);
};

export default React.memo(NativeScanner);
