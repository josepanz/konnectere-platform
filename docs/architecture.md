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
  Ingress -->|"/api/content/v1 (SSE)"| ContentSvc["content<br/>(centro de notificaciones + API M2M)"]

  Shell -. "import build-time (npm)<br/>o Module Federation opcional" .-> Mfes["auth-web · admin-web · crm-web · content-web<br/>(MFEs, contrato KonnectereModule)"]
  Mfes -. "usa" .-> UI["konnectere-ui<br/>(design system)"]

  AuthBff -->|"OIDC (code + PKCE) o login local"| Idp[("Proveedores de identidad<br/>(Keycloak, Auth0, Google, Entra ID… / usuarios propios)")]
  AuthBff -->|"estrategia redis: escribe knx:sess:sid"| Redis[("Redis")]
  AdminBff -->|"lee sesión (redis) o descifra cookie (jwt)"| Redis
  CrmBff -->|"lee sesión (redis) o descifra cookie (jwt)"| Redis
  AdminBff -->|"Admin API del IdP (si aplica)"| Idp
  ContentSvc -->|"lee sesión"| Redis
  ContentSvc --> PgContent[("Postgres<br/>konnectere_content")]
  CrmBff -. "M2M /internal (X-Api-Key)" .-> ContentSvc
  AdminBff -. "M2M /internal (X-Api-Key)" .-> ContentSvc
  ContentSvc --> Channels[("SMTP · SMS HTTP · Web Push/FCM")]
  AuthBff --> PgAuth[("Postgres<br/>konnectere_auth")]
  AdminBff --> PgAdmin[("Postgres<br/>konnectere_admin")]
  CrmBff --> PgCrm[("Postgres<br/>konnectere_crm")]
```

## Flujo de autenticación

1. El browser consulta `/api/auth/v1/providers` y elige un proveedor: OIDC genérico (`/login/:providerId`, cualquier
   issuer con discovery) o local (`POST /login/local`). Ver ADR 0009.
2. `auth-bff` resuelve usuario y permisos y escribe la sesión con la estrategia configurada (`SESSION_STRATEGY`,
   ADR 0004): `redis` (cookie opaca, `knx:sess:<sid>`) o `jwt` (cookie JWE stateless). Emite `knx_sid` (httpOnly,
   Secure, SameSite=Lax) y `knx_csrf` (legible, double-submit).
3. Cada request a un BFF lleva la cookie; `SessionGuard` (de `bff-kit`) carga la sesión con la misma estrategia. El
   token del IdP jamás llega al browser.
4. En métodos no seguros el front envía `X-CSRF-Token`; `CsrfGuard` lo compara con la cookie.
5. `@RequirePermissions('crm:contacts.read')` autoriza; `platform:admin` concede todo.

## Servicio de contenido

`konnectere-content` envía email, SMS y push por providers configurables y aloja el centro de notificaciones del shell
(SSE con fan-out por Redis). Es a la vez BFF del shell (sesión + CSRF) y API M2M interna para los demás servicios
(`X-Api-Key`, idempotencia, ledger). Ver [ADR 0010](./adr/0010-servicio-de-contenido-y-notificaciones.md).

## Mapa de repos (11)

`konnectere-platform`, `konnectere-ui`, `konnectere-shell`, `konnectere-auth-web`, `konnectere-auth-bff`,
`konnectere-admin-web`, `konnectere-admin-bff`, `konnectere-crm-web`, `konnectere-crm-bff`, `konnectere-content`,
`konnectere-content-web`.

## Contratos transversales

| Aspecto        | Contrato                                                                       |
| -------------- | ------------------------------------------------------------------------------ |
| Rutas de API   | `/api/<modulo>/v1/...`                                                         |
| Errores        | `application/problem+json` (RFC 9457)                                          |
| Correlación    | header `X-Request-Id`                                                          |
| Permisos       | `<modulo>:<recurso>.<accion>`, superpermiso `platform:admin`                   |
| Sesión         | cookie `knx_sid` + Redis; CSRF `knx_csrf` / `X-CSRF-Token`                     |
| Notificaciones | `Notification`, `NOTIFICATION_ROUTES` y eventos `notifications:*` en contracts |
| M2M            | `X-Api-Key` (hash SHA-256 en `SERVICE_API_KEYS`), `ServiceAuthGuard`           |

## Piezas de este repo

- `packages/contracts`: manifest, permisos, HTTP, eventos, registro de remotes, problem details.
- `packages/bff-kit`: módulos y guards NestJS para los BFFs.
- `packages/{eslint-config,tsconfig,prettier-config,commitlint-config}`: configuración compartida.
- `templates/`: CI/CD, Docker, k8s, docs y reglas de agentes que cada repo copia con `scripts/sync-templates.mjs`.
- `compose/`: Postgres, Redis, Keycloak (realm `konnectere`) y Mailpit para desarrollo.
