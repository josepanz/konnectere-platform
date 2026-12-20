# Observabilidad: OpenTelemetry de punta a punta

`@konnectere/bff-kit` trae un `TelemetryModule` **opcional y apagado por defecto**. Con `OTEL_ENABLED=true` cada BFF:

- traza HTTP entrante (Express/Nest) y saliente (`fetch`/undici, `http`), Postgres (`pg`), Redis (`ioredis`) y Prisma, si las
  instrumentaciones están instaladas;
- propaga `traceparent` (W3C) hacia el upstream (ProxyModule, llamadas M2M) y lo acepta del navegador o de otro servicio;
- usa el **traceId del span activo** como `X-Request-Id` (si el cliente no mandó uno válido), como `traceId` de la auditoría
  (`knx.trace_id`, `PERMISSION_DENIED`, `PROXY_*`) y como claim `trace` de la aserción firmada del actor (`X-Actor-Assertion`);
- deja `traceId`/`spanId` disponibles para los logs (`traceLogFields()`).

Sin `OTEL_ENABLED=true` no se carga ningún paquete de OpenTelemetry y todo funciona como antes (ids propios por request).

Fuente: `packages/bff-kit/src/telemetry/` (`config.ts`, `sdk.ts`, `telemetry.module.ts`, `register.ts`, `trace-context.ts`).

## 1. Instalar (solo quien lo enciende)

bff-kit **no depende** de OpenTelemetry: el BFF que lo activa instala los paquetes y bff-kit los resuelve desde la raíz de la app.

```bash
# requeridos
pnpm add @opentelemetry/api @opentelemetry/sdk-node @opentelemetry/exporter-trace-otlp-http @opentelemetry/instrumentation
# instrumentaciones (cada una es opcional: la que falta se omite y se informa al arrancar)
pnpm add @opentelemetry/instrumentation-http @opentelemetry/instrumentation-express \
  @opentelemetry/instrumentation-nestjs-core @opentelemetry/instrumentation-undici \
  @opentelemetry/instrumentation-pg @opentelemetry/instrumentation-ioredis @prisma/instrumentation
```

Versiones probadas: `@opentelemetry/api` 1.10, `sdk-node`/`exporter-trace-otlp-http`/`instrumentation` 0.303.

## 2. Conectar en el BFF

```ts
// app.module.ts
import { TelemetryModule } from '@konnectere/bff-kit';

@Module({ imports: [TelemetryModule.forRoot({ serviceName: 'crm-bff' }) /* ... */] })
export class AppModule {}
```

Y arrancar el proceso con el registro temprano (necesario para instrumentar módulos ESM: `http`, Express, `pg`, `ioredis`):

```bash
NODE_OPTIONS="--import @konnectere/bff-kit/telemetry/register" node dist/main.js
```

`register` no hace nada si `OTEL_ENABLED` no es `true`. `TelemetryModule` reutiliza el SDK que arrancó `register` y lo apaga
(exportando lo pendiente) con `app.close()`/`enableShutdownHooks()`. Sin `register` el módulo arranca el SDK igual (y lo avisa en el
log), pero en ESM solo se trazan `fetch` y lo que se cargue después.

El SDK es uno por proceso (`startTelemetry` es idempotente y cuenta usuarios): en el host `allinone` todos los BFFs montados
comparten el mismo SDK y se apaga cuando cierra el último.

### Logs (pino)

```ts
import { traceLogFields } from '@konnectere/bff-kit';
const logger = pino({ mixin: () => traceLogFields() }); // { traceId, spanId } dentro de un request trazado
```

## 3. Variables de entorno

| Variable                      | Default                                       | Uso                                                                                    |
| ----------------------------- | --------------------------------------------- | -------------------------------------------------------------------------------------- |
| `OTEL_ENABLED`                | `false`                                       | `true`/`1`/`yes`/`on` enciende.                                                        |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | `http://localhost:4318`                       | Base OTLP/HTTP; las trazas van a `<base>/v1/traces`. Debe ser `http(s)://`.            |
| `OTEL_SERVICE_NAME`           | `serviceName` de `forRoot`, `APP_NAME`, `bff` | Nombre del servicio en el visor.                                                       |
| `OTEL_SERVICE_VERSION`        | -                                             | Opcional.                                                                              |
| `OTEL_TRACES_SAMPLER`, `_ARG` | del SDK (`parentbased_always_on`)             | Estándar de OpenTelemetry, los lee el SDK (p. ej. `parentbased_traceidratio` + `0.1`). |
| `NODE_OPTIONS`                | -                                             | `--import @konnectere/bff-kit/telemetry/register`.                                     |

Las rutas de salud (`/health`, `/ready`, `/live`) no generan spans entrantes.

## 4. API exportada (`@konnectere/bff-kit` y `@konnectere/bff-kit/telemetry`)

| Export                                           | Qué hace                                                                                         |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------ |
| `TelemetryModule.forRoot(options?)`              | Módulo global; `options`: `serviceName`, `serviceVersion`, `env`, `config`, `load` (tests).      |
| `TelemetryService`                               | `enabled`, `config`, `currentTraceId()`.                                                         |
| `telemetryConfigFromEnv(env?, defaults?)`        | `{ enabled, endpoint, serviceName, serviceVersion }`.                                            |
| `startTelemetry(config, options?)`               | Arranca el SDK una vez por proceso; `undefined` si está apagado. Handle con `acquire`/`release`. |
| `activeTelemetry()`                              | El SDK ya arrancado, si lo hay.                                                                  |
| `activeTraceContext()`, `traceparentOf(ctx)`     | Span activo `{ traceId, spanId, traceFlags }` y su `traceparent`.                                |
| `traceLogFields()`                               | `{ traceId, spanId }` o `{}` para el mixin del logger.                                           |
| `setTraceContextProvider(fn)`, `useOtelApi(api)` | Enchufar otro origen del span activo (lo hace `startTelemetry`).                                 |
| `appModuleLoader(root?)`                         | Loader que resuelve los paquetes de OTel desde la raíz de la app.                                |
| `@konnectere/bff-kit/telemetry/register`         | Entrada para `node --import`.                                                                    |

