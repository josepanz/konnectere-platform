# Referencia de scripts de tooling

Referencia de cada script y subcomando de tooling de `konnectere-platform`: propósito, dónde corre, opciones, variables de entorno (sólo nombres), códigos de salida y ejemplos.

Convenciones:

- Rutas relativas a la raíz del repo. Las líneas son aproximadas (`~`) cuando el rango es amplio.
- "Verificado" significa que se ejecutó en modo sin red y sin escritura (dry-run o uso incorrecto) desde una carpeta de trabajo temporal. Lo demás se dedujo del código o de los workflows, que se leyeron en modo lectura.
- Ningún script está expuesto en `package.json`. La CLI `mfe` **no existe** como comando `pnpm`: todas las invocaciones son `node scripts/...`. Las únicas entradas `pnpm` del tooling son `pnpm test:scripts` y `pnpm lint:scripts`.
- Los nombres de variables de entorno se listan sin valores. Ningún valor de token se documenta.

## Resumen

| Script                                 | Propósito                                                          | Dónde corre                                                              | Tests                                       |
| -------------------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------------ | ------------------------------------------- |
| `scripts/sync-templates.mjs`           | Copia y personaliza plantillas en un repo consumidor               | Local (dev); CI de verificación de plantillas en `platform`              | `scripts/sync-templates.test.mjs`           |
| `scripts/mfe/notify.mjs`               | Decide si un release de MFE se propaga al shell y dispara el aviso | CI del MFE (GitHub `mfe-notify.yml`, GitLab `.gitlab/ci/mfe-notify.yml`) | No hay test propio                          |
| `scripts/mfe/bump.mjs`                 | Instala la versión de un MFE en el shell y abre o mergea el PR     | CI del shell (GitHub `mfe-bump.yml`, GitLab `.gitlab/ci/mfe-bump.yml`)   | `scripts/mfe/bump.test.mjs`                 |
| `scripts/mfe/drift.mjs`                | Reporte semanal de atraso de MFEs (issue `mfe-drift`)              | CI del shell (`mfe-drift-report.yml`, apagado por variable)              | `scripts/mfe/drift.test.mjs`                |
| `scripts/mfe/promote.mjs`              | Promoción del shell conservando package.json, lock y CHANGELOG     | CI del shell (`mfe-promote.yml`, `workflow_dispatch`) o local            | `scripts/mfe/promote.test.mjs`              |
| `scripts/mfe/channel-guard.mjs`        | Falla si un PR a qa/master mete un MFE de otro canal               | CI del shell (paso de `verify` en `ci.yml`; job GitLab)                  | `scripts/mfe/channel-guard.test.mjs`        |
| `scripts/mfe/lib.mjs`                  | Lógica compartida de la propagación (sin CLI)                      | Importado por notify, bump, drift y por las plantillas                   | `scripts/mfe/lib.test.mjs`                  |
| `scripts/apply-rulesets.mjs`           | Crea o actualiza rulesets de rama vía `gh api`                     | Local, por un administrador del repo                                     | No hay test                                 |
| `scripts/enable-security-features.mjs` | Habilita alertas, security fixes, Actions y merge settings         | Local, por un administrador del repo                                     | `scripts/enable-security-features.test.mjs` |
| `scripts/check-bundle-size.mjs`        | Mide gzip y brotli contra `bundle-budget.json`                     | CI de apps `lib` y `web` (GitHub y GitLab); local                        | `scripts/check-bundle-size.test.mjs`        |
| `scripts/publish-with-retry.mjs`       | `pnpm publish` con reintento y backoff                             | Dentro de `semantic-release` en CI de release                            | No hay test                                 |
| `scripts/set-version.mjs`              | Fija la misma versión en `packages/*/package.json`                 | Dentro de `semantic-release` en CI de release (root)                     | No hay test                                 |
| `scripts/lib/repos.mjs`                | Owner por defecto, lista del ecosistema y resolución de `--all`    | Importado por apply-rulesets y enable-security-features                  | No hay test                                 |

---

## 1. `scripts/sync-templates.mjs`

**Propósito.** Copia las plantillas de `templates/` a un repo destino (`web`, `lib` o `bff`) y personaliza nombre, módulo y bloques condicionales.

**Cuándo usarlo.** Al crear un repo nuevo del ecosistema, o para resincronizar CI/CD, Docker, k8s y docs de un repo existente. Con `--mfe` en un MFE, con `--shell` en el shell.

**Dónde corre.** Local (el desarrollador lo corre sobre el repo destino). En CI, `.github/workflows/gitlab-ci-verify.yml:91` lo usa para renderizar la plantilla GitLab en un directorio temporal y verificar que el `gitlab-ci-local` la ejecute.

**Invocación.**

```bash
node scripts/sync-templates.mjs <repoPath> --kind web|lib|bff [--name <repo>] [--module <id>] [--mfe | --shell] [--migrate] [--proxy] [--scaffold] [--dry-run]
```

**Opciones.**

