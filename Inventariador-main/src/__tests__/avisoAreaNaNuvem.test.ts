// @vitest-environment jsdom
// src/__tests__/avisoAreaNaNuvem.test.ts
// ============================================================================
// A ÁREA NÃO SOBE EM SILÊNCIO
//
// Quando `area_id` ainda não existe na nuvem, o envio retira a coluna do lote e
// o ativo sobe sem a área — o ativo não se perde, mas o operador acreditava que
// a área estava gravada. O aviso tem de aparecer e de ficar guardado.
// ============================================================================
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  AVISO_AREA_NAO_SUBIU,
  EVENTO_AREA_NAO_SINCRONIZOU,
  avisarColunaEmFalta,
  lerAvisoAreaNaNuvem,
  limparAvisoAreaNaNuvem
} from '../utils/avisoAreaNaNuvem';

describe('aviso de área não gravada na nuvem', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('a coluna area_id em falta levanta o aviso e guarda o sinal', () => {
    const ouvinte = vi.fn();
    window.addEventListener(EVENTO_AREA_NAO_SINCRONIZOU, ouvinte);
    try {
      expect(avisarColunaEmFalta('area_id')).toBe(true);
      expect(ouvinte).toHaveBeenCalledTimes(1);
      expect(lerAvisoAreaNaNuvem()).toBe(true);
    } finally {
      window.removeEventListener(EVENTO_AREA_NAO_SINCRONIZOU, ouvinte);
    }
  });

  it('outra coluna em falta não levanta aviso de área', () => {
    const ouvinte = vi.fn();
    window.addEventListener(EVENTO_AREA_NAO_SINCRONIZOU, ouvinte);
    try {
      expect(avisarColunaEmFalta('conferido')).toBe(false);
      expect(ouvinte).not.toHaveBeenCalled();
      expect(lerAvisoAreaNaNuvem()).toBe(false);
    } finally {
      window.removeEventListener(EVENTO_AREA_NAO_SINCRONIZOU, ouvinte);
    }
  });

  it('o aviso fechado não volta na próxima abertura do App', () => {
    avisarColunaEmFalta('area_id');
    limparAvisoAreaNaNuvem();
    expect(lerAvisoAreaNaNuvem()).toBe(false);
  });

  it('o texto diz o que aconteceu e o que resolve', () => {
    expect(AVISO_AREA_NAO_SUBIU).toContain('sem a área');
    expect(AVISO_AREA_NAO_SUBIU).toContain('scripts/assets-area-id.sql');
  });

  it('os dois caminhos de envio chamam o aviso quando retiram a coluna', () => {
    // O recuo tira a coluna em dois sítios: a fila de envio (ativo a ativo) e o
    // espelhamento do lote. Sem a chamada nos dois, um caminho ficava calado.
    for (const ficheiro of ['services/syncService.ts', 'services/supabaseService.ts']) {
      const texto = readFileSync(join(process.cwd(), 'src', ficheiro), 'utf8');
      expect(texto).toContain("from '../utils/avisoAreaNaNuvem'");
      expect(texto).toContain('avisarColunaEmFalta(missingColumn)');
    }
  });
});
