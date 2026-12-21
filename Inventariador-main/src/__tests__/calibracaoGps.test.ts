// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest';
import {
  CHAVE_DA_CALIBRACAO,
  DESVIO_MINIMO_DA_CALIBRACAO_M,
  VALIDADE_DA_CALIBRACAO_MS,
  apagarCalibracao,
  calibracaoAplicavel,
  guardarCalibracao,
  lerCalibracao
} from '../utils/calibracaoGps';

/**
 * CALIBRAÇÃO DO DESVIO FIXO POR ENDEREÇO
 * ============================================================================
 * Campo: ±7 m declarados e 17 m de desvio. A média não tira um erro de
 * sistema. Esta calibração guarda o desvio medido no ecrã do contorno e é
 * somada ao ponto do ativo — com validade de duas horas e limite de 50 m.
 */

const ENDERECO = '51100 ETE - ETE - AREA EXTERNA - TANQUES';
const DESVIO_17M = { dLat: -0.0001, dLng: 0.0001, distanciaM: 17 };

const AGORA = new Date('2026-12-21T12:00:00.000Z');

beforeEach(() => {
  window.localStorage.clear();
});

describe('calibração do desvio do GPS', () => {
  it('guarda o desvio medido e devolve-o dentro da validade', () => {
    expect(guardarCalibracao(ENDERECO, DESVIO_17M, AGORA)).toBe(true);

    const lida = lerCalibracao(ENDERECO, new Date(AGORA.getTime() + 60_000));

    expect(lida).not.toBeNull();
    expect(lida?.distanciaM).toBe(17);
    expect(lida?.dLat).toBeCloseTo(DESVIO_17M.dLat, 8);
    expect(lida?.medidoEm).toBe(AGORA.toISOString());
  });

  it('ignora a calibração depois da validade de duas horas', () => {
    guardarCalibracao(ENDERECO, DESVIO_17M, AGORA);

    expect(VALIDADE_DA_CALIBRACAO_MS).toBe(2 * 60 * 60 * 1000);
    expect(lerCalibracao(ENDERECO, new Date(AGORA.getTime() + VALIDADE_DA_CALIBRACAO_MS))).not.toBeNull();
    expect(lerCalibracao(ENDERECO, new Date(AGORA.getTime() + VALIDADE_DA_CALIBRACAO_MS + 1000))).toBeNull();
  });

  it('não guarda um desvio pequeno demais: o pino já estava no ponto', () => {
    guardarCalibracao(ENDERECO, DESVIO_17M, AGORA);
    const pequeno = { dLat: 0.000001, dLng: 0.000001, distanciaM: DESVIO_MINIMO_DA_CALIBRACAO_M - 0.5 };

    expect(guardarCalibracao(ENDERECO, pequeno, AGORA)).toBe(false);
    // E apaga a anterior: o operador disse que o pino está no sítio.
    expect(lerCalibracao(ENDERECO, AGORA)).toBeNull();
  });

  it('recusa um desvio acima de 50 m (dedo a escorregar, não GPS)', () => {
    const absurdo = { dLat: -0.001, dLng: 0.001, distanciaM: 51 };

    expect(guardarCalibracao(ENDERECO, absurdo, AGORA)).toBe(false);
    expect(lerCalibracao(ENDERECO, AGORA)).toBeNull();
  });

  it('o mesmo endereço escrito de outra forma é a mesma chave', () => {
    guardarCalibracao(ENDERECO, DESVIO_17M, AGORA);

    expect(lerCalibracao('51100 ete - ETE - ÁREA EXTERNA - TANQUES', AGORA)).not.toBeNull();
  });

  it('«Sem correção» apaga a calibração do endereço', () => {
    guardarCalibracao(ENDERECO, DESVIO_17M, AGORA);
    apagarCalibracao(ENDERECO);

    expect(lerCalibracao(ENDERECO, AGORA)).toBeNull();
    expect(window.localStorage.getItem(CHAVE_DA_CALIBRACAO)).toBe('{}');
  });

  it('lixo no armazenamento não vira calibração', () => {
    window.localStorage.setItem(CHAVE_DA_CALIBRACAO, '{ isto não é json');

    expect(lerCalibracao(ENDERECO, AGORA)).toBeNull();
    expect(calibracaoAplicavel(null, AGORA)).toBe(false);
  });
});
