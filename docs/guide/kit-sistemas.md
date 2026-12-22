# Kit para sistemas nuevos

Cómo levantar un sistema propio (ej. `acme`) sobre el ecosistema sin tocar su código base. Recorrido completo de punta a punta,
por horas: [Un sistema nuevo en un día](sistema-nuevo-en-un-dia.md).

## 1. Instanciar el template (`pnpm knx:new`)

```bash
pnpm knx:new --name acme --display "Acme Backoffice" --owner acme-org --scope @acme --dest ../acme \
  --modules shell,auth-bff,admin-bff,admin-web,content,content-web [--mode consume|fork] \
  [--registry npm.pkg.github.com] [--image-registry ghcr.io/acme-org] [--source <carpeta de los repos>] \
  [--cookie-prefix acme] [--tech-prefix acx] [--strict] [--force] [--no-git] [--dry-run]
```

- **consume** (default): copia y renombra los repos de aplicación. Siguen dependiendo de las librerías publicadas del
  upstream (`ui`, `auth-web`, `contracts`, `bff-kit` y las configs) por versión; Dependabot las actualiza. Las
  referencias a repos que no se copian (`platform`, `ui`, `auth-web`) pasan a `upstream-<x>` (clonarlos con ese nombre).
- **fork**: además copia y renombra `platform`, `ui` y `auth-web` para publicarlos bajo el scope nuevo.
- Se copia **sin historia git** (repo nuevo, ramas `master`/`qa`/`develop`, primer commit `chore: instancia desde …`), sin
  `.env`, artefactos, PDFs, `CHANGELOG` ni lockfile (`pnpm install` genera uno nuevo). Versión inicial `0.1.0`.
- Se renombran: repos y paquetes, imagen, k8s (namespaces, labels), nombres de DB, realm de dev, títulos y docs. En el shell
  se quitan los MFEs que no se eligieron (registry, `app.css`, `package.json`).
- **Módulos nuevos** (sin repo de origen): un `<id>-bff` en `--modules` nace como BFF proxy (`templates/bff-proxy`) y un
  `<id>-web` como **MFE vacío** (`templates/mfe-web`: manifest con `generatedRoutes`/`generatedNavigation`/
  `GENERATED_PERMISSIONS`/`initGenerated`, Vite lib + remote, tsconfig, tests y el marcador `src/generated/index.ts`), listo
  para `knx:crud --out`. El shell de la instancia ya los conoce: entrada `'/api/<id>': target('DEV_PROXY_<ID>', <puerto>)` del
  proxy de Vite (el mismo `PORT` del `.env.template` del BFF, desde 3005), ruta `/api/<id>` del Ingress de ejemplo y registro
  build-time del MFE (`src/modules/registry.ts`, `@source` de `app.css` y la dependencia `@acme/<id>-web` →
  `npm:@acme/acme-<id>-web@0.1.0`; publicar el MFE antes del primer `pnpm install` del shell).
- **Cookies** (`<prefijo>_sid`, `<prefijo>_csrf`): se configuran con `COOKIE_PREFIX`, **también en consume** (no hace falta
  fork ni publicar paquetes propios). `--cookie-prefix` (default: el nombre de la instancia si cumple `^[a-z][a-z0-9]{1,15}$`,
  si no `knx`) lo escribe en el `.env.template`/ConfigMap de cada BFF (auth-bff, BFFs db, content, proxies) y en la config
  runtime del shell (`COOKIE_PREFIX` de `config/env.js`, que lee el cliente HTTP de los MFE). Se cambia después con
  `pnpm knx:config cookie.prefix <valor>` en cada repo. Ver [cookies-y-csrf.md](cookies-y-csrf.md).
- Los demás prefijos técnicos (`__KNX_ENV__`, GUC `knx.*`, `data-knx-*`) se conservan; `--tech-prefix` los cambia y exige
  `--mode fork`.
- **Verificación final**: se busca el nombre y el owner originales en contenido y nombres de archivo; cualquier resto es un
  error con `archivo:línea` y no se escribe nada. En consume solo se permiten las dependencias declaradas del upstream
  (alias/paquetes de las librerías, identificadores exportados en código, `.npmrc`/`pnpm-workspace.yaml` y el bloque
  `upstream` de `platform.config.json`). `--strict` no permite nada. Las rutas de insumos (`brand.tokens`,
  `bffs.<id>.openapi`) quedan fuera de la verificación (son datos del usuario) y se guardan **relativas al repo**.
