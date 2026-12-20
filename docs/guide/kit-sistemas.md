# Kit para sistemas nuevos

Cómo levantar un sistema propio (ej. `acme`) sobre el ecosistema sin tocar su código base. Recorrido completo de punta a punta,
por horas: [Un sistema nuevo en un día](sistema-nuevo-en-un-dia.md).

## 1. Instanciar el template (`pnpm knx:new`)

```bash
pnpm knx:new --name acme --display "Acme Backoffice" --owner acme-org --scope @acme --dest ../acme \
  --modules shell,auth-bff,admin-bff,admin-web,content,content-web [--mode consume|fork] \
  [--registry npm.pkg.github.com] [--image-registry ghcr.io/acme-org] [--source <carpeta de los repos>] \
  [--tech-prefix acx] [--strict] [--force] [--no-git] [--dry-run]
```

- **consume** (default): copia y renombra los repos de aplicación. Siguen dependiendo de las librerías publicadas del
  upstream (`ui`, `auth-web`, `contracts`, `bff-kit` y las configs) por versión; Dependabot las actualiza. Las
  referencias a repos que no se copian (`platform`, `ui`, `auth-web`) pasan a `upstream-<x>` (clonarlos con ese nombre).
- **fork**: además copia y renombra `platform`, `ui` y `auth-web` para publicarlos bajo el scope nuevo.
- Se copia **sin historia git** (repo nuevo, ramas `master`/`qa`/`develop`, primer commit `chore: instancia desde …`), sin
  `.env`, artefactos, PDFs, `CHANGELOG` ni lockfile (`pnpm install` genera uno nuevo). Versión inicial `0.1.0`.
- Se renombran: repos y paquetes, imagen, k8s (namespaces, labels), nombres de DB, realm de dev, títulos y docs. En el shell
  se quitan los MFEs que no se eligieron (registry, `app.css`, `package.json`).
- Los prefijos técnicos (`knx_sid`, `__KNX_ENV__`, GUC `knx.*`, `data-knx-*`) se conservan; `--tech-prefix` los cambia y
  exige `--mode fork`.
- **Verificación final**: se busca el nombre y el owner originales en contenido y nombres de archivo; cualquier resto es un
  error con `archivo:línea` y no se escribe nada. En consume solo se permiten las dependencias declaradas del upstream
  (alias/paquetes de las librerías, identificadores exportados en código, `.npmrc`/`pnpm-workspace.yaml` y el bloque
  `upstream` de `platform.config.json`). `--strict` no permite nada.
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
`.env.template` y el ConfigMap de auth-bff, y en `docs/decisiones-instalacion.md`.

| Elección                       | Flags                                                                                           | Valores                                                                                                                  |
| ------------------------------ | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Identidad (multi)              | `--identity local,guardian`                                                                     | `local` (argon2id, parámetros en `identity.local.*`), `guardian`, `keycloak`, `auth0`, `entra`, `google`, `oidc`         |
| Fuente de permisos             | `--permissions-source`, `--permissions-format`                                                  | `local`, `token`, `endpoint`, `mixed`; formato `native`, `colon`, `dot`, `scope` (PermissionMapper)                      |
| BFF de negocio: `db` o `proxy` | `--bff crm-bff=proxy`, `--upstream-url crm-bff=<url>`, `--openapi crm-bff=<url>`                | `admin-bff` solo `db`; un `<id>-bff` nuevo en `--modules` nace como proxy                                                |
| M2M hacia el core              | `--m2m crm-bff=client-credentials`, `--actor-assertion crm-bff=on`, `--actor-alg crm-bff=EdDSA` | `client-credentials` (recomendado), `token-exchange`, `session-token`, `mtls`, `legacy-basic`; `EdDSA`, `ES256`, `HS256` |
| Auditoría                      | `--audit own,guardian`, `--audit-relay on\|off`                                                 | propia y/o guardian                                                                                                      |
| Notificaciones                 | `--notifications inbox,email,push` o `none`                                                     | `inbox`, `email`, `sms`, `push`, `fcm` (requiere `content`)                                                              |
| Despliegue                     | `--deploy k8s,allinone`                                                                         | `k8s`, `allinone` ([allinone.md](allinone.md))                                                                           |
| Observabilidad                 | `--otel on`                                                                                     | on/off: variables `OTEL_*` en los BFF ([observabilidad.md](observabilidad.md))                                           |
| Marca                          | `--brand-tokens tokens.json`, `--languages es,en`, `--default-language es`                      | genera `brand/brand.json` en el shell (ver `knx:brand`)                                                                  |
| Cualquier otra                 | `--set identity.local.lockoutMinutes=30`                                                        | ruta punteada de `choices`                                                                                               |

Se valida la combinación completa y falla sin escribir nada: p. ej. `--permissions-source token` con solo `local`, `session-token`
sin proveedor OIDC, `admin-bff` como proxy, `fcm` sin `push`, módulos no seleccionados. Las piezas que todavía no existen en el
upstream (hoy solo el preset guardian, si la copia de auth-bff de origen no lo trae) se pueden elegir con `--allow-pending`: quedan
registradas en `platform.config.json` (`pending`) y la validación avisa; sin el flag, la elección se rechaza con el nombre de la pieza que falta.

Cambiar después: `pnpm knx:config identity.providers local,guardian` (en el repo; `--dir`, `--dry-run`, `--allow-pending`) reescribe
config, `.env.template`, ConfigMap y documento de forma idempotente. Agregar un BFF proxy más: `pnpm knx:new --add-proxy-bff billing
--upstream https://billing.example.test --dest ../acme` (ver [bff-proxy.md](bff-proxy.md)).

## 3. Pantallas CRUD desde OpenAPI (`pnpm knx:crud`)

```bash
pnpm knx:crud --openapi https://core.example.test/openapi.json --module orders --resources orders,customers \
  --out ../acme-orders-web --proxy ../acme-orders-bff [--lang es,en] [--check]
```

Genera en `src/generated/` del MFE las pantallas de lista, detalle, alta/edición y borrado de cada recurso (con `@konnectere/ui`,
validación derivada del schema, permisos `<module>:<recurso>.read|create|update|delete`, i18n, rutas lazy, mocks MSW y tests) y,
con `--proxy`, las rutas del `proxy-routes.yaml` del BFF (permiso, tipo de cada path param, `bodyAllowlist`, scope sugerido).
Personalización en `<recurso>.overrides.tsx` (nunca se pisa); `--check` para CI. El `--openapi` de un BFF proxy en `knx:new`
deja impreso el comando a correr. Detalle: [crud.md](crud.md).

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
