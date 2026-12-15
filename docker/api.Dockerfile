# syntax=docker/dockerfile:1
# Build from the repository root:
#   docker build -f docker/api.Dockerfile -t hrms-api .
#
# Default target runs the API. Migrations:
#   docker build -f docker/api.Dockerfile --target migrate -t hrms-api-migrate .

FROM node:22-bookworm-slim AS base
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
RUN corepack enable
WORKDIR /app

FROM base AS deps
ENV NODE_ENV=development
RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 make g++ openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*
# Prisma generate runs on @hrms/api postinstall and requires a URL in config,
# not a live database.
ENV DATABASE_URL="mysql://hrms:hrms@127.0.0.1:3306/hrms"
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml turbo.json ./
COPY apps/api/package.json apps/api/prisma.config.ts ./apps/api/
COPY apps/api/prisma ./apps/api/prisma
COPY apps/web/package.json ./apps/web/
COPY apps/superadmin/package.json ./apps/superadmin/
COPY packages/types/package.json ./packages/types/
COPY packages/services/package.json ./packages/services/
COPY packages/snackbar/package.json ./packages/snackbar/
COPY packages/ui/package.json ./packages/ui/
COPY packages/config ./packages/config
RUN pnpm install --frozen-lockfile

FROM deps AS build
COPY . .
RUN pnpm --filter @hrms/api build \
  && pnpm --filter=@hrms/api deploy --prod --legacy /out \
  && cp -R apps/api/dist /out/dist \
  && cp -R apps/api/src/generated/. /out/dist/generated/ \
  && cp -R apps/api/assets /out/ \
  && cp -R apps/api/prisma /out/prisma \
  && cp apps/api/prisma.config.ts /out/prisma.config.ts

FROM deps AS migrate
ENV NODE_ENV=production
WORKDIR /app/apps/api
COPY --from=build /app/apps/api/prisma ./prisma
COPY --from=build /app/apps/api/prisma.config.ts ./prisma.config.ts
CMD ["pnpm", "exec", "prisma", "migrate", "deploy"]

# Last stage is the default `docker build` target — keep this as the API.
FROM node:22-bookworm-slim AS api
ENV NODE_ENV=production
ENV PORT=4000
WORKDIR /app
RUN apt-get update \
  && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/* \
  && mkdir -p /app/uploads \
  && chown -R node:node /app
COPY --from=build --chown=node:node /out/ ./
USER node
EXPOSE 4000 2525
CMD ["node", "dist/main.js"]
