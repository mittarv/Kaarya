# Contributing

## Conventions that are not obvious

### Authorization: always guard on a permission, never on a role

```ts
// Correct
router.post("/entities", requirePermission("entity:create"), createEntity);

// Wrong, even though it works today
if (member.role === "ADMIN") { ... }
```

Roles are per-organization bundles of permissions that customers can edit, so a
role name means nothing at the point of enforcement. Comparing against role
names also means that adding custom roles later requires finding and rewriting
every check, with no compiler error for the ones that get missed.

New permissions are added to `apps/api/src/lib/permissions.ts` and picked up by
`pnpm db:seed`. Customers can bundle existing permissions; they cannot invent new
ones.

### Responses go through the serializer, not straight to `res.json()`

```ts
res.json(serialize(employee, employeePolicy, req.auth));
```

Column-level permissions — hiding salary from someone who may otherwise read the
employee record — cannot be enforced by a route guard, because the decision is
per field rather than per request. Establishing the habit now costs nothing while
no field is sensitive; adding it later would mean auditing every response shape
already shipped.

### Instance admin is not a superuser

`isInstanceAdmin` grants access to instance-scoped routes only. Whoever
administers the server should not automatically be able to read every employee's
record, so the two authorization paths stay separate.

### Every tenant-scoped query filters on `organizationId`

It is the first clause of the `where`, not an afterthought, and it is never
derived from user input — only from the authenticated context.

### Instance configuration precedence

Environment variables win over the instance database row, and the superadmin UI
renders env-managed fields as read-only. Environment values are never written
into the database.

```
organization DB row  →  environment  →  instance DB row  →  not configured
```

This matches Mattermost, Sentry, Gitea and Grafana. It deliberately diverges
from Plane's "seed once if missing" pattern, which creates silent config drift:
change the Helm value, redeploy, and nothing happens because the row already
exists.

Environment can only govern the _instance_ default. Per-organization SMTP and
OAuth settings always live in the database — there is no sensible way to express
them as env vars.

When reading settings for the superadmin UI, return `source` (`"environment"` or
`"database"`) and `isEditable`. Never return a decrypted secret; return
`isPasswordConfigured` / `isSecretConfigured` instead.

## Database conventions

MySQL 8, and several of these exist specifically because of how MySQL behaves.

**No nullable column ever participates in a unique index.** MySQL treats NULLs as
distinct, so `UNIQUE(organization_id, key)` with a nullable `organization_id`
silently permits duplicate rows rather than preventing them. This is why
instance- and organization-scoped settings live in separate tables
(`instance_email_settings`, `organization_email_settings`) instead of one table
with a nullable discriminator, and why system roles are copied into each
organization rather than stored once globally.

Where uniqueness genuinely depends on a condition — "one pending invitation per
email" — it is enforced inside a transaction, because MySQL has no partial
indexes.

**Soft deletes for organizational records.** Anything other records reference —
job titles today — is removed by stamping `is_active`, `deleted_at` and
`deleted_by` rather than deleting the row, so historical employee records keep
resolving. Reads filter on `deleted_at IS NULL`.

This runs straight into the problem above: a unique index cannot be restricted
to live rows, and putting `deleted_at` in the key would not help because MySQL
treats NULLs as distinct and would then permit duplicate live names. So the
uniqueness scope lives in its own column instead. `hrms_ce_designations.parentKey`
holds `department:<id>` while a title is live and is rewritten to `deleted:<id>`
on soft delete, which drops the row out of the live namespace and frees the name
for reuse. Tables with no dependents still use plain deletes.

**Primary keys are UUIDv7 in `CHAR(36)`,** except `audit_logs`, which uses
`BIGINT AUTO_INCREMENT`. UUIDv7 is time-ordered, so InnoDB keeps appending to the
clustered index instead of splitting pages the way random UUIDv4 keys do. The
audit table is the one that grows without bound and is append-only, so a
sequential integer is both smaller and faster there. Note that Prisma generates
UUIDv7 in the client, not the database — raw SQL inserts must generate their own.

**Secrets are encrypted, never plaintext.** SMTP passwords and OAuth client
secrets are AES-256-GCM ciphertext in a `BLOB`, keyed from
`CONFIG_ENCRYPTION_KEY`, with a `keyVersion` column so keys can be rotated. The
API returns a masked value and an `isConfigured` flag, never the secret.

**Timestamps are `DATETIME(3)` in UTC.** Entities carry their own IANA timezone;
conversion happens at the presentation layer.

## TypeScript

The API is ESM with `moduleResolution: NodeNext`, so **relative imports need a
`.js` extension even though the file on disk is `.ts`**:

```ts
import { prisma } from "../lib/prisma.js"; // resolves prisma.ts, emits prisma.js
```

This looks wrong and is correct. It is what lets the compiled output run under
Node without a bundler.

The repo is on TypeScript 7, whose native compiler has no stable programmatic
API until 7.1. That is fine here because nothing in the toolchain embeds the
compiler: oxlint is written in Rust, and Vite transpiles with esbuild. Adding a
tool that does `import ts from "typescript"` — `typescript-eslint`, a webpack
loader, a ts-morph codemod — will not work until 7.1.

## Before opening a pull request

```bash
pnpm check   # format, lint, typecheck
pnpm build
```
