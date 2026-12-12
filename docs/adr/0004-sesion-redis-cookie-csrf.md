---
status: aceptado
date: 2026-12-11
deciders: José Panza
---

# 0004. Sesión en Redis con cookie httpOnly y CSRF double-submit

## Contexto y problema

Autenticación OIDC sin exponer tokens al browser y compartida por todos los BFFs.

## Decisión

- `konnectere-auth-bff` es cliente OIDC **confidencial** (Keycloak en dev). Tras el login guarda la sesión
  (usuario, roles, permisos y tokens) en Redis bajo un `sid` (clave `knx:sess:<sid>`) y emite la cookie
  `knx_sid` (httpOnly, Secure, SameSite=Lax). El token nunca llega al browser.
- Los demás BFFs leen esa sesión del mismo Redis con `@konnectere/bff-kit` (`SessionModule`, `SessionGuard`).
  El formato es `StoredSession` (= `Session` de contracts + tokens).
- CSRF double-submit: cookie legible `knx_csrf` + header `X-CSRF-Token` obligatorio en métodos no seguros
  (`CsrfGuard`, comparación en tiempo constante).
- Errores como `application/problem+json` (RFC 9457); correlación con `X-Request-Id`.

## Consecuencias

- Revocación inmediata (borrar la clave de Redis). Redis pasa a ser dependencia crítica (HA en producción).
- Todos los BFFs deben compartir el prefijo de clave y el Redis; SameSite=Lax exige mismo sitio entre shell y APIs.