- `--force` sobrescribe los archivos generados en un destino existente (idempotente). `--dry-run` calcula y verifica.

## Configuración de identidad (`platform.config.json`)

Cada repo instanciado lleva `platform.config.json` (o `konnectere.config.json`) en la raíz:

```json
{
  "name": "acme",
  "displayName": "Acme Backoffice",
  "scope": "@acme",
  "owner": "acme-org",
  "packagePrefix": "acme-",
  "aliasScope": "@acme",
  "registry": "npm.pkg.github.com",
  "imageRegistry": "ghcr.io/acme-org",
  "upstream": {
    "scope": "...",
    "owner": "...",
    "packagePrefix": "...",
    "aliasScope": "...",
    "version": "..."
  }
}
```

`mfe:add|remove|list|sync-channel`, `mfe-bump`, `mfe-notify`, `drift` y `channel-guard` leen este archivo en lugar de tener
el scope, el owner y el registry fijos; `sync-templates` renombra las plantillas con él. Sin archivo, los defaults son los del
ecosistema original. `pnpm mfe:add <id> --upstream` instala un MFE publicado por el upstream bajo el alias local.
`platform-verify.yml` solo se sincroniza en el ecosistema original.

## 1bis. Elecciones al instalar (wizard)

`pnpm knx:new` es un wizard: sin `--yes` pregunta (con los defaults recomendados); con `--yes` toma todo de flags (CI). Deja el
proyecto **ya configurado** y guarda las elecciones en `platform.config.json` (`choices`), en el bloque administrado de
`.env.template` y el ConfigMap de cada BFF (y la config runtime del shell), y en `docs/decisiones-instalacion.md`.

| Elección                       | Flags                                                                                           | Valores                                                                                                                  |
| ------------------------------ | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Identidad (multi)              | `--identity local,guardian`                                                                     | `local` (argon2id, parámetros en `identity.local.*`), `guardian`, `keycloak`, `auth0`, `entra`, `google`, `oidc`         |
| Fuente de permisos             | `--permissions-source`, `--permissions-format`, `--permissions-module`                          | `local`, `token`, `endpoint`, `mixed`; formato `native`, `colon`, `dot`, `scope` (PermissionMapper) y su `module`        |
| BFF de negocio: `db` o `proxy` | `--bff crm-bff=proxy`, `--upstream-url crm-bff=<url>`, `--openapi crm-bff=<url>`                | `admin-bff` solo `db`; un `<id>-bff` nuevo en `--modules` nace como proxy y un `<id>-web` nuevo como MFE vacío           |
| M2M hacia el core              | `--m2m crm-bff=client-credentials`, `--actor-assertion crm-bff=on`, `--actor-alg crm-bff=EdDSA` | `client-credentials` (recomendado), `token-exchange`, `session-token`, `mtls`, `legacy-basic`; `EdDSA`, `ES256`, `HS256` |
| Auditoría                      | `--audit own,guardian`, `--audit-relay on\|off`                                                 | propia y/o guardian                                                                                                      |
| Notificaciones                 | `--notifications inbox,email,push` o `none`                                                     | `inbox`, `email`, `sms`, `push`, `fcm` (requiere `content`)                                                              |
| Despliegue                     | `--deploy k8s,allinone`                                                                         | `k8s`, `allinone` ([allinone.md](allinone.md))                                                                           |
| Observabilidad                 | `--otel on`                                                                                     | on/off: variables `OTEL_*` en los BFF ([observabilidad.md](observabilidad.md))                                           |
| Marca                          | `--brand-tokens tokens.json`, `--languages es,en`, `--default-language es`                      | genera `brand/brand.json` en el shell (ver `knx:brand`)                                                                  |
| Prefijo de cookies             | `--cookie-prefix acme`                                                                          | `COOKIE_PREFIX` en BFFs y shell (`cookie.prefix`); default el nombre si es válido, si no `knx`                           |
| Cualquier otra                 | `--set identity.local.lockoutMinutes=30`                                                        | ruta punteada de `choices`                                                                                               |

