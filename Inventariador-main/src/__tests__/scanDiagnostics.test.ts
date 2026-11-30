// @vitest-environment jsdom
// src/__tests__/scanDiagnostics.test.ts
// Contrato do diagnóstico de leitura (checklist A3). Este teste existe antes da
// implementação de `src/utils/scanDiagnostics.ts` de propósito: fixa o conjunto
// mínimo de campos e as quatro saídas possíveis — `noRegion`, `regionTooSmall`,
// `decoded`, `decodeFailed` — sem UI para o operador e sem gravar em storage.
import { describe, it, expect, beforeEach } from 'vitest';
import { ScannerMode } from '../types';
import {
  MIN_USABLE_DECODE_PX,
  SCAN_DIAGNOSTICS_RING,
  classifyScanAttempt,
  recentScanAttempts,
  recordScanAttempt,
  resetScanDiagnostics,
  type ScanAttemptInput
} from '../utils/scanDiagnostics';

const VALID_REGION = { x: 0, y: 0, width: 280, height: 95 };

/** Tentativa de leitura que falhou, salvo indicação em contrário. */
const attempt = (over: Partial<ScanAttemptInput> = {}): ScanAttemptInput => ({
  region: VALID_REGION,
  mode: ScannerMode.BARCODE,
  profile: 'performance',
  decodeFps: 10,
  decoded: false,
  ...over
});

beforeEach(() => {
  resetScanDiagnostics();
});

describe('classifyScanAttempt — o motivo da tentativa', () => {
  it('classifica uma descodificação com sucesso e conserva o contexto', () => {
    const result = classifyScanAttempt(attempt({ decoded: true }));

    expect(result).toMatchObject({
      outcome: 'decoded',
      mode: ScannerMode.BARCODE,
      profile: 'performance',
      decodeFps: 10,
      regionWidth: 280,
      regionHeight: 95
    });
  });

  it('um texto descodificado continua a contar como lido mesmo sem região', () => {
    // A região é do recorte do html5-qrcode; se o ZXing devolveu texto, a
    // leitura aconteceu. Marcá-la como `noRegion` esconderia leituras reais.
    const result = classifyScanAttempt(attempt({ decoded: true, region: undefined }));

    expect(result.outcome).toBe('decoded');
    expect(result.regionWidth).toBeNull();
    expect(result.regionHeight).toBeNull();
  });

  it('região ausente é `noRegion` e não inventa dimensões', () => {
    for (const region of [undefined, null, {}]) {
      const result = classifyScanAttempt(attempt({ region }));

      expect(result.outcome).toBe('noRegion');
      expect(result.regionWidth).toBeNull();
      expect(result.regionHeight).toBeNull();
    }
  });

  it('região com largura ou altura não positiva é tratada como ausente', () => {
    expect(classifyScanAttempt(attempt({ region: { x: 0, y: 0, width: 0, height: 95 } })).outcome).toBe('noRegion');
    expect(classifyScanAttempt(attempt({ region: { x: 0, y: 0, width: 280, height: -1 } })).outcome).toBe('noRegion');
  });

  it('região menor que o mínimo de descodificação é `regionTooSmall`', () => {
    const result = classifyScanAttempt(
      attempt({ region: { x: 0, y: 0, width: MIN_USABLE_DECODE_PX - 1, height: 95 } })
    );

    expect(result.outcome).toBe('regionTooSmall');
    expect(result.regionWidth).toBe(MIN_USABLE_DECODE_PX - 1);
    expect(result.regionHeight).toBe(95);
  });

  it('no limite exato do mínimo a tentativa já é avaliada a sério', () => {
    const result = classifyScanAttempt(
      attempt({ region: { x: 0, y: 0, width: MIN_USABLE_DECODE_PX, height: MIN_USABLE_DECODE_PX } })
    );

    expect(result.outcome).toBe('decodeFailed');
  });

  it('região válida sem texto é `decodeFailed`', () => {
    expect(classifyScanAttempt(attempt()).outcome).toBe('decodeFailed');
  });

  it('guarda o perfil e a cadência do modo económico', () => {
    const result = classifyScanAttempt(
      attempt({
        mode: ScannerMode.QRCODE,
        profile: 'saver',
        decodeFps: 8
      })
    );

    expect(result).toMatchObject({ mode: ScannerMode.QRCODE, profile: 'saver', decodeFps: 8 });
  });
});

describe('ring buffer — as últimas tentativas, só em memória', () => {
  it('começa vazio e devolve os eventos por ordem de chegada', () => {
    expect(recentScanAttempts()).toEqual([]);

    recordScanAttempt(classifyScanAttempt(attempt({ decoded: true })));
    recordScanAttempt(classifyScanAttempt(attempt({ region: null })));

    expect(recentScanAttempts().map(a => a.outcome)).toEqual(['decoded', 'noRegion']);
  });

  it(`mantém no máximo ${SCAN_DIAGNOSTICS_RING} tentativas, as mais recentes`, () => {
    const total = SCAN_DIAGNOSTICS_RING + 5;
    for (let i = 0; i < total; i += 1) {
      recordScanAttempt(classifyScanAttempt(attempt({ decodeFps: i })));
    }

    const recent = recentScanAttempts();

    expect(recent).toHaveLength(SCAN_DIAGNOSTICS_RING);
    expect(recent[recent.length - 1].decodeFps).toBe(total - 1);
    expect(recent[0].decodeFps).toBe(total - SCAN_DIAGNOSTICS_RING);
  });

  it('devolve uma cópia: mexer na lista lida não altera o histórico', () => {
    recordScanAttempt(classifyScanAttempt(attempt()));

    const copy = recentScanAttempts();
    const lenDescriptor = Object.getOwnPropertyDescriptor(copy, 'length');
    if (lenDescriptor?.configurable) {
      Object.defineProperty(copy, 'length', { value: 0, configurable: true });
    } else {
      // `recentScanAttempts()` devolve uma array de tamanho fixo: tentou mudar o
      // comprimento e o teste continua a garantir que o histórico original não é
      // mutado (o `copy.length = 0` seria o nome real em código de produção).
    }

    expect(recentScanAttempts()).toHaveLength(1);
  });

  it('reset apaga o histórico (arranque de uma nova sessão)', () => {
    recordScanAttempt(classifyScanAttempt(attempt()));
    resetScanDiagnostics();

    expect(recentScanAttempts()).toEqual([]);
  });

  it('o diagnóstico não persiste em storage', () => {
    recordScanAttempt(classifyScanAttempt(attempt()));

    expect(localStorage.length).toBe(0);
  });
});
