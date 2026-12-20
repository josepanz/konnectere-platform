# syntax=docker/dockerfile:1.7
# Imagen allinone (free tier): un proceso Node, un puerto, varios BFF + (opcional) el shell estático.
# Cada BFF se copia TAL CUAL de su imagen publicada (dist + node_modules + package.json) a /app/modules/<id>: no hace falta
# publicar los BFF como paquetes y cada uno conserva sus dependencias (Prisma, etc.). El host es @konnectere/allinone.
#
#   docker build -f packages/allinone/deploy/Dockerfile packages/allinone/deploy \
#     --secret id=npm_token,env=NPM_TOKEN \
#     --build-arg AUTH_IMAGE=ghcr.io/acme/acme-auth-bff:0.1.0 \
#     --build-arg ADMIN_IMAGE=ghcr.io/acme/acme-admin-bff:0.1.0 \
#     --build-arg CONTENT_IMAGE=ghcr.io/acme/acme-content:0.1.0 \
#     --build-arg SHELL_IMAGE=ghcr.io/acme/acme-shell:0.1.0 \
#     -t ghcr.io/acme/acme-allinone:0.1.0
#
# Para otro BFF (crm, un proxy): agregar su ARG, su etapa `FROM ${X_IMAGE} AS x` y su COPY, y sumarlo a ALLINONE_MODULES.
# Nunca `latest`: fijar versiones (o digests) de cada imagen.
ARG NODE_VERSION=24
ARG PNPM_VERSION=12.29.0
ARG AUTH_IMAGE
ARG ADMIN_IMAGE
ARG CONTENT_IMAGE
ARG SHELL_IMAGE

FROM ${AUTH_IMAGE} AS auth
FROM ${ADMIN_IMAGE} AS admin
FROM ${CONTENT_IMAGE} AS content
FROM ${SHELL_IMAGE} AS shell

# --- host: solo @konnectere/allinone (y su ioredis). El token va a /root/.npmrc de esta etapa y no pasa al runtime ---
FROM node:${NODE_VERSION}-alpine AS host
ARG PNPM_VERSION
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH
RUN corepack enable && corepack prepare pnpm@${PNPM_VERSION} --activate
WORKDIR /app
COPY host/package.json ./
RUN --mount=type=secret,id=npm_token \
    printf '@josepanz:registry=https://npm.pkg.github.com\n' >> /root/.npmrc; \
    if [ -f /run/secrets/npm_token ]; then \
      echo "//npm.pkg.github.com/:_authToken=$(cat /run/secrets/npm_token)" >> /root/.npmrc; \
    fi; \
    pnpm install --prod --ignore-scripts

# --- runtime: Node + tini ---
FROM node:${NODE_VERSION}-alpine AS runtime
RUN apk upgrade --no-cache && apk add --no-cache tini
WORKDIR /app
ENV NODE_ENV=production PORT=3000 \
    ALLINONE_MODULES=auth,admin,content \
    ALLINONE_MODULES_DIR=/app/modules \
    ALLINONE_SERVE_SHELL=/app/shell
COPY --from=host --chown=node:node /app/node_modules ./node_modules
COPY --from=host --chown=node:node /app/package.json ./package.json
COPY --from=auth --chown=node:node /app ./modules/auth
COPY --from=admin --chown=node:node /app ./modules/admin
COPY --from=content --chown=node:node /app ./modules/content
COPY --from=shell --chown=node:node /usr/share/nginx/html ./shell
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "node_modules/@konnectere/allinone/dist/cli.js"]
