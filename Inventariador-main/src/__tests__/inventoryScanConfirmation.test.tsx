// @vitest-environment jsdom
// ============================================================================
// inventoryScanConfirmation.test.tsx — o caminho real do Inventory grava e
// devolve `true`, e o total e as fases da confirmação ficam com o mesmo n.
//
// Este é o teste de integração que faltava ao contrato do relógio: o
// `Scanner` e o `scanDiagnostics` já estavam cobertos por testes de unidade,
// mas o ponto de amarração — `handleScan` marca as fases, devolve `true`, e o
// Scanner fecha a medição — só era exercitado por mocks. Aqui o Inventory é
// montado de verdade, o Scanner é reduzido a um gatilho que chama o `onScan`
// real, e a base Dexie é a de memória (`fake-indexeddb`).
// ============================================================================
import 'fake-indexeddb/auto';
const diag = vi.hoisted(() => ({
  beginConfirmationMeasure: null as null | ((t: number) => void),
  commitConfirmationMeasure: null as null | ((t: number) => boolean),
  discardConfirmationMeasure: null as null | (() => void)
}));

import React from 'react';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { sqliteService, db } from '../services/sqliteService';
import { localDb } from '../services/localDbService';
import { confirmationLatencySamples, confirmationPhaseSamples, CONFIRMATION_PHASES, resetScanDiagnostics, beginConfirmationMeasure, commitConfirmationMeasure, discardConfirmationMeasure } from '../utils/scanDiagnostics';
diag.beginConfirmationMeasure = beginConfirmationMeasure;
diag.commitConfirmationMeasure = commitConfirmationMeasure;
diag.discardConfirmationMeasure = discardConfirmationMeasure;
import { InventorySearchMode, ScanFeedbackMode, ScannerMode } from '../types';

// O Scanner real monta câmara/zxing; aqui reduzimo-lo ao contrato que importa
// para esta integração: abrir a medição na "descodificação", chamar o onScan
// real do Inventory e fechar (ou descartar) como o Scanner faz. Assim o teste
// exercita o caminho real do Inventory e o protocolo de medição ponta-a-ponta.
let onScanCapturado: ((result: string) => void | boolean | Promise<void | boolean>) | null = null;
vi.mock('../components/Scanner', () => ({
  default: (props: { onScan: (r: string) => void | boolean | Promise<void | boolean> }) => {
    onScanCapturado = async (result: string) => {
      diag.beginConfirmationMeasure!(Date.now());
      try {
        const desfecho = await props.onScan(result);
        if (desfecho === false) {
          diag.discardConfirmationMeasure!();
          return desfecho;
        }
        if (desfecho === true) {
          diag.commitConfirmationMeasure!(Date.now());
        } else {
          diag.discardConfirmationMeasure!();
        }
        return desfecho;
      } catch (err) {
        diag.discardConfirmationMeasure!();
        throw err;
      }
    };
    return <div data-testid="scanner-mock" />;
  }
}));

vi.mock('react-virtuoso', () => ({
  Virtuoso: ({ data, itemContent }: { data: unknown[]; itemContent: (i: number, item: unknown) => React.ReactNode }) => (
    <div>{data?.map((item, i) => <div key={i}>{itemContent(i, item)}</div>)}</div>
  )
}));

vi.mock('qrcode.react', () => ({ QRCodeSVG: () => null }));
vi.mock('../components/Marquee', () => ({ default: ({ children }: { children: React.ReactNode }) => <span>{children}</span> }));
vi.mock('../components/PreferencesPanel', () => ({ default: () => null }));
vi.mock('../hooks/useThermalBudget', () => ({
  useThermalBudget: () => false
}));
vi.mock('../hooks/useDeviceMetrics', () => ({
  useDeviceMetrics: () => ({ temp: 30, level: 80, isPlugged: false })
}));
vi.mock('../services/telemetryService', () => ({ telemetryService: { logTelemetry: vi.fn() } }));
vi.mock('../services/persistenceService', () => ({ queueAssetBackupMirror: vi.fn() }));
vi.mock('../services/photoService', () => ({ getAllLocalPhotoIds: vi.fn(async () => new Set()) }));
vi.mock('../services/geocodingService', () => ({ reverseGeocode: vi.fn() }));
vi.mock('../services/MemoryGuardService', () => ({
  MemoryGuardService: {
    waitForSafeMemory: vi.fn(async () => {}),
    purgeMemory: vi.fn(),
    releaseMassiveArray: vi.fn((a: unknown) => a)
  }
}));

