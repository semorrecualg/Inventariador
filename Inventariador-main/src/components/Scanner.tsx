
import React, { useEffect, useRef, useState, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { Capacitor } from '@capacitor/core';
import { Html5Qrcode, Html5QrcodeSupportedFormats } from 'html5-qrcode';
import { X, Maximize, Minimize, Camera, RefreshCw, RotateCcw, SwitchCamera, ShieldCheck, ShieldAlert, AlertTriangle, Flashlight } from 'lucide-react';
import { ScannerMode, ScanFeedbackMode } from '../types';
import { logger } from '../utils/logger';
import { origemDaLeitura, registarFalhaDeLeitura } from '../utils/diarioDeBordo';
import { playScanFeedback } from '../utils/scanFeedback';
import {
  SOFTWARE_ZOOM_MAX,
  SOFTWARE_ZOOM_MIN,
  SOFTWARE_ZOOM_STEP,
  centerRegionForSoftwareZoom,
  clampSoftwareZoom,
  isUsableQrRegion
} from '../utils/cameraZoom';
import { loadScannerZoomFactor, saveScannerZoomFactor } from '../utils/scannerZoomPreference';
import {
  classifyScanAttempt,
  describeScanAttempt,
  NO_REGION_REARM_DELAY_MS,
  recentScanAttempts,
  recordNoRegionRearm,
  recordNoRegionRearmResolved,
  recordCameraRescan,
  beginConfirmationMeasure,
  commitConfirmationMeasure,
  discardConfirmationMeasure,
  recordManualCameraRetry,
  recordReadLatency,
  recordScanAttempt,
  markReaderOpened,
  recordReadingRefused,
  recordReadingSaved,
  recordStartToFirstRead,
  ScanAttempt
} from '../utils/scanDiagnostics';
import NativeScanner from './NativeScanner';
import type { ScannerProps } from './scannerTypes';
import { isMlKitReaderEnabled, shouldUseNativeReader } from '../utils/mlkitScanner';
import { normalizeScanLabel } from '../utils/scanLabel';
import { classifyReadingOutcome, feedbackForOutcome } from '../utils/scanOutcome';
import { motivoDaNaoGravacao } from '../utils/motivoDaLeitura';

/**
 * Capacidades do track que a API do DOM ainda não tipa (torch) ou tipa de
 * forma genérica (zoom). São lidas do hardware, não assumidas.
 */
type ExtendedCameraCapabilities = MediaTrackCapabilities & {
  torch?: boolean;
  zoom?: { min: number; max: number; step?: number };
  focusMode?: string[];
};

const getTrackCapabilities = (track: MediaStreamTrack): ExtendedCameraCapabilities =>
  (track.getCapabilities?.() ?? {}) as ExtendedCameraCapabilities;

/**
 * Perfis de leitura. O sensor/ISP é a maior fonte de calor do aparelho: pedir
 * 30 imagens por segundo para descodificar 10 deitava fora dois terços do
 * trabalho. A captura passa a acompanhar a cadência de descodificação, com
 * folga de meia imagem para o viewfinder não parecer um slideshow.
 *
 * A captura fica em 1280x720. O html5-qrcode desenha a região de leitura num
 * canvas do tamanho do viewfinder em píxeis CSS (~350 px de largura), por isso
 * um sensor de 1080p só aumenta a redução (~5x): as barras finas de um Code 128
 * colapsam em cinzento e o leitor deixa de ler. Em 720p a redução é ~3x — a
 * configuração que lia — sem custo extra de sensor.
 */
const SCAN_PROFILES = {
  performance: { decodeFps: 10, captureFps: 15, width: 1280, height: 720 },
  saver: { decodeFps: 8, captureFps: 12, width: 1280, height: 720 }
} as const;

/**
 * Altura da caixa de leitura dos barras. O `qrbox` é o canvas de
 * descodificação: 200 px de altura dão folga vertical a um Code 128 (as barras
 * ocupam ~30–60 px) sem chegar à altura do viewfinder num telemóvel.
 */
const BARCODE_BOX_HEIGHT = 200;

/**
 * Um código parado no enquadramento é descodificado ~10x por segundo: sem esta
 * janela o leitor apitava, vibrava, piscava o ecrã e reabria a consulta a cada
 * 100 ms — o maior consumo e aquecimento de uma sessão de inventário.
 */
const REPEAT_SCAN_GUARD_MS = 2000;

/**
 * Captura 11 — dois quadros seguidos com o mesmo motivo para o estímulo de
 * falha, e nunca dois estímulos em menos de 2,5 s. A 10 fps, um estímulo por
 * quadro seria uma vibração contínua; um ecrã a oscilar de motivo (recorte /
 * sem recorte) não pode virar uma metralhadora de bips.
 */
const MISS_FEEDBACK_FRAMES = 2;
const MISS_FEEDBACK_COOLDOWN_MS = 2500;

/**
 * A9 — retomada depois de uma falha de arranque. Uma fonte de vídeo ocupada
 * (outra app, o sistema a recuperar a câmara, a WebView a voltar do segundo
 * plano) deixava o ecrã num erro que só o botão «Tentar Novamente» resolvia:
 * em campo o operador ficava sem leitor até reparar no aviso, e o inventário
 * parava. O arranque passa a ser retomado sozinho, com um teto fixo de
 * tentativas — nunca um ciclo. Permissão negada não é retomada: exige o
 * utilizador.
 */
const RESCAN_MAX_ATTEMPTS = 3;
const RESCAN_DELAY_MS = 1500;

const WebScanner: React.FC<ScannerProps> = ({ 
  mode, 
  onScan, 
  onClose, 
  onModeChange, 
  onManualInput, 
  isInline = false,
  isPaused = false,
  children,
  scanFeedbackMode = ScanFeedbackMode.BOTH,
  batterySaver = false,
  torch = 'off',
  onTorchToggle,
  scanContext = '',
  unit = '',
  scanConfirmation = null
}) => {
  const isMounted = useRef(true);
  const scannerRef = useRef<Html5Qrcode | null>(null);
  const currentModeRef = useRef<ScannerMode>(mode);
  // A lanterna é uma prop controlada; o valor é lido pelo `startScanner` sem
  // o obrigar a recriar-se (recriar reiniciava a câmara a cada toque).
  const torchRef = useRef<'on' | 'off'>(torch);
  // O `onScan` do inventário muda de identidade a cada leitura (depende de
  // `isThermalBlocked`/`isPersistingScan`). Se `startScanner` o tivesse nas
  // dependências, cada leitura recriava o arranque e o efeito de mount parava
  // e reabria a câmara. A ref mantém a câmara viva: só reinicia quando muda a
  // câmara, o modo ou o perfil de consumo.
  const onScanRef = useRef(onScan);
  // O contexto da gravação é lido pelo arranque e pela repetição, nunca pelas
  // dependências de `startScanner`: mudar de unidade não pode reiniciar a
  // câmara (é a lição da captura 6b, outra vez).
  const scanContextRef = useRef(scanContext);
  // A unidade escolhida no inventário, para a origem da falha no diário.
  const unitRef = useRef(unit);
  const isStoppingRef = useRef(false);
  const isStartingRef = useRef(false);
  const [zoomLevel, setZoomLevel] = useState(1);
  const [zoomRange, setZoomRange] = useState({ min: 1, max: 1, step: 0.1 });
  // 'hardware' = zoom do track (Chrome/desktop). A WebView do Android não expõe
  // `zoom` em `getCapabilities()`, por isso aí o zoom é digital. `null` = ainda
  // sem câmara pronta.
  const [zoomMode, setZoomMode] = useState<'hardware' | 'software' | null>(null);
  const [torchSupported, setTorchSupported] = useState<boolean | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [availableCameras, setAvailableCameras] = useState<{ id: string, label: string }[]>([]);
  const [currentCameraIndex, setCurrentCameraIndex] = useState(0);
  // A lista de câmaras descoberta no arranque é informação para a UI, não uma
  // entrada do arranque. Com ela nas dependências de `startScanner`, o efeito
  // que abre a câmara desmontava-a assim que a enumeração chegava (e o
  // rearranque devolvia cedo, com a instância anterior ainda a fechar): o vídeo
  // morria sem erro e o leitor parava. O arranque lê estas refs; a troca de
  // câmara reinicia explicitamente.
  const availableCamerasRef = useRef<{ id: string; label: string }[]>([]);
  const currentCameraIndexRef = useRef(0);
  // Paragem em curso: o arranque espera por ela antes de decidir se a câmara já
  // está viva, e quem pede uma paragem (troca de câmara) espera pela mesma
  // promessa em vez de correr para um arranque sobre uma instância a morrer.
  const stopPromiseRef = useRef<Promise<void> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showSuccess, setShowSuccess] = useState(false);
  // Leitura descodificada que o banco recusou. Só existe para o operador saber
  // que o item NÃO foi gravado: sem isto, a câmara seguia em silêncio e o
  // registo ficava pendente sem ninguém notar.
  const [scanFailure, setScanFailure] = useState<string | null>(null);
  // Captura 3 — leitura descodificada que o banco recusou, retida em memória
  // (nunca em storage) para se repetir a gravação sem voltar a apontar. Leva o
  // contexto em que foi lida: fora dele o item seria gravado no sítio errado.
  const [retainedRead, setRetainedRead] = useState<{ text: string; context: string } | null>(null);
  // Captura 3 — **a regra única** da invalidação por contexto: o texto retido
  // só é repetível no contexto em que foi lido. O efeito abaixo, `retryScan` e
  // o botão usam este valor; nenhum deles repete a comparação.
  const retainedForContext =
    retainedRead && retainedRead.context === scanContext ? retainedRead : null;
  // A1a — último motivo de tentativa, para o rodapé do leitor. Nasce do que já
  // está no ring: o Scanner é remontado ao fechar/abrir a câmara dentro da
  // mesma sessão de inventário, e o histórico dessa sessão tem de sobreviver.
  const [lastScanAttempt, setLastScanAttempt] = useState<ScanAttempt | null>(
    () => recentScanAttempts().slice(-1)[0] ?? null
  );
  const [isFlashing, setIsFlashing] = useState(false);
  // Flash vermelho da falha de gravação: no armazém o cartão de aviso sozinho
  // passa despercebido, e o branco/verde do sucesso não pode ser reutilizado.
  const [isFailureFlashing, setIsFailureFlashing] = useState(false);
  const trackRef = useRef<MediaStreamTrack | null>(null);
  // Guarda contra a repetição do MESMO código enquanto ele fica à frente da
  // câmara, e contra duas leituras concorrentes em cima da mesma frame.
  const lastReadRef = useRef<{ text: string; at: number }>({ text: '', at: 0 });
  const isHandlingScanRef = useRef(false);

  const [isTabHidden, setIsTabHidden] = useState(false);
  const [isInactive, setIsInactive] = useState(false);
  const inactivityTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  // Refs para as funções mais recentes (o efeito de mount roda uma única vez)
  const resetInactivityTimeoutRef = useRef<() => void>(() => {});
  const stopScannerRef = useRef<() => Promise<void>>(async () => {});
  const isInactiveRef = useRef(false);
  // Retomada automática do arranque (A9): tentativas feitas desde a última
  // câmara viva, o temporizador pendente e o arranque mais recente — o
  // temporizador não pode chamar uma versão antiga do callback.
  const rescanAttemptsRef = useRef(0);
  const rescanTimerRef = useRef<NodeJS.Timeout | null>(null);
  const startScannerRef = useRef<() => Promise<void>>(async () => {});
  // A9b — instante do primeiro quadro sem recorte desta série, a trava de
  // «já rearmou nesta série» e se a câmara já está viva (o arranque não conta).
  const noRegionSinceRef = useRef<number | null>(null);
  const noRegionRearmedRef = useRef(false);
  const cameraLiveRef = useRef(false);
  // Captura 11 — quantos quadros seguidos têm o mesmo motivo de falha e quando
  // foi o último estímulo, para o som/vibração seguir o motivo e não o quadro.
  const missFeedbackRef = useRef<{ kind: 'noRegion' | 'decodeFailed'; frames: number } | null>(null);
  const lastMissFeedbackAtRef = useRef(0);
  // A9b — há um rearme à espera de veredicto: a próxima leitura conta como
  // «resolveu». Só uma leitura o fecha; mais quadros sem recorte não o fecham.
  const noRegionRearmPendingRef = useRef(false);
  // Captura 2 — relógio da espera: abre no primeiro quadro com recorte válido
  // que o ZXing não descodificou e fecha na leitura confirmada.
  const firstUndecodedAtRef = useRef<number | null>(null);
  const isPausedRef = useRef(isPaused);
  const isTabHiddenRef = useRef(isTabHidden);
  useEffect(() => {
    resetInactivityTimeoutRef.current = resetInactivityTimeout;
    stopScannerRef.current = stopScanner;
    isInactiveRef.current = isInactive;
    isPausedRef.current = isPaused;
    isTabHiddenRef.current = isTabHidden;
    startScannerRef.current = startScanner;
    torchRef.current = torch;
    onScanRef.current = onScan;
    scanContextRef.current = scanContext;
    unitRef.current = unit;
  });

  useEffect(() => {
    isMounted.current = true;
    
    const handleEvents = () => {
      // REGRA DE OURO: Resume scanner ao voltar para o app/aba
      if (!document.hidden && isMounted.current) {
        setIsTabHidden(false);
        resetInactivityTimeoutRef.current();
        // Garantir que tente reiniciar se estava em standby automático
        if (isInactiveRef.current) setIsInactive(false);
      } else {
        setIsTabHidden(true);
      }
    };

    document.addEventListener("visibilitychange", handleEvents);
    window.addEventListener("focus", handleEvents);

    // RESET INICIAL: Garante que o timer comece no mount
    resetInactivityTimeoutRef.current();

    return () => {
      isMounted.current = false;
      document.removeEventListener("visibilitychange", handleEvents);
      window.removeEventListener("focus", handleEvents);
      if (inactivityTimeoutRef.current) clearTimeout(inactivityTimeoutRef.current);
      if (rescanTimerRef.current) clearTimeout(rescanTimerRef.current);
      // Garantir que o track pare ao desmontar para economizar bateria
      stopScannerRef.current();
      if (trackRef.current) {
        trackRef.current.stop();
        trackRef.current = null;
      }
    };
  }, []);

  const resetInactivityTimeout = useCallback(() => {
    if (inactivityTimeoutRef.current) clearTimeout(inactivityTimeoutRef.current);
    if (isInactive) setIsInactive(false);
    
    // Se estiver em modo de economia, o timeout é mais curto (1 min vs 3 min)
    inactivityTimeoutRef.current = setTimeout(() => {
      if (isMounted.current) setIsInactive(true);
    }, batterySaver ? 60000 : 180000);
  }, [batterySaver, isInactive]);

  // Reset timeout em interações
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

  const playBeep = useCallback(() => {
    playScanFeedback(scanFeedbackMode, batterySaver);
  }, [scanFeedbackMode, batterySaver]);

  // O html5-qrcode 2.3.x não expõe o MediaStreamTrack — `getRunningTrack()`
  // não existe na classe (existem `getRunningTrackCapabilities`, settings e
  // `applyVideoConstraints`). O track real está no `srcObject` do <video> que
  // a biblioteca cria dentro de #reader; é sobre ele que a lanterna, o zoom e
  // o foco têm de ser aplicados.
  const getVideoTrack = useCallback((): MediaStreamTrack | null => {
    if (trackRef.current && trackRef.current.readyState === 'live') {
      return trackRef.current;
    }
    const video = document.querySelector<HTMLVideoElement>('#reader video');
    const stream = video?.srcObject as MediaStream | null;
    const track = stream?.getVideoTracks?.()[0] ?? null;
    if (track) trackRef.current = track;
    return track;
  }, []);

  /**
   * Zoom digital, para quando o track não expõe `zoom` — o que acontece na
   * WebView do Android (Capacitor): nem `getCapabilities()` nem a constraint
   * `advanced` o suportam, e o controlo ficava desactivado a 40% de opacidade.
   * O vídeo é desenhado `factor` vezes maior e centrado e a região de leitura
   * (que o html5-qrcode recorta no sistema de coordenadas do vídeo) é centrada
   * no mesmo ponto: a caixa azul mostra o que é descodificado e as barras
   * chegam ao leitor com mais píxeis, em vez de reduzidas à largura do ecrã.
   * A largura/altura da região não mudam (o canvas de descodificação é fixo).
   *
   * Só é aplicado quando a região existe: ampliar a imagem sem deslocar o
   * recorte faria o leitor descodificar uma zona diferente da que o utilizador
   * vê — pior do que não ter zoom. Devolve `false` sem tocar em nada nesse caso.
   */
  const applySoftwareZoom = useCallback((factor: number): boolean => {
    // `qrRegion` é o recorte usado em cada leitura e o único ponto que alinha a
    // descodificação com a imagem ampliada. Não é API pública: a guarda valida
    // a forma para que uma subida do html5-qrcode desactive o zoom em vez de
    // deixar a imagem ampliada a descodificar outra zona.
    const region = (scannerRef.current as unknown as { qrRegion?: unknown } | null)?.qrRegion;
    const reader = document.getElementById('reader');
    const viewportWidth = reader?.clientWidth ?? 0;
    const viewportHeight = reader?.clientHeight ?? 0;
    if (!reader || !isUsableQrRegion(region) || !viewportWidth || !viewportHeight) {
      logger.warn('>>> [Scanner] Zoom digital indisponível: região de leitura ausente ou inválida, ou viewfinder sem tamanho');
      return false;
    }

    const zoom = clampSoftwareZoom(factor);
    const { x, y } = centerRegionForSoftwareZoom({
      viewportWidth,
      viewportHeight,
      regionWidth: region.width,
      regionHeight: region.height,
      factor: zoom
    });
    reader.style.setProperty('--scanner-zoom', String(zoom));
    region.x = x;
    region.y = y;
    return true;
  }, []);

  // O zoom do hardware é reportado em valores do sensor (por vezes 100–400,
  // não 1–8), com um `step` próprio. Guardar o intervalo real evita pedir
  // valores que o dispositivo ignora.
  const initZoom = useCallback((track: MediaStreamTrack, capabilities: ExtendedCameraCapabilities) => {
    // Um reinício da câmara (standby térmico, troca de câmara) não pode apagar
    // o factor que o auditor escolheu: repõe-se o do modo em uso.
    const savedFactor = loadScannerZoomFactor(mode);
    const caps = capabilities.zoom;
    if (caps && caps.max > caps.min) {
      const { min, max } = caps;
      const step = caps.step && caps.step > 0 ? caps.step : (max - min) / 100;
      setZoomRange({ min, max, step });
      const settings = track.getSettings() as MediaTrackSettings & { zoom?: number };
      const currentZoom = typeof settings.zoom === 'number' ? settings.zoom : min;
      // O guardado é o factor relativo (1x = mínimo), não o valor cru do
      // sensor — o mesmo telemóvel pode ter um intervalo 100–400.
      const targetZoom = savedFactor === null
        ? currentZoom
        : Math.max(min, Math.min(max, min * savedFactor));
      setZoomLevel(targetZoom);
      setZoomMode('hardware');
      if (savedFactor !== null && targetZoom !== currentZoom) {
        void track.applyConstraints({
          advanced: [{ zoom: targetZoom }]
        } as unknown as MediaTrackConstraints).catch(() => {});
      }
      return;
    }

    setZoomRange({ min: SOFTWARE_ZOOM_MIN, max: SOFTWARE_ZOOM_MAX, step: SOFTWARE_ZOOM_STEP });
    const factor = savedFactor === null
      ? SOFTWARE_ZOOM_MIN
      : clampSoftwareZoom(savedFactor);
    setZoomLevel(factor);
      // Sem região de leitura não há zoom digital honesto: o controlo fica
      // desactivado em vez de ampliar a imagem sem ampliar a leitura.
      // O padrão é 1.0x (o mínimo): 1.5x só quando o operador o guarda. Se a
      // região não existir, o leitor volta a NÃO ter zoom digital — o zoom
      // inicial do modo continua a ser o que `setZoomLevel` já fixou.
      setZoomMode(applySoftwareZoom(factor) ? 'software' : null);
  }, [applySoftwareZoom, mode]);

  const applyTorch = useCallback(async (enabled: boolean): Promise<boolean> => {
    const track = getVideoTrack();
    if (!track) return false;
    if (!getTrackCapabilities(track).torch) return false;
    await track.applyConstraints({
      advanced: [{ torch: enabled }]
    } as unknown as MediaTrackConstraints);
    return true;
  }, [getVideoTrack]);

  const stopScanner = useCallback(() => {
    // Duas paragens não podem correr em paralelo sobre a mesma instância: a
    // segunda recebe a promessa da primeira, para que quem espera saiba quando
    // a câmara ficou mesmo livre.
    if (stopPromiseRef.current) return stopPromiseRef.current;

    const paragem = (async () => {
      cameraLiveRef.current = false;
      noRegionSinceRef.current = null;
      // Se estiver iniciando, espera um pouco para não interromper o play()
      if (isStartingRef.current) {
        await new Promise(resolve => setTimeout(resolve, 800));
      }

      if (scannerRef.current) {
        isStoppingRef.current = true;
        try {
          logger.info(">>> [Scanner] Parando câmera...");
          await scannerRef.current.stop();
          scannerRef.current = null;

          if (trackRef.current) {
            trackRef.current.stop();
            trackRef.current = null;
          }
          // Pequeno delay para o hardware liberar a câmera
          await new Promise(resolve => setTimeout(resolve, 300));
        } catch (err) {
          logger.warn("Scanner stop error (might already be stopped)", err);
          scannerRef.current = null;
        } finally {
          isStoppingRef.current = false;
          logger.info(">>> [Scanner] Câmera parada.");
        }
      }
    })();

    stopPromiseRef.current = paragem;
    const limpar = () => {
      stopPromiseRef.current = null;
    };
    void paragem.then(limpar, limpar);
    return paragem;
  }, []);

  /**
   * A9 — agenda uma retomada do arranque. Devolve `false` quando já não há
   * tentativa possível: o ecrã fica com o erro real e o botão manual.
   */
  const scheduleRescan = useCallback((detail?: string): boolean => {
    if (rescanTimerRef.current) return true;
    if (rescanAttemptsRef.current >= RESCAN_MAX_ATTEMPTS) return false;

    // Aviso imediato: o operador vê que o leitor vai voltar sozinho.
    setError(
      detail ? `${detail} · a retomar automaticamente…` : 'Câmera indisponível — a retomar automaticamente…'
    );

    rescanTimerRef.current = setTimeout(() => {
      rescanTimerRef.current = null;
      // Pausado, em segundo plano ou parado por inatividade: a retomada é
      // cancelada, não adiada — e não gasta orçamento, porque a tentativa só
      // é contada quando chega mesmo a arrancar.
      if (!isMounted.current || isPausedRef.current || isTabHiddenRef.current || isInactiveRef.current) return;

      rescanAttemptsRef.current += 1;
      // Captura 5 — conta aqui, e não quando a retomada é agendada: uma
      // retomada cancelada por pausa/segundo plano não gastou orçamento nem
      // aconteceu, e o painel não deve dizer que aconteceu.
      recordCameraRescan();
      logger.warn(`>>> [Scanner] Câmara indisponível; a retomar (tentativa ${rescanAttemptsRef.current}/${RESCAN_MAX_ATTEMPTS})`);
      void startScannerRef.current();
    }, RESCAN_DELAY_MS);

    return true;
  }, []);

  // Uma só porta para o diagnóstico: classifica, guarda no ring e atualiza a
  // linha do rodapé. As duas chamadas (leitura recusada pelo banco e quadro sem
  // descodificação) passam por aqui, para a linha nunca ficar dessincronizada.
  const recordAttempt = useCallback(
    (decoded: boolean) => {
      const attempt = classifyScanAttempt({
        region: (scannerRef.current as unknown as { qrRegion?: unknown } | null)?.qrRegion ?? undefined,
        mode: mode === ScannerMode.QRCODE ? 'QRCODE' : 'BARCODE',
        profile: batterySaver ? 'saver' : 'performance',
        decodeFps: batterySaver ? 8 : 10,
        decoded
      });
      recordScanAttempt(attempt);
      setLastScanAttempt(attempt);

      // Captura 11 — o operador aponta e não lê o rodapé: o desfecho passa a
      // ter estímulo próprio. Só ao segundo quadro seguido com o mesmo motivo
      // (no arranque o primeiro quadro ainda não tem recorte e apitar era
      // ruído) e só fora do cooldown — uma série longa avisa uma vez.
      const motivo =
        attempt.outcome === 'noRegion' || attempt.outcome === 'decodeFailed' ? attempt.outcome : null;
      if (motivo === null) {
        // `decoded` (e `regionTooSmall`, que é do zoom) fecham a série.
        missFeedbackRef.current = null;
      } else {
        const frames =
          missFeedbackRef.current?.kind === motivo ? missFeedbackRef.current.frames + 1 : 1;
        missFeedbackRef.current = { kind: motivo, frames };
        const agora = Date.now();
        if (
          frames === MISS_FEEDBACK_FRAMES &&
          agora - lastMissFeedbackAtRef.current >= MISS_FEEDBACK_COOLDOWN_MS
        ) {
          lastMissFeedbackAtRef.current = agora;
          playScanFeedback(scanFeedbackMode, batterySaver, motivo);
        }
      }

      // Captura 2 — recorte válido e o ZXing sem texto: aqui começa a espera que
      // a próxima leitura vai medir. `regionTooSmall` e `noRegion` ficam de fora:
      // aí o problema é de zoom/pipeline, não de o código não se deixar ler.
      if (attempt.outcome === 'decodeFailed' && firstUndecodedAtRef.current === null) {
        firstUndecodedAtRef.current = Date.now();
      }

      // `decodeFailed` e `regionTooSmall` têm recorte: o problema é
      // enquadramento ou zoom, do operador — não se reinicia a câmara.
      if (attempt.outcome !== 'noRegion') {
        noRegionSinceRef.current = null;
        noRegionRearmedRef.current = false;
        return;
      }

      // A9b — sem recorte não há imagem para o ZXing: o pipeline está partido,
      // não a pontaria. O relógio só corre com a câmara viva: os primeiros
      // quadros do arranque ainda não têm recorte e não podem disparar o
      // reinício. Rearma-se uma vez por série (nunca em ciclo).
      if (!cameraLiveRef.current) return;
      if (noRegionSinceRef.current === null) noRegionSinceRef.current = Date.now();
      if (Date.now() - noRegionSinceRef.current < NO_REGION_REARM_DELAY_MS) return;
      if (noRegionRearmedRef.current) return;
      // Pausado, em segundo plano ou inativo: rearmar agora gastaria sensor
      // para nada. A trava fica em aberto para a próxima tentativa.
      if (!isMounted.current || isPausedRef.current || isTabHiddenRef.current || isInactiveRef.current) return;

      noRegionRearmedRef.current = true;
      // Contador de sessão: é o que dá dados de campo sobre o limiar de tempo.
      recordNoRegionRearm();
      noRegionRearmPendingRef.current = true;
      // O rearme reinicia o pipeline: a espera medida recomeça do zero, senão o
      // tempo do arranque entrava na conta como se fosse o operador a demorar.
      firstUndecodedAtRef.current = null;
      logger.warn(
        `>>> [Scanner] ${NO_REGION_REARM_DELAY_MS} ms sem recorte; a rearmar a câmara uma vez (A9b)`
      );
      void stopScannerRef.current().then(() => startScannerRef.current());
    },
    [mode, batterySaver, scanFeedbackMode]
  );

  const startScanner = useCallback(async () => {
    if (isStoppingRef.current) {
      // Se estiver parando, espera um pouco e tenta de novo
      setTimeout(startScanner, 100);
      return;
    }

    // Uma paragem em curso só liberta `scannerRef` a meio do caminho. Decidir
    // agora que «já está a correr» deixaria a câmara fechada sem ninguém a
    // reabrir — o efeito de arranque não volta a correr sozinho. Espera-se o
    // desfecho e decide-se com o estado real.
    if (stopPromiseRef.current) {
      await stopPromiseRef.current;
    }

    // Se já estiver rodando no mesmo modo, não faz nada
    if (scannerRef.current && currentModeRef.current === mode) return;

    // Se o modo mudou ou já existe uma instância, limpa antes
    if (scannerRef.current) {
      await stopScanner();
    }

    // No ambiente nativo do Capacitor, solicita a permissão de forma ativa antes de iniciar a captura
    if (typeof window !== 'undefined' && 'Capacitor' in window) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const Cap = (window as any).Capacitor;
      if (Cap.isNativePlatform()) {
        try {
          const { Camera } = await import('@capacitor/camera');
          const perms = await Camera.requestPermissions();
          if (perms.camera !== 'granted') {
            setError("Para usar esta função, ative a câmera nas configurações do Android.");
            setIsLoading(false);
            return;
          }
        } catch (perErr) {
          logger.warn(">>> [Scanner] Erro ao requisitar permissões do Capacitor:", perErr);
        }
      }
    }

    currentModeRef.current = mode;
    cameraLiveRef.current = false;
    noRegionSinceRef.current = null;

    const isBarcode = mode === ScannerMode.BARCODE;

    const formats = isBarcode
      ? [
          Html5QrcodeSupportedFormats.CODE_128,
          Html5QrcodeSupportedFormats.EAN_13,
          Html5QrcodeSupportedFormats.EAN_8,
          Html5QrcodeSupportedFormats.CODE_39,
          Html5QrcodeSupportedFormats.UPC_A,
          Html5QrcodeSupportedFormats.UPC_E
        ]
      : [Html5QrcodeSupportedFormats.QR_CODE];

    const profile = batterySaver ? SCAN_PROFILES.saver : SCAN_PROFILES.performance;

    const config = {
      // 2 leituras/s (o valor anterior) davam ~2 hipóteses de descodificar por
      // segundo: um Code 128 pequeno só era lido com a mão parada. 10 leituras/s
      // é o que torna a leitura utilizável em movimento.
      fps: profile.decodeFps,
      // A área descodificada é o `qrbox`: o canvas nasce com
      // `qrRegion.width × qrRegion.height`. Em 280×95 um Code 128 chegava ao
      // ZXing com ~1–2 px por módulo e só era lido com a etiqueta
      // perfeitamente emoldurada. Nos barras a caixa passa a usar a largura do
      // viewfinder e 200 px de altura (~2,6× mais píxeis de canvas).
      // É uma função, e não um objecto medido aqui: neste ponto o viewfinder
      // ainda não tem layout (chegava a 0 e a caixa caía na largura da janela);
      // a função é chamada quando o vídeo está pronto, com a largura real. A
      // rede (mínimo 180 px) impede um canvas de 0 px, que não descodifica
      // nada sem erro visível. A caixa azul do ecrã usa a mesma medida
      // (`w-full h-[200px]`), para marcar a zona descodificada.
      qrbox: isBarcode
        ? (viewfinderWidth: number) => ({
            width: Math.max(180, Math.round(viewfinderWidth || 0)),
            height: BARCODE_BOX_HEIGHT
          })
        : { width: 250, height: 250 },
      aspectRatio: window.innerHeight > window.innerWidth ? 0.5625 : 1.7777778,
      // Não gasta metade dos quadros a testar a imagem espelhada: a câmara é
      // sempre a traseira (facingMode environment).
      disableFlip: true,
      videoConstraints: {
        facingMode: "environment",
        // 1280x720: a resolução de captura que lia bem e que não aquece o
        // sensor como 1080p (ver SCAN_PROFILES).
        width: { ideal: profile.width },
        height: { ideal: profile.height },
        // A cadência da câmara deixa de ser 30 fps: o sensor produz o que a
        // descodificação consome (15 fps) e o aparelho deixa de aquecer por
        // frames que ninguém lê.
        frameRate: { ideal: profile.captureFps }
      }
    };

    try {
      setIsLoading(true);
      setError(null);
      isStartingRef.current = true;

      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        throw new Error("Seu navegador não suporta acesso à câmera ou você está em uma conexão não segura (HTTPS necessário).");
      }

      // Pequeno delay para garantir que o DOM está pronto
      await new Promise(resolve => setTimeout(resolve, 500));
      if (!isMounted.current) return;
      
      // Um reinício recria o vídeo e recalcula a região de leitura: o zoom
      // digital (CSS `--scanner-zoom`) não pode sobreviver ao arranque. O
      // controlo fica inactivo até `initZoom` voltar a decidir o modo.
      document.getElementById('reader')?.style.removeProperty('--scanner-zoom');
      setZoomMode(null);
      setZoomLevel(1);
      // Um arranque novo abre uma sessão de leitura nova: o aviso E o texto
      // retido morrem juntos, senão ficava uma gravação pendente invisível.
      setScanFailure(null);
      setRetainedRead(null);

      // `formatsToSupport` pertence ao construtor do Html5Qrcode: passado ao
      // `start()` era simplesmente ignorado. Ficamos no descodificador ZXing, o
      // caminho que lia: com o BarcodeDetector nativo ligado
      // (`useBarCodeDetectorIfSupported`) esta WebView deixou de devolver
      // detecções de códigos 1D e a leitura ficou cega.

      const html5QrCode = new Html5Qrcode("reader", {
        verbose: false,
        formatsToSupport: formats
      });
      scannerRef.current = html5QrCode;

      const onScanSuccess = async (decodedText: string) => {
        if (!isMounted.current) return;
        // Uma leitura em curso (consulta à base) e o mesmo código dentro da
        // janela de guarda não voltam a apitar nem a reabrir a consulta.
        if (isHandlingScanRef.current) return;
        const now = Date.now();
        // Etapa 7 — a comparação é pela etiqueta normalizada.
        const etiqueta = normalizeScanLabel(decodedText);
        const isRepeat = etiqueta === lastReadRef.current.text
          && now - lastReadRef.current.at < REPEAT_SCAN_GUARD_MS;
        if (isRepeat) return;
        lastReadRef.current = { text: etiqueta, at: now };
        // Captura 2b/2c — a medição abre na descodificação e só é fechada
        // quando o consumidor confirmar a gravação com `true`. As fases que o
        // `handleScan` marcar ficam em buffer até lá: total e fases têm o
        // mesmo n, mesmo quando a leitura é descartada ou recusada.
        beginConfirmationMeasure(Date.now());
        isHandlingScanRef.current = true;
        // A9b — leitura confirmada prova que há recorte: a série sem recorte
        // terminou e uma próxima pode voltar a rearmar.
        noRegionSinceRef.current = null;
        noRegionRearmedRef.current = false;
        // E, se havia um rearme à espera de veredicto, esta leitura fecha-o.
        if (noRegionRearmPendingRef.current) {
          noRegionRearmPendingRef.current = false;
          recordNoRegionRearmResolved();
        }
        // Captura 2 — a espera terminou: guarda quanto tempo o operador levou.
        if (firstUndecodedAtRef.current !== null) {
          recordReadLatency(Date.now() - firstUndecodedAtRef.current);
          firstUndecodedAtRef.current = null;
        }

        resetInactivityTimeout();

        // PESIMISMO SAUDÁVEL: Só apita e brilha se o banco aceitar
        setScanFailure(null);
        setRetainedRead(null);
        setIsFailureFlashing(false);
        /**
         * Uma só saída de «lido, não gravado»: sinal, cartão e texto retido,
         * igual ao leitor nativo. O flash vermelho é só da recusa: numa leitura
         * sem gravação nada falhou.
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
        try {
          const desfecho = await onScanRef.current(decodedText);
          const resultado = classifyReadingOutcome(desfecho);
          if (resultado === 'panel') {
            // O painel explica o que aconteceu: o cartão âmbar diria o
            // contrário, por isso fica calado.
            discardConfirmationMeasure();
            lastReadRef.current = { text: '', at: 0 };
            return;
          }
          if (resultado === 'refused' || resultado === 'unsaved') {
            // A base recusou, ou a leitura não gravou. «Lido!» aqui diria o
            // contrário do que aconteceu.
            discardConfirmationMeasure();
            if (resultado === 'refused') recordReadingRefused();
            marcarNaoGravado(motivoDaNaoGravacao(resultado), resultado);
            return;
          }

          // Captura 2b/2c — só `saved` é gravação confirmada. A leitura que só
          // preenche um campo da consulta ou da rotulagem mantém o sinal de
          // leitura, mas não entra nas amostras: o total e as fases ficam com o
          // mesmo n.
          if (resultado === 'saved') {
            recordReadingSaved();
            recordStartToFirstRead();
            commitConfirmationMeasure(Date.now());
          } else {
            discardConfirmationMeasure();
          }

          // FEEDBACK CONFIRMADO PELO BANCO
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
          logger.error(">>> [SCAN] Falha na persistência pós-scan:", err);
          recordReadingRefused();
          discardConfirmationMeasure();
          if (!isMounted.current) return;
          // O código foi descodificado mas o banco recusou a gravação. Um
          // "Lido!" verde aqui faria o operador seguir para o próximo item com
          // este por gravar. O mesmo código pode voltar a ser lido de
          // imediato: a janela de guarda existe contra repetições do MESMO
          // ecrã, não contra uma nova tentativa de gravação.
          lastReadRef.current = { text: '', at: 0 };
          const reason = err instanceof Error ? err.message : String(err ?? '').trim();
          setIsFailureFlashing(true);
          setTimeout(() => {
            if (isMounted.current) setIsFailureFlashing(false);
          }, 700);
          setScanFailure(reason || 'O registro não foi gravado na base local.');
          // O texto está descodificado e em memória neste instante: retê-lo é o
          // que poupa ao operador voltar a apontar para o mesmo código.
          setRetainedRead({ text: decodedText, context: scanContextRef.current });
          // Diário de Bordo: a falha fica registada com o contrato e a unidade.
          registarFalhaDeLeitura(
            decodedText,
            reason || 'O registro não foi gravado na base local.',
            origemDaLeitura(unitRef.current)
          );

          recordAttempt(true);
        } finally {
          isHandlingScanRef.current = false;
        }
      };

      const onScanFailure = () => {
        // Ignora erros de leitura contínua da câmara (o do scanner é o callback
        // do html5-qrcode, que é chamado em cada quadro sem descodificação).
        if (!isMounted.current) return;

        recordAttempt(false);
      };

      // Tenta iniciar com a câmera selecionada ou facingMode
      try {
        // Se já temos câmeras listadas, usamos o index
        const camarasConhecidas = availableCamerasRef.current;
        const indiceActual = currentCameraIndexRef.current;
        if (camarasConhecidas.length > 0 && indiceActual !== -1 && camarasConhecidas[indiceActual]) {
          await html5QrCode.start(
            camarasConhecidas[indiceActual].id,
            config,
            onScanSuccess,
            onScanFailure
          );
        } else {
          // Caso contrário, tenta o padrão ou busca câmeras
          const cameras = await Html5Qrcode.getCameras().catch(() => []);
          if (isMounted.current && cameras.length > 0) {
            // Inicia com a última câmera (geralmente a traseira principal). A
            // ref é a fonte do arranque; o estado só informa a UI (e o botão de
            // troca passa a existir).
            const lastIndex = cameras.length - 1;
            availableCamerasRef.current = cameras;
            currentCameraIndexRef.current = lastIndex;
            setAvailableCameras(cameras);
            setCurrentCameraIndex(lastIndex);
            await html5QrCode.start(cameras[lastIndex].id, config, onScanSuccess, onScanFailure);
          } else {
            // Fallback para facingMode se getCameras falhar ou não retornar nada
            await html5QrCode.start(
              { facingMode: "environment" },
              config,
              onScanSuccess,
              onScanFailure
            );
          }
        }
      } catch (e) {
        logger.warn("Scanner start failed", e);
        throw e;
      }

      setIsLoading(false);
      isStartingRef.current = false;
      cameraLiveRef.current = true;
      // Etapa 1 — aqui começa a espera do operador pela primeira leitura.
      markReaderOpened();

      // Câmara viva: a contagem de retomadas volta a zero (A9).
      rescanAttemptsRef.current = 0;
      if (rescanTimerRef.current) {
        clearTimeout(rescanTimerRef.current);
        rescanTimerRef.current = null;
      }
      setError(null);

      if (!isMounted.current) {
        await html5QrCode.stop().catch(() => {});
        return;
      }

      // Capacidades reais do track: foco contínuo, zoom e lanterna. A versão
      // anterior chamava `getRunningTrack()` (que não existe no html5-qrcode),
      // a excepção era apanhada e o track nunca era guardado — nem a lanterna
      // nem o zoom chegavam a ser aplicados.
      try {
        await new Promise(resolve => setTimeout(resolve, 400));
        if (!isMounted.current) return;

        const track = getVideoTrack();
        if (track) {
          const capabilities = getTrackCapabilities(track);

          // Foco contínuo: a imagem desfocada era a causa mais comum de um
          // código visível não ser lido.
          if (capabilities.focusMode?.includes('continuous')) {
            await track
              .applyConstraints({ advanced: [{ focusMode: 'continuous' }] } as unknown as MediaTrackConstraints)
              .catch(() => {});
          }

          initZoom(track, capabilities);

          // Um reinício/troca de câmara desliga a lanterna no hardware.
          if (torchRef.current === 'on') {
            await applyTorch(true).catch(() => false);
          }
        } else {
          setZoomMode(null);
          setTorchSupported(false);
        }
      } catch (e) {
        logger.warn("Capability check failed", e);
      }

    } catch (err) {
      isStartingRef.current = false;
      cameraLiveRef.current = false;
      noRegionSinceRef.current = null;

      // A instância que falhou fica meio-aberta: `scannerRef` já apontava para
      // ela e a guarda de arranque devolvia cedo em qualquer nova tentativa,
      // por isso a retomada automática (A9) nunca chegaria a correr.
      const failedScanner = scannerRef.current;
      scannerRef.current = null;
      if (failedScanner) {
        await failedScanner.stop().catch(() => {});
      }
      if (trackRef.current) {
        trackRef.current.stop();
        trackRef.current = null;
      }

      if (isMounted.current) {
        logger.error("Scanner start error", err);
        // A lib rejeita ora com Error, ora com string ("NotAllowedError: ...");
        // sem ler a string o utilizador só via a mensagem genérica.
        const errMsg = err instanceof Error ? err.message : typeof err === 'string' ? err : '';
        const errLower = errMsg.toLowerCase();
        const isPermissionDenied = errLower.includes("permission") || errLower.includes("not allowed") || errLower.includes("denied");
        const isMissingCamera = errLower.includes("not found") || errLower.includes("no camera") || errLower.includes("devices not found") || errLower.includes("overconstrained");
        // Nem tudo o que falha no arranque melhora a repetir: API ausente,
        // contexto inseguro (HTTP) ou falha de enumeração não ficam verdes por
        // insistência. Gastar aqui as 3 retomadas é ruído no ecrã e bateria
        // sem retorno — fica o erro real e o botão manual.
        const isUnsupportedEnvironment =
          errLower.includes("not supported") ||
          errLower.includes("notsupported") ||
          errLower.includes("insecure") ||
          errLower.includes("not secure") ||
          errLower.includes("securityerror") ||
          errLower.includes("enumerationerror") ||
          errLower.includes("não suporta acesso à câmera") ||
          errLower.includes("conexão não segura");
        if (isPermissionDenied) {
          setError("Câmera bloqueada. Autorize o acesso nas permissões do navegador/aparelho e tente novamente.");
        } else if (isMissingCamera) {
          setError("Nenhuma câmera encontrada neste dispositivo. Use 'Digitar Código Manualmente'.");
        } else {
          setError(errMsg || "Erro ao acessar câmera. Verifique as permissões de hardware.");
        }
        setIsLoading(false);
        // Permissão negada, aparelho sem câmara e ambiente sem suporte não se
        // resolvem sozinhos: esses erros exigem o utilizador e não são
        // retomados (A9).
        if (!isPermissionDenied && !isMissingCamera && !isUnsupportedEnvironment) {
          scheduleRescan(errMsg || 'Erro ao acessar câmera.');
        } else {
          // Erro permanente: orçamento reposto para que um «Tentar Novamente»
          // depois de o utilizador corrigir (permissão, HTTPS, câmara ligada)
          // volte a ter as 3 tentativas.
          rescanAttemptsRef.current = 0;
        }
      }
    }
    // `onScan` de fora: lido por `onScanRef` dentro de `onScanSuccess`, para a
    // câmara não reiniciar quando o callback do inventário muda de identidade.
  }, [mode, batterySaver, scanFeedbackMode, playBeep, resetInactivityTimeout, stopScanner, getVideoTrack, initZoom, applyTorch, scheduleRescan, recordAttempt]);

  useEffect(() => {
    if (!isPaused && !isTabHidden && !isInactive) {
      startScanner();
    } else {
      stopScanner();
    }
    return () => {
      stopScanner();
    };
  }, [startScanner, stopScanner, isPaused, isTabHidden, isInactive]);

  // A lanterna é uma capacidade do track: o track só existe depois de a câmara
  // arrancar e é substituído a cada reinício/troca. Por isso a aplicação é
  // repetida quando o estado de carregamento ou a câmara mudam.
  useEffect(() => {
    let cancelled = false;

    const syncTorch = async () => {
      if (isLoading) return; // espera pelo novo track

      const track = getVideoTrack();
      if (!track) {
        if (!cancelled) setTorchSupported(false);
        return;
      }

      const capabilities = getTrackCapabilities(track);
      if (!capabilities.torch) {
        if (!cancelled) setTorchSupported(false);
        if (torch === 'on') logger.warn(">>> [Scanner] Lanterna não suportada por esta câmera");
        return;
      }

      if (!cancelled) setTorchSupported(true);
      try {
        await track.applyConstraints({
          advanced: [{ torch: torch === 'on' }]
        } as unknown as MediaTrackConstraints);
        logger.info(`>>> [Scanner] Lanterna: ${torch}`);
      } catch (e) {
        logger.warn(">>> [Scanner] Falha ao aplicar a lanterna", e);
        if (!cancelled) setTorchSupported(false);
      }
    };

    syncTorch();
    return () => { cancelled = true; };
  }, [torch, isLoading, currentCameraIndex, getVideoTrack]);

  // Captura 3 — o contexto onde a leitura seria gravada mudou (outra unidade ou
  // outro local): o texto retido descreve um sítio que já não é o actual, e
  // repetir ali gravaria o item no inventário errado. Morre com o aviso.
  useEffect(() => {
    if (retainedRead && !retainedForContext) {
      setRetainedRead(null);
      setScanFailure(null);
    }
  }, [retainedRead, retainedForContext]);

  // A troca de câmara repete o que o efeito fazia quando o índice estava nas
  // dependências do arranque — mas só quando o operador a pede, e pela ordem
  // certa: primeiro fecha, depois abre.
  const switchCamera = async () => {
    const cameras = availableCamerasRef.current;
    if (cameras.length < 2) return;

    const nextIndex = (currentCameraIndexRef.current + 1) % cameras.length;
    currentCameraIndexRef.current = nextIndex;
    setCurrentCameraIndex(nextIndex);

    setIsLoading(true);
    await stopScanner();
    await startScannerRef.current();
  };

  /**
   * Captura 3 — repetir a gravação do texto retido, sem câmara pelo meio. O
   * caminho é o mesmo `onScan` da leitura directa: a confirmação (som, flash e
   * «Lido!») só acontece se o banco aceitar, e uma nova recusa mantém o texto
   * retido para outra tentativa.
   */
  const retryScan = async () => {
    // `retainedForContext` é a regra única: fora do contexto da leitura não há
    // nada a repetir (e o botão nem chega a existir).
    const retained = retainedForContext;
    if (!retained) return;

    setScanFailure(null);
    try {
      const desfecho = await onScanRef.current(retained.text, { repeticao: true });
      const resultado = classifyReadingOutcome(desfecho);
      if (resultado === 'panel') {
        // A repetição voltou a abrir o painel: ele explica-se sozinho.
        lastReadRef.current = { text: '', at: 0 };
        return;
      }
      if (resultado === 'refused' || resultado === 'unsaved') {
        // Nada foi gravado, logo nada a confirmar. O texto continua retido e o
        // aviso diz o motivo real, escrito por quem recusou.
        if (resultado === 'refused') recordReadingRefused();
        playScanFeedback(scanFeedbackMode, batterySaver, feedbackForOutcome(resultado));
        // O mesmo texto da leitura directa: o motivo de quem recusou ou, sem
        // ele, o texto da recusa; numa leitura sem gravação, «lido, não gravado».
        setScanFailure(motivoDaNaoGravacao(resultado));
        return;
      }
      // O mesmo que na leitura directa: só `saved` conta como gravação. A
      // leitura que só preenche um campo da consulta ou da rotulagem dá o
      // sinal de leitura, mas não entra no contador de gravadas.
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
      logger.error('>>> [SCAN] Falha na repetição da gravação:', err);
      recordReadingRefused();
      if (!isMounted.current) return;
      const reason = err instanceof Error ? err.message : String(err ?? '').trim();
      setIsFailureFlashing(true);
      setTimeout(() => {
        if (isMounted.current) setIsFailureFlashing(false);
      }, 700);
      setScanFailure(reason || 'O registro não foi gravado na base local.');
    }
  };

  const applyZoom = useCallback(async (nextZoom: number) => {
    const track = getVideoTrack();
    if (!track) return;

    const { min, max } = zoomRange;
    const clamped = Math.max(min, Math.min(max, nextZoom));
    try {
      await track.applyConstraints({
        advanced: [{ zoom: clamped }]
      } as unknown as MediaTrackConstraints);
      // Lê o valor realmente aceite pelo hardware (arredondado ao step do sensor).
      const applied = (track.getSettings() as MediaTrackSettings & { zoom?: number }).zoom;
      const appliedZoom = typeof applied === 'number' ? applied : clamped;
      setZoomLevel(appliedZoom);
      // Guarda o factor relativo: é isto que sobrevive ao reinício da câmara.
      saveScannerZoomFactor(mode, zoomRange.min > 0 ? appliedZoom / zoomRange.min : appliedZoom);
    } catch (e) {
      logger.warn(">>> [Scanner] Zoom falhou", e);
    }
  }, [getVideoTrack, zoomRange, mode]);

  // Um passo fixo de 0.5 não serve para todos os sensores (1–8 ou 100–400):
  // avança ~10% do intervalo, no mínimo o step reportado.
  const handleZoom = (direction: -1 | 1) => {
    if (zoomMode === 'software') {
      const next = clampSoftwareZoom(zoomLevel + direction * SOFTWARE_ZOOM_STEP);
      if (next === zoomLevel) return;
      if (!applySoftwareZoom(next)) {
        setZoomMode(null);
        return;
      }
      setZoomLevel(next);
      saveScannerZoomFactor(mode, next);
      return;
    }
    const { min, max, step } = zoomRange;
    const increment = Math.max(step > 0 ? step : 0.1, (max - min) / 10);
    void applyZoom(zoomLevel + direction * increment);
  };

  // O hardware pode reportar o zoom em valores absolutos do sensor; o ecrã
  // mostra o factor relativo (1.0x = zoom mínimo da câmara). No zoom digital o
  // nível já é o próprio factor.
  const zoomDisplay = zoomMode === 'software'
    ? zoomLevel
    : (zoomRange.min > 0 ? zoomLevel / zoomRange.min : zoomLevel);

  // Alternância de modo: o botão no centro continua existindo, mas o duplo
  // clique/toque em qualquer área livre da leitura também alterna
  // BARRAS ⇄ QR (comportamento original da tela de leitura).
  const toggleMode = useCallback(() => {
    if (!onModeChange) return;
    onModeChange(mode === ScannerMode.BARCODE ? ScannerMode.QRCODE : ScannerMode.BARCODE);
  }, [onModeChange, mode]);

  const handleDoubleClick = (event: React.MouseEvent<HTMLDivElement>) => {
    // Controles (fechar, reiniciar, zoom, lanterna) não trocam o modo.
    if ((event.target as HTMLElement).closest('button')) return;
    toggleMode();
  };

  const scannerContent = (
    <div
      onDoubleClick={handleDoubleClick}
      className={`${isInline ? 'relative w-full h-64 rounded-3xl' : 'fixed inset-0 z-[9999]'} bg-black flex flex-col items-center justify-center overflow-hidden shadow-2xl transition-all duration-300`}
    >
      {/* Inactivity Overlay */}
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
                // O useEffect disparará o startScanner() automaticamente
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

      {/* Loading State */}
      {isLoading && !error && !isPaused && (
        <div className="absolute inset-0 z-[100] bg-black flex flex-col items-center justify-center">
          <div className="w-12 h-12 border-4 border-blue-500/20 border-t-blue-500 rounded-full animate-spin mb-4"></div>
          <p className="text-white text-[10px] font-black uppercase tracking-widest animate-pulse">Iniciando Câmera...</p>
        </div>
      )}

      {/* Viewport Overlay */}
      <div id="reader" key={mode} className={`w-full h-full transition-all duration-500 ${isFlashing ? 'opacity-50' : 'opacity-100'} ${isPaused ? 'blur-xl opacity-40 scale-110' : 'blur-0 opacity-100 scale-100'}`}></div>
      
      {/* Flash Effect */}
      {isFlashing && !isPaused && (
        <div className="absolute inset-0 bg-white z-[100] pointer-events-none animate-pulse"></div>
      )}

      {/* Leitura recusada pelo banco: flash vermelho, o oposto do «Lido!» */}
      {isFailureFlashing && !isPaused && (
        <div id="scanner-save-failure-flash" className="absolute inset-0 bg-red-600/50 z-[100] pointer-events-none animate-pulse"></div>
      )}

      {/* Confirmação da gravação DENTRO do leitor: a faixa da página
          ficava por baixo do portal de ecrã cheio (`z-[9999]`) e o operador
          não a via enquanto apontava a câmara. */}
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

      {/* Success Feedback */}
      {showSuccess && !isPaused && (
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-[101] pointer-events-none">
          <div className="bg-emerald-500 text-white px-6 py-3 rounded-2xl shadow-2xl flex items-center space-x-3 border border-white/20 animate-bounce">
            <ShieldCheck size={24} />
            <span className="text-sm font-black uppercase tracking-widest">Lido!</span>
          </div>
        </div>
      )}

      {/* Custom UI Overlay */}
      <div className={`absolute inset-0 pointer-events-none flex flex-col items-center justify-center transition-opacity duration-300 ${isPaused ? 'opacity-0' : 'opacity-100'}`}>
        {/* Bounding Box Simulation */}
        <div className={`border-2 border-blue-500/50 rounded-2xl relative overflow-hidden shadow-[0_0_0_1000px_rgba(0,0,0,0.7)] ${
          mode === ScannerMode.BARCODE
            ? 'w-full h-[200px]'
            : (isInline ? 'w-[200px] h-[200px]' : 'w-[68vw] max-w-[260px] h-[68vw] max-h-[260px]')
        }`}>
          {/* Scanner Line — a animação corre em `transform` (só composição);
              animar `top` obrigava a layout + pintura a cada frame por cima do
              vídeo, com custo de CPU/GPU permanente. */}
          {!isPaused && (
            <div
              className="absolute left-0 right-0 top-0 h-0.5 bg-blue-500 shadow-[0_0_15px_rgba(59,130,246,0.8)] animate-scanLine"
              style={{
                '--scan-travel': mode === ScannerMode.BARCODE
                  ? '198px'
                  : (isInline ? '198px' : '278px')
              } as React.CSSProperties}
            />
          )}
          
          {/* Corners */}
          <div className="absolute top-0 left-0 w-4 h-4 border-t-4 border-l-4 border-blue-500 rounded-tl-lg"></div>
          <div className="absolute top-0 right-0 w-4 h-4 border-t-4 border-r-4 border-blue-500 rounded-tr-lg"></div>
          <div className="absolute bottom-0 left-0 w-4 h-4 border-b-4 border-l-4 border-blue-500 rounded-bl-lg"></div>
          <div className="absolute bottom-0 right-0 w-4 h-4 border-b-4 border-r-4 border-blue-500 rounded-br-lg"></div>
        </div>

        {!isInline && (
          <div className="mt-12 text-center px-8">
            <p className="text-white text-xs font-bold uppercase tracking-[0.2em] mb-2">
              {mode === ScannerMode.BARCODE ? 'Modo Código de Barras' : 'Modo QR Code'}
            </p>
            <p className="text-slate-400 text-[10px] font-bold uppercase tracking-widest">
              A caixa azul é só um guia
            </p>
          </div>
        )}
      </div>

      {/* Controls */}
      <div
        className={`absolute left-0 right-0 px-3 z-50 flex flex-col items-center gap-2 pointer-events-none transition-opacity duration-300 ${isPaused ? 'opacity-20' : 'opacity-100'}`}
        // Abaixo da área segura: com `top-8` a barra de estado do Android
        // cobria os botões e o grupo do zoom era empurrado para fora do ecrã.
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

          {/* Uma fila que encolhe e passa para a linha seguinte: as três
              colunas `flex-1` anteriores empurravam o zoom para fora do ecrã
              num telemóvel de 360px — o botão aparecia cortado. */}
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
                stopScanner().then(() => startScanner());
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

            {availableCameras.length > 1 && !isInline && (
              <button
                onClick={switchCamera}
                className="p-3 bg-slate-900/70 rounded-2xl text-white active:scale-90 transition-all border border-white/10 flex flex-col items-center justify-center min-w-[64px] shadow-xl pointer-events-auto"
                title="Trocar Câmera"
              >
                <SwitchCamera size={20} className="mb-1" />
                <span className="font-black uppercase tracking-tighter text-[8px]">
                  Trocar
                </span>
              </button>
            )}
          </div>
        </div>

        {!isInline && (
          <div className={`p-1 bg-slate-900/70 rounded-2xl flex items-center border border-white/10 shadow-xl pointer-events-auto ${zoomMode === null ? 'opacity-40' : ''}`}>
            <button
              onClick={() => handleZoom(-1)}
              disabled={zoomMode === null}
              className="p-2 text-white active:scale-90"
              title="Reduzir zoom"
              aria-label="Reduzir zoom"
            >
              <Minimize size={20} />
            </button>
            <span className="text-white text-[10px] font-bold w-10 text-center tabular-nums">{zoomDisplay.toFixed(1)}x</span>
            <button
              onClick={() => handleZoom(1)}
              disabled={zoomMode === null}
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

      {/* Overlay Children (Confirmation UI) */}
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
              className="mt-2 px-4 py-2 bg-white text-black rounded-xl font-black uppercase tracking-widest text-[9px] active:scale-95 transition-all pointer-events-auto"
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
        // Em ecrã cheio o aviso fica SOB a barra de controlos: no rodapé ele
        // ficava por baixo do botão "Digitar Código Manualmente" (ambos em
        // bottom-24) e a mensagem + "Tentar Novamente" era ilegível.
        <div
          className={`absolute ${isInline ? 'bottom-4' : ''} left-6 right-6 z-[120] p-4 bg-red-500/20 backdrop-blur-md border border-red-500/50 rounded-2xl text-center pointer-events-auto`}
          style={isInline ? undefined : { top: 'calc(var(--ion-safe-area-top, 0px) + 9rem)' }}
        >
          <p className="text-white text-xs font-bold uppercase tracking-tight">{error}</p>
          <button onClick={() => { recordManualCameraRetry(); rescanAttemptsRef.current = 0; setError(null); startScanner(); }} className="mt-2 text-white text-[10px] font-bold underline uppercase tracking-widest">Tentar Novamente</button>
        </div>
      )}

      {/* A1a — leitor do ring de diagnóstico: o último motivo, em texto. É
          discreto de propósito: o operador está a apontar a câmara, não a ler
          telemetria. Sem tentativas não aparece nada. */}
      {lastScanAttempt && !isPaused && (
        <div
          id="scanner-scan-diagnostic"
          className="absolute bottom-1 left-0 right-0 z-[60] flex justify-center pointer-events-none"
        >
          <span className="text-[8px] font-bold uppercase tracking-widest text-white/50">
            Última tentativa: {describeScanAttempt(lastScanAttempt)}
          </span>
        </div>
      )}

      {/* Bottom Tip */}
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
            <span className="text-[9px] font-bold uppercase tracking-widest">Processamento de Imagem v24 PRO</span>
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
        #reader {
          background-color: black !important;
          border: none !important;
        }
        /* O zoom digital amplia o elemento de vídeo pela largura/altura (e não
           por transform), para o html5-qrcode medir o novo tamanho, e centra-o. */
        #reader video {
          object-fit: cover !important;
          position: absolute !important;
          left: 50% !important;
          top: 50% !important;
          transform: translate(-50%, -50%) !important;
          width: calc(100% * var(--scanner-zoom, 1)) !important;
          height: calc(100% * var(--scanner-zoom, 1)) !important;
          display: block !important;
        }
        /* Hide all library UI elements except the video */
        #reader > div:not(:has(video)) {
          display: none !important;
        }
        #reader__scan_region {
          background: transparent !important;
        }
        #reader__dashboard {
          display: none !important;
        }
        /* Hide the library's own shaded region and corners */
        #qr-shaded-region {
          display: none !important;
        }
        #reader__camera_selection {
          display: none !important;
        }
        #reader img {
          display: none !important;
        }
      `}</style>
    </div>
  );

  if (isInline) return scannerContent;
  return createPortal(scannerContent, document.body);
};

/**
 * Porta única do leitor. No Android, com a marca local ligada no Gestor de
 * Base, abre o leitor nativo ML Kit (fase 6 da agenda); em qualquer outro caso
 * — ou se o nativo devolver o controlo — abre o leitor web (html5-qrcode +
 * ZXing), que continua a ser o leitor de omissão até o teste em campo mostrar
 * ganho real (fase 8).
 */
const Scanner: React.FC<ScannerProps> = (props) => {
  const [usarNativo, setUsarNativo] = useState(() =>
    shouldUseNativeReader({
      isNative: typeof Capacitor !== 'undefined' && Capacitor.isNativePlatform(),
      platform: typeof Capacitor !== 'undefined' ? Capacitor.getPlatform() : 'web',
      enabled: isMlKitReaderEnabled()
    })
  );

  if (usarNativo) {
    return <NativeScanner {...props} onFallback={() => setUsarNativo(false)} />;
  }
  return <WebScanner {...props} />;
};

export default React.memo(Scanner);
