# Implementación de los paquetes compartidos, paso a paso

Guía para usar `@josepanz/konnectere-*` en un proyecto nuevo (shell, MFE o BFF) importándolos como `@konnectere/*`. Los nombres de cada export, opciones y valores por defecto están en [referencia-paquetes.md](./referencia-paquetes.md). Los errores habituales están en [troubleshooting-paquetes.md](./troubleshooting-paquetes.md).

Convenciones usadas aquí:

- Las versiones de ejemplo son `^1.7.0`, la versión actual de los seis paquetes (`version` en cada `package.json`).
- Sólo se muestran nombres de variables de entorno, nunca valores de token ni de claves.
- Los comandos usan pnpm. El repo de la plataforma fija `pnpm@12.29.0` en `packageManager` y exige Node `>=24` (`package.json` raíz, `engines`; `.nvmrc`).

---

## Paso 1. Registro de paquetes (`.npmrc`)

Los paquetes están en GitHub Packages bajo el scope del owner, porque GitHub exige que el scope coincida con el owner. El `.npmrc` del repo de la plataforma tiene una única línea con el scope y el registry (`.npmrc` raíz). Copiarla al proyecto consumidor, sustituyendo el valor por el registry indicado en ese archivo:

```ini
# .npmrc del proyecto consumidor
@josepanz:registry=<URL del registry de GitHub Packages, copiar de .npmrc del repo de la plataforma>
```

No poner el token en este archivo. El README del repo indica que pnpm no interpola `${NODE_AUTH_TOKEN}` en el `.npmrc` de proyecto.

## Paso 2. Credencial (sólo nombres de variables)

| Contexto       | Variable                                                                                                                               | Dónde se define                                                                                                                             | Fuente                                                                          |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| Local          | variable de auth de npm para el registry (`npm_config_` seguido del host y `:_authToken`; el nombre exacto está en el README del repo) | Variable de entorno de la sesión de shell, no un archivo                                                                                    | `README.md` sección "Consumir los paquetes"                                     |
| GitHub Actions | `NODE_AUTH_TOKEN`                                                                                                                      | `secrets` del repo; según el caso `PACKAGES_TOKEN` (PAT con `read:packages`) o `GITHUB_TOKEN` si el repo consumidor tiene acceso al paquete | `.github/workflows/release.yml:41`, `.github/workflows/gitlab-ci-verify.yml:68` |
| GitLab CI      | `NODE_AUTH_TOKEN`                                                                                                                      | Variable de CI; el job la escribe como `_authToken` en `$HOME/.npmrc`                                                                       | `.gitlab-ci.yml:55`                                                             |

Comprobar que la variable está definida sin mostrar su valor:

```bash
test -n "$NODE_AUTH_TOKEN" && echo "NODE_AUTH_TOKEN definida" || echo "NODE_AUTH_TOKEN ausente"
```

Ninguna de estas variables tiene valor de ejemplo en este documento. Si la instalación responde 401 o 403, ver troubleshooting.

## Paso 3. Instalar con alias `@konnectere/*`

Patrón de alias (pnpm `npm:` alias): la clave es el nombre que usa el código, el valor es el paquete publicado con su rango. Ejemplo real de otros repos del ecosistema:

```json
"@konnectere/eslint-config": "npm:@josepanz/konnectere-eslint-config@^1.5.0"
```

Instalación de las configuraciones de desarrollo:

```bash
pnpm add -D \
  @konnectere/eslint-config@npm:@josepanz/konnectere-eslint-config@^1.7.0 \
  @konnectere/tsconfig@npm:@josepanz/konnectere-tsconfig@^1.7.0 \
  @konnectere/prettier-config@npm:@josepanz/konnectere-prettier-config@^1.7.0 \
  @konnectere/commitlint-config@npm:@josepanz/konnectere-commitlint-config@^1.7.0 \
  eslint@^10.0.0
```

Librería de contrato (shell y MFE):

```bash
pnpm add @konnectere/contracts@npm:@josepanz/konnectere-contracts@^1.7.0 react-router@^8.5.0
```

Kit de BFF (NestJS). Los peers de NestJS, `reflect-metadata` y `rxjs` son obligatorios porque el paquete los declara como `peerDependencies`:

```bash
pnpm add @konnectere/bff-kit@npm:@josepanz/konnectere-bff-kit@^1.7.0 \
  @nestjs/common@^12.6.0 @nestjs/core@^12.6.0 reflect-metadata@^0.2.2 rxjs@^7.8.0
```

