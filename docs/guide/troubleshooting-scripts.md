# Troubleshooting de los scripts de tooling

Errores que los scripts lanzan o manejan, tomados del código (`throw`, `process.exit`, `console.error`, `console.log` de estado). Para cada uno: mensaje o condición exacta, causa y solución. Las líneas son aproximadas (`~`).

Un código de salida de Node sin mensaje propio (1 por excepción no capturada) aparece como "stack trace". Los mensajes de error de `gh`, `git` y `pnpm` incluyen su propio texto de stderr, que no controlan los scripts.

---

## sync-templates (`scripts/sync-templates.mjs`)

### Uso incompleto (salida 2)

- **Mensaje:** `Uso: sync-templates.mjs <repoPath> --kind web|lib|bff [--name <repo>] [--module <id>] [--mfe] [--shell] [--migrate] [--dry-run]` (`:337-339`).
- **Causa:** falta el `<repoPath>` o `--kind`.
- **Solución:** pasar ambos. Ejemplo: `node scripts/sync-templates.mjs ../konnectere-crm-web --kind web --mfe`.

### Destino inexistente (exit 1)

- **Mensaje:** `No existe el destino: <ruta absoluta>` (`:304`).
- **Causa:** la carpeta destino no existe. El script no la crea.
- **Solución:** crear la carpeta o corregir la ruta (`mkdir -p` antes, o clonar el repo).

### `--kind` inválido (exit 1)

- **Mensaje:** `--kind inválido: <valor> (usar web|lib|bff)` (`:162`).
- **Causa:** un valor distinto de `web`, `lib` o `bff`. Mayúsculas no se normalizan.
- **Solución:** usar el valor exacto.

### Combinación de flags inválida (exit 1)

- **Mensajes:**
  - `--mfe sólo aplica a --kind lib|web` (`:151`): se usó `--mfe` con `--kind bff`.
  - `--shell sólo aplica a --kind web` (`:152`): se usó `--shell` con `lib` o `bff`.
  - `--mfe y --shell son excluyentes` (`:153`): se pasaron ambos.
- **Causa:** combinación no permitida. Un MFE es `lib` o `web` con `--mfe`; el shell es `web` con `--shell`.
- **Solución:** elegir una sola combinación válida. Verificado: `--kind bff --mfe --dry-run` termina con código 1 y el mensaje `ERROR: --mfe sólo aplica a --kind lib|web` (sin stack trace).

### Módulo no inferible para BFF (exit 1)

- **Mensaje:** `No se pudo inferir el módulo de "<repo>": pasar --module <id> (la plantilla usa /api/mod/ como marcador)` (`:308-310`).
- **Causa:** `--kind bff` y el nombre del repo no tiene la forma `konnectere-<id>` (con `-bff` o `-web` opcional), no hay `--module`, y el Dockerfile no declara `ARG MODULE_ID` distinto de `mod`.
- **Solución:** pasar `--module <id>`, o renombrar el repo.

### Archivos conservados (información, no error)

- **Salida:** `N archivo(s) escritos, M conservados (konnectere:keep).` y una línea `  conservado: <ruta>` por archivo (`:343-346`).
- **Causa:** el archivo tiene el marcador `konnectere:keep`, es `create-only` y ya existe, es `.agents/rules/architecture.md` existente, o es un `k8s/` existente en `--shell`.
- **Solución:** si la plantilla debe llegar, quitar el marcador del archivo destino o borrarlo (sólo si es `create-only`) y volver a correr. Para `k8s/` del shell, editar a mano.

### Flag desconocido en sync-templates (ignorado)

- **Condición:** un flag como `--dryrun` (sin guion) no se reconoce. `parseArgs` lo deja en `rest` y no lo usa (`scripts/sync-templates.mjs:22-38`).
- **Riesgo:** el comando **escribe** en lugar de simular.
- **Solución:** revisar el texto del comando antes de correrlo. Usar `--dry-run` con el nombre exacto. En `apply-rulesets` y `enable-security-features` un flag desconocido ya aborta con código 2.

---

## check-bundle-size (`scripts/check-bundle-size.mjs`)

### Argumento desconocido (salida 2)

