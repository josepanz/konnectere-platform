---
status: aceptado
date: 2026-12-11
deciders: José Panza
---

# 0007. Gitflow master/qa/develop y canales de semantic-release

## Decisión

- Ramas largas: `master` (producción, **no** `main`), `qa`, `develop`.
- `feature/*` y `bugfix/*`: desde `develop` hacia `develop`. `release/*`: desde `develop` hacia `qa` y luego `master`.
  `hotfix/*`: desde `master` hacia `master` con back-merge a `qa` y `develop`.
- semantic-release con Conventional Commits: `master` = estable (dist-tag `latest`), `qa` = prerelease `rc`,
  `develop` = prerelease `dev`. commitlint + husky + lint-staged validan en local.
- semantic-release 26 requiere Node >= 26.13: el job de release usa Node 26; el runtime de las apps sigue en Node 24.

### Publicación multi-paquete en este repo

Opciones: changesets, `multi-semantic-release`, o semantic-release de raíz con versión única.
Se elige **semantic-release de raíz con versionado en lockstep** (todos los paquetes comparten versión): es lo más
simple, usa un solo historial de commits y evita dependencias poco mantenidas. `@semantic-release/exec` fija la versión
en cada `package.json` (`scripts/set-version.mjs`) y publica con `pnpm -r publish --tag <canal>`.
El costo: un cambio en un paquete incrementa la versión de todos.

## Consecuencias

Cada repo consumidor usa su propio `release.config.cjs` (plantilla en `templates/release/`).
