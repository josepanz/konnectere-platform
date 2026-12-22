# BFF proxy a una API existente (`ProxyModule`)

Un BFF **sin base de datos propia** que traduce la sesión del usuario (cookie `knx_sid`) en llamadas seguras a una API
existente (el "core"). Es la alternativa a un BFF con Prisma (`db`): se elige por BFF en `pnpm knx:new` (`--bff crm-bff=proxy`),
o se agrega después con `pnpm knx:new --add-proxy-bff <id> --upstream <url> --dest <instancia>`. Los dos tipos conviven en
el mismo sistema y se pueden sumar más en cualquier momento.

Fuente: `packages/bff-kit/src/proxy/*` (proxy) y `src/m2m/*` (verificador para el core, subpath `@konnectere/bff-kit/m2m`).
Plantilla: `templates/bff-proxy/` (`sync-templates --kind bff --proxy`).

## 1. Flujo de una request

1. **AuthN**: sin sesión válida (cookie → store Redis/JWT), `401`. Ninguna ruta de negocio es pública (solo `/health`).
2. **Rate limit** por sesión y por IP (`429`, `Retry-After`).
3. **Allowlist**: `proxy-routes.yaml`. Ruta no declarada `404`; método no declarado `405` con `Allow`. Los path params se
   validan por tipo (`uuid|int|slug|{pattern}`) y el path se rechaza si trae traversal (`..`, `%2e%2e`, `%2f`, `\`, NUL).
4. **CSRF** en métodos no seguros: origen permitido (`Origin` del propio host o de `ALLOWED_ORIGINS`/`APP_BASE_URL`; sin
   `Origin`, `Sec-Fetch-Site` distinto de `cross-site`; sin ninguno, `403`) y double-submit (`__Host-<prefijo>_csrf` o
   `<prefijo>_csrf` + `X-CSRF-Token`). Ver [cookies-y-csrf.md](cookies-y-csrf.md).
5. **AuthZ capa 1**: permiso por ruta y método (`permission`, `permissionMode`), deny-by-default: una ruta sin `permission` ni
   `authenticatedOnly: true` es un error de configuración al arrancar.
6. **Cuerpo**: límite de tamaño (`413`), `bodyAllowlist` (rechaza `400` o descarta con `bodyMode: strip` lo no declarado),
   `Content-Type` JSON obligatorio con allowlist (`415`). `bodyAllowlist` es **obligatorio** en `POST`/`PUT`/`PATCH` (`[]` si la
   operación no lleva cuerpo): sin él el BFF no arranca (`routes[i]: POST /x requiere bodyAllowlist ...`). El único escape es
   `bodyPassthrough: true` (reenvía el cuerpo sin filtrar, BOPLA queda en manos del upstream): avisa al arrancar
   (`[proxy] POST /x: bodyPassthrough sin bodyAllowlist ...`), se marca en `/internal/routes` y cada `PROXY_MUTATION` lleva
   `bodyPassthrough: true`. Las dos opciones son excluyentes.
7. **Reenvío**: solo headers de una lista blanca; cookies, `Authorization`, `Host`, `X-Forwarded-*` y `X-Actor-*` del cliente
   nunca viajan. El proxy agrega `X-Request-Id`, `traceparent`, `X-Forwarded-For`, la credencial M2M y `X-Actor-Assertion`.
   Sin redirecciones (un `3xx` del upstream es `502`), timeout por intento, reintento solo de GET/HEAD (o `idempotent: true`).
8. **Respuesta**: sin `Set-Cookie`/`Server`; con `nosniff`, `no-store`. Errores del upstream como RFC 9457 sin detalles internos.
9. **Auditoría**: `PROXY_REQUEST_DENIED`, `PROXY_MUTATION`, `PROXY_UPSTREAM_ERROR` con el mismo `traceId` que el core.

## 2. `proxy-routes.yaml`

```yaml
routes:
  - {
      method: GET,
      path: /orders,
      upstreamPath: /api/orders,
      permission: orders:orders.read,
      query: [page, size],
    }
  - method: PATCH
    path: /orders/:id
    upstreamPath: /api/orders/:id
    params: { id: uuid }
    permission: orders:orders.write
    scope: orders:write # scope M2M mínimo del token para esta ruta
    bodyAllowlist: [status, note] # BOPLA: campos permitidos (primer nivel)
    auditFields: [status] # únicos campos del cuerpo que pueden ir a la auditoría
    maxBodyBytes: 4096
```

Campos: `method` (uno o lista), `path` (`:param`, `*` final), `upstreamPath`, `permission` (uno o lista, formato
`<modulo>:<recurso>.<accion>`), `permissionMode` (`any`|`all`), `authenticatedOnly`, `params`, `bodyAllowlist` (obligatorio en
`POST`/`PUT`/`PATCH`), `bodyPassthrough`, `bodyMode`
(`reject`|`strip`), `query`, `maxBodyBytes`, `scope`, `auditFields`, `timeoutMs`, `idempotent`. Se acepta JSON o un subconjunto de
YAML (listas, mapas, `[a, b]`/`{k: v}` en línea, comentarios; sin anclas ni tabulaciones). Se genera desde el OpenAPI con
`pnpm knx:crud --proxy <repo>` ([crud.md](crud.md)). Inventario de lo expuesto:
`GET <prefijo>/internal/routes` con `X-Api-Key` (hashes en `SERVICE_API_KEYS`).

## 3. Modos de autenticación hacia el core (`PROXY_AUTH_MODE`)

De más a menos recomendado:

| Modo                           | Qué envía                                                                                                                                             | Variables                                                                                                                                |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `client-credentials` (default) | `Authorization: Bearer` de un token OAuth 2.0 corto del **cliente** (el proxy), cacheado y renovado antes de vencer, con `audience` y `scope` mínimos | `M2M_TOKEN_URL`, `M2M_CLIENT_ID`, `M2M_CLIENT_SECRET`, `M2M_CLIENT_SECRET_PREVIOUS`, `M2M_AUDIENCE`, `M2M_SCOPE`, `M2M_CLIENT_AUTH=post` |
| `token-exchange`               | RFC 8693: cambia el token del usuario por uno para el core (actor = proxy, subject = usuario)                                                         | las de arriba + refresh de sesión (ver 4)                                                                                                |
| `session-token`                | `Authorization: Bearer <access token del IdP guardado en la sesión>`; si venció se refresca vía auth-bff. El core debe validar tokens del mismo IdP   | `PROXY_AUTH_BFF_URL`, `PROXY_AUTH_BFF_API_KEY`                                                                                           |
| `mtls`                         | certificado de cliente TLS (sin `Authorization`)                                                                                                      | `M2M_MTLS_CERT[_FILE]`, `M2M_MTLS_KEY[_FILE]`                                                                                            |
| `none`                         | nada (red de confianza; con aserción del actor)                                                                                                       | —                                                                                                                                        |
| `legacy-basic`                 | `Authorization: Basic` estático. **Solo compatibilidad**: advertencia en logs; cualquiera con la credencial opera como el proxy                       | `M2M_BASIC_USER`, `M2M_BASIC_PASSWORD[_FILE]`                                                                                            |

Todo secreto admite `<NOMBRE>_FILE` (Secret montado). **Rotación sin downtime**: `M2M_CLIENT_SECRET` (nuevo) y
`M2M_CLIENT_SECRET_PREVIOUS`; el proxy prueba el siguiente si el IdP rechaza el primero. Los secretos no se loguean.

## 4. Refresh del token de sesión (`session-token`, `token-exchange`)

Decisión: **auth-bff refresca; el proxy no conoce el secreto del IdP ni escribe la sesión** (un solo escritor, sin carreras ni
secretos duplicados). El proxy llama a un endpoint M2M de auth-bff, y cachea en memoria el resultado por sesión hasta que vence.

Contrato que debe implementar auth-bff (lo hace otro agente):

```
POST {PROXY_AUTH_BFF_URL}            # p. ej. http://auth-bff/api/auth/v1/internal/session/refresh
X-Api-Key: <clave M2M del proxy>     # ServiceAuthGuard + @ServiceToService (sin CSRF, sin cookie)
Content-Type: application/json
{ "sid": "<valor de la cookie knx_sid>" }

200 { "accessToken": "<token>", "accessTokenExpiresAt": <epoch ms> }   # refresca con el refresh token si hace falta y persiste
400/401/404 sesión inexistente, expirada o sin refresh token  -> el proxy responde 401 al usuario
5xx/timeout -> el proxy responde 502
```

Con `SESSION_STRATEGY=jwt` el endpoint devuelve el token pero no puede persistirlo (la cookie es el estado): el proxy cachea por sesión.

## 5. Aserción firmada del actor (`X-Actor-Assertion`)

Con `client-credentials`, `mtls`, `none` o `legacy-basic`, el core autentica al **proxy**, no al operador. Para que el core
autorice y audite al operador real, el proxy envía un JWT de ≤ 60 s firmado (EdDSA, ES256 o HS256) con claims: `iss` (proxy),
`aud` (core), `sub` (id del actor), `email`, `perms`, `roles`, `iat/exp`, `jti` (anti-replay), `htm`/`htu` (método y URL, estilo
DPoP), `qh` (hash de la query si hay), `bh` (hash del cuerpo en mutaciones) y `trace` (traceId). **Nunca** un header de email
plano: quien tenga la credencial del cliente no puede suplantar a un operador ni repetir una llamada.

Variables: `PROXY_ACTOR_ASSERTION_ALG`, `PROXY_ACTOR_ASSERTION_PRIVATE_KEY[_FILE]` (PEM PKCS#8 o JWK; HS256:
`PROXY_ACTOR_ASSERTION_SECRET` de ≥ 32 bytes), `PROXY_ACTOR_ASSERTION_AUDIENCE`, `PROXY_ACTOR_ASSERTION_ISSUER`,
`PROXY_ACTOR_ASSERTION_KID`, `PROXY_ACTOR_ASSERTION_TTL_SECONDS`. El JWKS público se publica en
`<prefijo>/.well-known/jwks.json` (vacío con HS256).

## 6. Verificador para el core (cualquier Express o NestJS)

```ts
import {
  createActorVerifier,
  createClientTokenVerifier,
  MemoryReplayCache,
  RedisReplayCache,
  m2mMiddleware,
} from '@konnectere/bff-kit/m2m';

app.use(
  express.json({
    verify: (req, _res, buf) => {
      (req as M2mRequest).rawBody = buf;
    },
  }),
); // cuerpo crudo para `bh`
app.use(
  '/api',
  m2mMiddleware({
    baseUrl: 'https://core.example.test', // cómo lo llama el proxy (htu)
    client: createClientTokenVerifier({
      issuer: 'https://idp.example.test',
      audience: 'core-api',
      keys: { jwksUrl: '...' },
    }),
    requiredScopes: (req) => (req.method === 'GET' ? ['orders:read'] : ['orders:write']),
    actor: createActorVerifier({
      audience: 'core-api',
      issuer: 'acme-proxy',
      keys: { jwksUrl: 'https://proxy.example.test/api/orders/v1/.well-known/jwks.json' },
      replay: new RedisReplayCache(redis),
    }),
    onRejected: (r) =>
      audit.emit({
        code: 'M2M_ACTOR_REJECTED',
        outcome: 'denied',
        actor: `service:${r.clientId ?? 'unknown'}`,
        resource: `${r.method} ${r.path}`,
        detail: { kind: r.kind, reason: r.code },
      }),
  }),
);
// después: req.client (clientId, scopes) y req.actor (id, email, permissions, roles, traceId)
```

Verifica firma, `aud`/`iss`, vigencia (≤ 60 s), `htm`/`htu`, hash de query y cuerpo, y **anti-replay** de `jti` (`MemoryReplayCache`
en un proceso; `RedisReplayCache` con varias réplicas). Elimina los headers `x-actor-*`/`x-user-*` planos: no se leen. Los errores son
`401`/`403` RFC 9457 sin motivo interno (el código va al hook de auditoría). **El core debe reautorizar**: validar el scope del
cliente, el permiso o rol del actor para el recurso y la propiedad del dato (ownership); el proxy no reemplaza esa capa.

## 7. Checklist OWASP API Top 10 (cubierto por tests)

| Riesgo                                | Control                                                                                                                                               | Test                                                   |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| API1 BOLA/IDOR                        | params validados por tipo antes de reenviar; traversal rechazado; el core reautoriza con el actor firmado                                             | `handler.test` (IDOR), `routes.test`                   |
| API2 Broken authN                     | sesión obligatoria, CSRF (origen + double-submit `__Host-`), tokens M2M cortos, sin rutas públicas salvo health, aserción ≤ 60 s con `jti`            | `handler.test`, `m2m.test`                             |
| API3 BOPLA / mass assignment          | `bodyAllowlist` obligatorio en POST/PUT/PATCH (`reject` por defecto; falla al arrancar sin él); `bodyPassthrough: true` explícito, avisado y auditado | `handler.test` (BOPLA, bodyPassthrough), `routes.test` |
| API4 Consumo sin límites              | rate limit, `maxBodyBytes`, timeouts, tamaño máximo de respuesta, `query` allowlist                                                                   | `handler.test` (413, 429, 504)                         |
| API5 BFLA                             | permiso por método+ruta; `permissionMode: all`                                                                                                        | `handler.test` (BFLA)                                  |
| API6 Flujos sensibles                 | CSRF con validación de origen + auditoría de cada mutación                                                                                            | `handler.test` (CSRF, PROXY_MUTATION)                  |
| API7 SSRF                             | upstream fijo por configuración, sin URLs del usuario, redirecciones nunca seguidas                                                                   | `handler.test` (SSRF)                                  |
| API8 Misconfiguration                 | cabeceras de seguridad, sin `Set-Cookie`/`Server` del upstream, errores sin stack, ruta sin permiso = error al arrancar                               | `handler.test`, `routes.test`                          |
| API9 Inventario                       | las rutas expuestas son exactamente `proxy-routes.yaml`; `/internal/routes` (M2M)                                                                     | `handler.test` (inventario)                            |
| API10 Consumo inseguro de APIs        | respuesta con tamaño máximo; errores del upstream saneados (la validación contra OpenAPI llega con el generador CRUD)                                 | `handler.test`                                         |
| Suplantación del actor / replay (M2M) | aserción firmada con `jti`, `htm/htu`, `bh/qh`; header plano ignorado                                                                                 | `m2m.test` (8 ataques)                                 |

## 8. Auditoría y trazas

`PROXY_REQUEST_DENIED` (authn/authz/allowlist/CSRF/validación), `PROXY_MUTATION` (método, ruta plantilla, status, duración, actor,
cliente; el cuerpo nunca, salvo `auditFields`), `PROXY_UPSTREAM_ERROR`. Sin base de datos, el destino por defecto es
`LogAuditEventSink` (una línea JSON por evento en stdout); con un `AUDIT_EVENT_SINK` registrado (p. ej. outbox) se usa ese. El
`traceId` es el de `traceparent` (se genera si falta), viaja al core y está en la aserción (`trace`), así los dos lados se correlacionan.

## 9. Montaje

`ProxyModule` requiere `SessionModule` y el adaptador **Express**: monta el handler con `app.use(mountPath, handler)` al
inicializar. `createApp()` de la plantilla desactiva el body parser de Nest (el proxy lee el cuerpo él mismo). Con
`PROXY_MOUNT_PATH` o `createApp({ prefix })` se elige el prefijo (para el host `allinone`).
