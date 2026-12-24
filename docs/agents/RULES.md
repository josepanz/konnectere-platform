# Reglas canónicas para agentes implementadores de Konnectere

Este documento es la **única fuente** de reglas para quien implemente cualquiera de los repos del ecosistema
(`konnectere-ui`, `-shell`, `-auth-web`, `-auth-bff`, `-admin-web`, `-admin-bff`, `-crm-web`, `-crm-bff`).
Si una instrucción del encargo contradice este documento, gana este documento y se reporta el desvío.
Contexto de diseño: `konnectere-platform/docs/architecture.md` y `docs/adr/`.

## 1. Reglas inquebrantables

1. **Cero referencias** a asistentes de IA, a sus proveedores ni a IA generativa como autora, en código, docs,
   nombres de carpetas, mensajes de commit o trailers de coautoría. La carpeta de agentes es `.agents/` y el archivo
   raíz `AGENTS.md`. **Cero nombres de empresas o productos reales**, hosts ni credenciales reales.
   - Lista exacta de términos: `node scripts/check-forbidden.mjs --list` (codificada en base64 dentro del script para
     que el propio script no los contenga).
   - Antes de **cada** commit: `node scripts/check-forbidden.mjs` debe terminar sin coincidencias.
2. **Código nuevo y limpio**. Se pueden leer repos de referencia para entender patrones, pero no copiar nombres de
   negocio ni textos.
3. **TypeScript strict, ESM, nunca `any`** (usar `unknown` + narrowing). Identificadores en inglés; documentación y
   textos de UI en español.
4. **pnpm únicamente**. `packageManager: "pnpm@12.29.0"`, `engines.node: ">=24"`, `.nvmrc` = `24`. Si el pnpm local
   es anterior, pnpm cambia solo a la versión declarada; si no puede, usar el local y reportarlo.
5. **Versiones** (verificadas 2026-12-11, estables, sin RC): typescript 7.0.2, eslint 10.17, typescript-eslint 8.75,
   vitest 5.1, zod 4.6, semantic-release 26, @nestjs/core 12.6, react 19.3, react-router 8.5, vite 8.4.
   Confirmar con `pnpm view <pkg> version`. typescript-eslint 8.75 no soporta TS 7: usar
   `@josepanz/konnectere-eslint-config`, que trae TS 6 side-by-side (ver ADR 0008). No inventar compatibilidad.
6. **Gitflow**: ramas largas `master` (producción, nunca `main`), `qa`, `develop`. Ramas cortas `feature/*` y
   `bugfix/*` desde `develop`; `release/*` desde `develop` hacia `qa` y `master`; `hotfix/*` desde `master` con
   back-merge a `qa` y `develop`. semantic-release: master = estable (`latest`), qa = `next` (prerelease), develop = `beta` (prerelease); imágenes: `latest`/`next`/`beta` + versión (los `-rc`/`-dev` anteriores son histórico).
   Conventional Commits + commitlint + husky + lint-staged.
7. **Scope npm**: se publica como `@josepanz/konnectere-<nombre>` en `https://npm.pkg.github.com` y se consume con
   alias `"@konnectere/<nombre>": "npm:@josepanz/konnectere-<nombre>@^1.0.0"` (ADR 0006). El código importa `@konnectere/*`.

## 2. Arquitectura que se debe respetar

- Contrato `KonnectereModule` de `@konnectere/contracts`: cada MFE exporta su manifest (Vite library mode); el shell lo
  importa en build-time. Modo opcional Module Federation (`@module-federation/vite`) con el mismo contrato: el remote
  expone `./module` con default export `KonnectereModule`.
- Cada MFE tiene su BFF NestJS. **No hay BFF del shell.** Rutas `/api/<modulo>/v1/...`. Errores problem+json
  (RFC 9457). Header `X-Request-Id`.
