// ============================================================================
// scanDiagnosticsExport.test.ts — captura 4: o diagnóstico sai do telemóvel.
//
// O painel responde no aparelho, mas o suporte precisa do texto. Aqui fixa-se o
// formato: cabeçalho, agregado por motivo, o par de rearmes com o limiar e a
// mediana até ler — tudo em linhas que se colam num email. Nada do ativo, nada
// do código lido, nada de storage.
// ============================================================================
import { describe, it, expect, beforeEach } from 'vitest';
import {
  buildScanDiagnosticsExport,
  formatScanDiagnosticsExport,
  readScanDiagnosticsSnapshot,
  SCAN_EXPORT_TITLE
} from '../utils/scanDiagnosticsExport';
import {
  classifyScanAttempt,
  beginConfirmationMeasure,
  commitConfirmationMeasure,
  recordCameraRescan,
  recordCameraRestart,
  recordCameraStop,
  recordConfirmationLatency,
  recordConfirmationPhase,
  recordNoRegionRearm,
  recordNoRegionRearmResolved,
  recordReadLatency,
  recordSaveLatency,
  recordScanAttempt,
  resetScanDiagnostics
} from '../utils/scanDiagnostics';
import type { ScanAttemptInput } from '../utils/scanDiagnostics';
import {
  recordThermalBlock,
  resetThermalBudget,
  startThermalClock
} from '../utils/thermalBudget';

const REGION_OK = { x: 0, y: 0, width: 280, height: 95 };
const REGION_SMALL = { x: 0, y: 0, width: 40, height: 20 };

const attempt = (over: Partial<ScanAttemptInput>): ScanAttemptInput => ({
  region: REGION_OK,
  mode: 'BARCODE',
  profile: 'performance',
  decodeFps: 15,
  decoded: false,
  ...over
});

beforeEach(() => {
  resetScanDiagnostics();
  resetThermalBudget();
});