| Nombre       | Tipo                    | Default                | Descripción                                                                                                                                                                                                                                     | Fuente                                  |
| ------------ | ----------------------- | ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| `<repoPath>` | string posicional       | (obligatorio)          | Carpeta destino. Debe existir. Es el primer argumento que no es flag.                                                                                                                                                                           | `scripts/sync-templates.mjs:36`, `:304` |
| `--kind`     | `web` \| `lib` \| `bff` | (obligatorio)          | Tipo de repo. Sin él sale con código 2. Otro valor lanza error.                                                                                                                                                                                 | `:27`, `:162`, `:336`                   |
| `--name`     | string                  | `basename(<repoPath>)` | Nombre del repo: reemplaza `{{REPO_NAME}}` y los nombres de recursos k8s e imágenes ghcr.                                                                                                                                                       | `:28`, `:305`, `:260-266`               |
| `--module`   | string                  | Inferido (ver nota)    | Id del módulo para `/api/<id>/v1` (sólo afecta k8s y workflows).                                                                                                                                                                                | `:29`, `:232-240`                       |
| `--mfe`      | boolean                 | `false`                | El repo es un MFE (`lib` o `web`). Agrega `mfe-notify.yml` (GitHub y GitLab) y `scripts/mfe/notify.mjs` y `lib.mjs`.                                                                                                                            | `:31`, `:78-83`, `:151`                 |
| `--shell`    | boolean                 | `false`                | El repo es el shell (sólo `web`). Agrega `mfe-bump.yml`, `mfe-drift-report.yml`, `mfe-promote.yml` (y `.gitlab/ci/mfe-promote.yml`), `platform-verify.yml`, `scripts/mfe/{bump,drift,lib,promote,channel-guard}.mjs`. Protege `k8s/` existente. | `:32`, `:84-92`, `:152`, `:281`         |
| `--migrate`  | boolean                 | Detectado              | Activa Job de migraciones (sólo `bff`). Si no se pasa, se detecta por target `migrate` en el Dockerfile o por `job-migrate.yaml` bajo `k8s/`.                                                                                                   | `:33`, `:243-252`, `:313`               |
| `--proxy`    | boolean                 | `false`                | Con `--kind bff`: agrega el esqueleto del BFF proxy (`templates/bff-proxy`, create-only) y omite el Job de migraciones.                                                                                                                         |
| `--scaffold` | boolean                 | `false`                | Con `--kind web --mfe`: agrega el esqueleto de un MFE vacío (`templates/mfe-web`, create-only) listo para `knx:crud --out`; exige un módulo (`--module` o inferido).                                                                            |
| `--dry-run`  | boolean                 | `false`                | Lista qué escribiría sin escribir.                                                                                                                                                                                                              | `:30`, `:324`                           |

**Nota sobre `--module`.** Orden de resolución: `--module`; luego `ARG MODULE_ID=<id>` del Dockerfile destino si existe y no es `mod`; luego el nombre del repo con el patrón `konnectere-<id>` (con sufijo `-bff` o `-web` opcional). Para `--kind bff` si no se resuelve, falla (`:307-310`).

**Variables de entorno.** Ninguna.

**Archivos conservados.** No se sobrescriben: los que contengan el marcador `konnectere:keep`; los marcados `create-only` (`.npmrc`, `pnpm-workspace.yaml`, `bundle-budget.json`, `.gitleaks.toml`, `.trivyignore`, `.jscpd.json`, `sonar-project.properties`, `.gitlab/ci/extensions.yml`); `.agents/rules/architecture.md` (`CREATE_ONLY_FILES`, `:19`); y en `--shell`, todo `k8s/` existente (`:281-282`).

**Códigos de salida.**

| Código | Condición                                                                                                                                                                             | Fuente                      |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------- |
| 0      | Sincronización completa                                                                                                                                                               | `:342-346`                  |
| 2      | Falta `<repoPath>` o `--kind` (imprime uso)                                                                                                                                           | `:336-340`                  |
| 1      | Error de validación: destino inexistente, `--kind` inválido, combinaciones de flags inválidas, módulo no inferible. `main()` lo captura e imprime `ERROR: <mensaje>` sin stack trace. | `sync-templates.mjs` `main` |

**Salida.** Una línea `N archivo(s) escritos, M conservados (konnectere:keep).` (con prefijo `[dry-run] ` si aplica) y, por cada conservado, `  conservado: <ruta>`.

**Ejemplos.**

Dry-run de un MFE web sobre una carpeta vacía (verificado: `68 archivo(s) escritos`):

```bash
mkdir -p ./tmp-sync/konnectere-crm-web
node scripts/sync-templates.mjs ./tmp-sync/konnectere-crm-web --kind web --mfe --name konnectere-crm-web --dry-run
```

Sincronización real de un BFF con migraciones detectadas:

```bash
node scripts/sync-templates.mjs ../konnectere-crm-bff --kind bff --name konnectere-crm-bff --module crm
```

**`integration.yml` (solo `--kind bff`).** La plantilla (Postgres 18 como service container, `prisma generate`, migraciones y `test:integration` con `KNX_AUDIT_REQUIRE_PG=true`) se agrega únicamente si el `package.json` del destino define el script `test:integration`. Si falta (o no hay `package.json`), se omite sin error y la salida lo avisa: `AVISO: integration.yml omitido: falta el script test:integration`. Así un repo que corre la integración dentro de `verify` (crm-bff) no queda con un workflow roto. Si existe y lleva `konnectere:keep`, se conserva. `sync()` devuelve además `skipped: [{ file, reason }]`.

---

## 2. `scripts/mfe/notify.mjs` (subcomando "notify")

**Propósito.** Al terminar el release de un MFE, decide si la versión nueva debe propagarse al shell según las palabras clave del PR de origen. Si corresponde, envía el aviso al shell.

**Cuándo usarlo.** No se invoca a mano en uso normal. Lo ejecuta el workflow `mfe-notify` de cada MFE. Para probar, usar `--dry-run` con `MFE_MODE` forzado.

**Dónde corre.** CI del MFE. GitHub: `templates/github/workflows/mfe-notify.yml:48` (tras el workflow `Release`, `workflow_run` en `master`, `qa`, `develop`). GitLab: `templates/gitlab/mfe-notify.yml:29` (job `mfe-notify` en `.post`).

**Invocación.**

```bash
node scripts/mfe/notify.mjs [--dry-run] [--provider gitlab]
```

**Opciones (flags).**

