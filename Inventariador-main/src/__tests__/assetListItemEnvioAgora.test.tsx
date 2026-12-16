// @vitest-environment jsdom
// O selo do cartão dizia o motivo e a idade, mas o operador não tinha como agir
// sobre aquele ativo: só o envio global do aparelho. O toque no selo abre o
// motivo completo e o botão «Tentar enviar agora».
import { describe, it, expect, afterEach, vi } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { AssetListItem } from '../components/AssetListItem';
import { useSyncStore } from '../stores/syncStore';
import type { Asset } from '../types';

const ativo = (over: Partial<Asset> = {}): Asset => ({
  id: 1,
  tenantid: 'CICOPAL',
  filial: '010101_CICOPAL_GO',
  status: 'ATIVO',
  etiqueta: '008491',
  qt: 1,
  descricaodoativo: 'CADEIRA GIRATÓRIA',
  serial: '',
  dataaqusic: '',
  cnpj: '',
  nomefornecedor: '',
  notafiscal: '',
  endereco: '151200 CONTABILIDADE',
  registro: '',
  subreg: '',
  databaixa: '',
  contacontabil: '',
  primarykey: '008491',
  centrodecusto: '',
  vlraquisic: 0,
  sn1_recno: null,
  sn3_recno: null,
  _conferido: true,
  _is_synced: 0,
  ...over,
} as Asset);

afterEach(() => {
  cleanup();
  useSyncStore.setState({ sessaoNuvemAusente: false, baseLocal: false });
});

describe('AssetListItem — selo de envio clicável', () => {
  it('o toque no selo abre o motivo completo e o botão de enviar agora', async () => {
    const ha2h = new Date(Date.now() - 2 * 3600 * 1000).toISOString();
    const onEnviarAgora = vi.fn(async (asset: Asset) => ({
      sincronizado: true,
      mensagem: `Enviado agora para a Base Oficial. ${asset.etiqueta}`,
    }));

    render(<AssetListItem asset={ativo({ _dataLeitura: ha2h })} onEnviarAgora={onEnviarAgora} />);

    const selo = screen.getByRole('button', { name: /Estado de envio: Pendente Nuvem/i });
    fireEvent.click(selo);

    const dialogo = await screen.findByRole('dialog');
    expect(dialogo.textContent).toContain('Pendente Nuvem');
    expect(dialogo.textContent).toContain('conferência por enviar');
    expect(dialogo.textContent).toContain('há 2 h');

    const enviar = screen.getByRole('button', { name: /Tentar enviar agora/i });
    fireEvent.click(enviar);

    await waitFor(() => expect(onEnviarAgora).toHaveBeenCalledTimes(1));
    expect(onEnviarAgora.mock.calls[0][0]).toMatchObject({ primarykey: '008491' });
    const resultado = await screen.findByTestId('resultado-envio-agora');
    expect(resultado.textContent).toContain('Enviado agora para a Base Oficial.');
  });

  it('mostra o motivo da recusa quando o envio não chega à nuvem', async () => {
    const onEnviarAgora = vi.fn(async () => ({
      sincronizado: false,
      mensagem: 'A nuvem recusou: RLS negou o upsert',
    }));

    render(
      <AssetListItem
        asset={ativo({
          _syncFailAt: new Date(Date.now() - 3600 * 1000).toISOString(),
          _syncFailReason: 'RLS negou o upsert',
        })}
        onEnviarAgora={onEnviarAgora}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /Estado de envio: Falha de envio/i }));
    const dialogo = await screen.findByRole('dialog');
    expect(dialogo.textContent).toContain('RLS negou o upsert');

    fireEvent.click(screen.getByRole('button', { name: /Tentar enviar agora/i }));
    const resultado = await screen.findByTestId('resultado-envio-agora');
    expect(resultado.textContent).toContain('A nuvem recusou: RLS negou o upsert');
  });

  it('sem ação de envio o selo abre o motivo mas não mostra o botão', async () => {
    render(<AssetListItem asset={ativo({ _conferido: false })} />);

    fireEvent.click(screen.getByRole('button', { name: /Estado de envio: Pendente Nuvem/i }));
    const dialogo = await screen.findByRole('dialog');
    expect(dialogo.textContent).toContain('base por espelhar');
    expect(screen.queryByRole('button', { name: /Tentar enviar agora/i })).toBeNull();
  });

  it('o toque no selo não abre a ficha do ativo', async () => {
    const aoTocar = vi.fn();
    render(<AssetListItem asset={ativo()} onSelect={aoTocar} onEnviarAgora={vi.fn()} />);

    fireEvent.click(screen.getByRole('button', { name: /Estado de envio/i }));
    await screen.findByRole('dialog');
    expect(aoTocar).not.toHaveBeenCalled();
  });
});
