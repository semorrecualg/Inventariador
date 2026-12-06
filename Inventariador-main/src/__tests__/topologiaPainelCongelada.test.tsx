// @vitest-environment jsdom
// src/__tests__/topologiaPainelCongelada.test.tsx
// Item 8 da agenda — topologia congelada: o overlay PAINEL DE CONTROLE
// contém EXATAMENTE estes botões, nem um a mais nem um a menos. A decisão
// de produto (o que vive onde, itens 2 e 7) vira portão automático: mover,
// duplicar ou acrescentar um botão faz este teste falhar — verificado à mão
// com um botão intruso antes do PR.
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

/** Todos os botões dentro do overlay, pelo texto visível (ordenados).
 * Junta os nós de texto com espaço: o `textContent` direto cola o título
 * ao subtítulo (`h4`+`p`) sem separador. */
function botoesDoOverlay(): string[] {
  const overlay = screen.getByText('Painel de Controle').closest('div.fixed');
  expect(overlay).toBeTruthy();
  const botoes = Array.from((overlay as HTMLElement).querySelectorAll('button'));
  return botoes
    .map((b) => {
      const walker = document.createTreeWalker(b, NodeFilter.SHOW_TEXT);
      const partes: string[] = [];
      let no = walker.nextNode();
      while (no) {
        const t = (no.textContent ?? '').replace(/\s+/g, ' ').trim();
        if (t !== '') partes.push(t);
        no = walker.nextNode();
      }
      return partes.join(' ');
    })
    .sort();
}

describe('PAINEL DE CONTROLE — topologia congelada', () => {
  it('vista completa (admin) tem exatamente estes 15 botões', () => {
    renderPainel(ADMIN);
    expect(botoesDoOverlay()).toEqual(
      [
        // «Voltar» é só a seta (padrão iOS/Material): sem texto visível.
        '',
        'Gestão e Manutenção Modo de base, sincronização, backup e limpeza',
        'ABRIR O GESTOR DE BASE Contadores, carga, purga e logs SRE',
        'Filiais Configurador e Sincronizador de Unidades',
        'Histórico de Cargas IMPORT / SYNC por contrato',
        'Licenças Provisionar novo cliente (tenant + MASTER)',
        'Auditoria Conciliação, trilha e desmobilizados',
        'Configurar Campos Controle de Edição',
        'Configurar QR Code Definir campos do QR',
        'Acessos Gerir Usuários',
        'Novo Usuário Cadastrar acesso',
        'Integridade Validar Checksum SHA-256',
        'Obrigatório em Divergência',
        'Obrigatório em Novo Item',
        // Toggle icon-only «Habilitar Módulo» do Protheus (sem texto).
        ''
      ].sort()
    );
    // O «Voltar» continua a existir e a anunciar-se: só deixou de ter texto.
    expect(screen.getAllByLabelText('Voltar')).toHaveLength(1);
  });

  it('vista do auditor tem exatamente estes 2 botões', () => {
    renderPainel(AUDITOR);
    expect(botoesDoOverlay()).toEqual(['Auditoria Conciliação, trilha e desmobilizados', ''].sort());
    expect(screen.getAllByLabelText('Voltar')).toHaveLength(1);
  });
});