describe('formato do relatório exportável', () => {
  it('sem tentativas ainda diz o resto: rearmes e mediana não são tentativas', () => {
    const text = formatScanDiagnosticsExport(readScanDiagnosticsSnapshot());

    expect(text.split('\n')).toEqual([
      SCAN_EXPORT_TITLE,
      'Sem tentativas nesta sessão',
      'Rearmes por falta de recorte: 0 (resolveram: 0) · limiar 3 s',
      'Arranque da câmara: 0 retomadas automáticas (A9) · 0 «Tentar Novamente»',
      'Câmara: 0 paragens · 0 reaberturas depois de parar',
      'Mediana até ler: sem amostra',
      'Arranque até à 1.ª leitura: sem amostra',
      'Confirmação após descodificar: sem amostra',
      'Confirmação — leitura: sem amostra',
      'Confirmação — gravação: sem amostra',
      'Confirmação — auditoria: sem amostra',
      'Confirmação — callback: sem amostra',
      'Leitor até 48 °C: sem amostra',
      'Leituras gravadas: 0 · recusadas pela base: 0',
      'Tempo de gravação: sem amostra · gravadas e recusadas (leituras sem gravação não contam)',
      'Caixa azul: 0 aceites · 0 fora (ignoradas) · 0 sem geometria',
      'Votos por leitura: não disponível — o ML Kit não expõe o número de votos'
    ]);
  });

  it('põe cada motivo numa linha, com contagem e percentagem', () => {
    for (let i = 0; i < 3; i += 1) recordScanAttempt(classifyScanAttempt(attempt({})));
    recordScanAttempt(classifyScanAttempt(attempt({ region: null })));
    recordScanAttempt(classifyScanAttempt(attempt({ region: REGION_SMALL })));

    const lines = buildScanDiagnosticsExport().split('\n');

    expect(lines[0]).toBe(SCAN_EXPORT_TITLE);
    expect(lines[1]).toBe('Tentativas: 5 · última: Região pequena (40×20 px) · performance 15 fps');
    expect(lines).toContain('Sem recorte · 1 (20%)');
    expect(lines).toContain('Região pequena · 1 (20%)');
    expect(lines).toContain('Não descodificou · 3 (60%)');
  });

  it('leva o par de rearmes com o limiar e a mediana com o n', () => {
    recordNoRegionRearm();
    recordNoRegionRearm();
    recordNoRegionRearm();
    recordNoRegionRearmResolved();
    recordReadLatency(900);
    recordReadLatency(500);
    recordReadLatency(700);

    const text = buildScanDiagnosticsExport();

    expect(text).toContain('Rearmes por falta de recorte: 3 (resolveram: 1) · limiar 3 s');
    expect(text).toContain('Mediana até ler: 700 ms · P95 900 ms · n=3');
  });

  it('a linha do arranque concorda com o número, também no export', () => {
    recordCameraRescan();

    expect(buildScanDiagnosticsExport()).toContain(
      'Arranque da câmara: 1 retomada automática (A9) · 0 «Tentar Novamente»'
    );

    recordCameraRescan();

    expect(buildScanDiagnosticsExport()).toContain(
      'Arranque da câmara: 2 retomadas automáticas (A9) · 0 «Tentar Novamente»'
    );
  });

  it('leva o ciclo da câmara por motivo e as reaberturas (etapa 6)', () => {
    recordCameraStop('modal');
    recordCameraRestart();

    expect(buildScanDiagnosticsExport()).toContain(
      'Câmara: 1 paragem (janela 1) · 1 reabertura depois de parar'
    );

    recordCameraStop('erro');

    expect(buildScanDiagnosticsExport()).toContain(
      'Câmara: 2 paragens (janela 1 · erro 1) · 1 reabertura depois de parar'
    );
  });

  it('leva a mediana entre a descodificação e a confirmação (captura 2b)', () => {
    recordConfirmationLatency(80);
    recordConfirmationLatency(20);
    recordConfirmationLatency(50);

    expect(buildScanDiagnosticsExport()).toContain(
      'Confirmação após descodificar: 50 ms · n=3'
    );
  });

  it('leva as fases da confirmação numa linha cada (captura 2c)', () => {
    beginConfirmationMeasure(0);
    recordConfirmationPhase('lookup', 4);
    recordConfirmationPhase('write', 120);
    recordConfirmationPhase('audit', 6);
    recordConfirmationPhase('callback', 30);
    commitConfirmationMeasure(0);
    beginConfirmationMeasure(0);
    recordConfirmationPhase('lookup', 2);
    recordConfirmationPhase('write', 80);
    recordConfirmationPhase('audit', 4);
    recordConfirmationPhase('callback', 20);
    commitConfirmationMeasure(0);

    const text = buildScanDiagnosticsExport();

    expect(text).toContain('Confirmação — leitura: 3 ms · n=2');
    expect(text).toContain('Confirmação — gravação: 100 ms · n=2');
    expect(text).toContain('Confirmação — auditoria: 5 ms · n=2');
    expect(text).toContain('Confirmação — callback: 25 ms · n=2');
  });

  it('leva o tempo da chamada à base, gravadas e recusadas juntas (etapa 4)', () => {
    recordSaveLatency(120);
    recordSaveLatency(40);
    recordSaveLatency(80);

    expect(buildScanDiagnosticsExport()).toContain(
      'Tempo de gravação: 80 ms · n=3 · gravadas e recusadas (leituras sem gravação não contam)'
    );
  });

  it('«Limpar» também esvazia o tempo de gravação (etapa 4)', () => {
    recordSaveLatency(120);
    resetScanDiagnostics();

    expect(buildScanDiagnosticsExport()).toContain('Tempo de gravação: sem amostra');
  });

  it('a linha do tempo de gravação diz o que não conta (etapa 4)', () => {
    expect(formatScanDiagnosticsExport(readScanDiagnosticsSnapshot())).toContain(
      'leituras sem gravação não contam'
    );
  });

  it('leva o tempo de leitor até aos 48 °C (captura 7a)', () => {
    startThermalClock(0);
    recordThermalBlock(744000);

    expect(buildScanDiagnosticsExport()).toContain('Leitor até 48 °C: 12,4 min (n=1)');
  });

  it('não leva nenhum dado do ativo nem do código lido', () => {
    recordScanAttempt(classifyScanAttempt(attempt({ decoded: true })));

    const text = buildScanDiagnosticsExport();

    expect(text).not.toMatch(/789|EAN|serial|ativo|descrição/i);
    expect(text).toContain('Lido, não gravado · 1 (100%)');
  });

  it('a mesma sessão exportada duas vezes dá o mesmo texto', () => {
    recordScanAttempt(classifyScanAttempt(attempt({ region: null })));
    recordReadLatency(1200);

    expect(buildScanDiagnosticsExport()).toBe(buildScanDiagnosticsExport());
  });

  it('o reset da sessão esvazia o relatório', () => {
    recordScanAttempt(classifyScanAttempt(attempt({ region: null })));
    recordReadLatency(1200);
    resetScanDiagnostics();

    const text = buildScanDiagnosticsExport();

    expect(text).toContain('Sem tentativas nesta sessão');
    expect(text).toContain('Mediana até ler: sem amostra');
  });
});
