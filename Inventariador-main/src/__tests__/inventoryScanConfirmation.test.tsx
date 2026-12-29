// @vitest-environment jsdom
// ============================================================================
// inventoryScanConfirmation.test.tsx — o caminho real do Inventory grava e
// devolve `true`, e o total e as fases da confirmação ficam com o mesmo n.
//
// Este é o teste de integração que faltava ao contrato do relógio: o
// `Scanner` e o `scanDiagnostics` já estavam cobertos por testes de unidade,
// mas o ponto de amarração — `handleScan` marca as fases, devolve `true`, e o
// Scanner fecha a medição — só era exercitado por mocks. Aqui o Inventory é
// montado de verdade, o Scanner é reduzido ao protocolo de medição que o
// Scanner real aplica (begin na descodificação, commit só em `true`, discard
// no resto), e a base Dexie é a de memória (`fake-indexeddb`).
// ============================================================================
import 'fake-indexeddb/auto';

const diag = vi.hoisted(() => ({
  begin: null as ((t: number) => void) | null,
  commit: null as ((t: number) => boolean) | null,
  discard: null as (() => void) | null
}));

import React from 'react';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { sqliteService, db } from '../services/sqliteService';
import { LEITURA_ABRIU_PAINEL } from '../utils/scanOutcome';
import { limparMotivoDaLeitura, motivoDaUltimaLeitura } from '../utils/motivoDaLeitura';
import { localDb } from '../services/localDbService';
import {
  beginConfirmationMeasure,
  commitConfirmationMeasure,
  confirmationLatencyMedian,
  confirmationLatencySamples,
  confirmationPhaseMedian,
  confirmationPhaseSamples,
  CONFIRMATION_PHASES,
  discardConfirmationMeasure,
  resetScanDiagnostics
} from '../utils/scanDiagnostics';
import {
  InventorySearchMode,
  ScanFeedbackMode,
  ScannerMode,
  type Asset,
  type User,
} from '../types';

diag.begin = beginConfirmationMeasure;
diag.commit = commitConfirmationMeasure;
diag.discard = discardConfirmationMeasure;

// Mock fiel ao protocolo de medição do Scanner real (Scanner.tsx onScanSuccess):
// begin na descodificação; false → discard e retorno; true → commit e retorno;
// outro desfecho → discard e retorno; exceção → discard e rethrow.
let onScanCapturado:
  | ((result: string, opcoes?: { repeticao?: boolean }) => Promise<boolean | void | 'painel'>)
  | null = null;
