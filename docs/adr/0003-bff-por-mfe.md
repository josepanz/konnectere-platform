---
status: aceptado
date: 2026-12-11
deciders: José Panza
---

# 0003. Un BFF por MFE y sin BFF de shell

## Contexto y problema

Los MFEs necesitan una API adaptada a su UI y aislar el token del browser.

## Decisión

- Cada MFE (`auth`, `admin`, `crm`) tiene su BFF NestJS propio bajo `/api/<modulo>/v1/...`; el ingress enruta por prefijo.
- **No hay BFF del shell**: el shell es un host estático sin datos propios.
- Se reabre esta decisión si aparecen necesidades transversales con estado (notificaciones, preferencias de usuario).
- Los BFFs comparten utilidades vía `@konnectere/bff-kit` (sesión, guards, CSRF, request-id, problem+json).

## Consecuencias

- Equipos autónomos y despliegues independientes; superficie de ataque acotada por módulo.
- Más servicios que operar; el kit compartido evita duplicar la lógica de seguridad.
