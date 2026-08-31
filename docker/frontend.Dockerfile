# syntax=docker/dockerfile:1
# Build from the repository root.
# Organization app:
#   docker build -f docker/frontend.Dockerfile --build-arg HRMS_APP=web -t hrms-web .
# Superadmin:
#   docker build -f docker/frontend.Dockerfile --build-arg HRMS_APP=superadmin -t hrms-superadmin .
#
# Bake public URLs used in the SPA (cross-app links). /api is same-origin and
# is not baked in — put /api and /uploads on the same host in your reverse proxy.

FROM node:22-bookworm-slim AS build
ARG HRMS_APP=web
ARG VITE_ORG_APP_URL=http://localhost:3000
ARG VITE_SUPERADMIN_APP_URL=http://localhost:3001
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
ENV VITE_ORG_APP_URL=$VITE_ORG_APP_URL
ENV VITE_SUPERADMIN_APP_URL=$VITE_SUPERADMIN_APP_URL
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
RUN if [ "$HRMS_APP" = "superadmin" ]; then \
      pnpm --filter @hrms/superadmin build; \
    else \
      pnpm --filter @hrms/web build; \
    fi \
  && mkdir -p /out \
  && cp -R "apps/${HRMS_APP}/dist/." /out/

FROM nginxinc/nginx-unprivileged:1.27-alpine
COPY docker/nginx/spa.conf /etc/nginx/conf.d/default.conf
COPY --from=build /out/ /usr/share/nginx/html
EXPOSE 8080