| Nombre              | Tipo    | Default | Descripción                                                                            | Fuente                               |
| ------------------- | ------- | ------- | -------------------------------------------------------------------------------------- | ------------------------------------ |
| `--dry-run`         | boolean | `false` | No despacha. Imprime el payload JSON.                                                  | `scripts/mfe/notify.mjs:124`, `:107` |
| `--provider gitlab` | valor   | GitHub  | Usa la variante GitLab (API v4 y pipeline del shell). Cualquier otro valor usa GitHub. | `:174-178`                           |

**Variables de entorno.**

| Nombre              | Obligatoria                              | Uso                                                             | Fuente         |
| ------------------- | ---------------------------------------- | --------------------------------------------------------------- | -------------- |
| `MFE_BRANCH`        | Sí (GitHub)                              | Rama que publicó: `develop`, `qa` o `master`.                   | `:127`, `:135` |
| `MFE_RELEASED`      | Sí                                       | `true` si la versión cambió en el release.                      | `:128`         |
| `MFE_VERSION`       | Sí                                       | Versión nueva (semver).                                         | `:137`         |
| `MFE_SHA`           | Sí (GitHub, salvo `MFE_MODE`)            | Commit que disparó el workflow, para encontrar el PR.           | `:131`         |
| `MFE_MODE`          | No                                       | Fuerza `auto-merge`, `mr` o `skip`. Salta la lectura de textos. | `:129`         |
| `MFE_SHELL_REPO`    | No (default `josepanz/konnectere-shell`) | Repo del shell que recibe el dispatch.                          | `:153`         |
| `GITHUB_REPOSITORY` | Sí (GitHub)                              | Repo del MFE, para leer commit y PR.                            | `:127`         |
| `GH_TOKEN`          | Sí (GitHub, sin `--dry-run`)             | Lo usa `gh`. Sin él, el dispatch falla.                         | `:23-30`       |
| `CI_API_V4_URL`     | Sí (GitLab)                              | Base de la API.                                                 | `:56`          |
| `CI_PROJECT_ID`     | Sí (GitLab)                              | Proyecto del MFE.                                               | `:69`, `:75`   |
| `CI_COMMIT_SHA`     | Sí (GitLab)                              | Commit para buscar el MR.                                       | `:69`          |
| `CI_COMMIT_BRANCH`  | Sí (GitLab)                              | Rama: define canal y filtra el MR.                              | `:71`, `:93`   |
| `CI_COMMIT_MESSAGE` | No (GitLab)                              | Primer texto a buscar.                                          | `:66`          |
| `MFE_BUMP_TOKEN`    | Sí (GitLab, sin `MFE_MODE`)              | Token de API.                                                   | `:58`          |
| `MFE_SHELL_PROJECT` | Sí (GitLab)                              | Proyecto del shell (ruta URL-encoded).                          | `:114`         |
| `MFE_SHELL_REF`     | No (default `develop`)                   | Rama del shell para el pipeline.                                | `:117`         |

**Lectura de textos (cuándo se mira el PR).** Sólo si `MFE_RELEASED=true` y no hay `MFE_MODE`. GitHub: mensaje del commit, título, cuerpo y todos los commits del PR mergeado hacia la rama (`collectTexts`, `:32-50`). GitLab: mensaje del commit, título, descripción y commits del MR mergeado (`collectTextsGitLab`, `~62-80`).

**Códigos de salida.**

| Código | Condición                                                                                                       | Fuente                     |
| ------ | --------------------------------------------------------------------------------------------------------------- | -------------------------- |
| 0      | Sin propagación por motivo normal (rama no larga, sin release, sin palabra clave, `[skip]`), o dispatch enviado | `:101-103`, `:143-145`     |
| 1      | `plan.error` (paquete no soportado o versión inválida) o excepción (`gh`, HTTP de GitLab, JSON)                 | `:102`, `:144`, `:182-184` |

**Efecto del dispatch.**

- GitHub: `gh api -X POST repos/<MFE_SHELL_REPO>/dispatches` con `event_type=mfe-release` y `client_payload[package|version|channel|mode]` (`:154-170`).
- GitLab: `POST /projects/<MFE_SHELL_PROJECT>/pipeline` con `ref=MFE_SHELL_REF` y variables `MFE_PACKAGE`, `MFE_VERSION`, `MFE_CHANNEL`, `MFE_MODE` (`:107-121`).

**Ejemplos.**

Dry-run forzado con modo `mr` (verificado, sin red; requiere un `package.json` cuyo `name` sea `@josepanz/konnectere-<id>-web` en el directorio actual):

```bash
cd ./tmp-mfe-pkg
MFE_BRANCH=develop MFE_RELEASED=true MFE_VERSION=1.2.0-beta.1 MFE_MODE=mr \
  node <ruta-platform>/scripts/mfe/notify.mjs --dry-run
```

Salida observada:

```text
[mfe-notify] @josepanz/konnectere-crm-web@1.2.0-beta.1 (beta) modo mr: [mr] encontrado.
{"package":"@josepanz/konnectere-crm-web","version":"1.2.0-beta.1","channel":"beta","mode":"mr"}
```

---

## 3. `scripts/mfe/bump.mjs` (subcomando "bump")

**Propósito.** En el shell, instala la versión exacta de un MFE ya registrado con su alias `@konnectere/<id>-web`, crea o actualiza el PR hacia la rama destino y, en modo `auto-merge`, espera los checks y mergea con merge commit.

**Cuándo usarlo.** Lo dispara el workflow del shell al recibir `repository_dispatch` (`mfe-release`) o a mano con `workflow_dispatch`. Localmente sólo sirve `--dry-run` para validar el plan.

**Dónde corre.** CI del shell. GitHub: `templates/github/workflows/mfe-bump.yml:67`. GitLab: `templates/gitlab/mfe-bump.yml:15`, con `--provider gitlab`.

**Invocación.**

```bash
node scripts/mfe/bump.mjs [--dry-run] [--provider gitlab]
```

**Opciones (flags).**

