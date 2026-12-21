import { defineConfig } from 'vitest/config';

// Unitarios con páginas falsas (sin navegador). La prueba con Chromium real es `pnpm test:e2e` (e2e/).
export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: ['src/**/*.test.ts', 'src/index.ts', 'src/fixtures.ts'],
    },
  },
});
