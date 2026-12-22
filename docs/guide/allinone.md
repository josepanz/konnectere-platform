# Modo todo-en-un-proceso (`@konnectere/allinone`)

Para free tier o demos: **un proceso Node y un puerto** con varios BFF (auth, admin, content, crm, BFF proxy...) y,
opcionalmente, el build estático del shell. Cada BFF sigue igual (su `main.ts` es el modo normal); el host usa el
`createApp` que cada uno exporta en `<paquete>/app` (ver `docs/guide/un-solo-proceso.md` de cada repo de BFF).

Fuente: `packages/allinone/src/` (`config.ts`, `host.ts`, `load.ts`, `shell.ts`, `cli.ts`). Ejemplos de despliegue:
`packages/allinone/deploy/` (Dockerfile, docker-compose, k8s).

## Cómo funciona

```
              ┌──────────────── proceso Node (puerto 3000) ────────────────┐
request ───►  │ http.Server del host                                        │
              │  /api/auth/v1/*    ─► app Express de auth-bff    (createApp) │
              │  /api/admin/v1/*   ─► app Express de admin-bff               │
              │  /api/content/v1/* ─► app Express de content                 │
              │  /health, /health/ready ─► health agregado                   │
              │  resto (GET) ─► shell estático (ALLINONE_SERVE_SHELL)        │
              └─────────────────────────────────────────────────────────────┘
```

- **Montaje**: por prefijo de ruta (cada app Nest ya tiene su prefijo global, así que el host le pasa el request sin
  reescribir la URL). Prefijos superpuestos o reservados (`health`, `config`, `assets`) se rechazan al arrancar.
- **Entorno aislado**: cada módulo recibe su propio `env` (nunca se toca `process.env`): lo compartido + sus variables
  `<MOD>__*` sin el prefijo (`CRM__DATABASE_URL` → `DATABASE_URL` de crm). `DATABASE_URL`, `DIRECT_URL`,
  `SHADOW_DATABASE_URL`, `PORT`, `HOST`, `SERVICE_API_KEYS` y `OTEL_SERVICE_NAME` **nunca** se heredan del entorno
  compartido. Con `ALLINONE_ENV_MODE=strict` solo se hereda una allowlist (`NODE_ENV`, `TZ`, `LOG_LEVEL`, `REDIS_URL`,
  `TRUST_PROXY`, `COOKIE_PREFIX`, `COOKIE_SECURE`, `COOKIE_DOMAIN`, `PATH`, `HOME`, `SESSION_*`, `OTEL_*` y lo listado en
  `ALLINONE_SHARED_ENV`).
- **Redis compartido**: con `REDIS_URL` (y `ALLINONE_SHARED_REDIS` distinto de `false`) el host crea **un** cliente y lo pasa
  como `redis` a cada `createApp`; el host lo cierra al final. `SessionModule` de bff-kit ya no cierra un cliente inyectado.
- **Base de datos**: cada BFF su `DATABASE_URL` (su pool, su Prisma). Locks y jobs: los mismos de siempre (advisory locks
  por base; ver "Convivencia" en `un-solo-proceso.md` de cada BFF).
- **Señales**: el host quita los listeners de señales que registra `enableShutdownHooks()` de cada app (si no, el primer BFF
  en cerrar mataría el proceso) y administra el apagado: con `SIGTERM`/`SIGINT` deja de aceptar conexiones, espera lo
  en curso hasta `ALLINONE_SHUTDOWN_TIMEOUT_MS`, cierra cada BFF en **orden inverso** (`app.close()`, que corre sus
  `onModuleDestroy`/`onApplicationShutdown`) y por último Redis.
- **Health agregado**: `GET /health` (liveness de cada módulo: `<prefijo>/health`) y `GET /health/ready` (readiness:
  `<prefijo>/health/ready`, o `health` si el BFF no la tiene, como la plantilla proxy). 200 si todos responden OK, 503 si
  no, con el detalle por módulo:
  ```json
  {
    "status": "error",
    "modules": {
      "auth": { "status": "ok", "httpStatus": 200 },
      "crm": { "status": "error", "httpStatus": 503 }
    }
  }
  ```
