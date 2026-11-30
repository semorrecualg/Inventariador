// @vitest-environment jsdom
// ============================================================================
// assetDetailFoto.test.tsx — evidência fotográfica na ficha do ativo.
//
// A ficha dizia «Clique para ampliar ou alterar» / «Capture uma agora», mas a
// miniatura não tinha ação e, no modo consulta (ficha aberta a partir da
// Consulta), o único gatilho de foto era um ícone de câmara escondido pelo
// `readOnly`. Aqui fixa-se o ecrã inteiro ao toque e o botão explícito.
// ============================================================================
import 'fake-indexeddb/auto';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';
import { render, fireEvent } from '@testing-library/react';

vi.stubEnv('VITE_SUPABASE_URL', 'https://fake.supabase.co');
vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'fake-anon-key');

vi.mock('qrcode.react', () => ({ QRCodeSVG: () => null }));

vi.mock('../services/syncService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/syncService')>();
  return {
    ...actual,
    processDataSyncQueue: vi.fn().mockResolvedValue({ success: true, processedCount: 0 })
  };
});

import AssetDetail from '../components/AssetDetail';
import { db } from '../services/sqliteService';
import { DatabaseMode } from '../types';
import type { Asset } from '../types';

const ativo = (over: Record<string, unknown> = {}): Asset =>
  ({
    id: '01010100000005000001',
    tenantid: 'CICOPAL',
    filial: '010101 CICOPAL GO',
    primarykey: '01010100000005000001',
    etiqueta: '000420',
    status: 'CONFERIDO',
    qt: 1,
    descricaodoativo: 'CHAVE FECHADORA DE POCOS',
    endereco: '010101 CICOPAL GO',
    _conferido: 1,
    _is_synced: 0,
    _is_deleted: 0,
    ...over
  }) as unknown as Asset;

const ficha = (asset: Asset, readOnly = false) =>
  render(
    <AssetDetail
      assets={[asset]}
      initialAssetId={String(asset.id)}
      onBack={() => {}}
      onUpdate={() => {}}
      onBulkUpdate={() => {}}
      editableFields={[]}
      uniqueEnderecos={[]}
      uniqueCentrosDeCusto={[]}
      qrCodeFields={[]}
      readOnly={readOnly}
      databaseMode={DatabaseMode.SUPABASE}
    />
  );

beforeEach(async () => {
  await db.ativos.clear();
  // A ficha guarda rascunho por ativo: sem limpar, um caso herdava o estado do anterior.
  sessionStorage.clear();
});

describe('AssetDetail — evidência fotográfica', () => {
  it('abre a foto em ecrã inteiro ao tocar na miniatura', () => {
    const { getByLabelText, getByAltText, queryByRole } = ficha(ativo({ _photoUrl: 'blob:foto' }));

    expect(queryByRole('dialog')).toBeNull();

    fireEvent.click(getByLabelText('Ampliar foto do ativo'));

    const imagem = getByAltText('Evidência fotográfica ampliada');
    expect(imagem).toBeTruthy();
    expect(imagem.getAttribute('src')).toBe('blob:foto');
  });

  it('oferece «Adicionar foto» mesmo na ficha em modo consulta', () => {
    const { getByText } = ficha(ativo(), true);

    expect(getByText('Adicionar foto')).toBeTruthy();
  });
});
