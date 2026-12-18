// src/components/scannerTypes.ts
// Contrato comum aos dois leitores: o leitor web (html5-qrcode + ZXing, em
// Scanner.tsx) e o leitor nativo Android (ML Kit, em NativeScanner.tsx). Os
// ecrãs que abrem o leitor não mudam quando o leitor por baixo muda.
import type React from 'react';
import type { ScannerMode, ScanFeedbackMode } from '../types';

export interface ScannerProps {
  mode: ScannerMode;
  /**
   * Grava a leitura. **Rejeitar** = lida mas recusada pelo banco (o leitor
   * mostra o cartão de aviso). **`false`** = não houve gravação: janela de
   * guarda, cooldown, modal aberto, ficha de confirmação à espera do toque ou
   * ativo divergente. Nada há a confirmar, nem som nem «Lido!» — quem diz o
   * que falta é a superfície que o consumidor abre por cima do leitor.
   * **`true`** é o sinal explícito de gravação confirmada: só ele fecha as
   * amostras do tempo total e das fases (capturas 2b/2c), para as duas
   * populações terem o mesmo `n`. Um consumidor que resolva sem dizer
   * «gravado» mantém o feedback dele, mas não entra nessas amostras.
   */
  onScan: (result: string) => void | boolean | Promise<void | boolean>;
  onClose: () => void;
  onModeChange?: (mode: ScannerMode) => void;
  onManualInput?: () => void;
  isInline?: boolean;
  isPaused?: boolean;
  children?: React.ReactNode;
  scanFeedbackMode?: ScanFeedbackMode;
  batterySaver?: boolean;
  torch?: 'on' | 'off';
  onTorchToggle?: () => void;
  /**
   * Identidade do contexto onde as leituras serão gravadas (ex.: unidade +
   * local). Muda → o texto retido de uma gravação recusada morre: repeti-lo
   * gravaria o item no inventário errado.
   */
  scanContext?: string;
  /**
   * Confirmação da gravação (ativo conferido, baixado, divergente). Vive
   * DENTRO do leitor: a faixa da página ficava por baixo do portal de ecrã
   * cheio e o operador não a via enquanto a câmara estava aberta.
   */
  scanConfirmation?: { type: 'success' | 'warning' | 'error' | 'info'; message: string; subText?: string } | null;
}
