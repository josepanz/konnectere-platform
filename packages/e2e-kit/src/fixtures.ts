import { test as base, expect } from '@playwright/test';
import { collectProblems } from './diagnostics.js';
import { mockSession } from './mocks.js';
import {
  loginViaApi,
  loginWithForm,
  mergeCredentials,
  seedMockSession,
  sessionFixture,
  type Credentials,
  type SessionLike,
} from './session.js';
import { ShellPage } from './shell.js';

export interface KonnectereOptions {
  /** Credenciales para `login()`; default `E2E_USER`/`E2E_PASSWORD` o `demo`/`demo`. */
  credentials: Credentials;
  /** `form` (UI de auth-web) o `api` (`POST /login/local` con CSRF). */
  loginMode: 'form' | 'api';
  /** Permisos de la sesión simulada (`sessionMock` distinto de `none`). */
  sessionPermissions: string[];
  /**
   * Sesión simulada sin IdP, sembrada antes de cada test: `msw` (sessionStorage que leen los mocks MSW del shell),
   * `route` (`GET /session` con page.route) o `none` (default: sin sesión simulada).
   */
  sessionMock: 'none' | 'msw' | 'route';
  /** Falla el test si hubo errores de consola, excepciones o respuestas 5xx. */
  failOnProblems: boolean;
}

export interface KonnectereFixtures {
  shell: ShellPage;
  /** Errores de consola, `pageerror` y 5xx del test (se llenan solos). */
  problems: string[];
  /** Inicia sesión con `loginMode` y espera la navegación del shell. */
  login: (credentials?: Credentials) => Promise<void>;
  /** Sesión simulada sembrada (si `sessionMock` no es `none`). */
  session: SessionLike | undefined;
}

/**
 * `test` de Playwright con los fixtures del ecosistema:
 *
 *   import { test, expect } from '@konnectere/e2e-kit';
 *   test.use({ sessionMock: 'msw', sessionPermissions: ['crm:contacts.read'] });
 *   test('lista', async ({ page, shell }) => { await page.goto('/crm/contacts'); ... });
 */
export const test = base.extend<KonnectereFixtures & KonnectereOptions>({
  credentials: [{}, { option: true }],
  loginMode: ['form', { option: true }],
  sessionPermissions: [[], { option: true }],
  sessionMock: ['none', { option: true }],
  failOnProblems: [false, { option: true }],

  // auto: siembra la sesión aunque el test no pida el fixture `session`.
  session: [
    async ({ page, sessionPermissions, sessionMock }, use) => {
      if (sessionMock === 'none') {
        await use(undefined);
        return;
      }
      const session = sessionFixture({ permissions: sessionPermissions });
      if (sessionMock === 'route') await mockSession(page, session);
      else await seedMockSession(page, session);
      await use(session);
    },
    { auto: true },
  ],

  shell: async ({ page }, use) => {
    await use(new ShellPage(page));
  },

  problems: [
    async ({ page, failOnProblems }, use) => {
      const problems = collectProblems(page);
      await use(problems);
      if (failOnProblems) expect(problems, 'errores de consola / 5xx').toEqual([]);
    },
    { auto: true },
  ],

  login: async ({ page, shell, credentials, loginMode, baseURL }, use) => {
    await use(async (override) => {
      const creds = mergeCredentials(credentials, override);
      if (loginMode === 'api') {
        await loginViaApi(page, { ...creds, ...(baseURL ? { baseURL } : {}) });
        await page.goto('/');
      } else {
        if (!/\/auth\/login/.test(page.url())) await page.goto('/auth/login');
        await loginWithForm(page, creds);
      }
      await shell.expectLoggedIn();
    });
  },
});

export { expect };