- **Mensaje:** `check-bundle-size: argumento desconocido: <arg>` (`:182`, `:196-197`). Verificado con `--foo`.
- **Causa:** flag que no existe. Los válidos son `--budget`, `--root`, `--json`, `--out`, `--base`, `--markdown-out`.
- **Solución:** corregir el flag.

### Presupuesto inexistente (salida 2)

- **Mensaje:** `check-bundle-size: ENOENT: no such file or directory, open '<ruta>'` (texto de Node, `:193` dentro del `try`). Verificado con un `--root` sin `bundle-budget.json`.
- **Causa:** no existe `bundle-budget.json` en `--root`/`--budget`, o `--root` apunta a otra carpeta.
- **Solución:** copiar la plantilla `templates/repo/bundle-budget.json` al repo o pasar la ruta correcta.

### Presupuesto con formato inválido (salida 2)

- **Mensajes:**
  - `check-bundle-size: bundle-budget.json debe tener un arreglo "entries"` (`:98`).
  - `check-bundle-size: cada entrada necesita "name" (string) e "include" (arreglo de globs)` (`:106`). Verificado con `{"entries":[{"name":"x"}]}`.
- **Causa:** falta `entries`, o una entrada no tiene `name` (string) o `include` (arreglo no vacío).
- **Solución:** completar la entrada. Ver el formato en `templates/repo/bundle-budget.json`.

### Presupuesto excedido (salida 1)

- **Salida:** `FAIL <name>: <gzip> KB gzip, <brotli> KB brotli (presupuesto <g> / <b> KB)` (`:163-168`). Con `--markdown-out` la tabla muestra `EXCEDE` (`:131`).
- **Causa:** el tamaño gzip o brotli supera `gzipKb` o `brotliKb`.
- **Solución:** reducir el bundle (lazy loading, dependencias) o subir el límite con una justificación en el PR. Subir el límite es una decisión del equipo.

### Entrada sin archivos (salida 1)

- **Salida:** `FAIL <name>: ... - ningún archivo coincide con "include"` (`:166-167`); en el markdown, `sin archivos` (`:130`).
- **Causa:** los globs de `include` no coinciden con nada en `<root>/<dist>`. Suele pasar si `pnpm build` no corrió o si el `dist` no se llama como indica `budget.dist`.
- **Solución:** correr `pnpm build` antes, revisar `dist` y los globs. Si el archivo es opcional, marcar la entrada con `"optional": true`.

### Referencia base ilegible (aviso, sigue)

- **Mensaje:** `check-bundle-size: sin referencia base legible en <ruta> (se omite la diferencia)` (`:204-206`, stderr).
- **Causa:** `--base` apunta a un archivo que no existe o no es JSON válido, típico cuando no hubo corrida verde en la rama base.
- **Solución:** no es bloqueante. La tabla muestra `n/d` en la columna de diferencia.

---

## notify (`scripts/mfe/notify.mjs`)

Todas las salidas van con prefijo `[mfe-notify]`. Los casos "no se propaga" salen con 0, salvo los marcados con error.

### Rama no publica al shell (salida 0)

- **Mensaje:** `no se propaga: la rama <rama> no publica hacia el shell.` (`lib.mjs:56`).
- **Causa:** `MFE_BRANCH` o `CI_COMMIT_BRANCH` no es `develop`, `qa` ni `master`.
- **Solución:** no es un error. Si se esperaba propagar, revisar la rama del workflow `Release`.

### Sin release nuevo (salida 0)

- **Mensaje:** `no se propaga: el release no publicó una versión nueva.`
- **Causa:** `MFE_RELEASED` no es `true`: el `package.json` no cambió de versión en el release (`templates/github/workflows/mfe-notify.yml:35-42`).
- **Solución:** no es un error.

### Sin palabra clave (salida 0)

- **Mensaje:** `no se propaga: sin palabra clave.`
- **Causa:** ningún texto del PR de origen tiene `[auto-merge]`, `[mr]` o `[pr]`. Ver la lectura de textos en `collectTexts` (`scripts/mfe/notify.mjs:32-50`).
- **Atención:** los errores de `gh` al leer el PR se **ignoran** (`try/catch` en `collectTexts`). Si la palabra clave está en el PR pero no hay permisos de lectura, el resultado es el mismo mensaje. Para descartarlo: correr `--dry-run` con `MFE_MODE=mr` (fuerza el modo sin leer el PR) o revisar el token.

