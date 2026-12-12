---
status: aceptado
date: 2026-12-12
deciders: José Panza
---

# 0009. Autenticación agnóstica de proveedor

## Contexto y problema

Atar el ecosistema a un IdP concreto limita su adopción. Se necesita soportar varios proveedores a la vez y también
usuarios propios, sin que el resto de los BFFs ni los MFEs conozcan el proveedor.

## Decisión

- `konnectere-auth-bff` define proveedores como estrategias (patrón provider/registry) habilitables por configuración
  (`AUTH_PROVIDERS`), con varias instancias simultáneas:
  - **`oidc` genérico**: cualquier issuer con discovery (Keycloak, Auth0, Google, Entra ID, ...) con Authorization
    Code + PKCE, mapeo de claims configurable (sujeto, email, nombre, avatar, ruta de roles/permisos).
  - **`local`**: usuarios propios en Postgres (argon2id, política de contraseña, bloqueo por intentos, reset por token
    de un uso).
- La sesión (`Session` de contracts) sólo expone `provider` (id de la instancia) y `authMethod` (`oidc` | `local`);
  nada específico de un IdP.
- Los permisos se resuelven por proveedor (ADR 0005). Un mismo usuario puede vincularse a varios proveedores
  (tabla `user_identity`), opcionalmente por email verificado.
- **Fuente `endpoint` de permisos** (por proveedor): una URL HTTP con placeholders `{subject}`, `{email}`, `{provider}`,
  método y autenticación configurables (`bearer_user_token`, `client_credentials` con token M2M del BFF contra el mismo
  issuer, o `none`), ruta simple a la lista en la respuesta, mapeo opcional de nombres externos a
  `modulo:recurso.accion`, timeout y un reintento corto. El resultado se cachea con TTL en el `SessionStore` (Redis o
  dentro del JWE). Ante fallo: `deny` (sesión sin permisos + warn) o `fail_login`. `POST /session/permissions/refresh`
  fuerza la recarga. `PERMISSIONS_SOURCE` admite una lista ordenada (`claims,endpoint`).
- La estrategia de sesión es independiente del proveedor (ADR 0004).
- Keycloak queda como proveedor de ejemplo en `compose/`.

## Consecuencias

- El front descubre los proveedores con `GET /api/auth/v1/providers` y no hardcodea ninguno.
- Agregar un proveedor implica implementar la interfaz de proveedor en auth-bff y registrarlo.
- Vincular por email exige confiar en que el IdP verifica el email (flag configurable por instancia).
