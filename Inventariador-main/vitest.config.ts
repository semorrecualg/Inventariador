import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    include: ['src/__tests__/**/*.test.{ts,tsx}'],
    exclude: ['node_modules'],
    // Em ambiente jsdom devolve ao `globalThis` o localStorage do jsdom, que um
    // Node com webstorage ligado tapava (ver src/test/setup.ts).
    setupFiles: ['./src/test/setup.ts'],
    // Com muitos workers, o jsdom e o fake-indexeddb ficam lentos por disputa
    // de CPU. O limite por omissão de 5 s dava falsos vermelhos em testes que
    // passam isolados; os mais pesados pedem mais tempo no próprio teste.
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
