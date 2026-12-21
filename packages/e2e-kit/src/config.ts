import { defineConfig, devices, type PlaywrightTestConfig } from '@playwright/test';

export interface KonnectereConfigOptions {
  /** Carpeta de specs; default `e2e`. */
  testDir?: string;
  /**
   * Puerto del sitio bajo prueba; default 4173 (`vite preview`) o 5173 con `E2E_REAL=true`. `E2E_PORT` lo pisa (p. ej. en
   * Windows, donde WinNAT puede reservar el rango del default y el preview falla con EACCES).
   */
  port?: number;
  /** Puerto de los servidores extra (remote de prueba); default 4175, `E2E_REMOTE_PORT` lo pisa. */
  remotePort?: number;
  /**
   * Comando que levanta el sitio (build + preview). Sin comando no se levanta nada (sitio ya corriendo). Como función recibe
   * los puertos resueltos (`E2E_PORT`/`E2E_REMOTE_PORT` incluidos) para armar `--port`.
   */
  webServer?: string | ((ports: E2EPorts) => string);
  /** Variables para el comando del sitio. */
  webServerEnv?: Record<string, string>;
  /** Servidores extra (remotes de Module Federation de prueba, upstreams falsos); como función recibe los puertos. */
  extraWebServers?:
    | NonNullable<PlaywrightTestConfig['webServer']>
    | ((ports: E2EPorts) => NonNullable<PlaywrightTestConfig['webServer']>);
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

/** Puertos resueltos del sitio bajo prueba y de los servidores extra. */
export interface E2EPorts {
  port: number;
  remotePort: number;
}

function parsePort(name: string, value: string | undefined): number | undefined {
  if (value === undefined || value.trim() === '') return undefined;
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65_535)
    throw new Error(`${name} inválido: "${value}" (entero entre 1 y 65535)`);
  return port;
}

/**
 * Puertos del e2e: `E2E_PORT` > `port` > 4173 (5173 con `E2E_REAL=true`); `E2E_REMOTE_PORT` > `remotePort` > 4175. Útil
 * para armar comandos en el `playwright.config.ts` con los mismos valores que usa `konnectereConfig`.
 */
export function e2ePorts(
  options: Pick<KonnectereConfigOptions, 'port' | 'remotePort'> = {},
  env: Record<string, string | undefined> = process.env,
): E2EPorts {
  const real = env.E2E_REAL === 'true';
  return {
    port: parsePort('E2E_PORT', env.E2E_PORT) ?? options.port ?? (real ? 5173 : 4173),
    remotePort: parsePort('E2E_REMOTE_PORT', env.E2E_REMOTE_PORT) ?? options.remotePort ?? 4175,
  };
}

function webServers(
  options: KonnectereConfigOptions,
  ports: E2EPorts,
  baseURL: string,
  ci: boolean,
): WebServer[] {
  const extra =
    typeof options.extraWebServers === 'function'
      ? options.extraWebServers(ports)
      : options.extraWebServers;
  const extras: WebServer[] = [];
  if (Array.isArray(extra)) extras.push(...extra);
  else if (extra) extras.push(extra);
  if (!options.webServer) return extras;
  return [
    {
      command:
        typeof options.webServer === 'function' ? options.webServer(ports) : options.webServer,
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
  const ports = e2ePorts(options, env);
  const baseURL = env.E2E_BASE_URL ?? `http://localhost:${ports.port}`;
  const servers = webServers(options, ports, baseURL, ci);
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