- Auth: OIDC; `konnectere-auth-bff` guarda la sesión en Redis (`knx:sess:<sid>`) y emite cookie httpOnly `__Host-knx_sid`
  (Secure, SameSite=Lax; `knx_sid` sin Secure o con dominio). El token **nunca** llega al browser. Los demás BFFs usan `@konnectere/bff-kit`
  (`SessionModule`, `SessionGuard`, `PermissionsGuard`, `CsrfGuard`...). CSRF: cookie `knx_csrf` + header
  `X-CSRF-Token` en métodos no seguros.
- Permisos `<modulo>:<recurso>.<accion>`; superpermiso `platform:admin`. La fuente (claims del IdP, base de datos o
  ambas) es configurable por proveedor en `konnectere-auth-bff` (ADR 0005, 0009); Keycloak es sólo el ejemplo de dev.
- Sesión por estrategia `SESSION_STRATEGY=redis|jwt` (ADR 0004); `auth-bff` es agnóstico de proveedor (ADR 0009).
- Un MFE nunca importa de otro MFE; la UI sale de `@konnectere/ui`.

## 3. Estructura de un repo

Sincronizar plantillas con `node konnectere-platform/scripts/sync-templates.mjs <repo> --kind web|lib|bff`
(workflows de GitHub, `.gitlab-ci.yml`, Dockerfile/nginx, k8s, docs, `AGENTS.md` y `.agents/`; `--mfe` en MFEs y `--shell` en el shell).
Onboarding de repo: `scripts/enable-security-features.mjs <repo>`; propagación de MFEs: ADR 0011. Un archivo con el
marcador `konnectere:keep` no se sobrescribe. `.agents/rules/architecture.md` (reglas de dominio del repo) sólo se crea si falta y nunca se pisa. Los `.sh` deben quedar ejecutables en git
(`git update-index --chmod=+x`), si no el release falla.

## 3.1 Seguridad y calidad en CI (ADR 0014)

- El job `security` de `ci.yml` (gitleaks, Trivy fs, jscpd; Trivy image en `docker.yml`) **falla ante hallazgos**: no se silencia con
  `continue-on-error`. Una excepción va en `.gitleaks.toml` o `.trivyignore`, mínima y con el motivo en un comentario.
- CodeQL, dependency-review, subida SARIF y SonarCloud son toggles por visibilidad (`SECURITY_CODEQL`, `SECURITY_DEPENDENCY_REVIEW`,
  `SECURITY_SARIF_UPLOAD`, `SECURITY_SONAR`): corren si el repo es público o si la variable vale `true`. Detalle en el ADR 0014.
- `pnpm lint` incluye SonarJS y límites de tamaño (`complexity` 15, `max-depth` 4, `max-params` 4, `max-lines-per-function` 80,
  `max-lines` 400): se arreglan refactorizando; no se desactivan reglas para pasar.
- Claves de desarrollo: sólo con prefijo `dev-only`/`DevOnly` o como hash sha256 documentado; nunca valores reales.

## 4. Definition of Done

Un cambio está terminado sólo si, **corridos de verdad**:

1. `pnpm install` sin errores.
2. `pnpm lint`, `pnpm typecheck`, `pnpm test` y `pnpm build` en verde.
3. `node scripts/check-forbidden.mjs` sin coincidencias.
4. `pnpm audit --audit-level=high --prod=false` y el job `security` del CI en verde (override o `auditConfig.ignoreGhsas` justificado si no).
   YAML de workflows válido (actionlint); `docker compose config` y `kubectl kustomize` válidos si el repo los incluye.
5. Commits convencionales (español o inglés, pero consistentes en todo el repo), atómicos y **sin trailers**.
6. README actualizado; ADR nuevo si se toma una decisión de arquitectura.

## 5. Reporte final

Breve y en español: commits (hash + mensaje), versiones reales usadas, resultado de cada check con números de
tests, URL del repo, estado del CI y desvíos con su motivo. No afirmar que algo pasó si no se corrió.
