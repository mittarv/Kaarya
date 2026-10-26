<div align="center">
  <h1>Kaarya</h1>

  <p>
    Open-source, self-hostable Human Resource Management System.
    One install, many organizations. AGPL-3.0.
  </p>
</div>

This is the **monorepo**. The API, organization app, and instance superadmin app live here. Do not use the older `hrms-backend` / `hrms-frontend` trees for new work.

## Who signs in where

One public URL for the whole instance (Plane-style paths):

| Path                | App                                     | Who                                             |
| ------------------- | --------------------------------------- | ----------------------------------------------- |
| `/superadmin`       | Instance superadmin (`apps/superadmin`) | First-run Google signup, then platform settings |
| `/{orgSlug}`        | Organization app (`apps/web`)           | Org **admin** (CEO), HR, and employees          |
| `/`                 | Organization app                        | Sign in to a workspace                          |
| `/god`, `/god-mode` | Redirects to `/superadmin`              | Legacy instance admin paths                     |
| `/api`, `/uploads`  | API (`apps/api`)                        | Shared HTTP API (same origin)                   |

**Superadmin** is the person who ran this install. **Admin** is the organization owner inside a customer workspace. Those are different roles — that is why the instance app is not called admin.

In local dev, `pnpm dev` runs both frontends; the organization app on port 3000 proxies `/superadmin` to the superadmin dev server on 3001 so paths match production.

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

Org Admin "Sign in with Google" uses the shared relay in
[mittarv/hrms-google-auth-relay](https://github.com/mittarv/hrms-google-auth-relay)
(separate deploy). Point `GOOGLE_AUTH_RELAY_URL` / `GOOGLE_AUTH_RELAY_ISSUER_URL`
at that service (hosted: `https://hrms-google-auth.mitarv.com`). Entity employee
Google sign-in stays in this monorepo.

### Redirect URIs — what you actually register

| Path                                            | Who registers a Google Cloud redirect URI?                                                           |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| **Org Admin via shared relay (default)**        | **Nobody on your install.** Only the relay registers `{relay}/auth/google/callback` once.            |
| **Org Admin via own OAuth** (Authentication UI) | You — once — add `{SUPERADMIN_APP_URL}/auth/complete` to _your_ Google client.                       |
| **Entity employee Google**                      | You — once — add `{WEB_APP_URL}/login/google/callback` to that entity’s (or instance) Google client. |

You do **not** add a new redirect URI on every login or for every open-source clone.
Clear own Org Admin credentials anytime to fall back to the shared relay.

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

| Service      | URL                                                              |
| ------------ | ---------------------------------------------------------------- |
| Organization | http://localhost:3000                                            |
| Superadmin   | http://localhost:3000/superadmin (proxied from port 3001 in dev) |
| API          | http://localhost:4000                                            |
| Auth relay   | http://localhost:4300 (clone `mittarv/hrms-google-auth-relay`)   |
| Mail catcher | http://localhost:8025                                            |

Open **/superadmin** first. Sign up with Google; that account becomes the organization superadmin. Then add an entity. Org admin, HR, and employees sign in at `/` and land on `/{orgSlug}`.

If a port is already taken, the dev servers fail immediately instead of drifting onto another app’s port:

```bash
WEB_PORT=3100 SUPERADMIN_PORT=3101 API_PORT=4000 pnpm dev
```

`PORT` in `apps/api/.env` is the API’s own port. `API_PORT` tells both frontends where to proxy. macOS binds port 5000 to AirPlay Receiver, which is why the API defaults to 4000.

## Docker images

Build from the repository root. The frontend image serves the organization app at `/` and instance superadmin at `/superadmin` on one host. Put `/api` and `/uploads` on the same host in your reverse proxy.

```bash
docker build -f docker/api.Dockerfile --target api -t hrms-api .
docker build -f docker/api.Dockerfile --target migrate -t hrms-api-migrate .
docker build -f docker/frontend.Dockerfile -t hrms-frontend .
```

The API needs `DATABASE_URL`, `JWT_SECRET`, `WEB_APP_URL`, and `SUPERADMIN_APP_URL` at runtime. Use the same origin for both app URLs, e.g. `WEB_APP_URL=https://hrms.example.com` and `SUPERADMIN_APP_URL=https://hrms.example.com/superadmin`.

**Logo storage:** defaults to local disk under `/app/uploads` (mount a volume in Docker/Kubernetes). For production object storage — Google Cloud Storage, AWS S3, MinIO, and other S3-compatible providers — set `STORAGE_DRIVER=s3` and the `S3_*` variables. See [`docs/storage.md`](docs/storage.md). With local storage, run one API replica unless the upload volume supports multi-node attach.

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
