# Konnectere Platform

[![CI](https://github.com/josepanz/konnectere-platform/actions/workflows/ci.yml/badge.svg)](https://github.com/josepanz/konnectere-platform/actions/workflows/ci.yml)
[![Release](https://github.com/josepanz/konnectere-platform/actions/workflows/release.yml/badge.svg)](https://github.com/josepanz/konnectere-platform/actions/workflows/release.yml)
![node](https://img.shields.io/badge/node-%3E%3D24-339933)
![license](https://img.shields.io/badge/license-MIT-blue)

> **English (short):** Konnectere is a generic micro-frontend platform for internal systems (ERP/CRM/back-office).
> This repo holds the shared **MFE contract** (`KonnectereModule`), the **BFF kit** for NestJS, shared lint/TS/prettier/commitlint
> configs, CI/CD + Docker + Kubernetes **templates**, the local **docker-compose** stack (Postgres, Redis, Keycloak),
> ADRs and the canonical agent rules. Packages are published to GitHub Packages as `@josepanz/konnectere-*` and consumed
> through a pnpm alias as `@konnectere/*`.

Konnectere es una plataforma genérica de **micro frontends (MFE)** para sistemas internos (ERP, CRM, backoffice).
Cada MFE es un paquete npm que exporta un manifest `KonnectereModule`; el shell los compone y cada MFE tiene su
propio BFF NestJS. Este repo es la base común del ecosistema.

## Mapa del ecosistema

| Repo                                                                     | Rol                                                                                      |
| ------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------- |
| [konnectere-platform](https://github.com/josepanz/konnectere-platform)   | Contratos, configs compartidas, plantillas, compose, ADRs, reglas de agentes (este repo) |
| [konnectere-ui](https://github.com/josepanz/konnectere-ui)               | Design system (Tailwind 4, Radix, Storybook)                                             |
| [konnectere-shell](https://github.com/josepanz/konnectere-shell)         | Host React que compone los MFEs                                                          |
| [konnectere-auth-web](https://github.com/josepanz/konnectere-auth-web)   | MFE de autenticación                                                                     |
| [konnectere-auth-bff](https://github.com/josepanz/konnectere-auth-bff)   | BFF OIDC: sesión en Redis y cookie `knx_sid`                                             |
| [konnectere-admin-web](https://github.com/josepanz/konnectere-admin-web) | MFE de administración de usuarios y roles                                                |
| [konnectere-admin-bff](https://github.com/josepanz/konnectere-admin-bff) | BFF de administración (Keycloak Admin API + auditoría)                                   |
| [konnectere-crm-web](https://github.com/josepanz/konnectere-crm-web)     | MFE de CRM                                                                               |
| [konnectere-crm-bff](https://github.com/josepanz/konnectere-crm-bff)     | BFF de CRM                                                                               |

Arquitectura completa: [ARCHITECTURE.md](./ARCHITECTURE.md) · decisiones: [docs/adr](./docs/adr).

## Contenido de este repo

| Ruta                                                     | Contenido                                                                                                                                   |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/contracts`                                     | `@josepanz/konnectere-contracts`: `KonnectereModule`, `defineModule`, permisos, `HttpClient`, `EventBus`, registro de remotes, problem+json |
| `packages/bff-kit`                                       | `@josepanz/konnectere-bff-kit`: `SessionModule`, `SessionGuard`, `@RequirePermissions`, `CsrfGuard`, `X-Request-Id`, `ProblemDetailsFilter` |
| `packages/eslint-config`                                 | Presets flat `base`, `react`, `nest`                                                                                                        |
| `packages/tsconfig`                                      | `base.json`, `react-lib.json`, `react-app.json`, `nest.json`                                                                                |
| `packages/prettier-config`, `packages/commitlint-config` | Formato y conventional commits                                                                                                              |
| `templates/`                                             | Workflows GitHub, `.gitlab-ci.yml`, Dockerfiles, nginx, k8s (kustomize), docs, reglas de agentes                                            |
| `scripts/sync-templates.mjs`                             | Copia las plantillas en otro repo                                                                                                           |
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
- Postgres crea una base por BFF (`konnectere_auth`, `konnectere_admin`, `konnectere_crm`). Redis en `:6379`. Mailpit UI en `:8025`.

## Consumir los paquetes

Los paquetes son **privados** (GitHub Packages del usuario; **no es una librería npm pública**). Se publican con scope
`@josepanz` porque GitHub exige scope = owner. Se consumen con un **alias pnpm** para que el código importe `@konnectere/*` ([ADR 0006](./docs/adr/0006-scope-npm-alias.md)).

`.npmrc` del repo consumidor:

```ini
@josepanz:registry=https://npm.pkg.github.com
```

Credencial (en `~/.npmrc`, no en el repo; pnpm 12 ignora tokens con `${VAR}` en `.npmrc` de proyecto):

```ini
//npm.pkg.github.com/:_authToken=<TOKEN con read:packages>
```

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

## Crear un MFE nuevo en 3 pasos

1. **Repo**: crear `konnectere-<mod>-web` y `konnectere-<mod>-bff`; correr
   `node konnectere-platform/scripts/sync-templates.mjs <ruta> --kind web` (o `bff`) para CI/CD, Docker, k8s, docs y `.agents/`.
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
semantic-release publica `latest` desde `master`, `rc` desde `qa` y `dev` desde `develop`. Detalle en
[CONTRIBUTING.md](./CONTRIBUTING.md) y [ADR 0007](./docs/adr/0007-gitflow-release.md).

## Licencia

MIT © 2026 José Panza.
