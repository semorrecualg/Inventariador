import { defineConfig } from 'vitest/config';

/**
 * Configuração do benchmark de leitura (não entra no `npm test`).
 *
 * `vitest.config.ts` só apanha `src/__tests__/**`. Este ficheiro apanha
 * `bench/**` e deixa a suíte normal intacta: os tempos não correm em cada
 * `npm test` nem podem partir o portão por demorarem.
 */
export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    include: ['bench/**/*.bench.ts'],
    exclude: ['node_modules'],
    setupFiles: ['./src/test/setup.ts'],
    testTimeout: 600_000,
    hookTimeout: 600_000,
    // Um só ficheiro, um só processo: o IndexedDB é em memória e a medição
    // não pode apanhar trabalho de outros testes.
    fileParallelism: false,
  },
});
