# Guía de implementación de Konnectere

Guía maestra del ecosistema Konnectere: visión, arquitectura, puesta en marcha local, creación de BFF y MFE, flujo de ramas y releases, CI/CD en GitHub y GitLab, Docker, Kubernetes, seguridad, auditoría, kit para sistemas nuevos, resolución de problemas y glosario.

Esta guía es autocontenida. Los detalles de cada repositorio viven en su propio `docs/guide/` y se enlazan en la sección [Guías por repositorio](#guías-por-repositorio). Las decisiones de arquitectura están en los ADR de [`docs/adr`](../adr). Todo lo que aquí se afirma sale del código y de las plantillas de este repo; donde algo no está implementado se dice explícitamente.

Versión en PDF: `pnpm docs:pdf` genera `docs/guia/guia-implementacion.pdf` a partir de este archivo (diagramas mermaid renderizados con mermaid-cli).

## Índice

1. [Visión y arquitectura](#visión-y-arquitectura)
2. [Prerrequisitos y versiones](#prerrequisitos-y-versiones)
3. [De cero a ecosistema corriendo en local](#de-cero-a-ecosistema-corriendo-en-local)
4. [Crear un BFF nuevo](#crear-un-bff-nuevo)
5. [Crear un MFE nuevo](#crear-un-mfe-nuevo)
6. [Internacionalización y marca propia](#internacionalización-y-marca-propia)
7. [Gitflow, ramas y releases](#gitflow-ramas-y-releases)
8. [Propagación de MFE al shell](#propagación-de-mfe-al-shell)
9. [CI/CD en GitHub](#cicd-en-github)
10. [CI/CD en GitLab](#cicd-en-gitlab)
11. [Seguridad en CI: job security y toggles](#seguridad-en-ci-job-security-y-toggles)
12. [Docker](#docker)
13. [Despliegue en Kubernetes](#despliegue-en-kubernetes)
14. [Seguridad de la plataforma](#seguridad-de-la-plataforma)
15. [Mensajería y notificaciones (content)](#mensajería-y-notificaciones-content)
16. [Motor de reglas de notificación](#motor-de-reglas-de-notificación)
17. [Auditoría: eventos, datos y logs](#auditoría-eventos-datos-y-logs)
18. [Kit para sistemas nuevos](#kit-para-sistemas-nuevos)
19. [Guías por repositorio](#guías-por-repositorio)
20. [Resolución de problemas](#resolución-de-problemas)
21. [Glosario](#glosario)

---

## Visión y arquitectura

Konnectere es una plataforma genérica de **micro frontends (MFE)** para sistemas internos (ERP, CRM, backoffice). Cada MFE es un paquete npm que exporta un manifest `KonnectereModule` (ver `packages/contracts`); el shell los compone en la navegación y en las rutas. Cada MFE tiene su propio BFF NestJS, y los BFF comparten sesión, permisos y CSRF a través de `packages/bff-kit`.

El ecosistema son **11 repositorios** en GitHub bajo `josepanz`:

| Repo                     | Rol                                                                                                        | Tipo | Puerto en desarrollo                                                 |
| ------------------------ | ---------------------------------------------------------------------------------------------------------- | ---- | -------------------------------------------------------------------- |
| `konnectere-platform`    | Contratos, `bff-kit`, `allinone`, `e2e-kit`, configs, kit `knx:*`, plantillas de CI/CD y k8s, compose, ADR | lib  | Compose: Postgres 5432, Redis 6379, Keycloak 8081, Mailpit 1025/8025 |
| `konnectere-ui`          | Design system (Tailwind 4, Radix, Storybook)                                                               | lib  | 6006 (Storybook)                                                     |
| `konnectere-shell`       | Host React que compone los MFE                                                                             | app  | 5173 (`pnpm dev`), 8080 (imagen)                                     |
| `konnectere-auth-web`    | MFE de autenticación                                                                                       | mfe  | 5173 (standalone)                                                    |
| `konnectere-auth-bff`    | BFF OIDC y local: sesión y cookie `knx_sid`                                                                | bff  | 3001                                                                 |
| `konnectere-admin-web`   | MFE de administración: usuarios, roles, permisos, auditoría                                                | mfe  | 5173 (standalone)                                                    |
| `konnectere-admin-bff`   | BFF de administración (Keycloak Admin API y auditoría)                                                     | bff  | 3002                                                                 |
| `konnectere-crm-web`     | MFE de CRM (dashboard, empresas, contactos, deals, actividades)                                            | mfe  | 5173 (standalone)                                                    |
| `konnectere-crm-bff`     | BFF de CRM                                                                                                 | bff  | 3003                                                                 |
| `konnectere-content`     | Servicio de comunicaciones (email, SMS, push), plantillas y centro de notificaciones (BFF y API M2M)       | bff  | 3004                                                                 |
| `konnectere-content-web` | MFE de plantillas, mensajes y difusión                                                                     | mfe  | 5173 (standalone)                                                    |

Los puertos de los BFF son los de su `PORT` en `.env.template`. Las imágenes de shell y BFF se publican en `ghcr.io/josepanz/<repo>`. Las librerías y los MFE se publican como paquete npm (scope `@josepanz`, consumido con alias `@konnectere/*`, ver [ADR 0006](../adr/0006-scope-npm-alias.md)).

```mermaid
flowchart TB
  subgraph Libs["Librerías y tooling (npm / plantillas)"]
    PLAT["konnectere-platform<br/>contratos, bff-kit, configs,<br/>plantillas, compose, ADR"]
    UI["konnectere-ui<br/>design system"]
  end

  subgraph Front["Front (navegador)"]
    SHELL["konnectere-shell<br/>host React :5173"]
    AUTHW["konnectere-auth-web"]
    ADMINW["konnectere-admin-web"]
    CRMW["konnectere-crm-web"]
    CONTENTW["konnectere-content-web"]
  end

  subgraph BFF["BFF NestJS (un BFF por MFE)"]
    AUTHB["konnectere-auth-bff :3001"]
    ADMINB["konnectere-admin-bff :3002"]
    CRMB["konnectere-crm-bff :3003"]
    CONTENT["konnectere-content :3004<br/>BFF del shell + API M2M"]
  end

  subgraph Infra["Infraestructura"]
    REDIS[("Redis<br/>sesiones")]
    PG[("Postgres<br/>una base por BFF")]
    IDP[("IdP: Keycloak, Auth0,<br/>Google, Entra ID o local")]
  end

  PLAT -. "contracts, bff-kit, configs" .-> SHELL
  PLAT -. "contracts, bff-kit, configs" .-> AUTHB
  UI -. "design system" .-> ADMINW
  UI -. "design system" .-> CRMW
  UI -. "design system" .-> CONTENTW

  SHELL -- "import build-time (npm)" --> AUTHW
  SHELL -- "import build-time (npm)" --> ADMINW
  SHELL -- "import build-time (npm)" --> CRMW
  SHELL -- "import build-time (npm)" --> CONTENTW
  SHELL -. "Module Federation (opcional, runtime)" .-> ADMINW

  AUTHW --> AUTHB
  ADMINW --> ADMINB
  CRMW --> CRMB
  CONTENTW --> CONTENT
  SHELL --> AUTHB

  AUTHB -- "OIDC code + PKCE o login local" --> IDP
  AUTHB --> REDIS
  AUTHB --> PG
  ADMINB -- "lee sesión" --> REDIS
  ADMINB -- "Admin API del IdP (si aplica)" --> IDP
  ADMINB --> PG
  CRMB -- "lee sesión" --> REDIS
  CRMB --> PG
  CONTENT -- "lee sesión" --> REDIS
  CONTENT --> PG
  ADMINB -. "M2M /internal (X-Api-Key)" .-> CONTENT
  CRMB -. "M2M /internal (X-Api-Key)" .-> CONTENT
```

### Contratos transversales

| Aspecto        | Contrato                                                                                                                       |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Rutas de API   | `/api/<modulo>/v1/...`                                                                                                         |
| Errores        | `application/problem+json` (RFC 9457), filtro `ProblemDetailsFilter`                                                           |
| Correlación    | header `X-Request-Id` (`RequestIdMiddleware`)                                                                                  |
| Permisos       | `<modulo>:<recurso>.<accion>`; el superpermiso `platform:admin` concede todo                                                   |
| Sesión         | cookie `__Host-<COOKIE_PREFIX>_sid` (o `<COOKIE_PREFIX>_sid` sin `Secure`; httpOnly, SameSite=Lax) con Redis o JWE (`jwt`)     |
| CSRF           | origen validado + cookie `__Host-<COOKIE_PREFIX>_csrf` (o `<COOKIE_PREFIX>_csrf` sin `Secure`) legible y header `X-CSRF-Token` |
| M2M            | header `X-Api-Key`; hash SHA-256 en `SERVICE_API_KEYS`; `ServiceAuthGuard`                                                     |
| Notificaciones | tipo `Notification`, `NOTIFICATION_ROUTES` y eventos `notifications:*` en `contracts`                                          |

### Flujo de autenticación

1. El navegador consulta `/api/auth/v1/providers` y elige un proveedor: OIDC genérico (`/login/:providerId`, cualquier issuer con discovery) o local (`POST /login/local`). Ver [ADR 0009](../adr/0009-auth-agnostico-de-proveedor.md).
2. `auth-bff` resuelve usuario y permisos, escribe la sesión con la estrategia `SESSION_STRATEGY` (`redis` o `jwt`, [ADR 0004](../adr/0004-sesion-redis-cookie-csrf.md)) y emite `knx_sid` y `knx_csrf` (o `<COOKIE_PREFIX>_sid`/`_csrf` si la instancia define `COOKIE_PREFIX`).
3. Cada request a un BFF lleva la cookie. `SessionGuard` (de `bff-kit`) carga la sesión. El token del IdP nunca llega al navegador.
4. En métodos no seguros el front envía `X-CSRF-Token`; `CsrfGuard` valida el origen (`Origin`/`Sec-Fetch-Site`) y compara el header con la cookie.
5. `@RequirePermissions('crm:contacts.read')` autoriza; `platform:admin` concede todo ([ADR 0005](../adr/0005-permisos.md)).

---

## Prerrequisitos y versiones

Las versiones salen de `package.json` (`engines`, `packageManager`), de `.nvmrc` y de las plantillas.

| Herramienta                             | Versión                                                              | Fuente                                                              | Para qué                                                                                           |
| --------------------------------------- | -------------------------------------------------------------------- | ------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Node.js                                 | **24** (`>=24`)                                                      | `engines` de cada repo; `.nvmrc` = `24`                             | Runtime de desarrollo, build, tests y de las imágenes (`node:24-alpine`)                           |
| Node.js (solo job de release en GitLab) | 26                                                                   | `templates/gitlab/.gitlab-ci.yml`, job `release` (`node:26-alpine`) | semantic-release 26 exige Node >= 26.13 ([ADR 0007](../adr/0007-gitflow-release.md))               |
| pnpm                                    | **12.29.0**                                                          | `packageManager` de cada repo                                       | Único gestor de paquetes. Se activa con `corepack enable`                                          |
| Docker                                  | Docker Engine o Docker Desktop con `docker compose` v2               | `compose/docker-compose.yml`                                        | Infra local (Postgres, Redis, Keycloak, Mailpit) y construcción de imágenes                        |
| kubectl con kustomize                   | Referencia: `alpine/k8s:1.33.5` (imagen del job de deploy en GitLab) | `templates/gitlab/.gitlab-ci.yml`, job `.deploy`                    | Validar overlays en local. El deploy de GitHub usa `kustomize edit set image` y `kubectl apply -k` |
| GitHub CLI (`gh`)                       | Autenticada con scope `read:packages`                                | README de `konnectere-platform`                                     | Instalar paquetes privados `@josepanz/*`, crear repos y secrets                                    |

### Versiones estables de referencia

Versiones publicadas en el canal `latest` (rama `master`) al cierre de la fase del motor de reglas de notificación para `content`, `content-web`, `crm-bff`, `auth-bff`, `admin-bff`, el shell y los paquetes de platform; el resto sigue en las de la fase de auditoría (eventos, datos y logs) y, `ui` y las webs no tocadas, en las de la fase de i18n y marca propia. Las ramas `qa` y `develop` de las librerías y los MFE llevan la misma versión; las del shell difieren a propósito (ver [Promoción del shell entre ramas largas](#promoción-del-shell-entre-ramas-largas)): `1.3.0-next.7` en `qa` y `1.3.0-beta.5` en `develop` (todas con admin-web 1.2.0).

| Repo / paquete                                                                                                              | Versión estable      | Novedad relevante                                                                                                                                                         |
| --------------------------------------------------------------------------------------------------------------------------- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@josepanz/konnectere-contracts`, `bff-kit`, `eslint-config`, `prettier-config`, `tsconfig`, `commitlint-config` (platform) | 1.13.0 (este cierre) | Auditoría: `DataAuditModule`, `knx-audit`, `@ServiceToService()`, `X-Change-Reason` UTF-8, `FieldDiff.kind` y tipos del contrato de auditoría                             |
| `@josepanz/konnectere-ui`                                                                                                   | 1.1.0                | i18n (`es`/`en`), `LocaleSwitcher`, `brandFromConfig` y `applyBrand`                                                                                                      |
| `@josepanz/konnectere-auth-web`                                                                                             | 1.1.0                | Sin provider propio; exporta `authMessages`, `useAuthT`, `authText`                                                                                                       |
| `@josepanz/konnectere-admin-web`                                                                                            | 1.2.0                | Pantallas de auditoría (eventos, cambios, historial, integridad, rutas lazy), `RecordHistoryButton`. Namespace `admin`; exporta `adminMessages`, `useAdminT`, `adminText` |
| `@josepanz/konnectere-crm-web`                                                                                              | 1.1.0                | Namespace `crm`; exporta `crmMessages`, `useCrmT`, `crmText`                                                                                                              |
| `@josepanz/konnectere-content-web`                                                                                          | 1.5.0                | Motor de reglas: Reglas, editor con vista previa y prueba, Ejecuciones. Namespace `content`; exporta `contentMessages`, `useContentT`, `contentText`                      |
| `konnectere-shell` (imagen `ghcr.io/josepanz/konnectere-shell`)                                                             | 1.5.4                | `BRAND`/`BRAND_URL`, `DEFAULT_LOCALE`, `SUPPORTED_LOCALES`, `I18N_OVERRIDES_URL`; selector de idioma; navegación re-traducible                                            |
| `konnectere-auth-bff`                                                                                                       | 1.7.1                | Seed con `content:rules.read\|write` en `content-manager`; eventos de seguridad y data-audit de identidad                                                                 |
| `konnectere-admin-bff`                                                                                                      | 1.4.1                | Centro de auditoría: `/audit/*`, ingest, fuente guardian                                                                                                                  |
| `konnectere-crm-bff`                                                                                                        | 1.5.1                | Declara y emite eventos `crm.*` por `event_outbox`; data-audit, relay y `PERMISSION_DENIED`                                                                               |
| `konnectere-content`                                                                                                        | 1.9.1                | Motor de reglas: `events/emit`, `events/definitions`, `/admin/rules`, `/admin/emissions`, reglas por defecto y restore                                                    |

#### Kit para sistemas nuevos (canal `beta`, rama `develop`)

Todavía sin release estable; se publica en `beta` desde `develop`:

| Repo / paquete                          | Versión en `develop`   | Novedad                                                                                                                                                   |
| --------------------------------------- | ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@josepanz/konnectere-bff-kit`          | 1.14.0-beta.3          | `ProxyModule` y plantilla `bff-proxy` (beta.1), subpath `./m2m` con el verificador del core (beta.1), `TelemetryModule` y `./telemetry/register` (beta.3) |
| `@josepanz/konnectere-contracts`        | 1.14.0-beta.3          | `createPermissionMapper`/`parsePermissionMapConfig` (beta.1)                                                                                              |
| `@josepanz/konnectere-allinone` (nuevo) | 1.14.0-beta.3          | Host de un solo proceso, bin `knx-allinone`, ejemplos en `packages/allinone/deploy/`                                                                      |
| `@josepanz/konnectere-e2e-kit` (nuevo)  | 1.14.0-beta.3          | Kit de Playwright; en esta rama además `revealNavItem`, credenciales `undefined` ignoradas y `E2E_PORT`/`E2E_REMOTE_PORT`                                 |
| Scripts de platform                     | 1.14.0-beta.1 a beta.3 | `knx:new` (wizard), `knx:config`, `knx:brand import` (beta.1), `knx:crud` (beta.2)                                                                        |
| `konnectere-auth-bff`                   | 1.8.0-beta.2           | Preset `guardian`, `PERMISSIONS_MAP`, `createApp` para `allinone`, refresh M2M para el BFF proxy                                                          |

El shell instala `content-web` 1.5.0 en sus tres ramas: `master` 1.5.4 (canal `latest`), `qa` 1.3.0-next.9 (`next`) y `develop` 1.3.0-beta.7 (`beta`). Los BFF con imagen (`auth-bff`, `admin-bff`, `crm-bff`, `content`) y el shell invalidan a diario la capa `apk upgrade` con `OS_PATCH_EPOCH` para que Trivy image vea los parches del SO publicados después de la imagen base.

Notas:

- Las imágenes de BFF usan `node:${NODE_VERSION}-alpine` con `NODE_VERSION=24` y `PNPM_VERSION=12.29.0` como `ARG` ([`templates/docker/Dockerfile.bff`](../../templates/docker/Dockerfile.bff)).
- Los paquetes son **privados** (GitHub Packages). Ningún `.npmrc` del repo guarda el token. En local se pasa por variable de entorno y nunca se escribe a disco:

  ```bash
  env "npm_config_//npm.pkg.github.com/:_authToken=$(gh auth token)" pnpm install
  ```

  En PowerShell: `${env:npm_config_//npm.pkg.github.com/:_authToken} = (gh auth token)` antes de `pnpm install`.

---

## De cero a ecosistema corriendo en local

Este procedimiento levanta la infraestructura, los BFF y los MFE en local. Todo es DEV-ONLY.

### Paso 1. Clonar los repositorios

Clonar los 11 repos en una misma carpeta:

```bash
mkdir konnectere && cd konnectere
for r in platform ui shell auth-web auth-bff admin-web admin-bff crm-web crm-bff content content-web; do
  gh repo clone josepanz/konnectere-$r
done
```

Cada repo se trabaja desde `develop` (ver [flujo de ramas](#gitflow-ramas-y-releases)).

### Paso 2. Instalar y verificar la plataforma

```bash
cd konnectere-platform
nvm use                     # Node 24 (.nvmrc)
corepack enable             # activa pnpm 12.29.0 desde packageManager
env "npm_config_//npm.pkg.github.com/:_authToken=$(gh auth token)" pnpm install
pnpm verify                 # lint, typecheck, test, build y términos prohibidos
```

### Paso 3. Levantar la infraestructura

```bash
cd konnectere-platform
cp compose/.env.example compose/.env
docker compose -f compose/docker-compose.yml --profile infra --profile idp --profile mail up -d
```

Perfiles de `compose/docker-compose.yml`: `infra` (Postgres y Redis), `idp` (Keycloak con el realm `konnectere`), `mail` (Mailpit), `content` (`konnectere-content` y su migración) y `all`. Para el servicio de contenido agregar `--profile content`.

Puntos de acceso locales:

- Keycloak en `http://localhost:8081`, realm `konnectere`. Las credenciales de la consola de administración están en `compose/.env`.
- Postgres crea una base por BFF (`konnectere_auth`, `konnectere_admin`, `konnectere_crm`, `konnectere_content`). El script de inicialización solo corre con un volumen nuevo; en un volumen existente hay que crear la base a mano (`CREATE DATABASE konnectere_content`).
- Redis en `localhost:6379`. Mailpit: SMTP en `1025`, UI y API en `8025`.
- Los usuarios demo del realm están documentados en el README de `konnectere-platform`. Son solo para desarrollo.

### Paso 4. Levantar los BFF

Un BFF por vez, cada uno desde su repo. Cada uno tiene `.env.template` con los valores de desarrollo: se copia a `.env`, que no se commitea.

El flujo verificado en `konnectere-crm-bff` (puerto 3003):

```bash
cd konnectere-crm-bff
cp .env.template .env
env "npm_config_//npm.pkg.github.com/:_authToken=$(gh auth token)" pnpm install
pnpm db:migrate             # prisma migrate deploy
pnpm build && pnpm db:seed  # datos demo ficticios
pnpm dev                    # http://localhost:3003/api/crm/v1/health
```

Orden recomendado: `konnectere-auth-bff` (3001) primero, porque emite la sesión que usan los demás. Después `konnectere-admin-bff` (3002), `konnectere-crm-bff` (3003) y `konnectere-content` (3004). La sección de desarrollo local y las variables de entorno de cada BFF están en su README.

### Paso 5. Levantar el shell y los MFE

Para ver la composición completa, levantar el shell:

```bash
cd konnectere-shell
pnpm dev                    # vite, http://localhost:5173
# o con datos simulados (MSW), sin BFF:
pnpm dev:mocks
```

Cada MFE también corre standalone con su configuración de desarrollo (`vite.dev.config.ts`):

```bash
cd konnectere-crm-web
pnpm dev                    # vite --config vite.dev.config.ts
```

Las pantallas, rutas y configuración runtime de cada web están en sus guías (ver [Guías por repositorio](#guías-por-repositorio)).

### Paso 6. Verificar

- `http://localhost:5173` carga el shell. Sin sesión, el shell pide iniciar sesión (detalle en la guía del shell).
- Iniciar sesión con un usuario demo del realm. Sin el permiso correspondiente, las pantallas muestran su estado de sin permiso (ver `pantallas.md` de cada web).
- Ejecutar `pnpm verify` en cada repo antes de abrir un PR.

---

## Crear un BFF nuevo

Un BFF nuevo se crea desde las plantillas de `konnectere-platform` con `scripts/sync-templates.mjs`. El script copia CI/CD, Docker, k8s, docs y reglas de agentes al repo destino.

### Sintaxis y flags

```bash
node konnectere-platform/scripts/sync-templates.mjs <ruta-del-repo> --kind bff \
  --module <id> [--name <repo>] [--migrate] [--dry-run]
```

| Flag                   | Efecto                                                                                                                                                                                                                                                                      |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--kind web\|lib\|bff` | Tipo de repo. Obligatorio.                                                                                                                                                                                                                                                  |
| `--module <id>`        | Módulo para k8s y `MODULE_ID` del Dockerfile. Si falta, se toma de `ARG MODULE_ID` del Dockerfile existente o del nombre `konnectere-<modulo>-bff`. Un `bff` sin módulo inferible falla.                                                                                    |
| `--name <repo>`        | Reemplaza el nombre en k8s y en `{{REPO_NAME}}`.                                                                                                                                                                                                                            |
| `--migrate`            | Activa las migraciones de Prisma como Job: imagen `<repo>-migrate`, componente `k8s/components/migrate`, espera del Job en `deploy.yml` y job `image-smoke` en CI. Solo para `bff`. Se detecta solo si el Dockerfile tiene el target `migrate` o existe `job-migrate.yaml`. |
| `--mfe`                | El repo es un MFE (`lib` o `web`): agrega `mfe-notify.yml` y `scripts/mfe/notify.mjs`. No aplica a `bff`.                                                                                                                                                                   |
| `--shell`              | El repo es el shell (`web`): agrega `mfe-bump.yml`, `mfe-drift-report.yml`, `platform-verify.yml` y `scripts/mfe/*`.                                                                                                                                                        |
| `--dry-run`            | Lista lo que escribiría sin tocar archivos.                                                                                                                                                                                                                                 |

`--mfe` y `--shell` son excluyentes. Un archivo con la marca `konnectere:keep` no se sobrescribe. Las plantillas de `.npmrc`, `pnpm-workspace.yaml`, `bundle-budget.json`, `.gitleaks.toml`, `.trivyignore`, `.jscpd.json` y `sonar-project.properties` solo se crean si no existen.

Ejemplo, BFF de un módulo `inventory` con migraciones:

```bash
node konnectere-platform/scripts/sync-templates.mjs ../konnectere-inventory-bff \
  --kind bff --module inventory --migrate --dry-run     # revisar primero
node konnectere-platform/scripts/sync-templates.mjs ../konnectere-inventory-bff \
  --kind bff --module inventory --migrate
```

### Pasos posteriores

1. Crear el repo en GitHub, cargar el secret de paquetes y habilitar la seguridad:

   ```bash
   gh repo create josepanz/konnectere-inventory-bff --private --source . --description "..."
   printf '%s' "$(gh auth token)" | gh secret set PACKAGES_TOKEN -R josepanz/konnectere-inventory-bff
   node konnectere-platform/scripts/enable-security-features.mjs konnectere-inventory-bff
   ```

   Detalle en [Onboarding de un repo nuevo](https://github.com/josepanz/konnectere-platform#onboarding-de-un-repo-nuevo).

2. Implementar el BFF con `@konnectere/bff-kit`: `SessionModule.forRoot(sessionOptionsFromEnv())`, `SessionGuard`, `@RequirePermissions(...)`, `ProblemDetailsFilter` y `RequestIdMiddleware`.
3. Definir los permisos `<modulo>:<recurso>.<accion>` en el proveedor de identidad o en la base de `auth-bff`.
4. Publicar `master` primero, y después `qa` y `develop` (ver [Primer release de un paquete nuevo](#primer-release-de-un-paquete-nuevo)).

---

## Crear un MFE nuevo

Un MFE nuevo es un repo `konnectere-<mod>-web` (UI) y, si tiene datos propios, su `konnectere-<mod>-bff`. El ejemplo sigue el README de `konnectere-platform` ("Crear un MFE nuevo en 3 pasos") y el código de los MFE existentes.

### 1. Crear el repo y sincronizar plantillas

```bash
gh repo create josepanz/konnectere-inventory-web --private --description "MFE de inventario"
node konnectere-platform/scripts/sync-templates.mjs ../konnectere-inventory-web --kind web --mfe
```

Para una librería compartida en vez de una app, usar `--kind lib --mfe`. El script agrega CI, Docker, `mfe-notify.yml` y `scripts/mfe/notify.mjs`.

### 2. Package y manifest

El `package.json` del MFE publica el paquete con scope `@josepanz` y exporta el módulo:

```json
{
  "name": "@josepanz/konnectere-inventory-web",
  "version": "1.0.0",
  "type": "module",
  "main": "./dist/index.js",
  "types": "./dist/index.d.ts",
  "exports": { ".": { "types": "./dist/index.d.ts", "import": "./dist/index.js" } },
  "publishConfig": { "registry": "https://npm.pkg.github.com", "access": "restricted" },
  "peerDependencies": {
    "@konnectere/contracts": "^1.3.1",
    "@konnectere/ui": "^1.1.0",
    "@konnectere/auth-web": "^1.1.0",
    "react": "^19.2.0",
    "react-router": "^8.5.0"
  }
}
```

El manifest se define con `defineModule` (de `@konnectere/contracts`). Rutas, navegación y permisos viven ahí:

```ts
import { defineModule } from '@konnectere/contracts';

export default defineModule({
  id: 'inventory',
  displayName: 'Inventario',
  version: '1.0.0',
  basePath: '/inventory',
  navigation: [
    {
      id: 'items',
      label: 'Artículos',
      path: '/inventory/items',
      icon: 'package',
      permission: 'inventory:items.read',
    },
  ],
  routes: {
    private: [{ path: 'items', lazy: () => import('./pages/items') }],
  },
  permissions: ['inventory:items.read', 'inventory:items.write'],
});
```

Reglas:

- `permissions` declara todos los permisos que el MFE usa. Cada uno sigue `<modulo>:<recurso>.<accion>`.
- `navigation[].permission` oculta la entrada del menú a quien no la tiene.
- Las rutas `private` requieren sesión. Cómo las protege el shell está en su guía.

Los textos visibles van en un catálogo propio (`defineMessages`), no en el manifest: así el shell puede traducir la navegación y el operador renombrarla sin recompilar. El patrón completo, con ejemplo, está en [Internacionalización y marca propia](#internacionalización-y-marca-propia).

### 3. Registrarlo en el shell

El shell no conoce a los MFE de antemano. El único punto de registro en build-time es `src/modules/registry.ts` del shell, que exporta `registeredModules`. El CLI edita ese archivo entre marcadores:

```ts
// src/modules/registry.ts (konnectere-shell)
// mfe:imports:start
import { adminModule } from '@konnectere/admin-web';
// mfe:imports:end

export const registeredModules: readonly KonnectereModule[] = [
  authModule,
  // mfe:modules:start
  adminModule,
  // mfe:modules:end
];
```

El CLI también mantiene las fuentes de Tailwind de cada MFE (`mfe:sources`). Sus comandos son `pnpm mfe:add|remove|list|sync-channel` (`scripts/mfe/cli.mjs`). El argumento es el **id del módulo**: `inventory` instala `@konnectere/inventory-web`, que sale de `@josepanz/konnectere-inventory-web`.

Dos formas de registrar, según el caso:

**a) Build-time (por defecto).** Instala la dependencia npm en la versión del canal y escribe el import y el registro:

```bash
cd konnectere-shell
pnpm mfe:add inventory                          # canal por defecto; --channel beta|next|latest
pnpm mfe:list                                   # MFE registrados y su canal
pnpm mfe:sync-channel next                      # alinea todos los MFE al dist-tag del canal
```

Si el dist-tag del canal no existe, `mfe:add` usa `latest` y avisa que hay que correr `mfe:sync-channel` cuando el canal se publique.

**b) Module Federation en runtime (opcional).** El shell carga el `remoteEntry.js` del MFE sin instalarlo ni hacer rebuild. El MFE publica `dist-remote/` (script `build:remote`). El CLI escribe la entrada en `k8s/overlays/<env>/remotes.json`:

```bash
pnpm mfe:add inventory --mode remote --url <url-del-remoteEntry> --env develop
```

Para que el shell use ese modo hay que arrancarlo con `MF_ENABLED` y `REMOTES_URL` configurados. El detalle de la resolución build-time frente a remote, con su fallback, está en la guía de implementación del shell.

Para quitar un MFE: `pnpm mfe:remove inventory` (con `--mode remote --env <ambiente>` si era remoto).

### 4. Permisos y BFF

- Definir los permisos `inventory:items.read` e `inventory:items.write` en el proveedor de identidad o en la base de `auth-bff` (ver [Proveedores de identidad](#proveedores-de-identidad)).
- En el BFF: `@RequirePermissions('inventory:items.read')` sobre cada endpoint. `platform:admin` concede todo.
- Si el MFE no tiene BFF, sus pantallas no llaman a ningún `/api/<modulo>/v1`.

### 5. Verificar

```bash
cd konnectere-inventory-web
pnpm verify                         # lint, typecheck, test, build, build:remote, check:size, verify:forbidden
cd ../konnectere-shell
pnpm dev                            # el MFE aparece en la navegación si el usuario tiene el permiso
```

---

## Internacionalización y marca propia

Desde `@konnectere/ui` 1.1.0 el ecosistema trae i18n (`es` por defecto y `en`) y marca propia desde configuración, sin recompilar ninguna imagen. Cada pieza tiene un dueño:

| Pieza                                                                                                                           | Dueño                                        | Qué hace                                                                                                                                                       |
| ------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| API de i18n y de marca (`defineMessages`, `I18nProvider`, `useT`, `useI18n`, `LocaleSwitcher`, `brandFromConfig`, `applyBrand`) | `konnectere-ui`                              | Un solo `I18nProvider`; claves planas `seccion.clave` por namespace; interpolación `{nombre}`, plurales y overrides. Valida la marca con rigor (colores, URLs) |
| Catálogos `es`/`en` y hook propio (`authMessages`/`useAuthT`, `adminMessages`, `crmMessages`, `contentMessages`)                | cada MFE (`auth`, `admin`, `crm`, `content`) | Todos los textos y `aria-label` de sus pantallas. Exportan además `xxxText(locale, clave)` para armar la navegación del manifest                               |
| Configuración, provider único, selector de idioma, marca, overrides y re-traducción de la navegación                            | `konnectere-shell`                           | Lee `BRAND`/`BRAND_URL`, `DEFAULT_LOCALE`, `SUPPORTED_LOCALES` e `I18N_OVERRIDES_URL`; textos propios en el namespace `shell`                                  |

Los paquetes web 1.1 (`auth`, `admin`, `crm`) y `content-web` 1.4 **dejaron de exportar** su propio `I18nProvider`, `messagesFor` y `catalogs`: usan el provider de `@konnectere/ui`. Un MFE que se monte solo (desarrollo o standalone) debe montar uno.

### Flujo de arranque del shell

```mermaid
flowchart TD
  ENV["window.__KNX_ENV__<br/>(env.js generado desde variables o ConfigMap)"] --> RE["readEnv: zod valida BRAND, BRAND_URL,<br/>DEFAULT_LOCALE, SUPPORTED_LOCALES, I18N_OVERRIDES_URL"]
  RE -- "inválido" --> FATAL["Error fatal con el detalle por variable"]
  RE --> PAR{"carga en paralelo"}
  PAR --> BR["Marca: BRAND inline (gana)<br/>o fetch de BRAND_URL (timeout 5 s)"]
  PAR --> OV["Overrides: fetch de I18N_OVERRIDES_URL<br/>(timeout 5 s)"]
  BR --> VB["brandFromConfig valida<br/>applyBrand: CSS, título, favicon, fuente"]
  VB -- "error" --> DB["log y marca por defecto (DEFAULT_BRAND)"]
  OV -- "error o forma inválida" --> NO["log y textos base"]
  VB --> LOC
  DB --> LOC
  NO --> LOC
  OV --> LOC["Idioma inicial: elección guardada (knx_locale),<br/>DEFAULT_LOCALE, idioma del navegador, es"]
  LOC --> BOOT["bootstrap: valida manifests y ejecuta init(ctx)<br/>con ctx.i18n.locale"]
  BOOT --> IDX["indexNavLabels: clave de catálogo<br/>de cada label de navegación"]
  IDX --> UI["I18nProvider(locale, supportedLocales, overrides) + ThemeProvider<br/>MainLayout re-traduce nombres y menú al cambiar de idioma"]
```

Fallar en la marca o en los overrides nunca impide el arranque: se registra en consola y se sigue con los valores por defecto.

### Configuración del shell

| Clave (`window.__KNX_ENV__`, variable del contenedor y clave del ConfigMap) | Default                                            | Descripción                                                                                        |
| --------------------------------------------------------------------------- | -------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `BRAND`                                                                     | —                                                  | Marca inline: objeto JSON (en `env.js`) o texto JSON (variable de entorno). Gana sobre `BRAND_URL` |
| `BRAND_URL`                                                                 | —                                                  | URL de un JSON de marca (por ejemplo `/config/brand.json`)                                         |
| `DEFAULT_LOCALE`                                                            | idioma del navegador si está soportado, si no `es` | Idioma inicial. La elección guardada por el usuario gana                                           |
| `SUPPORTED_LOCALES`                                                         | `es,en` más los idiomas de los overrides           | CSV de idiomas del selector                                                                        |
| `I18N_OVERRIDES_URL`                                                        | —                                                  | URL de un JSON `{ idioma: { namespace: { clave: texto } } }`                                       |
| `CSP_EXTRA_ORIGINS`                                                         | —                                                  | Si los JSON, el logo o la fuente están en otro origen, agregarlo aquí                              |

El contenedor publica `/etc/knx/branding/brand.json` y `/etc/knx/branding/i18n-overrides.json` como `/config/brand.json` y `/config/i18n-overrides.json`. En k8s los monta el ConfigMap **opcional** `konnectere-shell-branding` (ejemplos en `k8s/examples/branding/` del shell). Detalle en la [guía de configuración del shell](https://github.com/josepanz/konnectere-shell/blob/develop/docs/guide/configuracion.md).

### Paso a paso: marca y textos propios de una organización

1. Escribir `brand.json`. Sólo `id` (kebab-case) y `name` son obligatorios:

   ```json
   {
     "id": "acme",
     "name": "Acme",
     "title": "Acme Portal",
     "logoUrl": "https://cdn.acme.example/logo.svg",
     "logoDarkUrl": "https://cdn.acme.example/logo-dark.svg",
     "faviconUrl": "https://cdn.acme.example/favicon.png",
     "light": { "primary": "oklch(0.55 0.2 260)", "primary-foreground": "#ffffff" },
     "dark": { "primary": "oklch(0.7 0.15 260)" },
     "base": { "radius": "0.5rem" }
   }
   ```

   Colores sólo `#hex`, `oklch()`, `oklab()`, `rgb()`, `hsl()`; ningún valor admite `;`, `{`, `}`, `<` ni `url(`; las URLs son `https:`, una ruta del mismo origen o `data:image/`. Con una marca de la config el selector de marcas se oculta: la identidad la fija el operador.

2. Escribir `i18n-overrides.json`. El primer nivel es el idioma, el segundo el namespace (`shell`, `ui`, `auth`, `admin`, `crm`, `content`) y el tercero la clave del catálogo:

   ```json
   {
     "es": {
       "crm": { "nav.contacts": "Clientes", "contacts.title": "Clientes" },
       "shell": { "nav.home": "Portada", "modules.crm": "Relación con clientes" }
     },
     "en": { "crm": { "nav.contacts": "Customers" } }
   }
   ```

   Las claves están en `src/i18n/` de cada paquete (`messages.ts`; en `content-web`, `catalog-es.ts` y `catalog-en.ts`). `shell.modules.<id>` renombra un módulo.

3. Publicarlos (ConfigMap `konnectere-shell-branding` o montaje en `/etc/knx/branding/`) y configurar el shell:

   ```yaml
   BRAND_URL: /config/brand.json
   DEFAULT_LOCALE: es
   SUPPORTED_LOCALES: es,en
   I18N_OVERRIDES_URL: /config/i18n-overrides.json
   ```

4. Reiniciar el pod (`env.js` se genera al arrancar). Verificar: la pestaña muestra el título, `<html data-knx-brand>` es el `id`, el menú muestra los nombres nuevos y el selector de idioma (barra superior) cambia todo al instante.

### Cómo se re-traduce la navegación

Los manifests arman su navegación en `init(ctx)` con el idioma inicial y dejan el texto ya resuelto. Sin cambiar los paquetes, el shell busca ese texto en el catálogo registrado con el `id` del módulo como namespace (prefiere claves `nav.*`), recuerda la clave y la vuelve a resolver en cada render con el idioma activo y los overrides del operador. Un label que no sale de un catálogo se muestra tal cual. Por eso **el namespace de textos de un MFE debe ser su `id`**.

### Patrón para un MFE nuevo

1. Catálogo con `es` (texto original) y `en`, claves planas, mismos placeholders:

   ```ts
   // src/i18n/messages.ts
   import { defineMessages } from '@konnectere/ui';

   export const inventoryMessages = defineMessages('inventory', {
     es: {
       'nav.items': 'Artículos',
       'items.title': 'Artículos',
       'items.count.one': '{count} artículo',
       'items.count.other': '{count} artículos',
     },
     en: {
       'nav.items': 'Items',
       'items.title': 'Items',
       'items.count.one': '{count} item',
       'items.count.other': '{count} items',
     },
   });
   ```

2. Hook propio que **referencia el catálogo** (el bundler poda módulos con efectos; `sideEffects` es sólo CSS) y helper para la navegación:

   ```ts
   // src/i18n/use-inventory-t.ts
   import { useT } from '@konnectere/ui';
   import { inventoryMessages } from './messages';

   export const useInventoryT = () => useT(inventoryMessages.ns);

   // src/i18n/i18n.ts: texto fuera de React (navegación del manifest)
   export function inventoryText(locale: string, key: string): string {
     const base = locale.toLowerCase().split('-')[0] ?? 'es';
     const { messages } = inventoryMessages;
     return messages[locale]?.[key] ?? messages[base]?.[key] ?? messages.es?.[key] ?? key;
   }
   ```

3. En el manifest, `label: inventoryText(ctx.i18n?.locale ?? 'es', 'nav.items')` dentro de `init(ctx)`; en las pantallas, `const t = useInventoryT(); t('items.title')`; fechas y números con `useI18n().formatDate/formatNumber`.
4. Exportar `inventoryMessages`, `useInventoryT` e `inventoryText` desde `src/index.ts`. **No** exportar un provider propio.
5. En desarrollo (`dev/main.tsx`) montar el provider único y el selector:

   ```tsx
   import { I18nProvider, LocaleSwitcher, ThemeProvider } from '@konnectere/ui';

   createRoot(root).render(
     <ThemeProvider>
       <I18nProvider>
         <App /> {/* incluye <LocaleSwitcher /> en el encabezado */}
       </I18nProvider>
     </ThemeProvider>,
   );
   ```

6. Tests: paridad de claves y placeholders `es`/`en` (como en `crm-web`) y al menos un render con `locale: 'en'`.

Las plantillas de este repo (`sync-templates --mfe`) generan CI, Docker, release y documentación; con `--scaffold --module <mod>` agregan además un MFE vacío (manifest con `defineModule`, Vite lib + remote, tsconfig, tests) listo para las pantallas de `pnpm knx:crud`. El `dev/main.tsx` y la UI propia se arman con el patrón anterior.

---

## Gitflow, ramas y releases

### Ramas

| Rama                    | Propósito                                                         |
| ----------------------- | ----------------------------------------------------------------- |
| `master`                | Producción. Nunca `main`.                                         |
| `qa`                    | Pre-producción. Publica el canal `next`.                          |
| `develop`               | Integración. Publica el canal `beta`.                             |
| `feature/*`, `bugfix/*` | Desde `develop` hacia `develop`.                                  |
| `release/*`             | Desde `develop` hacia `qa` y luego `master`.                      |
| `hotfix/*`              | Desde `master` hacia `master`, con back-merge a `qa` y `develop`. |

Detalle en [ADR 0007](../adr/0007-gitflow-release.md) y [CONTRIBUTING.md](../../CONTRIBUTING.md).

Las ramas largas no se borran al mergear (`delete_branch_on_merge=false`, fijado por `enable-security-features.mjs`). Las ramas cortas se borran a mano o con `gh pr merge --delete-branch`. Los PR se mergean con **merge commit**: squash y rebase están deshabilitados.

### Conventional Commits

Los mensajes siguen Conventional Commits. `commitlint` y husky los validan en local. La configuración base es `@commitlint/config-conventional`, con el header limitado a 100 caracteres. semantic-release calcula la versión a partir de los tipos. Los commits `chore(mfe): ...` de la propagación cuentan como patch.

### Canales de semantic-release

Plantillas: `templates/release/release.config.cjs` (apps y BFF) y `templates/release/release-lib.config.cjs` (librerías).

| Rama      | Canal npm (dist-tag) | Canal Docker | Ejemplo de versión |
| --------- | -------------------- | ------------ | ------------------ |
| `master`  | `latest`             | `latest`     | `1.2.0`            |
| `qa`      | `next`               | `next`       | `1.2.1-next.1`     |
| `develop` | `beta`               | `beta`       | `1.2.1-beta.3`     |

Las imágenes Docker usan la misma convención: cada push publica el tag del canal y el tag con la versión. No se publican tags por nombre de rama.

Las versiones antiguas con `-rc.N` y `-dev.N` quedan como histórico (ADR 0007, revisión 2026-12-12).

### Promoción del shell entre ramas largas

En el shell, `develop`, `qa` y `master` difieren a propósito en `package.json`, `pnpm-lock.yaml` y `CHANGELOG.md` (versión, MFE del canal y notas de release). Un PR normal de promoción arrastra esos tres archivos del origen y mete betas en qa y master. Por eso el shell **no promueve con un PR a mano** ([ADR 0015](../adr/0015-promocion-del-shell-y-guarda-de-canal.md)):

- Workflow `MFE promote` (`mfe-promote.yml`, `workflow_dispatch`): elegir `develop-to-qa`, `qa-to-master`, `master-to-qa` o `qa-to-develop`. Corta `prom/<origen>-to-<destino>` desde el destino, mergea el origen, restaura los tres archivos del destino y abre el PR. Se mergea con merge commit. Local: `node scripts/mfe/promote.mjs --from develop --to qa`.
- Guarda de canal: paso del job `verify` de `ci.yml` en PRs hacia `qa` y `master` (así lo cubre el check requerido, sin tocar rulesets). Falla si el PR cambia un `@konnectere/*-web` a otro canal (`qa` no acepta `-beta`; `master` sólo estables).
- GitLab: `.gitlab/ci/mfe-promote.yml` trae el job `mfe-channel-guard` (MRs hacia qa/master) y el job manual `mfe-promote` ("Run pipeline" con `PROMOTION`; `promote.mjs --provider gitlab` abre el MR por push options; requiere `MFE_BUMP_TOKEN`).
- Ambos salen de `sync-templates --kind web --shell`. Un merge driver `ours` no sirve: GitHub hace el merge en el servidor y no lo respeta.
- `pnpm mfe:sync-channel` y el reporte de atraso eligen la versión **más nueva por semver** entre el canal pedido y los más estables (`beta` = max(beta, next, latest), `next` = max(next, latest), `latest`), para no bajar a un `next` viejo frente a un `latest` más nuevo.

### Primer release de un paquete nuevo

El primer release crea el paquete en GitHub Packages. Si `master`, `qa` y `develop` publican a la vez, GitHub responde `409`. Por eso se pushea **`master` primero**, y `qa` y `develop` después. El paso de publicación reintenta con backoff exponencial (`scripts/publish-with-retry.mjs`).

### Ciclo de una feature

```mermaid
flowchart LR
  F["feature/* o bugfix/*"] -- "PR, merge commit" --> D["develop<br/>beta"]
  D -- "release/* PR" --> Q["qa<br/>next"]
  Q -- "PR de promoción, merge commit" --> M["master<br/>latest"]
  H["hotfix/*"] -- "PR" --> M
  M -. "back-merge" .-> Q
  Q -. "back-merge" .-> D
```

---

## Propagación de MFE al shell

Un release de MFE **no** toca el shell por defecto. La propagación es opt-in por PR, con palabras clave entre corchetes (sin distinguir mayúsculas) en el título, la descripción del PR mergeado o cualquiera de sus commits. Detalle y motivos en [ADR 0011](../adr/0011-propagacion-mfe-al-shell.md).

| Palabra clave             | Efecto                                                            |
| ------------------------- | ----------------------------------------------------------------- |
| `[auto-merge]`            | Abre un PR en el shell que se mergea solo cuando pasan los checks |
| `[mr]` o `[pr]`           | Abre un PR en el shell para revisión                              |
| `[skip]` o `[no-install]` | No hace nada y anula cualquier otra palabra                       |
| (ninguna)                 | No hace nada                                                      |

En `latest` (master), `[auto-merge]` pasa a `[mr]`. Destino en el shell: beta/develop a `develop`, next/qa a `qa`, latest/master a `master`.

Flujo:

```mermaid
sequenceDiagram
  participant MFE as Repo MFE
  participant GH as GitHub Actions (MFE)
  participant SH as Repo shell
  MFE->>GH: merge a develop, qa o master
  GH->>GH: workflow Release (semantic-release)
  GH->>GH: mfe-notify.yml (workflow_run)
  GH->>SH: repository_dispatch mfe-release
  SH->>SH: mfe-bump.yml instala el MFE y abre PR<br/>o auto-merge según palabra clave
```

Si el MFE no está registrado en el shell, `mfe-bump` falla con un mensaje: hay que correr `pnpm mfe:add` primero.

Reporte de atraso (apagado por defecto): en el shell, `gh variable set MFE_DRIFT_REPORT -b true -R josepanz/konnectere-shell`. `mfe-drift-report.yml` corre los lunes, compara la versión instalada con el dist-tag del canal de cada rama y mantiene un issue `mfe-drift`.

---

## CI/CD en GitHub

Los workflows son plantillas de `templates/github/workflows/`. Cada repo copia las que le corresponden con `sync-templates`.

### Workflows y jobs

| Workflow                          | Disparo                                                   | Jobs                                                                                                                                                                                                                      |
| --------------------------------- | --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ci-web.yml` (MFE web)            | `push` y `pull_request`                                   | `security` (reutilizable), `verify` (instalar, auditoría, lint, typecheck, test con cobertura, build, build remote, presupuesto de bundle, reporte), `e2e` (Playwright; solo en PR y en push a `qa`/`master`)             |
| `ci-lib.yml` (librería o MFE lib) | `push` y `pull_request`                                   | `security`, `verify` (igual que web, sin E2E)                                                                                                                                                                             |
| `ci-bff.yml` (BFF)                | `push` y `pull_request`                                   | `security`, `verify` (auditoría, lint, typecheck, test, build), `image-smoke` (build de imágenes runtime y migrate, migraciones contra Postgres dos veces para comprobar idempotencia, runtime sano con acceso a la base) |
| `security.yml`                    | `workflow_call`                                           | `scan` (gitleaks, Trivy `fs`, jscpd), `codeql`, `dependency-review`, `sonarcloud`. Ver [Seguridad en CI](#seguridad-en-ci-job-security-y-toggles)                                                                         |
| `release-app.yml` (apps y BFF)    | `push` a `master`, `qa`, `develop`                        | `release` (semantic-release), `docker` (reutilizable), `deploy` (reutilizable)                                                                                                                                            |
| `release-lib.yml` (librerías)     | `push`                                                    | `release` (semantic-release y publicación del paquete)                                                                                                                                                                    |
| `docker.yml`                      | `workflow_call`                                           | `image`: construir, escanear con Trivy antes del push, publicar en `ghcr.io/josepanz/<repo>`. Con migraciones, también `<repo>-migrate`                                                                                   |
| `deploy.yml`                      | `workflow_call` y `workflow_dispatch`                     | `deploy`: verifica credenciales, prepara kubeconfig, fija la imagen con `kustomize edit set image` y aplica. Con migraciones, borra el Job anterior, lo aplica y espera `Complete` antes del rollout                      |
| `mfe-notify.yml`                  | `workflow_run` del workflow Release (MFE)                 | `notify`: detecta versión nueva y notifica al shell                                                                                                                                                                       |
| `mfe-bump.yml` (shell)            | `repository_dispatch` `mfe-release` y `workflow_dispatch` | `bump`: instala el MFE y abre PR o auto-merge                                                                                                                                                                             |
| `mfe-drift-report.yml` (shell)    | `schedule` semanal (lunes) y `workflow_dispatch`          | `drift`: compara versiones instaladas con dist-tags                                                                                                                                                                       |
| `dependabot-auto-merge.yml`       | `pull_request`                                            | `dependabot-auto-merge`: espera los checks y mergea parches y minors con merge commit; los majors nunca                                                                                                                   |
| `platform-verify.yml` (shell)     | `workflow_dispatch` y `pull_request`                      | `gitlab-ci` y `k8s`: verifica el ecosistema con los secrets del shell                                                                                                                                                     |

Los workflows de `konnectere-platform` son `ci.yml`, `release.yml`, `security.yml`, `gitlab-ci-verify.yml` y `k8s-verify.yml`. Los dos últimos ejecutan de verdad las plantillas de GitLab y de k8s contra un cluster kind con Postgres, Redis y Keycloak.

### Buenas prácticas aplicadas

- `concurrency` con `cancel-in-progress`, excepto en release y deploy.
- Caché de pnpm y de Docker (`type=gha`).
- Permisos mínimos por job. `security-events: write` solo donde se sube SARIF o se ejecuta CodeQL.
- E2E solo en PR y en push a `qa`/`master`, para cuidar los minutos del plan Free (2000 min/mes, ver el README de la plataforma).
- Sin `paths-ignore`: `verify` es un check requerido y debe reportarse siempre (también en PRs solo-docs).

### Secrets y variables

| Nombre                                                                                     | Tipo               | Uso                                                                        |
| ------------------------------------------------------------------------------------------ | ------------------ | -------------------------------------------------------------------------- |
| `PACKAGES_TOKEN`                                                                           | secret             | PAT con `read:packages` para instalar `@josepanz/*` en CI                  |
| `AUTOMERGE_TOKEN`                                                                          | secret (opcional)  | Permite que el auto-merge de Dependabot dispare el release                 |
| `KUBE_CONFIG_B64`                                                                          | secret             | Kubeconfig en base64 para `deploy`. Si falta, el job se omite con un aviso |
| `SONAR_TOKEN`, `SONAR_ORG`                                                                 | secret y variable  | SonarCloud (toggle `SECURITY_SONAR`)                                       |
| `SECURITY_CODEQL`, `SECURITY_DEPENDENCY_REVIEW`, `SECURITY_SARIF_UPLOAD`, `SECURITY_SONAR` | variables del repo | Toggles de seguridad. Ver la sección siguiente                             |
| `MFE_DRIFT_REPORT`                                                                         | variable           | Activa el reporte de atraso en el shell                                    |

Los secrets no se pueden usar en `if:` de un job o un step. El job de SonarCloud los mapea a `env` y un paso decide si corre.

---

## CI/CD en GitLab

La plantilla es `templates/gitlab/.gitlab-ci.yml`. Es el equivalente de los workflows de GitHub. `gitlab-ci-verify.yml` la valida con `gitlab-ci-local` (ver el README de la plataforma).

### Stages y jobs

Stages: `lint`, `security`, `test`, `build`, `release`, `docker`, `deploy`.

| Job                           | Stage             | Qué hace                                                                                                   |
| ----------------------------- | ----------------- | ---------------------------------------------------------------------------------------------------------- |
| `lint`                        | `lint`            | `pnpm lint` y `pnpm typecheck`                                                                             |
| `audit`                       | `lint`            | `pnpm audit --audit-level=high --prod=false`. Falla ante vulnerabilidades altas o críticas                 |
| `gitleaks`                    | `security`        | Escaneo de secretos (imagen oficial, sin caché)                                                            |
| `trivy:fs`                    | `security`        | Vulnerabilidades del lockfile, misconfig y secretos                                                        |
| `jscpd`                       | `security`        | Duplicación de código según `.jscpd.json`                                                                  |
| `sonarcloud`                  | `security`        | Solo con `SECURITY_SONAR=true`, `SONAR_TOKEN` y `SONAR_ORG`                                                |
| SAST (template de GitLab)     | `security`        | Con `SECURITY_SAST=true` o en proyectos públicos                                                           |
| `test`                        | `test`            | `pnpm test` con cobertura                                                                                  |
| `build`                       | `build`           | `pnpm build`, `pnpm build:remote` (si es MFE) y presupuesto de bundle. Artefactos `dist/` y `dist-remote/` |
| `release`                     | `release`         | `semantic-release` en `node:26-alpine`. Publica la versión por dotenv (`release.env`)                      |
| `docker`                      | `docker`          | Construye y publica la imagen por canal. Con migraciones, también `<imagen>-migrate`                       |
| `trivy:image`                 | `docker`          | Escanea la imagen publicada. Bloquea el deploy ante HIGH o CRITICAL con fix                                |
| `deploy:develop`, `deploy:qa` | `deploy`          | Despliegue automático en `develop` y `qa`                                                                  |
| `deploy:production`           | `deploy`          | Despliegue en `master` con `when: manual`                                                                  |
| `mfe-notify`, `mfe-bump`      | `.post` y `build` | Equivalentes a los de GitHub (`templates/gitlab/mfe-notify.yml` y `mfe-bump.yml`)                          |

Reglas:

- Sin pipelines duplicados: una rama con MR abierto solo corre el pipeline del MR.
- `interruptible: true` por defecto. Los jobs de release, docker, trivy:image y deploy no son interrumpibles.
- `HUSKY: '0'` en las variables: `prepare: husky` falla en la imagen alpine porque no hay git.
- El `.npmrc` del job se escribe en `$HOME` desde `NODE_AUTH_TOKEN`, no en el repo.

El job `.deploy` usa `alpine/k8s:1.33.5`, arma un kustomization envoltorio que referencia el overlay del ambiente y fija la imagen de la versión publicada. Si falta `KUBE_CONFIG_B64`, el job sale limpio con un aviso.

### Diagrama de stages

```mermaid
flowchart LR
  L["lint<br/>lint, typecheck, audit"] --> S["security<br/>gitleaks, trivy:fs, jscpd,<br/>sast, sonarcloud"]
  S --> T["test"]
  T --> B["build<br/>build, build:remote,<br/>bundle budget"]
  B --> R["release<br/>semantic-release"]
  R --> D["docker<br/>build, push, trivy:image"]
  D --> DP["deploy<br/>develop y qa auto,<br/>production manual"]
```

---

## Seguridad en CI: job security y toggles

El job `security` es el workflow reutilizable `security.yml`. Lo invocan `ci-web`, `ci-lib` y `ci-bff`. Decisión en [ADR 0014](../adr/0014-seguridad-en-ci-siempre-activo-vs-toggles.md).

### Siempre activo

Corre en cualquier visibilidad y falla ante hallazgos:

- **gitleaks** `8.30.1`: historial completo en `push` y rango `base..head` en PR. Binario oficial con sha256 fijado. Config en `.gitleaks.toml`.
- **Trivy** `fs` (vulnerabilidades del lockfile, misconfig de Dockerfile, k8s y compose, y secretos) con `--severity HIGH,CRITICAL --ignore-unfixed --exit-code 1`. En `docker.yml`, `image` escanea la imagen construida **antes** del push: si hay hallazgos no se publica nada. Excepciones en `.trivyignore`.
- **jscpd** `5.4.3`: duplicación con umbral 5 % según `.jscpd.json`.
- **ESLint** con `@josepanz/konnectere-eslint-config` (SonarJS, complejidad 15, `max-depth` 4, `max-params` 4, `max-lines-per-function` 80, `max-lines` 400).

### Toggles (gratis solo en repos públicos)

Cada job corre si `github.event.repository.private == false` **o** si la variable del repo vale `'true'`:

| Herramienta                                 | Público                                  | Privado                                  | Variable                                                       |
| ------------------------------------------- | ---------------------------------------- | ---------------------------------------- | -------------------------------------------------------------- |
| CodeQL (`javascript-typescript`, `actions`) | Sí                                       | Requiere GitHub Advanced Security (GHAS) | `SECURITY_CODEQL`                                              |
| dependency-review (solo PR, falla en high)  | Sí                                       | Requiere GHAS                            | `SECURITY_DEPENDENCY_REVIEW`                                   |
| Subida SARIF (Trivy, gitleaks)              | Sí                                       | Requiere GHAS                            | `SECURITY_SARIF_UPLOAD`                                        |
| SonarCloud                                  | Plan público                             | De pago                                  | `SECURITY_SONAR` + secret `SONAR_TOKEN` + variable `SONAR_ORG` |
| Secret scanning y push protection           | Lo activa `enable-security-features.mjs` | Requiere GHAS; el script no lo toca      | —                                                              |

Encender un toggle en un repo privado con GHAS:

```bash
gh variable set SECURITY_CODEQL --body true -R josepanz/<repo>
gh variable set SECURITY_DEPENDENCY_REVIEW --body true -R josepanz/<repo>
gh variable set SECURITY_SARIF_UPLOAD --body true -R josepanz/<repo>
gh variable set SECURITY_SONAR --body true -R josepanz/<repo>
gh variable set SONAR_ORG --body <organizacion> -R josepanz/<repo>
printf '%s' "<token>" | gh secret set SONAR_TOKEN -R josepanz/<repo>
```

Cambiar la visibilidad de un repo no requiere tocar el CI: los toggles siguen a `private`.

### GitLab

Stage `security`: gitleaks (imagen oficial), `trivy:fs` y `jscpd` siempre. `trivy:image` sobre la imagen publicada bloquea el deploy. SAST con `SECURITY_SAST=true` (o en proyecto público). `sonarcloud` con `SECURITY_SONAR=true`.

### Dependencias

- CI corre `pnpm audit --audit-level=high --prod=false`. Un advisory sin fix se ignora de forma justificada con `auditConfig.ignoreGhsas` (ver `templates/docs/SECURITY.md`).
- `pnpm-workspace.yaml` de los BFF fuerza `overrides: { effect: '>=3.22.1 <4' }` por GHSA-7589-6fvf-x4pw.
- Dependabot es semanal, apunta a `develop` y agrupa minor y patch. Ignora `@josepanz/*` y `@konnectere/*`. Ver [ADR 0012](../adr/0012-cadena-de-suministro.md).

---

## Docker

Las plantillas están en `templates/docker/`.

### Dockerfile de BFF (`Dockerfile.bff`)

Multi-stage con Node 24 alpine y pnpm 12.29.0. Targets:

| Target    | Contenido                                                                                                                                   | Comando                               |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- |
| `runtime` | Imagen mínima sin CLI de Prisma. `ENTRYPOINT` con `tini`, usuario `node`, `EXPOSE 3000` y `HEALTHCHECK` contra `/api/<MODULE_ID>/v1/health` | `node dist/main.js`                   |
| `migrate` | CLI de Prisma, `prisma/` y `prisma.config.ts`. `DATABASE_URL` llega por entorno                                                             | `prisma migrate deploy` (idempotente) |

Build de cada imagen:

```bash
docker build --target runtime -t ghcr.io/josepanz/konnectere-crm-bff:dev .
docker build --target migrate -t ghcr.io/josepanz/konnectere-crm-bff-migrate:dev .
```

Los paquetes privados entran por BuildKit como secret `npm_token` (`--secret id=npm_token,env=NODE_AUTH_TOKEN`), nunca como `ARG`.

En local conviene no construir imágenes si no hace falta: el disco se llena rápido. Las imágenes las construye CI.

### Dockerfile web (`Dockerfile.web`)

Build con Node 24 y runtime `nginxinc/nginx-unprivileged`, con `nginx.conf` de la plantilla. Sirve el build estático del shell o del MFE.

### Reglas

- Multi-stage. Sin tags `latest` en producción: las imágenes se publican con versión y canal.
- Los pins de imagen base van por `ARG`.

---

## Despliegue en Kubernetes

La base está en `templates/k8s/base/`. Kustomize compone la base, un overlay por ambiente y el componente de migraciones.

### Piezas

| Recurso                        | Archivo                                 | Detalle                                                                                                                                                                                                                                   |
| ------------------------------ | --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Deployment`                   | `deployment.yaml`                       | `replicas: 2`, `runAsNonRoot`, `readOnlyRootFilesystem`, `resources` obligatorios (requests 100m/128Mi, limits 500m/384Mi), `livenessProbe` y `readinessProbe`                                                                            |
| `Service`                      | `service.yaml`                          | Puerto 3000                                                                                                                                                                                                                               |
| `HorizontalPodAutoscaler`      | `hpa.yaml`                              | Escala según carga. HPA en lugar de escalado manual                                                                                                                                                                                       |
| `PodDisruptionBudget`          | `pdb.yaml`                              | Disponibilidad durante drenajes de nodos                                                                                                                                                                                                  |
| `ConfigMap` y `ServiceAccount` | `configmap.yaml`, `serviceaccount.yaml` | Configuración no secreta. Los secretos vienen de `<app>-secrets`                                                                                                                                                                          |
| `NetworkPolicy`                | `networkpolicy.yaml`                    | Ingress desde `ingress-nginx` (puertos 3000 y 8080) y desde pods con `app.kubernetes.io/part-of: konnectere` (M2M, puerto 3000). Egress a DNS (53), Redis (6379), Postgres (5432), puertos 8080, 8443 y 443, y pods del ecosistema (3000) |

La NetworkPolicy usa `matchExpressions` y no `matchLabels` en los selectores de pods. Kustomize `labels.includeSelectors` agrega el label `name` del repo a todo `matchLabels`, y el selector dejaría de abarcar a los demás servicios del ecosistema.

### Overlays

| Overlay                   | Namespace               | Rama      | Réplicas            |
| ------------------------- | ----------------------- | --------- | ------------------- |
| `k8s/overlays/develop`    | `konnectere-develop`    | `develop` | Base                |
| `k8s/overlays/qa`         | `konnectere-qa`         | `qa`      | Base                |
| `k8s/overlays/production` | `konnectere-production` | `master`  | 3, con HPA hasta 10 |

### Migraciones como Job

Ver [ADR 0013](../adr/0013-migraciones-como-job-e-imagen-minima.md). Componente `k8s/components/migrate`:

- Job `<app>-migrate` con `backoffLimit: 2`, `activeDeadlineSeconds: 300`, `ttlSecondsAfterFinished: 86400` y usuario no root.
- `spec.template` es inmutable: `deploy.yml` borra el Job anterior, lo aplica y espera `Complete` **antes** del rollout. Si el Job falla, el despliegue falla y el Deployment no cambia.
- NetworkPolicy propia del Job: solo DNS y Postgres.

### Secuencia del deploy (GitHub)

```mermaid
sequenceDiagram
  participant CI as deploy.yml
  participant K as Cluster
  CI->>CI: kustomize edit set image (app y app-migrate)
  alt Con migraciones
    CI->>K: delete job app-migrate (si existe)
    CI->>K: apply -k componente migrate
    K-->>CI: Job Complete (espera)
  end
  CI->>K: apply -k overlay
  K->>K: rollout del Deployment
```

Comprobaciones previas: `kubectl kustomize` del overlay debe renderizar sin errores. Limits, probes y NetworkPolicy se validan en `k8s-verify.yml` de la plataforma.

Validar un overlay en local antes de un PR (no despliega nada):

```bash
kubectl kustomize k8s/overlays/develop > /dev/null
```

---

## Seguridad de la plataforma

### Sesión

- Cookie `__Host-knx_sid`: httpOnly, Secure, SameSite=Lax, `Path=/`, sin `Domain`. Sin `Secure` (http local) o con
  `COOKIE_DOMAIN` se llama `knx_sid`.
- Nombres configurables con `COOKIE_PREFIX` (por defecto `knx`; `^[a-z][a-z0-9]{1,15}$`): `<prefijo>_sid` y `<prefijo>_csrf`,
  con `__Host-` delante cuando corresponde.
  Una instancia en modo consume usa p. ej. `acme_sid` sin publicar paquetes propios. Lo leen auth-bff (que emite las cookies) y
  bff-kit (`sessionOptionsFromEnv(env)` → `SessionGuard`, `CsrfGuard`, `ProxyModule`), y el shell lo publica en
  `config/env.js` para el cliente HTTP de los MFE (`readCsrfToken()` de contracts). Detalle y contrato entre repos en
  [cookies-y-csrf.md](../guide/cookies-y-csrf.md).
- `SESSION_STRATEGY=redis`: cookie opaca y clave `knx:sess:<sid>` en Redis. La escribe `auth-bff` y la leen los BFF.
- `SESSION_STRATEGY=jwt`: cookie JWE stateless (`SESSION_JWT_KEYS`, `SESSION_JWT_ACTIVE_KID`). Los BFF la descifran con la misma clave. El store de `bff-kit` avisa si la sesión excede `SESSION_JWT_MAX_BYTES` y sugiere `redis`.
- El token del IdP nunca llega al navegador.
- Cada BFF debe usar la misma estrategia y las mismas claves que `auth-bff`.

### CSRF

En `bff-kit` (`CsrfGuard` y `ProxyModule`), en métodos no seguros y en dos capas:

1. **Origen**: el `Origin` debe ser el del propio host o estar en `ALLOWED_ORIGINS` (por defecto el origen de `APP_BASE_URL`);
   sin `Origin` decide `Sec-Fetch-Site` (`cross-site` se rechaza, `same-site` solo con `CSRF_ALLOW_SAME_SITE=true`); sin
   ninguno de los dos, solo pasan clientes sin cookie de sesión o rutas `@ServiceToService()`.
2. **Double submit**: la cookie CSRF debe ser igual al header `X-CSRF-Token`. Con `COOKIE_SECURE=true` y sin `COOKIE_DOMAIN`
   la cookie es `__Host-<prefijo>_csrf` (`Secure`, `Path=/`, sin `Domain`: un subdominio no puede pisarla); en http local,
   `<prefijo>_csrf`. El front la lee con `readCsrfToken()` de contracts y envía el header.

El rechazo es 403 problem+json y el evento de auditoría `CSRF_REJECTED` (en el proxy, `PROXY_REQUEST_DENIED` con
`reason: origin:<motivo>`). Detalle en [cookies-y-csrf.md](../guide/cookies-y-csrf.md).

### M2M

Los servicios se autentican entre sí con `X-Api-Key`. `SERVICE_API_KEYS` guarda hashes SHA-256 de las claves, nunca las claves. `ServiceAuthGuard` valida el header. Las llamadas a `/internal` de `konnectere-content` las hacen `admin-bff` y `crm-bff`. El servicio de contenido aplica idempotencia y ledger ([ADR 0010](../adr/0010-servicio-de-contenido-y-notificaciones.md)).

### Permisos

- Formato `<modulo>:<recurso>.<accion>`, por ejemplo `crm:contacts.read`.
- `platform:admin` concede todo.
- Un proveedor puede resolver permisos por su cuenta (fuente `endpoint` del ADR 0009): una URL con placeholders `{subject}`, `{email}` y `{provider}`, autenticación `bearer_user_token`, `client_credentials` o `none`, caché en el `SessionStore` y, ante fallo, `deny` o `fail_login`.
- `POST /session/permissions/refresh` fuerza la recarga.

Detalle en [ADR 0005](../adr/0005-permisos.md).

### Proveedores de identidad

[ADR 0009](../adr/0009-auth-agnostico-de-proveedor.md) define el proveedor como una estrategia habilitable por configuración (`AUTH_PROVIDERS`). Varias instancias pueden coexistir.

| Proveedor          | Tipo en `auth-bff` | Notas                                                                              |
| ------------------ | ------------------ | ---------------------------------------------------------------------------------- |
| Keycloak           | `oidc` genérico    | Proveedor de ejemplo en `compose/` (realm `konnectere`)                            |
| Auth0              | `oidc` genérico    | Cualquier issuer con discovery                                                     |
| Google             | `oidc` genérico    | Cualquier issuer con discovery                                                     |
| Microsoft Entra ID | `oidc` genérico    | Cualquier issuer con discovery                                                     |
| Usuarios propios   | `local`            | Argon2id, política de contraseña, bloqueo por intentos y reset por token de un uso |

Todos usan Authorization Code con PKCE y mapeo de claims configurable (sujeto, email, nombre, avatar y ruta de roles o permisos). Un mismo usuario puede vincularse a varios proveedores (tabla `user_identity`), opcionalmente por email verificado.

La sesión expone solo `provider` (id de la instancia) y `authMethod` (`oidc` o `local`). Nada en la sesión es específico de un IdP.

### Endpoints de autenticación del browser

`GET /api/auth/v1/providers` lista los proveedores habilitados. `GET /login/:providerId` inicia OIDC. `POST /login/local` autentica usuarios locales.

---

## Mensajería y notificaciones (content)

`konnectere-content` es el servicio de mensajería del ecosistema y `konnectere-content-web` su MFE de administración. Esta sección resume qué hacen, cómo se integran los demás BFF y el shell, y qué hay que configurar. El detalle de cada endpoint, variable y pantalla está en la guía de cada repo ([content](https://github.com/josepanz/konnectere-content/tree/develop/docs/guide), [content-web](https://github.com/josepanz/konnectere-content-web/tree/develop/docs/guide)).

### Capacidades

| Capacidad                      | Qué resuelve                                                                                                                                                                                                                                                                                                                                                                              |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Inbox del usuario              | Notificaciones por usuario con tiempo real (SSE), contador de no leídas, `actionLabel`/`actionUrl` validados y, opcionalmente, una imagen servida por URL firmada de corta duración.                                                                                                                                                                                                      |
| Broadcast administrable        | Listar, ver, editar con `If-Match` (428/409), activar/desactivar y baja lógica. La autoría (`createdBy`/`updatedBy`) sale de la sesión autenticada, nunca del cuerpo ni de headers.                                                                                                                                                                                                       |
| Segmentación jerárquica        | Destino `ALL`, `TENANT`, `GROUP`, `UNIT` o `USER`, más segmentación por permiso (intersección). Carga de destinatarios por CSV con validación, reporte de filas inválidas y límite configurable (5000 por defecto).                                                                                                                                                                       |
| Publicación diferida           | `publishAt` y `expireAt` con un scheduler seguro entre réplicas (advisory lock de Postgres + reclamo atómico + idempotencia por usuario).                                                                                                                                                                                                                                                 |
| Anuncios al login              | Popups con prioridad y tope diario configurable por anuncio (1 a 5); el estado "ya se mostró" es por usuario y por día.                                                                                                                                                                                                                                                                   |
| Catálogo de eventos de sistema | Eventos con canales por defecto y plantilla por canal que otros BFF disparan por M2M (`POST /internal/notify-user/event`, idempotente; el camino para avisos de negocio con reglas configurables es `POST /internal/events/emit`, ver [Motor de reglas de notificación](#motor-de-reglas-de-notificación)). Preferencias de canal por usuario; los eventos de seguridad son obligatorios. |
| Dispositivo nuevo              | `POST /internal/security/device-seen` registra la huella (sólo su HMAC) y alerta con `security.new-device` ante un dispositivo no visto.                                                                                                                                                                                                                                                  |
| Push                           | Web Push (VAPID) y FCM opcional con tópicos; las suscripciones se desvinculan al cerrar sesión y un `endpoint` nunca se reasigna en silencio a otro usuario.                                                                                                                                                                                                                              |
| Estado de entrega de SMS       | Consulta periódica o webhook, según el proveedor, que actualiza el ledger (`deliveryState`).                                                                                                                                                                                                                                                                                              |

### Cómo participa cada pieza

```mermaid
flowchart LR
    subgraph productores[BFF productores M2M]
        AUTH[auth-bff]
        CRM[crm-bff]
        ADM[admin-bff]
    end
    subgraph content[konnectere-content]
        API[API M2M y admin]
        RES{{Puerto RecipientResolver<br/>claims o http}}
        SCH[Scheduler publishAt<br/>advisory lock]
        LED[(Ledger + inbox + catálogo)]
    end
    AUTH -- notify-user/event, device-seen --> API
    CRM -- messages, broadcast --> API
    ADM -- users/attributes --> API
    API --> RES --> LED
    SCH --> LED
    LED --> CH[Canales: email, SMS, push, inbox SSE]
    CWEB[content-web<br/>backoffice] -- admin/* --> API
    SHELL[Shell<br/>campana + popups] -- notifications/me/* --> API
    IMG[(Storage S3/MinIO)] -. URL prefirmada .- CWEB
    IMG -. URL firmada .- SHELL
```

### Qué debe configurar quien despliega

- **Migración:** `20261213100000_messaging_v2` es aditiva y compatible con la versión anterior ([ADR 0013](../adr/0013-migraciones-como-job-e-imagen-minima.md)): corre como Job antes del rollout y los pods viejos siguen funcionando.
- **Permisos nuevos** `content:broadcasts.read|write`, `content:announcements.read|write`, `content:events.read|write` y `content:rules.read|write` (motor de reglas, ver la sección siguiente): ya están en el realm de Keycloak del compose (rol `content-manager`, asignado al usuario `demo.admin`) y en el seed de desarrollo de auth-bff (rol `content-manager`). `content:notifications.send` sigue habilitando el alta de broadcasts.
- **Variables** (ConfigMap/Secret de content): `RECIPIENT_RESOLVER`, `BROADCAST_CSV_MAX_ROWS`, `BROADCAST_CSV_COLUMNS`, `BROADCAST_SCHEDULER_*`, `ACTION_URL_ALLOWED_HOSTS`, `ANNOUNCEMENT_*`, `STORAGE_DRIVER` y `S3_*` (secretos), `IMAGE_*`, `DEVICE_*` (el pepper es secreto), `SMS_STATUS_*` y `SMS_HTTP_STATUS_*`. Valores por defecto y ejemplos en la sección 15 de la guía de configuración de content.
- **Resolución por jerarquía:** el modelo de identidad de auth-bff no tiene tenant, grupo ni unidad, por eso content incluye el adaptador `claims` (otro BFF informa los atributos con `PUT /internal/users/attributes`) y el adaptador `http` (directorio propio). Ver la decisión completa en la guía de implementación de content (sección 7.1).
- **Imágenes:** con `STORAGE_DRIVER=s3` el bucket necesita CORS que permita `PUT` desde el origen del backoffice y la NetworkPolicy debe permitir el puerto del endpoint S3/MinIO.

### Integración en el shell

Desde `konnectere-shell` 1.4.0 el shell monta los componentes de `konnectere-content-web` (desde la 1.3.0; hoy la 1.5.0) en lugar de un panel propio: `ContentInboxProvider`, `NotificationBell` (campana con SSE, `actionLabel`/`actionUrl` e imagen firmada), `LoginAnnouncements` (popups al login con prioridad y tope diario) y `NotificationPreferences` (ruta `/notifications/preferences`, desde el menú de usuario). El shell conserva el registro de Web Push. Al cerrar sesión llama a `POST /api/content/v1/push/subscriptions/unsubscribe` con `scope: "session"` antes de destruir la sesión, con un tope de 3 s; si falla, el logout sigue.

`konnectere-auth-bff` 1.5.0 informa a content, en forma best-effort, el login desde un dispositivo (`POST /internal/security/device-seen`), el cambio de contraseña (`security.password-changed`) y, si se configuran las rutas de claims, los atributos de jerarquía (`PUT /internal/users/attributes`). `CONTENT_SECURITY_EVENTS=false` lo apaga.

### Push recomendado: Web Push (VAPID)

Para un backoffice web alcanza con `PUSH_PROVIDERS=webpush` y el par `VAPID_PUBLIC_KEY`/`VAPID_PRIVATE_KEY` (se generan con `pnpm dlx web-push generate-vapid-keys`). FCM es opcional y sólo hace falta para apps nativas; requiere la imagen `-fcm` y un proyecto Firebase.

### Limitaciones conocidas

- Las imágenes admiten un único adjunto por broadcast o anuncio.

---

## Motor de reglas de notificación

### Qué resuelve

Antes, cada BFF decidía a mano a quién avisar, por qué canal y con qué texto. Con el motor de reglas **el productor emite y la regla decide**: el BFF sólo informa "pasó esto" (un evento del catálogo con su contexto) y `konnectere-content` resuelve **a quién** avisar, **por qué canales**, **con qué texto** y **a qué pantalla** llevar, según reglas que un operador configura en content-web sin tocar código ni desplegar. El productor nunca elige destinatarios: un `emit` que manda `userIds` se rechaza con 400.

Piezas: el **evento** (`EventDefinition`: clave, `source`, `contextSchema`, canales por defecto), la **regla** (`NotificationRule`: condiciones, destinatarios, canales, contenido, acción y throttle; hasta 50 por evento) y la **emisión** (`EventEmission`: ledger de cada `emit`, con retención). El detalle de contrato vive en [`reglas.md` de content](https://github.com/josepanz/konnectere-content/blob/develop/docs/guide/reglas.md), las pantallas en [`pantallas.md` de content-web](https://github.com/josepanz/konnectere-content-web/blob/develop/docs/guide/pantallas.md) y la adopción en [`implementacion.md` §8 de crm-bff](https://github.com/josepanz/konnectere-crm-bff/blob/develop/docs/guide/implementacion.md).

### Flujo de punta a punta

```mermaid
flowchart LR
    ACT["Acción del usuario<br/>en un BFF (p. ej. asignar un deal)"] --> OBX[("event_outbox<br/>del BFF")]
    OBX -- "worker con reintentos y backoff" --> EMIT["POST /internal/events/emit<br/>X-Api-Key + Idempotency-Key"]
    EMIT --> EV{"Evento existe,<br/>activo y del mismo source"}
    EV -- "no: 404 / 403" --> ERR["Error al productor"]
    EV -- "sí" --> LED[("EventEmission<br/>ledger idempotente")]
    LED --> RUL["Evaluación de reglas activas<br/>por prioridad y condiciones"]
    RUL --> DST["Destinatarios<br/>unión de bloques menos exclusiones"]
    DST --> FLT["Throttle y preferencias<br/>del usuario"]
    FLT --> CH{"Canales de la regla"}
    CH --> INB["Inbox SSE"]
    CH --> PSH["Push"]
    CH --> EML["Email o SMS<br/>requiere contacto"]
    INB --> CLK["Click en el aviso<br/>lleva a la pantalla de la acción"]
    PSH --> CLK
    EML --> CLK
```

1. La acción ocurre en un BFF, que guarda la fila en su `event_outbox` y la entrega de inmediato; si content cae, un worker reintenta.
2. `POST /internal/events/emit` valida el contexto, busca el evento y registra la emisión de forma idempotente por `(source, Idempotency-Key)`.
3. Se evalúan las reglas activas por prioridad: condiciones, destinatarios (unión más exclusiones), throttle y preferencias.
4. Se renderiza por canal y se envía: inbox y push en una tanda, email y SMS uno por destinatario con contacto.
5. El aviso trae `actionLabel`/`actionUrl`; el click abre la pantalla de la acción. Cada paso queda en **Ejecuciones** de content-web.

### Destinatarios

`recipients` es una lista de hasta 20 bloques combinables. El resultado es la **unión** sin repetidos, acotada por `RECIPIENT_MAX`, y luego se aplican las exclusiones.

```json
[
  { "type": "users", "userIds": ["u1", "u2"] },
  { "type": "permission", "permissions": ["crm:deals.write"] },
  { "type": "context", "path": "owner.id" },
  { "type": "context", "path": "watcherIds[]" },
  {
    "type": "target",
    "target": { "type": "UNIT", "selectors": [{ "tenant": "{{tenantId}}", "unit": "{{unitId}}" }] },
    "permission": "crm:deals.read"
  }
]
```

| Tipo         | A quién avisa                                                                                                                                                            |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `users`      | Personas concretas (1 a 500). Se aceptan ids que content todavía no vio: el inbox se crea igual.                                                                         |
| `permission` | Todos los usuarios conocidos con alguno de los permisos (OR), incluido `platform:admin`.                                                                                 |
| `context`    | Ids que vienen en el evento (dueño, asignado, creador, aprobador), escalar o lista, por ruta (`owner.id`, `watcherIds[]`). Si hay `contextSchema`, la ruta debe existir. |
| `target`     | Jerarquía `ALL`, `TENANT`, `GROUP`, `UNIT` o `USER` con el `RecipientResolver` (`claims` o `http`); los selectores aceptan variables del contexto como `{{tenantId}}`.   |

Exclusiones, aplicadas a todos los bloques:

```json
{ "excludeActor": true, "excludeUserIds": ["bot-1", "u9"] }
```

`excludeActor` (por defecto `true`) quita al `actor.id` del evento; `excludeUserIds` quita una lista fija.

### Condiciones

Opcionales. Un árbol `{ "all": [...] }`, `{ "any": [...] }`, `{ "not": {...} }` o una hoja `{ "path", "op", "value" }` (profundidad máxima 5, hasta 50 nodos). Operadores: `eq`, `neq`, `in`, `nin`, `exists`, `gt`, `gte`, `lt`, `lte`, `contains` y `changed` (mira `context.changes[path] = {before, after}`). Sin código arbitrario ni regex. Una regla sin condiciones siempre coincide.

```json
{
  "all": [
    { "path": "deal.amount", "op": "gte", "value": 10000 },
    { "path": "changes.stage", "op": "changed", "value": { "to": "WON" } }
  ]
}
```

### Plantillas, variables y acción

- **Contenido por canal**, por prioridad: `templateOverrides[canal]` de la regla, luego la plantilla por canal del evento, luego el `content` inline de la regla (`{ "subject", "text" }`). Sin ninguno, el canal se omite (`no_content`).
- **Variables** `{{ruta}}` sobre el contexto, más `{{event.key}}`, `{{event.name}}`, `{{resource.type}}`, `{{resource.id}}`, `{{actor.id}}` y `{{actor.display}}`. Sólo sustitución, sin lógica. Se escapa según el canal (HTML en el cuerpo del email, url-encoding en URLs). Una variable faltante queda vacía y suma una advertencia (`missing:<ruta>`): nunca rompe la entrega.
- **Acción:** `{ "label": "Ver deal", "urlTemplate": "/crm/deals/{{resource.id}}" }`. Se valida al guardar y otra vez al renderizar contra `ACTION_URL_ALLOWED_HOSTS` (ruta relativa o https a un host permitido); si no es válida se descarta con `action_url_dropped`. En inbox es un botón y en push un `link`.
- **Contactos** para email y SMS: `context.contacts.<userId> = { email, phone }` o, con un solo destinatario, `context.contact`. Sin contacto, el canal se omite (`no_contact`). El ledger redacta `contact`, `contacts` y cualquier clave sensible.

### Throttle

`{ "windowSeconds": 3600, "key": "recipient" | "recipient+resource" }` evita repetir el aviso al mismo destinatario (o al mismo destinatario sobre el mismo `resource.id`) dentro de la ventana. La ventana se reserva antes de enviar; lo omitido figura como `throttled`. Un usuario que desactivó el canal para el evento tampoco lo recibe, salvo eventos `mandatory`.

### Reglas por defecto y restore

Para que nada se pierda al migrar, content siembra (idempotente, `SEED_DEFAULT_RULES`) las reglas que reproducen los avisos que el CRM hacía a mano:

| Evento                 | Regla por defecto                                                              |
| ---------------------- | ------------------------------------------------------------------------------ |
| `crm.deal.assigned`    | Inbox a `assignee.id`, acción "Ver deal" a `/crm/deals/{{resource.id}}`.       |
| `crm.activity.overdue` | Inbox a `owner.id`, acción "Ver actividades" a `/crm/activities?overdue=true`. |

Se siembran cuando el evento existe: al arrancar content y cada vez que un productor declara o adopta el evento, así que el orden de arranque no importa. Una regla que nadie editó se actualiza a la definición vigente; una editada no se toca; una **borrada se respeta** y no se vuelve a sembrar. Para recuperarla: `POST /admin/rules/defaults/restore` con `{ "eventKey": "crm.deal.assigned" }` (sin cuerpo, todos los eventos), que recrea sólo las que faltan y deja el alta auditada con el operador como actor.

### Paso a paso: notificar una acción nueva desde un BFF

Ejemplo: avisar al aprobador cuando se rechaza un presupuesto (`crm.quote.rejected`).

1. **Declarar el evento** al arrancar el BFF con `PUT /internal/events/definitions`: clave con el prefijo del servicio, `resourceType` y un `contextSchema` con `path`, `type` (`string|number|boolean|date|id|id[]`), `label` y `sample` de cada campo. Los campos `id` serán los que las reglas puedan usar como destinatarios. Re-declarar sólo actualiza el contrato; no pisa lo que ajusta el operador.

   ```bash
   curl -X PUT "$CONTENT/api/content/v1/internal/events/definitions" \
     -H "X-Api-Key: $KEY" -H "Content-Type: application/json" \
     -d '{ "events": [ { "key": "crm.quote.rejected", "name": "Presupuesto rechazado",
       "category": "crm", "severity": "warning", "defaultChannels": ["inbox"], "resourceType": "quote",
       "contextSchema": [
         { "path": "approver.id", "type": "id", "label": "Aprobador", "sample": "u-1001" },
         { "path": "quote.number", "type": "string", "label": "Número", "sample": "P-120" } ] } ] }'
   ```

2. **Emitir** donde ocurre la acción, con una `Idempotency-Key` estable por hecho (por ejemplo `crm.quote.rejected:<id>:<versión>`), de modo que un reintento no duplica el aviso. Sólo se manda contexto, nunca destinatarios ni datos personales.

   ```bash
   curl -X POST "$CONTENT/api/content/v1/internal/events/emit" \
     -H "X-Api-Key: $KEY" -H "Idempotency-Key: crm.quote.rejected:q-9:3" -H "Content-Type: application/json" \
     -d '{ "eventKey": "crm.quote.rejected", "actor": { "id": "ana", "display": "Ana" },
       "resource": { "type": "quote", "id": "q-9" },
       "context": { "approver": { "id": "u-1001" }, "quote": { "number": "P-120" } } }'
   ```

   Responde `202 { emissionId, status, rulesMatched, recipients, deliveries }`. Sin reglas activas la emisión queda `NO_RULES`, que no es un error.

3. **Crear la regla** en content-web (Reglas, Nueva regla): evento `crm.quote.rejected`, destinatarios "Del evento" con `approver.id`, canal inbox, texto `Presupuesto {{quote.number}} rechazado`, acción "Ver presupuesto" a `/crm/quotes/{{resource.id}}`.
4. **Probar** con la vista previa (precargada con los `sample`) y "Enviarme prueba"; revisar las advertencias. Activar y emitir un evento real; verificarlo en **Ejecuciones**.
5. Para sumar gente, canales o throttle después, se edita la regla: sin cambios de código ni de despliegue.

En crm-bff el catálogo (`CRM_EVENTS`), los builders de contexto y la emisión por `event_outbox` ya están hechos; ver su guía §8.3 para el paso a paso dentro del repo.

### Variables de configuración

En content (todas opcionales; valores por defecto en el ConfigMap `k8s/base/configmap.yaml`):

| Variable                        | Por defecto | Para qué                                                                                      |
| ------------------------------- | ----------- | --------------------------------------------------------------------------------------------- |
| `RULES_ENGINE_ENABLED`          | `true`      | Apagado, `emit` responde 503 y el job de cola no corre; las reglas se siguen pudiendo editar. |
| `EVENT_CONTEXT_MAX_BYTES`       | `32768`     | Tamaño máximo del `context` (413 si se pasa).                                                 |
| `EVENT_SYNC_MAX_RECIPIENTS`     | `500`       | Por encima, la emisión queda `QUEUED` y la procesa el job.                                    |
| `EVENT_EMISSION_RETENTION_DAYS` | `90`        | Retención del ledger de emisiones terminadas.                                                 |
| `RULES_MAX_PER_EVENT`           | `50`        | Reglas por evento.                                                                            |
| `RULE_RECIPIENT_SPECS_MAX`      | `20`        | Bloques de destinatarios por regla.                                                           |
| `EVENT_QUEUE_CRON`              | `* * * * *` | Frecuencia del job de cola (requiere `BROADCAST_SCHEDULER_ENABLED=true`).                     |
| `EVENT_SOURCE_ALIASES`          | vacío       | `idM2M=prefijo` separados por coma; con `crm-bff=crm` ese servicio emite y declara `crm.*`.   |
| `SEED_DEFAULT_RULES`            | `true`      | Siembra de eventos y reglas por defecto.                                                      |

También se reutilizan `RECIPIENT_MAX`, `RECIPIENT_RESOLVER`, `ACTION_URL_ALLOWED_HOSTS` y `BROADCAST_CSV_MAX_ROWS`. En crm-bff: `CONTENT_EVENTS_ENABLED=false` apaga la declaración y la emisión (el CRM sigue funcionando, sin avisos).

### Permisos

| Permiso               | Habilita                                                                                      |
| --------------------- | --------------------------------------------------------------------------------------------- |
| `content:rules.read`  | Ver reglas, vista previa, ejecuciones y directorio (`known-users`, `permissions/known`).      |
| `content:rules.write` | Crear, editar, borrar, duplicar, activar o desactivar, restaurar por defecto y enviar prueba. |

Están en el realm de Keycloak del compose (rol `content-manager`; `platform:admin` los satisface) y en el seed de desarrollo de auth-bff (`content-manager`). La navegación "Reglas" y "Ejecuciones" de content-web exige `rules.read`, y "Nueva regla" exige `rules.write`. Las altas y ediciones de `notification_rule` y `event_definition` quedan en la auditoría de datos con el actor de la sesión.

### Compatibilidad

`POST /internal/notify-user/event` **sigue vigente** y sin cambios (un usuario, plantilla por canal, idempotente): lo usan los eventos de seguridad de auth-bff. El camino recomendado para avisos de negocio es `emit`. En crm-bff, las filas `NOTIFICATION` que hayan quedado pendientes en `outbox_event` se siguen entregando por `POST /internal/messages` (camino deprecado) hasta que `SELECT count(*) FROM outbox_event WHERE kind='NOTIFICATION' AND status='PENDING'` sea 0 en todos los ambientes.

### Riesgos de despliegue resueltos

- **Orden: content primero, crm-bff después.** Así `emit` y `definitions` ya existen cuando el CRM arranca. Si no, la declaración reintenta con backoff y no bloquea el arranque.
- **`EVENT_SOURCE_ALIASES`.** El `source` es el id M2M del servicio; si ese id es `crm-bff` pero los eventos son `crm.*`, hay que configurar `EVENT_SOURCE_ALIASES=crm-bff=crm` en content, o `emit` y `definitions` responden 403.
- **Rolling update.** Las réplicas anteriores de crm-bff sólo leen `outbox_event` y nunca toman un evento nuevo; los procesa sólo la versión nueva (`event_outbox`, tabla aditiva).
- **Migraciones aditivas** de content (`rules_engine`, `rule_seed`, `rule_seed_deleted`), compatibles con la versión anterior ([ADR 0013](../adr/0013-migraciones-como-job-e-imagen-minima.md)): corren como Job antes del rollout.

### Troubleshooting del motor

| Síntoma                                         | Causa                                                                                              | Solución                                                                                   |
| ----------------------------------------------- | -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| La emisión queda `NO_RULES`                     | No hay reglas activas o ninguna coincidió                                                          | Abrir la emisión en Ejecuciones: `conditionTrace` muestra qué se comparó con qué valor     |
| `skipped: no_contact` en email o SMS            | El contexto no trae `contacts.<userId>` (o `contact` con un solo destinatario)                     | Incluir el contacto en el `emit`, o usar inbox/push                                        |
| `emit` responde 403                             | El evento pertenece a otro `source`, o no tiene                                                    | Usar el prefijo del productor, revisar `EVENT_SOURCE_ALIASES`, o declararlo para adoptarlo |
| `emit` responde 404                             | El evento no existe o está inactivo                                                                | Declararlo con `PUT /internal/events/definitions` o activarlo en content-web               |
| Falta el botón de acción (`action_url_dropped`) | Variable faltante en la URL o host fuera de `ACTION_URL_ALLOWED_HOSTS`                             | Usar una ruta relativa o agregar el host; revisar la variable                              |
| Coincide pero nadie recibe                      | Ruta de contexto inexistente (`context_path_missing:*`), o el actor era el único destinatario      | Revisar advertencias, `excludeActor` y `excludeUserIds`                                    |
| La emisión se queda en `QUEUED`                 | El job no corre: `BROADCAST_SCHEDULER_ENABLED=false`, motor apagado o lock tomado por otra réplica | Habilitar el scheduler; el job reencola lo colgado tras `BROADCAST_STUCK_MINUTES`          |
| `FAILED` y reintento con la misma clave         | Un `FAILED` queda guardado y se devuelve igual                                                     | Corregir la causa y reemitir con otra `Idempotency-Key`                                    |

Tabla completa en la sección J del [troubleshooting de content](https://github.com/josepanz/konnectere-content/blob/develop/docs/guide/troubleshooting.md).

---

## Auditoría: eventos, datos y logs

La auditoría de Konnectere tiene tres capas que se correlacionan por un mismo identificador, el `traceId` (el `X-Request-Id` que genera `RequestIdMiddleware`):

| Capa             | Responde a   | Dónde vive                                                               | Qué guarda                                                                                       |
| ---------------- | ------------ | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------ |
| A. Eventos       | Qué pasó     | admin-bff (centro); cada BFF los envía por outbox                        | Código estable, resultado, actor, recurso, módulo, traza, IP enmascarada, user-agent resumido    |
| B. Datos         | Qué cambió   | La base de cada BFF (`data_audit_log`), copiada a admin-bff por un relay | Versión anterior y nueva de cada fila (solo columnas cambiadas), actor, motivo, traza, checksums |
| C. Logs técnicos | Cómo ocurrió | Los logs de cada servicio (pino), con el mismo `traceId`                 | Lo que ya emite el servicio; la UI puede enlazarlos con `LOGS_URL_TEMPLATE` (vacío = sin enlace) |

Todo es opcional y se activa por configuración: sin variables, ningún BFF depende de otro servicio ni deja de arrancar. Los paquetes son `@konnectere/contracts` (tipos y catálogo de códigos) y `@konnectere/bff-kit` (módulo Nest, SQL y generador de migración).

### Flujo de una escritura auditada

```mermaid
sequenceDiagram
  participant C as Cliente (MFE)
  participant B as BFF (bff-kit)
  participant DB as Postgres del BFF
  participant R as Relay y despachador
  participant A as admin-bff
  participant U as admin-web
  C->>B: PATCH /contacts/1 (X-Request-Id, X-Change-Reason)
  B->>B: Guards (sesión, CSRF, permisos). Si 403: PERMISSION_DENIED al outbox
  B->>B: DataAuditInterceptor: contexto ambiente (actor, motivo, traza, IP, UA)
  B->>DB: auditPrisma abre la transacción y fija set_config knx.*
  DB->>DB: Trigger BEFORE: versión +1, checksum, firma encadenada, fila en data_audit_log
  DB-->>B: commit
  R->>DB: lee data_audit_log (tx_id, seq) y audit_event_outbox
  R->>A: POST /internal/data-changes y /internal/audit-events (idempotentes)
  U->>A: eventos, cambios, historial, verificar integridad
```

### Integración con guardian (opcional)

```mermaid
flowchart LR
  subgraph konnectere
    BFFs[BFF de dominio] -->|relay y outbox| ADM[admin-bff]
    ADM --> WEB[admin-web]
  end
  G[(guardian)] -. "audit, data-audit y verify (client credentials)" .-> ADM
  ADM -->|"GET /audit/sources: up, down o disabled"| WEB
```

guardian se suma como una fuente más (`source: guardian`). Sin `AUDIT_EXTERNAL_SOURCES` el ecosistema funciona igual con la auditoría propia de konnectere. Detalle en [guardian como fuente de auditoría](#guardian-como-fuente-de-auditoría-opcional).

### Configuración (por BFF)

| Variable                                                       | Default                                           | Efecto                                                                                      |
| -------------------------------------------------------------- | ------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `DATA_AUDIT_ENABLED`                                           | `true` fuera de producción, `false` en producción | Registra el interceptor y monta `/internal/data-audit/*`. En producción hay que habilitarla |
| `AUDIT_SOURCE_ID`                                              | `SERVICE_NAME` o `bff`                            | Id de la fuente (`crm-bff`); aparece en cada cambio y evento                                |
| `DATA_AUDIT_RELAY_ENABLED`                                     | `false`                                           | Activa el relay de cambios; además exige `DATA_AUDIT_RELAY_URL` (sin URL queda desactivado) |
| `DATA_AUDIT_RELAY_URL`                                         | vacío                                             | URL completa del ingest de admin-bff (`.../internal/data-changes`)                          |
| `DATA_AUDIT_RELAY_API_KEY`                                     | vacío                                             | Clave M2M (`X-Api-Key`); va en un Secret                                                    |
| `DATA_AUDIT_RELAY_INTERVAL_MS` / `_BATCH_SIZE` / `_TIMEOUT_MS` | `5000` / `200` / `5000`                           | Cadencia, tamaño de lote y timeout del relay                                                |
| `AUDIT_EVENTS_ENABLED`                                         | `false`                                           | Activa el outbox de eventos; exige `AUDIT_EVENTS_INGEST_URL`                                |
| `AUDIT_EVENTS_INGEST_URL`                                      | vacío                                             | URL completa del ingest de eventos de admin-bff (`.../internal/audit-events`)               |
| `AUDIT_EVENTS_API_KEY`                                         | vacío                                             | Clave M2M; va en un Secret                                                                  |
| `AUDIT_EVENTS_INTERVAL_MS` / `_MAX_ATTEMPTS` / `_TIMEOUT_MS`   | `5000` / `10` / `3000`                            | Cadencia del despachador, intentos antes de marcar `dead` y timeout                         |
| `LOGS_URL_TEMPLATE`                                            | vacío                                             | (admin-web) enlace a logs con `{traceId}`; vacío = sin enlace                               |

Un valor booleano inválido hace fallar el arranque con un mensaje claro; una configuración incompleta (por ejemplo relay habilitado sin URL) solo deja un aviso en el log y desactiva esa pieza.

### Catálogo base de códigos

Los códigos son estables (`^[A-Z][A-Z0-9_]{0,63}$`) y sus textos es/en se generan en el servidor a partir del código y del `detail`, nunca de texto libre. Cada servicio puede ampliar el catálogo con `defineAuditCodes`.

| Código                                         | Nombre (es)                                | Quién lo emite                                  |
| ---------------------------------------------- | ------------------------------------------ | ----------------------------------------------- |
| `LOGIN_SUCCEEDED` / `LOGIN_FAILED`             | Inicio de sesión / fallido                 | auth-bff                                        |
| `LOGIN_LOCKED`                                 | Cuenta bloqueada                           | auth-bff                                        |
| `LOGOUT`, `SESSION_EXPIRED`, `SESSION_REVOKED` | Cierre, expiración y revocación de sesión  | auth-bff                                        |
| `NEW_DEVICE`                                   | Nuevo dispositivo                          | auth-bff                                        |
| `PASSWORD_RESET_REQUESTED` / `_COMPLETED`      | Restablecimiento de contraseña             | auth-bff                                        |
| `PASSWORD_CHANGED`                             | Contraseña cambiada                        | auth-bff                                        |
| `IDENTITY_LINKED` / `IDENTITY_UNLINKED`        | Identidad externa vinculada o desvinculada | auth-bff                                        |
| `PERMISSION_DENIED`                            | Permiso denegado (403)                     | `PermissionsGuard` de bff-kit, en todos los BFF |
| `ROLE_ASSIGNED` / `ROLE_REVOKED`               | Rol asignado o revocado                    | auth-bff y admin-bff                            |
| `AUDIT_VERIFIED` / `AUDIT_PURGED`              | Verificación y depuración de la auditoría  | admin-bff                                       |

### Esquema SQL generado

La migración (idempotente y aditiva, compatible con la versión anterior, ADR 0013) crea:

- `data_audit_log`: append-only (triggers que bloquean `UPDATE`, `DELETE` y `TRUNCATE`; la única excepción es `fn_knx_data_audit_purge`). Columnas: `seq`, `table_name`, `record_id`, `operation` (`I`/`U`/`D`), `aud_version`, `changed_columns`, `old_data`, `new_data`, `checksum`, `prev_signature`, `change_signature`, `actor`, `reason`, `trace_id`, `ip`, `user_agent`, `source`, `at`, `tx_id`, `prev_row_hash`, `row_hash`.
- `data_audit_table` (opt-in por tabla, con clave y columnas volátiles), `data_audit_redaction`, `data_audit_relay_cursor`, `data_audit_anchor` y `audit_event_outbox`.
- Funciones `fn_knx_data_audit` (trigger), `fn_knx_data_audit_sync`, `fn_knx_data_audit_verify`, `fn_knx_data_audit_anchor`, `fn_knx_data_audit_purge` y auxiliares (`_checksum`, `_signature`, `_row_hash`, `_redact`, `_record_id`).
- En cada tabla auditada, las columnas de control `created_at`, `created_by`, `last_changed_at`, `last_changed_by`, `changed_reason`, `aud_version`, `checksum` y `change_signature`, y el trigger `knx_data_audit`.

Reglas del trigger: completa las columnas desde los GUC `knx.actor`, `knx.reason`, `knx.trace_id`, `knx.ip`, `knx.user_agent` y `knx.source` (sin contexto, el actor es `system:<application_name>`); un `UPDATE` sin cambios reales no genera versión; las columnas `*_hash`, `*_encrypted`, `*secret*`, `password*`, `token*` (y `*_password*`, `*_token*`) y las de `data_audit_redaction` nunca llegan a `old_data`/`new_data` (figuran en `changed_columns`, sin valor, y la UI las muestra como oculto).

Integridad sin lock global: la cadena de hashes y de firmas es **por registro** (lock de ese registro durante la transacción; los registros distintos se escriben en paralelo). `seq` sale de una secuencia y no sigue el orden de commit, por eso el relay y el anclaje avanzan por `(tx_id, seq)` y solo toman transacciones ya cerradas. El ancla global (`fn_knx_data_audit_anchor`, para un job periódico) encadena un digest de las filas del log y detecta el borrado de filas que las cadenas por registro no ven.

### Paso a paso: auditar una tabla

1. **Instalar y generar la migración** (en el BFF, con `@konnectere/bff-kit` ya instalado):

   ```bash
   pnpm exec knx-audit migration --tables contacts,deals --redact contacts.notes
   pnpm exec knx-audit fields      # campos a copiar en cada model de schema.prisma
   ```

   La primera vez genera la migración completa (`<ts>_data_audit`); las siguientes solo agregan tablas (`<ts>_data_audit_tables`). Opciones: `--pk tabla=col1+col2` (clave compuesta), `--volatile tabla=col` (columnas de alta frecuencia que no versionan por sí solas), `--dir`, `--name`, `--base|--no-base` y `--stdout`.

2. **Declarar las columnas de control en `schema.prisma`** de cada modelo auditado (salida de `knx-audit fields`), para que `prisma migrate` no detecte drift.
3. **Aplicar la migración** (`prisma migrate deploy`). El backfill deja las filas existentes con `system:migration`, versión 1 y su firma inicial, sin escribir filas de log.
4. **Registrar el módulo y el cliente auditado:**

   ```ts
   // prisma.service.ts: el cliente que usan los servicios de negocio
   const prisma = auditPrisma(new PrismaClient({ adapter }));

   // app.module.ts
   DataAuditModule.forRoot({ clientToken: PrismaService, config: dataAuditConfigFromEnv() });
   ```

   `auditPrisma` envuelve las escrituras de modelo y `$transaction` (interactivo y por lote) con los `set_config` del contexto de la request. En jobs y consumidores M2M usá `withAuditContext(prisma, { actor: 'job:reindex', source: 'job' }, async (tx) => await tx.contact.update(...))`. **Siempre `async` + `await`:** las `PrismaPromise` son perezosas y, si el callback devuelve la consulta sin esperarla, el contexto se cierra antes de ejecutarla y la fila queda con actor `system:<app>`. El motivo del cambio llega por el header `X-Change-Reason` (ASCII, percent-encoding o RFC 8187 `UTF-8''...` para tildes y ñ) o el campo `reason` del cuerpo.

5. **Montar los endpoints internos** (los monta `DataAuditModule`; requieren `SessionModule` y una clave M2M de admin-bff en `SERVICE_API_KEYS`; el controlador usa `@Public() @ServiceToService()`, así que funcionan aunque el BFF registre `CsrfGuard` como `APP_GUARD`): `GET /internal/data-audit`, `GET /internal/data-audit/records/:table/:id/history` y `POST /internal/data-audit/verify`.
6. **Activar relay y eventos** si se quiere centralizar: `DATA_AUDIT_RELAY_*` y `AUDIT_EVENTS_*`. Programar un job periódico que llame a `DataAuditService.anchor()` (por ejemplo cada hora).
7. **Verificar:** hacer un cambio con `X-Change-Reason`, consultar `GET /internal/data-audit?table=contacts` y ejecutar `POST /internal/data-audit/verify` (`{"ok": true}`). Para probar la detección: modificar una fila con el trigger desactivado debe devolver `LIVE_ROW_MISMATCH`.

Retención: `SELECT fn_knx_data_audit_purge(now() - interval '1 year')` borra filas viejas, conserva la última versión de cada registro vivo y elimina las anclas que cubren filas purgadas.

### Tablas auditadas por servicio

Opt-in por tabla (`data_audit_table`); las migraciones de cada BFF las registran con `fn_knx_data_audit_sync`. Las columnas volátiles (`updatedAt`, `failed_attempts`, `locked_until`) no generan versión por sí solas.

| Servicio    | Tablas auditadas                                                                                 |
| ----------- | ------------------------------------------------------------------------------------------------ |
| `auth-bff`  | `user`, `user_identity`, `role`, `permission`, `role_permission`, `user_role`                    |
| `crm-bff`   | `company`, `contact`, `pipeline`, `stage`, `deal`, `activity`, `tag`                             |
| `content`   | `layout`, `template`, `broadcast`, `announcement`, `event_definition`, `notification_preference` |
| `admin-bff` | `setting`                                                                                        |

### Qué no se audita y por qué

- **Lecturas (`GET`):** la auditoría de datos registra cambios. El acceso denegado sí queda como evento `PERMISSION_DENIED`.
- **Sesiones (Redis) y `password_reset_token`:** son efímeras y llevan secretos; los hechos relevantes quedan como eventos (`LOGIN_*`, `PASSWORD_*`, `SESSION_*`).
- **`login_event`, `audit_event`, `data_change`, `setting_history`:** ya son registros de auditoría o historial propio; auditarlos duplicaría el volumen sin aportar información.
- **Colas técnicas (`outbox_event`, `audit_event_outbox`, cursores del relay):** infraestructura de entrega, sin significado de negocio.
- **Entregas y cachés de `content` (`message`, `notification`, `push_subscription`, `known_user`, `known_device`, `announcement_view`):** alto volumen, contenido personal o credenciales de dispositivo; se auditan las definiciones (`template`, `broadcast`, `announcement`...), no cada envío o lectura.
- **Valores sensibles:** las columnas `*_hash`, `*_encrypted`, `*secret*`, `password*` y `token*` aparecen como `redacted` (cambió, pero sin valor).
- **Cambios sin efecto:** un `UPDATE` que no modifica ninguna columna no genera versión.

### Hallazgos de la integración y su solución

| Hallazgo                                                                                                       | Solución (bff-kit 1.12.0)                                                                                                                                                   |
| -------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| El binario `knx-audit` no imprimía ni escribía nada en Windows (detección de "módulo principal" mal comparada) | Se compara `import.meta.url` con `pathToFileURL(realpathSync(argv[1])).href` (`isMainModule`), también con symlinks y rutas con espacios                                    |
| Los endpoints internos M2M devolvían 403 si el BFF usaba `CsrfGuard` como `APP_GUARD`                          | `@ServiceToService()`: aplica `ServiceAuthGuard` y exime del CSRF solo con `X-Api-Key` y sin cookie de sesión; con cookie el CSRF se exige. No se usa `@Public()` para esto |
| `X-Change-Reason` con tildes o ñ llegaba roto                                                                  | El interceptor decodifica percent-encoding y RFC 8187 (`UTF-8''...`)                                                                                                        |
| Cambios con actor `system:<app>` dentro de `withAuditContext`: la `PrismaPromise` es perezosa                  | Regla documentada: `async () => await prisma.x...` siempre; el callback no debe devolver la consulta sin esperarla                                                          |

### API de auditoría de admin-bff

Base `/api/admin/v1`, sesión + CSRF de bff-kit, errores RFC 9457, paginación por cursor y textos de catálogo según `?lang=es|en`. Tipos en `@konnectere/contracts` (`AuditEventItem`, `DataChangeItem`, `RecordHistoryResponse`, `VerifyItem`...).

| Endpoint                                                           | Permiso                 | Devuelve                                                                                           |
| ------------------------------------------------------------------ | ----------------------- | -------------------------------------------------------------------------------------------------- |
| `GET /audit/sources`                                               | `admin:audit.read`      | Fuentes: `id`, `kind`, `status` (`up\|down\|disabled`), `capabilities`                             |
| `GET /audit/events`, `GET /audit/events/export` (CSV, máx. 10 000) | `admin:audit.read`      | Eventos con filtros (`source`, `code`, `module`, `actor`, `outcome`, `traceId`, `from`, `to`, `q`) |
| `GET /audit/events/:source/:id`                                    | `admin:audit.read`      | Evento y cambios de su traza (tope 200; sin `admin:data-audit.read` no los incluye)                |
| `GET /audit/data-changes`                                          | `admin:data-audit.read` | Cambios de datos con `fields` (`FieldDiff`)                                                        |
| `GET /audit/records/:source/:table/:recordId/history`              | `admin:data-audit.read` | `record`, `summary` (de todo el registro) e `items`                                                |
| `GET /audit/records/:source/:table/:recordId/compare?from=&to=`    | `admin:data-audit.read` | Diferencias entre dos versiones (estado reconstruido)                                              |
| `GET /audit/traces/:traceId`                                       | `admin:audit.read`      | Eventos y cambios de una traza, y `logsUrl` si hay `LOGS_URL_TEMPLATE`                             |
| `POST /audit/verify`                                               | `admin:audit.verify`    | Un resultado por fuente y ámbito (`events`/`data`); fuente caída = `ok:false, error:'unavailable'` |
| `GET /audit/config`                                                | `admin:audit.read`      | `logsUrlTemplate` y estado de guardian                                                             |

`GET /audit-events` (versión anterior de admin-web) se mantiene **deprecado** hasta la próxima major. Los BFF envían por M2M a `POST /internal/audit-events` y `POST /internal/data-changes` (idempotentes). Permisos: `admin:audit.read`, `admin:audit.verify` y `admin:data-audit.read`; en el realm de desarrollo los tiene `platform-admin` y el rol `admin-auditor` (`gen-realm.mjs`), y en auth-bff el seed (`platform-admin` y `admin-auditor`).

### guardian como fuente de auditoría (opcional)

[guardian](https://github.com/josepanz/guardian) puede sumarse como fuente de auditoría de admin-bff, sin cambiar nada del resto. Su documentación: [`docs/guide/04b-api-administracion.md` §13 Auditoría](https://github.com/josepanz/guardian/blob/master/docs/guide/04b-api-administracion.md) y [`docs/guide/06-pantallas.md`](https://github.com/josepanz/guardian/blob/master/docs/guide/06-pantallas.md). Las variables son las de `src/config/app-config.ts` de admin-bff (detalle en su `docs/guide/guardian.md`):

| Variable                                                                | Efecto                                                                                          |
| ----------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `AUDIT_EXTERNAL_SOURCES`                                                | Vacío (default) = sin guardian. `guardian` lo suma como fuente                                  |
| `GUARDIAN_ISSUER`, `GUARDIAN_TENANT_ID`                                 | Base URL de guardian y tenant a auditar                                                         |
| `GUARDIAN_CLIENT_ID`, `GUARDIAN_CLIENT_SECRET`                          | Client credentials de guardian (el secreto va en un Secret)                                     |
| `GUARDIAN_SCOPE`                                                        | Scope pedido en el token (opcional)                                                             |
| `GUARDIAN_TIMEOUT_MS` (5000)                                            | Timeout por llamada                                                                             |
| `GUARDIAN_BREAKER_FAILURES` (3), `GUARDIAN_BREAKER_COOLDOWN_MS` (30000) | Circuit breaker: tras N fallos la fuente queda `down` hasta el enfriamiento, sin bloquear la UI |

Pasos: (1) en la consola de guardian crear un cliente confidencial con `client_credentials` y darle los permisos `audit:read`, `audit:verify`, `data-audit:read` y `data-audit:verify` en el tenant; (2) cargar las variables en admin-bff; (3) abrir admin-web: `GET /audit/sources` muestra `guardian` como `up`; (4) ejecutar "Verificar integridad" para esa fuente. Si guardian no responde, la fuente figura como `down` y el resto de la UI sigue funcionando; sin configuración figura como `disabled` y no se muestran sus filtros ni badges. guardian también puede ser el proveedor de identidad (ver abajo), pero la auditoría es independiente de eso.

### guardian como proveedor de identidad (opcional)

Es solo configuración de auth-bff (sin código): guardian se registra como un proveedor OIDC más. Los nombres salen de `src/config/providers-config.ts` de auth-bff: cada instancia de `AUTH_PROVIDERS` lee variables con prefijo `AUTH_<ID>_` (el id en mayúsculas).

```bash
AUTH_PROVIDERS=guardian,local
AUTH_GUARDIAN_TYPE=oidc
AUTH_GUARDIAN_DISPLAY_NAME=guardian
AUTH_GUARDIAN_ISSUER=https://auth.example.com          # https obligatorio en producción
AUTH_GUARDIAN_CLIENT_ID=cl_EXAMPLE
AUTH_GUARDIAN_CLIENT_SECRET=...                        # Secret, nunca en el ConfigMap
AUTH_GUARDIAN_SCOPES="openid profile email"            # es el default
AUTH_GUARDIAN_PERMISSIONS_SOURCE=claims                # default para oidc; claims,database para combinar con la base
AUTH_GUARDIAN_PERMISSIONS_CLAIM_PATH=permissions       # obligatorio con la fuente claims
AUTH_GUARDIAN_ROLES_CLAIM_PATH=roles                   # opcional, roles informativos
# AUTH_GUARDIAN_REDIRECT_URI por defecto: <PUBLIC_API_URL>/api/auth/v1/callback/guardian
```

Pasos: (1) en guardian registrar un cliente OAuth con `authorization_code` y como `redirectUris` exactas la URL de callback de auth-bff (`<PUBLIC_API_URL>/api/auth/v1/callback/guardian`); (2) copiar su `clientId` y secreto a las variables; (3) crear en guardian roles cuyos permisos tengan el formato de Konnectere (`<modulo>:<recurso>.<accion>`, por ejemplo `crm:contacts.read`), de modo que el claim de permisos ya llegue con los nombres que esperan los BFF; (4) reiniciar auth-bff y comprobar que el login ofrece "guardian". La ruta del claim (`permissions`) es la que guardian expone en `/v1/me`; confirmá en tu despliegue que el id token o el access token la incluye y, si no, usá `AUTH_GUARDIAN_PERMISSIONS_SOURCE=database` o `endpoint` (ver la guía de auth-bff). Gestionar usuarios y roles de guardian desde admin-web no está incluido: se administran en la consola de guardian. Si se activa guardian como fuente de auditoría, se suma por la sección anterior.

### Resolución de problemas de auditoría

| Síntoma                                                     | Causa probable                                                                                  | Solución                                                                                                |
| ----------------------------------------------------------- | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Los cambios quedan con actor `system:<app>`                 | La escritura no pasó por `auditPrisma`, `withAuditContext` o `service.run`                      | Usar el cliente auditado; SQL crudo suelto no recibe contexto                                           |
| `relation "data_audit_log" does not exist`                  | Falta aplicar la migración                                                                      | `knx-audit migration` y `prisma migrate deploy`                                                         |
| El relay no envía nada                                      | Falta `DATA_AUDIT_RELAY_URL`, hay una transacción larga abierta o el lock lo tiene otra réplica | Revisar los avisos de arranque; el relay solo toma transacciones cerradas (`xmin` es global al clúster) |
| Eventos en `audit_event_outbox` con `dead = true`           | Se agotaron `AUDIT_EVENTS_MAX_ATTEMPTS` contra admin-bff                                        | Corregir la URL o la clave y poner `dead = false`, `attempts = 0` en esas filas                         |
| `verify` devuelve `LIVE_ROW_MISMATCH` o `LIVE_ROW_UNLOGGED` | Se modificó o insertó una fila sin pasar por el trigger                                         | Investigar el cambio directo; no hay reparación automática                                              |
| `verify` devuelve `ANCHOR_MISMATCH`                         | Se borraron o alteraron filas del log cubiertas por un ancla                                    | Investigar; restaurar desde backup                                                                      |
| `data_audit_log es append-only` al borrar o truncar         | Es el comportamiento esperado                                                                   | Purgar solo con `fn_knx_data_audit_purge`                                                               |

### Limitaciones conocidas

- Los tests de integración del SQL corren contra Postgres real en el CI de este repo; la extensión `auditPrisma` se prueba con un cliente simulado y su comportamiento contra Prisma 7 real debe confirmarse en cada BFF que la adopte.
- El outbox de eventos y el relay avanzan solo con transacciones cerradas: una transacción muy larga en cualquier base del clúster retrasa la entrega (no la pierde).
- Las escrituras al mismo registro se serializan por un lock de ese registro; las de registros distintos no.
- El verify global recorre todas las tablas auditadas: en tablas grandes conviene usarlo fuera de hora pico o por registro.
- crm-bff usa su propio `CsrfGuardExceptInternal` para eximir las rutas `/internal/*` del CSRF. Desde bff-kit 1.12 el camino recomendado es `@ServiceToService()` (exime solo con `X-Api-Key` y sin cookie de sesión) sobre un `CsrfGuard` global estándar.
- `sync-templates --kind bff` agrega `integration.yml` solo si el `package.json` del repo tiene el script `test:integration`; si no, lo omite con un aviso.

---

## Kit para sistemas nuevos

El kit permite levantar el backoffice de otra organización (los ejemplos usan `acme`) **sin tocar el código base**: instanciar
los repos con su nombre, conectar su API existente, generar pantallas CRUD desde su OpenAPI, aplicar su marca, autenticar con su
IdP y desplegar barato. Todo vive en `konnectere-platform` (scripts `knx:*` y paquetes) y en auth-bff (presets y traductor de
permisos). Disponible desde platform `1.14.0-beta.1` (canal `beta`, rama `develop`) y auth-bff `1.8.0-beta.1` (preset
guardian, `createApp`) y `1.8.0-beta.2` (`PERMISSIONS_MAP`, refresh M2M para el BFF proxy).

El recorrido completo por horas, con comandos verificados y troubleshooting, está en
[Un sistema nuevo en un día](../guide/sistema-nuevo-en-un-dia.md).

### Piezas

| Pieza                          | Qué hace                                                                                                                                                                                                                                                                                                                                                                                                                          | Guía detallada                                  |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| `pnpm knx:new` (wizard)        | Copia y renombra los repos elegidos (`consume` o `fork`), sin historia git, y los deja configurados con las elecciones de identidad, BFF, M2M, auditoría, notificaciones, despliegue, OTel y marca. Genera los `<id>-bff` proxy y los `<id>-web` vacíos nuevos y los cablea en el shell (`DEV_PROXY_*`, Ingress, registro); `--add-proxy-bff`/`--add-web` los agregan después. Verifica que no queden restos del nombre original. | [kit-sistemas.md](../guide/kit-sistemas.md)     |
| `pnpm knx:config`              | Cambia una elección después, de forma idempotente (`platform.config.json`, bloque de `.env.template`, ConfigMap, `docs/decisiones-instalacion.md`); lo ya instalado en la instancia cuenta como disponible.                                                                                                                                                                                                                       | [kit-sistemas.md](../guide/kit-sistemas.md)     |
| `pnpm knx:brand import`        | Convierte tokens W3C, Style Dictionary o Tokens Studio en un `brand.json` para `brandFromConfig`, con reporte de no mapeados y contraste AA.                                                                                                                                                                                                                                                                                      | [kit-sistemas.md](../guide/kit-sistemas.md)     |
| `ProxyModule` (bff-kit)        | BFF proxy sin base propia hacia una API existente: allowlist `proxy-routes.yaml`, permisos por ruta, CSRF con validación de origen, `bodyAllowlist` obligatorio en mutaciones, modos M2M y aserción firmada del actor. Plantilla `templates/bff-proxy`.                                                                                                                                                                           | [bff-proxy.md](../guide/bff-proxy.md)           |
| `@konnectere/bff-kit/m2m`      | Verificador para el core (Express o NestJS): token del cliente (scope/audience) + `X-Actor-Assertion` (firma, `htm`/`htu`, hash del cuerpo, anti-replay de `jti`); expone `req.client` y `req.actor`.                                                                                                                                                                                                                             | [bff-proxy.md §6](../guide/bff-proxy.md)        |
| `pnpm knx:crud`                | Pantallas CRUD del MFE (lista, detalle, alta/edición, baja, i18n, permisos, mocks, tests) y rutas del BFF proxy desde un OpenAPI; `--check` para CI.                                                                                                                                                                                                                                                                              | [crud.md](../guide/crud.md)                     |
| `PermissionMapper` (contracts) | Traduce permisos de otros formatos (`colon`, `dot`, `scope`, reglas y roles) a `<modulo>:<recurso>.<accion>`; auth-bff lo aplica con `PERMISSIONS_MAP`.                                                                                                                                                                                                                                                                           | [kit-sistemas.md](../guide/kit-sistemas.md)     |
| Preset `guardian` (auth-bff)   | `AUTH_<ID>_PRESET=guardian`: solo issuer, client id y secret; permisos desde `/v1/me`, PKCE, logout. Ver [guardian](https://github.com/josepanz/guardian). Para desarrollo, perfil `guardian` del compose (imagen `standalone`, `GUARDIAN_IMAGE`).                                                                                                                                                                                | [kit-sistemas.md §6](../guide/kit-sistemas.md)  |
| `@konnectere/allinone`         | Monta varios BFF (y el shell estático) en un proceso y un puerto, con env aislado por módulo, Redis compartido, health agregado y apagado ordenado. Ejemplos de imagen, compose y k8s.                                                                                                                                                                                                                                            | [allinone.md](../guide/allinone.md)             |
| `TelemetryModule` (bff-kit)    | OpenTelemetry opcional (`OTEL_ENABLED`): trazas HTTP, Postgres, Redis, Prisma y salientes con `traceparent`; el traceId se usa en `X-Request-Id`, auditoría y aserción del actor.                                                                                                                                                                                                                                                 | [observabilidad.md](../guide/observabilidad.md) |
| `@konnectere/e2e-kit`          | Playwright: config del ecosistema (puertos por `E2E_PORT`), sesión simulada con permisos por test, login por formulario o API, page object del shell, mocks, diagnóstico y a11y.                                                                                                                                                                                                                                                  | [e2e-kit.md](../guide/e2e-kit.md)               |

### Flujo resumido

```mermaid
flowchart LR
  A["knx:new<br/>wizard + elecciones"] --> B["knx:brand import<br/>brand.json"]
  A --> C["BFF proxy<br/>proxy-routes.yaml + M2M"]
  C --> D["knx:crud<br/>pantallas + rutas"]
  D --> E["core: verificador m2m<br/>reautoriza al actor"]
  E --> F["local: compose<br/>o allinone"]
  F --> G["e2e-kit + CI<br/>release por canal"]
  G --> H["knx:config<br/>cambiar decisiones"]
```

### Decisiones al instanciar

| Elección           | Flags de `knx:new`                                                                                                             | Recomendado                                                   |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------- |
| Identidad          | `--identity local,guardian` (`keycloak`, `auth0`, `entra`, `google`, `oidc`)                                                   | IdP corporativo + `local` de emergencia                       |
| Fuente de permisos | `--permissions-source local\|token\|endpoint\|mixed`, `--permissions-format`, `--permissions-module`                           | `endpoint` + `colon` con guardian; `token` con claims del IdP |
| BFF de negocio     | `--bff <id>-bff=db\|proxy` (un `<id>-bff` nuevo nace proxy, un `<id>-web` nuevo nace MFE vacío), `--upstream-url`, `--openapi` | `proxy` + `<id>-web` para APIs que ya existen                 |
| M2M hacia el core  | `--m2m <id>-bff=client-credentials`, `--actor-alg <id>-bff=EdDSA`                                                              | `client-credentials` + aserción firmada                       |
| Auditoría          | `--audit own,guardian`, `--audit-relay on\|off`                                                                                | propia; guardian como fuente si existe                        |
| Notificaciones     | `--notifications inbox,email,...` o `none`                                                                                     | `inbox,email`                                                 |
| Despliegue         | `--deploy k8s,allinone`                                                                                                        | `allinone` para free tier, `k8s` para producción              |
| Observabilidad     | `--otel on\|off`                                                                                                               | on donde haya collector                                       |
| Marca e idiomas    | `--brand-tokens`, `--languages`, `--default-language`                                                                          | tokens del equipo de diseño; `es,en`                          |
| Cookies            | `--cookie-prefix acme` (`knx:config cookie.prefix <v>`)                                                                        | el nombre de la instancia (default); sin fork                 |

### Seguridad del canal proxy → core

El proxy autentica al usuario (sesión, CSRF con validación de origen, rate limit), autoriza por ruta (deny-by-default), exige
`bodyAllowlist` en toda mutación (sin él no arranca; `bodyPassthrough: true` es un escape explícito, avisado y auditado) y se autentica ante el core con
credenciales de cliente de corta vida y scopes mínimos. Con modos que no llevan el token del usuario, envía una **aserción firmada
del actor** (JWT ≤ 60 s con `jti`, `htm`/`htu`, hash del cuerpo y `trace`), nunca un header de email plano. El core la verifica con
`@konnectere/bff-kit/m2m` y **vuelve a autorizar** (scope del cliente, permiso del actor, propiedad del dato). La checklist OWASP API
Top 10 cubierta por tests está en [bff-proxy.md §7](../guide/bff-proxy.md) y el checklist final del recorrido en
[Un sistema nuevo en un día §12](../guide/sistema-nuevo-en-un-dia.md).

### Limitaciones conocidas

- El shell de la instancia depende de sus MFE por versión publicada (`0.1.0`): su primer `pnpm install` va después de publicar
  `acme-*-web`.
- La imagen de guardian no es pública: el perfil `guardian` del compose usa la construida desde su repo
  (`guardian-standalone:local`) o la de `GUARDIAN_IMAGE`.
- El compose no crea las bases `acme_*` por defecto (`POSTGRES_USER`/`POSTGRES_BFF_DATABASES` en `compose/.env`) y las reglas extra
  de `PERMISSIONS_MAP` (más allá de `format`/`module`) se escriben a mano en el despliegue.

---

## Guías por repositorio

Los 11 repos tienen su guía técnica en `docs/guide/`, presente en las ramas develop, qa y master.

| Repo                     | Guía                                                                                                                                                                                              | Ramas                |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- |
| `konnectere-platform`    | [`docs/guia/guia-implementacion.md`](./guia-implementacion.md) (esta guía), [`docs/guide`](../guide/README.md) (scripts, paquetes y kit para sistemas nuevos) y [`docs/adr`](../adr)              | develop, qa y master |
| `konnectere-shell`       | [docs/guide](https://github.com/josepanz/konnectere-shell/tree/develop/docs/guide): pantallas, configuración (incluye marca e idioma), implementación, MFE y CLI `mfe:*`                          | develop, qa y master |
| `konnectere-crm-web`     | [docs/guide](https://github.com/josepanz/konnectere-crm-web/tree/develop/docs/guide): pantallas e implementación                                                                                  | develop, qa y master |
| `konnectere-content-web` | [docs/guide](https://github.com/josepanz/konnectere-content-web/tree/develop/docs/guide): pantallas, componentes para el shell e implementación                                                   | develop, qa y master |
| `konnectere-admin-web`   | [docs/guide](https://github.com/josepanz/konnectere-admin-web/tree/develop/docs/guide): pantallas de usuarios, roles y permisos                                                                   | develop, qa y master |
| `konnectere-auth-web`    | [docs/guide](https://github.com/josepanz/konnectere-auth-web/tree/develop/docs/guide): sesión, componentes y guardas de permisos                                                                  | develop, qa y master |
| `konnectere-auth-bff`    | [docs/guide](https://github.com/josepanz/konnectere-auth-bff/tree/develop/docs/guide): endpoints, proveedores OIDC, configuración e implementación                                                | develop, qa y master |
| `konnectere-admin-bff`   | [docs/guide](https://github.com/josepanz/konnectere-admin-bff/tree/develop/docs/guide): endpoints, configuración e implementación                                                                 | develop, qa y master |
| `konnectere-crm-bff`     | [docs/guide](https://github.com/josepanz/konnectere-crm-bff/tree/develop/docs/guide): endpoints, configuración, implementación y diagramas                                                        | develop, qa y master |
| `konnectere-content`     | [docs/guide](https://github.com/josepanz/konnectere-content/tree/develop/docs/guide): endpoints, configuración, implementación y diagramas                                                        | develop, qa y master |
| `konnectere-ui`          | [docs/guide](https://github.com/josepanz/konnectere-ui/tree/develop/docs/guide): componentes, tema y marcas, i18n y marca desde configuración (`i18n-marca.md`), implementación y troubleshooting | develop, qa y master |

---

## Resolución de problemas

| Síntoma                                                                | Causa probable                                                                                                                                       | Solución                                                                                                                                               |
| ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `pnpm install` pide autenticación o falla con 401/403 en `@josepanz/*` | Falta el token de GitHub Packages                                                                                                                    | Usar `env "npm_config_//npm.pkg.github.com/:_authToken=$(gh auth token)" pnpm install`. El token debe tener `read:packages`. No escribirlo en `.npmrc` |
| `prepare: husky` falla en la imagen de GitLab                          | La imagen alpine no tiene git                                                                                                                        | La plantilla ya define `HUSKY: '0'`                                                                                                                    |
| El primer push de un paquete devuelve `409`                            | `master`, `qa` y `develop` publican a la vez                                                                                                         | Pushear `master` primero y `qa` y `develop` después                                                                                                    |
| `gh secret set` o `gh variable set` fallan por permisos                | Token sin los scopes necesarios                                                                                                                      | Renovar con `gh auth refresh -s <scope>`                                                                                                               |
| `apply-rulesets.mjs` responde 403                                      | El plan Free no permite rulesets en repos privados                                                                                                   | El script lo informa y sale con 0. Aplicar cuando haya plan Pro                                                                                        |
| El job `security` no sube SARIF ni corre CodeQL en un repo privado     | Falta GHAS o el toggle                                                                                                                               | Ver [Seguridad en CI](#seguridad-en-ci-job-security-y-toggles). Encender con `gh variable set`                                                         |
| `mfe-bump` falla diciendo que el MFE no está registrado                | El MFE no está en el registro del shell                                                                                                              | Correr `pnpm mfe:add <id>` en el shell                                                                                                                 |
| Los workflows no arrancan tras el primer push                          | Actions deshabilitado en el repo                                                                                                                     | `enable-security-features.mjs` lo habilita                                                                                                             |
| El Job de migración falla en el deploy                                 | Migraciones fallidas o `DATABASE_URL` incorrecto                                                                                                     | Revisar los logs del Job. El deploy no actualiza el Deployment mientras el Job no esté `Complete`                                                      |
| El Job de migración no se puede reaplicar                              | `spec.template` de un Job es inmutable                                                                                                               | `deploy.yml` lo borra antes de aplicar. Hacerlo a mano con `kubectl delete job`                                                                        |
| `konnectere_content` no existe tras levantar compose                   | El init de Postgres solo corre con volumen nuevo                                                                                                     | `CREATE DATABASE konnectere_content` dentro del contenedor                                                                                             |
| `pnpm` avisa de `engines` (Node 22 en lugar de 24)                     | Versión local de Node                                                                                                                                | `nvm use` con Node 24 (`.nvmrc`)                                                                                                                       |
| `mfe-drift-report` no crea issue                                       | Variable apagada                                                                                                                                     | `gh variable set MFE_DRIFT_REPORT -b true -R josepanz/konnectere-shell`                                                                                |
| `trivy:image` bloquea el deploy                                        | Vulnerabilidad HIGH o CRITICAL con fix en la imagen                                                                                                  | Actualizar la base o la dependencia. Excepciones justificadas en `.trivyignore`                                                                        |
| La marca no se aplica y la consola dice `[shell] marca inválida`       | El JSON no pasa `brandFromConfig` (id no kebab-case, color con `;` o `url(`, URL `http:`), o `BRAND_URL` dio HTTP distinto de 2xx o tardó más de 5 s | Leer `issues` en el error de consola, corregir el JSON y reiniciar el pod. Mientras tanto el shell usa la marca por defecto                            |
| La marca o los overrides funcionan en local pero no en el cluster      | El JSON, el logo o la fuente están en otro origen y la CSP los bloquea                                                                               | Agregar el origen a `CSP_EXTRA_ORIGINS` del shell                                                                                                      |
| Un override no se ve en pantalla                                       | Namespace o clave incorrectos, o el JSON no tiene la forma `{ idioma: { namespace: { clave: texto } } }`                                             | Revisar la clave en el catálogo del paquete; el shell lista en consola (`console.warn`) las entradas ignoradas                                         |
| El menú de un MFE no cambia de idioma ni acepta overrides              | El namespace de sus textos no coincide con el `id` del módulo, o el label no sale de su catálogo                                                     | Registrar el catálogo con `defineMessages('<id>', ...)` y armar el label con `xxxText`                                                                 |
| Un servicio responde 401 a sus pares del ecosistema                    | La cookie o la clave M2M no coincide con la de `auth-bff` o con `SERVICE_API_KEYS`                                                                   | Usar la misma `SESSION_STRATEGY` y `SESSION_JWT_KEYS`, y la clave cuyo hash está en `SERVICE_API_KEYS`                                                 |

---

## Glosario

| Término                  | Definición                                                                                                                                        |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| **BFF**                  | Backend for Frontend. Servicio NestJS que expone `/api/<modulo>/v1` a un MFE. Un BFF por MFE.                                                     |
| **MFE**                  | Micro frontend. Paquete npm que exporta un `KonnectereModule`.                                                                                    |
| **Shell**                | Host React que compone los MFE en navegación y rutas.                                                                                             |
| **KonnectereModule**     | Manifest de un MFE (`defineModule` de `@konnectere/contracts`): id, rutas, navegación y permisos.                                                 |
| **Module Federation**    | Carga de un MFE en runtime desde su `remoteEntry.js`, sin rebuild del shell. Opcional.                                                            |
| **Build-time**           | Integración por dependencia npm: el MFE se compila dentro del shell. Modo por defecto.                                                            |
| **bff-kit**              | Paquete `@josepanz/konnectere-bff-kit` con módulos y guards NestJS para los BFF.                                                                  |
| **Contracts**            | Paquete `@josepanz/konnectere-contracts` con manifest, permisos, HTTP, eventos y problem details.                                                 |
| **Canal**                | Dist-tag y tag de imagen por rama: `latest` (master), `next` (qa), `beta` (develop).                                                              |
| **semantic-release**     | Herramienta que calcula la versión a partir de Conventional Commits y publica.                                                                    |
| **Conventional Commits** | Formato de mensajes de commit (`feat:`, `fix:`, `docs:`, ...) que valida commitlint.                                                              |
| **Gitflow**              | Modelo de ramas: `master`, `qa`, `develop`, más `feature/*`, `bugfix/*`, `release/*`, `hotfix/*`.                                                 |
| **Propagación**          | Llevar un release de MFE al shell mediante palabras clave (`[auto-merge]`, `[mr]`, `[skip]`).                                                     |
| **Job de migración**     | Job de k8s que corre `prisma migrate deploy` antes del rollout.                                                                                   |
| **M2M**                  | Comunicación servicio a servicio con `X-Api-Key`.                                                                                                 |
| **Broadcast**            | Notificación administrable a un destino (todos, tenant, grupo, unidad, usuarios o permiso).                                                       |
| **RecipientResolver**    | Puerto de content que resuelve los usuarios de un destino jerárquico (`claims` o `http`).                                                         |
| **knx_sid**              | Cookie de sesión (httpOnly, SameSite=Lax); `__Host-knx_sid` con Secure y sin dominio. Con `COOKIE_PREFIX`, `<prefijo>_sid`.                       |
| **knx_csrf**             | Cookie CSRF legible por el front (double submit con `X-CSRF-Token`). Con `COOKIE_PREFIX`, `<prefijo>_csrf`.                                       |
| **COOKIE_PREFIX**        | Prefijo de los nombres de cookie de una instancia (`acme` → `acme_sid`, `acme_csrf`); por defecto `knx`.                                          |
| **OIDC**                 | OpenID Connect. Flujo Authorization Code con PKCE.                                                                                                |
| **IdP**                  | Proveedor de identidad: Keycloak, Auth0, Google, Microsoft Entra ID, u otro con discovery OIDC.                                                   |
| **ADR**                  | Architecture Decision Record. Decisiones en `docs/adr/`.                                                                                          |
| **Compose**              | `docker compose` con la infraestructura local (`compose/`).                                                                                       |
| **GHAS**                 | GitHub Advanced Security. Requerido en repos privados para CodeQL, dependency-review y SARIF.                                                     |
| **Toggle**               | Variable del repo (`SECURITY_*`) que activa un job de seguridad en repos privados.                                                                |
| **Marca (brand)**        | Identidad visual (nombre, logo, favicon, fuente y tokens de color) de `@konnectere/ui`. Puede venir de la config del shell (`BRAND`/`BRAND_URL`). |
| **Override (i18n)**      | Texto que el operador reemplaza sin recompilar, cargado desde `I18N_OVERRIDES_URL`: `{ idioma: { namespace: { clave: texto } } }`.                |
| **Instancia**            | Copia renombrada del ecosistema para otra organización (`knx:new`), con sus elecciones en `platform.config.json`.                                 |
| **BFF proxy**            | BFF sin base propia (`ProxyModule`) que reenvía a una API existente solo las rutas de `proxy-routes.yaml`.                                        |
| **Aserción del actor**   | JWT corto firmado por el proxy (`X-Actor-Assertion`) que identifica al operador ante el core; lo verifica `@konnectere/bff-kit/m2m`.              |
| **allinone**             | Modo de un solo proceso y puerto con varios BFF y el shell (`@konnectere/allinone`).                                                              |
| **Namespace (i18n)**     | Agrupa los textos de un paquete (`ui`, `shell`, `auth`, `admin`, `crm`, `content`). El de un MFE es su `id`.                                      |