Entrada equivalente en `package.json`:

```json
{
  "devDependencies": {
    "@konnectere/commitlint-config": "npm:@josepanz/konnectere-commitlint-config@^1.7.0",
    "@konnectere/eslint-config": "npm:@josepanz/konnectere-eslint-config@^1.7.0",
    "@konnectere/prettier-config": "npm:@josepanz/konnectere-prettier-config@^1.7.0",
    "@konnectere/tsconfig": "npm:@josepanz/konnectere-tsconfig@^1.7.0",
    "eslint": "^10.0.0"
  },
  "dependencies": {
    "@konnectere/contracts": "npm:@josepanz/konnectere-contracts@^1.7.0",
    "react-router": "^8.5.0"
  }
}
```

Para un BFF, añadir `"@konnectere/bff-kit": "npm:@josepanz/konnectere-bff-kit@^1.7.0"` y los peers de NestJS a `dependencies`. Para un MFE o shell no hace falta `bff-kit`. Si se usa `@konnectere/contracts` y `@konnectere/bff-kit`, instalar la misma versión de `contracts` en ambos: `bff-kit` depende de `@josepanz/konnectere-contracts` y los tipos sólo se deduplican si la versión coincide.

Nota de verificación: la sintaxis `alias@npm:paquete@rango` es la de pnpm. No se ejecutó `pnpm add` contra GitHub Packages en este entorno (requiere token): no verificado; sí se verificó que `extends` y `import` por el alias resuelven en un proyecto de prueba con copias de los paquetes.

## Paso 4. Alias en `tsconfig` (`paths`): no hace falta

Los paquetes no usan `paths` ni necesitan que el consumidor lo defina. El alias `@konnectere/*` se resuelve por `node_modules` del consumidor. Los `tsconfig.json` de los propios paquetes sólo extienden `@josepanz/konnectere-tsconfig/base.json` (`packages/contracts/tsconfig.json:2`), y el código de `bff-kit` importa `@josepanz/konnectere-contracts`.

Por eso el `tsconfig.json` del consumidor no lleva `paths` para `@konnectere/*`. Añadirlo sólo si el proyecto necesita apuntar a fuentes locales (no es un caso del ecosistema).

## Paso 5. Extender cada preset

### 5.1 ESLint (`eslint.config.js`, ESM)

El proyecto debe tener `"type": "module"` en `package.json` (o usar `eslint.config.mjs`).

BFF NestJS:

```js
// eslint.config.js
import { nest } from '@konnectere/eslint-config';

export default [...nest, { ignores: ['dist', 'coverage'] }];
```

MFE o shell React (Vite):

```js
// eslint.config.js
import { react } from '@konnectere/eslint-config';

export default [...react, { ignores: ['dist', 'coverage'] }];
```

Librería TS sin framework:

```js
// eslint.config.js
import { base } from '@konnectere/eslint-config';

export default [...base, { ignores: ['dist', 'coverage'] }];
```

Cada preset es un array de flat config; se extiende con más objetos al final de la lista. Para reglas propias, añadir un objeto con `rules` después del preset. No hace falta `parserOptions.project`: los presets no usan reglas con type-checking.

Script sugerido en `package.json` (`pnpm exec` ejecuta el binario local):

```json
{ "scripts": { "lint": "eslint ." } }
```

Ejecutar con `pnpm lint` (o `pnpm exec eslint .`).

### 5.2 tsconfig (`tsconfig.json`)

BFF NestJS:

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

`"outDir": "dist"` es necesario: el `outDir` que trae `nest.json` se resuelve relativo al archivo del preset dentro de `node_modules` (ver limitaciones en la referencia). `"types": ["node"]` requiere `@types/node` en el proyecto (no verificado en este entorno).

MFE o shell (Vite, sólo chequeo de tipos):

```json
{
  "extends": "@konnectere/tsconfig/react-app.json",
  "compilerOptions": { "types": ["vite/client"] },
  "include": ["src", "vite.config.ts"]
}
```

`react-app.json` ya fija `"types": ["vite/client"]`; el proyecto debe tener `vite` instalado.

Librería React que publica tipos (emite sólo declaraciones):

```json
{
  "extends": "@konnectere/tsconfig/react-lib.json",
  "compilerOptions": {
    "rootDir": "src",
    "declarationDir": "dist"
  },
  "include": ["src"],
  "exclude": ["src/**/*.test.ts"]
}
```

