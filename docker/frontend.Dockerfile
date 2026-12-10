# syntax=docker/dockerfile:1
# Build from the repository root.
# Single-host frontend (organization app + instance superadmin under /superadmin):
#   docker build -f docker/frontend.Dockerfile -t hrms-frontend .
#
# /api and /uploads are same-origin — put them on the same host in your reverse proxy.

FROM node:22-bookworm-slim AS build
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
ENV DATABASE_URL="mysql://hrms:hrms@127.0.0.1:3306/hrms"
RUN corepack enable
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml turbo.json ./
COPY apps/api/package.json apps/api/prisma.config.ts ./apps/api/
COPY apps/api/prisma ./apps/api/prisma
COPY apps/web/package.json ./apps/web/
COPY apps/superadmin/package.json ./apps/superadmin/
COPY packages ./packages
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm --filter @hrms/web build \
  && pnpm --filter @hrms/superadmin build \
  && mkdir -p /out/superadmin \
  && cp -R apps/web/dist/. /out/ \
  && cp -R apps/superadmin/dist/. /out/superadmin/

FROM nginxinc/nginx-unprivileged:1.27-alpine
COPY docker/nginx/spa.conf /etc/nginx/conf.d/default.conf
COPY --from=build /out/ /usr/share/nginx/html
EXPOSE 8080
