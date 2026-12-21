import { konnectereConfig } from '../src/index.js';

// Autoprueba del kit con Chromium real contra una app mínima con la forma del shell (fixture-app/).
export default konnectereConfig({
  testDir: '.',
  port: 4483,
  webServer: 'node fixture-app/server.mjs',
  webServerEnv: { PORT: '4483' },
  overrides: { outputDir: '../test-results', reporter: 'list' },
});
