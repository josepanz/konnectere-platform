# Cookies de sesión y CSRF

Cómo se nombran, emiten y validan las cookies del ecosistema, y qué tiene que adoptar cada repo. Fuente:
`packages/bff-kit/src/cookie-config.ts`, `csrf.guard.ts`, `proxy/handler.ts` y `packages/contracts/src/http.ts`.

## 1. Prefijo configurable (`COOKIE_PREFIX`)

| Variable        | Default | Efecto                                                                                               |
| --------------- | ------- | ---------------------------------------------------------------------------------------------------- |
| `COOKIE_PREFIX` | `knx`   | Nombres `<prefijo>_sid` (sesión, httpOnly) y `<prefijo>_csrf` (double submit, legible).              |
| `COOKIE_SECURE` | `true`  | Atributo `Secure`; con él (y sin dominio) las dos llevan `__Host-` (§2). `false` solo en http local. |
| `COOKIE_DOMAIN` | —       | Atributo `Domain` (compartir entre subdominios). Sin él, la cookie es del host exacto.               |

El prefijo se valida con `^[a-z][a-z0-9]{1,15}$` (falla al arrancar si no cumple). Una instancia en modo **consume** usa
`COOKIE_PREFIX=acme` y obtiene `acme_sid`/`acme_csrf` sin fork ni paquetes publicados bajo su scope. `knx:new` lo escribe en
cada BFF y en el shell (`--cookie-prefix`, default el nombre de la instancia si es válido) y `knx:config cookie.prefix <v>` lo
cambia (ver [kit-sistemas.md](kit-sistemas.md)). Las constantes `SESSION_COOKIE`/`CSRF_COOKIE` (`knx_sid`/`knx_csrf`) siguen
exportadas como valores por defecto.

Todos los repos de una instancia deben usar el mismo valor: auth-bff emite las cookies, los BFFs las leen y el shell publica el
prefijo para el cliente HTTP de los MFE. Cambiarlo cierra las sesiones abiertas.

### API de bff-kit

| Export                                                                 | Qué hace                                                                                                         |
| ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `cookieSettingsFromEnv(env)`                                           | `{ prefix, secure, domain? }` desde `COOKIE_PREFIX`/`COOKIE_SECURE`/`COOKIE_DOMAIN` (valida).                    |
| `cookieNames(settings)`                                                | `{ session, csrf }` para una configuración.                                                                      |
| `cookieNamesFromEnv(env)`                                              | Atajo de los dos anteriores.                                                                                     |
| `sessionCookieName(env)`, `csrfCookieName(env)`                        | Nombre de cada cookie según el entorno.                                                                          |
| `sessionCookieOptions(settings, maxAgeSeconds?)`                       | Opciones de `res.cookie` para la sesión: httpOnly, `SameSite=Lax`, `Path=/`, `Secure`, `Domain`.                 |
| `csrfCookieOptions(settings, maxAgeSeconds?)`                          | Opciones de la cookie CSRF: legible (no httpOnly), `SameSite=Lax`, `Path=/`, `Secure`, `Domain`.                 |
| `originPolicyFromEnv(env)`, `checkRequestOrigin(headers, policy, ctx)` | Política de origen (`ALLOWED_ORIGINS`, `APP_BASE_URL`, `CSRF_ALLOW_SAME_SITE`) y su validación.                  |
| `SessionModuleOptions.cookies`                                         | `CookieSettings` que usan `SessionGuard`, `CsrfGuard` y `ProxyModule`; `sessionOptionsFromEnv(env)` lo completa. |

`env` es siempre el entorno **aislado** que recibe el BFF (`createApp({ env })` en allinone) y no `process.env` directo: en
allinone `COOKIE_PREFIX`, `COOKIE_SECURE` y `COOKIE_DOMAIN` se comparten entre módulos (también en modo `strict`).

### Cliente web (contracts)

| Export              | Qué hace                                                                                                                  |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `cookiePrefix()`    | `window.__KNX_ENV__.COOKIE_PREFIX` si es válido; si no, `knx`.                                                            |
| `csrfCookieNames()` | Candidatos en orden: `__Host-<prefijo>_csrf` y `<prefijo>_csrf`.                                                          |
| `csrfCookieName()`  | El candidato presente en `document.cookie` (o `<prefijo>_csrf`).                                                          |
| `readCsrfToken()`   | Valor para `X-CSRF-Token`: primero `__Host-<prefijo>_csrf`, después `<prefijo>_csrf`. Default de `createFetchHttpClient`. |

## 2. CSRF: `__Host-` y validación de origen

### Cookies `__Host-`

Con `COOKIE_SECURE=true` (default) y sin `COOKIE_DOMAIN`, las cookies se llaman `__Host-<prefijo>_sid` y
`__Host-<prefijo>_csrf` y se emiten con `Secure`, `Path=/` y **sin** `Domain` (`sessionCookieOptions`, `csrfCookieOptions`): el
navegador no deja que un subdominio hermano las pise (cookie tossing). En la CSRF eso rompería el double-submit; en la sesión
permitiría fijar la sesión de la víctima en una cuenta del atacante (session fixation). En http local (`COOKIE_SECURE=false`) o
con `COOKIE_DOMAIN` los nombres no llevan el prefijo (`<prefijo>_sid`, `<prefijo>_csrf`). `SessionGuard`, `CsrfGuard` y
`ProxyModule` aceptan **solo** el nombre que corresponde a la configuración (nunca los dos: aceptar el nombre sin prefijo
anularía la protección).

