# Kit de e2e (`@konnectere/e2e-kit`)

Fixtures y helpers de Playwright para el shell y los MFEs: login (formulario o API, sin IdP), sesión simulada con permisos
por test, page object del shell (navegación entre MFEs, menú de usuario, idioma, tema, paleta), mocks de API, diagnóstico
(errores de consola y 5xx) y accesibilidad básica (con axe opcional). Extraído de los helpers e2e del shell
(`e2e/helpers.ts`, `real.spec.ts`, `i18n-brand.spec.ts`, `federation.spec.ts`).

Fuente: `packages/e2e-kit/src/`. Plantillas para adoptar: `packages/e2e-kit/templates/` (se publican con el paquete).

## Instalar

```bash
pnpm add -D @konnectere/e2e-kit@npm:@josepanz/konnectere-e2e-kit@<versión> @playwright/test
pnpm add -D @axe-core/playwright   # opcional: expectA11y({ axe: true })
```

`@playwright/test` es peer (`^1.66`); `@axe-core/playwright` es peer opcional.

## Config (`playwright.config.ts`)

```ts
import { konnectereConfig } from '@konnectere/e2e-kit';

export default konnectereConfig({
  // Función: recibe { port, remotePort } ya resueltos (E2E_PORT / E2E_REMOTE_PORT incluidos).
  webServer: ({ port }) =>
    `pnpm exec vite build --outDir dist-e2e && pnpm exec vite preview --outDir dist-e2e --port ${port} --strictPort`,
  webServerEnv: { VITE_MOCKS: process.env.E2E_REAL === 'true' ? 'false' : 'true' },
});
```

Convenciones que aplica: `testDir: 'e2e'`, Chromium de escritorio, `locale: 'es-ES'`, trace/screenshot/video
`retain-on-failure`, en CI `retries: 1`, `forbidOnly` y reporter `github` + html. Specs con `@real` en el título corren solo con
`E2E_REAL=true` (puerto 5173) y el resto solo sin él (4173). `E2E_BASE_URL` apunta a un sitio ya levantado.
`blockServiceWorkers: true` cuando se usan route mocks en una app que registra MSW (Playwright no intercepta lo que atiende un
service worker). `extraWebServers` para remotes de Module Federation de prueba; `overrides` para el resto.

### Puertos (`E2E_PORT`, `E2E_REMOTE_PORT`)

| Puerto                  | Precedencia                                             |
| ----------------------- | ------------------------------------------------------- |
| Sitio bajo prueba       | `E2E_PORT` > opción `port` > 4173 (5173 con `E2E_REAL`) |
| Servidores extra/remote | `E2E_REMOTE_PORT` > opción `remotePort` > 4175          |

Un valor que no sea un entero 1-65535 falla al cargar la config. `webServer` y `extraWebServers` aceptan una función que recibe
`{ port, remotePort }` para armar el `--port` de cada comando con el mismo valor que usa `baseURL`; fuera de
`konnectereConfig` (p. ej. para calcular otra URL) `e2ePorts(options?, env?)` devuelve lo mismo.

```ts
export default konnectereConfig({
  webServer: ({ port }) => `pnpm exec vite preview --outDir dist-e2e --port ${port} --strictPort`,
  extraWebServers: ({ remotePort }) => [
    {
      command: `pnpm exec vite preview --config e2e/remote-fixture/vite.config.ts --port ${remotePort} --strictPort`,
      url: `http://localhost:${remotePort}/remoteEntry.js`,
    },
  ],
});
```

## Fixtures (`test`)

```ts
import { test, expect } from '@konnectere/e2e-kit';