**`PERMISSIONS_MAP`**: con fuente `token`/`mixed` siempre y con `endpoint` (guardian) cuando el formato no es `native`; los
formatos `colon`, `dot` y `scope` llevan `module` (`{"format":"colon","module":"orders"}`). El módulo se pregunta en el wizard o
va por `--permissions-module`; por defecto es el id del único BFF proxy (las pantallas de `knx:crud --module <id>` piden
`<id>:<recurso>.<accion>`) o, si no hay uno solo, el nombre de la instancia. Sin módulo válido la elección se rechaza.

Se valida la combinación completa y falla sin escribir nada: p. ej. `--permissions-source token` con solo `local`, `session-token`
sin proveedor OIDC, `admin-bff` como proxy, `fcm` sin `push`, módulos no seleccionados. Las piezas que todavía no existen en el
upstream (hoy solo el preset guardian, si la copia de auth-bff de origen no lo trae) se pueden elegir con `--allow-pending`: quedan
registradas en `platform.config.json` (`pending`) y la validación avisa; sin el flag, la elección se rechaza con el nombre de la pieza que falta.

El `.env.template` de cada repo conserva sus variables base (`DATABASE_URL`, `REDIS_URL`, `SESSION_*`, `PUBLIC_API_URL`...): las
elecciones van en el bloque administrado `# knx:config:start … # knx:config:end`, y las variables base que el bloque redefine
quedan comentadas fuera de él (`# (definida en el bloque knx:config) AUTH_PROVIDERS=...`), sin duplicados.

Cambiar después: `pnpm knx:config identity.providers local,guardian` (en el repo; `--dir`, `--dry-run`, `--allow-pending`) reescribe
config, `.env.template`, ConfigMap y documento de forma idempotente (`pnpm knx:config cookie.prefix acme` reescribe
`COOKIE_PREFIX` del repo: correrlo en cada repo de la instancia, shell incluido, porque auth-bff y los BFFs deben coincidir). Cuenta como disponible lo que la instancia ya tiene instalado
(lo elegido que `pending` no lista, el preset guardian del `<name>-auth-bff` hermano, los repos de origen junto a platform), así
que `--allow-pending` solo hace falta para piezas que de verdad faltan. Las rutas de insumos que el comando no cambia no se
revalidan; una nueva (`pnpm knx:config brand.tokens ../insumos/tokens.json`) se resuelve desde el directorio actual o el repo y se
guarda relativa al repo.

Agregar módulos a una instancia existente (misma identidad y elecciones, y el shell actualizado; commitear el shell después):

```bash
pnpm knx:new --add-proxy-bff billing --upstream https://billing.example.test --dest ../acme   # acme-billing-bff (ver bff-proxy.md)
pnpm knx:new --add-web billing --dest ../acme                                                # acme-billing-web vacío
```

Para un repo web propio también: `node scripts/sync-templates.mjs <repo> --kind web --mfe --scaffold --module <id>` (el esqueleto es
create-only: no pisa lo existente).

## 3. Pantallas CRUD desde OpenAPI (`pnpm knx:crud`)

```bash
pnpm knx:crud --openapi https://core.example.test/openapi.json --module orders --resources orders,customers \
  --out ../acme-orders-web --proxy ../acme-orders-bff [--lang es,en] [--check]
```

Genera en `src/generated/` del MFE las pantallas de lista, detalle, alta/edición y borrado de cada recurso (con `@konnectere/ui`,
validación derivada del schema, permisos `<module>:<recurso>.read|create|update|delete`, i18n, rutas lazy, mocks MSW y tests) y,
con `--proxy`, las rutas del `proxy-routes.yaml` del BFF (permiso, tipo de cada path param, `bodyAllowlist`, scope sugerido).
Personalización en `<recurso>.overrides.tsx` (nunca se pisa); `--check` para CI. El `--openapi` de un BFF proxy en `knx:new`
deja impreso el comando a correr (con las rutas reales de `<id>-web` y `<id>-bff`). `--proxy` reemplaza las rutas de ejemplo de
la plantilla (bloque `# knx:example:begin … end`) por el bloque generado; lo escrito a mano fuera de ambos bloques gana.
Detalle: [crud.md](crud.md).

## 4. Tokens de marca (`pnpm knx:brand import`)

```bash
pnpm knx:brand import tokens.json --id acme --name "Acme" --out brand.json [--format w3c|style-dictionary|tokens-studio] \
  [--map mapping.json] [--report report.json] [--fill-foreground] [--strict]
```

