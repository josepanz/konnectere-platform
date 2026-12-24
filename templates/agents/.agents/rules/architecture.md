# Arquitectura

- Konnectere es un polyrepo: cada repo es independiente y se integra por paquetes npm versionados.
- Un MFE exporta un manifest `KonnectereModule` (paquete `@konnectere/contracts`). El shell lo importa en build-time;
  el modo Module Federation es opcional y usa el mismo contrato (`./module` con default export `KonnectereModule`).
- Cada MFE tiene su propio BFF NestJS. No existe BFF del shell.
- Rutas de API: `/api/<modulo>/v1/...`. Errores en `application/problem+json` (RFC 9457). Correlación con `X-Request-Id`.
- Auth: OIDC; la sesión vive en Redis tras la cookie httpOnly `__Host-<prefijo>_sid` (o `<prefijo>_sid` sin Secure o con dominio) (`COOKIE_PREFIX`, default `knx`). El token nunca llega al browser.
  CSRF double-submit: cookie `__Host-<prefijo>_csrf` (o `<prefijo>_csrf` sin Secure) + header `X-CSRF-Token`
  en métodos no seguros, más validación de `Origin`/`Sec-Fetch-Site`. En el cliente, `readCsrfToken()` de contracts.
- Permisos con formato `<modulo>:<recurso>.<accion>` (claims del IdP y/o base de datos, ver ADR 0005); `platform:admin` es superpermiso.
- Dependencias entre capas: UI (`@konnectere/ui`) <- MFE <- shell. Un MFE nunca importa de otro MFE.
