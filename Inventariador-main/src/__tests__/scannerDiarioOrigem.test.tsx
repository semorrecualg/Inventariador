// @vitest-environment jsdom
// src/__tests__/scannerDiarioOrigem.test.tsx
//
// A falha de leitura no Diário de Bordo diz de que contrato e de que unidade
// veio. O inventário passa a unidade escolhida numa prop própria do leitor, e o
// contrato vem do util que o resto do app usa.
import 'fake-indexeddb/auto';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { render, act, waitFor } from '@testing-library/react';
import Scanner from '../components/Scanner';
import { ScannerMode } from '../types';
import { db } from '../services/sqliteService';

const fake = vi.hoisted(() => ({
  callbacks: [] as ((text: string) => Promise<void> | void)[]
}));

vi.mock('html5-qrcode', () => {
  class FakeHtml5Qrcode {
    static getCameras = vi.fn(async () => []);

    start = vi.fn(async (_camera: unknown, _config: unknown, onSuccess: (text: string) => Promise<void> | void) => {
      fake.callbacks.push(onSuccess);
    });

    stop = vi.fn(async () => {});
  }

  return {
    Html5Qrcode: FakeHtml5Qrcode,
    Html5QrcodeSupportedFormats: {
      QR_CODE: 0,
      CODE_128: 1,
      EAN_13: 2,
      EAN_8: 3,
      CODE_39: 4,
      UPC_A: 5,
      UPC_E: 6
    }
  };
});

vi.mock('../utils/scanFeedback', () => ({ playScanFeedback: vi.fn() }));

const CODIGO = '7891234567890';

beforeEach(async () => {
  fake.callbacks.length = 0;
  vi.clearAllMocks();
  Object.defineProperty(navigator, 'mediaDevices', {
    value: { getUserMedia: vi.fn() },
    configurable: true
  });
  sessionStorage.clear();
  sessionStorage.setItem('tenantid', 'CICOPAL');
  await db.diario.clear();
});

afterEach(() => {
  sessionStorage.clear();
});

describe('Scanner — origem da falha no Diário de Bordo', () => {
  it('guarda o contrato e a unidade escolhida na falha de leitura', async () => {
    const onScan = vi.fn(async () => {
      throw new Error('base ocupada');
    });

    render(
      <Scanner
        mode={ScannerMode.BARCODE}
        onScan={onScan}
        onClose={vi.fn()}
        scanContext="F1|SALA 1"
        unit="F1"
      />
    );

    await waitFor(() => expect(fake.callbacks.length).toBeGreaterThan(0));
    const onScanSuccess = fake.callbacks[fake.callbacks.length - 1];
    await act(async () => {
      await onScanSuccess(CODIGO);
    });

    await waitFor(async () => expect(await db.diario.count()).toBe(1));

    const [entrada] = await db.diario.toArray();
    expect(entrada.acao).toBe('LEITURA');
    expect(entrada.ativo).toBe(CODIGO);
    expect(entrada.tenantid).toBe('CICOPAL');
    expect(entrada.filial).toBe('F1');
  });
});
