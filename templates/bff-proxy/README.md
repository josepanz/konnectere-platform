# {{REPO_NAME}}

BFF proxy de `{{MODULE}}`: traduce la sesión del usuario (cookie `<COOKIE_PREFIX>_sid`, Redis) al acceso hacia una **API existente**,
sin base de datos propia. Rutas `/api/{{MODULE}}/v1/...`.

## Cómo funciona

1. `SessionGuard`-equivalente: sin sesión válida, 401. En métodos no seguros, origen permitido (`Origin` del propio host o
   de `ALLOWED_ORIGINS`/`APP_BASE_URL`, o `Sec-Fetch-Site` que no sea `cross-site`) y CSRF double-submit
   (`__Host-<COOKIE_PREFIX>_csrf`, o `<COOKIE_PREFIX>_csrf` con `COOKIE_SECURE=false`, + `X-CSRF-Token`).
2. **Allowlist** (`proxy-routes.yaml`): lo no declarado es 404 (método distinto, 405). Cada ruta exige un permiso
   `<modulo>:<recurso>.<accion>` (o `authenticatedOnly: true`) y valida sus parámetros (`uuid|int|slug`). Las mutaciones
   `POST`/`PUT`/`PATCH` exigen `bodyAllowlist` (`[]` sin cuerpo; sin él no arranca) o el escape `bodyPassthrough: true`.
3. Credencial hacia el core (`PROXY_AUTH_MODE`): `client-credentials` (recomendado), `token-exchange`, `session-token`,
   `mtls` o `legacy-basic` (solo compatibilidad). Más la **aserción firmada del actor** (`X-Actor-Assertion`).
4. Auditoría: `PROXY_REQUEST_DENIED`, `PROXY_MUTATION` y `PROXY_UPSTREAM_ERROR` (JSON en stdout, mismo `traceId` que el core).

Todo el detalle (variables, verificador para el core, checklist OWASP) está en `docs/guide/bff-proxy.md` de la plataforma.

## Desarrollo

```bash
pnpm install
cp .env.template .env   # completar issuer, secretos y la URL del upstream
pnpm build && pnpm start
pnpm test               # e2e contra un upstream falso
```

El archivo `.env.template` lo mantiene `pnpm knx:config`; los secretos no van al repo.

## Observabilidad (opcional)

OpenTelemetry está apagado por defecto. Para encenderlo: instalar los paquetes de OTel listados en
`docs/guide/observabilidad.md` de la plataforma, definir `OTEL_ENABLED=true`,
`OTEL_EXPORTER_OTLP_ENDPOINT` y (opcional) `OTEL_SERVICE_NAME`, y arrancar con
`NODE_OPTIONS="--import @konnectere/bff-kit/telemetry/register"` para que también se instrumenten los módulos ESM.
