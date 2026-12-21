import { defineConfig } from 'vitest/config';

// Tests de los scripts del repo (scripts/**). Los paquetes de packages/* tienen su propia configuración.
export default defineConfig({
  test: { include: ['scripts/**/*.test.mjs'], testTimeout: 30_000 },
});
