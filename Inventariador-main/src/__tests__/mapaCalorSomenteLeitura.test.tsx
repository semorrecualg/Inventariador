// @vitest-environment jsdom
// src/__tests__/mapaCalorSomenteLeitura.test.tsx
// Item 5 da agenda — modo só leitura do MAPA DE CALOR: o hub (auditor e
// admin) abre o mapa com `mapReadOnly`, o mapa assinala o modo no ecrã e
// nenhum gesto chama escrita ou saída para edição. Se alguém "melhorar" o
// mapa para dentro da gestão (gravar na base, navegar ao inventário), estes
// testes quebram.
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import React from 'react';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import MainMenu from '../components/MainMenu';
import AssetMap from '../components/AssetMap';
import {
  AppScreen,
  DatabaseMode,
  ScanFeedbackMode,
  ScannerMode,
  type Asset,
  type User
} from '../types';

vi.mock('maplibre-gl', () => {
  class MapaFalso {
    on = vi.fn((evento: string, cb: () => void) => {
      if (evento === 'load') cb();
    });
    remove = vi.fn();
    getSource = vi.fn(() => undefined);
    addSource = vi.fn();
    getLayer = vi.fn(() => undefined);
    addLayer = vi.fn();
    setLayoutProperty = vi.fn();
    setPaintProperty = vi.fn();
    fitBounds = vi.fn();
    setFilter = vi.fn();
  }
  return { default: { Map: MapaFalso } };
});

vi.mock('../services/localDbService', () => ({
  localDb: { unitConfigs: { toArray: vi.fn().mockResolvedValue([]) } },
  readVirtualSnapshot: vi.fn().mockResolvedValue(null)
}));

vi.mock('../services/sqliteService', () => ({
  db: {
    unit_configs: { toArray: vi.fn().mockResolvedValue([]) },
    local_assets: { each: vi.fn() }
  },
  sqliteService: { getFileStatus: vi.fn().mockResolvedValue({ status: 'OK', path: 'x' }) }
}));

beforeEach(() => {
  vi.stubEnv('VITE_ADMIN_EMAIL', 'semorr@gmail.com');
  cleanup();
});

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

const ADMIN = { id: '1', name: 'Admin', email: 'admin@gbr.com.br', role: 'MASTER', tenantid: 'TENANT1' } as User;
const AUDITOR = { id: '2', name: 'Auditor', email: 'auditor@gbr.com.br', role: 'AUDITOR', tenantid: 'TENANT1' } as User;

const renderHub = (user: User, onNavigate = vi.fn()) => {
  render(
    <MainMenu
      onNavigate={onNavigate}
      onExport={vi.fn()}
      onBackup={vi.fn()}
      onDownloadCloudData={vi.fn()}
      onRestore={vi.fn()}
      onClearDatabase={vi.fn()}
      user={user}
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
  return onNavigate;
};

const ATIVOS = [
  { id: 'a1', _conferido: true, _localMaster: 'Rua A', latitude: -23.5505, longitude: -46.6333, _id_andar: 0 },
  { id: 'a2', _conferido: true, _localMaster: 'Rua A', latitude: -23.5515, longitude: -46.6343, _id_andar: 0 },
  { id: 'a3', _conferido: true, _localMaster: 'Rua B', latitude: -23.5525, longitude: -46.6353, _id_andar: 1 }
] as unknown as Asset[];

describe('MAPA DE CALOR — modo só leitura', () => {
  it('auditor abre o mapa do hub em modo só leitura', () => {
    const onNavigate = renderHub(AUDITOR);
    const cartao = screen.getByRole('button', { name: /MAPA DE CALOR/i });
    expect(cartao.textContent).toMatch(/Só leitura/);
    fireEvent.click(cartao);
    expect(onNavigate).toHaveBeenCalledWith(AppScreen.ASSET_MAP, {
      mapMode: 'ADDRESS',
      mapReadOnly: true
    });
  });

  it('admin abre o mapa do hub em modo só leitura', () => {
    const onNavigate = renderHub(ADMIN);
    const cartao = screen.getByRole('button', { name: /MAPA DE CALOR/i });
    expect(cartao.textContent).toMatch(/Só leitura/);
    fireEvent.click(cartao);
    expect(onNavigate).toHaveBeenCalledWith(AppScreen.ASSET_MAP, {
      mapMode: 'ADDRESS',
      mapReadOnly: true
    });
  });

  it('mapa em modo só leitura: selo visível e nenhum gesto chama escrita ou edição', () => {
    const onSelectLocation = vi.fn();
    const onBack = vi.fn();
    const { container } = render(
      <AssetMap
        assets={ATIVOS}
        onBack={onBack}
        databaseMode={DatabaseMode.SUPABASE}
        initialMode="ADDRESS"
        readOnly
        tenantid="TENANT1"
        filial="010101 CICOPAL GO"
        onSelectLocation={onSelectLocation}
      />
    );

    // O modo está assinalado no ecrã.
    expect(screen.getByText('Só leitura')).toBeTruthy();

    // Percorre todos os controlos menos a exportação (canvas) e carrega.
    const botoes = Array.from(container.querySelectorAll('button'));
    expect(botoes.length).toBeGreaterThan(0);
    for (const botao of botoes) {
      if (botao.textContent?.includes('Laudo PNG')) continue;
      fireEvent.click(botao);
    }

    // Nenhum gesto saiu para edição; só o Voltar navegou (1x, permitido).
    expect(onSelectLocation).not.toHaveBeenCalled();
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('fora do modo só leitura o selo não aparece (Dashboard intacto)', () => {
    render(
      <AssetMap
        assets={ATIVOS}
        onBack={vi.fn()}
        databaseMode={DatabaseMode.SUPABASE}
        tenantid="TENANT1"
        filial="010101 CICOPAL GO"
      />
    );
    expect(screen.queryByText('Só leitura')).toBeNull();
  });

  it('o hub abre em todas as localidades: só a abertura após o endereço leva o local', () => {
    const app = readFileSync(join(process.cwd(), 'src', 'App.tsx'), 'utf8');
    // O modo só leitura (hub) nunca recebe o endereço escolhido: sem ele a
    // vista abre na unidade toda. Fora do hub, o endereço enquadra a vista.
    expect(app).toContain(
      'initialLocation={screenParams?.mapReadOnly ? undefined : inventoryLocation ?? undefined}'
    );
  });

  it('a fonte do mapa não tem escrita na base nem saída para edição', () => {
    const fonte = readFileSync(join(process.cwd(), 'src', 'components', 'AssetMap.tsx'), 'utf8');
    // Nenhuma escrita Dexie nem navegação para telas de edição…
    expect(fonte).not.toMatch(/db\.\w+\.(put|add|update|delete|bulkPut)\(/);
    expect(fonte).not.toContain('pushScreen');
    expect(fonte).not.toContain('setInventoryLocation');
    // …e o modo só leitura está declarado com selo.
    expect(fonte).toContain('readOnly');
    expect(fonte).toContain('Só leitura');
  });
});
