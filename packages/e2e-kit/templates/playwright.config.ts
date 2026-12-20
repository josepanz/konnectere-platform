// Plantilla: copiar a la raíz del repo web (shell o MFE) como playwright.config.ts.
import { konnectereConfig } from '@konnectere/e2e-kit';

export default konnectereConfig({
  // Build con mocks (MSW) servido con preview: más estable que el dev server en frío.
  webServer:
    'pnpm exec vite build --outDir dist-e2e && pnpm exec vite preview --outDir dist-e2e --port 4173 --strictPort',
  webServerEnv: { VITE_MOCKS: process.env.E2E_REAL === 'true' ? 'false' : 'true' },
  // Con route mocks (mockJson/mockSession) en lugar de MSW: blockServiceWorkers: true.
});
