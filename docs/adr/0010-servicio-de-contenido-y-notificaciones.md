---
status: aceptado
date: 2026-12-12
deciders: José Panza
---

# 0010. Servicio de contenido y centro de notificaciones

## Contexto y problema

Varios módulos necesitan comunicar algo a una persona: un email de bienvenida, un SMS con un código, un push, o un aviso
dentro de la aplicación. Si cada BFF integra su propio proveedor se duplican plantillas, credenciales y reintentos, y no
hay trazabilidad común. Además el shell necesita un **centro de notificaciones** por usuario (campana, contador, tiempo
real) que no pertenece a ningún dominio en particular.

## Decisión

`konnectere-content` es **un solo servicio con dos caras** (puerto 3004, prefijo `/api/content/v1`):

1. **BFF del centro de notificaciones del shell** (ADR 0003: un BFF por MFE; aquí el "MFE" es el widget del shell,
   `konnectere-content-web` administra plantillas y ledger). Autentica con la sesión de `bff-kit` (cookie `knx_sid`,
   CSRF en mutaciones) y expone `/notifications/me/*` y `/push/*` con el contrato de `@konnectere/contracts`.
2. **API M2M interna** (`/internal/*`) para que otros servicios (los BFFs) envíen mensajes. Autentica con
   `ServiceAuthGuard` (`X-Api-Key` comparada en tiempo constante contra hashes SHA-256 de `SERVICE_API_KEYS`). No es
   alcanzable desde el ingress público: sólo dentro del cluster/red de servicios.

Es el mismo servicio porque ambas caras comparten el modelo (el canal `inbox` de un mensaje M2M **es** una
notificación de usuario) y el fan-out en tiempo real; separarlos obligaría a un bus entre ambos sin beneficio.

### Canales y providers

Cada canal define un puerto (`ChannelProvider`) y un registro configurable por entorno, sin atarse a un proveedor:

| Canal   | Providers                                                         | Variable                           |
| ------- | ----------------------------------------------------------------- | ---------------------------------- |
| `email` | `smtp` (nodemailer; en dev, Mailpit), `log`                       | `EMAIL_PROVIDERS` (lista ordenada) |
| `sms`   | `http` genérico (URL, método, headers, plantilla JSON), `log`     | `SMS_PROVIDERS`                    |
| `push`  | `webpush` (VAPID), `fcm` (opcional, requiere credenciales), `log` | `PUSH_PROVIDERS`                   |
| `inbox` | centro de notificaciones (siempre activo)                         | -                                  |

La lista es un **fallback ordenado**: si el primer provider falla se intenta el siguiente; el ledger registra cuál
entregó. Agregar un provider es implementar la interfaz y registrarla (ver README del servicio).

### Ledger, idempotencia y contenido

- Todo mensaje M2M queda en un **ledger** (`message`) con estados `PENDING`, `ACCEPTED`, `REJECTED`, `UNAVAILABLE`.
- `Idempotency-Key` por servicio origen: mismo contenido (hash) devuelve el resultado ya guardado; contenido distinto
  con la misma clave responde `409`.
- `contentPolicy`: `NONE` (sólo hash y metadatos) o `AUDIT` (contenido cifrado con AES-256-GCM, `keyId` para rotación y
  TTL de retención; una purga programada con advisory lock de Postgres elimina el vencido). El contenido descifrado
  sólo se muestra con un permiso específico (`content:messages.read-content`).
- Las plantillas (`template` + `layout` por marca) usan placeholders `{{clave}}` escapados por contexto (HTML-escape en
  el cuerpo HTML; CR/LF prohibido en el asunto) para evitar inyección de cabeceras y XSS.

### Tiempo real: SSE en lugar de WebSocket

El flujo es **unidireccional servidor -> cliente** (nueva notificación, leída, contador). SSE sobre HTTP corre con la
cookie de sesión tal cual, reconecta solo (`EventSource`), atraviesa el ingress sin protocolo adicional y no necesita
negociar auth en el upgrade. WebSocket aportaría bidireccionalidad que no se necesita. El fan-out entre réplicas va por
**Redis pub/sub**; si `SESSION_STRATEGY=jwt` y no hay Redis, el SSE es local a la instancia (una notificación creada en
otra réplica no llega en vivo; el cliente la ve al refrescar). Heartbeat cada 25 s y, en k8s,
`proxy-buffering off` y timeouts largos en el ingress.

### Push: Web Push (VAPID) y FCM opcional

Web Push con claves VAPID es estándar, sin dependencia de un proveedor y funciona con el service worker del shell.
FCM se habilita sólo si hay credenciales (para móviles). Las suscripciones se guardan por usuario
(`push_subscription`); un endpoint que responde 404/410 se elimina.

## Consecuencias

- Los demás servicios no conocen SMTP, proveedores de SMS ni VAPID: sólo llaman a `/internal/messages`.
- El shell recibe notificaciones en vivo con un único `EventSource` y el contrato de `@konnectere/contracts`
  (`Notification`, `NOTIFICATION_ROUTES`, eventos `notifications:*`).
- Hay un punto único a operar y escalar; la purga y el fan-out toleran varias réplicas (advisory lock, Redis).
- Costo: el servicio concentra credenciales de canales; se mitiga con `SERVICE_API_KEYS` por servicio, redacción de
  logs y cifrado del contenido auditado.