### Propagación cancelada por `[skip]` (salida 0)

- **Mensaje:** `no se propaga: [skip]/[no-install] encontrado.`
- **Causa:** algún texto del PR tiene `[skip]` o `[no-install]`. Anula cualquier otra palabra (`scripts/mfe/lib.mjs:42`).
- **Solución:** quitar la palabra del título, la descripción o el commit, y volver a correr el workflow o hacer un release nuevo.

### Paquete no soportado (salida 1)

- **Mensaje:** `[mfe-notify] no se propaga: paquete no soportado: <name>.` (`lib.mjs:58`). No lleva el prefijo `ERROR`, pero el código de salida es 1 (`notify.mjs:102`).
- **Causa:** el `name` del `package.json` no cumple `@josepanz/konnectere-<id>-web` (`lib.mjs:12`).
- **Solución:** renombrar el paquete o no usar `notify` en ese repo.

### Versión inválida (salida 1)

- **Mensaje:** `no se propaga: versión inválida: <v>.` (verificado con `MFE_VERSION=x`).
- **Causa:** `MFE_VERSION` no es semver `x.y.z` con prerelease opcional (`lib.mjs:11`).
- **Solución:** revisar la versión publicada en el `package.json` del MFE.

### Error de `gh` (salida 1)

- **Mensaje:** `[mfe-notify] ERROR: gh api <ruta>: <stderr de gh>` (`notify.mjs:23-27`, `:182-184`).
- **Causa:** `gh` no está en el PATH, no tiene `GH_TOKEN`, o el token no puede despachar a `MFE_SHELL_REPO` (`repos/<repo>/dispatches`).
- **Solución:** verificar `gh --version`, la variable `GH_TOKEN` (secret `PACKAGES_TOKEN` en GitHub) y el scope del token.

### Error de GitLab al despachar (salida 1)

- **Mensaje:** `[mfe-notify] ERROR: GitLab POST /projects/<id>/pipeline: HTTP <código>` (`notify.mjs:55-62`).
- **Causa:** el token no puede crear pipelines en el shell, o `MFE_SHELL_PROJECT` está vacío o mal escrito (la ruta queda sin proyecto). El código depende de GitLab.
- **Solución:** revisar `MFE_SHELL_PROJECT`, `MFE_SHELL_REF` (default `develop`) y el token. Los errores de lectura de MR en GitLab también se ignoran (`collectTextsGitLab`, `:64-80`).

### Éxito

- **Mensajes:** `repository_dispatch enviado a <repo>.` (GitHub) o `pipeline del shell: <url>` (GitLab). Formato de `dry-run`: una línea de estado y un JSON con `package`, `version`, `channel`, `mode`.

---

## bump (`scripts/mfe/bump.mjs`)

Todas las salidas de error van con prefijo `[mfe-bump] ERROR:` y salen con código 1.

### Validación del plan

- **Mensajes (exactos, `scripts/mfe/lib.mjs`):**
  - `paquete inválido: '<pkg>' (se espera @josepanz/konnectere-<id>-web)` (`:79`).
  - `versión inválida: '<v>'` (`:80`).
  - `canal inválido: '<c>' (beta|next|latest)` (`:82`).
  - `modo inválido: '<m>' (mr|auto-merge)` (`:85`).
- **Causa:** variable `MFE_PACKAGE`, `MFE_VERSION`, `MFE_CHANNEL` o `MFE_MODE` con valor inválido. Verificado con `MFE_CHANNEL=rc`.
- **Solución:** corregir el input del `workflow_dispatch` o del `repository_dispatch`. El canal válido es `beta`, `next` o `latest`.

### MFE no registrado en el shell

- **Mensaje:** `<alias> no está registrado en el shell: este mecanismo no registra MFEs nuevos. Registralo primero con \`pnpm mfe:add <id>\` y volvé a correr el bump.` (`bump.mjs` ~125-131).
- **Causa:** el alias `@konnectere/<id>-web` no existe en `dependencies` ni `devDependencies` del shell (`replaceDependency`, `lib.mjs:102-111`).
- **Solución:** registrar el MFE en el shell con `pnpm mfe:add <id>`, que existe en el `package.json` del repo del shell (`konnectere-shell`), no en este.

