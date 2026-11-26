# Notes for AI agents

Read `CONTRIBUTING.md` first — it holds the reasoning behind the conventions
below, and most of them exist because of a specific failure mode.

Read `docs/design-system.md` before UI work. Buttons, dropdowns, fields, and
color follow that file. Body text is Plus Jakarta Sans (`--sans`) and headings
are Poppins (`--heading`). Do not introduce Inter, Roboto, or Lato, and do not
hardcode a color that already has a token in `apps/web/src/index.css`.

## Things that will look like mistakes but are not

- **`.js` extensions on relative imports in `apps/api`.** ESM with
  `moduleResolution: NodeNext`. `import { x } from "./y.js"` resolves `y.ts`.
  Do not "fix" these.
- **`singleton Int @unique @default(1)` on `Instance`.** MySQL cannot express
  "at most one row" and has no partial indexes, so a constant column with a
  unique index does it. This is what makes first-run setup safe against two
  concurrent requests.
- **Near-duplicate tables** (`instance_email_settings` /
  `organization_email_settings`). Merging them requires a nullable
  discriminator, and MySQL treats NULLs in a unique index as distinct, which
  would silently allow duplicates. Do not consolidate them.
- **Soft deletes, not hard deletes, for organizational records.** Tables that
  other records point at (job titles today) carry `is_active`, `deleted_at` and
  `deleted_by`, and `DELETE` endpoints stamp those columns instead of removing
  the row. Reads must filter `deletedAt: null`. See `CONTRIBUTING.md` for how
  uniqueness survives this.
- **`parentKey` on `hrms_ce_designations` is a uniqueness scope, not a parent
  reference.** It holds `department:<id>` while a job title is live and
  `deleted:<id>` once soft deleted. MySQL has no partial indexes, so tombstoning
  this column is what limits the unique index to live titles while freeing the
  name for reuse. Do not "simplify" it to `departmentId`.
- **TypeScript 7.** Do not add tooling that imports the compiler as a library
  (`typescript-eslint`, webpack loaders, ts-morph). There is no stable
  programmatic API until 7.1.

> Product tables currently live as `hrms_ce_*` (setup, orgs, people, invites).
> Instance superadmin UI is `apps/superadmin`. Organization admin/HR/employee UI
> is `apps/web`. Do not name the instance app "admin" — that word already means
> the organization owner.

## Hard rules

1. Guard routes with `requirePermission("resource:action")`. Never branch on a
   role name.
2. Return responses through `serialize(...)`. Never hand a database record
   straight to `res.json()`.
3. Every tenant-scoped query filters on `organizationId` from the authenticated
   context, never from request input.
4. New permissions go in `apps/api/src/lib/permissions.ts`.
5. Never log or return a secret. Check `logger.ts` redaction when adding a field
   that holds one.
6. SMTP can be set in the superadmin UI or via environment. Environment values
   are never written into the database.

## Verifying a change

```bash
pnpm check    # format, lint, typecheck
pnpm build
```

`pnpm db:migrate` needs MySQL running via `docker compose up -d`.
