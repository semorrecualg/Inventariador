// @vitest-environment jsdom
/**
 * Conciliação por conta contábil — o que está na base manda.
 *
 * Regressão: o ecrã lia só `conta_contabil` (alias de leitura do sync). As
 * linhas da base local trazem o campo canónico `contacontabil` e nenhum alias,
 * pelo que TODOS os ativos caíam em «SEM CONTA» e o operador deixava de poder
 * escolher a conta onde atuar.
 */
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

vi.mock('../utils/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() }
}));

import AccountReconciliation from '../components/AccountReconciliation';
import type { Asset } from '../types';

// Linha como sai do Dexie (`getAllAssets`): só o canónico, sem o alias.
const linhaDaBase = (over: Partial<Asset>): Asset => ({
  id: 'A-1',
  primarykey: 'A-1',
  tenantid: 'CICOPAL',
  filial: '010101 CICOPAL GO',
  status: 'ATIVO',
  etiqueta: '008810',
  descricaodoativo: 'NOTEBOOK',
  contacontabil: '',
  vlraquisic: 1000,
  _is_deleted: 0,
  ...over
} as unknown as Asset);

const renderConciliacao = (assets: Asset[]) =>
  render(
    <AccountReconciliation
      assets={assets}
      onBack={() => {}}
      onUpdateAsset={() => {}}
      onBulkUpdateAssets={() => {}}
    />
  );

describe('AccountReconciliation — contas a partir do campo canónico da base', () => {
  it('agrupa por `contacontabil` (sem alias) e deixa escolher a conta', () => {
    const assets = [
      linhaDaBase({ id: 'A-1', primarykey: 'A-1', contacontabil: '1.02.01.01.03' }),
      linhaDaBase({ id: 'A-2', primarykey: 'A-2', contacontabil: '1.02.01.01.04' }),
      linhaDaBase({ id: 'A-3', primarykey: 'A-3', contacontabil: '1.02.01.01.03' })
    ];

    renderConciliacao(assets);

    // As duas contas reais aparecem — não uma única «SEM CONTA».
    expect(screen.getByText('1.02.01.01.03')).toBeTruthy();
    expect(screen.getByText('1.02.01.01.04')).toBeTruthy();
    expect(screen.queryByText('SEM CONTA')).toBeNull();

    // ...com os contadores certos, o que prova o agrupamento.
    expect(screen.getByText('0 / 2 ITENS')).toBeTruthy();
    expect(screen.getByText('0 / 1 ITENS')).toBeTruthy();

    // A conta é selecionável e o ecrã entra nela.
    fireEvent.click(screen.getByText('1.02.01.01.04'));
    expect(screen.getByRole('heading', { name: '1.02.01.01.04' })).toBeTruthy();
  });

  it('cada conta mostra a quebra dos conferidos pelo carimbo do ecrã', () => {
    const conta = '1.02.01.01.03';
    const assets = [
      linhaDaBase({ id: 'C-1', primarykey: 'C-1', contacontabil: conta, _conferido: 1, _origemConferencia: '200' }),
      linhaDaBase({ id: 'C-2', primarykey: 'C-2', contacontabil: conta, _conferido: 1, _origemConferencia: '200' }),
      linhaDaBase({ id: 'C-3', primarykey: 'C-3', contacontabil: conta, _conferido: 1, _origemConferencia: '600' }),
      // Conferido antes do carimbo existir: é a população que o mapa conta
      // como INVENTÁRIO, mostrada aqui como «s/ marca».
      linhaDaBase({ id: 'C-4', primarykey: 'C-4', contacontabil: conta, _conferido: 1 }),
      linhaDaBase({ id: 'C-5', primarykey: 'C-5', contacontabil: conta, _conferido: 0 })
    ];

    renderConciliacao(assets);

    // 4 conferidos de 5 itens.
    expect(screen.getByText('4 / 5 ITENS')).toBeTruthy();
    // A quebra por origem, no cartão da conta.
    expect(screen.getByText('200 · 2')).toBeTruthy();
    expect(screen.getByText('600 · 1')).toBeTruthy();
    expect(screen.getByText('s/ marca · 1')).toBeTruthy();
  });

  it('o alias `conta_contabil` continua a servir de recurso e o vazio é «SEM CONTA»', () => {
    const assets = [
      linhaDaBase({ id: 'B-1', primarykey: 'B-1', contacontabil: '', conta_contabil: '2.03.04.05' }),
      linhaDaBase({ id: 'B-2', primarykey: 'B-2', contacontabil: '   ' })
    ] as Asset[];

    renderConciliacao(assets);

    expect(screen.getByText('2.03.04.05')).toBeTruthy();
    expect(screen.getByText('SEM CONTA')).toBeTruthy();
    // Duas contas, um item cada.
    expect(screen.getAllByText('0 / 1 ITENS')).toHaveLength(2);
  });
});
