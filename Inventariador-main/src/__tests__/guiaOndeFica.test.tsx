// @vitest-environment jsdom
// src/__tests__/guiaOndeFica.test.tsx
// Item 7 da agenda — guia «onde fica cada coisa» dentro do PAINEL DE
// CONTROLE: o utilizador antigo encontra cada destino sem perguntar.
// O guia só diz o sítio (sem botões, sem navegação) e só aparece na vista
// completa (admin): cada sítio citado existe no ecrã.
import { describe, it, expect, vi, afterEach } from 'vitest';
import React from 'react';
import { render, screen, cleanup } from '@testing-library/react';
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
const AUDITOR = { id: '2', name: 'Auditor', email: 'auditor@gbr.com.br', role: 'AUDITOR', tenantid: 'TENANT1' } as User;

const renderPainel = (user: User) => {
  render(
    <MainMenu
      onNavigate={vi.fn()}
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
};

describe('PAINEL DE CONTROLE — guia «onde fica cada coisa»', () => {
  it('admin vê o guia dentro do overlay, com cada destino e o seu sítio', () => {
    renderPainel(ADMIN);

    const overlay = screen.getByText('Painel de Controle').closest('div.fixed');
    expect(overlay).toBeTruthy();
    const guia = (overlay as HTMLElement).querySelector('ul');
    expect(guia).toBeTruthy();
    const texto = (guia as HTMLElement).textContent ?? '';

    // 30 segundos de leitura: 6 destinos, cada um com o sítio.
    for (const destino of [
      // Nome igual ao da porta da secção Base: quem lê o guia encontra o botão.
      'Abrir o Gestor de Base',
      'Filiais · Cargas · Licenças',
      'Campos · QR Code',
      'Usuários',
      'Mapa de Calor',
      'Conciliação · Assinatura'
    ]) {
      expect(texto).toContain(destino);
    }
    expect(texto).toContain('secção Base · aqui');
    expect(texto).toContain('hub Auditoria Inteligente');

    // O guia não navega: nenhum botão lá dentro.
    expect((guia as HTMLElement).querySelector('button')).toBeNull();
  });

  it('auditor não vê o guia (os sítios citados não existem na vista dele)', () => {
    renderPainel(AUDITOR);
    expect(screen.queryByText('Onde fica cada coisa')).toBeNull();
  });
});
