// @vitest-environment jsdom
// src/__tests__/painelControleNomeUnico.test.tsx
// Item 4 da agenda — nome único: o cartão do contrato e o overlay têm o
// mesmo nome (PAINEL DE CONTROLE), para um utilizador novo perceber que
// são o mesmo sítio. Os dois nomes vêm dos sítios reais — o do cartão da
// fonte do WorkContextSelector, o do overlay do DOM renderizado e da fonte
// do MainMenu — sem literais partilhados: se alguém repuser o título antigo
// num dos lados, a comparação falha.
import { describe, it, expect, vi, afterEach } from 'vitest';
import React from 'react';
import { render, screen, cleanup } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import MainMenu from '../components/MainMenu';
import {
  DatabaseMode,
  ScanFeedbackMode,
  ScannerMode,
  type User
} from '../types';

const getFileStatus = vi.hoisted(() =>
  vi.fn().mockResolvedValue({ status: 'OK', path: 'Directory.Data/gbr_kardek.db' })
);

vi.mock('../services/localDbService', () => ({
  localDb: { unitConfigs: { toArray: vi.fn().mockResolvedValue([]) } },
  readVirtualSnapshot: vi.fn().mockResolvedValue(null)
}));

vi.mock('../services/sqliteService', () => ({
  db: {
    unit_configs: { toArray: vi.fn().mockResolvedValue([]) },
    local_assets: { each: vi.fn() }
  },
  sqliteService: { getFileStatus }
}));

afterEach(cleanup);

const ADMIN = { id: '1', name: 'Admin', email: 'admin@gbr.com.br', role: 'MASTER', tenantid: 'TENANT1' } as User;
// Via variável (não literal): o Vite reescreve `new URL('literal', import.meta.url)` como asset.
const ler = (rel: string): string =>
  readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf-8');
const FONTE_CONTRATO = ler('../components/WorkContextSelector.tsx');
const FONTE_OVERLAY = ler('../components/MainMenu.tsx');

/** Título real do cartão: o primeiro <p> dentro do botão `admin-full-panel`. */
function tituloCartao(): string {
  const apos = FONTE_CONTRATO.slice(FONTE_CONTRATO.indexOf('data-testid="admin-full-panel"'));
  const m = apos.match(/<p[^>]*>\s*([^<>{}]+?)\s*<\/p>/);
  if (!m) throw new Error('título do cartão não encontrado na fonte do contrato');
  return m[1];
}

/** Título real do overlay na fonte: o <h2> mais próximo antes do subtítulo de ligação. */
function tituloOverlayNaFonte(): string {
  const antes = FONTE_OVERLAY.slice(0, FONTE_OVERLAY.indexOf('sincronização · integridade'));
  const h2s = [...antes.matchAll(/<h2[^>]*>([^<]+)<\/h2>/g)];
  if (h2s.length === 0) throw new Error('título do overlay não encontrado na fonte do MainMenu');
  return h2s[h2s.length - 1][1];
}

function renderOverlayAdmin() {
  return render(
    <MainMenu
      onNavigate={vi.fn()}
      onExport={vi.fn()}
      onBackup={vi.fn()}
      onDownloadCloudData={vi.fn()}
      onRestore={vi.fn()}
      onClearDatabase={vi.fn()}
      user={ADMIN}
      units={[]}
      inventoryInfo={{ count: 0, totalDatabase: 0, date: null }}
      autoConfirmOnScan={false}
      onUpdateAutoConfirm={vi.fn()}
      isFullscreen={false}
      onToggleFullscreen={vi.fn()}
      scanFeedbackMode={ScanFeedbackMode.BOTH}
      onUpdateScanFeedbackMode={vi.fn()}
      scannerMode={ScannerMode.BARCODE}
      onUpdateScannerMode={vi.fn()}
      initialOpenPanel="ADMIN"
      databaseMode={DatabaseMode.SUPABASE}
      onUpdateDatabaseMode={vi.fn()}
      selectedUnit="010101 CICOPAL GO"
      darkMode={false}
      onUpdateDarkMode={vi.fn()}
      batterySaver={false}
      onUpdateBatterySaver={vi.fn()}
      protheusIntegrationEnabled={false}
      onUpdateProtheusIntegration={vi.fn()}
      protheusApiUrl=""
      onUpdateProtheusApiUrl={vi.fn()}
      mandatoryPhotoOnDivergence={false}
      onUpdateMandatoryPhotoOnDivergence={vi.fn()}
      mandatoryPhotoOnNewItem={false}
      onUpdateMandatoryPhotoOnNewItem={vi.fn()}
      showModal={vi.fn()}
    />
  );
}

describe('PAINEL DE CONTROLE — nome único no cartão e no overlay', () => {
  it('o overlay renderizado abre com o nome real do cartão', () => {
    const { container } = renderOverlayAdmin();
    const overlay = container.querySelector('div.fixed');
    const tituloRenderizado = overlay?.querySelector('h2')?.textContent?.trim() ?? '';

    expect(tituloRenderizado).not.toBe('');
    expect(tituloRenderizado.toLowerCase()).toBe(tituloCartao().toLowerCase());
    // O título antigo já não existe em lado nenhum do ecrã…
    expect(screen.queryByText('Gestão da Base')).toBeNull();
    // …e o subtítulo mantém a ligação ao conceito.
    expect(screen.getByText(/Gestão da base · sincronização · integridade/i)).toBeTruthy();
  });

  it('as duas fontes usam o mesmo nome e o cartão abre este overlay', () => {
    // Nome real de cada lado, sem literais partilhados.
    expect(tituloOverlayNaFonte().toLowerCase()).toBe(tituloCartao().toLowerCase());

    // O cartão abre o MAIN_MENU com o painel ADMIN (o overlay do teste acima).
    expect(FONTE_CONTRATO).toContain("onOpenAdmin?.(AppScreen.MAIN_MENU, { openPanel: 'ADMIN' })");
  });
});
