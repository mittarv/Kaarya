<div align="center">
  <img src="https://mittarvtesting.blob.core.windows.net/mittarv-icons/mittarv-logo-horizontal-coloured.png" alt="MittArv HRMS" width="280" />

  <h1>MittArv HRMS</h1>

  <p>
    Open-source, self-hostable Human Resource Management System.
    One install, many organizations. AGPL-3.0.
  </p>
</div>

This is the **monorepo**. The API, organization app, and instance superadmin app live here. Do not use the older `hrms-backend` / `hrms-frontend` trees for new work.

## Who signs in where

| App                                | Port | Who                                                               |
| ---------------------------------- | ---- | ----------------------------------------------------------------- |
| **Superadmin** (`apps/superadmin`) | 3001 | Instance superadmin — first-run setup, SMTP, create organizations |
| **Organization** (`apps/web`)      | 3000 | Org **admin** (CEO), HR, and employees                            |
| **API** (`apps/api`)               | 4000 | Shared HTTP API                                                   |

**Superadmin** is the person who ran this install. **Admin** is the organization owner inside a customer workspace. Those are different roles — that is why the instance app is not called admin.

## Layout

```
apps/
  api         Express 5 + Prisma 7 + MySQL 8
  web         Organization app (React 19, Vite)
  superadmin  Instance superadmin app
packages/
  config      Shared tsconfig and design tokens
  types       Wire types shared by the API and both frontends
  services    Shared API client
```

## Getting started

Requires Node 22+ and pnpm 11+. MySQL can be the Docker service below or an existing database.

```bash
pnpm install
docker compose up -d

cp apps/api/.env.example apps/api/.env
# Set DATABASE_URL and JWT_SECRET (at least 16 characters).
#   openssl rand -base64 48   -> JWT_SECRET

pnpm db:migrate
pnpm dev
```

| Service      | URL                   |
| ------------ | --------------------- |
| Organization | http://localhost:3000 |
| Superadmin   | http://localhost:3001 |
| API          | http://localhost:4000 |
| Mail catcher | http://localhost:8025 |

Open **superadmin** first. Create the instance superadmin, then add an organization. Org admin, HR, and employees sign in on the organization app.

If a port is already taken, the dev servers fail immediately instead of drifting onto another app’s port:

```bash
WEB_PORT=3100 SUPERADMIN_PORT=3101 API_PORT=4000 pnpm dev
```

`PORT` in `apps/api/.env` is the API’s own port. `API_PORT` tells both frontends where to proxy. macOS binds port 5000 to AirPlay Receiver, which is why the API defaults to 4000.

## Docker images

Build from the repository root. The organization and superadmin apps call `/api` and `/uploads` on the **same host** as the page — put those paths on the API in your reverse proxy. Do not bake an API hostname into the frontend.

```bash
docker build -f docker/api.Dockerfile --target api -t hrms-api .
docker build -f docker/api.Dockerfile --target migrate -t hrms-api-migrate .

docker build -f docker/frontend.Dockerfile \
  --build-arg HRMS_APP=web \
  --build-arg VITE_SUPERADMIN_APP_URL=https://hrms-admin.example.com \
  -t hrms-web .

docker build -f docker/frontend.Dockerfile \
  --build-arg HRMS_APP=superadmin \
  --build-arg VITE_ORG_APP_URL=https://hrms.example.com \
  -t hrms-superadmin .
```

The API needs `DATABASE_URL`, `JWT_SECRET`, `WEB_APP_URL`, and `SUPERADMIN_APP_URL` at runtime. Logos are written under `/app/uploads` — mount a volume there until you use object storage. Run one API replica if you use that disk.

Apply migrations before the first API start:

```bash
docker run --rm -e DATABASE_URL="$DATABASE_URL" hrms-api-migrate
```

## Commands

```bash
pnpm dev            # API, organization app, and superadmin in watch mode
pnpm build          # build everything
pnpm check          # format, lint and typecheck
pnpm fix            # autofix formatting and lint
pnpm db:migrate     # create and apply a migration
pnpm db:studio      # browse the database
```

## Licence

AGPL-3.0-only. See [LICENSE](./LICENSE).
