---
status: aceptado
date: 2026-12-11
updated: 2026-12-12
deciders: José Panza
---

# 0004. Sesión por estrategia (redis | jwt) con cookie httpOnly y CSRF double-submit

## Contexto y problema

Autenticación sin exponer tokens al browser y compartida por todos los BFFs. Según el despliegue conviene o bien
revocación inmediata (Redis) o bien no depender de una infraestructura de estado (stateless).

## Decisión

- `konnectere-auth-bff` es el único que **escribe** la sesión; los demás BFFs la **leen** con `@konnectere/bff-kit`.
- `SessionStore` (bff-kit) es una interfaz con `get`, `create`, `touch`, `destroy` y `rotate`, implementada por dos
  estrategias elegidas con `SESSION_STRATEGY`:
  - **`redis`** (por defecto): cookie `knx_sid` opaca (`sid` aleatorio de 256 bits) y `StoredSession` en Redis bajo
    `knx:sess:<sid>`, con TTL = `expiresAt`. Revocación inmediata (borrar la clave).
  - **`jwt`** (stateless): `knx_sid` es un **JWE** (`dir` + `A256GCM`, librería `jose`) con la `StoredSession`
    (Session pública + tokens del IdP si existen). Claves simétricas por env con `kid` para rotación
    (`SESSION_JWT_KEYS=kid:base64[,kid:base64]`, `SESSION_JWT_ACTIVE_KID`). Tamaño acotado (3500 bytes por defecto);
    si se excede se falla con un error que recomienda `redis`. Cada escritura (touch/refresh) emite una cookie nueva.
- Todos los BFFs de un entorno deben usar la **misma estrategia y la misma configuración** (Redis/prefijo o claves).
- Cookie `knx_sid` (httpOnly, Secure, SameSite=Lax); el token del IdP nunca llega al browser. Desde 1.16, con `Secure` y
  sin `Domain` se llama `__Host-knx_sid` (ver `docs/guide/cookies-y-csrf.md`).
- CSRF double-submit: cookie legible `knx_csrf` + header `X-CSRF-Token` obligatorio en métodos no seguros
  (`CsrfGuard`, comparación en tiempo constante). Sin cambios de API.
- Errores como `application/problem+json` (RFC 9457); correlación con `X-Request-Id`.

## Consecuencias

|                            | `redis`                          | `jwt`                                                          |
| -------------------------- | -------------------------------- | -------------------------------------------------------------- |
| Revocación / logout global | Inmediata                        | No: la sesión vive hasta `expiresAt` (se mitiga con TTL corto) |
| Infraestructura            | Redis crítico (HA en producción) | Ninguna; sólo secretos compartidos                             |
| Tamaño de sesión           | Sin límite práctico              | ~3.5 KB (tokens grandes o muchos permisos no caben)            |
| Rotación de secretos       | No aplica                        | Rotación de claves con `kid`                                   |

- En `jwt`, un logout sólo borra la cookie del cliente; quien conserve la cookie podría reutilizarla hasta que expire.
- SameSite=Lax exige mismo sitio entre shell y APIs.