| Nombre              | Tipo    | Default | Descripción                                                                           | Fuente                                 |
| ------------------- | ------- | ------- | ------------------------------------------------------------------------------------- | -------------------------------------- |
| `--dry-run`         | boolean | `false` | Valida y muestra el plan. Retorna antes de cualquier comando `git`, `gh` o `pnpm`.    | `scripts/mfe/bump.mjs:251`, `:260-264` |
| `--provider gitlab` | valor   | GitHub  | Variante GitLab: MR por push options y auto-merge con `merge_when_pipeline_succeeds`. | `:265-267`, `:188-200`                 |

**Variables de entorno (entradas del plan).**

| Nombre                                                                | Obligatoria       | Validación y uso                                                           | Fuente                   |
| --------------------------------------------------------------------- | ----------------- | -------------------------------------------------------------------------- | ------------------------ |
| `MFE_PACKAGE`                                                         | Sí                | Debe cumplir `@josepanz/konnectere-<id>-web`.                              | `lib.mjs:12`, `:78-79`   |
| `MFE_VERSION`                                                         | Sí                | Semver `x.y.z` con prerelease opcional.                                    | `lib.mjs:11`, `:80`      |
| `MFE_CHANNEL`                                                         | Sí                | `beta` (develop), `next` (qa) o `latest` (master).                         | `lib.mjs:82`             |
| `MFE_MODE`                                                            | No (default `mr`) | `mr` o `auto-merge`. En `latest`, `auto-merge` pasa a `mr`.                | `lib.mjs:93`             |
| `GITHUB_REPOSITORY`                                                   | Sí (GitHub)       | Repo del shell para checks y merge.                                        | `bump.mjs:258`           |
| `GH_TOKEN`                                                            | Sí (GitHub)       | Lo usa `gh` para PR y checks.                                              | `:22-29`                 |
| `NODE_AUTH_TOKEN`                                                     | Sí                | Lo lee `pnpm install --lockfile-only` vía registro. Lo define el workflow. | `workflows/mfe-bump.yml` |
| `MFE_REQUIRED_CHECKS`                                                 | No                | Lista separada por comas de checks requeridos.                             | `:49-53`                 |
| `CI_API_V4_URL`, `CI_PROJECT_ID`, `CI_PROJECT_PATH`, `CI_SERVER_HOST` | Sí (GitLab)       | API, proyecto y host para listar MRs y para el remoto con token.           | `:155-163`               |
| `MFE_BUMP_TOKEN`                                                      | Sí (GitLab)       | Token de API y de push.                                                    | `:156`, `:163`           |

**Comportamiento (orden de ejecución).**

1. `planBump` valida entradas y calcula rama destino, alias, spec y rama `mfe/<id>-<version>` (`lib.mjs:76-98`).
2. Configura identidad git `konnectere-bot` y hace `fetch` de la rama destino (`:262-266`).
3. Busca un PR o MR abierto del mismo paquete (`mfe/<id>-` como prefijo). Si existe, reutiliza su rama (`:269-273`).
4. `prepareBranch`: `checkout -B` desde `origin/<destino>`, reemplaza la dependencia, corre `pnpm install --lockfile-only --ignore-scripts`, exige que sólo cambien `package.json` y `pnpm-lock.yaml`, commit con `--no-verify` y `push --force` (`:120-151`). Si la versión ya está, termina sin PR.
5. GitHub: crea o edita el PR con `gh` (`:205-230`). GitLab: el MR se crea con push options y el script termina (`:275`).
6. Si el modo es `auto-merge` (GitHub): `waitForChecks` espera hasta 25 min, consultando cada 30 s (`:93`), y luego `gh pr merge --merge`. Ante conflicto reintenta hasta 3 veces, reconstruyendo la rama (`mergeWithRetry`, `:69-84`).

**Códigos de salida.**

| Código | Condición                                                                             | Fuente     |
| ------ | ------------------------------------------------------------------------------------- | ---------- |
| 0      | Éxito, `--dry-run`, versión ya presente, PR listo para revisión o mergeado            | `:251-285` |
| 1      | Cualquier error (validación, git, gh, checks fallidos, timeout, archivos inesperados) | `:287-290` |

**Ejemplo.**

Dry-run (verificado, sin red ni escritura):

```bash
MFE_PACKAGE=@josepanz/konnectere-crm-web MFE_VERSION=1.2.0-next.3 MFE_CHANNEL=next MFE_MODE=auto-merge \
  node <ruta-platform>/scripts/mfe/bump.mjs --dry-run
```

Salida observada (resumen):

```text
[mfe-bump] @josepanz/konnectere-crm-web@1.2.0-next.3 -> qa, modo auto-merge.
{ "id": "crm-web", "alias": "@konnectere/crm-web", "target": "qa", "mode": "auto-merge",
  "branch": "mfe/crm-web-1.2.0-next.3", ... }
```

---

## 4. `scripts/mfe/drift.mjs` (subcomando "drift")

**Propósito.** Compara, para cada MFE registrado en `package.json` de cada rama larga del shell, la versión instalada con el dist-tag de su canal. Mantiene un único issue con el label `mfe-drift`: lo crea o actualiza si hay atraso y lo cierra si no lo hay.

**Cuándo usarlo.** Reporte automático semanal. Para ver el resultado sin escribir, `--dry-run`.

**Dónde corre.** CI del shell: `templates/github/workflows/mfe-drift-report.yml:33`. Cron `0 12 * * 1` (UTC, lunes). El job se omite salvo que la variable de repo `MFE_DRIFT_REPORT` valga `true` (`:18`).

**Invocación.**

```bash
node scripts/mfe/drift.mjs [--dry-run]
```

**Opciones.**

| Nombre      | Tipo    | Default | Descripción                                                  | Fuente                                  |
| ----------- | ------- | ------- | ------------------------------------------------------------ | --------------------------------------- |
| `--dry-run` | boolean | `false` | Imprime el cuerpo del issue o "Sin atraso" sin tocar issues. | `scripts/mfe/drift.mjs:202`, `:207-210` |