### Versión ya presente (información, sale con 0)

- **Mensaje:** `<destino> ya tiene <spec>: nada que hacer.` (`~ :137`).
- **Causa:** el destino ya tiene esa versión exacta. No se crea rama ni PR.

### Archivos inesperados (salida 1)

- **Mensaje:** `el bump tocó archivos inesperados: <lista>` (`~ :145`).
- **Causa:** `pnpm install --lockfile-only` modificó algo distinto de `package.json` y `pnpm-lock.yaml`. Suele indicar cambios de `pnpm` o de otro paquete en el repo.
- **Solución:** revisar la versión de pnpm del workflow (`pnpm/action-setup`) y que el `pnpm-lock.yaml` del destino esté al día.

### Error de comando externo (salida 1)

- **Mensaje:** `<cmd> <args>: <stderr>` (`sh`, `bump.mjs:22-27`). Aparece con `git fetch`, `git push`, `gh pr ...`, `pnpm install`.
- **Causa:** el comando falló. El texto depende de la herramienta. Un push con `--force` a una rama protegida, o un `gh` sin token, son causas comunes.
- **Solución:** leer el stderr. Revisar `GH_TOKEN` o `MFE_BUMP_TOKEN` y los permisos de la rama.

### Checks fallidos (salida 1)

- **Mensaje:** `checks fallidos (<nombres>): no se mergea` (`~ :109`).
- **Causa:** un check requerido terminó con conclusión distinta de `success`, `neutral` o `skipped` (`evaluateChecks`, `:36-47`).
- **Solución:** corregir el check en el PR del shell y volver a disparar el bump.

### Timeout de checks (salida 1)

- **Mensaje:** `se agotó la espera de los checks: no se mergea` (`~ :111`).
- **Causa:** los checks requeridos no terminaron en 25 minutos (`waitForChecks`, `:93`).
- **Solución:** revisar la cola de CI del shell (un job `e2e` puede demorar más que `verify`). Si es normal, subir `MFE_REQUIRED_CHECKS` sólo a los necesarios.

### Espera de checks (información)

- **Mensaje:** `checks: total=<n> requeridos=<lista> estado=<pending|failed|ok>` en cada sondeo (cada 30 s, `:101-107`).
- **Causa:** es estado normal. `pending` significa que algún requerido todavía no existe o no terminó.

### Conflicto al mergear (información, reintenta)

- **Mensaje:** `merge con conflicto (intento <n>/3): se rehace la rama sobre el destino.` (`mergeWithRetry`, `:69-84`).
- **Causa:** otro bump mergeó antes y dejó la rama desactualizada (`isMergeConflict`, `:58-60`).
- **Solución:** no es un error. Si se agotan los 3 intentos, sale con 1 y el mensaje de `gh` original.

### Versión ya mergeada sin PR (información)

- **Mensaje:** `PR #<n>: el destino ya tiene la versión, queda para cerrar a mano.` (`autoMerge`, `~ :240`).
- **Causa:** el rebase dejó la rama sin cambios frente al destino.
- **Solución:** cerrar el PR a mano.

### GitLab: no se pueden listar los MR (salida 1)

- **Mensaje:** `GitLab: no se pudieron listar los MRs (HTTP <código>)` (`bump.mjs:157`).
- **Causa:** `MFE_BUMP_TOKEN` sin permiso de API, o `CI_API_V4_URL`/`CI_PROJECT_ID` incorrectos.
- **Solución:** revisar la variable de CI con scope `api` y `write_repository`.

---

## drift (`scripts/mfe/drift.mjs`)

### Rama ausente (información)

- **Mensaje:** `[mfe-drift] sin rama origin/<rama>: se omite.` (`:120`).
- **Causa:** el clone no tiene la rama. Sin `fetch-depth: 0` o sin `git fetch` de `develop`, `qa` y `master`.
- **Solución:** `git fetch origin develop qa master` antes del script (el workflow ya usa `fetch-depth: 0`).

### Resultado del reporte (información)

- **Mensajes:** `[mfe-drift] <n> combinaciones revisadas, <m> con atraso.`, luego `issue creado: <url>`, `issue #<n> actualizado.`, `sin atraso: issue #<n> cerrado.` o `sin atraso y sin issue abierto.`.

