# Troubleshooting de los paquetes compartidos

Sólo se listan errores que el código de los paquetes lanza o maneja (con mensaje exacto y ruta de origen), y mensajes de las reglas de los presets y de las herramientas que se verificaron en este entorno. Los mensajes de error de `pnpm` o de GitHub Packages (instalación, 401, 403) no están en el código de los paquetes y no se documentan aquí.

Rutas relativas a la raíz de `konnectere-platform`. Las líneas son aproximadas. Estado de verificación: **V** = reproducido en el entorno de prueba; **C** = confirmado sólo por lectura de código.

---

## 1. `@konnectere/contracts`

| Mensaje o condición | Causa | Solución | Fuente | Estado |
| --- | --- | --- | --- | --- |
| `Error: createFetchHttpClient requiere \`moduleId\` o \`baseUrl\`` | Se llamó `createFetchHttpClient({})` sin ninguno de los dos. | Pasar `moduleId` (produce `/api/<moduleId>/v1`) o `baseUrl`. | `packages/contracts/src/http.ts:66` | V |
| `ProblemError` con `message` = `detail` o `title`, `name` = `ProblemError`, `status` = código HTTP | Respuesta no 2xx del servidor. `problem` contiene el cuerpo `application/problem+json` o un fallback `about:blank`. | Capturar con `instanceof ProblemError` y leer `error.status` y `error.problem`. | `contracts/src/problem.ts:23-36`, `contracts/src/http.ts:92` | V |
| `SyntaxError: Unexpected token '<' ...` en una respuesta 2xx | El servidor respondió 200 con HTML o texto no JSON. El cliente hace `JSON.parse` y no lo convierte en `ProblemError`. | Revisar la ruta o el proxy del BFF; el paquete no lo traduce a un error propio (limitación conocida). | `contracts/src/http.ts:190-191` | V |
| `ZodError` con `message: "id en kebab-case minúsculas"` (path `id`) | `defineModule` con `id` que no cumple `^[a-z][a-z0-9-]*$` (por ejemplo `CRM!`). Sólo fuera de `NODE_ENV=production`. | Usar kebab-case en minúsculas. | `contracts/src/module.ts:57` | V |
| `ZodError` con `message: "versión semver"` | `version` no empieza por `MAJOR.MINOR.PATCH` numérico (regex `^\d+\.\d+\.\d+`). | Usar `x.y.z`. | `contracts/src/module.ts:59` | C |
| `ZodError` con `message: "basePath debe comenzar con /"` | `basePath` no cumple `^\/[a-z0-9/-]*$`. | Usar `/nombre` en minúsculas, dígitos o guiones. | `contracts/src/module.ts:60` | C |
| `ZodError` con `message: "permiso inválido (formato modulo:recurso.accion)"` | Un permiso en `permissions` o en `navigation[].permission` no cumple el formato, o no es `platform:admin`. | Usar `modulo:recurso.accion`, por ejemplo `crm:contacts.read`. | `contracts/src/module.ts:41`, `contracts/src/permissions.ts:12-13` | C |
| `ZodError` con `message: "Invalid URL"` | `parseRemoteRegistry` recibió una `url` que no es URL absoluta. | Usar una URL absoluta (`https://...`). | `contracts/src/registry.ts:6` (`z.url()`) | V |
| `ZodError` con `message: "id duplicado: <id>"` (path `[indice, "id"]`) | Dos entradas del registro de remotes con el mismo `id`. | Dejar un solo `id` por remote. | `contracts/src/registry.ts:11-19` | V |
| `TypeError: Cannot read properties of undefined (reading 'off')` al llamar la función devuelta por `on` | Se desestructuró `on` de `createEventBus()` (`const { on } = bus`) y la función devuelta usa `this.off`. | Llamar siempre como `bus.on(...)`. Bug documentado; no corregido. | `contracts/src/events.ts:29-33` | V |
| Un handler no se ejecuta tras `emit` | El handler se quitó con `off` o con la función de `on`. `emit` copia la lista, así que un `off` dentro de un handler no afecta a la emisión actual. | Revisar el orden de suscripción y desuscripción. | `contracts/src/events.ts:38-42` | C |

