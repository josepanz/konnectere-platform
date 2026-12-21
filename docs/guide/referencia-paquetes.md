# Referencia de los paquetes compartidos

Referencia de los seis paquetes compartidos de `konnectere-platform`, versión **1.7.0**. Cada entrada indica la fuente en el repo (ruta relativa a la raíz de `konnectere-platform`, línea aproximada). Todo lo descrito existe en el código; lo que no está claro o no está probado aparece en [Limitaciones conocidas](#limitaciones-conocidas).

| Paquete (nombre publicado)               | Import en el consumidor (alias) | Entradas                                                                                                         | Uso                           |
| ---------------------------------------- | ------------------------------- | ---------------------------------------------------------------------------------------------------------------- | ----------------------------- |
| `@josepanz/konnectere-eslint-config`     | `@konnectere/eslint-config`     | `.` (`index.js`), `./base`, `./react`, `./nest`                                                                  | Shell, MFE, BFF               |
| `@josepanz/konnectere-tsconfig`          | `@konnectere/tsconfig`          | `base.json`, `nest.json`, `react-app.json`, `react-lib.json` (sin `exports`, se referencian por ruta de archivo) | Shell, MFE, BFF               |
| `@josepanz/konnectere-prettier-config`   | `@konnectere/prettier-config`   | `.` (`index.json`)                                                                                               | Todos                         |
| `@josepanz/konnectere-commitlint-config` | `@konnectere/commitlint-config` | `.` (`index.js`)                                                                                                 | Todos                         |
| `@josepanz/konnectere-contracts`         | `@konnectere/contracts`         | `.` (`dist/index.js`, tipos `dist/index.d.ts`)                                                                   | Shell, MFE (y BFF para tipos) |
| `@josepanz/konnectere-bff-kit`           | `@konnectere/bff-kit`           | `.` (`dist/index.js`, tipos `dist/index.d.ts`)                                                                   | BFF (NestJS)                  |

Los paquetes `contracts` y `bff-kit` exponen sólo `dist/` (`packages/contracts/package.json` y `packages/bff-kit/package.json`, campos `files`, `main`, `types`, `exports`): hay que compilarlos antes de publicar, no se importa `src/`.

Versiones de dependencias relevantes (de cada `package.json`): `zod` 4.6.7 (contracts), `ioredis` 6.1.1 y `jose` ^6.3.1 (bff-kit), `@commitlint/config-conventional` 21.3.0 (commitlint), `@eslint/js` 10.0.1, `typescript-eslint` 8.75.0, `eslint-plugin-sonarjs` 4.2.3, `eslint-plugin-react-hooks` 7.1.1, `globals` 17.15.0 (eslint-config). Peers: `eslint` ^10.0.0 (eslint-config); `react-router` ^8.5.0 (contracts); `@nestjs/common` y `@nestjs/core` ^12.6.0, `reflect-metadata` ^0.2.2, `rxjs` ^7.8.0 (bff-kit).

## Jerarquía de presets

```mermaid
graph TD
  EB[eslint base] -->|spread| ER[eslint react: base + react-hooks + globals browser]
  EB -->|spread| EN[eslint nest: base sin consistent-type-imports, sin max-params, + no-restricted-syntax]
  TB[tsconfig base.json] -->|extends| TN[nest.json]
  TB -->|extends| TA[react-app.json]
  TB -->|extends| TL[react-lib.json]
```

Los presets de ESLint se componen por _spread_ en un array de flat config (no hay `extends`). Los de tsconfig sí usan `extends`.

## Flujo de un request en un BFF (bff-kit)

```mermaid
sequenceDiagram
  participant C as Cliente (shell o MFE)
  participant B as BFF (Nest + bff-kit)
  participant S as Redis o cookie JWE
  C->>B: request con cookie knx_sid (y X-CSRF-Token en métodos no seguros)
  B->>B: RequestIdMiddleware: X-Request-Id
  B->>S: SessionGuard: SessionStore.get(sid)
  B->>B: CsrfGuard (sólo POST, PUT, PATCH, DELETE)
  B->>B: PermissionsGuard (@RequirePermissions)
  B-->>C: respuesta o application/problem+json (ProblemDetailsFilter)
```

El paquete no fija el orden de los guards: lo decide el consumidor al registrarlos. El orden usado en el ejemplo de la sección bff-kit es `SessionGuard`, `CsrfGuard`, `PermissionsGuard`.

---

## 1. `@konnectere/eslint-config`

Fuente: `packages/eslint-config/index.js`, `base.js`, `react.js`, `nest.js`. Los tres presets son arrays de flat config de ESLint 10 (`eslint.config.js` en ESM, porque el paquete tiene `"type": "module"`).

### Exports

| Nombre  | Tipo           | Default | Descripción                                                                                                                            | Fuente                              |
| ------- | -------------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------- |
| `base`  | `FlatConfig[]` | —       | Preset base: TS strict, sin `any`, límites de tamaño y complejidad, sonarjs recommended, reglas de tests.                              | `packages/eslint-config/base.js:7`  |
| `react` | `FlatConfig[]` | —       | `base` + `eslint-plugin-react-hooks` (recommended) + globals de browser.                                                               | `packages/eslint-config/react.js:6` |
| `nest`  | `FlatConfig[]` | —       | `base` sin `consistent-type-imports` ni `max-params`, con `no-restricted-syntax` para más de 4 parámetros (constructores exceptuados). | `packages/eslint-config/nest.js:11` |

Subrutas declaradas en `exports` (`packages/eslint-config/package.json:8-13`): `"."` → `./index.js`, `"./base"` → `./base.js`, `"./react"` → `./react.js`, `"./nest"` → `./nest.js`. **No** se puede importar `@konnectere/eslint-config/base.js` (con extensión): Node devuelve `ERR_PACKAGE_PATH_NOT_EXPORTED` (verificado).

### Reglas de `base` (no es tabla de opciones: son las reglas que activa el preset)

| Regla                                                                                     | Valor                                                                                                                                                                                                                                                                                                                                                                | Fuente          |
| ----------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- |
| `ignores` globales                                                                        | `dist/**`, `coverage/**`, `node_modules/**`                                                                                                                                                                                                                                                                                                                          | `base.js:8`     |
| `js.configs.recommended`                                                                  | incluido                                                                                                                                                                                                                                                                                                                                                             | `base.js:9`     |
| `tseslint.configs.strict` (sin type-checking, no requiere `parserOptions.project`)        | incluido                                                                                                                                                                                                                                                                                                                                                             | `base.js:10`    |
| `globals`                                                                                 | `globals.node`                                                                                                                                                                                                                                                                                                                                                       | `base.js:12`    |
| `@typescript-eslint/no-explicit-any`                                                      | `error`                                                                                                                                                                                                                                                                                                                                                              | `base.js:14`    |
| `@typescript-eslint/consistent-type-imports`                                              | `error`, `fixStyle: inline-type-imports`                                                                                                                                                                                                                                                                                                                             | `base.js:15`    |
| `@typescript-eslint/no-unused-vars`                                                       | `error`, args y vars con prefijo `_` ignorados                                                                                                                                                                                                                                                                                                                       | `base.js:16-19` |
| `eqeqeq`                                                                                  | `always` (`error`)                                                                                                                                                                                                                                                                                                                                                   | `base.js:20`    |
| `no-console`                                                                              | `warn`, permite `warn` y `error`                                                                                                                                                                                                                                                                                                                                     | `base.js:21`    |
| `complexity`                                                                              | `error`, 15                                                                                                                                                                                                                                                                                                                                                          | `base.js:28`    |
| `max-depth`                                                                               | `error`, 4                                                                                                                                                                                                                                                                                                                                                           | `base.js:29`    |
| `max-params`                                                                              | `error`, 4                                                                                                                                                                                                                                                                                                                                                           | `base.js:30`    |
| `max-lines-per-function`                                                                  | `error`, 80 (sin blancos ni comentarios)                                                                                                                                                                                                                                                                                                                             | `base.js:31`    |
| `max-lines`                                                                               | `error`, 400 (sin blancos ni comentarios)                                                                                                                                                                                                                                                                                                                            | `base.js:32`    |
| `sonarjs.configs.recommended`                                                             | incluido; `sonarjs/cognitive-complexity` 15 viene de recommended                                                                                                                                                                                                                                                                                                     | `base.js:24`    |
| `sonarjs/*` en `warn`                                                                     | `todo-tag`, `no-commented-code`, `no-duplicate-string`, `pseudo-random`, `no-clear-text-protocols`, `no-hardcoded-ip`, `no-os-command-from-path`, `no-nested-conditional`, `no-nested-template-literals`, `no-nested-assignment`, `void-use`, `public-static-readonly`, `use-type-alias`, `concise-regex`, `regex-complexity`, `sql-queries`, `no-globals-shadowing` | `base.js:34-50` |
| `sonarjs/no-unused-vars`                                                                  | `off` (duplica a la regla de TS)                                                                                                                                                                                                                                                                                                                                     | `base.js:52`    |
| Overrides para tests (`*.test.ts`, `*.test.tsx`, `*.spec.ts`, `*.spec.tsx`, `**/test/**`) | desactivan `no-non-null-assertion`, `max-lines*`, `sonarjs/no-duplicate-string`, `no-hardcoded-passwords/secrets`, `assertions-in-tests`, `no-clear-text-protocols`, `no-hardcoded-ip`; `prefer-specific-assertions` en `warn`                                                                                                                                       | `base.js:55-71` |

### Reglas que añade `react` y `nest`

| Preset  | Regla                                                                       | Valor                                                                 | Fuente          |
| ------- | --------------------------------------------------------------------------- | --------------------------------------------------------------------- | --------------- |
| `react` | `reactHooks.configs.flat.recommended` (`rules-of-hooks`, `exhaustive-deps`) | incluido                                                              | `react.js:8`    |
| `react` | globals                                                                     | `globals.browser`                                                     | `react.js:9`    |
| `nest`  | `consistent-type-imports`                                                   | `off` (la DI necesita imports de valor para metadata)                 | `nest.js:15`    |
| `nest`  | `no-extraneous-class`                                                       | `off`                                                                 | `nest.js:16`    |
| `nest`  | `max-params`                                                                | `off` (se reemplaza por la regla siguiente)                           | `nest.js:17`    |
| `nest`  | `no-restricted-syntax`                                                      | `error` para funciones con más de 4 parámetros, excepto constructores | `nest.js:18-30` |

### Cuándo usarlo

- `base`: librerías TS puras (por ejemplo, `contracts`).
- `react`: shell, MFE y libs de UI (Vite).
- `nest`: BFFs NestJS.

Dónde: shell, MFE o BFF, en la raíz del paquete del repo consumidor.

### Ejemplo (`eslint.config.js`, ESM) para un BFF Nest

```js
// eslint.config.js (el proyecto debe tener "type": "module" en package.json)
import { nest } from '@konnectere/eslint-config';

export default [...nest, { ignores: ['dist', 'coverage'] }];
```

Para un MFE React: `import { react } from '@konnectere/eslint-config';` y `export default [...react];`. Para usar sólo una subruta: `import { base } from '@konnectere/eslint-config/base';`.

Verificado con ESLint 10.17.0 sobre una copia del paquete: el preset `nest` reporta `no-restricted-syntax` con el mensaje "Más de 4 parámetros..." en una función de 5 parámetros, el preset `base` reporta `max-params`, y el preset `react` reporta `react-hooks/rules-of-hooks` en un hook llamado tras un `if`.

---

## 2. `@konnectere/tsconfig`

Fuente: `packages/tsconfig/base.json`, `nest.json`, `react-app.json`, `react-lib.json`. El paquete no tiene `exports`, así que se referencian por ruta (`@konnectere/tsconfig/base.json`).

### `base.json`

| Opción (`compilerOptions`)         | Valor        | Fuente                 |
| ---------------------------------- | ------------ | ---------------------- |
| `target`                           | `ES2023`     | `tsconfig/base.json:4` |
| `lib`                              | `["ES2023"]` | `:5`                   |
| `module`                           | `NodeNext`   | `:6`                   |
| `moduleResolution`                 | `NodeNext`   | `:7`                   |
| `strict`                           | `true`       | `:8`                   |
| `noUncheckedIndexedAccess`         | `true`       | `:9`                   |
| `noImplicitOverride`               | `true`       | `:10`                  |
| `noFallthroughCasesInSwitch`       | `true`       | `:11`                  |
| `exactOptionalPropertyTypes`       | `false`      | `:12`                  |
| `verbatimModuleSyntax`             | `true`       | `:13`                  |
| `isolatedModules`                  | `true`       | `:14`                  |
| `esModuleInterop`                  | `true`       | `:15`                  |
| `forceConsistentCasingInFileNames` | `true`       | `:16`                  |
| `skipLibCheck`                     | `true`       | `:17`                  |
| `resolveJsonModule`                | `true`       | `:18`                  |
| `declaration`                      | `true`       | `:19`                  |
| `sourceMap`                        | `true`       | `:20`                  |

### `nest.json` (`extends: ./base.json`)

| Opción                    | Valor                              | Fuente                 |
| ------------------------- | ---------------------------------- | ---------------------- |
| `verbatimModuleSyntax`    | `false` (sobrescribe base)         | `tsconfig/nest.json:5` |
| `experimentalDecorators`  | `true`                             | `:6`                   |
| `emitDecoratorMetadata`   | `true`                             | `:7`                   |
| `useDefineForClassFields` | `false`                            | `:8`                   |
| `outDir`                  | `"dist"` (ver limitación de rutas) | `:9`                   |

### `react-app.json` (`extends: ./base.json`), pensado para apps Vite con `noEmit`

| Opción                       | Valor                                                              | Fuente                      |
| ---------------------------- | ------------------------------------------------------------------ | --------------------------- |
| `lib`                        | `["ES2023", "DOM", "DOM.Iterable"]`                                | `tsconfig/react-app.json:5` |
| `module`                     | `ESNext`                                                           | `:6`                        |
| `moduleResolution`           | `Bundler`                                                          | `:7`                        |
| `jsx`                        | `react-jsx`                                                        | `:8`                        |
| `noEmit`                     | `true`                                                             | `:9`                        |
| `allowImportingTsExtensions` | `true`                                                             | `:10`                       |
| `declaration`                | `false`                                                            | `:11`                       |
| `types`                      | `["vite/client"]` (exige que el consumidor tenga `vite` instalado) | `:12`                       |

### `react-lib.json` (`extends: ./base.json`), para libs React que emiten sólo tipos

| Opción                | Valor                                                         | Fuente                      |
| --------------------- | ------------------------------------------------------------- | --------------------------- |
| `lib`                 | `["ES2023", "DOM", "DOM.Iterable"]`                           | `tsconfig/react-lib.json:5` |
| `module`              | `ESNext`                                                      | `:6`                        |
| `moduleResolution`    | `Bundler`                                                     | `:7`                        |
| `jsx`                 | `react-jsx`                                                   | `:8`                        |
| `noEmit`              | `false`                                                       | `:9`                        |
| `emitDeclarationOnly` | `true` (el consumidor debe fijar `outDir` o `declarationDir`) | `:10`                       |

### Cuándo usarlo

- `base.json`: TS puro en Node o librerías (contracts usa su propio tsconfig que extiende este base).
- `nest.json`: BFF NestJS (decoradores y metadata).
- `react-app.json`: app Vite del shell o de un MFE.
- `react-lib.json`: librería React publicada como tipos y JS con bundler.

### Ejemplo (`tsconfig.json` de un BFF)

```json
{
  "extends": "@konnectere/tsconfig/nest.json",
  "compilerOptions": {
    "rootDir": "src",
    "outDir": "dist",
    "noEmit": false,
    "types": ["node"]
  },
  "include": ["src"],
  "exclude": ["src/**/*.test.ts"]
}
```

`"types": ["node"]` requiere `@types/node` instalado en el consumidor (no verificado en este entorno: la comprobación se hizo con `types: []`). Para un MFE React con Vite: `"extends": "@konnectere/tsconfig/react-app.json"` y `"include": ["src", "vite.config.ts"]`; requiere `vite` instalado porque `types` apunta a `vite/client` (no verificado con `vite` real).

Verificado con TypeScript 7.0.2: `base.json` y `nest.json` se resuelven y compilan un archivo de ejemplo con `extends` por nombre de paquete; `--showConfig` confirma los valores de la tabla.

---

## 3. `@konnectere/prettier-config`

Fuente: `packages/prettier-config/index.json`. Es un JSON plano (campo `main` = `index.json`).

| Opción          | Tipo    | Default del paquete | Descripción                              | Fuente                         |
| --------------- | ------- | ------------------- | ---------------------------------------- | ------------------------------ |
| `semi`          | boolean | `true`              | Punto y coma al final de cada sentencia. | `prettier-config/index.json:2` |
| `singleQuote`   | boolean | `true`              | Comillas simples.                        | `:3`                           |
| `trailingComma` | `"all"` | `"all"`             | Coma final en todos los casos válidos.   | `:4`                           |
| `printWidth`    | number  | `100`               | Ancho máximo de línea.                   | `:5`                           |
| `tabWidth`      | number  | `2`                 | Espacios por nivel de indentación.       | `:6`                           |
| `endOfLine`     | `"lf"`  | `"lf"`              | Fin de línea LF.                         | `:7`                           |

### Cuándo usarlo

En cualquier repo (shell, MFE, BFF, libs). Se referencia desde `package.json` del consumidor por nombre de paquete (Prettier lo resuelve por `main`).

### Ejemplo (`package.json` del consumidor)

```json
{
  "name": "example-app",
  "private": true,
  "type": "module",
  "prettier": "@konnectere/prettier-config",
  "scripts": {
    "format:check": "prettier --check ."
  }
}
```

Verificado con Prettier 3.10.2: un archivo `const a = {b:"x"}` se formatea a `const a = { b: 'x' };` con esa configuración.

---

## 4. `@konnectere/commitlint-config`

Fuente: `packages/commitlint-config/index.js`. Extiende `@commitlint/config-conventional` (dependencia fijada a 21.3.0 en `packages/commitlint-config/package.json:15`).

| Regla (`rules`)          | Valor                                 | Descripción                                                                                                                        | Fuente                         |
| ------------------------ | ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| `extends`                | `['@commitlint/config-conventional']` | Conventional Commits (tipos `build, chore, ci, docs, feat, fix, perf, refactor, revert, style, test`, según la versión instalada). | `commitlint-config/index.js:3` |
| `header-max-length`      | `[2, 'always', 100]`                  | Error si el encabezado supera 100 caracteres.                                                                                      | `:5`                           |
| `body-max-line-length`   | `[0]`                                 | Desactivada.                                                                                                                       | `:6`                           |
| `footer-max-line-length` | `[0]`                                 | Desactivada.                                                                                                                       | `:7`                           |
| `subject-case`           | `[0]`                                 | Desactivada (permite mayúsculas en el asunto).                                                                                     | `:8`                           |

### Cuándo usarlo

En el repo que tenga commitlint. En `konnectere-platform`, `commitlint.config.js` de la raíz reexporta `packages/commitlint-config/index.js`, y el hook `.husky/commit-msg` ejecuta `pnpm exec commitlint --edit`.

### Ejemplo (`commitlint.config.js` del consumidor)

```js
// commitlint.config.js (ESM, requiere "type": "module" o extensión .mjs)
import config from '@konnectere/commitlint-config';

export default config;
```

Verificado con `@commitlint/lint` 21.3.0 y `@commitlint/load` (cargando `index.js` por ruta): `feat(api): añadir endpoint` es válido; `mensaje sin tipo` falla con `subject-empty` y `type-empty`; un encabezado de 106 caracteres falla con `header-max-length`; `FEAT: Mayuscula` falla con `type-case` y `type-enum`. La importación por nombre de paquete no se ejecutó (no verificado).

---

## 5. `@konnectere/contracts`

Fuente: `packages/contracts/src/*.ts` (los `index.ts` reexportan todo: `packages/contracts/src/index.ts:1-8`). Dependencia de runtime: `zod` 4.6.7. Tipos de `react-router` (`RouteObject`) en `module.ts`.

### 5.1 `permissions.ts`

| Nombre                                   | Tipo                                                                                                                             | Default        | Descripción                                                                                                                      | Fuente             |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | -------------- | -------------------------------------------------------------------------------------------------------------------------------- | ------------------ |
| `PLATFORM_ADMIN`                         | `'platform:admin'`                                                                                                               | —              | Superpermiso: concede cualquier permiso.                                                                                         | `permissions.ts:2` |
| `Permission`                             | `` `${string}:${string}.${string}` \| 'platform:admin' ``                                                                        | —              | Permiso con formato `<modulo>:<recurso>.<accion>`.                                                                               | `:5`               |
| `PermissionMode`                         | `'any' \| 'all'`                                                                                                                 | —              | Modo de evaluación.                                                                                                              | `:7`               |
| `isPermission(value)`                    | `(value: unknown) => value is Permission`                                                                                        | —              | Valida el formato en runtime (regex `^[a-z][a-z0-9-]*:[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)+$` o `platform:admin`).                 | `:12`              |
| `hasPermission(granted, required, mode)` | `(granted: readonly Permission[], required: Permission \| readonly Permission[] \| undefined, mode?: PermissionMode) => boolean` | `mode = 'any'` | Sin `required` o lista vacía: `true`. Si `granted` contiene `platform:admin`: `true`. Si no: `any` basta uno, `all` exige todos. | `:22`              |

### 5.2 `session.ts`

| Nombre          | Tipo                | Default | Descripción                                                                                                                                                                                                               | Fuente         |
| --------------- | ------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------- |
| `AuthMethod`    | `'oidc' \| 'local'` | —       | Método de autenticación.                                                                                                                                                                                                  | `session.ts:4` |
| `Session`       | interface           | —       | Sesión visible para el front, sin tokens. Campos: `userId`, `provider`, `authMethod`, `username`, `email?`, `displayName?`, `avatarUrl?`, `roles: string[]`, `permissions: Permission[]`, `expiresAt: number` (epoch ms). | `:7`           |
| `SessionReader` | interface           | —       | `current(): Session \| null`; `can(required, mode?): boolean`; `subscribe(listener): () => void`.                                                                                                                         | `:22`          |

### 5.3 `events.ts`

| Nombre             | Tipo             | Default | Descripción                                                                                                                                                                                                                                                    | Fuente         |
| ------------------ | ---------------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------- |
| `KonnectereEvents` | interface        | —       | Mapa de eventos: `'session:expired': undefined`, `'session:changed': { authenticated: boolean }`, `navigate: { to: string }`, `'notifications:unread-count': { count: number }`, `'notifications:received': Notification`. Extensible por module augmentation. | `events.ts:10` |
| `EventHandler<K>`  | tipo             | —       | `(payload: KonnectereEvents[K]) => void`.                                                                                                                                                                                                                      | `:18`          |
| `EventBus`         | interface        | —       | `on(event, handler): () => void`; `off(event, handler): void`; `emit(event, payload): void`.                                                                                                                                                                   | `:20`          |
| `createEventBus()` | `() => EventBus` | —       | Implementación en memoria. `emit` copia los handlers antes de invocarlos.                                                                                                                                                                                      | `:26`          |

### 5.4 `problem.ts` (RFC 9457)

| Nombre                          | Tipo                                              | Default | Descripción                                                                                                          | Fuente         |
| ------------------------------- | ------------------------------------------------- | ------- | -------------------------------------------------------------------------------------------------------------------- | -------------- |
| `problemDetailsSchema`          | zod `looseObject`                                 | —       | `type?` (string), `title` (string, obligatorio), `status` (int 100-599), `detail?`, `instance?`. Acepta extensiones. | `problem.ts:4` |
| `ProblemDetails`                | tipo                                              | —       | `z.infer` del esquema.                                                                                               | `:12`          |
| `PROBLEM_CONTENT_TYPE`          | `'application/problem+json'`                      | —       | Content-Type de problem details.                                                                                     | `:14`          |
| `parseProblemDetails(body)`     | `(body: unknown) => ProblemDetails \| null`       | —       | `null` si no cumple el formato (no lanza).                                                                           | `:17`          |
| `ProblemError`                  | clase extiende `Error`                            | —       | Propiedades: `problem: ProblemDetails`; getter `status`; `name = 'ProblemError'`; `message = detail ?? title`.       | `:23`          |
| `problemFromResponse(response)` | `(response: Response) => Promise<ProblemDetails>` | —       | Si el cuerpo no es problem válido: `{ type: 'about:blank', title: statusText \|\| 'Error', status }`.                | `:38`          |

### 5.5 `http.ts`

| Nombre                           | Tipo                                              | Default   | Descripción                                                                                                                                                                                                                                                                        | Fuente      |
| -------------------------------- | ------------------------------------------------- | --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| `RequestOptions`                 | interface                                         | —         | `headers?: Record<string,string>`, `query?: Record<string, string \| number \| boolean \| undefined>` (los `undefined` se omiten), `signal?: AbortSignal`.                                                                                                                         | `http.ts:3` |
| `HttpClient`                     | interface                                         | —         | `baseUrl: string`; `get`, `delete` (path, options); `post`, `put`, `patch` (path, body, options). Genéricos `<T>`.                                                                                                                                                                 | `:10`       |
| `FetchHttpClientOptions`         | interface                                         | ver filas | `moduleId?`, `baseUrl?`, `fetch?: typeof fetch`, `getCsrfToken?: () => string \| undefined`, `requestId?: () => string`.                                                                                                                                                           | `:19`       |
| `CSRF_COOKIE`                    | `'knx_csrf'`                                      | —         | Cookie del token CSRF con el prefijo por defecto (el nombre real sale de `csrfCookieName()`).                                                                                                                                                                                      | `:30`       |
| `cookiePrefix()`                 | `() => string`                                    | `'knx'`   | `window.__KNX_ENV__.COOKIE_PREFIX` (lo publica el shell en `config/env.js`) si cumple `^[a-z][a-z0-9]{1,15}$`; si no, `knx`.                                                                                                                                                       | `http.ts`   |
| `csrfCookieNames()`              | `() => [string, string]`                          | —         | `['__Host-<prefijo>_csrf', '<prefijo>_csrf']`, en ese orden.                                                                                                                                                                                                                       | `http.ts`   |
| `csrfCookieName()`               | `() => string`                                    | —         | El candidato presente en `document.cookie`; si no hay ninguno, `<prefijo>_csrf`.                                                                                                                                                                                                   | `http.ts`   |
| `readCsrfToken()`                | `() => string \| undefined`                       | —         | Token para `X-CSRF-Token`: `__Host-<prefijo>_csrf` y, si falta, `<prefijo>_csrf`. Usarlo en los MFE en vez de una regex sobre `knx_csrf`. Ver [cookies-y-csrf.md](cookies-y-csrf.md).                                                                                              | `http.ts`   |
| `CSRF_HEADER`                    | `'X-CSRF-Token'`                                  | —         | Cabecera enviada en métodos no seguros.                                                                                                                                                                                                                                            | `:31`       |
| `REQUEST_ID_HEADER`              | `'X-Request-Id'`                                  | —         | Cabecera de request id (valor por defecto: `crypto.randomUUID()`).                                                                                                                                                                                                                 | `:32`       |
| `createFetchHttpClient(options)` | `(options: FetchHttpClientOptions) => HttpClient` | ver filas | Cliente basado en fetch. `baseUrl` = `options.baseUrl` o `/api/<moduleId>/v1`. Lanza si no hay ninguno. `credentials: 'include'`. Lanza `ProblemError` ante respuestas no 2xx y ante una 2xx con cuerpo que no es JSON (status 502). Devuelve `undefined` ante 204 o cuerpo vacío. | `:64`       |

Comportamiento de `createFetchHttpClient` según `FetchHttpClientOptions`:

| Opción         | Default si se omite                                                                      | Fuente     |
| -------------- | ---------------------------------------------------------------------------------------- | ---------- |
| `moduleId`     | sin default; si falta también `baseUrl`, lanza                                           | `:161-162` |
| `baseUrl`      | `/api/<moduleId>/v1`                                                                     | `:161`     |
| `fetch`        | `fetch` global                                                                           | `:163`     |
| `getCsrfToken` | `readCsrfToken()`: cookie `__Host-<prefijo>_csrf` o `<prefijo>_csrf` (si hay `document`) | `http.ts`  |
| `requestId`    | `crypto.randomUUID()`                                                                    | `:165`     |

El token CSRF se envía sólo en métodos distintos de `GET`, `HEAD`, `OPTIONS` (`:130`, `:179-182`).

### 5.6 `registry.ts` (remotes de Module Federation)

| Nombre                       | Tipo                                 | Default | Descripción                                                           | Fuente          |
| ---------------------------- | ------------------------------------ | ------- | --------------------------------------------------------------------- | --------------- |
| `remoteEntrySchema`          | zod object                           | —       | `id` (kebab-case minúsculas), `url` (`z.url()`), `enabled` (boolean). | `registry.ts:4` |
| `remoteRegistrySchema`       | zod array con `superRefine`          | —       | Lista de `remoteEntrySchema`; rechaza `id` duplicados.                | `:11`           |
| `RemoteEntry`                | tipo                                 | —       | `z.infer` de la entrada.                                              | `:21`           |
| `RemoteRegistry`             | tipo                                 | —       | `z.infer` de la lista.                                                | `:22`           |
| `parseRemoteRegistry(input)` | `(input: unknown) => RemoteRegistry` | —       | Parsea y lanza `ZodError` si es inválido.                             | `:25`           |

### 5.7 `module.ts` (manifest de MFE)

| Nombre                 | Tipo                                             | Default | Descripción                                                                                                                                                                                                                                             | Fuente        |
| ---------------------- | ------------------------------------------------ | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| `NavItem`              | interface                                        | —       | `id`, `label`, `path` (empieza con `/`), `icon?` (clave de iconos de `@konnectere/ui`), `permission?: Permission \| Permission[]`, `children?`, `order?: number`.                                                                                       | `module.ts:8` |
| `ModuleContext`        | interface                                        | —       | `http: HttpClient`, `env: Readonly<Record<string,string>>`, `events: EventBus`, `session: SessionReader`, `i18n?: { locale: string }` (idioma inicial que resuelve el shell; los cambios posteriores llegan por el `I18nProvider` de `@konnectere/ui`). | `:19`         |
| `KonnectereModule`     | interface                                        | —       | `id`, `displayName`, `version`, `basePath`, `navigation: NavItem[]`, `routes: { public?: RouteObject[]; private: RouteObject[] }`, `permissions?: readonly Permission[]`, `init?(ctx): void \| Promise<void>`.                                          | `:27`         |
| `moduleSchema`         | zod object                                       | —       | Reglas de validación del manifest (ver errores en troubleshooting).                                                                                                                                                                                     | `:56`         |
| `defineModule(module)` | `(module: KonnectereModule) => KonnectereModule` | —       | Identidad tipada. Valida con `moduleSchema` salvo si `process.env.NODE_ENV === 'production'` (lee `globalThis.process`).                                                                                                                                | `:81`         |

### 5.8 `notifications.ts`

| Nombre                        | Tipo                                                                | Default | Descripción                                                                                                                                                                                                                                                                                                                                                                                     | Fuente               |
| ----------------------------- | ------------------------------------------------------------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- |
| `NotificationSeverity`        | `'info' \| 'success' \| 'warning' \| 'error'`                       | —       | Severidad visual.                                                                                                                                                                                                                                                                                                                                                                               | `notifications.ts:2` |
| `Notification`                | interface                                                           | —       | `id`, `title`, `body`, `category`, `severity`, `link?`, `data?`, `readAt: string \| null`, `createdAt` (ISO 8601).                                                                                                                                                                                                                                                                              | `:5`                 |
| `NotificationPage`            | interface                                                           | —       | `items: Notification[]`, `nextCursor: string \| null`.                                                                                                                                                                                                                                                                                                                                          | `:19`                |
| `UnreadCount`                 | interface                                                           | —       | `count: number`.                                                                                                                                                                                                                                                                                                                                                                                | `:24`                |
| `PushSubscriptionRequest`     | interface                                                           | —       | `kind: 'webpush' \| 'fcm'`, `token?`, `subscription?: PushSubscriptionJson`.                                                                                                                                                                                                                                                                                                                    | `:29`                |
| `PushSubscriptionJson`        | interface                                                           | —       | `endpoint`, `expirationTime?`, `keys?`.                                                                                                                                                                                                                                                                                                                                                         | `:38`                |
| `VapidPublicKey`              | interface                                                           | —       | `key: string \| null`.                                                                                                                                                                                                                                                                                                                                                                          | `:44`                |
| `CONTENT_MODULE_ID`           | `'content'`                                                         | —       | Id del módulo de contenido (baseUrl `/api/content/v1`).                                                                                                                                                                                                                                                                                                                                         | `:49`                |
| `NOTIFICATION_ROUTES`         | objeto `as const`                                                   | —       | Rutas relativas al baseUrl: `list` `/notifications/me`, `unreadCount` `/notifications/me/unread-count`, `read` `/notifications/me/:id/read`, `readAll` `/notifications/me/read-all`, `remove` `/notifications/me/:id`, `stream` `/notifications/me/stream`, `pushSubscriptions` `/push/subscriptions`, `pushSubscription` `/push/subscriptions/:id`, `vapidPublicKey` `/push/vapid-public-key`. | `:55-76`             |
| `NOTIFICATION_STREAM_EVENTS`  | objeto `as const`                                                   | —       | Nombres de eventos SSE: `created` `notification.created`, `read` `notification.read`, `unreadCount` `unread-count`.                                                                                                                                                                                                                                                                             | `:77`                |
| `NOTIFICATION_HEARTBEAT_MS`   | `25000`                                                             | —       | Intervalo del heartbeat SSE. Exportado; no lo usa ningún código del paquete (ver limitaciones).                                                                                                                                                                                                                                                                                                 | `:84`                |
| `notificationPath(route, id)` | `(route: read \| remove \| pushSubscription, id: string) => string` | —       | Sustituye `:id` por `encodeURIComponent(id)` (sólo la primera ocurrencia).                                                                                                                                                                                                                                                                                                                      | `:87`                |

### 5.9 `events.ts` y registro de eventos propios

`KonnectereEvents` se amplía con module augmentation. Ver el ejemplo.

### Cuándo usarlo

- `defineModule`, `KonnectereModule`, `NavItem`: manifest de cada MFE (shell lo importa en build).
- `createFetchHttpClient`, `ProblemError`, `problemFromResponse`: cliente HTTP en shell y MFE.
- `hasPermission`, `isPermission`, `Session`, `SessionReader`: autorización en el front (los guards del BFF usan `hasPermission`).
- `createEventBus`, `KonnectereEvents`: comunicación shell-MFE.
- `parseRemoteRegistry`: registro de remotes en Module Federation.
- `NOTIFICATION_*`, `notificationPath`: cliente del centro de notificaciones.

### Ejemplo completo (`src/crm-module.ts`, compila contra `@konnectere/contracts`)

```ts
import {
  createEventBus,
  createFetchHttpClient,
  defineModule,
  hasPermission,
  isPermission,
  notificationPath,
  NOTIFICATION_ROUTES,
  NOTIFICATION_STREAM_EVENTS,
  parseRemoteRegistry,
  ProblemError,
  problemFromResponse,
  type KonnectereModule,
  type Permission,
  type Session,
} from '@konnectere/contracts';

declare module '@konnectere/contracts' {
  interface KonnectereEvents {
    'crm:contact.created': { id: string };
  }
}

// 1. Manifest de un MFE
export const crmModule: KonnectereModule = defineModule({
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
  routes: { private: [{ path: 'contacts' }] },
  permissions: ['crm:contacts.read', 'crm:contacts.write'],
});

// 2. Permisos
export function canEdit(session: Session | null): boolean {
  const granted: readonly Permission[] = session?.permissions ?? [];
  return hasPermission(granted, ['crm:contacts.write', 'crm:contacts.admin'], 'any');
}
export const validPerm: boolean = isPermission('crm:contacts.read');

// 3. Bus de eventos tipado
export function demoBus(): void {
  const bus = createEventBus();
  const off = bus.on('crm:contact.created', ({ id }) => console.warn('creado', id));
  bus.emit('crm:contact.created', { id: 'c-1' });
  off();
}

// 4. Cliente HTTP por módulo
export async function loadContact(id: string): Promise<unknown> {
  const http = createFetchHttpClient({ moduleId: 'crm', getCsrfToken: () => undefined });
  try {
    return await http.get(`/contacts/${encodeURIComponent(id)}`, { query: { expand: true } });
  } catch (error) {
    if (error instanceof ProblemError) return { status: error.status, detail: error.message };
    throw error;
  }
}

// 5. Registro de remotes (Module Federation)
export const remotes = parseRemoteRegistry([
  { id: 'crm', url: 'https://example.com/crm/remoteEntry.js', enabled: true },
]);

// 6. Problem details fuera del cliente
export async function describeFailure(response: Response): Promise<string> {
  const problem = await problemFromResponse(response);
  return `${problem.status} ${problem.title}`;
}

// 7. Notificaciones
export const notificationUrl = notificationPath(NOTIFICATION_ROUTES.read, 'n-1');
export const streamEvent: string = NOTIFICATION_STREAM_EVENTS.created;
```

Verificado: compila con TypeScript 7.0.2 (`strict`, `noUncheckedIndexedAccess`, `skipLibCheck: true`, que es lo que trae el preset base) contra una copia compilada de `contracts/src`.

---

## 6. `@konnectere/bff-kit`

Fuente: `packages/bff-kit/src/*.ts` (reexportado por `packages/bff-kit/src/index.ts:1-16`). Requiere los peers de NestJS indicados arriba. Usa `ioredis` (store `redis`) y `jose` (store `jwt`). Las pruebas `*.test.ts` y `testing.ts` no se publican (`tsconfig.build.json:5`).

### 6.1 Constantes (`constants.ts`)

| Nombre                 | Tipo / valor     | Descripción                                                                               | Fuente           |
| ---------------------- | ---------------- | ----------------------------------------------------------------------------------------- | ---------------- |
| `SESSION_COOKIE`       | `'knx_sid'`      | Cookie de sesión con el prefijo por defecto (`COOKIE_PREFIX=knx`).                        | `constants.ts:1` |
| `CSRF_COOKIE`          | `'knx_csrf'`     | Cookie CSRF (double submit) con el prefijo por defecto.                                   | `:2`             |
| `CSRF_HEADER`          | `'x-csrf-token'` | Cabecera CSRF (HTTP no distingue mayúsculas; es la misma que `CSRF_HEADER` de contracts). | `:3`             |
| `REQUEST_ID_HEADER`    | `'x-request-id'` | Exportada; el middleware usa el literal en minúsculas.                                    | `:4`             |
| `SESSION_KEY_PREFIX`   | `'knx:sess:'`    | Prefijo de claves en Redis. Por defecto de `keyPrefix`.                                   | `:5`             |
| `SESSION_OPTIONS`      | `Symbol`         | Token DI de las opciones del módulo.                                                      | `:6`             |
| `REDIS_CLIENT`         | `Symbol`         | Token DI del cliente Redis.                                                               | `:7`             |
| `SERVICE_AUTH_OPTIONS` | `Symbol`         | Token DI de las opciones de `ServiceAuthGuard`.                                           | `:8`             |

### 6.2 Tipos (`types.ts`)

| Nombre          | Tipo                         | Descripción                                                                                                                            | Fuente       |
| --------------- | ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | ------------ |
| `StoredTokens`  | interface                    | `accessToken`, `refreshToken?`, `idToken?`, `accessTokenExpiresAt` (epoch ms). Nunca se envían al browser.                             | `types.ts:4` |
| `StoredSession` | interface extiende `Session` | Añade `sid`, `tokens: StoredTokens`, `createdAt` (epoch ms). Formato que escribe `konnectere-auth-bff` en Redis bajo `knx:sess:<sid>`. | `:16`        |
| `RequestLike`   | interface                    | Subconjunto de request (`method`, `url?`, `headers`, `session?`, `requestId?`), compatible con Express y Fastify.                      | `:23`        |
| `ResponseLike`  | interface                    | `setHeader?` o `header?`.                                                                                                              | `:31`        |

### 6.3 Cookies (`cookies.ts`)

| Nombre                 | Tipo                                                         | Descripción                                                                                                 | Fuente         |
| ---------------------- | ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------- | -------------- |
| `parseCookies(header)` | `(string \| string[] \| undefined) => Record<string,string>` | Parser mínimo; la primera ocurrencia de cada nombre gana; `decodeURIComponent` con fallback al valor crudo. | `cookies.ts:2` |
| `headerValue(value)`   | `(string \| string[] \| undefined) => string \| undefined`   | Primer valor si es array.                                                                                   | `:21`          |

### 6.3bis Configuración de cookies (`cookie-config.ts`)

`cookieSettingsFromEnv(env)` (`COOKIE_PREFIX`, `COOKIE_SECURE`, `COOKIE_DOMAIN`), `cookieNames(settings)`,
`cookieNamesFromEnv(env)`, `sessionCookieName(env)`, `csrfCookieName(env)`, `sessionCookieOptions(settings, maxAge?)`,
`csrfCookieOptions(settings, maxAge?)`, `usesHostPrefix(settings)`, `parseCookiePrefix(raw)`, `DEFAULT_COOKIE_PREFIX` (`'knx'`), `COOKIE_PREFIX_PATTERN` y `HOST_COOKIE_PREFIX` (`'__Host-'`). Origen (`origin-check.ts`): `originPolicyFromEnv(env)`,
`checkRequestOrigin(headers, policy, ctx)`, `DEFAULT_ORIGIN_POLICY`.
Detalle, defaults y contrato entre repos en [cookies-y-csrf.md](cookies-y-csrf.md).

### 6.4 Almacén de sesión (`session.store.ts`, `jwt-session.store.ts`)

| Nombre                   | Tipo            | Descripción                                                                                                                                                                                                                                                  | Fuente                    |
| ------------------------ | --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------- |
| `RedisLike`              | interface       | `get(key)`. Lo mínimo para leer.                                                                                                                                                                                                                             | `session.store.ts:8`      |
| `RedisWritable`          | interface       | Extiende `RedisLike` con `set(key, value, 'EX', seconds)` y `del(...keys)`.                                                                                                                                                                                  | `:13`                     |
| `NewSession`             | tipo            | `Omit<StoredSession, 'sid' \| 'createdAt'> & { createdAt?: number }`.                                                                                                                                                                                        | `:19`                     |
| `SessionHandle`          | interface       | `sid` (valor de la cookie: id opaco en `redis`, JWE en `jwt`) y `session`.                                                                                                                                                                                   | `:25`                     |
| `SessionStore`           | clase abstracta | `get(sid, now?)`, `create(data)`, `touch(sid, session)`, `destroy(sid)`, `rotate(previousSid, data)`. Los BFFs de dominio sólo usan `get`.                                                                                                                   | `:35`                     |
| `isStoredSession(value)` | type guard      | Comprueba `sid`, `userId`, `expiresAt` (number), `permissions` y `roles` (arrays).                                                                                                                                                                           | `:48`                     |
| `RedisSessionStore`      | clase           | Estrategia `redis`: cookie opaca de 43 caracteres (32 bytes base64url), sesión JSON en Redis con TTL = `expiresAt - now`. `get` devuelve `null` si el sid no cumple `^[A-Za-z0-9_-]{16,128}$`, si el JSON no parsea o si no es `StoredSession`, o si expiró. | `:64`                     |
| `JwtSessionKey`          | interface       | `kid`, `secret` (32 bytes en base64 o base64url).                                                                                                                                                                                                            | `jwt-session.store.ts:15` |
| `JwtSessionOptions`      | interface       | `keys: readonly JwtSessionKey[]`, `activeKid?` (default: la primera clave), `maxBytes?` (default `DEFAULT_JWT_MAX_BYTES`).                                                                                                                                   | `:21`                     |
| `DEFAULT_JWT_MAX_BYTES`  | `3500`          | Límite de tamaño del JWE.                                                                                                                                                                                                                                    | `:29`                     |
| `SessionTooLargeError`   | clase           | Lanzada en `create`/`touch` si el JWE supera `maxBytes`.                                                                                                                                                                                                     | `:31`                     |
| `JwtSessionStore`        | clase           | Estrategia `jwt`: cookie = JWE `dir` + `A256GCM` con la sesión dentro, `kid` en cabecera. Sin revocación server-side (`destroy` es no-op). `get` devuelve `null` ante cualquier error de descifrado.                                                         | `:52`                     |

Ejemplo de `SessionTooLargeError` y de sellado JWT en el apartado de ejemplos.

### 6.5 Módulo y opciones (`session.module.ts`)

| Opción de `SessionModuleOptions` | Tipo                          | Default          | Descripción                                                                                           | Fuente                 |
| -------------------------------- | ----------------------------- | ---------------- | ----------------------------------------------------------------------------------------------------- | ---------------------- |
| `strategy`                       | `'redis' \| 'jwt'`            | `'redis'`        | Estrategia de sesión.                                                                                 | `session.module.ts:22` |
| `redisUrl`                       | string                        | —                | URL de Redis (estrategia `redis`). Se ignora si se pasa `redis`.                                      | `:24`                  |
| `redis`                          | `RedisLike`                   | —                | Cliente ya creado (tests o configuración avanzada).                                                   | `:27`                  |
| `keyPrefix`                      | string                        | `'knx:sess:'`    | Prefijo de claves; debe coincidir con `konnectere-auth-bff`.                                          | `:29`                  |
| `jwt`                            | `JwtSessionOptions`           | —                | Obligatorio con `strategy: 'jwt'`.                                                                    | `:31`                  |
| `cookies`                        | `CookieSettings`              | `knx`, Secure    | Prefijo, `Secure` y `Domain` de las cookies (nombres de `SessionGuard`, `CsrfGuard` y `ProxyModule`). | `session.module.ts`    |
| `origins`                        | `OriginPolicy`                | propio host      | `allowedOrigins` (`ALLOWED_ORIGINS` o `APP_BASE_URL`) y `allowSameSite` (`CSRF_ALLOW_SAME_SITE`).     | `session.module.ts`    |
| `cookieName`                     | string                        | `'<prefix>_sid'` | Nombre de la cookie de sesión; gana sobre `cookies`.                                                  | `:33`                  |
| `slidingTouch`                   | boolean                       | `false`          | Si `true`, `SessionGuard` llama a `store.touch` en cada request autenticado.                          | `:38`                  |
| `serviceKeys`                    | `ReadonlyMap<string, string>` | `new Map()`      | Mapa `id -> sha256 hex` para `ServiceAuthGuard`.                                                      | `:40`                  |

| Nombre                                     | Tipo                             | Descripción                                                                                                                                                                                                                                                                                                                                                          | Fuente                 |
| ------------------------------------------ | -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| `SessionStrategy`                          | `'redis' \| 'jwt'`               | Tipo de la estrategia.                                                                                                                                                                                                                                                                                                                                               | `session.module.ts:19` |
| `sessionOptionsFromEnv(env = process.env)` | `(env?) => SessionModuleOptions` | Lee `SESSION_STRATEGY` (default `redis`), `REDIS_URL` (obligatoria con `redis`), `SESSION_JWT_KEYS` (`kid:base64[,kid:base64]`), `SESSION_JWT_ACTIVE_KID`, `SESSION_JWT_MAX_BYTES`. `SERVICE_API_KEYS` (`id:sha256hex[,...]`) se mapea a `serviceKeys` y `COOKIE_*` a `cookies`. Lanza ante valores inválidos (incluido `SESSION_JWT_MAX_BYTES` no entero positivo). | `:48-77`               |
| `SessionModule`                            | clase `@Global()`                | `static forRoot(options)`: estrategia `redis` crea un cliente `ioredis` (`lazyConnect: false`) si no se pasa `redis`; estrategia `jwt` usa `JwtSessionStore`. Exporta `SessionStore`, los guards y `SESSION_OPTIONS`. En `onApplicationShutdown` cierra Redis si es instancia de `ioredis`.                                                                          | `:96-136`              |

### 6.6 Guards, decoradores y filtros

| Nombre                              | Tipo                              | Descripción                                                                                                                                                                                                                                                                                                                                                                                          | Fuente                            |
| ----------------------------------- | --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- |
| `IS_PUBLIC`                         | `'konnectere:public'`             | Clave de metadata para `@Public()`.                                                                                                                                                                                                                                                                                                                                                                  | `session.guard.ts:16`             |
| `Public()`                          | decorador                         | Marca handler o clase como pública: `SessionGuard` la deja pasar.                                                                                                                                                                                                                                                                                                                                    | `:18`                             |
| `SessionGuard`                      | `CanActivate`                     | Lee la cookie `cookieName` (default `<cookies.prefix>_sid`, `knx_sid`), llama a `store.get`, pone `request.session`. Si `slidingTouch`, llama a `store.touch`. Respeta `@Public()`.                                                                                                                                                                                                                  | `:22`                             |
| `CsrfGuard`                         | `CanActivate`                     | Double submit: en `POST`, `PUT`, `PATCH`, `DELETE` valida el origen (`Origin` del host o de `origins`, `Sec-Fetch-Site`; ver [cookies-y-csrf.md](cookies-y-csrf.md)) y exige la cookie CSRF (`__Host-<prefix>_csrf` con `Secure` y sin dominio, si no `<prefix>_csrf`) igual a la cabecera `x-csrf-token` (comparación en tiempo constante). No consulta `@Public()` a propósito (ver limitación 5). | `csrf.guard.ts:22`                |
| `PERMISSIONS_KEY`                   | `'konnectere:permissions'`        | Clave de metadata de `@RequirePermissions`.                                                                                                                                                                                                                                                                                                                                                          | `permissions.guard.ts:17`         |
| `RequirePermissions(...args)`       | decorador                         | `@RequirePermissions('crm:contacts.read')` o `@RequirePermissions('a', 'b', { mode: 'all' })`. Modo por defecto `'any'`.                                                                                                                                                                                                                                                                             | `:39`                             |
| `PermissionsGuard`                  | `CanActivate`                     | Requiere `request.session` (si no, 401) y evalúa con `hasPermission`. Debe ir después de `SessionGuard`.                                                                                                                                                                                                                                                                                             | `:51`                             |
| `CurrentSession()`                  | param decorator                   | Inyecta `request.session` (`StoredSession`). Lanza 401 si no existe. Ver `extractSession` en `current-session.decorator.ts:4`.                                                                                                                                                                                                                                                                       | `current-session.decorator.ts:11` |
| `ProblemDetailsFilter`              | `ExceptionFilter` (`@Catch()`)    | Convierte cualquier excepción en `application/problem+json` con `type: 'about:blank'`, `instance: request.url`, `title` de `titleFor(status)`, `detail`, `requestId` si existe. Errores 5xx se loguean con el stack; la respuesta no incluye detalles internos. Se registra con `new ProblemDetailsFilter(app.get(HttpAdapterHost))`.                                                                | `problem-details.filter.ts:15`    |
| `PROBLEM_JSON`                      | `'application/problem+json'`      | Content-Type.                                                                                                                                                                                                                                                                                                                                                                                        | `problem.ts:3`                    |
| `titleFor(status)`                  | `(status: number) => string`      | Títulos en español para 400, 401, 403, 404, 409, 422, 429, 500; genéricos para el resto.                                                                                                                                                                                                                                                                                                             | `problem.ts:16`                   |
| `RequestIdMiddleware`               | `NestMiddleware`                  | Propaga `X-Request-Id` válido (`^[A-Za-z0-9._-]{8,128}$`) o genera un UUID; lo deja en `request.requestId` y en la respuesta.                                                                                                                                                                                                                                                                        | `request-id.middleware.ts:10`     |
| `SERVICE_VERSION_HEADER`            | `'X-Service-Version'`             | Cabecera de versión.                                                                                                                                                                                                                                                                                                                                                                                 | `service-version.middleware.ts:4` |
| `readPackageVersion(packageJson)`   | `(string \| URL) => string`       | Lee `version` del `package.json`; devuelve `'unknown'` si falla. Usa `readFileSync` (síncrono).                                                                                                                                                                                                                                                                                                      | `:7`                              |
| `serviceVersionMiddleware(version)` | `(version: string) => middleware` | Añade `X-Service-Version` a cada respuesta. Es una función, no una clase: se pasa a `consumer.apply(...)`.                                                                                                                                                                                                                                                                                           | `:24`                             |

### 6.7 Autenticación M2M (`service-auth.guard.ts`)

| Nombre                     | Tipo                                                  | Descripción                                                                                                                                   | Fuente                     |
| -------------------------- | ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- |
| `SERVICE_API_KEY_HEADER`   | `'x-api-key'`                                         | Cabecera de la API key.                                                                                                                       | `service-auth.guard.ts:13` |
| `ServiceIdentity`          | interface                                             | `{ id: string }`.                                                                                                                             | `:15`                      |
| `ServiceAuthOptions`       | interface                                             | `keys: ReadonlyMap<string, string>` (`id -> sha256 hex`).                                                                                     | `:20`                      |
| `ServiceRequestLike`       | interface                                             | Extiende `RequestLike` con `service?`.                                                                                                        | `:25`                      |
| `parseServiceApiKeys(raw)` | `(string \| undefined) => ReadonlyMap<string,string>` | Parsea `id:sha256hex[,id:sha256hex]`; valida que el hash sea hex de 64 caracteres; pasa a minúsculas. Cadena vacía o `undefined`: mapa vacío. | `:35`                      |
| `ServiceAuthGuard`         | `CanActivate`                                         | Valida `X-Api-Key` comparando el SHA-256 con todas las entradas (sin cortocircuito). Deja `request.service = { id }`.                         | `:57`                      |
| `CurrentService()`         | param decorator                                       | Inyecta `ServiceIdentity`.                                                                                                                    | `:78`                      |

### Cuándo usarlo

- En cada BFF: `SessionModule.forRoot(...)`, `SessionGuard`, `PermissionsGuard` con `@RequirePermissions`, `ProblemDetailsFilter`, `RequestIdMiddleware`.
- `CsrfGuard`: en rutas que aceptan mutaciones desde el browser (no en rutas M2M).
- `@ServiceToService()` + `@Public()`: en endpoints llamados por otro servicio con `X-Api-Key` (aplica `ServiceAuthGuard` y exime del CSRF; ver limitación 5).
- `JwtSessionStore` / `SESSION_STRATEGY=jwt`: cuando no se quiere Redis (la sesión vive en la cookie; sin revocación server-side).

### Ejemplo completo (`src/contacts.module.ts`, compila contra `@konnectere/bff-kit`)

```ts
import {
  Controller,
  Get,
  Module,
  Post,
  UseGuards,
  type INestApplication,
  type MiddlewareConsumer,
  type NestModule,
} from '@nestjs/common';
import { APP_GUARD, HttpAdapterHost } from '@nestjs/core';
import {
  CsrfGuard,
  CurrentService,
  CurrentSession,
  type ServiceIdentity,
  ProblemDetailsFilter,
  PermissionsGuard,
  Public,
  RequestIdMiddleware,
  RequirePermissions,
  ServiceAuthGuard,
  SessionGuard,
  SessionModule,
  serviceVersionMiddleware,
  readPackageVersion,
  parseServiceApiKeys,
  sessionOptionsFromEnv,
  type StoredSession,
} from '@konnectere/bff-kit';

const sessionOptions = {
  ...sessionOptionsFromEnv(),
  serviceKeys: parseServiceApiKeys(process.env.SERVICE_API_KEYS),
};

@Controller('contacts')
class ContactsController {
  @Get('me')
  @RequirePermissions('crm:contacts.read')
  me(@CurrentSession() session: StoredSession): { userId: string; permissions: string[] } {
    return { userId: session.userId, permissions: session.permissions };
  }

  @Post()
  @RequirePermissions('crm:contacts.write', { mode: 'all' })
  create(@CurrentSession() session: StoredSession): { ok: true; by: string } {
    return { ok: true, by: session.userId };
  }

  @Get('health')
  @Public()
  health(): { status: 'ok' } {
    return { status: 'ok' };
  }
}

@Controller('internal')
class InternalController {
  @Get('sync')
  @Public() // SessionGuard es global: las rutas M2M lo saltan y ServiceAuthGuard hace la autenticación
  @UseGuards(ServiceAuthGuard)
  sync(@CurrentService() service: ServiceIdentity): { caller: string } {
    return { caller: service.id };
  }
}

@Module({
  imports: [SessionModule.forRoot(sessionOptions)],
  controllers: [ContactsController, InternalController],
  providers: [
    { provide: APP_GUARD, useClass: SessionGuard },
    { provide: APP_GUARD, useClass: CsrfGuard },
    { provide: APP_GUARD, useClass: PermissionsGuard },
  ],
})
export class ContactsModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    const version = readPackageVersion(new URL('../package.json', import.meta.url));
    consumer.apply(RequestIdMiddleware, serviceVersionMiddleware(version)).forRoutes('*');
  }
}

export function bootstrapFilters(app: INestApplication): void {
  app.useGlobalFilters(new ProblemDetailsFilter(app.get(HttpAdapterHost)));
}
```

Notas del ejemplo: `SessionGuard` y `CsrfGuard` son globales (`APP_GUARD`), así que cualquier ruta nueva queda protegida por defecto; `@Public()` es la excepción explícita. `CsrfGuard` exime una ruta solo si está marcada con `@ServiceToService()` y la request trae `X-Api-Key` sin cookie de sesión; en cualquier otra ruta un `POST` con `X-Api-Key` y sin token CSRF recibe 403 (ver limitación 5).

Sellado y lectura con la estrategia `jwt` (compila contra `@konnectere/bff-kit`; la clave `'A'.repeat(43)` es un ejemplo de 32 bytes en base64url, no usar en ningún entorno):

```ts
import {
  JwtSessionStore,
  SessionTooLargeError,
  sessionOptionsFromEnv,
  type NewSession,
} from '@konnectere/bff-kit';

export async function sealSession(data: NewSession): Promise<string> {
  const store = new JwtSessionStore(
    sessionOptionsFromEnv({ SESSION_STRATEGY: 'jwt', SESSION_JWT_KEYS: `k1:${'A'.repeat(43)}` }),
  );
  try {
    const handle = await store.create(data);
    return handle.sid;
  } catch (error) {
    if (error instanceof SessionTooLargeError) return 'too-large';
    throw error;
  }
}
```

Verificado: el ejemplo de Nest y el de JWT compilan con TypeScript 7.0.2 (`experimentalDecorators`, `emitDecoratorMetadata`, `useDefineForClassFields: false`, `skipLibCheck: true`) sobre copias compiladas de `contracts` y `bff-kit`. Comprobado en ejecución (Node, sin HTTP): `SessionModule`/`sessionOptionsFromEnv` lanzan los errores de la tabla de troubleshooting; `JwtSessionStore` hace roundtrip `create`→`get`; `RedisSessionStore` con un cliente falso hace `create`→`get` con clave `knx:sess:` y sid de 43 caracteres; `ServiceAuthGuard` y `parseServiceApiKeys` se comportan como se describe en la tabla. No se levantó un servidor HTTP (no está instalado el adaptador de Express/Fastify en el entorno de verificación).

### 6.8 OpenTelemetry (`telemetry/`)

`TelemetryModule.forRoot({ serviceName })`, `startTelemetry`, `activeTraceContext`, `traceLogFields` y la entrada
`@konnectere/bff-kit/telemetry/register` (para `node --import`). Apagado salvo `OTEL_ENABLED=true`; bff-kit no depende de
OpenTelemetry. Detalle completo en [observabilidad.md](observabilidad.md).

---

## 7. Auditoría (`@konnectere/contracts` y `@konnectere/bff-kit`)

Todo es opcional y se activa por configuración. La guía completa (flujo, esquema SQL, paso a paso, guardian) está en [`docs/guia/guia-implementacion.md`](../guia/guia-implementacion.md#auditoría-eventos-datos-y-logs).

### 7.1 `@konnectere/contracts`: `audit.ts` y `audit-codes.ts`

| Export                                                                                                                                                                                           | Descripción                                                                                                                                                                                                                                                                                                                        |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AuditSource`                                                                                                                                                                                    | `'konnectere' \| 'guardian' \| <id de servicio>`                                                                                                                                                                                                                                                                                   |
| `AuditSourceStatus`, `AuditSourceInfo`, `AUDIT_SOURCE_STATUSES`                                                                                                                                  | Fuente de auditoría: `id`, `kind` (`internal \| external`), `status` (`up \| down \| disabled`), `lastSeenAt?` y `capabilities` (array de `events \| data \| verify`, exacto: solo lo que la fuente ofrece; los BFF que solo relayan datos declaran `['data','verify']`). `AUDIT_SOURCE_CAPABILITIES`                              |
| `AuditCode`, `AUDIT_CODE_PATTERN`, `AuditOutcome`, `AuditLocale`                                                                                                                                 | Código (`^[A-Z][A-Z0-9_]{0,63}$`), resultado (`success \| failure \| denied`) e idiomas (`es`, `en`)                                                                                                                                                                                                                               |
| `AuditEventInput`, `AuditEvent`                                                                                                                                                                  | Evento emitido por un BFF (con `eventId` para idempotencia) y evento persistido con hash encadenado                                                                                                                                                                                                                                |
| `DataChange`, `DataOperation`, `DataChangePage`                                                                                                                                                  | Fila de `data_audit_log` (incluye `origin` = `knx.source`) y página con `nextBefore`                                                                                                                                                                                                                                               |
| `FieldDiff`, `RecordHistory`, `RecordVersion`, `diffFields(change)`                                                                                                                              | Diff campo a campo (`kind`: `added \| removed \| changed \| redacted`; `before`/`after` opcionales: `redacted` nunca los lleva, `added` no lleva `before`, `removed` no lleva `after`, un `null` presente es un valor real) e historial interno de un registro. `FIELD_DIFF_KINDS`                                                 |
| `AuditEventItem`, `DataChangeItem`, `AuditEventDetail`, `RecordHistoryResponse`, `RecordComparison`, `AuditTrace`, `VerifyItem`, `VerifyScope`, `AuditConfig`, `CursorPage`, `DataOperationName` | Contrato HTTP de admin-bff para la UI (`/api/admin/v1/audit/*`): lo que ve la pantalla, con `operation` `insert \| update \| delete`, `version` resultante y textos ya resueltos. `RecordHistoryResponse` es la historia pública (`record`, `summary`, `items`); `RecordHistory` sigue siendo la interna de `/internal/data-audit` |
| `VerifyResult`, `VerifyFailure`, `VERIFY_FAILURES`                                                                                                                                               | Resultado de la verificación; fallas `ROW_HASH_MISMATCH`, `PREV_HASH_MISMATCH`, `SIGNATURE_MISMATCH`, `SIGNATURE_CHAIN_BROKEN`, `VERSION_GAP`, `LIVE_ROW_MISMATCH`, `LIVE_ROW_UNLOGGED`, `ANCHOR_MISMATCH`                                                                                                                         |
| `AUDIT_CODES`, `defineAuditCodes`, `resolveAuditCode(code, locale, detail)`                                                                                                                      | Catálogo base con textos es/en, alta de códigos propios y resolución localizada (un código desconocido no falla)                                                                                                                                                                                                                   |

### 7.2 `@konnectere/bff-kit`: módulo `DataAuditModule`

| Export                                                                                                                | Firma                                                                                                                                                | Descripción                                                                                                                                                             |
| --------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DataAuditModule.forRoot`                                                                                             | `({ config?, client?, clientToken?, imports?, endpoints? }) => DynamicModule`                                                                        | Global. Apagado no registra interceptor, relay ni endpoints                                                                                                             |
| `dataAuditConfigFromEnv`                                                                                              | `(env?) => DataAuditConfig`                                                                                                                          | Lee las variables `DATA_AUDIT_*` y `AUDIT_*`; defaults seguros y avisos en `warnings`                                                                                   |
| `auditPrisma`                                                                                                         | `<C extends AuditablePrisma>(prisma: C) => C`                                                                                                        | Extensión de Prisma: escrituras y `$transaction` (interactivo y por lote) con el contexto ambiente                                                                      |
| `withAuditContext`                                                                                                    | `(client, ctx: AuditContext, fn: (tx) => Promise<T>) => Promise<T>`                                                                                  | Transacción con los `set_config` `knx.*`, para jobs y M2M                                                                                                               |
| `applyAuditContext`, `runWithAuditContext`, `currentAuditContext`, `currentAuditTransaction`, `runInAuditTransaction` | primitivas del contexto ambiente                                                                                                                     | `AuditContext = { actor, reason?, traceId?, ip?, userAgent?, source? }`                                                                                                 |
| `DataAuditInterceptor`                                                                                                | `NestInterceptor`                                                                                                                                    | En POST/PUT/PATCH/DELETE deja el contexto: actor (`user:`/`service:`), `X-Change-Reason` o `reason`, `X-Request-Id`, IP enmascarada, user-agent resumido                |
| `DataAuditService`                                                                                                    | `run(fn, override?)`, `list(filters)`, `history(table, id)`, `verify({table?, recordId?, fromSeq?})`, `anchor()`, `changesAfter(cursor, limit, tx?)` | Consultas y verificación sobre `data_audit_log`                                                                                                                         |
| `DataAuditController`                                                                                                 | `GET /internal/data-audit`, `GET .../records/:table/:id/history`, `POST .../verify`                                                                  | M2M (`@Public()` + `@ServiceToService()`, funciona con `CsrfGuard` global); filtros `table`, `recordId`, `actor`, `traceId`, `from`, `to`, `before`, `limit` (máx. 500) |
| `DataAuditRelay`                                                                                                      | `relayOnce() => { sent, cursor: { txId, seq }, locked }`                                                                                             | Empuja cambios a `DATA_AUDIT_RELAY_URL` con cursor persistido y lock; idempotente por `source + seq`                                                                    |
| `OutboxAuditEventSink`, `AuditEventDispatcher`                                                                        | `emit(draft)`, `dispatchOnce() => { sent, failed }`                                                                                                  | Outbox transaccional (`audit_event_outbox`), `FOR UPDATE SKIP LOCKED`, backoff exponencial y `dead`                                                                     |
| `AUDIT_EVENT_SINK`, `AuditEventSink`, `NoopAuditEventSink`                                                            | token e interfaz `emit(draft)`                                                                                                                       | `PermissionsGuard` lo recibe (opcional) y emite `PERMISSION_DENIED`                                                                                                     |
| `buildAuditMigrationSql`, `PRISMA_AUDIT_FIELDS`, `hasAuditBase`                                                       | `({ tables, redactions?, includeBase? }) => string`                                                                                                  | Generador de la migración SQL                                                                                                                                           |
| `maskIp`, `summarizeUserAgent`, `cleanText`                                                                           | utilidades                                                                                                                                           | IPv4 `a.b.c.x`, `Navegador / Sistema`                                                                                                                                   |

Contexto de auditoría y `X-Change-Reason`: el header acepta ASCII, percent-encoding (`encodeURIComponent('Corrección de año')`) y la forma RFC 8187 `UTF-8''Correcci%C3%B3n%20de%20a%C3%B1o`; el interceptor lo decodifica (`decodeReasonHeader`). Un valor no decodificable (un `%` suelto) se deja tal cual; el campo `reason` del cuerpo no se codifica. Máximo 200 caracteres tras decodificar.

**Trampa: las `PrismaPromise` son perezosas.** Una consulta de Prisma no se ejecuta hasta que alguien la espera (`then`/`await`). `runWithAuditContext(ctx, () => prisma.contact.update(...))` y `withAuditContext(prisma, ctx, (tx) => tx.contact.update(...))` devuelven la promesa sin esperarla: la función retorna, el contexto ambiente (o la transacción con los `set_config`) se cierra y la escritura corre después, fuera de contexto (actor `system:<app>`) o ni siquiera dentro de la transacción. Siempre `async () => await prisma.x...` (y `async (tx) => await tx.x...`).

Binario `knx-audit` (`pnpm exec knx-audit migration --tables a,b [--pk t=c1+c2] [--volatile t=c] [--redact t.c] [--dir prisma/migrations] [--name data_audit] [--base|--no-base] [--stdout]` y `knx-audit fields`).

---

## Limitaciones conocidas

Ordenadas por impacto.

1. **`createEventBus().on` con desestructuración (resuelto).** El unsubscribe devuelto ya no usa `this`; `on`, `off` y `emit` funcionan desestructurados.
2. **`SESSION_JWT_MAX_BYTES` no numérico (resuelto).** `sessionOptionsFromEnv` exige un entero positivo y lanza al arrancar; `JwtSessionStore` también rechaza un `maxBytes` no entero positivo.
3. **Hash malformado en `serviceKeys` (resuelto).** `ServiceAuthGuard` ignora (no coincide) un hash que no sea SHA-256 hex de 64 caracteres y responde 401 en vez de 500. `parseServiceApiKeys` sigue validando el formato al arrancar.
4. **`SERVICE_API_KEYS` (resuelto).** `sessionOptionsFromEnv` la lee con `parseServiceApiKeys` y la devuelve como `serviceKeys` (redis y jwt).
5. **`CsrfGuard` no respeta `@Public()` (decisión de seguridad, no es un bug) y tiene una excepción explícita para M2M.** CSRF abusa de credenciales ambientales (cookies) y es independiente de si la ruta exige sesión: una ruta pública mutante (login, forgot) sigue expuesta a login-CSRF, y una con sesión opcional también. Si `@Public()` lo desactivara, marcar una ruta como pública quitaría la defensa por accidente. Para las rutas que no pueden aportar el token (M2M con `X-Api-Key`) existe `@ServiceToService()` (clase o handler): aplica `ServiceAuthGuard` y marca la ruta con la metadata `SERVICE_TO_SERVICE_KEY`; `CsrfGuard` (global, con `Reflector`) la exime únicamente cuando la request trae `X-Api-Key` y **no** trae la cookie de sesión `knx_sid`. Con cookie de sesión el CSRF se exige igual (un navegador autenticado no puede usar una ruta M2M para saltarse la defensa); sin la marca, `X-Api-Key` no exime de nada. Los guards globales corren antes que los de la ruta, así que la exención no depende de `request.service`: la clave la valida `ServiceAuthGuard`, que la propia marca aplica. Los webhooks de terceros sin `X-Api-Key` siguen sin poder usar `CsrfGuard` global: controlador aparte o `UseGuards` por ruta. `DataAuditController` ya usa `@Public() @ServiceToService()`.
6. **`SessionGuard` global bloquea las rutas M2M** salvo que tengan `@Public()`: sin cookie devuelve 401 `Sesión requerida`. El ejemplo de `sync` lo resuelve con `@Public()` + `@ServiceToService()` (o `@UseGuards(ServiceAuthGuard)` si el BFF no registra `CsrfGuard` global).
7. **`outDir` en `nest.json` se resuelve respecto al archivo que lo define**. `tsc --showConfig` con `extends` muestra `./node_modules/@konnectere/tsconfig/dist`. Los consumidores deben fijar su propio `outDir` (el ejemplo lo hace). Verificado.
8. **`react-app.json` exige `vite/client`** en `types`. No verificado con `vite` instalado: en el entorno de prueba la resolución se hizo por accidente desde otro `node_modules`.
9. **Tipos de `contracts` importan `react-router`** (`module.ts:1`) y su d.ts requiere `@types/react` si el consumidor no tiene `skipLibCheck`. Verificado: sin `skipLibCheck`, TypeScript emite `TS7016` sobre `react`. Con el preset base (`skipLibCheck: true`) no aparece.
10. **`NOTIFICATION_HEARTBEAT_MS` no se usa** en ningún código del paquete (`notifications.ts:84`); es sólo una constante de contrato con el servidor.
11. **Alias `@konnectere/*` dentro de los paquetes**: el código de `bff-kit` importa `@josepanz/konnectere-contracts` (`packages/bff-kit/src/permissions.guard.ts:14`, `problem-details.filter.ts:9`, `types.ts:1`), y `packages/contracts/tsconfig.json:2` extiende `@josepanz/konnectere-tsconfig/base.json`. Fuera de los comentarios de `contracts/src/events.ts:6` (augmentation de ejemplo) y del README de eslint-config, ningún archivo de los paquetes usa `@konnectere/*`. Por eso no hay `paths` en ningún tsconfig de los paquetes: el alias se resuelve sólo por `node_modules` del consumidor. Consecuencia: `@konnectere/bff-kit` depende de `@josepanz/konnectere-contracts`; si el consumidor usa también `@konnectere/contracts`, debe instalar la misma versión para evitar dos copias de tipos (pnpm las deduplica si la versión coincide). No verificado con un registro real.
12. **Type-aware rules de ESLint no están activas**: `tseslint.configs.strict` se usa sin `parserOptions.project` (`base.js:10`). Reglas como `no-floating-promises` no se aplican.
13. **`sessionOptionsFromEnv` cubre la estrategia, Redis/JWT, `serviceKeys`, `cookies` y `origins`.** Otras opciones (`slidingTouch`, `cookieName`, `keyPrefix`) hay que añadirlas a mano.
14. **Respuestas 2xx no JSON (resuelto).** `createFetchHttpClient` lanza `ProblemError` (status 502, título `Respuesta no válida`) en vez de `SyntaxError`.
15. **Sin tests de integración HTTP** en el entorno de verificación: los guards se probaron con contexto simulado y los servicios con Redis falso.