**Constantes fijas.** Label `mfe-drift` (`:12`), título `Atraso de MFEs respecto a su canal` (`:13`), registro de GitHub Packages (constante `REGISTRY`, `:14`), alias válidos `@konnectere/*-web` (`:15`). Mapeo rama a canal: `develop` a `beta`, `qa` a `next`, `master` a `latest` (`lib.mjs:4`).

**Requisito.** Las ramas `origin/develop`, `origin/qa` y `origin/master` deben estar disponibles, por eso el workflow usa `fetch-depth: 0`. Las ramas que no existan se omiten con un log (`:118-121`).

**Variables de entorno.**

| Nombre              | Obligatoria          | Uso                                                                               | Fuente                    |
| ------------------- | -------------------- | --------------------------------------------------------------------------------- | ------------------------- |
| `GH_TOKEN`          | Sí (sin `--dry-run`) | Lo usa `gh` (label, issue). Workflow: `github.token`.                             | `:22`, `:133-199`         |
| `GITHUB_REPOSITORY` | Sí (sin `--dry-run`) | Repo para las operaciones de issue.                                               | `:211`                    |
| `NODE_AUTH_TOKEN`   | Sí en la práctica    | Autenticación del registro para la consulta de dist-tags (lo define el workflow). | cabecera `:6`, `:103-111` |

**Códigos de salida.** 0 en operación normal. 1 si se produce una excepción no capturada (`main()` no tiene try/catch, `:201-217`). Los fallos de `gh` y de `npm view` **no** cortan la ejecución (ver limitaciones).

**Salida.** `[mfe-drift] <n> combinaciones revisadas, <m> con atraso.` seguido de `issue creado`, `issue #N actualizado`, `sin atraso: issue #N cerrado` o `sin atraso y sin issue abierto`.

**Ejemplo.**

```bash
git fetch origin develop qa master
node scripts/mfe/drift.mjs --dry-run
```

Consulta el registro, por eso requiere red y `NODE_AUTH_TOKEN` configurado en el entorno.

---

## 5. `scripts/mfe/lib.mjs` (biblioteca, sin CLI)

**Propósito.** Lógica pura compartida por notify, bump, drift y las plantillas. No tiene efectos. Se copia a cada MFE y al shell con `sync-templates` (`scripts/sync-templates.mjs:42-43`, `:91`).

**Exports relevantes.**

| Export                                               | Función                                                                                    | Fuente     |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------ | ---------- |
| `CHANNEL_BY_BRANCH`, `TARGET_BY_CHANNEL`, `CHANNELS` | Mapeos rama, canal y destino                                                               | `:4-8`     |
| `parseKeywords(text)`                                | Detecta `[auto-merge]`, `[mr]`/`[pr]`, `[skip]`/`[no-install]` (sin distinguir mayúsculas) | `:23-31`   |
| `decideMode(texts, channel)`                         | Decide `skip`, `mr`, `auto-merge` o `none`                                                 | `:39-52`   |
| `planNotify(...)`                                    | Decisión completa de notify                                                                | `:54-72`   |
| `planBump(...)`                                      | Valida payload y calcula destino, alias, spec, rama, título y URL de release               | `:76-98`   |
| `replaceDependency(source, alias, spec)`             | Reemplaza el valor de un alias sin re-serializar el JSON                                   | `:102-111` |
| `installedVersion(spec)`                             | Extrae la versión de un spec `npm:`                                                        | `:114-117` |

---

## 6. `scripts/apply-rulesets.mjs`

**Propósito.** Crea o actualiza los rulesets de `templates/github/rulesets/*.json` (`protect-develop`, `protect-qa`, `protect-master`) en cada repo, vía `gh api`. Si existe un ruleset con el mismo nombre, hace `PUT`; si no, `POST`.

**Cuándo usarlo.** Al proteger ramas de un repo, una vez que el plan de GitHub lo permita.

**Dónde corre.** Local, por un administrador del repo. No aparece en ningún workflow.

**Invocación.**

```bash
node scripts/apply-rulesets.mjs <repo...|--all> [--dry-run]
```

**Opciones.**

| Nombre      | Tipo                       | Default                     | Descripción                                                                                                                                                                | Fuente                                                              |
| ----------- | -------------------------- | --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| `<repo...>` | string posicional (varios) | (obligatorio salvo `--all`) | Nombre (owner por defecto) o `owner/repo`.                                                                                                                                 | `scripts/apply-rulesets.mjs:111-114`, `scripts/lib/repos.mjs:18-25` |
| `--all`     | boolean                    | `false`                     | Usa `ECOSYSTEM_REPOS` e ignora los posicionales.                                                                                                                           | `:113`, `scripts/lib/repos.mjs:23-25`                               |
| `--dry-run` | boolean                    | `false`                     | Muestra las llamadas planificadas sin escribir. Sí hace una lectura (`GET rulesets`) para mostrar `PUT` si el ruleset ya existe; si no puede listar, avisa y asume `POST`. | `apply-rulesets.mjs`                                                |

**Owner por defecto.** `DEFAULT_OWNER` en `scripts/lib/repos.mjs:2`.

**Variables de entorno.** Ninguna propia. `gh` debe estar autenticado (`gh auth login` o la variable que `gh` lee).

**Requisitos.** Permisos de administración del repo.

**Comportamiento.** Lista los rulesets existentes por nombre (`listExisting`, `:45-55`). Si el repo está en plan que no permite rulesets (HTTP 403), informa y **no** aplica nada en ese repo (`:49-52`, `:77-80`). `PUT` o `POST` según exista o no.

**Códigos de salida.**

