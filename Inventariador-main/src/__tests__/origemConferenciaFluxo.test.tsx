// @vitest-environment jsdom
// ============================================================================
// origemConferenciaFluxo.test.tsx — a origem carimbada no FLUXO REAL
//
// O `origemConferencia.test.ts` prova a função pura: dado `origin`, devolve o
// carimbo. Não prova que a tela que confere chega a passar esse `origin` à
// gravação. Este monta o `App` verdadeiro (pilha de navegação, handlers e
// Dexie) e confirma o mesmo ativo pelas duas portas:
//
//   1. INVENTÁRIO — leitura do código no `Inventory` real: o registo que chega
//      ao aparelho fica com `_origemConferencia = '200'`;
//   2. CONCILIAÇÃO POR CONTAS (vinda do contrato) — confere no
//      `AccountReconciliation` real: o registo fica com `'600'`;
//   3. CONCILIAÇÃO com o INVENTÁRIO por baixo na pilha — o carimbo é `'200'`,
//      porque o `commitAssetUpdate` dá precedência ao ecrã anterior. O caso
//      fixa a regra atual em vez de a deixar só em comentário.
//
// A gravação item-a-item do `App` passa pelo buffer de mutações do aparelho
// (`localDb.assets.put`); o teste força o `flush` atómico — a MESMA operação
// que a regra dos 10 executa — para ler a linha que fica em Dexie.
//
// O `Scanner` é o único componente substituto (reduzido ao `onScan` real, como
// no `inventoryScanConfirmation.test.tsx`). Telas, handlers, carimbo e
// persistência são código de produção.
// ============================================================================
import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { render, screen, fireEvent, waitFor, act, cleanup } from '@testing-library/react';
import { db, sqliteService } from '../services/sqliteService';
import { localDb } from '../services/localDbService';
import { AppScreen, type Asset, type User } from '../types';
import { assentarEAntesDoTeardown, silenciarConsoleDoArranque } from './helpers/teardownBlindado';

const TENANT = 'CICOPAL';
const FILIAL = '010101 CICOPAL GO';
const ID = 'AT-ORIGEM-1';
// Sem hífenes: o `Inventory` procura pela etiqueta normalizada (`normalizeKey`).
const ETIQUETA = 'ETQORIGEM1';
const CONTA = '1234';

// O cliente Supabase abre realtime ao ser criado (import do App); jsdom não tem
// WebSocket. O stub tem de existir antes dos imports.
vi.hoisted(() => {
  class WebSocketInerte {
    static readonly CONNECTING = 0;
    static readonly OPEN = 1;
    static readonly CLOSING = 2;
    static readonly CLOSED = 3;
    readyState = 1;
    addEventListener() {}
    removeEventListener() {}
    dispatchEvent() { return true; }
    send() {}
    close() { this.readyState = 3; }
  }
  (globalThis as unknown as { WebSocket: unknown }).WebSocket = WebSocketInerte;
});

const USUARIO = {
  id: 'u-origem',
  email: 'auditor@example.com',
  username: 'auditor',
  name: 'Auditor de Campo',
  role: 'ADMIN',
  isAdmin: true,
  tenantid: TENANT,
  filial: FILIAL
} as unknown as User;

/** O ativo existe na base local, por conferir. */
const ATIVO = {
  id: ID,
  primarykey: ID,
  tenantid: TENANT,
  filial: FILIAL,
  etiqueta: ETIQUETA,
  descricaodoativo: 'CADEIRA GIRATORIA',
  descricao: 'CADEIRA GIRATORIA',
  status: 'EM USO',
  endereco: 'SALA 1',
  contacontabil: CONTA,
  qt: 1,
  vlraquisic: 1000,
  _conferido: 0,
  currentCampaignId: null
} as unknown as Asset;

