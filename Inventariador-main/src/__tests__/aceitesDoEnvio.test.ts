// ============================================================================
// aceitesDoEnvio.test.ts — a conta única das chaves aceites pela Nuvem.
//
// O botão «Enviar» escrevia `aceitesNoUltimoEnvio` no `App`; o ciclo de fundo
// de 60 s não escrevia nada. O envio automático aceitava linhas e o cartão
// ficava sem prova. Estes testes fixam a conta num sítio só e a ligação dos
// dois envios a ela.
// ============================================================================
import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  contarAceitesDoEnvio,
  registarAceitesDoEnvio,
  zerarAceitesDoEnvio
} from '../services/aceitesDoEnvio';
import { useSyncStore } from '../stores/syncStore';

const ler = (caminho: string): string =>
  readFileSync(join(process.cwd(), 'src', caminho), 'utf8');

describe('contarAceitesDoEnvio — só conta o que a Nuvem aceitou', () => {
  it('devolve o `processedCount` da fila', () => {
    expect(contarAceitesDoEnvio({ processedCount: 4 })).toBe(4);
  });

  it('erro na fila conta zero, mesmo com chaves processadas', () => {
    expect(contarAceitesDoEnvio({ processedCount: 4, error: 'RLS' })).toBe(0);
  });

  it('vazio, nulo ou inválido conta zero', () => {
    expect(contarAceitesDoEnvio(null)).toBe(0);
    expect(contarAceitesDoEnvio(undefined)).toBe(0);
    expect(contarAceitesDoEnvio({})).toBe(0);
    expect(contarAceitesDoEnvio({ processedCount: -2 })).toBe(0);
    expect(contarAceitesDoEnvio({ processedCount: Number.NaN })).toBe(0);
  });

  it('não devolve frações de chaves', () => {
    expect(contarAceitesDoEnvio({ processedCount: 2.7 })).toBe(2);
  });
});

describe('registarAceitesDoEnvio — o número que o cartão lê', () => {
  beforeEach(() => {
    useSyncStore.getState().reset();
  });

  it('soma as chaves do push às da fila e escreve na loja', () => {
    const total = registarAceitesDoEnvio(3, { processedCount: 2 });

    expect(total).toBe(5);
    expect(useSyncStore.getState().aceitesNoUltimoEnvio).toBe(5);
  });

  it('se a fila falha, o que o push aceitou continua a contar', () => {
    expect(registarAceitesDoEnvio(3, { processedCount: 2, error: 'RLS' })).toBe(3);
    expect(useSyncStore.getState().aceitesNoUltimoEnvio).toBe(3);
  });

  it('sem chaves aceites escreve zero', () => {
    registarAceitesDoEnvio(3);

    expect(registarAceitesDoEnvio(0, { processedCount: 0 })).toBe(0);
    expect(useSyncStore.getState().aceitesNoUltimoEnvio).toBe(0);
  });

  it('o envio começa do zero e não arrasta o número anterior', () => {
    registarAceitesDoEnvio(4);
    zerarAceitesDoEnvio();

    expect(useSyncStore.getState().aceitesNoUltimoEnvio).toBe(0);
  });
});

describe('ligação real — o botão e o ciclo de fundo usam a mesma conta', () => {
  it('o botão zera e regista pela conta única, sem estado próprio', () => {
    const app = ler('App.tsx');

    expect(app).toContain('zerarAceitesDoEnvio();');
    expect(app).toContain('registarAceitesDoEnvio(aceitesNoPush, filaDeAtivos);');
    // O número vive na loja: um `useState` local voltava a deixar o ciclo de
    // fundo sem sítio para escrever.
    expect(app).not.toContain('setAceitesNoUltimoEnvio');
    expect(app).toContain('estado.aceitesNoUltimoEnvio');
  });

  it('o ciclo de fundo regista as chaves aceites pela mesma função', () => {
    const timer = ler('hooks/useBackgroundSyncTimer.ts');

    expect(timer).toContain("import { registarAceitesDoEnvio } from '../services/aceitesDoEnvio';");
    expect(timer).toContain('registarAceitesDoEnvio(0, dataResult)');
  });
});