`RequestLike` gana `traceId?`: lo pone `RequestIdMiddleware` con OTel activo; la auditoría usa `traceId ?? requestId`.

## 5. Visor local (compose, perfil `observability`)

```bash
cd compose && COMPOSE_PROFILES=all,observability docker compose up -d
# BFFs en el host:
OTEL_ENABLED=true OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318 \
  NODE_OPTIONS="--import @konnectere/bff-kit/telemetry/register" pnpm start
# UI: http://localhost:16686
```

`otel-collector` (contrib, config en `compose/otel/collector.yaml`: OTLP gRPC 4317 / HTTP 4318, borra cookies y `Authorization` de
los atributos) reenvía a `jaeger` (v2 all-in-one, en memoria). Dentro de la red de compose el endpoint es
`http://otel-collector:4318`. Puertos: `OTEL_GRPC_PORT`, `OTEL_HTTP_PORT`, `JAEGER_UI_PORT`.

En k8s: un collector propio del clúster (o el del proveedor) y `OTEL_EXPORTER_OTLP_ENDPOINT` en el ConfigMap del BFF.

## 6. El flujo, en texto

Una edición de un pedido desde el navegador hasta el core, con OTel en el BFF proxy y en el core:

```
navegador  PATCH /api/orders/v1/orders/42      traceparent: 00-4bf9...4736-00f0...02b7-01   (solo con OTEL_WEB_ENABLED)
└─ orders-bff  SERVER  PATCH /api/orders/v1/orders/:id                    trace 4bf9...4736
   ├─ ioredis  GET knx:sess:…                                             (sesión)
   ├─ undici   POST https://idp.example.test/oauth2/token                 (token M2M, si no estaba en caché)
   └─ http     CLIENT PATCH https://core.example.test/api/orders/42
        headers: traceparent 00-4bf9...4736-<span cliente>-01, X-Request-Id 4bf9...4736,
                 X-Actor-Assertion (claim trace = 4bf9...4736)
        └─ core  SERVER PATCH /api/orders/:id                              mismo trace
           └─ pg  UPDATE orders …                                          knx.trace_id = 4bf9...4736
```

En el visor, buscar por `traceId` muestra el árbol completo; en la auditoría de ambos lados (`PROXY_MUTATION` del proxy,
`data_audit_log.trace_id` y `M2M_ACTOR_REJECTED`/auditoría del core) el mismo valor permite correlacionar.

## 7. Contrato con el navegador (`OTEL_WEB_ENABLED`, vive en el shell)

La parte web está en el repo del shell; este es el contrato que el BFF espera:

- `OTEL_WEB_ENABLED=true` (env runtime del shell, `__KNX_ENV__`) activa la propagación; apagado, el shell no carga nada.
- Sin SDK pesado: el `fetch` del shell agrega `traceparent: 00-<traceId 32 hex>-<spanId 16 hex>-01` generado con
  `crypto.getRandomValues` por navegación/acción (y opcionalmente `tracestate`), **solo hacia el mismo origen** (`/api/...`), nunca a
  terceros.
- El BFF lo toma como padre del span `SERVER`; si no viene o es inválido, el BFF abre una traza nueva. El traceId que el navegador
  generó aparece así en `X-Request-Id` de la respuesta y en la auditoría.
- Exportar spans del navegador es opcional y aparte (OTLP/HTTP al collector, con CORS limitado al origen del shell; el collector
  de dev permite `http://localhost:*`).
- Seguridad: un `traceparent` entrante solo define la correlación; no otorga nada. El muestreo lo decide el BFF
  (`parentbased_*` respeta la decisión del padre: si se quiere evitar que el navegador fuerce muestreo, usar
  `OTEL_TRACES_SAMPLER=traceidratio`).

## 8. Wizard

`pnpm knx:new --otel on` (o `pnpm knx:config observability.otel true`) deja en el `.env.template` (y ConfigMap de auth-bff) de los
BFF generados `OTEL_ENABLED=true`, `OTEL_EXPORTER_OTLP_ENDPOINT=http://otel-collector:4318`, `OTEL_SERVICE_NAME=<módulo>` y
`NODE_OPTIONS=--import @konnectere/bff-kit/telemetry/register`. La plantilla `bff-proxy` ya importa `TelemetryModule`.

## Limitaciones conocidas

- Los BFF existentes (auth, admin, crm, content) adoptan el módulo en sus repos: agregar `TelemetryModule.forRoot(...)` y los
  paquetes del punto 1. Hasta entonces la elección del wizard solo escribe las variables.
- Instrumentación ESM: depende del hook `@opentelemetry/instrumentation/hook.mjs` que registra `register`; si no está instalado
  `@opentelemetry/instrumentation`, se trazan solo `fetch` y los módulos CommonJS.
- No se validó contra un collector real en este repo (Docker apagado en el entorno de desarrollo del kit); los tests cubren
  configuración, arranque con un SDK falso, apagado ordenado y la correlación con un span real de `@opentelemetry/api`.