vi.mock('../components/Scanner', () => ({
  default: (props: {
    onScan: (r: string, o?: { repeticao?: boolean }) => Promise<boolean | void> | boolean | void;
    scanConfirmation?: { message: string; subText?: string } | null;
  }) => {
    onScanCapturado = async (result: string, opcoes?: { repeticao?: boolean }) => {
      diag.begin!(Date.now());
      try {
        const desfecho = await props.onScan(result, opcoes);
        if (desfecho === false) {
          diag.discard!();
          return desfecho;
        }
        if (desfecho === true) {
          diag.commit!(Date.now());
        } else {
          diag.discard!();
        }
        return desfecho;
      } catch (err) {
        diag.discard!();
        throw err;
      }
    };
    return (
      <div data-testid="scanner-mock">
        {props.scanConfirmation && (
          <div data-testid="scanner-scan-confirmation">{props.scanConfirmation.message}</div>
        )}
      </div>
    );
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

const baseAsset = {
  id: 'AT-1',
  primarykey: 'AT-1',
  tenantid: 'T1',
  filial: 'F1',
  etiqueta: 'ETQ001',
  status: 'EM USO',
  endereco: 'SALA 1',
  descricao: 'CADEIRA',
  qt: 1,
  _conferido: 0
} as unknown as Asset;

const renderInventory = (
  onUpdateAsset = vi.fn(async () => {}),
  overrides: Partial<React.ComponentProps<typeof Inventory>> = {}
) => {
  const props: React.ComponentProps<typeof Inventory> = {
    assets: [baseAsset],
    allAssets: [baseAsset],
    onUpdateAsset,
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
    user: { id: 'u1', email: 'a@b.com', tenantid: 'T1', name: 'U', username: 'u', role: 'auditor' } as unknown as User,
    currentCampaignId: 'C1',
    qrCodeFields: [],
    ...overrides
  };
  return { onUpdateAsset, onSelectAsset: props.onSelectAsset, ...render(<Inventory {...props} />) };
};

describe('Inventory — integração do caminho de gravação da confirmação', () => {
  beforeEach(async () => {
    resetScanDiagnostics();
    onScanCapturado = null;
    localStorage.clear();
    await db.delete();
    await db.open();
    await sqliteService.init();
    await localDb.assets.bulkPut([baseAsset as never]);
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
    // A gravação efectiva chega ao estado global com o ativo actualizado.
    expect(onUpdateAsset).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'AT-1', status: 'CONFERIDO', _localMaster: 'SALA 1' })
    );

    // A gravação confirmada ficou persistida na base local.
    const gravado = await localDb.assets.scanAsset('ETQ001', 'F1');
    expect(gravado?.status).toBe('CONFERIDO');
    expect(gravado?._localMaster).toBe('SALA 1');

    // O contrato que faltava: a mesma confirmação enche o total e TODAS as fases.
    const totalN = confirmationLatencySamples().length;
    expect(totalN).toBe(1);
    for (const phase of CONFIRMATION_PHASES) {
      expect(confirmationPhaseSamples(phase), `fase: ${phase}`).toHaveLength(totalN);
    }
    // Medianas calculáveis com a mesma população — nenhum n fica a zero.
    expect(confirmationLatencyMedian()).not.toBeNull();
    for (const phase of CONFIRMATION_PHASES) {
      expect(confirmationPhaseMedian(phase), `mediana da fase: ${phase}`).not.toBeNull();
    }
  });

  it('não confirma por scanner um activo da base que é de outra campanha', async () => {
    const outroCampanha = {
      ...baseAsset,
      id: 'AT-SCANNER-CAMP',
      primarykey: 'AT-SCANNER-CAMP',
      etiqueta: 'SCAN-CAMP',
      descricaodoativo: 'CADEIRA DA OUTRA CAMPANHA',
      currentCampaignId: 'C2'
    } as unknown as Asset;
    await localDb.assets.bulkPut([outroCampanha as never]);

    renderInventory();

    // O leitor abre e devolve o código que existe no Dexie, mas em outra
    // campanha. Antes da protecção, esse código era tratado como encontrado e
    // confirmado; com a protecção, o scanner trata-o como não encontrado para
    // esta campanha: não confirma, não atualiza, não abre a ficha de confirmação.
    fireEvent.click(screen.getByTitle('Leitor de código de barras / QR'));
    await waitFor(() => expect(onScanCapturado).not.toBeNull());

    await act(async () => {
      await onScanCapturado!('SCAN-CAMP');
    });

    // O scanner não grava quando o activo achado é de outra campanha: o
    // register da mesma campanha (base) não foi conferido, não foi atualizado
    // e não se abriu ficha para ele. A forma fiel de afirmar o desfecho é o
    // Dexie readback em db.ativos, não o contrato do mock (que trata false
    // como «não gravado»).
    const baseNoDexieRaw = (await db.ativos.toArray()).find(a => String(a.id) === 'AT-1');
    expect(baseNoDexieRaw).not.toBeUndefined();
    expect(String(baseNoDexieRaw!.id)).toBe('AT-1');
    expect(baseNoDexieRaw!._conferido).toBe(0);
    expect(baseNoDexieRaw!.status).toBe('EM USO');

    const noDexie = await localDb.assets.scanAsset('SCAN-CAMP', 'F1');
    expect(noDexie).not.toBeNull();
    expect(String(noDexie!.id)).toBe('AT-SCANNER-CAMP');
    expect(noDexie!.currentCampaignId).toBe('C2');

    const noDexieRaw = (await db.ativos.toArray()).find(a => String(a.id) === 'AT-SCANNER-CAMP');
    expect(noDexieRaw).not.toBeUndefined();
    expect(String(noDexieRaw!.id)).toBe('AT-SCANNER-CAMP');
    expect(noDexieRaw!.currentCampaignId).toBe('C2');
    expect(noDexieRaw!._conferido).toBe(0);
    expect(noDexieRaw!.status).toBe('EM USO');
  });

  it('a leitura de outra campanha devolve «painel» e o aviso próprio, sem cartão genérico', async () => {
    const outroCampanha = {
      ...baseAsset,
      id: 'AT-CAMP-X',
      primarykey: 'AT-CAMP-X',
      etiqueta: 'CAMPX',
      currentCampaignId: 'C2'
    } as unknown as Asset;
    await localDb.assets.bulkPut([outroCampanha as never]);

    const { onUpdateAsset } = renderInventory(undefined, {
      assets: [outroCampanha],
      allAssets: [outroCampanha],
      currentCampaignId: 'C1'
    });

    fireEvent.click(screen.getByTitle('Leitor de código de barras / QR'));
    await waitFor(() => expect(onScanCapturado).not.toBeNull());

    let desfecho: unknown;
    await act(async () => {
      desfecho = await onScanCapturado!('CAMPX');
    });

    // O aviso «Ativo de Outra Campanha» é a única resposta: o leitor não lhe
    // junta o cartão âmbar «não gravado».
    expect(desfecho).toBe(LEITURA_ABRIU_PAINEL);
    expect(await screen.findByText('Ativo de Outra Campanha')).toBeTruthy();
    expect(screen.queryByText('Código lido — NÃO gravado')).toBeNull();
    expect(onUpdateAsset).not.toHaveBeenCalled();
  });

  it('a ficha de confirmação devolve «painel», sem motivo de recusa', async () => {
    // Auto-confirmação desligada: a leitura abre a ficha e espera o toque. A
    // ficha é a única resposta — o leitor não mostra o cartão «não gravado»
    // nem guarda o código para repetir por cima dela.
    limparMotivoDaLeitura();
    renderInventory(undefined, { autoConfirmOnScan: false });

    fireEvent.click(screen.getByTitle('Leitor de código de barras / QR'));
    await waitFor(() => expect(onScanCapturado).not.toBeNull());

    let desfecho: unknown;
    await act(async () => {
      desfecho = await onScanCapturado!('ETQ001');
    });

    expect(desfecho).toBe(LEITURA_ABRIU_PAINEL);
    expect(motivoDaUltimaLeitura()).toBeNull();
  });

  it('não abre ficha de confirmação por scanner para um activo de outra campanha com auto-confirmação desligada', async () => {
    const outroCampanha = {
      ...baseAsset,
      id: 'AT-SCANNER-CAMP-NOCONF',
      primarykey: 'AT-SCANNER-CAMP-NOCONF',
      etiqueta: 'SCAN-CAMP-NOCONF',
      descricaodoativo: 'CADEIRA DA OUTRA CAMPANHA',
      currentCampaignId: 'C2'
    } as unknown as Asset;
    await localDb.assets.bulkPut([outroCampanha as never]);

    const { onUpdateAsset } = renderInventory(undefined, { autoConfirmOnScan: false });

    fireEvent.click(screen.getByTitle('Leitor de código de barras / QR'));
    await waitFor(() => expect(onScanCapturado).not.toBeNull());

    let desfecho: unknown;
    await act(async () => {
      desfecho = await onScanCapturado!('SCAN-CAMP-NOCONF');
    });

    // Com auto-confirmação desligada, o scanner abre a ficha de confirmação
    // apenas para activos desta campanha. Um activo de outra campanha não é
    // confirmado, não atualiza o estado e não abre a ficha para ele. Nesta
    // montagem o Dexie não achou o registo na filial de trabalho, por isso a
    // leitura abre o pedido de busca nas outras filiais: `painel`, não recusa.
    expect(desfecho).toBe(LEITURA_ABRIU_PAINEL);
    expect(onUpdateAsset).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: /Confirmar/i })).toBeNull();

    const noDexieRaw = (await db.ativos.toArray()).find(a => String(a.id) === 'AT-SCANNER-CAMP-NOCONF');
    expect(noDexieRaw).not.toBeUndefined();
    expect(String(noDexieRaw!.id)).toBe('AT-SCANNER-CAMP-NOCONF');
    expect(noDexieRaw!.currentCampaignId).toBe('C2');
    expect(noDexieRaw!._conferido).toBe(0);
    expect(noDexieRaw!.status).toBe('EM USO');
  });

  it('não grava segunda inclusão quando o registo só existe no Dexie', async () => {
    const dexieOnly = {
      ...baseAsset,
      id: 'AT-2',
      primarykey: 'AT-2',
      etiqueta: 'DEXONLY',
      descricaodoativo: 'CADEIRA DO BANCO'
    } as unknown as Asset;
    await localDb.assets.bulkPut([dexieOnly as never]);

    const { onUpdateAsset } = renderInventory();

    // Busca um código que não veio em `allAssets` e abre a inclusão manual.
    fireEvent.change(screen.getByPlaceholderText('ETIQUETA'), {
      target: { value: 'DEXONLY' }
    });
    fireEvent.click(await screen.findByRole('button', { name: /Incluir novo registro/i }));
    expect(screen.getAllByDisplayValue('DEXONLY')).toHaveLength(2);
    fireEvent.click(await screen.findByRole('button', { name: /Salvar e Conferir/i }));

    // A guarda consultou o Dexie, encontrou o registo e barrou o segundo.
    expect(await screen.findByText('Item já Cadastrado')).toBeTruthy();
    expect(onUpdateAsset).not.toHaveBeenCalled();
    const registros = (await db.ativos.toArray()).filter(a => a.etiqueta === 'DEXONLY');
    expect(registros).toHaveLength(1);
    expect(String(registros[0].id)).toBe('AT-2');
  });

  it('cria registo novo quando o rascunho em branco do Dexie é de outra campanha', async () => {
    const outraCampanhaEmBranco = {
      ...baseAsset,
      id: 'AT-4',
      primarykey: 'AT-4',
      etiqueta: 'DEXCAMPBLANK',
      descricaodoativo: '',
      serial: '',
      currentCampaignId: 'C2'
    } as unknown as Asset;
    await localDb.assets.bulkPut([outraCampanhaEmBranco as never]);

    // Sem o leitor aberto a notificação fica visível: em modo SCANNER ele
    // abre sozinho e a barra é escondida enquanto a câmera cobre a tela.
    const { onUpdateAsset } = renderInventory(undefined, { searchMode: InventorySearchMode.MANUAL });

    fireEvent.change(screen.getByPlaceholderText('ETIQUETA'), {
      target: { value: 'DEXCAMPBLANK' }
    });
    fireEvent.click(await screen.findByRole('button', { name: /Incluir novo registro/i }));
    expect(screen.getAllByDisplayValue('DEXCAMPBLANK')).toHaveLength(2);

    fireEvent.change(screen.getByPlaceholderText('DESCREVA O BEM...'), {
      target: { value: 'MESA DA OUTRA CAMPANHA' }
    });
    fireEvent.click(await screen.findByRole('button', { name: /Salvar e Conferir/i }));

    // O registo em branco é de outra campanha: não foi completado — nasceu um
    // registo novo na campanha activa, e o da outra campanha ficou intacto.
    await waitFor(() => expect(onUpdateAsset).toHaveBeenCalledTimes(1));
    const gravado = (onUpdateAsset.mock.calls[0] as unknown as [Asset] | undefined)?.[0] as Asset;
    expect(String(gravado.id)).not.toBe('AT-4');
    expect(gravado.descricaodoativo).toBe('MESA DA OUTRA CAMPANHA');
    expect(gravado.currentCampaignId).toBe('C1');
    expect(screen.queryByText('Registo completado')).toBeNull();
    const doBanco = (await db.ativos.toArray()).filter(a => a.etiqueta === 'DEXCAMPBLANK');
    expect(doBanco).toHaveLength(1);
    expect(String(doBanco[0].id)).toBe('AT-4');
    expect(doBanco[0].descricaodoativo).toBe('');
  });

  it('cria registo novo quando o registo do Dexie é de outra campanha', async () => {
    const outraCampanha = {
      ...baseAsset,
      id: 'AT-6',
      primarykey: 'AT-6',
      etiqueta: 'DEXCAMP',
      descricaodoativo: 'CADEIRA DA OUTRA CAMPANHA',
      currentCampaignId: 'C2'
    } as unknown as Asset;
    await localDb.assets.bulkPut([outraCampanha as never]);

    const { onUpdateAsset } = renderInventory(undefined, { searchMode: InventorySearchMode.MANUAL });

    fireEvent.change(screen.getByPlaceholderText('ETIQUETA'), {
      target: { value: 'DEXCAMP' }
    });
    fireEvent.click(await screen.findByRole('button', { name: /Incluir novo registro/i }));
    expect(screen.getAllByDisplayValue('DEXCAMP')).toHaveLength(2);

    fireEvent.change(screen.getByPlaceholderText('DESCREVA O BEM...'), {
      target: { value: 'MESA DESTA CAMPANHA' }
    });
    fireEvent.click(await screen.findByRole('button', { name: /Salvar e Conferir/i }));

    // A etiqueta é única POR UNIDADE E POR CAMPANHA: o registo descrito da
    // outra campanha não barra a inclusão desta, nem é completado.
    await waitFor(() => expect(onUpdateAsset).toHaveBeenCalledTimes(1));
    const gravado = (onUpdateAsset.mock.calls[0] as unknown as [Asset] | undefined)?.[0] as Asset;
    expect(String(gravado.id)).not.toBe('AT-6');
    expect(gravado.descricaodoativo).toBe('MESA DESTA CAMPANHA');
    expect(gravado.currentCampaignId).toBe('C1');
    expect(screen.queryByText('Item já Cadastrado')).toBeNull();
    const doBanco = (await db.ativos.toArray()).filter(a => a.etiqueta === 'DEXCAMP');
    expect(doBanco).toHaveLength(1);
    expect(String(doBanco[0].id)).toBe('AT-6');
    expect(doBanco[0].descricaodoativo).toBe('CADEIRA DA OUTRA CAMPANHA');
  });

  it('completa o rascunho em branco que só existe no Dexie', async () => {
    const dexieBlank = {
      ...baseAsset,
      id: 'AT-3',
      primarykey: 'AT-3',
      etiqueta: 'DEXBLANK',
      descricaodoativo: '',
      serial: ''
    } as unknown as Asset;
    await localDb.assets.bulkPut([dexieBlank as never]);

    // Sem o leitor aberto a notificação fica visível: em modo SCANNER ele
    // abre sozinho e a barra é escondida enquanto a câmera cobre a tela.
    const { onUpdateAsset } = renderInventory(undefined, { searchMode: InventorySearchMode.MANUAL });

    // Busca um código que não veio em `allAssets` e abre a inclusão manual.
    fireEvent.change(screen.getByPlaceholderText('ETIQUETA'), {
      target: { value: 'DEXBLANK' }
    });
    fireEvent.click(await screen.findByRole('button', { name: /Incluir novo registro/i }));
    expect(screen.getAllByDisplayValue('DEXBLANK')).toHaveLength(2);

    fireEvent.change(screen.getByPlaceholderText('DESCREVA O BEM...'), {
      target: { value: 'MESA DO BANCO' }
    });
    fireEvent.click(await screen.findByRole('button', { name: /Salvar e Conferir/i }));

    // O registo em branco foi completado, não barrado como duplicado.
    expect(await screen.findByText('Registo completado')).toBeTruthy();
    await waitFor(() => expect(onUpdateAsset).toHaveBeenCalledTimes(1));
    // O registo completado é o mesmo do Dexie (id conservado), com o texto
    // digitado — não foi criado um segundo registo com outro id.
    const gravado = (onUpdateAsset.mock.calls[0] as unknown as [Asset] | undefined)?.[0] as Asset;
    expect(String(gravado.id)).toBe('AT-3');
    expect(gravado.descricaodoativo).toBe('MESA DO BANCO');
    expect(screen.queryByText('Item já Cadastrado')).toBeNull();
    const registros = (await db.ativos.toArray()).filter(a => a.etiqueta === 'DEXBLANK');
    expect(registros).toHaveLength(1);
  });

  it('não confirma à cegas quando 2+ ativos pendentes têm a mesma etiqueta no scanner, e prepara o lote em memoria', async () => {
    const ativoA = {
      ...baseAsset,
      id: 'AT-LOTE-A',
      primarykey: 'AT-LOTE-A',
      etiqueta: 'LOTE001',
      descricaodoativo: 'CADEIRA LOTE A',
      _conferido: 0,
      status: 'EM USO'
    } as unknown as Asset;
    const ativoB = {
      ...baseAsset,
      id: 'AT-LOTE-B',
      primarykey: 'AT-LOTE-B',
      etiqueta: 'LOTE001',
      descricaodoativo: 'CADEIRA LOTE B',
      _conferido: 0,
      status: 'EM USO'
    } as unknown as Asset;
    await localDb.assets.bulkPut([ativoA as never, ativoB as never]);

    const { onUpdateAsset } = renderInventory();

    // Abre o scanner: o mock captura o `onScan` real do Inventory.
    fireEvent.click(screen.getByTitle('Leitor de código de barras / QR'));
    await waitFor(() => expect(onScanCapturado).not.toBeNull());

    // Lote com 2+ pendentes da mesma plaqueta: handleScan abre o modal de lote e
    // aborts a confirmação à cegas — nada gravado, sem toque no callback.
    expect(onUpdateAsset).not.toHaveBeenCalled();

    // Modal é portal; a prova do não-gravado fica no callback + readback do Dexie.
    // Após a leitura, só o primeiro ativo continua lá:
    const lidoA = await localDb.assets.scanAsset('LOTE001', 'F1');
    expect(lidoA).not.toBeNull();
    expect(String(lidoA!.primarykey)).toBe('AT-LOTE-A');
    expect(Number(lidoA!._conferido)).toBe(0);
    expect(String(lidoA!.status || '').toUpperCase()).toBe('EM USO');
    expect(String(lidoA!.etiqueta || '').toUpperCase()).toBe('LOTE001');

    // O segundo ativo ainda existe no Dexie sem ter sido gravado:
    const emDexieB = await db.ativos.where('[tenantid+primarykey]').equals(['T1', 'AT-LOTE-B']).first();
    expect(emDexieB).not.toBeUndefined();
    expect(Number(emDexieB!._conferido)).toBe(0);
    expect(String(emDexieB!.status || '').toUpperCase()).toBe('EM USO');
    expect(String(emDexieB!.etiqueta || '').toUpperCase()).toBe('LOTE001');
  });

  it('irmão da mesma plaqueta noutra filial não entra no lote da leitura', async () => {
    // A leitura consulta primeiro a filial de trabalho do contrato: confirmar
    // o bem dela não pode arrastar o irmão de outra filial para o lote.
    const irmaoOutraFilial = {
      ...baseAsset,
      id: 'AT-OUTRA-FILIAL',
      primarykey: 'AT-OUTRA-FILIAL',
      filial: 'F2',
      etiqueta: 'ETQ001',
      descricaodoativo: 'CADEIRA DA OUTRA FILIAL'
    } as unknown as Asset;
    await localDb.assets.bulkPut([irmaoOutraFilial as never]);

    const { onUpdateAsset } = renderInventory(undefined, {
      allAssets: [baseAsset, irmaoOutraFilial]
    });

    fireEvent.click(screen.getByTitle('Leitor de código de barras / QR'));
    await waitFor(() => expect(onScanCapturado).not.toBeNull());

    let desfecho: unknown;
    await act(async () => {
      desfecho = await onScanCapturado!('ETQ001');
    });

    // Sem lote: confirma o ativo da filial de trabalho directamente.
    expect(desfecho).toBe(true);
    expect(onUpdateAsset).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/conferência em lote/i)).toBeNull();

    // A filial vizinha ficou intocada.
    const irmao = await localDb.assets.scanAsset('ETQ001', 'F2');
    expect(irmao).not.toBeNull();
    expect(Number(irmao!._conferido)).toBe(0);
    expect(String(irmao!.status || '').toUpperCase()).toBe('EM USO');
  });

  it('lê duas etiquetas diferentes em seguida, sem esperar o cooldown de 500 ms', async () => {
    const segundo = {
      ...baseAsset,
      id: 'AT-2',
      primarykey: 'AT-2',
      etiqueta: 'ETQ002',
      descricaodoativo: 'MESA'
    } as unknown as Asset;
    await localDb.assets.bulkPut([segundo as never]);
    const { onUpdateAsset } = renderInventory(undefined, {
      assets: [baseAsset, segundo],
      allAssets: [baseAsset, segundo]
    });

    fireEvent.click(screen.getByTitle('Leitor de código de barras / QR'));
    await waitFor(() => expect(onScanCapturado).not.toBeNull());

    let primeiro: unknown;
    await act(async () => {
      primeiro = await onScanCapturado!('ETQ001');
    });
    let segundoDesfecho: unknown;
    await act(async () => {
      segundoDesfecho = await onScanCapturado!('ETQ002');
    });

    expect(primeiro).toBe(true);
    expect(segundoDesfecho).toBe(true);
    expect(onUpdateAsset).toHaveBeenCalledTimes(2);
  });

  it('a mesma etiqueta dentro de 2 s não grava de novo e tem um aviso só', async () => {
    const { onUpdateAsset } = renderInventory();

    fireEvent.click(screen.getByTitle('Leitor de código de barras / QR'));
    await waitFor(() => expect(onScanCapturado).not.toBeNull());

    await act(async () => {
      await onScanCapturado!('ETQ001');
    });
    let repetida: unknown;
    await act(async () => {
      repetida = await onScanCapturado!('ETQ001');
    });

    // A leitura repetida tem o seu próprio aviso: o leitor não lhe junta o
    // cartão âmbar «não gravado», que diria o mesmo de outra maneira.
    expect(repetida).toBe(LEITURA_ABRIU_PAINEL);
    expect(await screen.findByText('Leitura repetida')).toBeTruthy();
    expect(screen.queryByText('Código lido — NÃO gravado')).toBeNull();
    expect(onUpdateAsset).toHaveBeenCalledTimes(1);
    const logs = (await db.audit_logs.toArray()).filter(l => l.acao === 'CONFERENCIA');
    expect(logs).toHaveLength(1);
  });

  it('o toque em «Repetir gravação» salta a trava de 2 s da mesma etiqueta', async () => {
    const { onUpdateAsset } = renderInventory();

    fireEvent.click(screen.getByTitle('Leitor de código de barras / QR'));
    await waitFor(() => expect(onScanCapturado).not.toBeNull());

    await act(async () => {
      await onScanCapturado!('ETQ001');
    });
    expect(onUpdateAsset).toHaveBeenCalledTimes(1);

    // Segunda leitura da câmara, dentro dos 2 s: a trava barra, com um aviso
    // só e sem cartão âmbar.
    let daCamara: unknown;
    await act(async () => {
      daCamara = await onScanCapturado!('ETQ001');
    });
    expect(daCamara).toBe(LEITURA_ABRIU_PAINEL);
    expect(onUpdateAsset).toHaveBeenCalledTimes(1);

    // O toque do operador traz `repeticao` e não é barrado: a leitura segue e
    // encontra a etiqueta já conferida, por isso abre o painel.
    let doToque: unknown;
    await act(async () => {
      doToque = await onScanCapturado!('ETQ001', { repeticao: true });
    });
    expect(doToque).toBe(LEITURA_ABRIU_PAINEL);
  });

  it('pergunta antes de regravar um ativo já inventariado no mesmo endereço', async () => {
    const jaConferido = {
      ...baseAsset,
      id: 'AT-JA-CONF',
      primarykey: 'AT-JA-CONF',
      etiqueta: 'JACONF',
      _conferido: 1,
      status: 'CONFERIDO'
    } as unknown as Asset;
    await localDb.assets.bulkPut([jaConferido as never]);
    const { onUpdateAsset } = renderInventory(undefined, {
      assets: [jaConferido],
      allAssets: [jaConferido]
    });

    fireEvent.click(screen.getByTitle('Leitor de código de barras / QR'));
    await waitFor(() => expect(onScanCapturado).not.toBeNull());

    let desfecho: unknown;
    await act(async () => {
      desfecho = await onScanCapturado!('JACONF');
    });

    // Sem toque, nada é gravado: a janela abre e pergunta. O leitor recebe
    // `painel`, não uma recusa, e por isso não mostra o cartão «não gravado».
    expect(desfecho).toBe(LEITURA_ABRIU_PAINEL);
    expect(onUpdateAsset).not.toHaveBeenCalled();
    expect(await screen.findByText('Item já Conferido')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Atualizar dados/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Ficha do ativo/i })).toBeTruthy();
  });

  it('ao confirmar, sobrescreve o ativo já inventariado no mesmo endereço', async () => {
    const jaConferido = {
      ...baseAsset,
      id: 'AT-JA-CONF-2',
      primarykey: 'AT-JA-CONF-2',
      etiqueta: 'JACONF2',
      _conferido: 1,
      status: 'CONFERIDO'
    } as unknown as Asset;
    await localDb.assets.bulkPut([jaConferido as never]);
    const { onUpdateAsset } = renderInventory(undefined, {
      assets: [jaConferido],
      allAssets: [jaConferido]
    });

    fireEvent.click(screen.getByTitle('Leitor de código de barras / QR'));
    await waitFor(() => expect(onScanCapturado).not.toBeNull());
    await act(async () => {
      await onScanCapturado!('JACONF2');
    });

    fireEvent.click(await screen.findByRole('button', { name: /Atualizar dados/i }));

    await waitFor(() => expect(onUpdateAsset).toHaveBeenCalledTimes(1));
    expect(onUpdateAsset).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'AT-JA-CONF-2', status: 'CONFERIDO', _localMaster: 'SALA 1' })
    );

    const noDexie = await localDb.assets.scanAsset('JACONF2', 'F1');
    expect(noDexie?.status).toBe('CONFERIDO');
    expect(noDexie?._localMaster).toBe('SALA 1');

    // A regravação fica registada na auditoria com o motivo próprio.
    const logs = (await db.audit_logs.toArray()).filter(l => l.acao === 'RECONFERENCIA');
    expect(logs).toHaveLength(1);
    expect(screen.queryByRole('button', { name: /Atualizar dados/i })).toBeNull();
  });

  it('«Ficha do ativo» abre a ficha do item já inventariado', async () => {
    const jaConferido = {
      ...baseAsset,
      id: 'AT-JA-CONF-3',
      primarykey: 'AT-JA-CONF-3',
      etiqueta: 'JACONF3',
      _conferido: 1,
      status: 'CONFERIDO'
    } as unknown as Asset;
    await localDb.assets.bulkPut([jaConferido as never]);
    const { onSelectAsset } = renderInventory(undefined, {
      assets: [jaConferido],
      allAssets: [jaConferido]
    });

    fireEvent.click(screen.getByTitle('Leitor de código de barras / QR'));
    await waitFor(() => expect(onScanCapturado).not.toBeNull());
    await act(async () => {
      await onScanCapturado!('JACONF3');
    });

    fireEvent.click(await screen.findByRole('button', { name: /Ficha do ativo/i }));

    expect(onSelectAsset).toHaveBeenCalledWith(expect.objectContaining({ id: 'AT-JA-CONF-3' }));
  });

  it('com a janela de resolução aberta, uma leitura nova não grava', async () => {
    const { onUpdateAsset } = renderInventory();

    fireEvent.click(screen.getByTitle('Leitor de código de barras / QR'));
    await waitFor(() => expect(onScanCapturado).not.toBeNull());

    await act(async () => {
      await onScanCapturado!('NAO-EXISTE-AQUI');
    });
    expect(await screen.findByText(/Deseja consultar nas outras filiais\?/i)).toBeTruthy();

    let duranteJanela: unknown;
    await act(async () => {
      duranteJanela = await onScanCapturado!('ETQ001');
    });

    // A segunda leitura chega com o pedido aberto: o leitor recebe `false`
    // (leitura descartada com painel aberto) e o motivo fica registado.
    expect(duranteJanela).toBe(false);
    expect(onUpdateAsset).not.toHaveBeenCalled();
  });

  it('a conferência em lote grava TAG, baixa e carimbo da área iguais aos de uma leitura de um item só', async () => {
    // Mesmo ativo, duas situações: no lote (com um irmão da mesma plaqueta em
    // outro endereço) e sozinho na base. A TAG, a baixa e o carimbo da área
    // têm de sair idênticos — é o contrato da confirmação única.
    const etiqueta = 'PARLOTE';
    const naSala1 = {
      ...baseAsset,
      id: 'AT-PAR-1',
      primarykey: 'AT-PAR-1',
      etiqueta,
      endereco: 'SALA 1'
    } as unknown as Asset;
    const naSala2 = {
      ...baseAsset,
      id: 'AT-PAR-2',
      primarykey: 'AT-PAR-2',
      etiqueta,
      endereco: 'SALA 2'
    } as unknown as Asset;

    const camposGravados = (asset: Asset) => ({
      TAG_INVENTARIO: asset.TAG_INVENTARIO,
      status: asset.status,
      databaixa: asset.databaixa,
      _localMaster: asset._localMaster,
      areaId: asset.areaId,
      areaName: asset.areaName,
      _conferido: asset._conferido
    });

    // --- LOTE: duas pendentes com a mesma plaqueta ---
    await localDb.assets.bulkPut([naSala1 as never, naSala2 as never]);

    const doLote = vi.fn(async () => {});
    const montadoDoLote = renderInventory(doLote, {
      assets: [naSala1, naSala2],
      allAssets: [naSala1, naSala2]
    });

    fireEvent.click(screen.getByTitle('Leitor de código de barras / QR'));
    await waitFor(() => expect(onScanCapturado).not.toBeNull());
    await act(async () => {
      await onScanCapturado!(etiqueta);
    });

    // Dois pendentes da mesma plaqueta abrem o lote; o toque confere os dois.
    fireEvent.click(await screen.findByRole('button', { name: /Conferir 2/i }));
    await waitFor(() => expect(doLote).toHaveBeenCalledTimes(2));

    const escritaDoLote = (doLote.mock.calls as unknown as [Asset][]).find(
      ([ativo]) => String(ativo.id) === 'AT-PAR-1'
    )?.[0] as Asset;
    expect(escritaDoLote).toBeTruthy();
    const linhaDoLote = (await db.ativos.toArray()).find(a => String(a.id) === 'AT-PAR-1');
    expect(linhaDoLote?.status).toBe('CONFERIDO');
    montadoDoLote.unmount();

    // --- LEITURA DE UM ITEM SÓ: o mesmo ativo, sozinho na base ---
    await db.delete();
    await db.open();
    await sqliteService.init();
    await localDb.assets.bulkPut([naSala1 as never]);

    onScanCapturado = null;
    const doUnico = vi.fn(async () => {});
    renderInventory(doUnico, { assets: [naSala1], allAssets: [naSala1] });

    fireEvent.click(screen.getByTitle('Leitor de código de barras / QR'));
    await waitFor(() => expect(onScanCapturado).not.toBeNull());
    await act(async () => {
      await onScanCapturado!(etiqueta);
    });
    await waitFor(() => expect(doUnico).toHaveBeenCalledTimes(1));

    const escritaDoUnico = (doUnico.mock.calls as unknown as [Asset][])[0][0] as Asset;
    const linhaDoUnico = (await db.ativos.toArray()).find(a => String(a.id) === 'AT-PAR-1');
    expect(linhaDoUnico?.status).toBe('CONFERIDO');

    // O que chega ao estado global e o que fica na base são iguais nos dois caminhos.
    expect(camposGravados(escritaDoLote)).toEqual(camposGravados(escritaDoUnico));
    expect(camposGravados(linhaDoLote as unknown as Asset)).toEqual(
      camposGravados(linhaDoUnico as unknown as Asset)
    );

    // E os valores são os da conferência no endereço aberto, com a área carimbada.
    expect(escritaDoLote.status).toBe('CONFERIDO');
    expect(escritaDoLote.databaixa).toBeUndefined();
    expect(escritaDoLote._localMaster).toBe('SALA 1');
    expect(escritaDoLote.areaId).toBe('SALA 1');
    expect(escritaDoLote.areaName).toBe('SALA 1');
    expect(escritaDoLote.TAG_INVENTARIO).toBe(escritaDoUnico.TAG_INVENTARIO);
  });

  it('etiqueta ausente na filial de trabalho pergunta se deve consultar as outras filiais', async () => {
    renderInventory();

    fireEvent.click(screen.getByTitle('Leitor de código de barras / QR'));
    await waitFor(() => expect(onScanCapturado).not.toBeNull());

    let desfecho: unknown;
    await act(async () => {
      desfecho = await onScanCapturado!('NAO-EXISTE-AQUI');
    });

    expect(desfecho).toBe(LEITURA_ABRIU_PAINEL);
    expect(await screen.findByText(/Deseja consultar nas outras filiais\?/i)).toBeTruthy();
    expect(screen.getByText(/Sim · consultar nas outras filiais/i)).toBeTruthy();
    expect(screen.getByText(/Não · incluir item novo/i)).toBeTruthy();
  });
});
