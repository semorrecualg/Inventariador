// ============================================================================
// leiturasDoDia.test.ts — a ponte ativo → leitura de campo
//
// A colcha só pode pintar o que existe: ativo CONFERIDO, com PONTO utilizável e
// carimbo de `_dataLeitura`. Cada caso aqui falha de uma maneira que se vê no
// ecrã (ponto inventado, dia misturado, ativo não conferido a entrar).
// ============================================================================
import { describe, it, expect } from 'vitest';
import { diaLocal, leiturasDoDia } from '../utils/leiturasDoDia';

const HOJE = new Date(2026, 11, 7, 12, 0, 0);
const ONTEM = new Date(2026, 11, 6, 12, 0, 0);
const DIA_DE_HOJE = diaLocal(HOJE) as string;

const ativo = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  tenantid: 't1',
  filial: 'f1',
  _conferido: true,
  _dataLeitura: HOJE.toISOString(),
  latitude: -23.55,
  longitude: -46.63,
  _gps_accuracy: 4,
  vlraquisic: 1500,
  ...extra
});

describe('diaLocal', () => {
  it('devolve o dia local do carimbo e recusa o que não é data', () => {
    expect(diaLocal(HOJE.toISOString())).toBe('2026-12-07');
    expect(diaLocal('2026-12-07T23:30:00.000Z')).toMatch(/^2026-12-0[78]$/);
    expect(diaLocal('')).toBeNull();
    expect(diaLocal(null)).toBeNull();
    expect(diaLocal('ontem à tarde')).toBeNull();
  });
});

describe('leiturasDoDia', () => {
  it('lê só os ativos conferidos do dia, com valor, precisão e carimbo', () => {
    const resumo = leiturasDoDia(
      [
        ativo({ latitude: -23.551, longitude: -46.631, vlraquisic: 900, _gps_accuracy: 6 }),
        ativo({ latitude: -23.552, longitude: -46.632, vlraquisic: 300 }),
        ativo({ _dataLeitura: ONTEM.toISOString() })
      ],
      DIA_DE_HOJE
    );

    expect(resumo.dia).toBe('2026-12-07');
    expect(resumo.ehHoje).toBe(true);
    expect(resumo.rotuloDia).toBe('07/12/2026');
    expect(resumo.pontos).toHaveLength(2);
    expect(resumo.pontos.find((ponto) => ponto.lat === -23.551)).toMatchObject({
      lat: -23.551,
      lng: -46.631,
      value: 900,
      accuracy: 6,
      timestamp: HOJE.toISOString()
    });
    expect(resumo.conferidosComGps).toBe(3);
    expect(resumo.outroDia).toBe(1);
  });

  it('quando hoje ainda não há leituras mostra o dia mais recente e diz que não é hoje', () => {
    const resumo = leiturasDoDia([ativo({ _dataLeitura: ONTEM.toISOString() })], DIA_DE_HOJE);

    expect(resumo.dia).toBe('2026-12-06');
    expect(resumo.ehHoje).toBe(false);
    expect(resumo.rotuloDia).toBe('06/12/2026');
    expect(resumo.pontos).toHaveLength(1);
    expect(resumo.outroDia).toBe(0);
  });

  it('não mistura dois dias: a colcha fica só com o dia escolhido', () => {
    const resumo = leiturasDoDia(
      [
        ativo({ latitude: -23.55 }),
        ativo({ latitude: -23.56, _dataLeitura: ONTEM.toISOString() })
      ],
      DIA_DE_HOJE
    );

    expect(resumo.pontos).toHaveLength(1);
    expect(resumo.pontos[0].lat).toBe(-23.55);
    expect(resumo.outroDia).toBe(1);
  });

  it('descarta não conferidos, sem ponto utilizável e sem carimbo de leitura', () => {
    const resumo = leiturasDoDia(
      [
        ativo({ _conferido: false }),
        ativo({ _conferido: 0, latitude: undefined, longitude: undefined }),
        ativo({ _gps_source: 'synthetic' }),
        ativo({ _gps_accuracy: 300 }),
        ativo({ latitude: 0, longitude: 0 }),
        ativo({ _dataLeitura: undefined }),
        ativo()
      ],
      DIA_DE_HOJE
    );

    expect(resumo.total).toBe(7);
    expect(resumo.naoConferidos).toBe(2);
    expect(resumo.semPonto).toBe(3);
    expect(resumo.semData).toBe(1);
    expect(resumo.conferidosComGps).toBe(2);
    expect(resumo.pontos).toHaveLength(1);
  });

  it('aceita as grafias legadas da conferência e a coluna de auditoria', () => {
    const resumo = leiturasDoDia(
      [
        ativo({ _conferido: '1', latitude: -23.551 }),
        ativo({ _conferido: undefined, AUDITOR_STATUS_CONFERENCIA: 'SIM', latitude: -23.552 })
      ],
      DIA_DE_HOJE
    );

    expect(resumo.naoConferidos).toBe(0);
    expect(resumo.pontos).toHaveLength(2);
  });

  it('usa o `_gps_at` como carimbo de recurso quando falta `_dataLeitura`', () => {
    const resumo = leiturasDoDia(
      [
        ativo({ _dataLeitura: undefined, _gps_at: HOJE.toISOString(), latitude: -23.553 }),
        ativo({ _dataLeitura: undefined, _gps_at: ONTEM.toISOString() })
      ],
      DIA_DE_HOJE
    );

    expect(resumo.semData).toBe(0);
    expect(resumo.pontos).toHaveLength(1);
    expect(resumo.pontos[0]).toMatchObject({ lat: -23.553, timestamp: HOJE.toISOString() });
    expect(resumo.ehHoje).toBe(true);
    expect(resumo.outroDia).toBe(1);
  });

  it('`_dataLeitura` manda sobre o `_gps_at` quando os dois existem', () => {
    const resumo = leiturasDoDia(
      [ativo({ _dataLeitura: HOJE.toISOString(), _gps_at: ONTEM.toISOString() })],
      DIA_DE_HOJE
    );

    expect(resumo.semData).toBe(0);
    expect(resumo.ehHoje).toBe(true);
    expect(resumo.pontos[0].timestamp).toBe(HOJE.toISOString());
  });

  it('sem ativos (ou lista nula) não inventa leitura nenhuma', () => {
    for (const entrada of [[], null, undefined]) {
      const resumo = leiturasDoDia(entrada, DIA_DE_HOJE);
      expect(resumo.pontos).toEqual([]);
      expect(resumo.dia).toBeNull();
      expect(resumo.rotuloDia).toBeNull();
      expect(resumo.ehHoje).toBe(false);
    }
  });
});
