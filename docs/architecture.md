# Arquitectura de Konnectere

Konnectere es una plataforma genérica de micro frontends (MFE) para sistemas internos (ERP, CRM, backoffice).
Cada MFE es un paquete npm que exporta un manifest `KonnectereModule`; el shell los compone. Cada MFE tiene su
propio BFF NestJS. Decisiones en [`docs/adr`](./adr).

## Diagrama

```mermaid
flowchart LR
  Browser["Browser"] --> Ingress["Ingress / nginx<br/>enruta por prefijo"]
  Ingress -->|"/"| Shell["konnectere-shell<br/>(estático, SPA)"]
  Ingress -->|"/api/auth/v1"| AuthBff["auth-bff"]
  Ingress -->|"/api/admin/v1"| AdminBff["admin-bff"]
  Ingress -->|"/api/crm/v1"| CrmBff["crm-bff"]

  Shell -. "import build-time (npm)<br/>o Module Federation opcional" .-> Mfes["auth-web · admin-web · crm-web<br/>(MFEs, contrato KonnectereModule)"]
  Mfes -. "usa" .-> UI["konnectere-ui<br/>(design system)"]

  AuthBff -->|"OIDC (code + PKCE)"| Keycloak[("Keycloak")]
  AuthBff -->|"escribe sesión knx:sess:sid"| Redis[("Redis")]
  AdminBff -->|"lee sesión"| Redis
  CrmBff -->|"lee sesión"| Redis
  AdminBff -->|"Admin API"| Keycloak
  AuthBff --> PgAuth[("Postgres<br/>konnectere_auth")]
  AdminBff --> PgAdmin[("Postgres<br/>konnectere_admin")]
  CrmBff --> PgCrm[("Postgres<br/>konnectere_crm")]
```

## Flujo de autenticación

1. El browser inicia login contra `/api/auth/v1/login`; `auth-bff` redirige a Keycloak (OIDC, cliente confidencial).
2. Al volver, `auth-bff` intercambia el código, guarda usuario/roles/permisos/tokens en Redis (`knx:sess:<sid>`) y emite
   `knx_sid` (httpOnly, Secure, SameSite=Lax) y `knx_csrf` (legible, double-submit).
3. Cada request a un BFF lleva la cookie; `SessionGuard` (de `bff-kit`) carga la sesión desde Redis. El token jamás
   llega al browser.
4. En métodos no seguros el front envía `X-CSRF-Token`; `CsrfGuard` lo compara con la cookie.
5. `@RequirePermissions('crm:contacts.read')` autoriza; `platform:admin` concede todo.

## Contratos transversales

| Aspecto      | Contrato                                                     |
| ------------ | ------------------------------------------------------------ |
| Rutas de API | `/api/<modulo>/v1/...`                                       |
| Errores      | `application/problem+json` (RFC 9457)                        |
| Correlación  | header `X-Request-Id`                                        |
| Permisos     | `<modulo>:<recurso>.<accion>`, superpermiso `platform:admin` |
| Sesión       | cookie `knx_sid` + Redis; CSRF `knx_csrf` / `X-CSRF-Token`   |

## Piezas de este repo

- `packages/contracts`: manifest, permisos, HTTP, eventos, registro de remotes, problem details.
- `packages/bff-kit`: módulos y guards NestJS para los BFFs.
- `packages/{eslint-config,tsconfig,prettier-config,commitlint-config}`: configuración compartida.
- `templates/`: CI/CD, Docker, k8s, docs y reglas de agentes que cada repo copia con `scripts/sync-templates.mjs`.
- `compose/`: Postgres, Redis, Keycloak (realm `konnectere`) y Mailpit para desarrollo.