`react-lib.json` pone `emitDeclarationOnly: true`. El consumidor debe fijar `declarationDir` (o `outDir`) para que la salida no caiga junto al código fuente; no verificado con una compilación real de emisión.

Librería TS pura: `"extends": "@konnectere/tsconfig/base.json"`.

Comprobación:

```bash
pnpm exec tsc -p tsconfig.json --noEmit
```

Verificado con TypeScript 7.0.2: `extends` por alias de `base.json`, `nest.json` y `react-lib.json` resuelven; `--showConfig` muestra los valores del preset.

### 5.3 Prettier

Referenciar el paquete desde `package.json`:

```json
{
  "prettier": "@konnectere/prettier-config"
}
```

Comprobación:

```bash
pnpm exec prettier --check .
```

Verificado con Prettier 3.10.2: la configuración se aplica (comillas simples, punto y coma).

### 5.4 commitlint y husky

`commitlint.config.js` (ESM):

```js
// commitlint.config.js
import config from '@konnectere/commitlint-config';

export default config;
```

Hook `commit-msg` de husky, igual que en la plataforma (`.husky/commit-msg`):

```sh
pnpm exec commitlint --edit "$1"
```

Verificado con `@commitlint/lint` 21.3.0 cargando el `index.js` del paquete: los mensajes de ejemplo se aceptan o rechazan como se describe en la referencia. La importación por nombre de paquete no se ejecutó (no verificado).

### 5.5 Orden recomendado de primeras comprobaciones

```bash
pnpm exec tsc -p tsconfig.json --noEmit
pnpm exec eslint .
pnpm exec prettier --check .
```

---

## Paso 6. Shell o MFE: manifest y cliente HTTP

Definir el manifest del módulo con `defineModule` (valida en desarrollo, no en `NODE_ENV=production`), usar `createFetchHttpClient` con `moduleId` (baseUrl `/api/<moduleId>/v1`) y tratar `ProblemError` en los errores. El código completo está en la sección de `contracts` de la referencia (`src/crm-module.ts`).

Mínimo para un MFE nuevo, `src/module.ts`:

```ts
import { defineModule } from '@konnectere/contracts';

export const crmModule = defineModule({
  id: 'crm',
  displayName: 'CRM',
  version: '1.0.0',
  basePath: '/crm',
  navigation: [
    { id: 'contacts', label: 'Contactos', path: '/crm/contacts', permission: 'crm:contacts.read' },
  ],
  routes: { private: [{ path: 'contacts' }] },
  permissions: ['crm:contacts.read'],
});
```

Reglas que impone el esquema: `id` en kebab-case minúsculas, `version` semver, `basePath` que empieza por `/`, permisos con formato `modulo:recurso.accion` (o `platform:admin`).

Registro de remotes en Module Federation (si aplica): `parseRemoteRegistry` valida la lista y rechaza ids duplicados.

## Paso 7. BFF: sesión, guards y errores

### 7.1 Variables de entorno

Leídas por `sessionOptionsFromEnv()` (salvo `SERVICE_API_KEYS`, que se lee en el código del consumidor). Los valores son placeholders:

| Variable                 | Obligatoria          | Valor esperado                                                                          | Fuente                                       |
| ------------------------ | -------------------- | --------------------------------------------------------------------------------------- | -------------------------------------------- |
| `SESSION_STRATEGY`       | no (default `redis`) | `redis` o `jwt`                                                                         | `packages/bff-kit/src/session.module.ts:51`  |
| `REDIS_URL`              | sí, con `redis`      | URL de Redis, por ejemplo `redis://localhost:6379`                                      | `session.module.ts:56`                       |
| `SESSION_JWT_KEYS`       | sí, con `jwt`        | `<kid>:<clave-base64url-32-bytes>[,<kid2>:<clave2>]`                                    | `session.module.ts:59-68`                    |
| `SESSION_JWT_ACTIVE_KID` | no                   | `kid` de la clave que cifra; por defecto la primera                                     | `session.module.ts:73`                       |
| `SESSION_JWT_MAX_BYTES`  | no                   | entero positivo; por defecto 3500. Un valor no numérico o no positivo falla al arrancar | `session.module.ts`                          |
| `SERVICE_API_KEYS`       | sólo si hay M2M      | `<id>:<sha256-hex>[,<id2>:<sha256-hex2>]`; la lee `sessionOptionsFromEnv`               | `service-auth.guard.ts`, `session.module.ts` |