---

## 2. `@konnectere/bff-kit`

### 2.1 Errores de request (HTTP)

Todas las respuestas de error pasan por `ProblemDetailsFilter` si está registrado (`application/problem+json`, `title` según `titleFor`).

| Estado y `detail` | Causa | Solución | Fuente | Estado |
| --- | --- | --- | --- | --- |
| 401 `Sesión requerida` | No llega la cookie de sesión (`knx_sid` o `cookieName`), o `request.session` no existe en un handler protegido por `@CurrentSession()` o `PermissionsGuard`. | Comprobar que el navegador envía la cookie (mismo dominio y `credentials: 'include'` en el cliente) y que `cookieName` coincide con el de `konnectere-auth-bff`. | `packages/bff-kit/src/session.guard.ts:44`, `current-session.decorator.ts:6`, `permissions.guard.ts:61` | C |
| 401 `Sesión inválida o expirada` | La cookie existe pero `store.get` devuelve `null`: sid inexistente en Redis, sesión expirada, JSON corrupto, sid con formato inválido (regex `^[A-Za-z0-9_-]{16,128}$` en `redis`), o en `jwt` token con formato incorrecto, expirado, o cifrado con una clave que este BFF no tiene. | Verificar `REDIS_URL` y `keyPrefix` (deben coincidir con auth-bff), `SESSION_JWT_KEYS` (mismas claves en todos los BFF) y que el login haya escrito la sesión. | `session.guard.ts:46`; `session.store.ts:75-87`; `jwt-session.store.ts:196-214` | C |
| 403 `Token CSRF inválido` | Método no seguro (`POST`, `PUT`, `PATCH`, `DELETE`) sin cookie `knx_csrf`, sin cabecera `x-csrf-token`, o con valores distintos. Afecta también a rutas `@Public()` y a llamadas M2M que no tienen cookie. | Enviar la cookie `knx_csrf` y la cabecera `X-CSRF-Token` con el mismo valor en el cliente (el cliente de contracts lo hace si la cookie es legible). Para M2M, no registrar `CsrfGuard` globalmente. | `packages/bff-kit/src/csrf.guard.ts:29` | V (lectura) |
| 403 `Permisos insuficientes` | La sesión no tiene los permisos de `@RequirePermissions` según `mode` (`any` por defecto, `all` con `{ mode: 'all' }`). `platform:admin` siempre pasa. | Revisar `session.permissions` en Redis o en el JWE y el decorador del handler. | `permissions.guard.ts:63`; `contracts/src/permissions.ts:22-34` | C |
| 401 `API key requerida` | Falta la cabecera `x-api-key` en una ruta con `ServiceAuthGuard`. | Enviar `X-Api-Key` desde el servicio llamador. | `service-auth.guard.ts:64` | C |
| 401 `API key inválida` | El SHA-256 de la clave no coincide con ninguna entrada de `serviceKeys`. | Regenerar el hash (`printf '%s' "$KEY" \| sha256sum`) y actualizar `SERVICE_API_KEYS` en el BFF y la clave en el llamador. | `service-auth.guard.ts:71` | C |
| 401 `Servicio no autenticado` | `@CurrentService()` en un handler que no pasó por `ServiceAuthGuard`. | Añadir `@UseGuards(ServiceAuthGuard)` al handler o al controlador. | `service-auth.guard.ts:81` | C |
| 500 `Error interno` (`title`) | Excepción no HTTP en cualquier handler o guard. El filtro registra el stack y no expone el mensaje. | Revisar el log con el `requestId` (`X-Request-Id` de la respuesta). | `problem-details.filter.ts:57-62`, `:27-31` | C |

### 2.2 Errores de arranque y configuración

Se lanzan al construir el módulo o al leer la configuración, así que el proceso no arranca.

