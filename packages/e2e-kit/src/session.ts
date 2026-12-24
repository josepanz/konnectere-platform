import { randomBytes } from 'node:crypto';
import { expect, type BrowserContext, type Page } from '@playwright/test';
import { LABELS } from './labels.js';

/** Cookies del ecosistema con el prefijo por defecto (las de bff-kit: `SESSION_COOKIE`, `CSRF_COOKIE`; header `X-CSRF-Token`). */
export const SESSION_COOKIE = 'knx_sid';
export const CSRF_COOKIE = 'knx_csrf';
const COOKIE_PREFIX_PATTERN = /^[a-z][a-z0-9]{1,15}$/;

/**
 * Nombres de las cookies de una instancia con `COOKIE_PREFIX` propio: `prefix` explícito, si no `E2E_COOKIE_PREFIX` o
 * `COOKIE_PREFIX` del entorno, si no `knx`. Con `baseURL` https las cookies son `__Host-<prefijo>_sid` y
 * `__Host-<prefijo>_csrf` (las que emite auth-bff con `COOKIE_SECURE=true` y sin `COOKIE_DOMAIN`).
 */
export function e2eCookieNames(
  prefix?: string,
  env: Record<string, string | undefined> = process.env,
  baseURL?: string,
): { session: string; csrf: string } {
  const value = prefix ?? env.E2E_COOKIE_PREFIX ?? env.COOKIE_PREFIX ?? 'knx';
  if (!COOKIE_PREFIX_PATTERN.test(value)) throw new Error(`prefijo de cookies inválido: ${value}`);
  const secure = baseURL?.startsWith('https:') === true;
  const host = secure ? '__Host-' : '';
  return { session: `${host}${value}_sid`, csrf: `${host}${value}_csrf` };
}
export const CSRF_HEADER = 'x-csrf-token';
export const DEFAULT_AUTH_BASE = '/api/auth/v1';
/** Clave de `sessionStorage` donde los mocks MSW del shell guardan la sesión. */
export const MOCK_SESSION_KEY = 'knx:mock:session';

/** Forma del contrato `Session` de `@konnectere/contracts` (sin depender del paquete). */
export interface SessionLike {
  userId: string;
  provider: string;
  authMethod: string;
  username: string;
  email?: string;
  displayName?: string;
  roles: string[];
  permissions: string[];
  expiresAt: number;
  [key: string]: unknown;
}

export interface Credentials {
  user?: string;
  password?: string;
}

/** Credenciales por defecto: `E2E_USER`/`E2E_PASSWORD` o `demo`/`demo` (las del modo MSW del shell). */
export function defaultCredentials(
  env: Record<string, string | undefined> = process.env,
): Required<Credentials> {
  return { user: env.E2E_USER ?? 'demo', password: env.E2E_PASSWORD ?? 'demo' };
}

/**
 * Mezcla credenciales ignorando valores `undefined` (p. ej. `process.env.E2E_LOCAL_USER` sin definir): un campo ausente no
 * pisa al anterior. Las fuentes se aplican en orden (la última gana).
 */
export function mergeCredentials(...sources: Array<Credentials | undefined>): Credentials {
  const out: Credentials = {};
  for (const source of sources) {
    if (source?.user !== undefined) out.user = source.user;
    if (source?.password !== undefined) out.password = source.password;
  }
  return out;
}

function resolveCredentials(credentials: Credentials): Required<Credentials> {
  return mergeCredentials(defaultCredentials(), credentials) as Required<Credentials>;
}

/** Sesión de prueba con defaults razonables; `permissions` por test. */
export function sessionFixture(overrides: Partial<SessionLike> = {}): SessionLike {
  return {
    userId: 'u-e2e',
    provider: 'local',
    authMethod: 'local',
    username: 'e2e',
    email: 'e2e@example.test',
    displayName: 'Usuario E2E',
    roles: [],
    permissions: [],
    expiresAt: Date.now() + 8 * 3_600_000,
    ...overrides,
  };
}

/** Inicia sesión con el formulario de credenciales de auth-web (la página debe estar en el login). */
export async function loginWithForm(page: Page, credentials: Credentials = {}): Promise<void> {
  const { user, password } = resolveCredentials(credentials);
  await page.getByLabel(LABELS.login.identifier).first().fill(user);
  await page.getByLabel(LABELS.login.password).first().fill(password);
  await page.getByRole('button', { name: LABELS.login.submit }).click();
}

export interface ApiLoginOptions extends Credentials {
  /** Proveedor local (`provider` del body); por defecto el primero local de auth-bff. */
  provider?: string;
  /** Base de auth-bff; por defecto `/api/auth/v1` (relativa a `baseURL`). */
  authBase?: string;
  /** URL absoluta del sitio (para la cookie CSRF); por defecto `baseURL` del contexto. */
  baseURL?: string;
  /** `COOKIE_PREFIX` de la instancia; por defecto el de `e2eCookieNames()`. */
  cookiePrefix?: string;
}

