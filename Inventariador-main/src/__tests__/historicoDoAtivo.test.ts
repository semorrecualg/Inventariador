// ============================================================================
// historicoDoAtivo.test.ts — `_history` é TEXT na base e array no ecrã.
//
// A ficha fazia `_history.slice().reverse()` directo no valor lido: a coluna
// devolve string JSON, `slice` dá string e `.reverse` não existe — a ficha caía
// com «ce._history.slice(...).reverse is not a function» e o app registava
// APP_CRASH. A escrita oposta gravava `[object Object]`.
// ============================================================================
import { describe, it, expect } from 'vitest';
import {
  adicionarAoHistorico,
  entradasDoHistorico,
  serializarHistorico
} from '../utils/historicoDoAtivo';

const ENTRADA = {
  action: 'UPDATE',
  details: 'Item atualizado no local 0101',
  timestamp: '2026-12-03T17:47:52.000Z',
  user: 'semorr@gmail.com'
};

describe('entradasDoHistorico', () => {
  it('mantém o array de entradas da ficha', () => {
    expect(entradasDoHistorico([ENTRADA])).toEqual([ENTRADA]);
  });

  it('lê a string JSON da coluna TEXT (o caso do APP_CRASH)', () => {
    const lido = entradasDoHistorico(JSON.stringify([ENTRADA]));
    expect(lido).toHaveLength(1);
    expect(lido[0]).toMatchObject(ENTRADA);
  });

  it('traduz a grafia da conferência de campo', () => {
    const [entrada] = entradasDoHistorico([
      {
        data: '2026-12-03T17:47:52.000Z',
        auditor: 'semorr@gmail.com',
        status_anterior: 'PENDENTE',
        novo_status: 'CONFERIDO',
        obs: 'Conferido no coletor'
      }
    ]);
    expect(entrada).toMatchObject({
      action: 'CONFERIDO',
      details: 'Conferido no coletor',
      timestamp: '2026-12-03T17:47:52.000Z',
      user: 'semorr@gmail.com'
    });
  });

  it('serializa `details` objeto em texto legível', () => {
    const [entrada] = entradasDoHistorico({ action: 'IMPAIRMENT_TEST', details: { perda: 10 } });
    expect(entrada.details).toBe('{"perda":10}');
  });

  it('não devolve entradas de lixo', () => {
    expect(entradasDoHistorico(null)).toEqual([]);
    expect(entradasDoHistorico('')).toEqual([]);
    expect(entradasDoHistorico('[object Object]')).toEqual([]);
    expect(entradasDoHistorico('texto livre antigo')).toEqual([]);
    expect(entradasDoHistorico([null, 1, '[object Object]'])).toEqual([]);
  });
});

describe('adicionarAoHistorico', () => {
  it('acrescenta ao fim da string JSON em vez de espalhar caracteres', () => {
    const historico = adicionarAoHistorico(JSON.stringify([ENTRADA]), {
      action: 'DELETE',
      details: 'Baixa do ativo',
      timestamp: ENTRADA.timestamp,
      user: ENTRADA.user
    });
    expect(historico).toHaveLength(2);
    expect(historico[1].action).toBe('DELETE');
  });

  it('começa o histórico quando o campo está vazio', () => {
    expect(adicionarAoHistorico(undefined, ENTRADA)).toHaveLength(1);
    expect(adicionarAoHistorico('', ENTRADA)).toHaveLength(1);
  });
});

describe('serializarHistorico', () => {
  it('grava array como JSON, nunca como `[object Object]`', () => {
    expect(serializarHistorico([ENTRADA])).toBe(JSON.stringify([ENTRADA]));
  });

  it('mantém a string que já está na coluna', () => {
    const texto = JSON.stringify([ENTRADA]);
    expect(serializarHistorico(texto)).toBe(texto);
  });

  it('descarta a corrupção `[object Object]` e o vazio', () => {
    expect(serializarHistorico('[object Object]')).toBeNull();
    expect(serializarHistorico([])).toBeNull();
    expect(serializarHistorico(null)).toBeNull();
  });
});