| Mensaje | Causa | Solución | Fuente | Estado |
| --- | --- | --- | --- | --- |
| `SESSION_STRATEGY inválida: <valor> (usar redis\|jwt)` | `SESSION_STRATEGY` tiene un valor distinto de `redis` o `jwt`. Una cadena vacía también falla. | Usar `redis` o `jwt`, o no definir la variable (default `redis`). | `packages/bff-kit/src/session.module.ts:53` | C |
| `SESSION_STRATEGY=redis requiere REDIS_URL` | Estrategia `redis` (o por defecto) sin `REDIS_URL`. | Definir `REDIS_URL` (por ejemplo `redis://localhost:6379` en desarrollo). | `session.module.ts:56` | V |
| `SESSION_JWT_KEYS debe tener el formato kid:secret[,kid:secret]` | Una entrada sin `:` o con `kid` vacío. | Usar `<kid>:<clave>[,<kid2>:<clave2>]`. | `session.module.ts:66` | V |
| `SessionModule.forRoot requiere \`redisUrl\` o \`redis\`` | `forRoot` con estrategia `redis` sin URL ni cliente. | Pasar `sessionOptionsFromEnv()` o `redisUrl`. | `session.module.ts:114` | V |
| `SessionModule.forRoot (jwt) requiere \`jwt.keys\`` | `forRoot({ strategy: 'jwt' })` sin `jwt`. | Pasar `jwt: { keys: [...] }` o usar `sessionOptionsFromEnv()`. | `session.module.ts:102` | V |
| `SESSION_STRATEGY=jwt requiere al menos una clave (SESSION_JWT_KEYS)` | Estrategia `jwt` con `SESSION_JWT_KEYS` vacía o ausente. | Definir `SESSION_JWT_KEYS`. | `packages/bff-kit/src/jwt-session.store.ts:61` | V |
| `Las claves de sesión JWT deben ser de 32 bytes` | La clave, decodificada desde base64 o base64url, no mide 32 bytes. | Generar 32 bytes aleatorios y codificarlos en base64url (ver implementación, paso 7.1). | `jwt-session.store.ts:43` | V |
| `activeKid desconocido: <kid>` | `SESSION_JWT_ACTIVE_KID` no coincide con ningún `kid` de `SESSION_JWT_KEYS`. | Usar un `kid` de la lista. | `jwt-session.store.ts:66` | C |
| `SERVICE_API_KEYS debe tener el formato id:sha256hex[,id:sha256hex]` | Una entrada sin `id`, o cuyo hash no es hexadecimal de 64 caracteres. Se lanza desde `parseServiceApiKeys`, que el consumidor llama. | Generar el hash con `printf '%s' "$KEY" \| sha256sum` y usar el formato indicado. | `packages/bff-kit/src/service-auth.guard.ts:45` | V (`parseServiceApiKeys('svc:xyz')`) |

### 2.3 Errores de runtime del almacén de sesión

| Mensaje | Causa | Solución | Fuente | Estado |
| --- | --- | --- | --- | --- |
| `La sesión cifrada pesa <n> bytes (máx. <max>) y no cabe en una cookie. Use SESSION_STRATEGY=redis o reduzca los tokens/permisos almacenados.` (`SessionTooLargeError`) | JWE mayor que `SESSION_JWT_MAX_BYTES` (por defecto 3500). Ocurre en `create` y `touch`. | Reducir permisos o tokens guardados, o cambiar a `redis`. | `packages/bff-kit/src/jwt-session.store.ts:31-36`, `:115` | V |
| `sid inválido` | `RedisSessionStore.touch` recibió un sid con formato no válido. | Usar el sid devuelto por `create` o `rotate`. | `session.store.ts:97` | V |
| `El cliente Redis no soporta escritura (set/del)` | Se usó `create`, `touch`, `rotate` o `destroy` con un cliente que sólo tiene `get`. | Pasar un cliente `ioredis` completo, o usar `SessionStore` sólo para lectura en los BFF de dominio. | `session.store.ts:116` | V |
| `La sesión ya expiró (expiresAt en el pasado)` | `create` o `touch` con `expiresAt` menor o igual a la hora actual. | Calcular `expiresAt` en epoch ms en el futuro. | `session.store.ts:123` | V |
| `kid desconocido` (no llega al consumidor) | Un JWE cifrado con una clave que este BFF no tiene. Se captura en `get`, que devuelve `null`. | Sincronizar `SESSION_JWT_KEYS` entre servicios. Síntoma: 401 `Sesión inválida o expirada`. | `jwt-session.store.ts:77`, `:208-212` | V (lectura) |