| Código | Condición                                              | Fuente                   |
| ------ | ------------------------------------------------------ | ------------------------ |
| 0      | Todo aplicado, o repo omitido por plan 403             | `:121`                   |
| 1      | Algún ruleset o listado falló (no-403)                 | `:120-121`, `:53`, `:81` |
| 2      | Sin repos ni `--all`, o flag desconocido (imprime uso) | `readRepoArgs`           |

**Ejemplos.**

Dry-run (lista los rulesets del repo con una lectura; con `PUT` si ya existen):

```bash
node scripts/apply-rulesets.mjs konnectere-crm-web --dry-run
```

Salida observada:

```text
== josepanz/konnectere-crm-web
  [dry-run] POST repos/josepanz/konnectere-crm-web/rulesets  (protect-develop, refs/heads/develop)
  [dry-run] POST repos/josepanz/konnectere-crm-web/rulesets  (protect-master, refs/heads/master)
  [dry-run] POST repos/josepanz/konnectere-crm-web/rulesets  (protect-qa, refs/heads/qa)
```

Aplicación real a un repo:

```bash
node scripts/apply-rulesets.mjs konnectere-crm-web
```

---

## 7. `scripts/enable-security-features.mjs`

**Propósito.** Habilita por API en cada repo: alertas de vulnerabilidades, security fixes automáticos, Actions, y deja los merges en sólo merge commit. En repos **públicos** también activa secret scanning y push protection.

**Cuándo usarlo.** Al incorporar un repo nuevo al ecosistema (onboarding, según `docs/agents/RULES.md`).

**Dónde corre.** Local, por un administrador. No aparece en workflows.

**Invocación.**

```bash
node scripts/enable-security-features.mjs <repo...|--all> [--dry-run]
```

**Opciones.**

| Nombre      | Tipo              | Default                     | Descripción                                                                                                       | Fuente                                       |
| ----------- | ----------------- | --------------------------- | ----------------------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| `<repo...>` | string posicional | (obligatorio salvo `--all`) | Nombre (owner por defecto) o `owner/repo`.                                                                        | `scripts/enable-security-features.mjs:82-85` |
| `--all`     | boolean           | `false`                     | Todo `ECOSYSTEM_REPOS`.                                                                                           | `:81`                                        |
| `--dry-run` | boolean           | `false`                     | Imprime `[dry-run] gh ...` sin escribir. Sí hace una lectura (`gh api repos/<repo>`) para conocer la visibilidad. | `:80`, `:95-103`                             |

**Pasos (planFor, `:13-52`).**

| Paso                                                                 | Llamada                                                                                                                                    | Fuente                         |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------ |
| Vulnerability alerts                                                 | `PUT repos/<repo>/vulnerability-alerts`                                                                                                    | `:16`                          |
| Automated security fixes                                             | `PUT repos/<repo>/automated-security-fixes`                                                                                                | `:18-20`                       |
| Actions habilitadas                                                  | `PUT repos/<repo>/actions/permissions` con `enabled=true`, `allowed_actions=all`                                                           | `:22-33`                       |
| Sólo merge commit                                                    | `PATCH repos/<repo>` con `allow_merge_commit=true`, `allow_squash_merge=false`, `allow_rebase_merge=false`, `delete_branch_on_merge=false` | `:35-50`, `:48`                |
| Secret scanning y push protection (sólo públicos, sólo lo que falte) | `PATCH repos/<repo>` con `security_and_analysis`                                                                                           | `secretScanningPlan`, `:58-76` |

**Variables de entorno.** Ninguna propia. `gh` debe estar autenticado con permiso de administración.

**Códigos de salida.**

| Código | Condición                                                                           | Fuente                    |
| ------ | ----------------------------------------------------------------------------------- | ------------------------- |
| 0      | Todos los pasos OK (o dry-run)                                                      | `:115`                    |
| 1      | Algún paso falló, incluida la lectura de visibilidad (continúa con los demás repos) | `:97-100`, `:111`, `:115` |
| 2      | Sin repos (imprime uso)                                                             | `:86-89`                  |

**Ejemplo.**

```bash
node scripts/enable-security-features.mjs konnectere-crm-web --dry-run
```

Salida esperada: `== josepanz/konnectere-crm-web` seguido de una línea `[dry-run] gh api ...` por paso. Para aplicar, quitar `--dry-run`.

---

## 8. `scripts/check-bundle-size.mjs`

**Propósito.** Mide, por entrada definida en `bundle-budget.json`, el tamaño gzip y brotli (KB) de los archivos del build que cumplen `include` y no cumplen `exclude`. Falla si alguna entrada excede su presupuesto.

**Cuándo usarlo.** Después de `pnpm build` en apps `web` y en librerías `lib` con bundle. Es opcional: sólo corre si existe `bundle-budget.json`.

**Dónde corre.** CI: `templates/github/workflows/ci-web.yml:83` y `ci-lib.yml:83`, y `templates/gitlab/.gitlab-ci.yml:123`. Local, también.

**Invocación.**

```bash
node scripts/check-bundle-size.mjs [--budget bundle-budget.json] [--root .] [--json] [--out bundle-size.json] [--base base/bundle-size.json] [--markdown-out bundle-report.md]
```

**Opciones.**

| Nombre           | Tipo          | Default              | Descripción                                                              | Fuente                                              |
| ---------------- | ------------- | -------------------- | ------------------------------------------------------------------------ | --------------------------------------------------- |
| `--budget`       | string (ruta) | `bundle-budget.json` | Presupuesto, relativo a `--root`.                                        | `scripts/check-bundle-size.mjs:173`, `:176`, `:193` |
| `--root`         | string (ruta) | `.`                  | Raíz; `dist` se resuelve desde aquí.                                     | `:174`, `:177`, `:192`                              |
| `--json`         | boolean       | `false`              | Texto a stderr y JSON a stdout.                                          | `:178`, `:211-213`                                  |
| `--out`          | string (ruta) | (no escribe)         | Guarda el resultado JSON. Lo usa la CI para comparar con la rama base.   | `:179`, `:209`                                      |
| `--base`         | string (ruta) | (sin base)           | JSON de la rama base. Si no se puede leer, avisa y sigue sin diferencia. | `:180`, `:200-208`                                  |
| `--markdown-out` | string (ruta) | (no escribe)         | Tabla markdown con marcador `<!-- konnectere-bundle-size -->`.           | `:181`, `:210`, `:16`                               |

