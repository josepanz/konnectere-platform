# Cookies de sesión y CSRF

Cómo se nombran, emiten y validan las cookies del ecosistema, y qué tiene que adoptar cada repo. Fuente:
`packages/bff-kit/src/cookie-config.ts`, `csrf.guard.ts`, `proxy/handler.ts` y `packages/contracts/src/http.ts`.

## 1. Prefijo configurable (`COOKIE_PREFIX`)

| Variable        | Default | Efecto                                                                                  |
| --------------- | ------- | --------------------------------------------------------------------------------------- |
| `COOKIE_PREFIX` | `knx`   | Nombres `<prefijo>_sid` (sesión, httpOnly) y `<prefijo>_csrf` (double submit, legible). |
| `COOKIE_SECURE` | `true`  | Atributo `Secure`. `false` solo en http local.                                          |
| `COOKIE_DOMAIN` | —       | Atributo `Domain` (compartir entre subdominios). Sin él, la cookie es del host exacto.  |

El prefijo se valida con `^[a-z][a-z0-9]{1,15}$` (falla al arrancar si no cumple). Una instancia en modo **consume** usa
`COOKIE_PREFIX=acme` y obtiene `acme_sid`/`acme_csrf` sin fork ni paquetes publicados bajo su scope. `knx:new` lo escribe en
cada BFF y en el shell (`--cookie-prefix`, default el nombre de la instancia si es válido) y `knx:config cookie.prefix <v>` lo
cambia (ver [kit-sistemas.md](kit-sistemas.md)). Las constantes `SESSION_COOKIE`/`CSRF_COOKIE` (`knx_sid`/`knx_csrf`) siguen
exportadas como valores por defecto.

Todos los repos de una instancia deben usar el mismo valor: auth-bff emite las cookies, los BFFs las leen y el shell publica el
prefijo para el cliente HTTP de los MFE. Cambiarlo cierra las sesiones abiertas.

### API de bff-kit

| Export                                           | Qué hace                                                                                                         |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| `cookieSettingsFromEnv(env)`                     | `{ prefix, secure, domain? }` desde `COOKIE_PREFIX`/`COOKIE_SECURE`/`COOKIE_DOMAIN` (valida).                    |
| `cookieNames(settings)`                          | `{ session, csrf }` para una configuración.                                                                      |
| `cookieNamesFromEnv(env)`                        | Atajo de los dos anteriores.                                                                                     |
| `sessionCookieName(env)`, `csrfCookieName(env)`  | Nombre de cada cookie según el entorno.                                                                          |
| `sessionCookieOptions(settings, maxAgeSeconds?)` | Opciones de `res.cookie` para la sesión: httpOnly, `SameSite=Lax`, `Path=/`, `Secure`, `Domain`.                 |
| `csrfCookieOptions(settings, maxAgeSeconds?)`    | Opciones de la cookie CSRF: legible (no httpOnly), `SameSite=Lax`, `Path=/`, `Secure`, `Domain`.                 |
| `SessionModuleOptions.cookies`                   | `CookieSettings` que usan `SessionGuard`, `CsrfGuard` y `ProxyModule`; `sessionOptionsFromEnv(env)` lo completa. |

`env` es siempre el entorno **aislado** que recibe el BFF (`createApp({ env })` en allinone) y no `process.env` directo: en
allinone `COOKIE_PREFIX`, `COOKIE_SECURE` y `COOKIE_DOMAIN` se comparten entre módulos (también en modo `strict`).

### Cliente web (contracts)

| Export              | Qué hace                                                                                                                  |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `cookiePrefix()`    | `window.__KNX_ENV__.COOKIE_PREFIX` si es válido; si no, `knx`.                                                            |
| `csrfCookieNames()` | Candidatos en orden: `__Host-<prefijo>_csrf` y `<prefijo>_csrf`.                                                          |
| `csrfCookieName()`  | El candidato presente en `document.cookie` (o `<prefijo>_csrf`).                                                          |
| `readCsrfToken()`   | Valor para `X-CSRF-Token`: primero `__Host-<prefijo>_csrf`, después `<prefijo>_csrf`. Default de `createFetchHttpClient`. |

## 2. Contrato entre repos

| Repo                         | Qué adopta                                                                                                                                                                                                                                                                                                                                                    |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| auth-bff (emite las cookies) | Leer `COOKIE_PREFIX` junto a `COOKIE_SECURE`/`COOKIE_DOMAIN` (`cookieSettingsFromEnv(env)`), nombrar las cookies con `cookieNames(settings)` y emitirlas/borrarlas con `sessionCookieOptions`/`csrfCookieOptions` en vez de `SESSION_COOKIE`/`CSRF_COOKIE` fijos. Leer `<prefijo>_sid` al refrescar/cerrar sesión. Pasar `cookies` a `SessionModule.forRoot`. |
| shell                        | Publicar `COOKIE_PREFIX` en `config/env.js` (`window.__KNX_ENV__.COOKIE_PREFIX`): agregarlo a la lista de `docker/18-knx-config.envsh`, al ConfigMap y a `public/config/env.js` de desarrollo. `knx:new`/`knx:config` ya parchean los tres en una instancia.                                                                                                  |
| MFE web                      | Usar `createFetchHttpClient` (ya lee el token con `readCsrfToken()`) o, si arman requests a mano, `readCsrfToken()` de `@konnectere/contracts` en vez de una regex sobre `knx_csrf`.                                                                                                                                                                          |
| BFFs (db, content, proxy)    | Construir las opciones de sesión con `sessionOptionsFromEnv(env)` o agregar `cookies: cookieSettingsFromEnv(env)` a su `SessionModule.forRoot(...)` (con el `env` aislado de `createApp`). Sin eso usan los defaults (`knx`).                                                                                                                                 |
| e2e                          | `e2eCookieNames(prefix?)` de e2e-kit; `loginViaApi`/`seedSessionCookies` aceptan `cookiePrefix` (o `E2E_COOKIE_PREFIX`).                                                                                                                                                                                                                                      |
