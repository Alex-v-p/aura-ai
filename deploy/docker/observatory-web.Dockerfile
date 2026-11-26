# syntax=docker/dockerfile:1.7.1@sha256:a57df69d0ea827fb7266491f2813635de6f17269be881f696fbfdf2d83dda33e

# Base image refs mirror deploy/images.env and are overridable as build args.
ARG NODE_IMAGE=node:24.8.0-bookworm-slim@sha256:cadbfafeb6baf87eaaffa40b3640209c4b7fd38cebde65059d15bc39cd636b85
ARG PLAYWRIGHT_IMAGE=mcr.microsoft.com/playwright:v1.63.0-noble@sha256:eff16c30e6f3f4af0a03fa4b706120d5e9b0891c344a27d64559aff5900a4a27
ARG NGINX_IMAGE=nginx:1.29.2-alpine@sha256:61e01287e546aac28a3f56839c136b31f590273f3b41187a36f46f6a03bbfe22
ARG PNPM_VERSION=12.5.0

FROM ${NODE_IMAGE} AS base

ARG PNPM_VERSION
ENV CI=true

RUN npm install --global --ignore-scripts "pnpm@${PNPM_VERSION}" \
    && pnpm --version

WORKDIR /workspace

FROM base AS dependencies

# Dependencies before sources: the workspace has a single root importer, so
# these manifests fully determine node_modules and the install layer survives
# source edits. The pnpm store lives in a BuildKit cache mount, never the image.
COPY frontend/package.json frontend/pnpm-lock.yaml frontend/pnpm-workspace.yaml ./frontend/
RUN --mount=type=cache,id=aura-pnpm-store,target=/pnpm-store \
    pnpm --dir frontend install --frozen-lockfile --store-dir /pnpm-store

COPY frontend/ ./frontend/

FROM dependencies AS build

RUN pnpm --dir frontend exec nx build observatory-web --configuration=production

FROM ${NGINX_IMAGE} AS runtime

COPY deploy/docker/observatory-web.nginx.conf /etc/nginx/nginx.conf
COPY --from=build --chown=nginx:nginx /workspace/frontend/dist/apps/observatory-web/browser/ /usr/share/nginx/html/

USER nginx
EXPOSE 8080

HEALTHCHECK --interval=10s --timeout=3s --retries=5 --start-period=5s \
  CMD wget --quiet --output-document=- http://127.0.0.1:8080/healthz | grep -q '^ok$'

ENTRYPOINT ["nginx"]
CMD ["-g", "daemon off;"]
