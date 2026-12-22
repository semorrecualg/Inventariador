// @vitest-environment jsdom
// Aba CONFERIDOS: cartão mostra o GPS lido/registado e oferece o botão de
// câmara para acrescentar foto ao item escolhido. Na aba ATIVOS o botão de QR
// Code não aparece.
import 'fake-indexeddb/auto';

import React from 'react';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { sqliteService, db } from '../services/sqliteService';
import { localDb } from '../services/localDbService';
import {
  InventorySearchMode,
  ScanFeedbackMode,
  ScannerMode,
  type Asset,
  type User,
} from '../types';

vi.mock('../components/Scanner', () => ({
  default: () => <div data-testid="scanner-mock" />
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
  useDeviceMetrics: () => ({ temp: 30, level: 80, isPlugged: false, battery: 80, source: 'device' })
}));
vi.mock('../services/telemetryService', () => ({ telemetryService: { logTelemetry: vi.fn() } }));
vi.mock('../services/persistenceService', () => ({ queueAssetBackupMirror: vi.fn() }));
vi.mock('../services/geocodingService', () => ({ reverseGeocode: vi.fn() }));
vi.mock('../services/MemoryGuardService', () => ({
  MemoryGuardService: {
    waitForSafeMemory: vi.fn(async () => {}),
    purgeMemory: vi.fn(),
    releaseMassiveArray: vi.fn((a: unknown) => a)
  }
}));

const saveLocalPhoto = vi.hoisted(() => vi.fn(async () => {}));
vi.mock('../services/photoService', () => ({
  getAllLocalPhotoIds: vi.fn(async () => []),
  saveLocalPhoto
}));

const addToSyncQueue = vi.hoisted(() => vi.fn(async () => 'fila-1'));
vi.mock('../services/syncService', () => ({ addToSyncQueue }));

const compressImage = vi.hoisted(() => vi.fn(async (file: Blob) => file));
vi.mock('../utils/imageUtils', () => ({ compressImage }));

import Inventory from '../components/Inventory';

const ativoBase = {
  id: 'AT-PENDENTE',
  primarykey: 'AT-PENDENTE',
  tenantid: 'T1',
  filial: 'F1',
  etiqueta: 'ETQ-PENDENTE',
  status: 'EM USO',
  endereco: 'SALA 1',
  descricaodoativo: 'CADEIRA PENDENTE',
  qt: 1,
  _conferido: 0
} as unknown as Asset;

const ativoConferido = {
  ...ativoBase,
  id: 'AT-CONF',
  primarykey: 'AT-CONF',
  etiqueta: 'ETQ-CONF',
  descricaodoativo: 'MESA CONFERIDA',
  _conferido: true,
  latitude: -15.7942,
  longitude: -47.8825,
  _gps_accuracy: 14
} as unknown as Asset;

const ativoConferidoNuvem = {
  ...ativoBase,
  id: 'AT-NUVEM',
  primarykey: 'AT-NUVEM',
  etiqueta: 'ETQ-NUVEM',
  descricaodoativo: 'CADEIRA COM GPS DA NUVEM',
  _conferido: true,
  gps_lat: -8.5,
  gps_lng: -35
} as unknown as Asset;