test('alta de contacto', async ({ page, shell, login, problems }) => {
  await login(); // formulario de auth-web (o API, ver opciones)
  await shell.gotoModule('Contactos', /\/crm\/contacts$/, 'CRM');
  // ...
  expect(problems).toEqual([]); // errores de consola, pageerror y 5xx
});
```

| Fixture / opción     | Default                         | Qué hace                                                                                    |
| -------------------- | ------------------------------- | ------------------------------------------------------------------------------------------- |
| `shell`              | -                               | `ShellPage` (ver abajo).                                                                    |
| `login(creds?)`      | -                               | Inicia sesión y espera la navegación del shell.                                             |
| `loginMode`          | `form`                          | `form` (UI) o `api` (`POST /api/auth/v1/login/local` con doble envío CSRF).                 |
| `credentials`        | `E2E_USER`/`E2E_PASSWORD`, demo | Credenciales de `login()`.                                                                  |
| `sessionMock`        | `none`                          | Sesión simulada sin IdP: `msw` (sessionStorage que leen los mocks MSW del shell) o `route`. |
| `sessionPermissions` | `[]`                            | Permisos de la sesión simulada (permisos por test).                                         |
| `session`            | -                               | La sesión simulada sembrada (o `undefined`).                                                |
| `problems`           | -                               | Arreglo de problemas del test (se llena solo).                                              |
| `failOnProblems`     | `false`                         | `true`: el test falla si hubo problemas.                                                    |

```ts
test.describe('lector', () => {
  test.use({ sessionMock: 'msw', sessionPermissions: ['crm:contacts.read'] });
  test('no ve el alta', async ({ page }) => {
    /* ya hay sesión: sin login */
  });
});
```

## Helpers sueltos

- Sesión: `loginWithForm(page, creds)`, `loginViaApi(page, { user, password, provider, authBase, baseURL, cookiePrefix })`,
  `seedSessionCookies(context, { baseURL, sid, cookiePrefix })` (cookies `<prefijo>_sid`/`<prefijo>_csrf`, por defecto
  `knx_*`, p. ej. con una sesión de dev ya creada), `e2eCookieNames(prefix?)` (prefijo explícito, `E2E_COOKIE_PREFIX`,
  `COOKIE_PREFIX` o `knx`),
  `seedMockSession(page, session | null)`, `sessionFixture(overrides)`, `expectLoggedIn(page)`, `dismissAnnouncements(page)`,
  `saveSession(page, path)` (storageState para reutilizar el login en un `globalSetup`).
- Shell (`new ShellPage(page)`): `nav()`, `revealNavItem(item, group?)`, `openNavItem(item, group?)`,
  `gotoModule(item, url, group?)`, `openUserMenu(name?)`, `logout(name?)`, `setLanguage('English')`, `setTheme('dark')`,
  `runCommand('Inicio')`, `notifications()`.
  - `revealNavItem` **solo muestra** el ítem: si está dentro de un grupo plegado lo despliega y espera a que se vea, sin
    hacer click (la URL no cambia). Devuelve el locator para verificar textos o estado.
  - `openNavItem` **navega**: hace `revealNavItem` y después click en el ítem. `gotoModule` además espera la URL.
- Credenciales: `login()`, `loginWithForm` y `loginViaApi` ignoran los campos `undefined` (`mergeCredentials`), así
  `login({ user: process.env.E2E_LOCAL_USER })` sin esa variable cae a `E2E_USER`/`demo` en lugar de llenar el campo vacío.
  Los nombres accesibles (es/en) están en `LABELS`; si un override del operador cambia un texto, pasar el propio.
- Mocks: `mockJson(page, method, url, { status, body } | handler)`, `mockSession(page, session | null)`,
  `denyUnmockedApi(page)` (501 para todo `/api/**` sin mock; registrarlo ANTES que los mocks), `problem(status, title)`,
  `setRuntimeEnv(page, { APP_NAME, DEFAULT_LOCALE, ... })` (`window.__KNX_ENV__` antes de cargar `config/env.js`).
- Diagnóstico: `collectProblems(page, { ignore, minStatus })`.
- Accesibilidad: `expectA11y(page, { ignore, axe, exclude })` y `scanBasicA11y(page)`. Reglas básicas sin dependencias:
  `html-lang`, `document-title`, `single-main`, `image-alt`, `control-name`, `form-label`. Con `axe: true` además corre
  axe-core y falla con impacto `serious`/`critical`.

## Adoptarlo en el shell (sin tocar nada hoy)

El shell no cambia en esta tanda; para adoptarlo:

1. `pnpm add -D @konnectere/e2e-kit@npm:@josepanz/konnectere-e2e-kit@<versión>`.
2. `playwright.config.ts`: `konnectereConfig({ webServer: <comando actual>, webServerEnv: <env actual>, extraWebServers: <remote
fixture> })` (mantiene puertos 4173/5173, `@real` y `locale`). Pasar `webServer`/`extraWebServers` como funciones de
   `{ port, remotePort }` para que `E2E_PORT`/`E2E_REMOTE_PORT` funcionen.
3. Reemplazar `e2e/helpers.ts`:
   - `login` → `loginWithForm` (o el fixture `login`), `expectLoggedIn` y `dismissAnnouncements` → los del kit (mismo
     comportamiento, también reconocen los textos en inglés).
   - `collectProblems` de `real.spec.ts` → `collectProblems` del kit (ya ignora el 401 de `GET /session`).
   - `configure`/`configureRemotes` (`window.__KNX_ENV__` por init script) → `setRuntimeEnv`.
   - `openItem` de `i18n-brand.spec.ts` (solo desplegaba el grupo para ver el ítem, sin navegar) →
     `shell.revealNavItem(item, group)`; para navegar con el ítem, `shell.openNavItem(item, group)` o `shell.gotoModule`.
     `logout` → `shell.logout(name)`.
4. Importar `test`/`expect` de `@konnectere/e2e-kit` en los specs (o seguir con los de Playwright y usar solo los helpers).
5. CI: el job `e2e` del shell ya coincide con `templates/e2e-job.yml` (cache de navegadores, `--with-deps chromium`,
   artefacto del reporte).

Los MFEs (admin-web, crm-web, content-web y los generados por `knx:crud`) usan la misma config y `sessionMock` para
probar sus pantallas con distintos permisos sin IdP.

## Autoprueba del paquete

`pnpm --filter @josepanz/konnectere-e2e-kit test` corre los unitarios (páginas falsas, sin navegador).
`pnpm --filter @josepanz/konnectere-e2e-kit test:e2e` corre `e2e/kit.spec.ts` con Chromium real contra
`e2e/fixture-app` (una app mínima con los mismos roles y nombres accesibles que el shell y los endpoints de auth-bff):
login por formulario y por API, sesión simulada (msw y route), navegación, idioma, tema, paleta, logout, diagnóstico y a11y.
Requiere `pnpm exec playwright install chromium`; no forma parte de `pnpm verify`.

## Troubleshooting

| Síntoma                                                                               | Causa y solución                                                                                                                                                                                                                                                                                                                        |
| ------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `vite preview` falla con `EACCES: permission denied 0.0.0.0:4173` (o 4175) en Windows | WinNAT (Hyper-V/WSL/Docker Desktop) reserva rangos de puertos dinámicos (a menudo ~3835-4434). Ver los rangos con `netsh interface ipv4 show excludedportrange protocol=tcp` y elegir uno libre: `E2E_PORT=5300 E2E_REMOTE_PORT=5301 pnpm test:e2e` (la config debe pasar `webServer`/`extraWebServers` como funciones de los puertos). |
| `login({ user: process.env.X })` llena el usuario vacío                               | Versiones anteriores mezclaban `undefined` sobre los defaults; desde esta versión se ignoran (`mergeCredentials`). Actualizar el kit.                                                                                                                                                                                                   |
| `openNavItem` navega cuando solo se quería ver el ítem                                | Usar `revealNavItem`, que despliega el grupo sin hacer click en el ítem.                                                                                                                                                                                                                                                                |
| `Timed out waiting ... from config.webServer` con el puerto correcto                  | El comando no usa el mismo puerto que `baseURL` (string con `--port 4173` fijo y `E2E_PORT` distinto): pasar `webServer` como función.                                                                                                                                                                                                  |

## Limitaciones conocidas

- Los labels cubren los textos base es/en de `@konnectere/ui` y del shell; otros idiomas u overrides requieren pasar los
  nombres propios.
- `sessionMock: 'msw'` depende de que los mocks MSW del shell lean la sesión de `sessionStorage` (`knx:mock:session`); un
  MFE con otros mocks debe usar `route` o su propio seed.
- La "cookie sembrada vía endpoint de test" (sesión real sin IdP en dev) no existe todavía en auth-bff: `seedSessionCookies`
  queda listo para cuando exista; mientras tanto `loginViaApi` con el proveedor local cubre el caso.
- No hay job de CI en platform para `test:e2e` (necesita navegadores); se validó localmente.