Entradas: W3C Design Tokens (`$value`/`$type`, alias `{a.b}`, colores/dimensiones/sombras compuestas), Style Dictionary (`value`,
referencias `{a.b.value}`) y Tokens Studio (conjuntos `light`/`dark`/`global`, `$metadata`). Detección automática. La salida es un
`brand.json` válido para `brandFromConfig` (light/dark, fuentes, radio, sombras, layout; las mismas reglas de seguridad). Imprime:
tokens mapeados, **no mapeados con sugerencia** (`--map` fuerza destinos: `{"color.brand.500": "primary", "color.x": "dark.accent"}`),
y advertencias de **contraste AA** (primario/fondo y sus pares; `--strict` las vuelve error; `--fill-foreground` completa el texto
faltante con blanco o negro). El modo se infiere de la ruta (`dark`) o del conjunto de Tokens Studio.

## Permisos de otros sistemas (`PermissionMapper`)

`@konnectere/contracts` exporta `createPermissionMapper({ format, module, rules, roles })` y `parsePermissionMapConfig`; bff-kit
agrega `permissionMapperFromEnv()` (variable `PERMISSIONS_MAP`: JSON o ruta de archivo). Formatos entrantes: `native`
(`<mod>:<res>.<acc>`), `colon` (`audit:read`), `dot` (`audit.read`) y `scope` (OAuth `res.act`/`res:act`), con `module` como prefijo.
Reglas explícitas (`from` texto o `/regex/flags`, `to` con `$1`, primera que coincide) y `roles` (rol → permisos nativos).
`platform:admin` pasa siempre; lo que no se traduce a un permiso válido nunca se otorga (`mapWithReport` lo lista en `unmapped`).
auth-bff lo usa al construir los permisos de la sesión: `permissionMapperFromEnv()?.map(claims, roles) ?? claims`.

## 6. guardian como IdP

Preset `AUTH_<ID>_PRESET=guardian` de auth-bff (`--identity local,guardian`): completa scopes, `CLAIM_USERNAME=email`, permisos
desde `<issuer>/v1/me` (`PERMISSIONS_SOURCE=endpoint`), PKCE S256 y logout RP-initiated; solo pide issuer, client id y secret.
Con permisos `recurso:accion` en guardian, elegir `--permissions-format colon` (y su módulo): `PERMISSIONS_MAP` los traduce.

**Desarrollo local** con el perfil `guardian` del compose (imagen `standalone` de [guardian](https://github.com/josepanz/guardian)
con su propio Postgres, en `http://localhost:8090`). La imagen **no es pública**: construirla desde el repo de guardian
(`docker compose --profile standalone build` deja `guardian-standalone:local`) o apuntar `GUARDIAN_IMAGE` a un registro con acceso.

```bash
# compose/.env: GUARDIAN_SEED_ON_START=true, GUARDIAN_SEED_ADMIN_EMAIL=admin@acme.example, GUARDIAN_SEED_ADMIN_PASSWORD=<12+>
docker compose -f compose/docker-compose.yml --profile infra --profile guardian up -d
# primer arranque: migra y siembra el tenant `platform` y el primer admin; después GUARDIAN_SEED_ON_START=false
```

**Registrar el cliente de auth-bff** en guardian (consola en `http://localhost:8090`, o la API de administración
`POST /v1/admin/tenants/<tenant>/clients`, permiso `clients:create`, con step-up): cliente **confidencial** con
`authorization_code` + `refresh_token`, scopes `openid profile email` y `redirectUris` exacto
`<PUBLIC_API_URL>/api/auth/v1/callback/guardian` (en dev, detrás del proxy de Vite del shell:
`http://localhost:5173/api/auth/v1/callback/guardian`). El `clientId` (`cl_...`) y el secreto (se muestra una sola vez) van a
`AUTH_GUARDIAN_CLIENT_ID` y al Secret `AUTH_GUARDIAN_CLIENT_SECRET`; `AUTH_GUARDIAN_ISSUER=http://localhost:8090` (en dev,
`AUTH_GUARDIAN_ALLOW_INSECURE=true`). Detalle y ejemplo de la API: `configuracion.md` §11 de auth-bff. Fuera de dev, apuntar el
issuer a la instancia de guardian de la organización.