- **Shell** (`ALLINONE_SERVE_SHELL=<carpeta del build>`): sirve los assets (`/assets/*` inmutables), `index.html` como
  fallback del SPA, `config/env.js` generado desde `SHELL__*` (mismas claves que la imagen nginx del shell, más
  `OTEL_WEB_ENABLED` y `COOKIE_PREFIX`, que si no viene como `SHELL__COOKIE_PREFIX` se toma del `COOKIE_PREFIX` compartido),
  `config/remotes.json` (`SHELL__REMOTES_JSON` o el archivo del build) y las mismas cabeceras de
  seguridad (CSP con los orígenes de remotes + `SHELL__CSP_EXTRA_ORIGINS`). Solo `GET`/`HEAD`; nunca sale de la carpeta.

## Variables de entorno

| Variable                       | Default                   | Uso                                                                                 |
| ------------------------------ | ------------------------- | ----------------------------------------------------------------------------------- |
| `ALLINONE_MODULES`             | (obligatoria)             | `auth,admin,content[,crm,orders]`: orden de montaje (se cierran al revés).          |
| `<MOD>__*`                     | -                         | Variables del módulo (`AUTH__DATABASE_URL`, `CRM__SERVICE_API_KEYS`...).            |
| `<MOD>__PREFIX`                | `api/<mod>/v1`            | Prefijo de rutas del módulo.                                                        |
| `<MOD>__PACKAGE`               | ver abajo                 | Paquete (`acme-orders-bff`) o carpeta (`./bffs/orders`) del BFF.                    |
| `ALLINONE_MODULES_DIR`         | `modules`                 | Carpeta con un BFF compilado por módulo (`<dir>/<mod>/package.json`).               |
| `ALLINONE_PACKAGE_PREFIX`      | `konnectere-`             | Paquete por defecto: `<prefijo><mod>-bff` (`content`: `<prefijo>content`).          |
| `ALLINONE_ENV_MODE`            | `inherit`                 | `inherit` o `strict` (ver arriba).                                                  |
| `ALLINONE_SHARED_ENV`          | -                         | (strict) claves extra a compartir, CSV.                                             |
| `ALLINONE_SHARED_REDIS`        | `true` si hay `REDIS_URL` | `false`: cada BFF crea su cliente.                                                  |
| `ALLINONE_SERVE_SHELL`         | -                         | Carpeta del build del shell (debe tener `index.html`).                              |
| `SHELL__*`                     | -                         | `APP_NAME`, `DEFAULT_LOCALE`, `SUPPORTED_LOCALES`, `BRAND_URL`, `REMOTES_JSON`, ... |
| `ALLINONE_SHUTDOWN_TIMEOUT_MS` | `10000`                   | Espera máxima de requests en curso al apagar.                                       |
| `ALLINONE_HEALTH_TIMEOUT_MS`   | `3000`                    | Timeout de cada chequeo de módulo.                                                  |
| `PORT`, `HOST`                 | `3000`, `0.0.0.0`         | Puerto del host.                                                                    |

Resolución de cada módulo: `<MOD>__PACKAGE` si está; si no, `<ALLINONE_MODULES_DIR>/<mod>` si existe; si no, el paquete por
defecto instalado junto al host. Se importa su `exports["./app"]` y se usa `createApp`.

## Usarlo

```bash
# CLI (bin del paquete)
ALLINONE_MODULES=auth,crm AUTH__DATABASE_URL=... CRM__DATABASE_URL=... REDIS_URL=redis://localhost:6379 \
  ALLINONE_SERVE_SHELL=../acme-shell/dist pnpm exec knx-allinone
```

```ts
// Programático (tests, un host propio)
import { createAllInOne, allInOneConfigFromEnv, loadModule } from '@konnectere/allinone';

const config = allInOneConfigFromEnv();
const modules = await Promise.all(config.modules.map((m) => loadModule(m)));
const host = await createAllInOne({ modules, redis, ownsRedis: true, logger });
await host.listen(3000);
// ...
await host.close();
```