Cualquier otro argumento causa `argumento desconocido` y salida 2 (`:182`).

**Formato de `bundle-budget.json`** (plantilla `templates/repo/bundle-budget.json`): `dist` (default `dist`) y `entries[]` con `name`, `include[]` (obligatorio, globs), `exclude[]`, `gzipKb`, `brotliKb` y `optional`. Validación en `:96-109`. Los globs admiten `*`, `**`, `?` y `{a,b}` (`:33-53`).

**Variables de entorno.** Ninguna.

**Códigos de salida.**

| Código | Condición                                                     | Fuente             |
| ------ | ------------------------------------------------------------- | ------------------ |
| 0      | Todas las entradas dentro de presupuesto                      | `:215`             |
| 1      | Alguna entrada excede, o no tiene archivos y no es `optional` | `:215`, `:93`      |
| 2      | Argumento desconocido, presupuesto ilegible o inválido        | `:195-198`, `:182` |

**Salida.** Por entrada: `OK  <name>: <gzip> KB gzip, <brotli> KB brotli (presupuesto <g> / <b> KB)` o `FAIL ...`. Si no hay archivos: `- ningún archivo coincide con "include"`.

**Ejemplos.**

Verificado en una carpeta temporal con un `dist/assets/index.js` y un presupuesto de 1 KB:

```bash
pnpm build
node scripts/check-bundle-size.mjs --root . --budget bundle-budget.json \
  --out bundle-size.json --markdown-out bundle-report.md
```

Salida observada: `OK   js: 0.05 KB gzip, 0.01 KB brotli (presupuesto 1 / 1 KB)`, código 0. Un presupuesto inválido (`{"entries":[{"name":"x"}]}`) produjo `cada entrada necesita "name" (string) e "include" (arreglo de globs)`, código 2.

---

## 9. `scripts/publish-with-retry.mjs`

**Propósito.** Ejecuta `pnpm publish` con reintento y backoff exponencial ante errores transitorios de GitHub Packages (en particular el 409 del primer release de un paquete nuevo).

**Cuándo usarlo.** Sólo dentro de `semantic-release`. No usarlo a mano: publica de verdad.

**Dónde corre.** CI de release. Root: `release.config.cjs:19` (`--recursive`, sobre `packages/*`). Librerías: `templates/release/release-lib.config.cjs:17` (sin `--recursive`).

**Invocación.**

```bash
node scripts/publish-with-retry.mjs <dist-tag> [--recursive] [--attempts N] [--base-delay-ms N]
```

**Opciones.**

| Nombre            | Tipo              | Default       | Descripción                                                       | Fuente                                           |
| ----------------- | ----------------- | ------------- | ----------------------------------------------------------------- | ------------------------------------------------ |
| `<dist-tag>`      | string posicional | (obligatorio) | Tag de publicación: `beta`, `next` o `latest`.                    | `scripts/publish-with-retry.mjs:22-31`, `:41-44` |
| `--recursive`     | boolean           | `false`       | Publica `packages/*` con `pnpm -r --filter ./packages/* publish`. | `:26`, `:34-37`                                  |
| `--attempts`      | número            | `5`           | Intentos máximos.                                                 | `:23`, `:27`                                     |
| `--base-delay-ms` | número            | `5000`        | Base del backoff: `base * 2^(intento-1)`.                         | `:23`, `:28`, `:18-20`                           |

**Comando interno.** `pnpm publish --no-git-checks --tag <dist-tag>` (o la variante recursiva). Se ejecuta con `shell: true` en Windows (`:52-55`).

**Reintentos.** Ante `409`, `429`, `500`, `502`, `503`, `504`, `ECONNRESET`, `ETIMEDOUT`, `EAI_AGAIN` o `socket hang up` (`:12`, `:14-16`).

**Variables de entorno.** Ninguna propia. `pnpm` toma la autenticación del registro (`NODE_AUTH_TOKEN` en `.npmrc`). En los workflows la define el paso de `semantic-release`.

**Códigos de salida.**

| Código           | Condición                                                                          | Fuente                 |
| ---------------- | ---------------------------------------------------------------------------------- | ---------------------- |
| 0                | Publicado; o paquete `private` sin `--recursive`; o "ya publicado" en un reintento | `:45-48`, `:58`, `:61` |
| 2                | Falta `<dist-tag>`                                                                 | `:41-44`               |
| `status` de pnpm | Error no reintentable, o último intento                                            | `:62`                  |

**Ejemplo.** No ejecutar fuera de CI. Ejemplo de la forma en que lo invoca `semantic-release`:

```bash
node scripts/publish-with-retry.mjs beta --recursive
```

---

## 10. `scripts/set-version.mjs`

**Propósito.** Fija la misma versión (lockstep) en el `package.json` de cada carpeta de `packages/`. Sobrescribe los archivos.

**Cuándo usarlo.** Sólo dentro de `semantic-release` (`prepareCmd`).

**Dónde corre.** CI de release del root: `release.config.cjs:18`.

**Invocación.**

```bash
node scripts/set-version.mjs <semver>
```

**Opciones.**

| Nombre     | Tipo              | Default       | Descripción                        | Fuente                         |
| ---------- | ----------------- | ------------- | ---------------------------------- | ------------------------------ |
| `<semver>` | string posicional | (obligatorio) | Regex `^\d+\.\d+\.\d+(-[\w.]+)?$`. | `scripts/set-version.mjs:6-10` |