### Atraso silencioso por fallo de registro (riesgo)

- **Condición:** `npm view` falla (red, `NODE_AUTH_TOKEN` ausente o inválido). `distTags` devuelve `{}` (`:103-111`) y `collectRows` omite la fila sin log (`:125`).
- **Efecto:** el reporte puede decir "sin atraso" y **cerrar** el issue abierto.
- **Solución:** antes de confiar en un cierre, verificar que `[mfe-drift] N combinaciones revisadas` tenga un N razonable (si N es 0 o baja de golpe, revisar el registro y `NODE_AUTH_TOKEN`).

### Excepción no capturada (salida 1)

- **Causa:** `main()` no tiene try/catch (`:201-217`). Un `package.json` de rama con JSON inválido lanza un error de `JSON.parse`.
- **Solución:** revisar `origin/<rama>:package.json`.

---

## apply-rulesets (`scripts/apply-rulesets.mjs`)

### Plan que no permite rulesets (información, sale con 0)

- **Mensaje:** `El plan actual no permite rulesets en este repo (HTTP 403: requiere GitHub Pro/Team o repo público). No se aplicó nada.` (`:39-40`, `:49-52`).
- **Causa:** plan Free con repo privado. `classifyError` (`:28-31`) lo detecta por el texto `HTTP 403`, `upgrade`, `not available` o `Upgrade to GitHub Pro`.
- **Solución:** no es un error. Pasar a un plan que lo permita, o hacer el repo público según la política del equipo.

### 403 al aplicar un ruleset (información, sale con 0)

- **Mensaje:** `El plan actual no permite rulesets en este repo (HTTP 403). No se aplicó nada.` (`:78`).
- **Causa:** la misma razón, detectada en el `POST`/`PUT`. Corta el repo sin fallar.

### Error al listar (salida 1)

- **Mensaje:** `ERROR listando rulesets: <primera línea de gh>` (`:53`).
- **Causa:** `gh` sin autenticación, sin permisos de administración, o repo inexistente.
- **Solución:** `gh auth status` y revisar que el usuario sea admin del repo. El nombre del repo se arma con el owner por defecto (`scripts/lib/repos.mjs:2`).

### Error al aplicar (salida 1)

- **Mensaje:** `ERROR <protect-develop|protect-qa|protect-master>: <primera línea de gh>` (`:81`).
- **Causa:** la validación de GitHub rechazó el JSON del ruleset (por ejemplo, un check de `verify` que no existe en el repo), o falta permiso.
- **Solución:** revisar el JSON en `templates/github/rulesets/` y la respuesta completa con `gh api` manual en modo lectura.

### Uso (salida 2)

- **Mensaje:** `Uso: apply-rulesets.mjs <repo...|--all> [--dry-run]` (`:116`).
- **Causa:** sin repos ni `--all`. Los argumentos que empiezan con `--` se descartan (`:112`), así que un typo como `--al` deja la lista vacía y sale con 2. Un typo en `--dry-run` **no** se detecta y aplica de verdad.

---

## enable-security-features (`scripts/enable-security-features.mjs`)

### Error de visibilidad (salida 1, continúa)

- **Mensaje:** `ERROR: visibilidad: <primera línea de gh>` (`:99`).
- **Causa:** no se pudo leer `repos/<repo>` (nombre mal escrito, sin permiso de lectura).
- **Efecto:** se cuenta como fallo, pero los demás pasos se intentan igual. Sólo se omite secret scanning.
- **Solución:** corregir el nombre del repo y repetir.

### Error de un paso (salida 1)

- **Mensaje:** `ERROR: <etiqueta>: <primera línea de gh>` (`:111`). Etiquetas: `vulnerability alerts`, `automated security fixes`, `Actions habilitadas`, `solo merge commit`, `secret scanning + push protection (...)`.
- **Causa:** `gh` sin permisos de administración, o la API no admite el paso para ese repo (por ejemplo, Actions bloqueadas por la organización). El texto de GitHub depende de la API.
- **Solución:** confirmar el rol de admin. Revisar el paso en la UI del repo.

### Uso (salida 2)