const renderInventory = (overrides: Partial<React.ComponentProps<typeof Inventory>> = {}) => {
  const props: React.ComponentProps<typeof Inventory> = {
    assets: [ativoBase, ativoConferido, ativoConferidoNuvem],
    allAssets: [ativoBase, ativoConferido, ativoConferidoNuvem],
    onUpdateAsset: vi.fn(async () => {}),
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
  return render(<Inventory {...props} />);
};

describe('Inventory — aba CONFERIDOS com GPS e câmara; aba ATIVOS sem QR', () => {
  beforeEach(async () => {
    saveLocalPhoto.mockClear();
    addToSyncQueue.mockClear();
    compressImage.mockClear();
    localStorage.clear();
    await db.delete();
    await db.open();
    await sqliteService.init();
    await localDb.assets.bulkPut([ativoBase as never, ativoConferido as never, ativoConferidoNuvem as never]);
  });

  it('na aba ATIVOS não mostra o botão de QR Code nem a câmara', async () => {
    renderInventory();

    expect(await screen.findByText('ETQ-PENDENTE')).toBeTruthy();
    expect(screen.queryByLabelText(/Ver QR Code/)).toBeNull();
    expect(screen.queryByLabelText(/Adicionar foto/)).toBeNull();
    expect(screen.queryByTestId('gps-coordenadas')).toBeNull();
  });

  it('marca o ativo conferido que ficou sem posição de GPS', async () => {
    const semGps = {
      ...ativoBase,
      id: 'AT-SEM-GPS',
      primarykey: 'AT-SEM-GPS',
      etiqueta: 'ETQ-SEM-GPS',
      descricaodoativo: 'ITEM CONFERIDO SEM PONTO',
      _conferido: true
    } as unknown as Asset;

    await localDb.assets.bulkPut([semGps as never]);
    renderInventory({ assets: [semGps], allAssets: [semGps] });
    fireEvent.click(screen.getByRole('button', { name: 'Conferidos' }));

    expect(await screen.findByText('ETQ-SEM-GPS')).toBeTruthy();
    expect(screen.getByTestId('gps-ausente')).toBeTruthy();
    expect(screen.queryByTestId('gps-coordenadas')).toBeNull();
    // O total fica fixo acima da lista, para o auditor ver de uma vez.
    expect(screen.getByTestId('aviso-sem-gps').textContent).toContain(
      '1 conferido sem GPS neste endereço'
    );
  });

  it('usa o plural na faixa quando há mais do que um conferido sem posição', async () => {
    const semGpsA = {
      ...ativoBase,
      id: 'AT-SEM-GPS-A',
      primarykey: 'AT-SEM-GPS-A',
      etiqueta: 'ETQ-SEM-GPS-A',
      descricaodoativo: 'ITEM A SEM PONTO',
      _conferido: true
    } as unknown as Asset;
    const semGpsB = {
      ...semGpsA,
      id: 'AT-SEM-GPS-B',
      primarykey: 'AT-SEM-GPS-B',
      etiqueta: 'ETQ-SEM-GPS-B',
      descricaodoativo: 'ITEM B SEM PONTO'
    } as unknown as Asset;

    await localDb.assets.bulkPut([semGpsA as never, semGpsB as never]);
    renderInventory({ assets: [semGpsA, semGpsB], allAssets: [semGpsA, semGpsB] });
    fireEvent.click(screen.getByRole('button', { name: 'Conferidos' }));

    expect(await screen.findByText('ETQ-SEM-GPS-A')).toBeTruthy();
    expect(screen.getByTestId('aviso-sem-gps').textContent).toContain(
      '2 conferidos sem GPS neste endereço'
    );
  });

  it('não mostra o aviso de «sem GPS» quando todos os conferidos têm ponto', async () => {
    renderInventory();
    fireEvent.click(screen.getByRole('button', { name: 'Conferidos' }));

    expect(await screen.findByText('ETQ-CONF')).toBeTruthy();
    expect(screen.queryByTestId('aviso-sem-gps')).toBeNull();
  });

  it('na aba CONFERIDOS mostra o GPS lido e o GPS registado no cartão', async () => {
    renderInventory();

    fireEvent.click(screen.getByRole('button', { name: 'Conferidos' }));

    expect(await screen.findByText('ETQ-CONF')).toBeTruthy();
    const coordenadas = screen.getAllByTestId('gps-coordenadas').map((el) => el.textContent ?? '');
    expect(coordenadas.some((t) => t.includes('-15.794200, -47.882500'))).toBe(true);
    expect(coordenadas.some((t) => t.includes('-8.500000, -35.000000'))).toBe(true);
    expect(screen.getAllByLabelText(/Ver QR Code/)).toHaveLength(2);
    expect(screen.getAllByLabelText(/Adicionar foto/)).toHaveLength(2);
  });

  it('o botão de câmara guarda a foto no ativo escolhido e na fila da nuvem', async () => {
    renderInventory();

    fireEvent.click(screen.getByRole('button', { name: 'Conferidos' }));
    expect(await screen.findByText('ETQ-CONF')).toBeTruthy();

    fireEvent.click(screen.getByLabelText('Adicionar foto ao ativo ETQ-CONF'));
    const input = screen.getByLabelText('Escolher foto do ativo');
    const ficheiro = new File(['foto'], 'foto.jpg', { type: 'image/jpeg' });
    fireEvent.change(input, { target: { files: [ficheiro] } });

    await waitFor(() => expect(saveLocalPhoto).toHaveBeenCalledWith('AT-CONF', expect.any(Object)));
    await waitFor(() => expect(addToSyncQueue).toHaveBeenCalledWith('AT-CONF', expect.any(Object), 'T1'));
    expect(await screen.findByText(/Foto adicionada ao ativo ETQ-CONF/)).toBeTruthy();
  });
});