Generar una clave de 32 bytes para `SESSION_JWT_KEYS` (comando de Node, no forma parte del paquete). Debe ser la misma en el BFF de autenticación y en los BFF de dominio:

```bash
pnpm exec node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
```

Generar el hash para `SERVICE_API_KEYS` (el comentario del código indica este formato, `service-auth.guard.ts:33`):

```bash
printf '%s' "$KEY" | sha256sum
```

Guardar la clave en el gestor de secretos del entorno; no escribirla en el repo ni en `.env` versionado.

### 7.2 Módulo y guards

Ejemplo completo en la referencia (`src/contacts.module.ts`). Pasos:

1. Importar `SessionModule.forRoot(sessionOptions)` en el módulo raíz, con `sessionOptionsFromEnv()`. Si hay M2M, añadir `serviceKeys: parseServiceApiKeys(process.env.SERVICE_API_KEYS)`.
2. Registrar `SessionGuard` como `APP_GUARD` para que toda ruta quede autenticada por defecto; marcar las públicas con `@Public()`.
3. Registrar `CsrfGuard` para mutaciones desde el browser. Las rutas M2M con `POST` (por ejemplo `/internal/*`) se anotan con `@Public() @ServiceToService()`: `CsrfGuard` las exime solo con `X-Api-Key` y sin cookie de sesión (ver limitación 5 de la referencia).
4. Registrar `PermissionsGuard` después de `SessionGuard` y anotar cada handler con `@RequirePermissions(...)`.
5. Aplicar `RequestIdMiddleware` y `serviceVersionMiddleware(readPackageVersion(...))` con `consumer.apply(...).forRoutes('*')`.
6. Registrar el filtro de errores: `app.useGlobalFilters(new ProblemDetailsFilter(app.get(HttpAdapterHost)))` en `main.ts`.

### 7.3 Estrategia `jwt` (opcional)

Usar `SESSION_STRATEGY=jwt` cuando no se quiera Redis. La cookie contiene la sesión cifrada (JWE), así que debe caber en el límite de cookie: si una sesión pesa más de `SESSION_JWT_MAX_BYTES`, el store lanza `SessionTooLargeError`. Reducir permisos o tokens almacenados, o usar `redis`. Sin revocación server-side: `destroy` no hace nada.

Rotar claves: añadir la nueva clave con otro `kid` a `SESSION_JWT_KEYS`, cambiar `SESSION_JWT_ACTIVE_KID` y, cuando expiren las sesiones con la clave anterior, retirarla. Los BFF descifran con cualquier clave listada.

---

## Paso 8. Checklist de verificación del proyecto consumidor

- `.npmrc` con el scope `@josepanz` y sin token.
- Variable de token definida (`test -n "$NODE_AUTH_TOKEN"` o la variable local equivalente).
- `pnpm install` sin errores de registry.
- `pnpm exec tsc -p tsconfig.json --noEmit` pasa.
- `pnpm exec eslint .` pasa (o sólo warnings de los presets).
- `pnpm exec prettier --check .` pasa.
- En BFF: el arranque falla con el mensaje esperado si falta `REDIS_URL` o `SESSION_JWT_KEYS` (ver troubleshooting), y arranca con las variables correctas.

---

## Paso 9. Auditar una tabla (opcional)

1. `pnpm exec knx-audit migration --tables <tabla> [--redact <tabla>.<columna>]` genera `prisma/migrations/<ts>_data_audit/migration.sql` (la primera vez completa; después solo agrega tablas).
2. Copiar a cada `model` auditado los campos de `pnpm exec knx-audit fields` y aplicar `prisma migrate deploy`.
3. Crear el cliente auditado: `const prisma = auditPrisma(new PrismaClient({ adapter }))` y registrar `DataAuditModule.forRoot({ clientToken: PrismaService, config: dataAuditConfigFromEnv() })` después de `SessionModule`.
4. Definir `DATA_AUDIT_ENABLED` (en producción hay que habilitarlo) y, si se centraliza, `DATA_AUDIT_RELAY_*` y `AUDIT_EVENTS_*` (las claves M2M van en un Secret).
5. Comprobar: un `PATCH` con `X-Change-Reason` produce una fila en `GET /internal/data-audit?table=<tabla>` y `POST /internal/data-audit/verify` devuelve `ok: true`.

Detalle y diagramas: [guía maestra, sección Auditoría](../guia/guia-implementacion.md#auditoría-eventos-datos-y-logs).
