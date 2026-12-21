# Un sistema nuevo en un día (`acme`)

Recorrido completo, por etapas, para levantar el backoffice de una organización ficticia `acme` sobre el ecosistema sin tocar
su código base: instanciar con el wizard, conectar una API existente (el "core" de pedidos de `acme`) con un BFF proxy, generar
las pantallas CRUD desde su OpenAPI, aplicar la marca, iniciar sesión con [guardian](https://github.com/josepanz/guardian) (o
Keycloak/OIDC), auditar y notificar, probar con e2e, publicar y desplegar (k8s normal o `allinone` en free tier).

Cada paso resume y enlaza la guía detallada; los comandos y flags se verificaron contra `scripts/` (`instantiate.mjs`,
`lib/instantiate-args.mjs`, `lib/wizard.mjs`, `knx-config.mjs`, `knx-brand.mjs`, `crud.mjs`, `sync-templates.mjs`). Lo que el
kit todavía no resuelve solo está en [Limitaciones conocidas](#limitaciones-conocidas).

| Hora        | Etapa                                                                           | Resultado                                                   | Guía detallada                                                                        |
| ----------- | ------------------------------------------------------------------------------- | ----------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| 0:00 - 0:30 | [0. Insumos](#0-insumos-y-preparación-000---030)                                | platform clonado, insumos juntos                            | [implementacion-paquetes.md](implementacion-paquetes.md)                              |
| 0:30 - 1:30 | [1. Instanciar con el wizard](#1-instanciar-con-el-wizard-030---130)            | repos `acme-*` ya configurados con las decisiones           | [kit-sistemas.md](kit-sistemas.md)                                                    |
| 1:30 - 2:00 | [2. Marca e idiomas](#2-marca-e-idiomas-130---200)                              | `brand.json` validado (contraste AA)                        | [kit-sistemas.md §4](kit-sistemas.md#4-tokens-de-marca-pnpm-knxbrand-import)          |
| 2:00 - 3:00 | [3. Login y permisos](#3-login-y-permisos-200---300)                            | login con guardian + local, permisos traducidos             | `configuracion.md` de auth-bff §6, §11                                                |
| 3:00 - 4:00 | [4. Conectar la API](#4-conectar-la-api-el-bff-proxy-300---400)                 | `acme-orders-bff` hablando con el core por M2M              | [bff-proxy.md](bff-proxy.md)                                                          |
| 4:00 - 5:00 | [5. Pantallas CRUD](#5-pantallas-crud-desde-el-openapi-400---500)               | MFE `acme-orders-web` con lista/detalle/alta/edición/baja   | [crud.md](crud.md)                                                                    |
| 5:00 - 5:30 | [6. Integrar el core](#6-integrar-el-core-con-el-verificador-m2m-500---530)     | el core verifica cliente + actor firmado y reautoriza       | [bff-proxy.md §6](bff-proxy.md#6-verificador-para-el-core-cualquier-express-o-nestjs) |
| 5:30 - 6:30 | [7. Levantar local](#7-levantar-local-530---630)                                | todo corriendo en la máquina (compose + BFFs + shell)       | [guía de implementación](../guia/guia-implementacion.md)                              |
| 6:30 - 7:00 | [8. Todo en un proceso](#8-todo-en-un-proceso-allinone-630---700)               | un solo proceso y puerto para free tier                     | [allinone.md](allinone.md)                                                            |
| 7:00 - 7:30 | [9. e2e](#9-e2e-con-e2e-kit-700---730)                                          | specs de Playwright con sesión simulada y permisos por test | [e2e-kit.md](e2e-kit.md)                                                              |
| 7:30 - 8:00 | [10. CI y release](#10-ci-y-release-730---800)                                  | repos remotos, CI, seguridad, primer release                | [implementacion-scripts.md](implementacion-scripts.md)                                |
| después     | [11. Cambiar decisiones](#11-cambiar-decisiones-después-knxconfig)              | `knx:config`, `--add-proxy-bff`                             | [kit-sistemas.md](kit-sistemas.md)                                                    |
| cierre      | [12. Checklist de seguridad](#12-checklist-final-de-seguridad-owasp-api-top-10) | OWASP API Top 10 revisado                                   | [bff-proxy.md §7](bff-proxy.md#7-checklist-owasp-api-top-10-cubierto-por-tests)       |

---

## 0. Insumos y preparación (0:00 - 0:30)

Herramientas: Node 24 (`.nvmrc`), pnpm 12.29.0 (`corepack enable`), `gh` autenticado con `read:packages`, Docker (solo para la
etapa 7) y `openssl` (clave de la aserción del actor).

```bash
mkdir ecosistema && cd ecosistema
# knx:new copia los repos de aplicación desde la carpeta padre de platform (o --source <carpeta>)
for r in platform shell auth-bff admin-bff admin-web content content-web; do gh repo clone josepanz/konnectere-$r; done
cd konnectere-platform
env "npm_config_//npm.pkg.github.com/:_authToken=$(gh auth token)" pnpm install
```

Juntar antes de empezar (en una carpeta propia, p. ej. `../acme-insumos/`):

| Insumo                                                                                           | Ejemplo                                  | Se usa en       |
| ------------------------------------------------------------------------------------------------ | ---------------------------------------- | --------------- |
| Tokens de diseño (W3C, Style Dictionary o Tokens Studio)                                         | `tokens.json`                            | etapas 1 y 2    |
| URL del core y de su OpenAPI 3.0/3.1                                                             | `https://core.acme.example/openapi.json` | etapas 1, 4 y 5 |
| Issuer de guardian y un cliente OAuth                                                            | `https://id.acme.example`, `cl_...`      | etapas 1 y 3    |
| Cliente M2M del proxy en el IdP del core (client credentials, scopes `orders:read orders:write`) | `acme-orders-bff`                        | etapa 4         |

> Los insumos pueden estar en cualquier carpeta (también dentro de la de platform): `knx:new` guarda sus rutas en
> `platform.config.json` **relativas a cada repo** y la verificación de restos no las cuenta. Con URLs no cambia nada.

## 1. Instanciar con el wizard (0:30 - 1:30)

`pnpm knx:new` sin `--yes` pregunta todo con defaults recomendados (y no repite lo que ya vino por flag). Las preguntas, en el
orden de `scripts/lib/wizard.mjs`, con las respuestas de `acme`:

```text
Nombre del sistema (ej. acme): acme
Nombre para mostrar [Acme]: Acme Backoffice
Owner en GitHub (usuario u organización): acme-org
Scope npm [@acme]:
Carpeta destino [../acme]:
Modo (consume = usa las librerías del upstream; fork = copia también las librerías) [consume]:
Módulos (separados por coma) [shell,auth-bff,admin-bff,admin-web,content,content-web]: shell,auth-bff,admin-bff,admin-web,content,content-web,orders-bff
Identidad: proveedores (local|guardian|keycloak|auth0|entra|google|oidc), separados por coma [local]: local,guardian
Fuente de permisos (local|token|endpoint|mixed) [token]: endpoint
Formato de permisos del IdP (native|colon|dot|scope) [colon]:
Módulo de los permisos traducidos (<modulo>:<recurso>.<accion>; el --module de knx:crud) [orders]:
admin-bff: db (Prisma propio) o proxy (a una API existente) [db]:
orders-bff: URL del upstream (vacío = configurar después) []: https://core.acme.example
orders-bff: URL o archivo del OpenAPI para generar pantallas con knx:crud (vacío = ninguno) []: https://core.acme.example/openapi.json
orders-bff: modo M2M (client-credentials|token-exchange|session-token|mtls|legacy-basic) [client-credentials]:
orders-bff: algoritmo de la aserción firmada del actor (EdDSA|ES256|HS256) [EdDSA]:
orders-bff: crear el MFE orders-web vacío (listo para knx:crud) (s/n) [s]:
Auditoría (own, guardian o own,guardian) [own]: own,guardian
Notificaciones: canales (inbox|email|sms|push|fcm) o none [inbox,email]:
Despliegue (k8s|allinone), separados por coma [k8s]: k8s,allinone
OpenTelemetry (s/n) [n]: s
Ruta al tokens.json de marca (vacío = marca por defecto) []: ../acme-insumos/tokens.json
Idiomas (es|en|pt) [es,en]:
Idioma por defecto [es]:
Prefijo de cookies (COOKIE_PREFIX: <prefijo>_sid, <prefijo>_csrf) [acme]:
```

El mismo resultado sin preguntas (CI, o para repetirlo): `--yes` + flags.

```bash
pnpm knx:new --yes --name acme --display "Acme Backoffice" --owner acme-org --scope @acme --dest ../acme \
  --modules shell,auth-bff,admin-bff,admin-web,content,content-web,orders-bff,orders-web \
  --identity local,guardian --permissions-source endpoint --permissions-format colon --permissions-module orders \
  --set identity.oidc.guardian.issuer=https://id.acme.example --set identity.oidc.guardian.clientId=cl_EXAMPLE \
  --upstream-url orders-bff=https://core.acme.example --openapi orders-bff=https://core.acme.example/openapi.json \
  --m2m orders-bff=client-credentials --actor-alg orders-bff=EdDSA \
  --audit own,guardian --audit-relay on --notifications inbox,email \
  --deploy k8s,allinone --otel on \
  --brand-tokens ../acme-insumos/tokens.json --languages es,en --default-language es --cookie-prefix acme
```

Salida (abreviada):

```text
acme-shell: 206 archivo(s) -> ../acme/acme-shell
acme-auth-bff: 203 archivo(s) -> ../acme/acme-auth-bff
...
acme-orders-bff: 78 archivo(s) -> ../acme/acme-orders-bff
acme-orders-web: 91 archivo(s) -> ../acme/acme-orders-web
verificación de restos: OK (consume).
Elecciones guardadas en platform.config.json (cambiarlas: pnpm knx:config <clave> <valor>); detalle en docs/decisiones-instalacion.md.
Siguiente paso en cada repo: pnpm install (se genera un lockfile nuevo) y crear el repositorio remoto.
Pantallas CRUD de orders-bff: pnpm knx:crud --openapi https://core.acme.example/openapi.json --module orders --resources all --out ../acme/acme-orders-web --proxy ../acme/acme-orders-bff (docs/guide/crud.md)
```

### Qué se decidió y por qué

| Decisión           | Elección de `acme`                                                 | Alternativas y cuándo                                                                                                                                                                                      |
| ------------------ | ------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Modo               | `consume`                                                          | `fork` si se van a mantener copias propias de `ui`/`auth-web`/`platform` (necesario para `--tech-prefix`).                                                                                                 |
| Identidad          | `local,guardian`                                                   | `keycloak`, `auth0`, `entra`, `google` (presets OIDC) u `oidc` genérico. `local` queda como acceso de emergencia (argon2id, lockout; parámetros con `--set identity.local.<clave>=<valor>`).               |
| Fuente de permisos | `endpoint`, formato `colon`, módulo `orders`                       | guardian no pone los permisos en el token: el preset los lee de `/v1/me` y `PERMISSIONS_MAP` traduce `orders:read` a `orders:orders.read`. `token` (claims del IdP), `local` (base de auth-bff) o `mixed`. |
| BFF de negocio     | `orders-bff` **proxy** (nuevo `<id>-bff`) + MFE `orders-web` vacío | `db` (Prisma propio) para datos que el sistema administra él mismo. `admin-bff` es siempre `db`. Conviven: se elige por BFF.                                                                               |
| M2M proxy → core   | `client-credentials` + aserción **EdDSA**                          | `token-exchange`/`session-token` si el core valida tokens del mismo IdP (sin aserción: el token ya es del usuario), `mtls`, `legacy-basic` solo compatibilidad (advertencia).                              |
| Auditoría          | propia + guardian como fuente, relay on                            | Solo `own` si no hay guardian.                                                                                                                                                                             |
| Notificaciones     | `content` con `inbox,email`                                        | `sms`, `push` (VAPID), `fcm` (requiere `push`), o `none` sin `content`.                                                                                                                                    |
| Despliegue         | `k8s,allinone`                                                     | Solo uno de los dos.                                                                                                                                                                                       |
| Observabilidad     | OTel on                                                            | Off: sin variables `OTEL_*` ni paquetes de OpenTelemetry.                                                                                                                                                  |
| Marca e idiomas    | `tokens.json`, `es,en`, default `es`                               | Marca por defecto; `pt` también disponible.                                                                                                                                                                |
| Cookies            | `COOKIE_PREFIX=acme` (`acme_sid`, `acme_csrf`)                     | Se configuran con `COOKIE_PREFIX` en modo consume, sin fork ni paquetes propios; `knx` si el nombre no es un prefijo válido. Cambiar: `pnpm knx:config cookie.prefix <v>` en cada repo.                    |

La validación corre antes de escribir nada: p. ej. `--permissions-source token` con solo `local`, `session-token` sin un
proveedor OIDC, `admin-bff` como proxy o `fcm` sin `push` fallan con el motivo. Con `--dry-run` se calcula y verifica sin escribir.

### Qué quedó escrito

```text
../acme/
  acme-shell/  acme-auth-bff/  acme-admin-bff/  acme-admin-web/  acme-content/  acme-content-web/  acme-orders-bff/  acme-orders-web/
```

- Cada repo: git nuevo (ramas `master`/`qa`/`develop`, commit `chore: instancia desde ...`), versión `0.1.0`, sin `.env`,
  lockfile ni CHANGELOG, `platform.config.json` (identidad + `choices`) y `docs/decisiones-instalacion.md`.
- `acme-auth-bff/.env.template`: el del repo (`DATABASE_URL` a `acme_auth`, `REDIS_URL`, `SESSION_*`, `PUBLIC_API_URL`...) más el
  bloque administrado `# knx:config:start ... # knx:config:end` con `AUTH_PROVIDERS=local,guardian`, `AUTH_GUARDIAN_PRESET=guardian`,
  issuer, client id, parámetros de `local`, `PERMISSIONS_MAP={"format":"colon","module":"orders"}` y `OTEL_*`; las variables base
  que el bloque redefine quedan comentadas (`# (definida en el bloque knx:config) ...`). El secreto `AUTH_GUARDIAN_CLIENT_SECRET`
  queda vacío (va al Secret). El ConfigMap lleva lo mismo salvo `PERMISSIONS_MAP` y los secretos.
- `acme-orders-bff/` desde la plantilla `bff-proxy` (Nest + bff-kit, sin Prisma): `proxy-routes.yaml` con rutas de **ejemplo**
  dentro del bloque `# knx:example:begin … end` (las reemplaza `knx:crud --proxy`), `.env.template` con `PORT=3005`,
  `SESSION_STRATEGY`, `REDIS_URL`, `PROXY_ROUTES_FILE` y el bloque con `PROXY_UPSTREAM_URL`, `PROXY_AUTH_MODE=client-credentials`,
  `M2M_*`, `PROXY_ACTOR_ASSERTION_ALG=EdDSA`, `OTEL_*` y los secretos `M2M_CLIENT_SECRET`, `PROXY_ACTOR_ASSERTION_PRIVATE_KEY`.
- `COOKIE_PREFIX=acme` en el bloque administrado de **todos** los BFFs (auth-bff, admin-bff, content, orders-bff) y en sus
  ConfigMaps, y en el shell (`public/config/env.js`, ConfigMap y el script del contenedor que genera `config/env.js`): las
  cookies son `acme_sid`/`acme_csrf` sin fork ni paquetes propios.
- `acme-orders-web/` desde la plantilla `mfe-web`: MFE vacío (`ordersModule`, basePath `/orders`) cuyo manifest ya integra lo que
  genere `knx:crud`, con CI, Docker, k8s y `mfe-notify`.
- `acme-shell/`: `brand/brand.json` (la marca importada de `tokens.json`), `'/api/orders': target('DEV_PROXY_ORDERS', 3005)` en el
  proxy de `vite.config.ts`, la ruta `/api/orders` → `acme-orders-bff` en `k8s/ingress/ingress.yaml` y el MFE registrado
  (`src/modules/registry.ts`, `src/app.css`, dependencia `@acme/orders-web` → `npm:@acme/acme-orders-web@0.1.0`).

Después, en cada repo: `env "npm_config_//npm.pkg.github.com/:_authToken=$(gh auth token)" pnpm install`. El shell depende de
los MFE de la instancia por versión publicada (`0.1.0`): instalarlo después de publicar `acme-admin-web`, `acme-content-web` y
`acme-orders-web` (etapa 10), o probar antes cada MFE por separado (`pnpm dev`/tests en su repo).

## 2. Marca e idiomas (1:30 - 2:00)

`knx:new` ya importó la marca. Para revisar el reporte o reimportar con ajustes:

```bash
pnpm knx:brand import ../acme-insumos/tokens.json --id acme --name "Acme" --out ../acme/acme-shell/brand/brand.json \
  --report ../acme-insumos/brand-report.json
# formato w3c: 13 token(s) mapeados, 3 sin mapear -> .../brand.json
#   sin mapear: color.blue.500 (sin coincidencia por nombre) — sugerencia: --map con {"color.blue.500":"primary"}
#   sugerencia: light.destructive-foreground = #ffffff (...); aplicar con --fill-foreground
```

Ajustar con `--map mapping.json` (`{"color.blue.500": "primary"}`), `--fill-foreground` (completa textos faltantes con el color
de mejor contraste) y `--strict` (las advertencias de contraste AA pasan a error; útil en CI). En el shell, servir el archivo como
`/config/brand.json` (ConfigMap de `k8s/examples/branding/`) con `BRAND_URL=/config/brand.json`, o inline con `BRAND`. Idiomas:
`SUPPORTED_LOCALES=es,en` y `DEFAULT_LOCALE=es` (env runtime del shell).

## 3. Login y permisos (2:00 - 3:00)

**guardian** (preset, `configuracion.md` §11 de auth-bff): registrar en guardian los permisos del sistema (`recurso:accion`,
p. ej. `orders:read`), los roles del tenant y un cliente OAuth confidencial con `authorization_code` + `refresh_token`,
`redirectUris` exacto `https://app.acme.example/api/auth/v1/callback/guardian` (en dev `http://localhost:5173/api/auth/v1/callback/guardian`).
El preset completa scopes, `CLAIM_USERNAME=email`, `PERMISSIONS_SOURCE=endpoint` contra `<issuer>/v1/me`, PKCE S256 y logout
RP-initiated; solo hacen falta issuer, client id y secret.

**Traducir permisos** (`PERMISSIONS_MAP`, §6.4.1): guardian entrega `orders:read`; los BFF esperan `<modulo>:<recurso>.<accion>`.
Las pantallas generadas en la etapa 5 piden `orders:orders.read|create|update|delete` y `orders:customers.*`: `knx:new` ya dejó
`PERMISSIONS_MAP={"format":"colon","module":"orders"}` en el bloque del `.env.template` (`orders:read` → `orders:orders.read`,
`customers:create` → `orders:customers.create`). El módulo se cambia con `pnpm knx:config identity.permissionsModule <id>`.
Reglas extra (no las administra `knx:config`): escribir el JSON completo en el ConfigMap/Secret del despliegue (el ConfigMap
generado no lleva `PERMISSIONS_MAP`) y en el `.env` local:

```env
PERMISSIONS_MAP={"format":"colon","module":"orders","rules":[{"from":"audit:read","to":"admin:audit.read"}]}
```

Lo que no se traduce a un permiso válido no se otorga. Excepciones puntuales por proveedor: `AUTH_GUARDIAN_ENDPOINT_MAP` (se
aplica antes). guardian local para probar: perfil `guardian` del compose (etapa 7) y registro del cliente en
[kit-sistemas.md §6](kit-sistemas.md#6-guardian-como-idp).

**Keycloak u otro OIDC** en lugar de guardian: `--identity local,keycloak --permissions-source token --permissions-format native`
(permisos como client roles `modulo:recurso.accion`, `AUTH_KEYCLOAK_PERMISSIONS_CLAIM_PATH=resource_access.*.roles`), o
`--identity oidc` con issuer y rutas de claims propias (`AUTH_OIDC_*`). Verificar: `GET /api/auth/v1/providers` lista los
proveedores; tras el login, `GET /api/auth/v1/session` muestra los permisos ya traducidos.

## 4. Conectar la API: el BFF proxy (3:00 - 4:00)

`acme-orders-bff` traduce la sesión (cookie `acme_sid`, por `COOKIE_PREFIX=acme`) en llamadas al core, sin base propia.

1. **Rutas**: las de ejemplo de la plantilla están en el bloque `# knx:example:begin … end`; `knx:crud --proxy` (etapa 5) lo
   reemplaza por el bloque generado. Las rutas que no salen del OpenAPI (acciones como `POST /orders/:id/cancel`) se escriben a
   mano **fuera** de los bloques: ganan sobre las generadas (que se omiten con `# ...: declarada a mano, se respeta`).
2. **Credencial M2M** (`client-credentials`): completar `M2M_TOKEN_URL`, `M2M_CLIENT_ID`, `M2M_AUDIENCE`, `M2M_SCOPE` (mínimo:
   `orders:read orders:write`) y el secreto `M2M_CLIENT_SECRET`. Rotación sin corte: `M2M_CLIENT_SECRET_PREVIOUS`.
3. **Aserción del actor** (`X-Actor-Assertion`, JWT ≤ 60 s con `sub`, `perms`, `jti`, `htm`/`htu`, `bh`, `trace`):

   ```bash
   openssl genpkey -algorithm ed25519 -out actor-assertion.pem   # PKCS#8; va al Secret, nunca al repo
   ```

   `PROXY_ACTOR_ASSERTION_PRIVATE_KEY_FILE=/run/secrets/actor-assertion.pem` (o el PEM en `PROXY_ACTOR_ASSERTION_PRIVATE_KEY`),
   `PROXY_ACTOR_ASSERTION_AUDIENCE=core-api`, `PROXY_ACTOR_ASSERTION_KID`. El issuer por defecto es `M2M_CLIENT_ID`. La clave
   pública queda en `/api/orders/v1/.well-known/jwks.json`.

4. **Sesión compartida**: el proxy lee la misma sesión que auth-bff: `REDIS_URL` (y `SESSION_STRATEGY`/`SESSION_JWT_*` si auth-bff
   usa `jwt`) iguales a los de auth-bff; ya vienen en el `.env.template` con los valores de dev, junto con `PORT=3005` (el mismo
   puerto que el proxy de Vite del shell).
5. **Inventario** (`GET /api/orders/v1/internal/routes` con `X-Api-Key`, hashes en `SERVICE_API_KEYS`) = lo que expone el BFF.

Con `session-token` o `token-exchange` el proxy pide el token del usuario a auth-bff por M2M:
`POST /api/auth/v1/internal/session/refresh` (`PROXY_AUTH_BFF_URL`, `PROXY_AUTH_BFF_API_KEY`; en auth-bff una entrada propia en
`SERVICE_API_KEYS`, `configuracion.md` §5.1). Sesiones de proveedor `local` no tienen token de IdP: ese modo exige OIDC.

## 5. Pantallas CRUD desde el OpenAPI (4:00 - 5:00)

**El MFE** `acme-orders-web` ya existe (etapa 1, plantilla `mfe-web`): `src/module.tsx` con `defineModule` (id `orders`, basePath
`/orders`) que integra `generatedRoutes`, `generatedNavigation(locale)`, `GENERATED_PERMISSIONS` e `initGenerated(ctx)`, y un
`src/generated/index.ts` vacío que compila hasta la primera generación. Si no se eligió en `knx:new`:
`pnpm knx:new --add-web orders --dest ../acme` (lo crea y lo registra en el shell).

**Generar** (desde platform):

```bash
pnpm knx:crud --openapi https://core.acme.example/openapi.json --module orders --resources orders,customers \
  --out ../acme/acme-orders-web --proxy ../acme/acme-orders-bff --lang es,en
# knx:crud: 2 recursos (customers, orders) → ../acme/acme-orders-web/src/generated
#   40 archivos escritos, 0 overrides conservados, 0 obsoletos borrados
#   rutas del BFF proxy: ../acme/acme-orders-bff/proxy-routes.yaml
```

- En el MFE (`src/generated/`): lista (DataTable servidor con orden, búsqueda, filtros, paginación), detalle, alta/edición
  (react-hook-form + zod derivado del schema), baja con confirmación, estados vacío/error/403/404, i18n es/en, rutas lazy con
  `RequirePermission`, mocks MSW y tests. El manifest ya los integra ([crud.md §2](crud.md#2-qué-genera-en-el-mfe-srcgenerated)).
  Verificado: `pnpm install`, `pnpm typecheck`, `pnpm test`, `pnpm build` y `pnpm build:remote` en verde.
- En el proxy: el bloque de ejemplo se reemplaza por `# knx:generated:begin orders` con una ruta por operación, `permission` por
  acción, `params` tipados (IDOR), `query` declarados, `bodyAllowlist` desde el schema (BOPLA), `auditFields` y `scope` sugerido
  (`orders:read|write`).
- Personalizar en `<recurso>.overrides.tsx` (columnas, campos ocultos, celdas, campos propios); nunca se pisa.
- El shell ya lo tiene registrado (etapa 1); `pnpm mfe:add orders` en `acme-shell` solo hace falta para fijar otra versión o canal.

## 6. Integrar el core con el verificador M2M (5:00 - 5:30)

El core (cualquier Express o NestJS, aunque no use el ecosistema) instala `@konnectere/bff-kit` y monta el verificador
`@konnectere/bff-kit/m2m` delante de sus rutas:

```ts
import {
  createActorVerifier,
  createClientTokenVerifier,
  m2mMiddleware,
  RedisReplayCache,
} from '@konnectere/bff-kit/m2m';

app.use(
  '/api',
  m2mMiddleware({
    baseUrl: 'https://core.acme.example', // como lo llama el proxy (htu)
    client: createClientTokenVerifier({
      issuer: 'https://id.acme.example',
      audience: 'core-api',
      keys: { jwksUrl: 'https://id.acme.example/.well-known/jwks.json' },
    }),
    requiredScopes: (req) => (req.method === 'GET' ? ['orders:read'] : ['orders:write']),
    actor: createActorVerifier({
      audience: 'core-api',
      issuer: 'acme-orders-bff', // M2M_CLIENT_ID del proxy (o PROXY_ACTOR_ASSERTION_ISSUER)
      keys: { jwksUrl: 'http://acme-orders-bff/api/orders/v1/.well-known/jwks.json' },
      replay: new RedisReplayCache(redis), // varias réplicas; MemoryReplayCache en una
    }),
    onRejected: (r) => audit.emit({ code: 'M2M_ACTOR_REJECTED', outcome: 'denied' /* ... */ }),
  }),
);
// req.client (clientId, scopes) y req.actor (id, email, permissions, roles, traceId)
```

Guardar el cuerpo crudo (`express.json({ verify })`, para `bh`). El verificador ignora los headers `x-actor-*`/`x-user-*` planos.
**El core vuelve a autorizar**: scope del cliente + permiso o rol del actor para el recurso + propiedad del dato. El `traceId`
(`traceparent`/claim `trace`) es el mismo en la auditoría de ambos lados.

## 7. Levantar local (5:30 - 6:30)

En modo `consume` la infraestructura de desarrollo sale del compose del upstream (los repos instanciados lo llaman
`upstream-platform`): clonar `konnectere-platform` con ese nombre junto a los repos `acme-*`.

```bash
cd upstream-platform && cp compose/.env.example compose/.env
# en compose/.env: POSTGRES_USER=acme y POSTGRES_BFF_DATABASES=acme_auth,acme_admin,acme_content (las URLs de los .env.template de acme)
docker compose -f compose/docker-compose.yml --profile infra --profile mail --profile observability up -d
```

Perfiles: `infra` (Postgres, Redis), `mail` (Mailpit), `observability` (otel-collector + Jaeger en `http://localhost:16686`),
`idp` (Keycloak de dev; no hace falta con guardian), `content` (la imagen del upstream: con `acme` se corre `acme-content` desde
su repo), `guardian` y `all`.

**guardian local** (perfil `guardian`: imagen `standalone` + su Postgres, `http://localhost:8090`). La imagen no es pública:
construirla desde el repo de [guardian](https://github.com/josepanz/guardian) (`docker compose --profile standalone build`, deja
`guardian-standalone:local`) o poner en `GUARDIAN_IMAGE` una imagen de un registro con acceso. En `compose/.env`, para el primer
arranque, `GUARDIAN_SEED_ON_START=true`, `GUARDIAN_SEED_ADMIN_EMAIL` y `GUARDIAN_SEED_ADMIN_PASSWORD` (12+ caracteres):

```bash
docker compose -f compose/docker-compose.yml --profile infra --profile guardian up -d
```

Registrar el cliente de `acme-auth-bff` en la consola (`http://localhost:8090`) con la redirect
`http://localhost:5173/api/auth/v1/callback/guardian` ([kit-sistemas.md §6](kit-sistemas.md#6-guardian-como-idp)) y completar
`AUTH_GUARDIAN_ISSUER=http://localhost:8090`, `AUTH_GUARDIAN_CLIENT_ID`, `AUTH_GUARDIAN_CLIENT_SECRET` y
`AUTH_GUARDIAN_ALLOW_INSECURE=true` en el `.env` de auth-bff.

En cada BFF (`cp .env.template .env`, completar secretos de dev): `acme-auth-bff` (3001) primero, después `acme-admin-bff` (3002),
`acme-content` (3004) y `acme-orders-bff` (3005); los de base con `pnpm db:migrate` antes. Con OTel, arrancar con
`NODE_OPTIONS="--import @konnectere/bff-kit/telemetry/register"` ([observabilidad.md](observabilidad.md)).

Shell: `pnpm dev` (`http://localhost:5173`). El proxy de `vite` del shell trae `/api/auth|admin|crm|content` y, desde `knx:new`,
`/api/orders` → `DEV_PROXY_ORDERS` (default `http://localhost:3005`, el `PORT` de `acme-orders-bff`). Sin BFFs: `pnpm dev:mocks` (MSW).

## 8. Todo en un proceso: `allinone` (6:30 - 7:00)

Para free tier o demo: un proceso Node y un puerto con los BFF y el shell estático.

```bash
ALLINONE_MODULES=auth,admin,content,orders ALLINONE_PACKAGE_PREFIX=acme- \
AUTH__DATABASE_URL=postgresql://user:pass@host:5432/app?schema=auth \
ADMIN__DATABASE_URL=postgresql://user:pass@host:5432/app?schema=admin \
CONTENT__DATABASE_URL=postgresql://user:pass@host:5432/app?schema=content \
ORDERS__PROXY_UPSTREAM_URL=https://core.acme.example \
REDIS_URL=redis://localhost:6379 ALLINONE_SERVE_SHELL=../acme-shell/dist SHELL__APP_NAME="Acme Backoffice" \
  pnpm exec knx-allinone
```

- Cada módulo recibe su env aislado (`<MOD>__*`); `DATABASE_URL`, `PORT`, `SERVICE_API_KEYS`, `OTEL_SERVICE_NAME` nunca se
  heredan. `ALLINONE_ENV_MODE=strict` para heredar solo la allowlist.
- Una sola base con un schema por BFF (como arriba) para proveedores que dan una base; migraciones con la conexión directa
  (`AUTH__DIRECT_URL`) si hay pooler.
- `/health` y `/health/ready` agregados; apagado ordenado (orden inverso).
- Imagen, compose y k8s de ejemplo en `packages/allinone/deploy/` (cambiar `acme` por el nombre real; imágenes con versión fija).

## 9. e2e con e2e-kit (7:00 - 7:30)

En `acme-orders-web` (y en el shell):

```bash
pnpm add -D @konnectere/e2e-kit@npm:@josepanz/konnectere-e2e-kit@<versión> @playwright/test
pnpm exec playwright install chromium
cp node_modules/@konnectere/e2e-kit/templates/playwright.config.ts .
```

```ts
import { expect, test } from '@konnectere/e2e-kit';

test.describe('lector de pedidos', () => {
  test.use({ sessionMock: 'msw', sessionPermissions: ['orders:orders.read'] });
  test('ve la lista sin el alta', async ({ page, shell }) => {
    await page.goto('/orders/orders');
    await shell.expectLoggedIn();
    // texto del alta generado por knx:crud ('orders.new'; se cambia en orders.overrides.tsx)
    await expect(
      page
        .getByRole('link', { name: /Crear order/ })
        .or(page.getByRole('button', { name: /Crear order/ })),
    ).toHaveCount(0);
  });
});
```

`sessionMock` simula la sesión sin IdP con los permisos del test; `login()` usa el formulario (o la API con `loginMode: 'api'`)
contra auth-bff real con `E2E_USER`/`E2E_PASSWORD`; `@real` en el título corre solo con `E2E_REAL=true`. En Windows, si
`vite preview` falla con `EACCES` (rango reservado por WinNAT), `E2E_PORT=5300 E2E_REMOTE_PORT=5301` ([e2e-kit.md](e2e-kit.md#troubleshooting)).
CI: pegar `templates/e2e-job.yml` bajo `jobs:` (cache de navegadores, `--with-deps chromium`, reporte como artefacto).

## 10. CI y release (7:30 - 8:00)

1. Crear los remotos y subir: `gh repo create acme-org/<repo> --private --source . --push` en cada `acme-*`.
2. Secret de paquetes: `printf '%s' "$(gh auth token)" | gh secret set PACKAGES_TOKEN -R acme-org/<repo>` (o un token de servicio
   con `read:packages`).
3. Seguridad del repo: `node scripts/enable-security-features.mjs acme-org/<repo>` y `node scripts/apply-rulesets.mjs acme-org/<repo>`
   (rulesets: el plan Free los rechaza en privados y el script sale con 0).
4. CI: los workflows (`ci-*.yml`, `security.yml`, `docker.yml`, `release-*.yml`, `deploy.yml`) vienen en cada repo; volver a
   sincronizarlos con `sync-templates`. En el MFE agregar `pnpm knx:crud --check --out .` (falla si lo generado quedó atrás del
   OpenAPI) y el job e2e.
5. Release: Conventional Commits; `develop` publica `beta`, `qa` `next`, `master` `latest`. El primer release de un paquete
   nuevo sale de `master` y después `qa` y `develop`. El shell recibe las versiones de los MFE con `mfe-notify` → `mfe-bump`.
6. Desplegar: k8s (overlays de cada repo, migraciones como Job, ConfigMap con lo no secreto, Secret con `AUTH_GUARDIAN_CLIENT_SECRET`,
   `M2M_CLIENT_SECRET`, `PROXY_ACTOR_ASSERTION_PRIVATE_KEY`, URLs de base) o `allinone` (etapa 8).

## 11. Cambiar decisiones después (`knx:config`)

Cada elección se cambia en el repo afectado y reescribe, de forma idempotente, `platform.config.json`, el bloque administrado de
`.env.template`, el ConfigMap del BFF (y la config runtime del shell) y `docs/decisiones-instalacion.md`. Sin argumentos
muestra las elecciones actuales.

```bash
pnpm knx:config --dir ../acme/acme-auth-bff                                          # ver
pnpm knx:config identity.providers local,keycloak --dir ../acme/acme-auth-bff --dry-run
pnpm knx:config bffs.orders-bff.m2m.mode token-exchange --dir ../acme/acme-orders-bff
pnpm knx:config observability.otel false --dir ../acme/acme-orders-bff
pnpm knx:config deploy k8s --dir ../acme/acme-shell
for r in shell auth-bff admin-bff content orders-bff; do pnpm knx:config cookie.prefix tkb --dir ../acme/acme-$r; done
```

- `cookie.prefix` tiene que ser el mismo en todos los repos (auth-bff emite las cookies, los BFFs las leen y el shell publica el
  nombre para el cliente HTTP de los MFE): correrlo en cada uno. Cambiarlo cierra las sesiones abiertas (la cookie vieja deja de
  leerse).

- Lo que la instancia ya tiene instalado cuenta como disponible (guardian elegido al crearla, el preset del `acme-auth-bff`
  hermano): `--allow-pending` solo hace falta para piezas que de verdad faltan en el upstream.
- Las rutas de insumos que el comando no cambia no se revalidan; una nueva se guarda relativa al repo.
- Agregar otro BFF proxy o MFE: `pnpm knx:new --add-proxy-bff billing --upstream https://billing.acme.example --dest ../acme` y
  `pnpm knx:new --add-web billing --dest ../acme` (crean `acme-billing-bff`/`acme-billing-web` con la misma identidad y elecciones
  y actualizan el shell: `DEV_PROXY_BILLING` con el siguiente puerto libre, Ingress, registro del MFE; commitear el shell).

## 12. Checklist final de seguridad (OWASP API Top 10)

| Riesgo / control                | Verificar en `acme`                                                                                                                                                                                                       |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| API1 BOLA/IDOR                  | `params` tipados en cada ruta con `:id` (`uuid`/`int`/`pattern`); el core reautoriza con `req.actor` y verifica propiedad del dato.                                                                                       |
| API2 Broken authentication      | Ninguna ruta de negocio pública (solo `/health`); cookies `HttpOnly; Secure; SameSite`; tokens M2M cortos; aserción ≤ 60 s con `jti`.                                                                                     |
| API3 BOPLA / mass assignment    | `bodyAllowlist` obligatorio en toda mutación (el BFF no arranca sin él; `bodyMode: reject`); sin schema en el OpenAPI, `[]` y los campos a mano. `bodyPassthrough: true` solo como escape explícito (avisado y auditado). |
| API4 Consumo sin límites        | Rate limit por sesión/IP, `maxBodyBytes`, timeouts, `query` allowlist, paginación máxima del core.                                                                                                                        |
| API5 BFLA                       | `permission` por método + ruta; roles de guardian mapeados al mínimo necesario (`PERMISSIONS_MAP`).                                                                                                                       |
| API6 Flujos sensibles           | CSRF en mutaciones; `PROXY_MUTATION` auditado con `auditFields` sin datos personales.                                                                                                                                     |
| API7 SSRF                       | `PROXY_UPSTREAM_URL` fijo por config; sin redirecciones seguidas.                                                                                                                                                         |
| API8 Misconfiguration           | Issuer `https` en producción (sin `ALLOW_INSECURE`); CORS cerrado; errores RFC 9457 sin stack; secretos solo en Secret/`*_FILE`.                                                                                          |
| API9 Inventario                 | `proxy-routes.yaml` revisado (sin rutas de ejemplo de la plantilla); `/internal/routes` coincide con lo esperado.                                                                                                         |
| API10 Consumo inseguro de APIs  | Errores del upstream saneados; tamaño máximo de respuesta.                                                                                                                                                                |
| Suplantación del actor / replay | `X-Actor-Assertion` activo (salvo `session-token`/`token-exchange`); el core usa `RedisReplayCache` con varias réplicas.                                                                                                  |
| Secretos y rotación             | `M2M_CLIENT_SECRET_PREVIOUS` para rotar; clave del actor rotada con `kid`; nada en `.env.template` ni en el repo (gitleaks en CI).                                                                                        |
| Trazabilidad                    | Mismo `traceId` en auditoría del proxy, del core y en Jaeger (OTel on).                                                                                                                                                   |

## Troubleshooting

| Síntoma                                                                     | Causa y solución                                                                                                                                              |
| --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `knx:new`: `quedaron restos del nombre original`                            | Un archivo copiado conserva el nombre u owner original (`archivo:línea`). Las rutas de insumos no cuentan; revisar el archivo indicado o usar `--mode fork`.  |
| `knx:new`/`knx:config`: `... requiere un proveedor OIDC además de local`    | `--permissions-source token\|endpoint\|mixed` o `session-token`/`token-exchange` con solo `local`: agregar guardian/Keycloak/OIDC.                            |
| `knx:config`: `identity.providers incluye guardian, pero todavía no existe` | Ni el upstream ni la instancia tienen el preset (falta `acme-auth-bff` junto al repo, o se registró como `pending`): actualizar auth-bff o `--allow-pending`. |
| `identity.permissionsModule requerido`                                      | Formato `colon\|dot\|scope` sin módulo: `--permissions-module <id>` (o `pnpm knx:config identity.permissionsModule <id>`).                                    |
| Las pantallas generadas piden un permiso que la sesión no tiene             | Permisos `orders:<recurso>.read\|create\|update\|delete`: revisar `PERMISSIONS_MAP`/`ENDPOINT_MAP` y `GET /api/auth/v1/session`.                              |
| `knx:crud --proxy` no cambia una ruta (`declarada a mano, se respeta`)      | Hay una ruta escrita fuera del bloque generado (las de ejemplo de la plantilla): borrarla y volver a correr.                                                  |
| El proxy responde `404`/`405`                                               | Ruta o método no declarado en `proxy-routes.yaml` (allowlist).                                                                                                |
| El proxy responde `401` con sesión válida (modo `session-token`)            | auth-bff no pudo refrescar el token (`/internal/session/refresh` `400/401/404`): clave M2M en `SERVICE_API_KEYS`, sesión `local` o sin refresh token.         |
| El core responde `401`/`403` RFC 9457 sin motivo                            | El motivo va al hook `onRejected`: aserción vencida, `htu` distinto (revisar `baseUrl`), body alterado, `jti` repetido o scope insuficiente.                  |
| `vite preview` con `EACCES` en Windows                                      | Rango reservado por WinNAT: `E2E_PORT`/`E2E_REMOTE_PORT` ([e2e-kit.md](e2e-kit.md#troubleshooting)).                                                          |
| El shell en dev no llega a `/api/orders`                                    | El BFF no corre en el puerto de `DEV_PROXY_ORDERS` (default 3005, el `PORT` del `.env.template`), o se creó a mano: usar `--add-proxy-bff`.                   |

## Limitaciones conocidas

- El shell depende de los MFE de la instancia por versión publicada: su primer `pnpm install` necesita `acme-admin-web`,
  `acme-content-web` y `acme-orders-web` publicados (etapa 10).
- La imagen de guardian no es pública: el perfil `guardian` del compose usa una imagen construida desde su repo
  (`guardian-standalone:local`) o la de `GUARDIAN_IMAGE`.
- El compose del upstream no crea las bases `acme_*` por defecto (`POSTGRES_USER` y `POSTGRES_BFF_DATABASES` en `compose/.env`).
- Reglas extra de `PERMISSIONS_MAP` (más allá de `format`/`module`) se escriben a mano en el despliegue y el `.env` local.