**Variables de entorno.** Ninguna.

**Efectos.** Por cada entrada de `packages/`, reescribe `version` con indentación de 2 espacios y un salto final, e imprime `<name> -> <version>` (`:11-17`). No tiene modo dry-run.

**Códigos de salida.** 0 si todo bien; 2 si falta o es inválida la versión (`:8-9`); 1 con error de Node si una carpeta de `packages/` no tiene `package.json` (no está validado).

**Ejemplo.** No ejecutar en un árbol con cambios sin commitear: sobrescribe. Forma de la invocación:

```bash
node scripts/set-version.mjs 1.2.0-beta.1
```

---

## 11. `scripts/lib/repos.mjs` (biblioteca, sin CLI)

**Propósito.** Owner por defecto, lista de repos del ecosistema y resolución de argumentos.

| Export                          | Descripción                                                                                                                                                                                                                                                              | Fuente   |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------- |
| `DEFAULT_OWNER`                 | Owner para nombres sin `/`                                                                                                                                                                                                                                               | `:2`     |
| `ECOSYSTEM_REPOS`               | Lista de 11 repos (`konnectere-platform`, `konnectere-ui`, `konnectere-shell`, `konnectere-auth-web`, `konnectere-auth-bff`, `konnectere-admin-web`, `konnectere-admin-bff`, `konnectere-crm-web`, `konnectere-crm-bff`, `konnectere-content`, `konnectere-content-web`) | `:3-15`  |
| `qualify(repo, owner)`          | `repo` a `owner/repo`; respeta si ya tiene `/`                                                                                                                                                                                                                           | `:18-20` |
| `resolveRepos(positional, all)` | Si `all`, devuelve la lista del ecosistema ignorando posicionales                                                                                                                                                                                                        | `:23-25` |

---

## 12. Limitaciones conocidas

1. **`pnpm mfe:add` existe (resuelto).** Los mensajes de error y el workflow del shell mencionan `pnpm mfe:add <id>`. No está en el `package.json` de este repo, pero sí en `konnectere-shell/package.json` (`mfe:add`, `mfe:remove`, `mfe:list`, `mfe:sync-channel` -> `scripts/mfe/cli.mjs`), que es donde corresponde.
2. **Tests faltantes.** No hay tests para `scripts/mfe/notify.mjs`, `scripts/publish-with-retry.mjs` ni `scripts/set-version.mjs`. `apply-rulesets`, `lib/repos.mjs` y la CLI de `sync-templates` sí los tienen.
3. **Cabecera de `enable-security-features.mjs` no coincide con el código.** Las líneas 2-3 dicen "con borrado de rama al mergear", pero `:48` fija `delete_branch_on_merge=false`. El código coincide con ADR 0007; la cabecera está mal.
4. **"Idempotente" de `enable-security-features` sólo aplica a secret scanning.** La cabecera (línea 3) dice "sólo escribe lo que falta", pero los pasos de `planFor` (`:16-50`) siempre envían `PUT`/`PATCH`. Sólo `secretScanningPlan` filtra lo que ya está activo.
5. **Flags desconocidos.** `apply-rulesets.mjs` y `enable-security-features.mjs` ahora fallan con código 2 ante cualquier flag desconocido (`parseRepoArgs` en `scripts/lib/repos.mjs`), así que un typo en `--dry-run` ya no ejecuta la acción real. Siguen sin validarlos `sync-templates.mjs` (`parseArgs`: los desconocidos caen en `rest`) y `set-version`; `check-bundle-size.mjs` también los rechaza.
6. **`apply-rulesets --dry-run` (resuelto).** Ahora consulta los rulesets existentes (lectura) y muestra `PUT` con el id si ya existen, `POST` si no. Si el listado falla, avisa y asume `POST`.
7. **`drift.mjs` oculta fallos de consulta.** `distTags` devuelve `{}` si `npm view` falla (`:103-111`) y `collectRows` omite la fila sin log (`:125`). Un registro caído produce "sin atraso" y cierra el issue. `run()` no lanza, así que los fallos de `gh` tampoco cortan.
8. **URL de release en GitLab apunta a GitHub.** `planBump` construye `releaseUrl` con un host de GitHub (`scripts/mfe/lib.mjs:~96`), y el MR de GitLab la reutiliza en su descripción (`bump.mjs:188-200`).
9. **`publish-with-retry` y paquetes `private`.** No es un bug: sin `--recursive` el script comprueba `private` en el `package.json` del cwd; con `--recursive` lo hace `pnpm -r publish`, que omite los paquetes `private` (verificado con un workspace de prueba). El comentario de cabecera ya lo aclara.
10. **`sync-templates` y errores (resuelto).** `main()` captura la excepción e imprime `ERROR: <mensaje>` con código 1, sin stack trace. Sigue sin haber `--help`.
11. **`set-version` no valida la estructura.** No verifica que cada carpeta de `packages/` contenga `package.json` y no tiene dry-run.
12. **`MFE_MODE` no valida valores.** Un valor fuera de `mr`, `auto-merge` o `skip` (por ejemplo `foo`) hace que `decideMode` devuelva "sin palabra clave" y salga con 0 (`scripts/mfe/lib.mjs:39-52`, `:63`). En bump, `MFE_MODE` inválido sí falla (`lib.mjs:83-85`).
13. **Entorno de verificación.** Node 22.16 en esta máquina; `.nvmrc` y `engines` piden Node 24. Los dry-runs se ejecutaron con Node 22. Los tests (`pnpm test:scripts`) **no** se ejecutaron porque el worktree no tiene `node_modules`.
14. **Fuera de alcance.** `scripts/check-forbidden.mjs` y `scripts/k8s-verify/*` no están documentados aquí.
