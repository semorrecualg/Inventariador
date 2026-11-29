// @vitest-environment jsdom
// src/__tests__/usoPortasPortas.test.tsx
// Item 3 da agenda — verificação: abrir cada porta 1x regista 1 evento cada,
// sem mudar a navegação (destinos e camadas iguais aos do contrato).
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import React from 'react';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import MainMenu from '../components/MainMenu';
import {
  AppScreen,
  DatabaseMode,
  ScanFeedbackMode,
  ScannerMode,
  type User
} from '../types';
import { contarUsoPortas, limparUsoPortas } from '../utils/usoPortas';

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

beforeEach(() => {
  vi.stubEnv('VITE_ADMIN_EMAIL', 'semorr@gmail.com');
  limparUsoPortas();
  cleanup();
});

afterEach(() => {
  cleanup();
  limparUsoPortas();
  vi.unstubAllEnvs();
});

const ADMIN = { id: '1', name: 'Admin', email: 'admin@gbr.com.br', role: 'MASTER', tenantid: 'TENANT1' } as User;

const renderMenu = (onNavigate = vi.fn(), painel?: 'ADMIN') => {
  render(
    <MainMenu
      onNavigate={onNavigate}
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
      initialOpenPanel={painel}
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

describe('Telemetria das portas — 1 abertura, 1 evento, navegação intacta', () => {
  it('hub: cada cartão regista o destino e navega como antes', () => {
    const casos: Array<{ nome: RegExp; destino: AppScreen; params?: object }> = [
      { nome: /^INVENTÁRIO/, destino: AppScreen.ADDRESS_SELECTION },
      { nome: /^FICHA DO ATIVO/, destino: AppScreen.CONSULTATION },
      { nome: /^ETIQUETAR ATIVOS/, destino: AppScreen.LABELING },
      { nome: /^CONCILIAÇÃO POR CONTAS/, destino: AppScreen.ACCOUNT_RECONCILIATION },
      { nome: /^MAPA DE CALOR/, destino: AppScreen.ASSET_MAP, params: { mapMode: 'ADDRESS', mapReadOnly: true } },
      { nome: /^ASSINATURA DIGITAL/, destino: AppScreen.SIGNATURE }
    ];
    for (const { nome, destino, params } of casos) {
      const onNavigate = renderMenu();
      fireEvent.click(screen.getByRole('button', { name: nome }));
      // Portas via handleModuleNavigation chegam com (destino, params|undefined);
      // portas diretas chegam com (destino): compara-se argumento a argumento.
      const chamada = onNavigate.mock.calls[0];
      expect(chamada[0]).toBe(destino);
      expect(chamada[1] ?? undefined).toEqual(params ?? undefined);
      cleanup();
    }

    expect(contarUsoPortas()).toEqual({
      'open:ADDRESS_SELECTION:admin': 1,
      'open:CONSULTATION:admin': 1,
      'open:LABELING:admin': 1,
      'open:ACCOUNT_RECONCILIATION:admin': 1,
      'open:ASSET_MAP:admin': 1,
      'open:SIGNATURE:admin': 1
    });
  });

  it('overlay: cada porta regista o destino e navega como antes', () => {
    const portas: Array<{ rotulo: string; destino: AppScreen; params?: object }> = [
      { rotulo: 'ABRIR O GESTOR DE BASE', destino: AppScreen.DATABASE_MANAGER },
      { rotulo: 'Filiais', destino: AppScreen.UNIT_CONFIGURATOR },
      { rotulo: 'Histórico de Cargas', destino: AppScreen.LOAD_HISTORY },
      { rotulo: 'Licenças', destino: AppScreen.LICENSE_PROVISIONING },
      { rotulo: 'Configurar Campos', destino: AppScreen.FIELD_CONFIGURATOR },
      { rotulo: 'Configurar QR Code', destino: AppScreen.QR_CODE_CONFIGURATOR },
      { rotulo: 'Novo Usuário', destino: AppScreen.USER_MANAGEMENT, params: { openAddUser: true } }
    ];
    for (const { rotulo, destino, params } of portas) {
      const onNavigate = renderMenu(vi.fn(), 'ADMIN');
      fireEvent.click(screen.getByText(rotulo));
      if (params) {
        expect(onNavigate).toHaveBeenCalledWith(destino, params);
      } else {
        expect(onNavigate).toHaveBeenCalledWith(destino);
      }
      cleanup();
    }

    // «Acessos» distingue-se pelo role (cabeçalho + botão com o mesmo texto).
    const onNavigateAcessos = renderMenu(vi.fn(), 'ADMIN');
    fireEvent.click(screen.getByRole('button', { name: /^Acessos\s+Gerir Usuários/i }));
    expect(onNavigateAcessos).toHaveBeenCalledWith(AppScreen.USER_MANAGEMENT);
    cleanup();

    // Camadas: Gestão e Manutenção e Auditoria abrem a camada e registam.
    renderMenu(vi.fn(), 'ADMIN');
    fireEvent.click(screen.getByText('Gestão e Manutenção'));
    expect(screen.getByText('Configuração e Ações do Utilizador')).toBeTruthy();
    cleanup();

    renderMenu(vi.fn(), 'ADMIN');
    fireEvent.click(screen.getByRole('button', { name: /^Auditoria/ }));
    expect(screen.getByText('Trilha B · Relatórios e Rastreabilidade')).toBeTruthy();
    cleanup();

    expect(contarUsoPortas()).toEqual({
      'open:DATABASE_MANAGER:admin': 1,
      'open:UNIT_CONFIGURATOR:admin': 1,
      'open:LOAD_HISTORY:admin': 1,
      'open:LICENSE_PROVISIONING:admin': 1,
      'open:FIELD_CONFIGURATOR:admin': 1,
      'open:QR_CODE_CONFIGURATOR:admin': 1,
      'open:NOVO_USUARIO:admin': 1,
      'open:USER_MANAGEMENT:admin': 1,
      'open:GESTAO_MANUTENCAO:admin': 1,
      'open:AUDITORIA:admin': 1
    });
  });

  it('o log local nunca leva identidade', () => {
    const onNavigate = renderMenu(vi.fn(), 'ADMIN');
    fireEvent.click(screen.getByText('ABRIR O GESTOR DE BASE'));
    expect(onNavigate).toHaveBeenCalledWith(AppScreen.DATABASE_MANAGER);
    cleanup();

    const cru = localStorage.getItem('gbr_uso_portas_v1') ?? '';
    expect(cru).toContain('open:DATABASE_MANAGER:admin');
    expect(cru).not.toContain('admin@gbr.com.br');
    expect(cru).not.toContain('"id"');
  });
});
