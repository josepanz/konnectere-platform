import { defineConfig, devices, type PlaywrightTestConfig } from '@playwright/test';

export interface KonnectereConfigOptions {
  /** Carpeta de specs; default `e2e`. */
  testDir?: string;
  /** Puerto del sitio bajo prueba; default 4173 (`vite preview`) o 5173 con `E2E_REAL=true`. */
  port?: number;
  /** Comando que levanta el sitio (build + preview). Sin comando no se levanta nada (sitio ya corriendo). */
  webServer?: string;
  /** Variables para el comando del sitio. */
  webServerEnv?: Record<string, string>;
  /** Servidores extra (remotes de Module Federation de prueba, upstreams falsos). */
  extraWebServers?: NonNullable<PlaywrightTestConfig['webServer']>;
  /** Idioma del navegador; default `es-ES` (sin `DEFAULT_LOCALE`, el shell sigue al navegador). */
  locale?: string;
  /** Bloquear service workers (necesario para `page.route` si la app registra MSW). */
  blockServiceWorkers?: boolean;
  /** Etiqueta de los specs contra el ecosistema real: corren solo con `E2E_REAL=true`; default `@real`. */
  realTag?: RegExp;
  /** Overrides finales (se mezclan sobre el resultado). */
  overrides?: PlaywrightTestConfig;
  env?: Record<string, string | undefined>;
}

type WebServer = Extract<NonNullable<PlaywrightTestConfig['webServer']>, unknown[]>[number];

function webServers(options: KonnectereConfigOptions, baseURL: string, ci: boolean): WebServer[] {
  const extra = options.extraWebServers;
  const extras: WebServer[] = Array.isArray(extra) ? extra : extra ? [extra] : [];
  if (!options.webServer) return extras;
  return [
    {
      command: options.webServer,
      url: baseURL,
      reuseExistingServer: !ci,
      timeout: 180_000,
      ...(options.webServerEnv ? { env: options.webServerEnv } : {}),
    },
    ...extras,
  ];
}

/**
 * Config de Playwright con las convenciones del ecosistema: trace/screenshot/video al fallar, reintento solo en CI,
 * `forbidOnly` en CI, reporter `github` + html en CI, Chromium de escritorio, y separación entre specs con mocks y
 * specs `@real` (`E2E_REAL=true`).
 */
export function konnectereConfig(options: KonnectereConfigOptions = {}): PlaywrightTestConfig {
  const env = options.env ?? process.env;
  const ci = Boolean(env.CI);
  const real = env.E2E_REAL === 'true';
  const tag = options.realTag ?? /@real/;
  const port = options.port ?? (real ? 5173 : 4173);
  const baseURL = env.E2E_BASE_URL ?? `http://localhost:${port}`;
  const servers = webServers(options, baseURL, ci);
  return defineConfig({
    testDir: options.testDir ?? 'e2e',
    timeout: 30_000,
    expect: { timeout: 10_000 },
    fullyParallel: true,
    forbidOnly: ci,
    retries: ci ? 1 : 0,
    reporter: ci ? [['github'], ['html', { open: 'never' }]] : 'list',
    ...(real ? { grep: tag } : { grepInvert: tag }),
    use: {
      baseURL,
      locale: options.locale ?? 'es-ES',
      trace: 'retain-on-failure',
      screenshot: 'only-on-failure',
      video: 'retain-on-failure',
      ...(options.blockServiceWorkers ? { serviceWorkers: 'block' as const } : {}),
    },
    projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
    ...(servers.length > 0 ? { webServer: servers } : {}),
    ...options.overrides,
  });
}
