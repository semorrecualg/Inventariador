// @vitest-environment jsdom
// src/__tests__/painelControleNomeUnico.test.tsx
// Item 4 da agenda — nome único: o cartão do contrato e o overlay têm o
// mesmo nome (PAINEL DE CONTROLE), para um utilizador novo perceber que
// são o mesmo sítio. Se alguém repuser o título antigo no overlay ou no
// cartão, este teste falha.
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
const CONTRATO_FONTE = ler('../components/WorkContextSelector.tsx');

describe('PAINEL DE CONTROLE — nome único no cartão e no overlay', () => {
  it('o overlay abre com o mesmo nome do cartão', () => {
    render(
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

    // Título único — o antigo já não existe no ecrã.
    expect(screen.getByText('Painel de Controle')).toBeTruthy();
    expect(screen.queryByText('Gestão da Base')).toBeNull();
    // O subtítulo mantém a ligação ao conceito.
    expect(screen.getByText(/Gestão da base · sincronização · integridade/i)).toBeTruthy();
  });

  it('o cartão do contrato tem o mesmo nome e abre este overlay', () => {
    // Título do cartão no contrato…
    expect(CONTRATO_FONTE).toContain('PAINEL DE CONTROLE');
    // …que abre o MAIN_MENU com o painel ADMIN (o overlay deste teste).
    expect(CONTRATO_FONTE).toContain("onOpenAdmin?.(AppScreen.MAIN_MENU, { openPanel: 'ADMIN' })");

    // Mesmo nome nos dois sítios (ignorando caixa).
    const tituloCartao = 'PAINEL DE CONTROLE';
    const tituloOverlay = 'Painel de Controle';
    expect(tituloCartao.toLowerCase()).toBe(tituloOverlay.toLowerCase());
  });
});
