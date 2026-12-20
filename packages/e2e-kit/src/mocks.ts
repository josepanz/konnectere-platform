import type { Page, Route } from '@playwright/test';
import { DEFAULT_AUTH_BASE, type SessionLike } from './session.js';

/**
 * Mocks de API con `page.route`. OJO: Playwright no intercepta lo que atiende un service worker; si la app registra MSW,
 * correr estos tests con `serviceWorkers: 'block'` (ver `konnectereConfig({ blockServiceWorkers: true })`) o usar
 * `seedMockSession` en lugar de mocks de red.
 */
export interface ProblemBody {
  type: string;
  title: string;
  status: number;
  detail?: string;
}

/** Cuerpo RFC 9457 como el de bff-kit. */
export function problem(status: number, title: string, detail?: string): ProblemBody {
  return { type: 'about:blank', title, status, ...(detail ? { detail } : {}) };
}

export interface MockResponse {
  status?: number;
  body?: unknown;
  headers?: Record<string, string>;
}

export type MockHandler = MockResponse | ((route: Route) => MockResponse | Promise<MockResponse>);

/** Responde `method url` con JSON (o problem+json si `status >= 400` y el cuerpo es un problem). */
export async function mockJson(
  page: Page,
  method: string,
  url: string | RegExp,
  handler: MockHandler,
): Promise<void> {
  const wanted = method.toUpperCase();
  await page.route(url, async (route) => {
    if (route.request().method().toUpperCase() !== wanted) {
      await route.fallback();
      return;
    }
    const res = typeof handler === 'function' ? await handler(route) : handler;
    const status = res.status ?? 200;
    const isProblem =
      status >= 400 && typeof res.body === 'object' && res.body !== null && 'status' in res.body;
    await route.fulfill({
      status,
      contentType: isProblem ? 'application/problem+json' : 'application/json',
      headers: res.headers ?? {},
      body: res.body === undefined ? '' : JSON.stringify(res.body),
    });
  });
}

/**
 * `GET <authBase>/session` devuelve `session` (con los permisos del test) o 401 si es `null`. Para shells que no usan
 * MSW o con `serviceWorkers: 'block'`.
 */
export async function mockSession(
  page: Page,
  session: SessionLike | null,
  { authBase = DEFAULT_AUTH_BASE }: { authBase?: string } = {},
): Promise<void> {
  await mockJson(page, 'GET', `**${authBase}/session`, () =>
    session ? { body: session } : { status: 401, body: problem(401, 'Unauthorized') },
  );
}

/**
 * Corta toda request a `/api/**` que no tenga mock (deny-by-default en tests aislados). Llamarlo ANTES de los mocks:
 * Playwright prueba las rutas en orden inverso al registro, así que los mocks registrados después ganan.
 */
export async function denyUnmockedApi(page: Page, pattern = '**/api/**'): Promise<string[]> {
  const blocked: string[] = [];
  await page.route(pattern, async (route) => {
    blocked.push(`${route.request().method()} ${new URL(route.request().url()).pathname}`);
    await route.fulfill({
      status: 501,
      contentType: 'application/problem+json',
      body: JSON.stringify(problem(501, 'Not Implemented', 'sin mock en el test')),
    });
  });
  return blocked;
}

/** Config runtime del shell (`window.__KNX_ENV__`) fijada antes de que cargue `config/env.js`. */
export async function setRuntimeEnv(page: Page, env: Record<string, unknown>): Promise<void> {
  await page.addInitScript((values) => {
    Object.defineProperty(globalThis, '__KNX_ENV__', {
      configurable: true,
      get: () => values,
      set: () => undefined,
    });
  }, env);
}