### 2.4 Comportamientos que no lanzan error

| Situación | Efecto | Solución | Fuente | Estado |
| --- | --- | --- | --- | --- |
| `SESSION_JWT_MAX_BYTES` con valor no numérico (por ejemplo `abc`) | `Number('abc')` es `NaN`; `maxBytes` queda en `NaN` y el límite nunca se cumple. Una sesión de 9844 bytes se sella sin error. Bug. | Usar un entero positivo. No se valida en `sessionOptionsFromEnv`. | `session.module.ts:74`, `jwt-session.store.ts:67` | V |
| `serviceKeys` con un hash que no es hex de 64 caracteres (pasado a mano, sin `parseServiceApiKeys`) | `ServiceAuthGuard` lanza `RangeError: Input buffers must have the same byte length` y la respuesta es 500 en vez de 401. Bug. | Construir el mapa con `parseServiceApiKeys`. | `service-auth.guard.ts:57-72` | V |
| `SERVICE_API_KEYS` definida pero sin `serviceKeys` en las opciones | `sessionOptionsFromEnv` no la lee: el mapa queda vacío y todas las llamadas M2M dan 401 `API key inválida`. | Pasar `serviceKeys: parseServiceApiKeys(process.env.SERVICE_API_KEYS)`. | `session.module.ts:80`, `service-auth.guard.ts:57` | C |
| Ruta M2M devuelve 401 `Sesión requerida` aunque tenga `x-api-key` | `SessionGuard` global corre antes y exige cookie. | Marcar la ruta con `@Public()` además de `@UseGuards(ServiceAuthGuard)`. | `session.guard.ts:36-41` | C |
| Ruta M2M con `POST` devuelve 403 `Token CSRF inválido` | `CsrfGuard` no distingue rutas M2M ni `@Public()`. | Registrar `CsrfGuard` sólo en controladores de browser. | `csrf.guard.ts:22-33` | V (lectura) |

---

## 3. `@konnectere/eslint-config`

Mensajes que emiten las reglas del preset (verificados con ESLint 10.17.0).

| Mensaje (regla) | Preset | Causa | Solución | Fuente |
| --- | --- | --- | --- | --- |
| `Más de 4 parámetros: agrupar en un objeto (los constructores de Nest están exceptuados).` (`no-restricted-syntax`) | `nest` | Función o arrow con más de 4 parámetros, no constructor. | Pasar un objeto de opciones. | `packages/eslint-config/nest.js:28` (V) |
| `Function 'f' has too many parameters (5). Maximum allowed is 4` (`max-params`) | `base`, `react` | Igual, en los presets que no son Nest. | Igual. | `base.js:30` (V) |
| `Unexpected any. Specify a different type` (`@typescript-eslint/no-explicit-any`) | todos | Uso de `any`. | Usar `unknown` con narrowing. | `base.js:14` (V) |
| `Expected '===' and instead saw '=='` (`eqeqeq`) | todos | Comparación con `==`. | Usar `===` o `!==`. | `base.js:20` (V) |
| `Unexpected console statement. Only these console methods are allowed: warn, error` (`no-console`, warning) | todos | `console.log` o `console.info`. | Usar `console.warn` o `console.error`, o un logger. | `base.js:21` (V) |
| `React Hook "useState" is called conditionally. ...` (`react-hooks/rules-of-hooks`) | `react` | Hook dentro de un `if` o después de un `return` temprano. | Mover el hook al nivel superior del componente. | `react.js:8` (V) |
| `Package subpath './base.js' is not defined by "exports"` (`ERR_PACKAGE_PATH_NOT_EXPORTED`) | import | Se importó `@konnectere/eslint-config/base.js`. | Usar `@konnectere/eslint-config/base` (sin extensión) o el índice. | `packages/eslint-config/package.json:8-13` (V) |

---

## 4. `@konnectere/tsconfig`

Errores de TypeScript relacionados con el uso de los presets (verificados con TypeScript 7.0.2). Los presets no lanzan errores propios.

