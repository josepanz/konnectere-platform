# Konnectere Platform

> Guía técnica (referencia, implementación, troubleshooting y diagramas): [docs/guide/README.md](docs/guide/README.md)
>
> Guía maestra del ecosistema (visión, de cero a local, BFF y MFE nuevos, CI/CD, k8s, seguridad, glosario): [docs/guia/guia-implementacion.md](docs/guia/guia-implementacion.md) · PDF: `pnpm docs:pdf`

[![CI](https://github.com/josepanz/konnectere-platform/actions/workflows/ci.yml/badge.svg)](https://github.com/josepanz/konnectere-platform/actions/workflows/ci.yml)
[![Release](https://github.com/josepanz/konnectere-platform/actions/workflows/release.yml/badge.svg)](https://github.com/josepanz/konnectere-platform/actions/workflows/release.yml)
![node](https://img.shields.io/badge/node-%3E%3D24-339933)
![license](https://img.shields.io/badge/license-MIT-blue)

> **English (short):** Konnectere is a generic micro-frontend platform for internal systems (ERP/CRM/back-office).
> This repo holds the shared **MFE contract** (`KonnectereModule`), the **BFF kit** for NestJS, shared lint/TS/prettier/commitlint
> configs, CI/CD + Docker + Kubernetes **templates**, the local **docker-compose** stack (Postgres, Redis, Keycloak, Mailpit),
> ADRs and the canonical agent rules. Packages are published to GitHub Packages as `@josepanz/konnectere-*` and consumed
> through a pnpm alias as `@konnectere/*`.

Konnectere es una plataforma genérica de **micro frontends (MFE)** para sistemas internos (ERP, CRM, backoffice).
Cada MFE es un paquete npm que exporta un manifest `KonnectereModule`; el shell los compone y cada MFE tiene su
propio BFF NestJS. Este repo es la base común del ecosistema.

## Mapa del ecosistema

| Repo                                                                         | Rol                                                                                                  | Tipo | Puerto                                                                   | Paquete npm / imagen                                                                                                  |
| ---------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- | ---- | ------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------- |
| [konnectere-platform](https://github.com/josepanz/konnectere-platform)       | Contratos, configs compartidas, plantillas, compose, ADRs, reglas de agentes (este repo)             | lib  | — (compose: Postgres 5432, Redis 6379, Keycloak 8081, Mailpit 1025/8025) | `@josepanz/konnectere-contracts`, `-bff-kit`, `-eslint-config`, `-tsconfig`, `-prettier-config`, `-commitlint-config` |
| [konnectere-ui](https://github.com/josepanz/konnectere-ui)                   | Design system (Tailwind 4, Radix, Storybook)                                                         | lib  | 6006 (Storybook)                                                         | `@josepanz/konnectere-ui`                                                                                             |
| [konnectere-shell](https://github.com/josepanz/konnectere-shell)             | Host React que compone los MFEs                                                                      | app  | 8080 (imagen); 5173 (`pnpm dev`)                                         | `ghcr.io/josepanz/konnectere-shell`                                                                                   |
| [konnectere-auth-web](https://github.com/josepanz/konnectere-auth-web)       | MFE de autenticación                                                                                 | mfe  | 5173 (dev standalone)                                                    | `@josepanz/konnectere-auth-web`                                                                                       |
| [konnectere-auth-bff](https://github.com/josepanz/konnectere-auth-bff)       | BFF OIDC: sesión en Redis y cookie `knx_sid`                                                         | bff  | 3001                                                                     | `ghcr.io/josepanz/konnectere-auth-bff`                                                                                |
| [konnectere-admin-web](https://github.com/josepanz/konnectere-admin-web)     | MFE de administración de usuarios y roles                                                            | mfe  | 5173 (dev standalone)                                                    | `@josepanz/konnectere-admin-web`                                                                                      |
| [konnectere-admin-bff](https://github.com/josepanz/konnectere-admin-bff)     | BFF de administración (Keycloak Admin API + auditoría)                                               | bff  | 3002                                                                     | `ghcr.io/josepanz/konnectere-admin-bff`                                                                               |
| [konnectere-crm-web](https://github.com/josepanz/konnectere-crm-web)         | MFE de CRM                                                                                           | mfe  | 5173 (dev standalone)                                                    | `@josepanz/konnectere-crm-web`                                                                                        |
| [konnectere-crm-bff](https://github.com/josepanz/konnectere-crm-bff)         | BFF de CRM                                                                                           | bff  | 3003                                                                     | `ghcr.io/josepanz/konnectere-crm-bff`                                                                                 |
| [konnectere-content](https://github.com/josepanz/konnectere-content)         | Servicio de comunicaciones (email, SMS, push), plantillas y centro de notificaciones (BFF + API M2M) | bff  | 3004                                                                     | `ghcr.io/josepanz/konnectere-content`                                                                                 |
| [konnectere-content-web](https://github.com/josepanz/konnectere-content-web) | MFE de administración de plantillas, mensajes y notificaciones                                       | mfe  | 5173 (dev standalone)                                                    | `@josepanz/konnectere-content-web`                                                                                    |

Los puertos de los BFF son los de su `PORT` en `.env.template`; el 5173 de los MFE y del shell en desarrollo es el de `vite`. Las imágenes de shell y BFF se publican en `ghcr.io/josepanz/<repo>` (workflow Docker); las librerías y los MFE se publican como paquete npm.

Arquitectura completa: [ARCHITECTURE.md](./ARCHITECTURE.md) · decisiones: [docs/adr](./docs/adr).

## Contenido de este repo

| Ruta                                                     | Contenido                                                                                                                                   |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/contracts`                                     | `@josepanz/konnectere-contracts`: `KonnectereModule`, `defineModule`, permisos, `HttpClient`, `EventBus`, registro de remotes, problem+json |
| `packages/bff-kit`                                       | `@josepanz/konnectere-bff-kit`: `SessionModule`, `SessionGuard`, `@RequirePermissions`, `CsrfGuard`, `X-Request-Id`, `ProblemDetailsFilter` |
| `packages/allinone`                                      | `@josepanz/konnectere-allinone`: host que monta varios BFF (`createApp`) y el shell en un solo proceso (free tier)                          |
| `packages/e2e-kit`                                       | `@josepanz/konnectere-e2e-kit`: fixtures y helpers de Playwright (sesión sin IdP, page object del shell, mocks, a11y)                       |
| `packages/eslint-config`                                 | Presets flat `base`, `react`, `nest` (con SonarJS y límites de complejidad)                                                                 |
| `packages/tsconfig`                                      | `base.json`, `react-lib.json`, `react-app.json`, `nest.json`                                                                                |
| `packages/prettier-config`, `packages/commitlint-config` | Formato y conventional commits                                                                                                              |
| `templates/`                                             | Workflows GitHub, `.gitlab-ci.yml`, Dockerfiles, nginx, k8s (kustomize), docs, reglas de agentes                                            |
| `scripts/`                                               | `sync-templates`, `enable-security-features`, `apply-rulesets`, `check-bundle-size`, `mfe/{notify,bump,drift}`                              |
| `compose/`                                               | Postgres 18, Redis 8, Keycloak con realm `konnectere`, Mailpit                                                                              |
| `docs/agents/RULES.md`                                   | Reglas canónicas para quien implemente los demás repos                                                                                      |

## Quick start

```bash
nvm use                 # Node 24
pnpm install            # pnpm 12.29.0 (lo fija packageManager)
pnpm verify             # lint + typecheck + test + build + términos prohibidos
```

Infraestructura local (todo DEV-ONLY):

```bash
cp compose/.env.example compose/.env
docker compose -f compose/docker-compose.yml up -d     # profiles: infra | idp | mail | all
```

- Keycloak: <http://localhost:8081> (admin de consola: ver `compose/.env`), realm `konnectere`.
- Usuarios demo (sólo desarrollo): `demo.admin` / `DevOnly-Admin-1234` (rol `platform-admin`) y
  `demo.viewer` / `DevOnly-Viewer-1234` (rol `crm-viewer`).
- Cliente confidencial `konnectere-auth-bff`, secret `dev-only-client-secret-change-me`.
- Postgres crea una base por BFF (`konnectere_auth`, `konnectere_admin`, `konnectere_crm`, `konnectere_content`; el init sólo corre con un volumen nuevo: en uno existente, `CREATE DATABASE konnectere_content`). Redis en `:6379`. Mailpit: SMTP `:1025`, UI y API `:8025`. Profile opcional `content` (combinar con `infra`: `--profile infra --profile content`) levanta `konnectere-content` (`:3004`).

## Consumir los paquetes

Los paquetes son **privados** (GitHub Packages del usuario; **no es una librería npm pública**). Se publican con scope
`@josepanz` porque GitHub exige scope = owner. Se consumen con un **alias pnpm** para que el código importe `@konnectere/*` ([ADR 0006](./docs/adr/0006-scope-npm-alias.md)).

`.npmrc` del repo consumidor:

```ini
@josepanz:registry=https://npm.pkg.github.com
```

Credencial: **no** va en el `.npmrc` del repo (pnpm 12 ignora `${NODE_AUTH_TOKEN}` en el `.npmrc` de proyecto). En local,
por variable de entorno (nunca a disco):

```bash
env "npm_config_//npm.pkg.github.com/:_authToken=$(gh auth token)" pnpm install     # bash
```

```powershell
${env:npm_config_//npm.pkg.github.com/:_authToken} = (gh auth token)               # PowerShell
```

Alternativa: `//npm.pkg.github.com/:_authToken=<TOKEN con read:packages>` en `~/.npmrc` del usuario.

En GitHub Actions, `actions/setup-node` con `registry-url` y `scope` + `NODE_AUTH_TOKEN` hace lo mismo
(las plantillas ya lo incluyen).

`package.json` del consumidor:

```json
{
  "dependencies": {
    "@konnectere/contracts": "npm:@josepanz/konnectere-contracts@^1.0.0"
  },
  "devDependencies": {
    "@josepanz/konnectere-eslint-config": "^1.0.0",
    "@josepanz/konnectere-tsconfig": "^1.0.0"
  }
}
```

**Acceso desde otros repos privados**: para que un workflow de otro repo lea un paquete con `GITHUB_TOKEN`, en GitHub ir a
_Packages > (paquete) > Package settings > Manage Actions access_ y agregar el repo consumidor (paso manual; no hay API
para ello en repos privados de usuario). Alternativa: secret `PACKAGES_TOKEN` (PAT con `read:packages`) en el repo consumidor.

## Primer release de un paquete nuevo

El primer release crea el paquete en GitHub Packages; si `master`, `qa` y `develop` publican a la vez, GitHub responde
`409`. Pushear **`master` primero**, y `qa` y `develop` después. El paso de publicación reintenta con backoff exponencial
(`scripts/publish-with-retry.mjs`).

## Onboarding de un repo nuevo

```bash
gh repo create josepanz/<repo> --private --source . --description "..."
printf '%s' "$(gh auth token)" | gh secret set PACKAGES_TOKEN -R josepanz/<repo>
# sincronizar plantillas (ver flags abajo) y pushear master primero, luego qa y develop
node konnectere-platform/scripts/sync-templates.mjs <ruta> --kind web|lib|bff [--mfe | --shell] [--migrate] [--name <repo>] [--module <id>] [--dry-run]
node konnectere-platform/scripts/enable-security-features.mjs <repo>    # alertas, security fixes, Actions, sólo merge commit
node konnectere-platform/scripts/apply-rulesets.mjs <repo> --dry-run    # protección de ramas (ver "Rulesets")
```

`enable-security-features.mjs <repo...|--all> [--dry-run]` habilita por API vulnerability alerts, automated security fixes
y Actions, y deja el repo en **sólo merge commit** (`allow_squash_merge=false`, `allow_rebase_merge=false`,
`delete_branch_on_merge=true`). Habilitar Actions evita que los workflows no arranquen tras el primer push.
En repos **públicos** activa además secret scanning nativo y push protection (idempotente); en privados no los toca.
Las plantillas (`sync-templates.mjs`) crean `.npmrc`, `pnpm-workspace.yaml`, `bundle-budget.json`, `.gitleaks.toml`, `.trivyignore`, `.jscpd.json` y `sonar-project.properties` sólo si no existen.

### Seguridad en CI

El job `security` (workflow reutilizable `security.yml`, [ADR 0014](./docs/adr/0014-seguridad-en-ci-siempre-activo-vs-toggles.md)) corre
siempre gitleaks, Trivy (`fs` y, en `docker.yml`, `image` antes del push) y jscpd, y falla ante hallazgos. CodeQL, dependency-review,
subida SARIF y SonarCloud corren si el repo es público o si la variable del repo vale `true`:

```bash
gh variable set SECURITY_CODEQL --body true -R josepanz/<repo>   # también SECURITY_DEPENDENCY_REVIEW, SECURITY_SARIF_UPLOAD, SECURITY_SONAR
```

La calidad (SonarJS, complejidad, tamaño) vive en `@konnectere/eslint-config` (ver su README).

Flags de `sync-templates.mjs`: `--mfe` (el repo es un MFE `lib|web`: agrega `mfe-notify.yml` y `scripts/mfe/notify.mjs`),
`--shell` (el repo es el shell: agrega `mfe-bump.yml`, `mfe-drift-report.yml` y `scripts/mfe/*`; sólo con `--kind web`),
`--name <repo>` (reemplaza el nombre en k8s y en `{{REPO_NAME}}`), `--module <id>` (módulo para k8s y `MODULE_ID` del Dockerfile; si falta se toma del `ARG MODULE_ID` del Dockerfile existente o del nombre `konnectere-<modulo>[-bff|-web]`, y un `bff` sin módulo inferible falla)
y `--dry-run` (lista lo que escribiría sin tocar archivos). `--mfe` y `--shell` son excluyentes y `--mfe` no aplica a `bff`. Todos reciben
`dependabot.yml` y `dependabot-auto-merge.yml`; `lib` y `web` reciben `check-bundle-size.mjs`. `--migrate` (sólo `bff`; se detecta solo si el
Dockerfile destino tiene el target `migrate` o existe un `job-migrate.yaml`) activa las migraciones como Job: segunda imagen
`<repo>-migrate` en `docker.yml`, componente `k8s/components/migrate`, espera del Job en `deploy.yml` y el job `image-smoke` del CI
([ADR 0013](./docs/adr/0013-migraciones-como-job-e-imagen-minima.md)). Un archivo con
`konnectere:keep` no se sobrescribe. Secrets del repo: `PACKAGES_TOKEN` (y como secret de Dependabot);
`AUTOMERGE_TOKEN` opcional para que el auto-merge de Dependabot dispare el release.

## Rulesets (listos, sin aplicar)

`templates/github/rulesets/{master,qa,develop}.json`: PR obligatorio con 1 aprobación, descarta aprobaciones viejas, check
requerido `verify` (CI), sólo merge commit, sin force push ni borrado de rama; el owner (`RepositoryRole` 5 = admin)
tiene bypass total. El plan Free los rechaza en repos privados: `apply-rulesets.mjs` lo detecta (HTTP 403), lo informa y sale con 0.

```bash
node scripts/apply-rulesets.mjs <repo...> [--dry-run]   # crea o actualiza (por nombre protect-<rama>)
# cuando pases a Pro:
node scripts/apply-rulesets.mjs --all
```

## Seguridad de dependencias

CI: `pnpm audit --audit-level=high --prod=false` antes del build. `pnpm-workspace.yaml` de BFF fuerza
`overrides: { effect: '>=3.22.1 <4' }` (GHSA-7589-6fvf-x4pw, transitiva de prisma 7.10.1). Un advisory sin fix se ignora con
`auditConfig.ignoreGhsas` y justificación (ver `templates/docs/SECURITY.md`). Dependabot (semanal, hacia `develop`, grupos
minor/patch, ignora `@josepanz/*` y `@konnectere/*`) y auto-merge de patch/minor con merge commit: ver
[ADR 0012](./docs/adr/0012-cadena-de-suministro.md).

## Verificación real de GitLab CI y Kubernetes

Dos workflows reutilizables ejecutan de verdad lo que las plantillas solo describían:

- `gitlab-ci-verify.yml`: corre `templates/gitlab/.gitlab-ci.yml` con [gitlab-ci-local](https://github.com/firecow/gitlab-ci-local) contra un repo de cada tipo (ui, crm-web, shell, crm-bff, content): lint, audit, gitleaks, trivy:fs, jscpd, test, build y los `docker build` del job `docker`. Se omiten (y se validan con `--preview`) release, push a registry, trivy:image, sonarcloud, deploy y mfe-notify/mfe-bump: necesitan credenciales o un registry real.
- `k8s-verify.yml`: cluster kind (con Calico) + Postgres, Redis y Keycloak con el realm del ecosistema; despliega con el paso de `deploy.yml` de cada repo (kustomize real, imágenes de ghcr, Job de migración borrado y reaplicado), valida limits, probes y NetworkPolicy, y hace smoke HTTP y login OIDC.

Las dependencias `@josepanz` y las imágenes de ghcr son privadas y el `GITHUB_TOKEN` de este repo no lee los paquetes de otros repos: hace falta el secret `PACKAGES_TOKEN` (PAT con `read:packages`) en este repo o heredado de quien llame. La plantilla `platform-verify.yml` (solo en el shell) los invoca con el secret del shell (`workflow_dispatch`). Sin credencial los jobs se omiten.

## Propagación de un MFE al shell

Por defecto un release de MFE **no** toca el shell. Se pide en el PR del MFE (título, descripción o cualquier commit),
sin distinguir mayúsculas: `[auto-merge]` (PR en el shell que se mergea solo cuando pasan los checks), `[mr]` o `[pr]` (PR
abierto para revisar), `[skip]` o `[no-install]` (anula todo). En `latest` (master) `[auto-merge]` pasa a `[mr]`.
Destino: beta/develop -> `develop`, next/qa -> `qa`, latest/master -> `master`. Flujo: `mfe-notify.yml` (MFE, tras el
workflow Release) -> `repository_dispatch` `mfe-release` -> `mfe-bump.yml` (shell). Si el MFE no está registrado en el shell
falla con un mensaje: hay que usar `pnpm mfe:add` primero. Detalle y motivos: [ADR 0011](./docs/adr/0011-propagacion-mfe-al-shell.md).

Reporte de atraso (apagado): en el shell, `gh variable set MFE_DRIFT_REPORT -b true -R josepanz/<shell>`; `mfe-drift-report.yml`
corre cada lunes, compara versión instalada vs dist-tag del canal por rama y mantiene un issue `mfe-drift`.

## Presupuesto de bundle

`bundle-budget.json` (plantilla en `templates/repo/`) define por entrada globs de JS/CSS/`remoteEntry.js` y límites gzip/brotli en KB.
`node scripts/check-bundle-size.mjs [--json] [--out f] [--base f] [--markdown-out f]` falla si se excede. En PRs, `ci.yml`
comenta (o actualiza) una tabla con la diferencia contra la última corrida verde de la rama base, usando sólo `gh` y el job summary.

## Minutos de GitHub Actions (plan Free, 2000 min/mes)

Las plantillas ya optimizan: `concurrency` con `cancel-in-progress` (excepto release y deploy), cache de pnpm y de Docker
(`type=gha`), E2E sólo en PRs y en push a `qa`/`master`, `verify` siempre reportado (sin `paths-ignore`, los PRs solo-docs no quedan bloqueados) y sin push+PR duplicado en ramas cortas.
Ver el consumo: `gh api /users/josepanz/settings/billing/actions` (si responde 404 o 410, usar la página web:
GitHub > Settings > Billing and plans > Usage).

## Crear un MFE nuevo en 3 pasos

1. **Repo**: crear `konnectere-<mod>-web` y `konnectere-<mod>-bff`; correr
   `node konnectere-platform/scripts/sync-templates.mjs <ruta> --kind web --mfe` (o `--kind bff`) para CI/CD, Docker, k8s, docs y `.agents/`.
   Con `--scaffold --module <mod>` agrega además un MFE vacío (manifest, Vite, tsconfig, tests) listo para `pnpm knx:crud --out`;
   en una instancia creada con `knx:new`, `pnpm knx:new --add-web <mod> --dest <instancia>` lo crea y lo registra en el shell.
2. **Manifest**: en el MFE, exportar el módulo con `defineModule`:

   ```ts
   import { defineModule } from '@konnectere/contracts';

   export default defineModule({
     id: 'crm',
     displayName: 'CRM',
     version: '1.0.0',
     basePath: '/crm',
     navigation: [
       {
         id: 'contacts',
         label: 'Contactos',
         path: '/crm/contacts',
         icon: 'users',
         permission: 'crm:contacts.read',
       },
     ],
     routes: { private: [{ path: 'contacts', lazy: () => import('./pages/contacts') }] },
     permissions: ['crm:contacts.read', 'crm:contacts.write'],
   });
   ```

3. **BFF y registro**: en el BFF, `SessionModule.forRoot(sessionOptionsFromEnv())` (estrategia `redis` o `jwt`), `SessionGuard`, `@RequirePermissions('crm:contacts.read')`,
   `ProblemDetailsFilter` y `RequestIdMiddleware` de `@konnectere/bff-kit`; definir los permisos en el proveedor de identidad (o en la base de auth-bff) y
   agregar el módulo al shell (dependencia npm, o una entrada en el `RemoteRegistry` para Module Federation).

## Flujo de trabajo

Gitflow: `master` (producción), `qa`, `develop`; `feature/*`, `bugfix/*`, `release/*`, `hotfix/*`. Conventional Commits.
semantic-release publica `latest` desde `master`, `next` desde `qa` y `beta` desde `develop`. Detalle en
[CONTRIBUTING.md](./CONTRIBUTING.md) y [ADR 0007](./docs/adr/0007-gitflow-release.md).

## Licencia

MIT © 2026 José Panza.
