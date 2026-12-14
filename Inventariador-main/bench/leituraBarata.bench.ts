/**
 * BENCHMARK LOCAL (Node, `fake-indexeddb`) — leitura antiga (`toArray()` +
 * filtro em memória) contra a leitura nova (índice para as unidades, para os
 * eventos e para a contagem do painel, na v17).
 *
 * Onde isto corre: `fake-indexeddb` dentro do Node. NÃO é um Android, nem o
 * WebView do aparelho: os milissegundos absolutos não são os do aparelho. O que
 * esta medição prova é a diferença de trabalho entre as duas leituras com os
 * mesmos dados — quantas linhas e quantos campos cada uma materializa.
 *
 * Para os tempos reais de um motor IndexedDB, correr o mesmo banco de dados no
 * browser: `bench/browser/` (ver `docs/BENCH_LEITURA_BROWSER.md`).
 *
 * Correr: `npx vitest run --config vitest.bench.config.ts`
 * Tamanho: `BENCH_ROWS=100000 npx vitest run --config vitest.bench.config.ts`
 */
import 'fake-indexeddb/auto';
import { describe, it, expect, beforeAll } from 'vitest';

import {
  TAMANHOS_PADRAO,
  correrMedicoes,
  formatarTabela,
  semear,
  type Tamanhos,
} from './leituraBarataComum';

const tamanhos: Tamanhos = {
  linhas: Number(process.env.BENCH_ROWS || TAMANHOS_PADRAO.linhas),
  trilha: Number(process.env.BENCH_LOGS || TAMANHOS_PADRAO.trilha),
  repeticoes: Number(process.env.BENCH_REPS || TAMANHOS_PADRAO.repeticoes),
};

describe('leitura barata — antiga (toArray + filtro) contra nova (índice + leitura em bloco)', () => {
  beforeAll(async () => {
    await semear(tamanhos);
  }, 600_000);

  it('mede as seis leituras com os mesmos dados', async () => {
    const resultado = await correrMedicoes(tamanhos);
    console.log(
      '\n' + formatarTabela(resultado) +
        '\natenção: fake-indexeddb em Node, não é o aparelho. Os tempos mostram o trabalho relativo.'
    );

    for (const c of resultado.conferencias) expect(c.igual, c.nome).toBe(true);
    expect(resultado.medidas).toHaveLength(6);
  });
});