API exportada: `allInOneConfigFromEnv`, `moduleEnv`, `scopedEnv`, `defaultPackage`, `PER_MODULE_KEYS`,
`STRICT_SHARED_KEYS`, `createAllInOne` (`AllInOneHost`: `server`, `handler`, `modules`, `listen`, `health`, `close`),
`loadModule`, `appEntryOf`, `createShellHandler`, `renderEnvJs`, `cspOrigins`, `securityHeaders`, `SHELL_ENV_KEYS` y los
tipos `ModuleDefinition`, `CreateAppFn`, `BffApp`, `HealthReport`.

## Desplegar (`packages/allinone/deploy/`)

- **Imagen** (`Dockerfile`): copia cada BFF de su imagen publicada (`/app` → `/app/modules/<mod>`) y el shell de la suya
  (`/usr/share/nginx/html` → `/app/shell`); el host se instala desde el registry (`host/package.json`). No hace falta
  publicar los BFF como paquetes y cada uno conserva sus dependencias. Imágenes con versión fija, nunca `latest`.
- **compose** (`docker-compose.yml` + `.env.example`): Postgres (una base por BFF), Redis, la imagen `-migrate` de cada BFF
  como paso previo (`service_completed_successfully`) y el contenedor allinone (read-only, sin capabilities, límites de
  memoria/CPU).
- **k8s** (`k8s/allinone.yaml`): ConfigMap, Deployment (1 réplica, límites de recursos, probes en `/health` y
  `/health/ready`, `readOnlyRootFilesystem`), Service y un Job de migración por módulo. Los secretos van en
  `acme-allinone-secrets` (fuera del repo).

### Variante: una sola base Postgres con un schema por BFF

Para proveedores free tier que dan **una** base: cada BFF usa su propio schema vía la URL de Prisma.

```bash
AUTH__DATABASE_URL=postgresql://user:pass@host:5432/app?schema=auth
ADMIN__DATABASE_URL=postgresql://user:pass@host:5432/app?schema=admin
CONTENT__DATABASE_URL=postgresql://user:pass@host:5432/app?schema=content
```

- Las migraciones (`-migrate` de cada BFF) se corren con la misma URL (con su `schema=`): Prisma crea el schema si no existe
  y deja sus tablas dentro de él (también funciones y triggers de auditoría, mientras sus migraciones no califiquen otro
  schema; revisarlo al adoptar la variante).
- Los advisory locks son **por base**, no por schema: los rangos de cada BFF no se superponen (ver `un-solo-proceso.md`),
  así que conviven. Un lock nuevo en un BFF debe respetar su rango.
- Un usuario de base por BFF (con permisos solo sobre su schema) es lo recomendado si el proveedor lo permite.
- Con un pooler (PgBouncer en modo transacción), usar la conexión directa para las migraciones (`DIRECT_URL` del módulo:
  `AUTH__DIRECT_URL`).

## Wizard

`pnpm knx:new --deploy allinone` (o `k8s,allinone`) ya no queda pendiente: la pieza existe en `packages/allinone`. El
documento `docs/decisiones-instalacion.md` del proyecto registra la elección; los ejemplos de imagen/compose/k8s salen de
`packages/allinone/deploy/` (cambiar `acme` por el nombre de la instancia).

## Limitaciones conocidas

- Solo adaptador Express (el de todos los BFF).
- El health de cada módulo se consulta por loopback HTTP al propio puerto: antes de `listen` informa "host sin escuchar".
- Los tests del paquete usan BFF falsos (misma forma que `createApp`). Falta un job de CI que arranque 2 BFF reales con
  Postgres/Redis como service containers (no se pudo validar localmente: Docker apagado en el entorno del kit).
- Un BFF publicado antes de exponer `createApp` (o la plantilla proxy anterior a `env`/`redis`) no se puede montar:
  actualizarlo.