| Mensaje (código TS) | Causa | Solución | Fuente | Estado |
| --- | --- | --- | --- | --- |
| `A top-level 'export' modifier cannot be used on value declarations in a CommonJS module when 'verbatimModuleSyntax' is enabled.` (TS1287) y `ECMAScript imports and exports cannot be written in a CommonJS file under 'verbatimModuleSyntax'` (TS1295) | El proyecto extiende `base.json` (que trae `verbatimModuleSyntax: true`) pero su `package.json` no tiene `"type": "module"`. | Añadir `"type": "module"`, o usar `"verbatimModuleSyntax": false` en el proyecto (lo que hace `nest.json`). | `packages/tsconfig/base.json:13` (V) |
| `Option 'baseUrl' has been removed. Please remove it from your configuration.` (TS5102) | Un `tsconfig` heredado con `baseUrl`. TypeScript 7 lo rechaza. Los presets no lo usan. | Quitar `baseUrl` y usar `paths` con ruta relativa explícita. | TypeScript 7.0.2 (V) |
| `Could not find a declaration file for module 'react'` (TS7016) | Los tipos de `@konnectere/contracts` importan `react-router`, que importa `react`. Sin `@types/react` y con `skipLibCheck: false`. | Instalar `@types/react` o mantener `skipLibCheck: true` (el preset base lo trae). | `packages/contracts/src/module.ts:1` (V) |
| `Cannot find type definition file for '<nombre>'` (TS2688) | Una entrada de `types` no existe. `react-app.json` pide `vite/client`. | Instalar `vite` en el proyecto, o sobrescribir `types` en el `tsconfig` del proyecto. | `packages/tsconfig/react-app.json:12` (V con nombre inventado; `vite/client` no verificado) |
| `Cannot find module '@nestjs/common'` (TS2307) | Dependencias de NestJS no instaladas en el BFF. | Instalar los peers del BFF (ver implementación, paso 3). | `packages/bff-kit/package.json:30-35` (V) |

---

## 5. `@konnectere/commitlint-config`

Mensajes de las reglas de commitlint con la configuración del paquete (verificados con `@commitlint/lint` 21.3.0).

| Mensaje | Regla | Causa | Solución | Fuente |
| --- | --- | --- | --- | --- |
| `header must not be longer than 100 characters, current length is 106` | `header-max-length` | Encabezado de más de 100 caracteres. | Acortar el asunto. | `packages/commitlint-config/index.js:5` (V) |
| `type must be one of [build, chore, ci, docs, feat, fix, perf, refactor, revert, style, test]` | `type-enum` | Tipo fuera de la lista de Conventional Commits de la versión instalada. | Usar uno de los tipos de la lista. | `index.js:3` (extends) (V) |
| `type must be lower-case` | `type-case` | Tipo en mayúsculas (`FEAT:`). | Usar minúsculas. | `@commitlint/config-conventional` (V) |
| `subject may not be empty` / `type may not be empty` | `subject-empty` / `type-empty` | Mensaje sin tipo ni asunto (`mensaje sin tipo` no tiene `:`). | Usar `tipo: asunto`. | `@commitlint/config-conventional` (V) |

---

## 6. `@konnectere/prettier-config`

El paquete no lanza errores. Síntoma habitual: `[warn] Code style issues found in the above file. Run Prettier with --write to fix.` cuando el archivo no cumple la configuración (V). Solución: `pnpm exec prettier --write .`. Si el formato no aplica, verificar que `package.json` del proyecto tenga `"prettier": "@konnectere/prettier-config"` y que el paquete esté instalado.

---

## Qué revisar primero

1. Variables de entorno del BFF (`SESSION_STRATEGY`, `REDIS_URL`, `SESSION_JWT_KEYS`) con el valor esperado, sin imprimir claves: comprobar sólo que están definidas.
2. Que la cookie de sesión llega al BFF y que `keyPrefix` y claves coinciden con `konnectere-auth-bff`.
3. Que las rutas M2M usan `@Public()` y `ServiceAuthGuard`, y que `CsrfGuard` no está global para ellas.
4. Que la versión de los paquetes es la misma en todos los repos (`pnpm ls @konnectere/contracts`).
