<a href="https://mittarv.com" title="Built by MittArv">
  <img align="right" src="./.github/assets/mittarv-logo.png" alt="MittArv" width="40" height="40" />
</a>

<div align="center">
  <a href="https://github.com/mittarv/hrms">
    <img src="./apps/web/public/brand/karya-logo.png" alt="Kaarya" height="68" />
  </a>

  <p>
    <strong>Open-source, self-hostable, multi-entity Human Resource Management System.</strong><br />
    One installation, multiple organizations — built by <a href="https://mittarv.com"><strong>MittArv</strong></a>.
  </p>

  <p>
    <a href="./LICENSE">
      <img src="https://img.shields.io/badge/License-AGPL--3.0-2563EB?style=flat-square" alt="License: AGPL-3.0" width="112" height="20" />
    </a>
    <a href="https://github.com/mittarv/hrms/actions/workflows/ci.yml">
      <img src="https://github.com/mittarv/hrms/actions/workflows/ci.yml/badge.svg" alt="CI" height="20" />
    </a>
    <a href="https://nodejs.org/">
      <img src="https://img.shields.io/badge/Node.js-22%2B-339933?style=flat-square&logo=nodedotjs&logoColor=white" alt="Node.js 22+" width="101" height="20" />
    </a>
    <a href="https://pnpm.io/">
      <img src="https://img.shields.io/badge/pnpm-11%2B-F69220?style=flat-square&logo=pnpm&logoColor=white" alt="pnpm 11+" width="91" height="20" />
    </a>
    <a href="https://www.mysql.com/">
      <img src="https://img.shields.io/badge/MySQL-8.4-4479A1?style=flat-square&logo=mysql&logoColor=white" alt="MySQL 8.4" width="93" height="20" />
    </a>
  </p>

  <p>
    <a href="#features">Features</a> ·
    <a href="#download--quick-start">Download &amp; Quick Start</a> ·
    <a href="#architecture">Architecture</a> ·
    <a href="#self-hosting-with-docker">Docker Deployment</a> ·
    <a href="#environment-variables">Configuration</a> ·
    <a href="#troubleshooting">Troubleshooting</a> ·
    <a href="#security">Security</a>
  </p>
</div>

<br clear="both" />

---

**Kaarya** is an open-source HRMS built so a single self-hosted deployment can power one company or an entire multi-entity group. Each entity gets isolated data, custom branding, role-based access control, configurable modules, and independent payroll, attendance, and leave workflows — all managed from one platform.

## Features

- **Multi-Entity Workspace Isolation** — Host multiple legal entities on one instance (`/{orgSlug}`), each with its own company profile, cost & revenue centers, branding, and tenant-scoped database queries.
- **Role & Permission Management (UAM)** — Permission-guarded APIs and column-level field sensitivity controls; customize permission bundles per entity without hardcoded role names.
- **Employee Lifecycle & Org Structure** — Directory, email invitations, onboarding & profile change requests, document/identity storage, departments, job roles, interactive org chart, and full exit management (clearance, notice period, and settlement).
- **Attendance, Shifts & Biometrics** — Shift scheduling, holiday calendars, daily attendance, CSV/Excel bulk import, regularizations & corrections, plus real-time **eSSL / ZKTeco** biometric device sync via ADMS push (`/iclock`).
- **Leave & Comp-Off Management** — Custom leave types, accrual/balance ledgers, approval workflows, and comp-off credit requests & usage tracking.
- **Payroll, Reimbursements & Statutory Compliance** — Salary grades, configurable CTC components & templates, monthly payroll runs, PDF payslips, Form 130 / tax documents, statutory schemes/filings, and expense reimbursements (in-house or external HTTPS pull sync).
- **Policies, Announcements & Rewards** — Entity handbooks, policy acknowledgements, announcements, centralized approvals inbox, notifications, and monthly Rewards & Recognition (nominations & voting).
- **Pluggable Storage & Auth** — Local disk or S3-compatible object storage (GCS, AWS S3, MinIO, Cloudflare R2), SMTP email, and Google OAuth sign-in.

---

## Download & Quick Start

### 1. Prerequisites

Make sure these are installed before starting:

- **Node.js `22+`** (CI runs on Node `24`) — [nodejs.org](https://nodejs.org/)
- **pnpm `11+`** — enable with `corepack enable`
- **Docker & Docker Compose** (recommended for local MySQL `8.4` and Mailpit) — [docker.com](https://www.docker.com/), or an existing MySQL `8.4` database

### 2. Download Kaarya

**Option A — Clone with Git (recommended):**

```bash
git clone https://github.com/mittarv/hrms.git
cd hrms
```

**Option B — Download ZIP directly:**

Download the source archive from [`github.com/mittarv/hrms/archive/refs/heads/main.zip`](https://github.com/mittarv/hrms/archive/refs/heads/main.zip), extract it, and open a terminal inside the extracted folder.

### 3. Install & Configure

```bash
# 1. Enable pnpm (if not already installed) and install dependencies
corepack enable
pnpm install

# 2. Start local MySQL 8.4 and Mailpit (email catcher)
docker compose up -d

# 3. Create your API env file (MySQL settings work out of the box with Docker above)
cp apps/api/.env.example apps/api/.env
```

Before starting the app, configure **Google sign-in** and (optionally) **local SMTP** in `apps/api/.env` — both are commented out in `.env.example`:

- **Google sign-in (required for first-run `/superadmin` signup):** Leaving both options unset disables the signup button on `/superadmin`. Pick one:
  - **Local auth relay (`http://localhost`):** Clone and run [`mittarv/hrms-google-auth-relay`](https://github.com/mittarv/hrms-google-auth-relay) on port `4300`, then uncomment:
    ```env
    GOOGLE_AUTH_RELAY_URL=http://localhost:4300
    GOOGLE_AUTH_RELAY_ISSUER_URL=http://localhost:4300
    ```
  - **Own Google Cloud OAuth client:** Uncomment `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`, and register `http://localhost:3000/superadmin/auth/complete` (plus `http://localhost:3000/login/google/callback` for employee sign-in) in Google Cloud Console.
- **Local email via Mailpit (optional):** To capture invites and notifications in Mailpit instead of leaving SMTP unconfigured, uncomment:
  ```env
  SMTP_HOST=localhost
  SMTP_PORT=1025
  SMTP_FROM_EMAIL=noreply@localhost
  SMTP_FROM_NAME=Kaarya HRMS
  ```

### 4. Migrate & Start Dev Servers

```bash
# Run database migrations (and optionally seed the country catalog)
pnpm db:migrate
pnpm db:seed

# Start the API, web app, and superadmin app in watch mode
pnpm dev
```

> **Production reminder:** Replace the placeholder `JWT_SECRET` in `apps/api/.env` with a strong random secret before deploying (`openssl rand -base64 48`).

### 5. Open Kaarya in Your Browser

In development, `apps/web` (`3000`) proxies `/superadmin` to `apps/superadmin` (`3001`) and `/api` to `apps/api` (`4000`) so paths match production:

| Service                 | Local URL                                                              | Purpose                                                                                                                     |
| ----------------------- | ---------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| **Instance Superadmin** | [`http://localhost:3000/superadmin`](http://localhost:3000/superadmin) | **Open first:** first-run Google signup, instance settings, and creating entities                                           |
| **Organization App**    | [`http://localhost:3000`](http://localhost:3000)                       | Entity login & workspace (`/{orgSlug}`) for Admin, HR, Finance, and Employees                                               |
| **Backend API**         | [`http://localhost:4000`](http://localhost:4000)                       | REST API & health check (`GET /health` or `GET /api/v1/health`)                                                             |
| **Mailpit (SMTP UI)**   | [`http://localhost:8025`](http://localhost:8025)                       | View invite & notification emails sent via `localhost:1025` (once `SMTP_*` above is enabled or configured in `/superadmin`) |
| **MySQL 8.4**           | `localhost:3306`                                                       | Default DB `hrms`, user `hrms`, password `hrms`                                                                             |

To use custom ports if `3000`, `3001`, or `4000` are busy (ports fail fast instead of drifting silently), update the API port and public callback URLs to match:

```bash
WEB_PORT=3100 SUPERADMIN_PORT=3101 API_PORT=4100 PORT=4100 \
  WEB_APP_URL=http://localhost:3100 \
  SUPERADMIN_APP_URL=http://localhost:3100/superadmin \
  APP_URL=http://localhost:3100 \
  pnpm dev
```

_(Kaarya API defaults to `4000` instead of `5000` to avoid macOS AirPlay Receiver conflicts. `PORT` sets the API's listening port, `API_PORT` tells the Vite proxies where to connect, and `WEB_APP_URL` / `SUPERADMIN_APP_URL` keep CORS and Google OAuth callbacks aligned with the chosen web port — you can also set `PORT`, `WEB_APP_URL`, `SUPERADMIN_APP_URL`, and `APP_URL` directly in `apps/api/.env`.)_

---

## Google Sign-In Configuration

Kaarya supports both a shared Google auth relay (zero per-install redirect URI setup in production) and your own Google Cloud OAuth credentials:

| Login Flow                               | Setup                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Org Admin via shared relay (default)** | **Production:** set `GOOGLE_AUTH_RELAY_URL=https://hrms-google-auth.mitarv.com` and `GOOGLE_AUTH_RELAY_ISSUER_URL=https://hrms-google-auth.mitarv.com`.<br />**Local dev (`http://localhost`):** clone and run [`mittarv/hrms-google-auth-relay`](https://github.com/mittarv/hrms-google-auth-relay) on port `4300` and point both env vars to `http://localhost:4300` (the hosted production relay rejects `http://localhost` callbacks). |
| **Org Admin via own Google OAuth**       | Set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` (or configure in the Superadmin Authentication UI) and register `{SUPERADMIN_APP_URL}/auth/complete` once in Google Cloud Console.                                                                                                                                                                                                                                                       |
| **Entity Employee Google Sign-In**       | Register `{WEB_APP_URL}/login/google/callback` once in the entity's (or instance's) Google Cloud OAuth client.                                                                                                                                                                                                                                                                                                                             |

### Settings Precedence

Environment variables always override instance database settings (and appear read-only in the Superadmin UI), while per-organization overrides live in the database:

```text
organization DB row  →  environment variable  →  instance DB row  →  not configured
```

---

## Architecture

### Tech Stack

| Layer                  | Technologies                                                           |
| ---------------------- | ---------------------------------------------------------------------- |
| **Backend API**        | Node.js 22+, TypeScript 7, Express 5, Prisma 7, Zod, Pino              |
| **Database**           | MySQL 8.4 (`utf8mb4`)                                                  |
| **Frontends**          | React 19, Vite, Tailwind CSS v4, TanStack Query, Zustand, React Router |
| **Monorepo & Tooling** | pnpm workspaces, Turborepo, oxlint, Prettier, Vitest                   |
| **Containers**         | Docker (API, migration runner, and Nginx SPA frontend)                 |

### Repository Layout

```text
.
├── apps/
│   ├── api          # Express 5 + Prisma 7 REST API & /iclock ADMS biometric endpoint
│   ├── web          # Organization app (Admin, HR, Finance, and Employees)
│   └── superadmin   # Instance superadmin app (first-run setup & platform settings)
├── packages/
│   ├── config       # Shared TypeScript configs & design tokens
│   ├── services     # Shared API client
│   └── types        # Wire types shared across API & frontends
├── docker/          # Production Dockerfiles (api, migrate, frontend) & Nginx SPA config
├── docs/            # Storage guide, design system, integration contracts & specs
└── docker-compose.yml
```

### Routing & Roles (`Who Signs In Where`)

All apps share one public origin:

| Path                | Target App                              | Who / Purpose                                                                |
| ------------------- | --------------------------------------- | ---------------------------------------------------------------------------- |
| `/superadmin`       | Instance Superadmin (`apps/superadmin`) | First-run Google signup, instance SMTP/OAuth defaults, organization creation |
| `/{orgSlug}`        | Organization App (`apps/web`)           | Workspace for an entity's **Admin**, **HR**, **Finance**, and **Employees**  |
| `/`                 | Organization App (`apps/web`)           | Workspace sign-in page                                                       |
| `/god`, `/god-mode` | Redirects to `/superadmin`              | Legacy superadmin path aliases                                               |
| `/api`, `/uploads`  | API (`apps/api`)                        | Backend HTTP API and locally served public logo uploads                      |
| `/iclock`           | API (`apps/api`)                        | eSSL / ZKTeco ADMS biometric machine push endpoint                           |

> **Superadmin vs. Organization Admin:** The **Superadmin** operates the Kaarya installation itself (infrastructure defaults and creating organizations). An **Admin** owns/administers a specific organization workspace. Those permissions are kept separate.

---

## Self-Hosting with Docker

Build production images from the repository root:

```bash
docker build -f docker/api.Dockerfile --target api -t hrms-api .
docker build -f docker/api.Dockerfile --target migrate -t hrms-api-migrate .
docker build -f docker/frontend.Dockerfile -t hrms-frontend .
```

1. **Apply database migrations** before starting the API:

   ```bash
   docker run --rm -e DATABASE_URL="$DATABASE_URL" hrms-api-migrate
   ```

2. **Start `hrms-api` (port `4000`) and `hrms-frontend` (port `8080`)** with at minimum:
   - `DATABASE_URL`
   - `JWT_SECRET` (16+ random characters)
   - `WEB_APP_URL` (e.g. `https://hrms.example.com`)
   - `SUPERADMIN_APP_URL` (same origin, e.g. `https://hrms.example.com/superadmin`)

3. **Configure your reverse proxy** on one origin:

   | Path               | Upstream             | Notes                                       |
   | ------------------ | -------------------- | ------------------------------------------- |
   | `/api`             | `hrms-api:4000`      | Application API                             |
   | `/iclock`          | `hrms-api:4000`      | Optional: eSSL / ZKTeco ADMS biometric push |
   | `/uploads`         | `hrms-api:4000`      | Required only when `STORAGE_DRIVER=local`   |
   | `/`, `/superadmin` | `hrms-frontend:8080` | Nginx SPA bundle                            |

4. **Configure persistent storage** (logos and private employee documents):
   - **`local` (default):** Mount a persistent volume at `/app/uploads` (single-replica API unless using an RWX volume).
   - **`s3` (recommended for multi-replica production):** Set `STORAGE_DRIVER=s3` and your `S3_*` variables for GCS, AWS S3, MinIO, or Cloudflare R2. See [`docs/storage.md`](./docs/storage.md).

---

## Environment Variables

See [`apps/api/.env.example`](./apps/api/.env.example) for an annotated template.

| Variable                                                                                                                         | Required  | Default                            | Description                                                                                         |
| -------------------------------------------------------------------------------------------------------------------------------- | --------- | ---------------------------------- | --------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`                                                                                                                   | Yes       | —                                  | MySQL URI (`mysql://user:pass@host:3306/db`), or set `DATABASE_HRMS_{USER,PASSWORD,HOST,PORT,NAME}` |
| `JWT_SECRET`                                                                                                                     | Yes       | —                                  | Token signing & secret encryption key (minimum 16 characters)                                       |
| `NODE_ENV`                                                                                                                       | No        | `development`                      | `development`, `test`, or `production`                                                              |
| `PORT`                                                                                                                           | No        | `4000`                             | API HTTP listening port                                                                             |
| `WEB_APP_URL`                                                                                                                    | No        | `http://localhost:3000`            | Public URL of the organization app (CORS & OAuth callbacks)                                         |
| `SUPERADMIN_APP_URL`                                                                                                             | No        | `http://localhost:3000/superadmin` | Public URL of the superadmin app                                                                    |
| `APP_URL`                                                                                                                        | No        | `WEB_APP_URL`                      | Fallback public app URL                                                                             |
| `GOOGLE_AUTH_RELAY_URL`                                                                                                          | No        | —                                  | Shared Google Auth relay URL (`https://hrms-google-auth.mitarv.com` or `http://localhost:4300`)     |
| `GOOGLE_AUTH_RELAY_ISSUER_URL`                                                                                                   | No        | `GOOGLE_AUTH_RELAY_URL`            | Expected JWT issuer / JWKS base URL for the relay                                                   |
| `GOOGLE_CLIENT_ID`                                                                                                               | No        | —                                  | Optional own Google OAuth client ID (overrides relay)                                               |
| `GOOGLE_CLIENT_SECRET`                                                                                                           | No        | —                                  | Optional own Google OAuth client secret                                                             |
| `SMTP_HOST` / `SMTP_PORT`                                                                                                        | No        | `smtp.gmail.com` / `587`           | Instance SMTP server (overrides Superadmin UI DB settings)                                          |
| `SMTP_USER` / `SMTP_PASS`                                                                                                        | No        | —                                  | SMTP credentials (`SMTP_USERNAME` / `SMTP_PASSWORD` also accepted)                                  |
| `SMTP_FROM_EMAIL` / `SMTP_FROM_NAME`                                                                                             | No        | `SMTP_USER` / `Kaarya`             | Sender email and display name                                                                       |
| `STORAGE_DRIVER`                                                                                                                 | No        | `local`                            | `local` or `s3`                                                                                     |
| `UPLOAD_ROOT`                                                                                                                    | No        | `uploads`                          | Local upload directory when `STORAGE_DRIVER=local`                                                  |
| `S3_BUCKET`, `S3_REGION`, `S3_ENDPOINT`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_PUBLIC_URL_BASE`, `S3_FORCE_PATH_STYLE` | When `s3` | —                                  | S3-compatible object storage configuration ([`docs/storage.md`](./docs/storage.md))                 |
| `BIOMETRIC_ADMS_HOST` / `BIOMETRIC_ADMS_HTTPS`                                                                                   | No        | —                                  | Explicit host (e.g. DNS-only HTTP hostname) displayed for eSSL ADMS setup                           |

---

## Troubleshooting

- **`pnpm: command not found`:** Run `corepack enable` (comes bundled with Node 22+).
- **`pnpm db:migrate` fails to connect to MySQL:** Make sure Docker is running and `docker compose ps` shows the `mysql` container as `healthy` before migrating.
- **Port `3000`, `3001`, or `4000` already in use:** Update `PORT`, `WEB_APP_URL`, `SUPERADMIN_APP_URL`, and `APP_URL` to match (e.g. `WEB_PORT=3100 SUPERADMIN_PORT=3101 API_PORT=4100 PORT=4100 WEB_APP_URL=http://localhost:3100 SUPERADMIN_APP_URL=http://localhost:3100/superadmin APP_URL=http://localhost:3100 pnpm dev`).
- **Google Sign-In unavailable on `http://localhost:3000/superadmin`:** Either run [`mittarv/hrms-google-auth-relay`](https://github.com/mittarv/hrms-google-auth-relay) locally on port `4300` with `GOOGLE_AUTH_RELAY_URL=http://localhost:4300` in `apps/api/.env`, or set your own `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` with `http://localhost:3000/superadmin/auth/complete` registered in Google Cloud Console.

---

## Commands

Run from the repository root:

```bash
pnpm dev            # Run API, organization app, and superadmin in watch mode
pnpm build          # Build all apps and packages via Turborepo
pnpm check          # Run Prettier format check, oxlint, and TypeScript typecheck
pnpm fix            # Autofix lint and formatting issues
pnpm test           # Run all workspace unit tests
pnpm db:migrate     # Create and apply a Prisma development migration
pnpm db:deploy      # Apply pending migrations in production
pnpm db:seed        # Seed reference data (country catalog)
pnpm db:studio      # Open Prisma Studio to browse the database
```

---

## Documentation

- [Contributing Guide & Architecture Conventions](./CONTRIBUTING.md)
- [Design System](./docs/design-system.md)
- [Logo & Document Storage (Local / S3 / GCS / MinIO)](./docs/storage.md)
- [External Reimbursement Provider Contract](./docs/integrations/external-reimbursements.md)
- [Technical Design Specs](./docs/technical-designs)
- [AI Agent Rules](./AGENTS.md)

---

## Contributing

Contributions are welcome! Please read [`CONTRIBUTING.md`](./CONTRIBUTING.md) and [`CODE_OF_CONDUCT.md`](./CODE_OF_CONDUCT.md) before opening a pull request, and make sure all checks pass:

```bash
pnpm check
pnpm test
pnpm build
```

## Security

Please **do not** report security vulnerabilities on the public GitHub issue tracker.
Send vulnerability details directly to **[TechLeads@mittarv.com](mailto:TechLeads@mittarv.com)** (see [`SECURITY.md`](./SECURITY.md) for disclosure guidelines and response timelines).

## License

Kaarya is licensed under the **GNU Affero General Public License v3.0 only** (`AGPL-3.0-only`). See [`LICENSE`](./LICENSE) for full terms.