import Inventory from '../components/Inventory';

const baseAsset = {
  id: 'AT-1',
  primarykey: 'AT-1',
  tenantid: 'T1',
  filial: 'F1',
  etiqueta: 'ETQ001',
  status: 'EM USO',
  endereco: 'SALA 1',
  descricao: 'CADEIRA',
  qt: 1
} as any; // eslint-disable-line @typescript-eslint/no-explicit-any

const renderInventory = (onUpdateAsset = vi.fn(async () => {})) => {
  const props = {
    assets: [baseAsset],
    allAssets: [baseAsset],
    onBack: vi.fn(),
    onUpdateAsset,
    onBulkUpdateAssets: vi.fn(async () => {}),
    onSelectAsset: vi.fn(),
    selectedLocation: 'SALA 1',
    selectedUnit: 'F1',
    scannerMode: ScannerMode.BARCODE,
    searchMode: InventorySearchMode.SCANNER,
    onUpdateSearchMode: vi.fn(),
    onUpdateScannerMode: vi.fn(),
    autoConfirmOnScan: true,
    onUpdateAutoConfirm: vi.fn(),
    scanFeedbackMode: ScanFeedbackMode.SOUND,
    onUpdateScanFeedbackMode: vi.fn(),
    darkMode: false,
    onUpdateDarkMode: vi.fn(),
    onUpdateBatterySaver: vi.fn(),
    onOpenConsultation: vi.fn(),
    onOpenSignature: vi.fn(),
    inventorySearchValue: null,
    clearInventorySearchValue: vi.fn(),
    batterySaver: false,
    onSyncFromCloud: vi.fn(async () => {}),
    user: { id: 'u1', email: 'a@b.com', tenantid: 'T1', name: 'U', username: 'u', role: 'auditor' } as any, // eslint-disable-line @typescript-eslint/no-explicit-any
    currentCampaignId: 'C1',
    qrCodeFields: []
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { onUpdateAsset, ...render(<Inventory {...(props as any)} />) };
};

describe('Inventory — integração do caminho de gravação da confirmação', () => {
  beforeEach(async () => {
    resetScanDiagnostics();
    onScanCapturado = null;
    localStorage.clear();
    await db.delete();
    await db.open();
    await sqliteService.init();
    await localDb.assets.bulkPut([baseAsset as unknown as Parameters<typeof localDb.assets.bulkPut>[0][number]]);
  });

  it('o caminho de gravação devolve true e deixa total e fases com o mesmo n', async () => {
    const { onUpdateAsset } = renderInventory();

    // Abre o scanner: o mock captura o `onScan` real do Inventory.
    fireEvent.click(screen.getByTitle('Leitor de código de barras / QR'));
    await waitFor(() => expect(onScanCapturado).not.toBeNull());

    let desfecho: unknown;
    await act(async () => {
      desfecho = await onScanCapturado!('ETQ001');
    });

    // Sinal explícito de gravação confirmada — é o que alinha as amostras.
    expect(desfecho).toBe(true);
    expect(onUpdateAsset).toHaveBeenCalledTimes(1);

    // O contrato que faltava: a mesma confirmação enche o total e TODAS as fases.
    expect(confirmationLatencySamples()).toHaveLength(1);
    for (const phase of CONFIRMATION_PHASES) {
      expect(confirmationPhaseSamples(phase), `fase: ${phase}`).toHaveLength(1);
    }
  });
});