- **Mensaje:** `Uso: enable-security-features.mjs <repo...|--all> [--dry-run]` (`:87`).
- **Causa:** sin repos. Igual que apply-rulesets, un typo en `--dry-run` **no** se detecta y se aplica de verdad.

---

## publish-with-retry (`scripts/publish-with-retry.mjs`)

### Uso (salida 2)

- **Mensaje:** `Uso: publish-with-retry.mjs <dist-tag> [--recursive]` (`:42`).
- **Causa:** no se pasó el dist-tag. El script no lo toma de `semantic-release`.

### Paquete privado (información, sale con 0)

- **Mensaje:** `package.json es private: no se publica.` (`:46`).
- **Causa:** sin `--recursive`, el `package.json` raíz tiene `"private": true` (apps web y BFF).

### Reintento (información)

- **Mensaje (stderr):** `Publicación falló (intento <i>/<N>); reintento en <ms> ms` (`:64-66`).
- **Causa:** error transitorio: `409`, `429`, `500`, `502`, `503`, `504`, `ECONNRESET`, `ETIMEDOUT`, `EAI_AGAIN` o `socket hang up` (`:12`).
- **Efecto:** espera `base * 2^(i-1)` ms (por defecto 5000 ms base, 5 intentos).

### Ya publicado (sale con 1 en el primer intento)

- **Mensaje:** salida de pnpm que contiene `previously published versions` o `cannot publish over`.
- **Causa:** la versión ya existe en el registro. En el primer intento el script no lo trata como éxito (`:61`, sólo aplica en intentos posteriores a 1), así que sale con el código de pnpm.
- **Solución:** no republicar la misma versión. Verificar el dist-tag y la versión en el `package.json`.

### Sin mensaje de pnpm (deducido del código)

- **Condición:** `pnpm` no está en el PATH: `spawnSync` no devuelve estado y el script sale con 1 sin texto propio. Lectura del código (`:52-62`); no se reprodujo.
- **Solución:** `pnpm -v` en el mismo entorno del paso de CI.

---

## set-version (`scripts/set-version.mjs`)

### Uso (salida 2)

- **Mensaje:** `Uso: set-version.mjs <semver>` (`:8`).
- **Causa:** falta la versión o no cumple `^\d+\.\d+\.\d+(-[\w.]+)?$` (`:7`).
- **Solución:** pasar un semver exacto, por ejemplo `1.2.0-beta.1`.

### Carpeta de `packages/` sin `package.json` (salida 1)

- **Mensaje:** error de Node `ENOENT: no such file or directory, open '<ruta>/package.json'` (sin prefijo propio).
- **Causa:** hay una carpeta en `packages/` sin `package.json`. El script no lo valida (`:12-17`).
- **Solución:** quitar la carpeta o agregar su `package.json`. Como ya escribió algunos archivos, revisar `git status` y revertir los cambios parciales.

### Éxito (información)

- **Salida:** `<name> -> <version>` por cada paquete (`:17`).

---

## Problemas del entorno

Derivados del código; no son mensajes del script.

| Síntoma                                                                                              | Causa                                           | Solución                                                                                                                                     |
| ---------------------------------------------------------------------------------------------------- | ----------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `gh` no se encuentra o falla sin texto                                                               | `gh` no está en el PATH del runner o del equipo | `gh --version` y `gh auth status`                                                                                                            |
| Error de módulo no encontrado (`ERR_MODULE_NOT_FOUND`) al correr `pnpm test:scripts`                 | No se instalaron las dependencias del repo      | `pnpm install --frozen-lockfile`                                                                                                             |
| Scripts fallan en Node menor de 24                                                                   | El repo pide Node 24 (`.nvmrc`, `engines`)      | `nvm use` o instalar Node 24                                                                                                                 |
| Salida 2 con `Uso: ...`                                                                              | Falta un argumento posicional o `--kind`        | Ver la sección del script en [referencia-scripts.md](./referencia-scripts.md)                                                                |
| Trivy image falla con un CVE ya corregido en Alpine (la capa `apk upgrade` salió `CACHED` en el log) | La caché de buildx reutilizó la capa vieja      | Verificar que el Dockerfile tenga `ARG OS_PATCH_EPOCH` antes del `apk upgrade` y el workflow lo pase (`sync-templates`); reintentar el build |
