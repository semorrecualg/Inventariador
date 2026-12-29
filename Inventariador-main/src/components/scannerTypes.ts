// src/components/scannerTypes.ts
// Contrato comum aos dois leitores: o leitor web (html5-qrcode + ZXing, em
// Scanner.tsx) e o leitor nativo Android (ML Kit, em NativeScanner.tsx). Os
// ecrãs que abrem o leitor não mudam quando o leitor por baixo muda.
import type React from 'react';
import type { ScannerMode, ScanFeedbackMode } from '../types';
import type { LEITURA_ABRIU_PAINEL, LEITURA_PREENCHEU_CAMPO } from '../utils/scanOutcome';

/**
 * O que o consumidor devolve a uma leitura: gravou, não gravou, abriu painel ou
 * só preencheu um campo do ecrã.
 */
export type ScanResult =
  | void
  | boolean
  | typeof LEITURA_ABRIU_PAINEL
  | typeof LEITURA_PREENCHEU_CAMPO;

/**
 * Opções de uma leitura. O botão «Repetir gravação» repete a etiqueta retida e
 * marca `repeticao`: a trava de 2 s contra o mesmo código não se aplica ao
 * toque do operador, senão o toque caía em silêncio na guarda.
 */
export interface ScanOptions {
  repeticao?: boolean;
}

export interface ScannerProps {
  mode: ScannerMode;
  /**
   * Grava a leitura. **Rejeitar** = lida mas recusada pelo banco (o leitor
   * mostra o cartão de aviso). **`false`** = não houve gravação: cooldown,
   * leitor parado, modal aberto ou ativo divergente. Os dois leitores mostram
   * o cartão âmbar com o motivo escrito por quem recusou (ou o texto genérico
   * da base), o sinal da recusa e o botão «Repetir gravação». Nunca há
   * «Lido!».
   * **`true`** é o sinal explícito de gravação confirmada: só ele fecha as
   * amostras do tempo total e das fases (capturas 2b/2c), para as duas
   * populações terem o mesmo `n`. Um consumidor que resolva sem dizer
   * «gravado» mantém o feedback dele, mas não entra nessas amostras.
   * **`'painel'`** (ver `LEITURA_ABRIU_PAINEL`) = a leitura abriu uma
   * superfície que se explica por si (item já conferido, lote, bem não
   * localizado, área obrigatória, leitura recebida, etiqueta repetida dentro
   * de 2 s, ativo de outra campanha). Nada foi gravado, mas o leitor não
   * mostra o cartão de «não gravado».
   * **`'campo'`** (ver `LEITURA_PREENCHEU_CAMPO`) = a leitura só preencheu um
   * campo do ecrã e fechou o leitor (filtro da consulta, descrição do
   * rótulo). Sem cartão de «não gravado» e com o sinal da leitura: não houve
   * gravação para confirmar nem falha a anunciar.
   */
  onScan: (result: string, opcoes?: ScanOptions) => ScanResult | Promise<ScanResult>;
  onClose: () => void;
  onModeChange?: (mode: ScannerMode) => void;
  onManualInput?: () => void;
  isInline?: boolean;
  isPaused?: boolean;
  /**
   * Um modal do ecrã de origem está aberto por cima do leitor (ficha de
   * confirmação, lote, item duplicado, resolução global, inclusão manual).
   * No leitor nativo a câmara fica POR TRÁS da WebView e a camada do leitor
   * esconde a app: sem parar a leitura o modal ficaria invisível e as leituras
   * seguintes seriam descartadas em silêncio. O leitor web ignora esta prop
   * (o modal já aparece por cima do vídeo).
   */
  isCoveredByModal?: boolean;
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
   * Unidade (filial) escolhida no inventário. Só serve para a entrada do Diário
   * de Bordo dizer de onde veio a falha; não muda o que é gravado.
   */
  unit?: string;
  /**
   * Confirmação da gravação (ativo conferido, baixado, divergente). Vive
   * DENTRO do leitor: a faixa da página ficava por baixo do portal de ecrã
   * cheio e o operador não a via enquanto a câmara estava aberta.
   */
  scanConfirmation?: { type: 'success' | 'warning' | 'error' | 'info'; message: string; subText?: string } | null;
}
