// @vitest-environment jsdom
// src/__tests__/gestaoBaseHierarchy.test.tsx
// Item 2 da agenda — contrato da hierarquia da GESTÃO DA BASE.
//
// Afirma overlay → secção → destino numa só peça, para o CI travar
// duplicação sozinho: cada porta tem de existir UMA vez no sítio certo
// e navegar para o destino certo. Duplicar um botão de propósito
// (ex.: colar outro «ABRIR O GESTOR DE BASE» ou repor o Mapa na Base)
// faz este teste falhar — verificado à mão antes do PR.
import { describe, it, expect, vi, afterEach } from 'vitest';
import React from 'react';
import { render, screen, cleanup, fireEvent, within } from '@testing-library/react';
import MainMenu from '../components/MainMenu';
import {
  AppScreen,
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

const renderGestaoBase = (user: User, onNavigate = vi.fn()) => {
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
  return onNavigate;
};

const clickOverlayDoor = (label: string) => {
  const onNavigate = renderGestaoBase(ADMIN);
  fireEvent.click(screen.getByText(label));
  return onNavigate;
};

describe('GESTÃO DA BASE — contrato overlay → secção → destino', () => {
  it('as 5 secções existem e nesta ordem (Base … Sincronização e integridade)', () => {
    renderGestaoBase(ADMIN);

    // Tudo aqui dentro do overlay GESTÃO DA BASE (o fixed com o título),
    // nunca no body inteiro: secções no sítio errado (hub, camada de dados)
    // não contam. «Acessos» existe duas vezes no overlay (cabeçalho da
    // secção + botão para Gerir Usuários); duplicar o botão faz o
    // getAllByText falhar com length 3.
    const overlay = screen.getByText('Painel de Controle').closest('div.fixed');
    expect(overlay).toBeTruthy();
    const ambito = within(overlay as HTMLElement);
    expect(ambito.getByText('Base')).toBeTruthy();
    expect(ambito.getByText('Auditoria e rastreio')).toBeTruthy();
    expect(ambito.getByText('Configuração')).toBeTruthy();
    expect(ambito.getAllByText('Acessos')).toHaveLength(2);
    expect(ambito.getByText('Sincronização e integridade')).toBeTruthy();

    const ordem = [
      'Base',
      'Auditoria e rastreio',
      'Configuração',
      'Acessos',
      'Sincronização e integridade'
    ];
    // Só contam os cabeçalhos <p> dentro do overlay, pela ordem do DOM:
    // fora de ordem, em falta, a mais ou fora do overlay fazem falhar.
    const cabecalhos = Array.from((overlay as HTMLElement).querySelectorAll('p'))
      .map((el) => el.textContent)
      .filter((texto) => texto !== null && ordem.includes(texto));
    expect(cabecalhos).toEqual(ordem);
  });

  it('secção Base: cada porta direta navega para o destino único', () => {
    const casos: Array<[string, AppScreen, object?]> = [
      ['ABRIR O GESTOR DE BASE', AppScreen.DATABASE_MANAGER],
      ['Filiais', AppScreen.UNIT_CONFIGURATOR],
      ['Histórico de Cargas', AppScreen.LOAD_HISTORY],
      ['Licenças', AppScreen.LICENSE_PROVISIONING]
    ];
    for (const [rotulo, destino, params] of casos) {
      const onNavigate = clickOverlayDoor(rotulo);
      if (params) {
        expect(onNavigate).toHaveBeenCalledWith(destino, params);
      } else {
        expect(onNavigate).toHaveBeenCalledWith(destino);
      }
      cleanup();
    }

    // «Gestão e Manutenção» não navega: abre a camada de dados.
    renderGestaoBase(ADMIN);
    fireEvent.click(screen.getByText('Gestão e Manutenção'));
    expect(screen.getByText('Configuração e Ações do Utilizador')).toBeTruthy();
    cleanup();
  });

  it('secções Configuração e Acessos: cada porta navega para o destino único', () => {
    // «Acessos» existe como cabeçalho de secção (p) e como botão (h4 com
    // subtítulo «Gerir Usuários»): o botão distingue-se pelo role, para o
    // getByText não rebentar com os dois. Duplicar o botão faz o length falhar.
    const casos: Array<[string, AppScreen, object?]> = [
      ['Configurar Campos', AppScreen.FIELD_CONFIGURATOR],
      ['Configurar QR Code', AppScreen.QR_CODE_CONFIGURATOR],
      ['Novo Usuário', AppScreen.USER_MANAGEMENT, { openAddUser: true }]
    ];
    for (const [rotulo, destino, params] of casos) {
      const onNavigate = clickOverlayDoor(rotulo);
      if (params) {
        expect(onNavigate).toHaveBeenCalledWith(destino, params);
      } else {
        expect(onNavigate).toHaveBeenCalledWith(destino);
      }
      cleanup();
    }

    const onNavigateAcessos = renderGestaoBase(ADMIN);
    const botaoAcessos = screen.getByRole('button', { name: /^Acessos\s+Gerir Usuários/i });
    expect(screen.getAllByText('Acessos')).toHaveLength(2);
    fireEvent.click(botaoAcessos);
    expect(onNavigateAcessos).toHaveBeenCalledWith(AppScreen.USER_MANAGEMENT);
    cleanup();
  });

  it('o Gestor só tem porta direta: continua único mesmo com a Gestão e Manutenção aberta', () => {
    renderGestaoBase(ADMIN);

    // getByText rebenta se houver 0 ou 2+ — é o travão da duplicação.
    expect(screen.getByText('ABRIR O GESTOR DE BASE')).toBeTruthy();

    fireEvent.click(screen.getByText('Gestão e Manutenção'));
    expect(screen.getByText('Configuração e Ações do Utilizador')).toBeTruthy();
    // A camada de dados aberta não traz botão aninhado: continua UMA ocorrência.
    expect(screen.getAllByText('ABRIR O GESTOR DE BASE')).toHaveLength(1);
  });

  it('o Mapa vive só no hub: uma ocorrência (hub) e nenhuma na Base', () => {
    const onNavigate = renderGestaoBase(ADMIN);

    // Hub: o cartão com a filial do contrato e o modo Endereço.
    const hub = screen.getByRole('button', { name: /MAPA DE CALOR/i });
    expect(hub.textContent).toMatch(/010101 CICOPAL GO/);
    fireEvent.click(hub);
    expect(onNavigate).toHaveBeenCalledWith(AppScreen.ASSET_MAP, { mapMode: 'ADDRESS', mapReadOnly: true });

    // Overlay GESTÃO DA BASE aberto por cima: se alguém repuser lá o botão,
    // passa a haver 2 ocorrências e este length rebenta — é o travão.
    expect(screen.getAllByText('MAPA DE CALOR')).toHaveLength(1);
    expect(screen.queryByText('Perímetro do endereço')).toBeNull();
  });

  it('hub de auditoria: Conciliação e Assinatura navegam para o destino único', () => {
    let onNavigate = renderGestaoBase(ADMIN);
    fireEvent.click(screen.getByRole('button', { name: /^CONCILIAÇÃO POR CONTAS/i }));
    expect(onNavigate).toHaveBeenCalledWith(AppScreen.ACCOUNT_RECONCILIATION);
    cleanup();

    onNavigate = renderGestaoBase(ADMIN);
    fireEvent.click(screen.getByRole('button', { name: /^ASSINATURA DIGITAL/i }));
    expect(onNavigate).toHaveBeenCalledWith(AppScreen.SIGNATURE);
    cleanup();
  });

  it('auditoria: overlay sem Base e hub sem portas administrativas', () => {
    renderGestaoBase(AUDITOR);

    // Overlay abre para o auditor, mas só com a secção de auditoria.
    expect(screen.getByText('Auditoria e rastreio')).toBeTruthy();
    expect(screen.queryByText('Base')).toBeNull();
    expect(screen.queryByText('Configuração')).toBeNull();
    expect(screen.queryByText('Sincronização e integridade')).toBeNull();
    expect(screen.queryByText('Gestão e Manutenção')).toBeNull();
    expect(screen.queryByText('ABRIR O GESTOR DE BASE')).toBeNull();

    // Hub: auditoria e mapa presentes, sem portas de admin.
    const overlay = screen.getByText('Painel de Controle').closest('div[class*="fixed"]');
    expect(overlay).toBeTruthy();
    const hub = within(document.body as HTMLElement);
    expect(hub.getByRole('button', { name: /^Auditoria/ })).toBeTruthy();
    expect(hub.getByRole('button', { name: /MAPA DE CALOR/i })).toBeTruthy();
  });
});