/**
 * Login local por API (sin pasar por la UI): `POST <authBase>/login/local` con el doble envío CSRF de bff-kit. Las cookies
 * de sesión quedan en el contexto del navegador. Sirve con auth-bff real (proveedor local) y con mocks que respondan igual.
 */
export async function loginViaApi(page: Page, options: ApiLoginOptions = {}): Promise<unknown> {
  const { user, password } = resolveCredentials(options);
  const base = options.baseURL ?? baseUrlOf(page);
  const csrf = randomBytes(16).toString('hex');
  await page.context().addCookies([
    {
      name: e2eCookieNames(options.cookiePrefix, process.env, base).csrf,
      value: csrf,
      url: base,
      sameSite: 'Strict',
    },
  ]);
  const res = await page.request.post(
    `${base}${options.authBase ?? DEFAULT_AUTH_BASE}/login/local`,
    {
      // Origin del sitio: bff-kit valida el origen de las mutaciones (APIRequestContext no lo manda solo).
      headers: { [CSRF_HEADER]: csrf, origin: new URL(base).origin },
      data: {
        identifier: user,
        password,
        ...(options.provider ? { provider: options.provider } : {}),
      },
    },
  );
  if (!res.ok()) throw new Error(`login por API falló: HTTP ${res.status()} ${await res.text()}`);
  return res.json();
}

/**
 * Siembra cookies de sesión ya conocidas (p. ej. una sesión creada por un endpoint de test de dev, o sesión falsa para un
 * entorno con route mocks). Nunca usar contra ambientes compartidos.
 */
export async function seedSessionCookies(
  context: BrowserContext,
  {
    baseURL,
    sid,
    csrf = randomBytes(16).toString('hex'),
    cookiePrefix,
  }: { baseURL: string; sid: string; csrf?: string; cookiePrefix?: string },
): Promise<{ sid: string; csrf: string }> {
  const names = e2eCookieNames(cookiePrefix, process.env, baseURL);
  await context.addCookies([
    { name: names.session, value: sid, url: baseURL, httpOnly: true, sameSite: 'Lax' },
    { name: names.csrf, value: csrf, url: baseURL, sameSite: 'Strict' },
  ]);
  return { sid, csrf };
}

/**
 * Sesión autenticada sin IdP en el modo MSW del shell: deja la sesión en `sessionStorage` antes de cargar la página
 * (los mocks la leen de ahí), con los permisos del test. `null` arranca sin sesión.
 */
export async function seedMockSession(
  page: Page,
  session: SessionLike | null,
  key: string = MOCK_SESSION_KEY,
): Promise<void> {
  await page.addInitScript(
    ([storageKey, value]) => {
      if (value === null) globalThis.sessionStorage.removeItem(storageKey);
      else globalThis.sessionStorage.setItem(storageKey, value);
    },
    [key, session === null ? null : JSON.stringify(session)] as const,
  );
}

/** Cierra el popup de anuncios al login si aparece (content-web); sin anuncios no hace nada. */
export async function dismissAnnouncements(page: Page, timeoutMs = 3_000): Promise<void> {
  const dialog = page.getByRole('dialog');
  try {
    await dialog.waitFor({ state: 'visible', timeout: timeoutMs });
  } catch {
    return;
  }
  while (await dialog.isVisible()) {
    await dialog.getByRole('button', { name: LABELS.announcementClose }).first().click();
    await dialog.waitFor({ state: 'hidden', timeout: 1_500 }).catch(() => undefined);
  }
}

export interface ExpectLoggedInOptions {
  /** `keep` deja abierto el popup de anuncios para que el test lo verifique. */
  announcements?: 'dismiss' | 'keep';
  /** Nombre accesible de la navegación (si un override lo cambió). */
  navigation?: string | RegExp;
}

/** La navegación principal del shell está visible (sesión iniciada). */
export async function expectLoggedIn(
  page: Page,
  options: ExpectLoggedInOptions = {},
): Promise<void> {
  const nav = page.getByRole('navigation', { name: options.navigation ?? LABELS.navigation });
  // Un popup de anuncio es modal y saca el resto de la página del árbol de accesibilidad: se acepta cualquiera.
  await expect(nav.or(page.getByRole('dialog'))).toBeVisible();
  if (options.announcements !== 'keep') await dismissAnnouncements(page);
  await expect(nav).toBeVisible();
}

/** Guarda la sesión del contexto (cookies + storage) para reutilizarla con `use: { storageState }`. */
export async function saveSession(page: Page, path: string): Promise<void> {
  await page.context().storageState({ path });
}

function baseUrlOf(page: Page): string {
  const url = page.url();
  if (url.startsWith('http')) return new URL(url).origin;
  throw new Error(
    'loginViaApi: sin baseURL (pasar `baseURL`, p. ej. el fixture `baseURL`, o navegar antes)',
  );
}
