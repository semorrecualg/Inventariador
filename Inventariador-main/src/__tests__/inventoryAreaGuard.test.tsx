// @vitest-environment jsdom
// ============================================================================
// inventoryAreaGuard.test.tsx — o inventário por área.
//
// Prova duas regras da tela `Inventory.tsx`:
//
// 1. sem área não há leitura: o leitor não abre, nenhuma gravação acontece, e
//    uma unidade sem `endereco` não fica trancada (a área é digitada);
// 2. o ativo salvo leva `areaId` e `areaName` da área escolhida.
//
// O Inventory é montado de verdade; o Scanner é reduzido ao `onScan` que o
// Inventory lhe passa; a base Dexie é a de memória (`fake-indexeddb`).
// ============================================================================
import 'fake-indexeddb/auto';

import React from 'react';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { sqliteService, db } from '../services/sqliteService';
import { localDb } from '../services/localDbService';
import { INVENTARIO_AREAS_TRAVA } from '../components/InventoryAreaGuard';
import {
  InventorySearchMode,
  ScanFeedbackMode,
  ScannerMode,
  type Asset,
  type User,
} from '../types';

let onScanCapturado: ((result: string) => Promise<boolean | void>) | null = null;
vi.mock('../components/Scanner', () => ({
  default: (props: { onScan: (r: string) => Promise<boolean | void> | boolean | void }) => {
    onScanCapturado = async (result: string) => props.onScan(result);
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
vi.mock('../hooks/useThermalBudget', () => ({ useThermalBudget: () => false }));
vi.mock('../hooks/useDeviceMetrics', () => ({
  useDeviceMetrics: () => ({ temp: 30, level: 80, isPlugged: false })
}));
vi.mock('../services/telemetryService', () => ({ telemetryService: { logTelemetry: vi.fn() } }));
vi.mock('../services/persistenceService', () => ({ queueAssetBackupMirror: vi.fn() }));
vi.mock('../services/photoService', () => ({ getAllLocalPhotoIds: vi.fn(async () => new Set()), saveLocalPhoto: vi.fn(async () => {}) }));
vi.mock('../services/geocodingService', () => ({ reverseGeocode: vi.fn() }));
vi.mock('../services/MemoryGuardService', () => ({
  MemoryGuardService: {
    waitForSafeMemory: vi.fn(async () => {}),
    purgeMemory: vi.fn(),
    releaseMassiveArray: vi.fn((a: unknown) => a)
  }
}));

import Inventory from '../components/Inventory';

const comArea = {
  id: 'AT-AREA-1',
  primarykey: 'AT-AREA-1',
  tenantid: 'T1',
  filial: 'F1',
  etiqueta: 'ETQ-AREA-1',
  status: 'EM USO',
  endereco: 'SALA 1',
  descricaodoativo: 'CADEIRA',
  qt: 1,
  _conferido: 0
} as unknown as Asset;

const semEndereco = {
  ...comArea,
  id: 'AT-SEM-AREA',
  primarykey: 'AT-SEM-AREA',
  etiqueta: 'ETQ-SEM-AREA',
  endereco: ''
} as unknown as Asset;

const renderInventory = (
  onUpdateAsset = vi.fn(async () => {}),
  overrides: Partial<React.ComponentProps<typeof Inventory>> = {}
) => {
  const props: React.ComponentProps<typeof Inventory> = {
    assets: [comArea],
    allAssets: [comArea],
    onUpdateAsset,
    onBulkUpdateAssets: vi.fn(async () => {}),
    onSelectAsset: vi.fn(),
    selectedLocation: 'SALA 1',
    selectedUnit: 'F1',
    scannerMode: ScannerMode.BARCODE,
    searchMode: InventorySearchMode.MANUAL,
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
    user: { id: 'u1', email: 'a@b.com', tenantid: 'T1', name: 'U', username: 'u', role: 'auditor' } as unknown as User,
    currentCampaignId: 'C1',
    qrCodeFields: [],
    ...overrides
  };
  return { onUpdateAsset, ...render(<Inventory {...props} />) };
};

describe('Inventory — trava de área do inventário', () => {
  beforeEach(async () => {
    onScanCapturado = null;
    localStorage.clear();
    await db.delete();
    await db.open();
    await sqliteService.init();
    await localDb.assets.bulkPut([comArea as never, semEndereco as never]);
  });

  it('sem área não há leitura, e a unidade sem endereço deixa digitar a área', async () => {
    // Filial vazia de verdade: o cenário da trava é a unidade SEM endereço, e
    // o `beforeEach` grava uma localidade «SALA 1» que aqui não existe. Sem
    // esta limpeza a lista de áreas vem da base e o campo digitado não aparece.
    await db.ativos.clear();
    await db.local_assets.clear();
    await db.addresses.clear();

    // Unidade sem NENHUM `endereco` e sem endereço aberto: não há área em vigor.
    renderInventory(undefined, {
      assets: [semEndereco],
      allAssets: [semEndereco],
      selectedLocation: null
    });

    // A trava está à vista e o botão do leitor está fechado.
    expect(screen.getByText(INVENTARIO_AREAS_TRAVA)).toBeTruthy();
    const botaoFechado = screen.getByTitle(INVENTARIO_AREAS_TRAVA) as HTMLButtonElement;
    expect(botaoFechado.disabled).toBe(true);

    // O toque no leitor não abre a câmara: nenhum `onScan` chega a existir.
    fireEvent.click(botaoFechado);
    expect(onScanCapturado).toBeNull();
    expect(screen.queryByTestId('scanner-mock')).toBeNull();

    // Saída para a unidade sem `endereco`: O MESMO campo passa a pedir a área.
    const campoDaArea = screen.getByPlaceholderText('Digite a área (a base não tem endereço)');
    fireEvent.change(campoDaArea, { target: { value: 'PÁTIO EXTERNO' } });

    // Com a área digitada o leitor abre.
    const botaoAberto = screen.getByTitle('Leitor de código de barras / QR') as HTMLButtonElement;
    expect(botaoAberto.disabled).toBe(false);
    fireEvent.click(botaoAberto);
    await waitFor(() => expect(onScanCapturado).not.toBeNull());
  });

  it('a lista de áreas vem do ENDEREÇO FÍSICO: o índice da filial e «SEM LOCAL»', async () => {
    // A tela lia só `ativo.endereco` dos ativos em memória: os locais que só
    // existem no índice da filial e os ativos sem endereço ficavam de fora.
    const daBase = [
      { displayName: 'ARQUIVO', total: 2, checked: 0, locKey: 'ARQUIVO' },
      { displayName: 'SEM LOCAL', total: 1, checked: 0, locKey: 'SEMLOCAL' }
    ];
    const espia = vi.spyOn(localDb.assets, 'getLocationsWithStats').mockResolvedValue(daBase);

    renderInventory(undefined, { assets: [], allAssets: [], selectedLocation: null });

    const seletor = await screen.findByRole('combobox', { name: 'Área do inventário' });
    await waitFor(() => {
      const opcoes = Array.from(seletor.querySelectorAll('option')).map((o) => o.textContent);
      expect(opcoes).toEqual(expect.arrayContaining(['ARQUIVO', 'SEM LOCAL']));
    });
    expect(espia).toHaveBeenCalledWith('F1');

    espia.mockRestore();
  });

  it('mesmo com a lista da base, «Outra área (digitar)» deixa digitar uma área nova', async () => {
    const { onUpdateAsset } = renderInventory(undefined, { selectedLocation: null });

    // A lista tem o endereço da base…
    const seletor = screen.getByRole('combobox', { name: 'Área do inventário' });
    // …e a opção de saída troca o seletor pelo campo digitado.
    fireEvent.change(seletor, { target: { value: '__area_livre__' } });

    const campo = screen.getByPlaceholderText('Digite a área (a base não tem endereço)');
    fireEvent.change(campo, { target: { value: 'ARQUIVO' } });

    fireEvent.click(screen.getByTitle('Leitor de código de barras / QR'));
    await waitFor(() => expect(onScanCapturado).not.toBeNull());
    await act(async () => {
      await onScanCapturado!('ETQ-AREA-1');
    });

    // A área digitada é a que fica gravada no ativo.
    expect(onUpdateAsset).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'AT-AREA-1', areaId: 'ARQUIVO', areaName: 'ARQUIVO' })
    );
  });

  it('o ativo salvo leva areaId e areaName da área escolhida', async () => {
    const { onUpdateAsset } = renderInventory(undefined, { selectedLocation: null });

    // Sem endereço aberto, a área é escolhida na lista de endereços da base.
    const seletor = screen.getByLabelText('Área do inventário');
    fireEvent.change(seletor, { target: { value: 'SALA 1' } });

    fireEvent.click(screen.getByTitle('Leitor de código de barras / QR'));
    await waitFor(() => expect(onScanCapturado).not.toBeNull());

    let desfecho: unknown;
    await act(async () => {
      desfecho = await onScanCapturado!('ETQ-AREA-1');
    });

    // A leitura aconteceu (gravação confirmada)…
    expect(desfecho).toBe(true);
    expect(onUpdateAsset).toHaveBeenCalledTimes(1);
    // …e o ativo salvo leva a área.
    expect(onUpdateAsset).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'AT-AREA-1',
        status: 'CONFERIDO',
        areaId: 'SALA 1',
        areaName: 'SALA 1'
      })
    );

    // A linha da base local guardou a mesma área.
    const gravado = await localDb.assets.scanAsset('ETQ-AREA-1', 'F1');
    expect(gravado).not.toBeNull();
    expect(gravado?.areaId).toBe('SALA 1');
    expect(gravado?.areaName).toBe('SALA 1');
  });
});
