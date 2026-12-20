# @konnectere/allinone

Host "todo en un proceso": monta varios BFF de Konnectere (su `createApp` de `<paquete>/app`) en un solo servidor HTTP y
puerto, cada uno con su entorno aislado (`<MOD>__*`), Redis compartido, health agregado (`/health`, `/health/ready`),
apagado ordenado y, opcionalmente, el shell estático (`ALLINONE_SERVE_SHELL`).

```bash
ALLINONE_MODULES=auth,admin,content AUTH__DATABASE_URL=... ADMIN__DATABASE_URL=... CONTENT__DATABASE_URL=... \
  REDIS_URL=redis://localhost:6379 knx-allinone
```

Guía completa (variables, API, despliegue, variante de una sola base): `docs/guide/allinone.md` de konnectere-platform.
Ejemplos de imagen, compose y k8s: `deploy/` (no se publican con el paquete).
