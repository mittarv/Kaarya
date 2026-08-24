# HRMS

Open-source, multi-entity Human Resource Management System. Self-hostable, AGPL-3.0.

> Status: early scaffold. The tenancy and access-control model is settled and the
> toolchain builds end to end; the feature work described below is in progress.

## The model

Three levels of scope, which is what makes multi-country payroll and compliance
tractable later:

- **Instance** — one server installation, configured by an instance admin
  through a separate admin app ("god mode"): SMTP defaults, sign-in providers,
  whether users may create organizations.
- **Organization** — a customer account, addressed by path as `/:orgSlug`.
- **Entity** — a legal employer inside an organization. A group operating an
  Indian private limited company and a US corporation is one organization with
  two entities, each with its own currency, timezone, fiscal year and statutory
  registrations. Every HR record belongs to an entity.

Access control is permission-based rather than role-based at the point of
enforcement: routes require permission keys such as `entity:create`, while roles
are per-organization bundles of those keys. That means customers can define
their own roles without any change to route handlers.

## Layout

```
apps/
  api      Express 5 + Prisma 7 + MySQL 8
  web      Organization app (React 19, Vite, React Router, TanStack Query)
  admin    Instance administration app
packages/
  config   Shared tsconfig and Tailwind design tokens
  types    Wire types shared by the API and both frontends
  services Shared API client
```

## Getting started

Requires Node 22+, pnpm 11+, and Docker.

```bash
pnpm install
docker compose up -d

cp apps/api/.env.example apps/api/.env
# Then fill in the two secrets it asks for:
#   openssl rand -base64 48   -> JWT_SECRET
#   openssl rand -hex 32      -> CONFIG_ENCRYPTION_KEY

pnpm db:migrate
pnpm db:seed
pnpm dev
```

| Service        | URL                   |
| -------------- | --------------------- |
| Organization   | http://localhost:3000 |
| Administration | http://localhost:3001 |
| API            | http://localhost:4000 |
| Mail catcher   | http://localhost:8025 |

Opening the organization app shows whether the web, API and database layers are
all reachable, which is the quickest way to confirm a working setup.

If one of those ports is already taken, the dev servers fail immediately rather
than quietly moving to the next free port, because drifting would put the web app
on the admin app's port and break both the proxy and the API's CORS origins.
Override them instead:

```bash
WEB_PORT=3100 ADMIN_PORT=3101 API_PORT=4000 pnpm dev
```

`PORT` in `apps/api/.env` sets the API's own port; `API_PORT` tells the two
frontends where to proxy. Note that macOS binds port 5000 to AirPlay Receiver,
which is why the API defaults to 4000.

## Commands

```bash
pnpm dev            # every app in watch mode
pnpm build          # build everything
pnpm check          # format, lint and typecheck
pnpm fix            # autofix formatting and lint
pnpm db:migrate     # create and apply a migration
pnpm db:studio      # browse the database
```

## Licence

AGPL-3.0-only. See [LICENSE](./LICENSE).
