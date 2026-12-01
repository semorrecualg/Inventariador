// src/__prova__/provaLeitura.tsx
// Captura 6 — o palco da prova de leitura.
//
// Todos os testes do Scanner correm contra o `html5-qrcode` simulado: provam o
// contrato do componente, não que o pipeline descodifique. Esta página monta o
// `Scanner` verdadeiro (sem login e sem base, porque o que se prova é a
// descodificação) alimentado por uma **câmara sintética**: um `MediaStream` que
// sai de um `<canvas>` com um QR de texto conhecido. A câmara é também
// **listada** em `enumerateDevices` (duas entradas), para o arranque seguir o
// caminho `deviceId` — o que a captura 6b corrigiu — e não o `facingMode`.
//
// Não faz parte do artefacto normal: o `vite.config.ts` só a inclui no build
// quando `VITE_PROVA_LEITURA=1`, que é o que o job de E2E do CI pede. Em
// desenvolvimento `/prova-leitura.html` abre na mesma.
import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { QRCodeCanvas } from 'qrcode.react';
import Scanner from '../components/Scanner';
import { ScannerMode } from '../types';
import { resetScanDiagnostics } from '../utils/scanDiagnostics';
import { buildScanDiagnosticsExport } from '../utils/scanDiagnosticsExport';
import '../index.css';

/** O texto que a câmara sintética mostra. A spec compara com este valor. */
export const CODIGO_DA_PROVA = 'INV-E2E-0001';

/**
 * O feed imita o formato que o leitor pede ao sensor: retrato 9:16. O
 * `aspectRatio` do Scanner (0,5625) é aplicado como constraint ao track: um
 * canvas quadrado era esmagado para 270×152 px e o QR ficava com píxeis a menos
 * dentro do recorte de 250 px que o leitor descodifica.
 */
const LARGURA_DA_CAMARA = 270;
const ALTURA_DA_CAMARA = 480;
/** Cabe inteiro no recorte de 250×250 px, com folga para o enquadramento. */
const LADO_DO_QR = 110;
const INTERVALO_DE_QUADRO_MS = 100;

/**
 * Câmaras que o `enumerateDevices` devolve. A última é a traseira principal e é
 * por ela que o leitor abre. Duas, e não uma, porque o botão «Trocar Câmera» só
 * existe com 2+ câmaras — é ele que prova, na spec, que a lista chegou à UI.
 */
const CAMARAS_SINTETICAS = [
  {
    deviceId: 'camara-sintetica-frontal',
    groupId: 'prova-leitura',
    kind: 'videoinput',
    label: 'Frontal (sintética)'
  },
  {
    deviceId: 'camara-sintetica-traseira',
    groupId: 'prova-leitura',
    kind: 'videoinput',
    label: 'Traseira (sintética)'
  }
] as unknown as MediaDeviceInfo[];

/**
 * Troca a câmara do aparelho por um feed de canvas. `getUserMedia` e
 * `enumerateDevices` são as duas portas que o `html5-qrcode` usa: a primeira
 * para obter o stream, a segunda para listar câmaras antes de arrancar.
 */
const instalarCamaraSintetica = (origem: HTMLCanvasElement): void => {
  const camara = document.createElement('canvas');
  camara.width = LARGURA_DA_CAMARA;
  camara.height = ALTURA_DA_CAMARA;
  const ctx = camara.getContext('2d');
  if (!ctx) throw new Error('prova de leitura: canvas 2D indisponível');

  // Um quadro novo a cada 100 ms. Um canvas parado pode emitir um único quadro
  // e o leitor ficaria a olhar para uma imagem congelada — exactamente o caso
  // que não se quer medir.
  const desenhar = () => {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, LARGURA_DA_CAMARA, ALTURA_DA_CAMARA);
    ctx.drawImage(
      origem,
      (LARGURA_DA_CAMARA - LADO_DO_QR) / 2,
      (ALTURA_DA_CAMARA - LADO_DO_QR) / 2,
      LADO_DO_QR,
      LADO_DO_QR
    );
  };
  desenhar();
  window.setInterval(desenhar, INTERVALO_DE_QUADRO_MS);

  const devices = navigator.mediaDevices;

  // Stream novo por chamada, e não um só reutilizado: o `getCameras()` do
  // html5-qrcode pede um stream para obter as etiquetas e **pára os tracks**
  // logo a seguir. Reutilizar o mesmo objecto deixava o leitor com um track
  // morto e o arranque pendurado em «Iniciando Câmera…».
  Object.defineProperty(devices, 'getUserMedia', {
    configurable: true,
    value: () => Promise.resolve(camara.captureStream(15))
  });
  // Duas câmaras listadas: o leitor abre pelo `deviceId` da última, não pelo
  // `facingMode: environment`. Era este o caminho quebrado — com a lista a
  // chegar, o efeito de arranque desmontava a câmara acabada de abrir e o
  // leitor ficava parado em «Scanner paused», sem erro e sem segunda
  // tentativa. O `getCameras()` do html5-qrcode pede um stream, lê este
  // `enumerateDevices` e filtra por `kind === 'videoinput'`; o `deviceId` de
  // cada entrada segue como constraint para o `getUserMedia` — que aqui ignora
  // as constraints e devolve o mesmo feed.
  Object.defineProperty(devices, 'enumerateDevices', {
    configurable: true,
    value: () => Promise.resolve(CAMARAS_SINTETICAS)
  });
};

const ProvaDeLeitura: React.FC = () => {
  const qrRef = useRef<HTMLCanvasElement>(null);
  const [camaraPronta, setCamaraPronta] = useState(false);
  const [leitura, setLeitura] = useState<string | null>(null);
  const [diagnostico, setDiagnostico] = useState<string | null>(null);

  useEffect(() => {
    // O QR é desenhado pelo React: a câmara só pode nascer depois de existir o
    // canvas que lhe serve de imagem.
    const qr = qrRef.current;
    if (!qr) return;
    resetScanDiagnostics();
    instalarCamaraSintetica(qr);
    setCamaraPronta(true);
  }, []);

  // O Scanner só fecha a leitura quando esta promessa resolve — é o mesmo
  // «pessimismo saudável» do inventário, em que o banco tem de aceitar.
  const aoLer = async (texto: string): Promise<void> => {
    setLeitura(texto);
    // A mediana já está registada quando esta chamada acontece.
    setDiagnostico(buildScanDiagnosticsExport());
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 p-4 font-mono text-xs space-y-2">
      <p data-testid="prova-leitura-estado">
        {camaraPronta ? 'câmara sintética activa' : 'a preparar a câmara sintética'}
      </p>
      <p data-testid="prova-leitura-leitura">{leitura ?? 'sem leitura'}</p>
      <pre data-testid="prova-leitura-diagnostico" className="whitespace-pre-wrap">
        {diagnostico ?? 'sem diagnóstico'}
      </pre>

      {/* Fonte do QR: fora do ecrã, mas no documento — é dela que sai o feed. */}
      <div style={{ position: 'fixed', left: -9999, top: 0 }}>
        <QRCodeCanvas ref={qrRef} value={CODIGO_DA_PROVA} size={LADO_DO_QR} marginSize={2} level="L" />
      </div>

      {camaraPronta && (
        <Scanner mode={ScannerMode.QRCODE} onScan={aoLer} onClose={() => setLeitura(null)} />
      )}
    </div>
  );
};

const raiz = document.getElementById('root');
if (!raiz) throw new Error('prova de leitura: #root ausente');
createRoot(raiz).render(<ProvaDeLeitura />);
