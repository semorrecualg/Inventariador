// @vitest-environment jsdom
// Cartão de campo da aba ATIVOS: a base mostra SUBREG, FORNECEDOR, AQUISIÇÃO e
// VALOR, e o botão CONFIRMAR fica ao lado do texto do bem.
import { describe, it, expect } from 'vitest';
import React from 'react';
import { render, screen } from '@testing-library/react';
import { AssetListItem } from '../components/AssetListItem';
import type { Asset } from '../types';

const ativo = {
  id: 'AT-1',
  tenantid: 'CICOPAL',
  filial: '010101_CICOPAL_GO',
  status: 'ATIVO',
  etiqueta: '003832',
  qt: 1,
  descricaodoativo: 'ESTANTE AC PES CANT 6PRAT CZA 110X30X210',
  serial: '000000786',
  dataaqusic: '2024-01-15',
  cnpj: '',
  nomefornecedor: 'Samsung Brasil',
  notafiscal: '',
  endereco: 'SALA ARQUIVO',
  registro: '000000786',
  subreg: '0001',
  databaixa: '',
  contacontabil: '',
  primarykey: '003832',
  centrodecusto: '',
  vlraquisic: 2450,
  sn1_recno: null,
  sn3_recno: null,
  _conferido: false,
  _is_synced: 0
} as unknown as Asset;

describe('AssetListItem — campos do cartão', () => {
  it('mostra REG, SUBREG, FORNECEDOR, AQUISIÇÃO e VALOR', () => {
    render(<AssetListItem asset={ativo} onMakeDecision={() => {}} />);

    expect(screen.getByText('REG.')).toBeTruthy();
    expect(screen.getByText('000000786')).toBeTruthy();
    expect(screen.getByText('SUBREG.')).toBeTruthy();
    expect(screen.getByText('0001')).toBeTruthy();
    expect(screen.getByText('FORNECEDOR')).toBeTruthy();
    expect(screen.getByText('Samsung Brasil')).toBeTruthy();
    expect(screen.getByText('AQUISIÇÃO')).toBeTruthy();
    expect(screen.getByText('15/01/2024')).toBeTruthy();
    expect(screen.getByText('VALOR')).toBeTruthy();
    expect(screen.getByText(/2\.450,00/)).toBeTruthy();
  });

  it('põe o botão CONFIRMAR no cartão pendente', () => {
    render(<AssetListItem asset={ativo} onMakeDecision={() => {}} />);

    expect(screen.getByLabelText('Confirmar ativo 003832 no inventário')).toBeTruthy();
  });

  it('campo sem valor mostra um traço, não um espaço vazio', () => {
    render(
      <AssetListItem
        asset={{ ...ativo, subreg: '', nomefornecedor: '' } as unknown as Asset}
        onMakeDecision={() => {}}
      />
    );

    expect(screen.getAllByText('—').length).toBe(2);
  });
});