La sesión queda con `SameSite=Lax` a propósito: con `Strict` el navegador no la manda en la navegación que vuelve del IdP ni en
un link desde otro sitio, y las mutaciones ya están cubiertas por el origen y el double-submit.

Al pasar de 1.15 a 1.16 la cookie de sesión cambia de nombre (`knx_sid` → `__Host-knx_sid` con la configuración por defecto):
las sesiones abiertas se cierran y auth-bff y todos los BFFs tienen que desplegarse con bff-kit 1.16 a la vez. El cliente web prueba `__Host-<prefijo>_csrf` y después
`<prefijo>_csrf`.

### Origen en métodos no seguros

`CsrfGuard` y `ProxyModule` validan el origen antes del double-submit (`checkRequestOrigin`):

| Request                                              | Resultado                                                                                                 |
| ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `Origin` del propio host (`Host`)                    | Pasa (shell e ingress en el mismo dominio, proxy de Vite con `changeOrigin: false`, allinone).            |
| `Origin` en la allowlist                             | Pasa. Allowlist: `ALLOWED_ORIGINS` (CSV) o, si falta, el origen de `APP_BASE_URL`/`PUBLIC_APP_URL`.       |
| Otro `Origin` (o `null`)                             | 403 `origin-not-allowed`.                                                                                 |
| Sin `Origin`, `Sec-Fetch-Site: same-origin` o `none` | Pasa.                                                                                                     |
| Sin `Origin`, `Sec-Fetch-Site: same-site`            | Pasa solo con `CSRF_ALLOW_SAME_SITE=true`; si no, 403 `same-site-not-allowed`.                            |
| Sin `Origin`, `Sec-Fetch-Site: cross-site`           | 403 `cross-site`.                                                                                         |
| Sin ninguno (curl, otro servicio)                    | Pasa si no trae cookie de sesión o la ruta es `@ServiceToService()`; si no, 403 `no-origin-with-session`. |

El rechazo es `403` problem+json (`ProblemDetailsFilter`). `CsrfGuard` emite el evento de auditoría `CSRF_REJECTED` (detalle
`reason` y `origin`) por el sink de `DataAuditModule`, o un warning de log si no hay sink; el proxy lo registra como
`PROXY_REQUEST_DENIED` con `reason: origin:<motivo>`. Las variables se leen con `originPolicyFromEnv(env)` (incluida en
`sessionOptionsFromEnv` como `SessionModuleOptions.origins`).

Scripts y pruebas que muten con una cookie de sesión tienen que mandar `Origin` (el del host al que llaman) o
`Sec-Fetch-Site: same-origin`, como hace un navegador.

## 3. Contrato entre repos

| Repo                         | Qué adopta                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| auth-bff (emite las cookies) | Leer `COOKIE_PREFIX` junto a `COOKIE_SECURE`/`COOKIE_DOMAIN` (`cookieSettingsFromEnv(env)`), nombrar las cookies con `cookieNames(settings)` y emitirlas/borrarlas con `sessionCookieOptions`/`csrfCookieOptions` en vez de `SESSION_COOKIE`/`CSRF_COOKIE` fijos. Leer `<prefijo>_sid` al refrescar/cerrar sesión. Con `COOKIE_SECURE=true` y sin `COOKIE_DOMAIN` el nombre CSRF pasa a ser `__Host-<prefijo>_csrf` (sin `Domain`): desplegar auth-bff y los BFFs con la misma versión de bff-kit. Pasar `cookies` y `origins` a `SessionModule.forRoot` (o usar `sessionOptionsFromEnv(env)`); `APP_BASE_URL` ya es la base de la allowlist de origen.                                            |
| shell                        | Publicar `COOKIE_PREFIX` en `config/env.js` (`window.__KNX_ENV__.COOKIE_PREFIX`): agregarlo a la lista de `docker/18-knx-config.envsh`, al ConfigMap y a `public/config/env.js` de desarrollo. `knx:new`/`knx:config` ya parchean los tres en una instancia.                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| MFE web                      | Usar `createFetchHttpClient` (ya lee el token con `readCsrfToken()`) o, si arman requests a mano, `readCsrfToken()` de `@konnectere/contracts` en vez de una regex sobre `knx_csrf`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| BFFs (db, content, proxy)    | Construir las opciones de sesión con `sessionOptionsFromEnv(env)` o agregar `cookies: cookieSettingsFromEnv(env)` y `origins: originPolicyFromEnv(env)` a su `SessionModule.forRoot(...)` (con el `env` aislado de `createApp`). Sin eso usan los defaults (`knx`, `Secure` → `__Host-knx_csrf`, solo el propio host como origen): en http local hace falta `COOKIE_SECURE=false`. Configurar `ALLOWED_ORIGINS` (o `APP_BASE_URL`) si el shell se sirve desde otro origen. Tests e2e que muten con sesión: mandar `Origin` o `Sec-Fetch-Site: same-origin`. Las subclases de `CsrfGuard` (p. ej. `CsrfGuardExceptInternal` de crm-bff) heredan la inyección; mejor migrar a `@ServiceToService()`. |
| e2e                          | `e2eCookieNames(prefix?, env?, baseURL?)` de e2e-kit (`__Host-` con `baseURL` https); `loginViaApi`/`seedSessionCookies` aceptan `cookiePrefix` (o `E2E_COOKIE_PREFIX`) y `loginViaApi` manda `Origin`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