vi.mock('../services/supabaseService', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    // Base local: a gravação não sai para a rede e o teste não depende de fila.
    getInitialDatabaseMode: () => 'INTERNAL',
    isInternalMode: true,
    testSupabaseConnection: async () => false,
    ensureUserProfile: async () => ({ ...USUARIO }),
    supabase: {
      auth: {
        getSession: vi.fn().mockResolvedValue({ data: { session: null }, error: null }),
        onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe: vi.fn() } } })),
        signInWithPassword: vi.fn().mockResolvedValue({ data: { user: null }, error: { message: 'off' } }),
        signOut: vi.fn().mockResolvedValue({ error: null })
      },
      channel: vi.fn(() => ({ on: vi.fn().mockReturnThis(), subscribe: vi.fn() })),
      from: vi.fn(() => ({
        select: vi.fn(() => ({
          eq: vi.fn(() => ({ single: vi.fn().mockResolvedValue({ data: null, error: null }) })),
          limit: vi.fn().mockResolvedValue({ data: [], error: null })
        })),
        upsert: vi.fn().mockResolvedValue({ error: null })
      }))
    }
  };
});

// `Scanner` reduzido ao protocolo do `onScan` real (o mesmo do
// inventoryScanConfirmation): a descodificação chama o handler do Inventory.
let onScanCapturado: ((result: string) => Promise<boolean | void>) | null = null;
vi.mock('../components/Scanner', () => ({
  default: (props: { onScan: (r: string) => Promise<boolean | void> | boolean | void }) => {
    onScanCapturado = (result: string) => props.onScan(result) as Promise<boolean | void>;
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
vi.mock('../hooks/useDeviceMetrics', () => ({ useDeviceMetrics: () => ({ temp: 30, level: 80, isPlugged: false }) }));
vi.mock('../services/telemetryService', () => ({
  telemetryService: {
    logTelemetry: vi.fn(),
    getDeviceMetrics: vi.fn(async () => ({ battery: 80, temp: 30, level: 80, isPlugged: false }))
  }
}));
vi.mock('../services/persistenceService', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    queueAssetBackupMirror: vi.fn()
  };
});
vi.mock('../services/photoService', () => ({ getAllLocalPhotoIds: vi.fn(async () => new Set()) }));
vi.mock('../services/geocodingService', () => ({ reverseGeocode: vi.fn() }));
vi.mock('../services/MemoryGuardService', () => ({
  MemoryGuardService: {
    waitForSafeMemory: vi.fn(async () => {}),
    purgeMemory: vi.fn(),
    releaseMassiveArray: vi.fn((a: unknown) => a)
  }
}));

import App from '../App';

/** A linha do ativo no aparelho. */
const lerRegisto = () => db.local_assets.get([TENANT, ID]);

/** Entrega ao Dexie o que o `put` do App deixou no buffer de mutações. */
const persistirNoAparelho = () =>
  act(async () => {
    // O commit grava em microtask e no buffer de alterações por campo
    // (`bufferFieldChange`, 600 ms). O flush é a MESMA operação que a regra dos
    // 10 e o temporizador executam; aqui é chamado à mão para a prova ler Dexie.
    await new Promise((resolve) => setTimeout(resolve, 700));
    await localDb.assets.flush();
    await sqliteService.flushFieldChanges();
  });

/** Espera até o App publicar o `pushScreen` e entra na tela pedida. */
const entrarNaTela = async (tela: AppScreen) => {
  await waitFor(() => expect(typeof window.pushScreen).toBe('function'), { timeout: 20_000 });
  await act(async () => {
    await window.pushScreen!(tela);
  });
};

/** Cartão do ativo na conciliação: o `div` que recebe o toque de conferência. */
const cartaoDoAtivo = async () => {
  const etiqueta = await screen.findByText(ETIQUETA, {}, { timeout: 20_000 });
  const cartao = etiqueta.closest('div[class*="cursor-pointer"]');
  if (!cartao) throw new Error('Cartão do ativo não encontrado na conciliação');
  return cartao;
};

beforeEach(async () => {
  silenciarConsoleDoArranque();
  localStorage.clear();
  sessionStorage.clear();
  onScanCapturado = null;
  window.location.hash = '';

  // Sessão local válida + filial escolhida: o arranque ancora no contrato e a
  // pilha aceita entrar no inventário.
  sessionStorage.setItem('app_current_user', JSON.stringify(USUARIO));
  sessionStorage.setItem('filial', FILIAL);
  sessionStorage.setItem('selectedUnit', FILIAL);
  localStorage.setItem('isDatabaseLoaded', 'true');

  await db.delete();
  await db.open();
  await sqliteService.init();
  await localDb.assets.bulkPut([ATIVO as never]);
});

afterEach(async () => {
  await assentarEAntesDoTeardown(cleanup);
});

describe('origem da conferência — fluxo real do App', () => {
  it('carimba 200 na leitura pelo INVENTÁRIO', async () => {
    render(
      <MemoryRouter>
        <App />
      </MemoryRouter>
    );

    await entrarNaTela(AppScreen.INVENTORY);
    // INVENTÁRIO POR ÁREA: o leitor só abre com uma área escolhida. O operador
    // escolhe-a no seletor da tela; aqui faz-se o mesmo antes de ler o código.
    // Espera-se a opção existir: um `<select>` sem a opção recusa o valor.
    await screen.findByRole('option', { name: 'SALA 1' }, { timeout: 20_000 });
    fireEvent.change(screen.getByLabelText('Área do inventário'), { target: { value: 'SALA 1' } });
    fireEvent.click(await screen.findByTitle('Leitor de código de barras / QR', {}, { timeout: 20_000 }));
    await waitFor(() => expect(onScanCapturado).not.toBeNull(), { timeout: 20_000 });

    let desfecho: unknown;
    await act(async () => {
      desfecho = await onScanCapturado!(ETIQUETA);
    });
    // A leitura foi gravada (o Scanner real só fecha a medição em `true`).
    expect(desfecho).toBe(true);
    await persistirNoAparelho();

    await waitFor(
      async () => {
        const gravado = await lerRegisto();
        expect(gravado?._conferido).toBeTruthy();
        expect(gravado?._origemConferencia).toBe('200');
      },
      { timeout: 20_000 }
    );
  }, 120_000);

  it('carimba 600 na conferência pela CONCILIAÇÃO POR CONTAS', async () => {
    render(
      <MemoryRouter>
        <App />
      </MemoryRouter>
    );

    // A esteira leva à conciliação a partir do contrato, sem passar pelo
    // inventário — a mesma porta que o auditor usa no dia-a-dia.
    await entrarNaTela(AppScreen.ACCOUNT_RECONCILIATION);
    await screen.findByPlaceholderText('PESQUISAR CONTA CONTÁBIL...', {}, { timeout: 20_000 });

    await act(async () => {
      fireEvent.click(await screen.findByText(CONTA, {}, { timeout: 20_000 }));
    });

    // O item está por conferir: a lista abre no separador «Pendente».
    await act(async () => {
      fireEvent.click(await cartaoDoAtivo());
    });
    await persistirNoAparelho();

    await waitFor(
      async () => {
        const gravado = await lerRegisto();
        expect(gravado?._conferido).toBeTruthy();
        expect(gravado?._origemConferencia).toBe('600');
      },
      { timeout: 20_000 }
    );
  }, 120_000);

  it('com o inventário por baixo na pilha, conferir na conciliação carimba 200 (precedência atual)', async () => {
    render(
      <MemoryRouter>
        <App />
      </MemoryRouter>
    );

    // Pilha real de quem saiu do inventário para a conciliação:
    // [CONTRATO, INVENTÁRIO, CONCILIAÇÃO]. `commitAssetUpdate` decide a origem
    // pelo ecrã ATUAL e pelo ANTERIOR, e o inventário tem precedência — por
    // isso este caminho carimba 200, não 600. É a regra que existe hoje; este
    // caso fixa-a para que uma mudança futura seja uma decisão, não um efeito
    // colateral.
    await entrarNaTela(AppScreen.INVENTORY);
    await entrarNaTela(AppScreen.ACCOUNT_RECONCILIATION);
    await screen.findByPlaceholderText('PESQUISAR CONTA CONTÁBIL...', {}, { timeout: 20_000 });

    await act(async () => {
      fireEvent.click(await screen.findByText(CONTA, {}, { timeout: 20_000 }));
    });

    await act(async () => {
      fireEvent.click(await cartaoDoAtivo());
    });
    await persistirNoAparelho();

    await waitFor(
      async () => {
        const gravado = await lerRegisto();
        expect(gravado?._conferido).toBeTruthy();
        // A conferência foi feita na conciliação, mas com o inventário na pilha.
        expect(gravado?._origemConferencia).toBe('200');
        expect(gravado?._origemTransacao).toBe('200');
      },
      { timeout: 20_000 }
    );
  }, 120_000);
});
