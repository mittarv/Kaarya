# Notes for AI agents

Read `CONTRIBUTING.md` first — it holds the reasoning behind the conventions
below, and most of them exist because of a specific failure mode.

Read `docs/design-system.md` before UI work. Buttons, dropdowns, fields, and
color follow that file. Body text is Plus Jakarta Sans (`--sans`) and headings
are Poppins (`--heading`). Do not introduce Inter, Roboto, or Lato, and do not
hardcode a color that already has a token in the app's `src/index.css`.

## UI and CSS changes

- Treat `docs/design-system.md` as the visual reference and this file as the
  implementation guide. Keep detailed measurements and token values in the
  design reference rather than duplicating them here.
- Before changing a screen, inspect its existing component, styles, and app
  token definitions. Reuse shared components, CSS variables, and established
  classes; do not add page-specific palettes or competing global overrides.
- Keep Karya dashboard tables visually consistent with the shared table
  standard in `docs/design-system.md`. Preserve meaningful per-column content.
- A paginated Karya table fits the workspace width and wraps cell content.
  Keep horizontal overflow for genuinely wide unpaginated tables, in the same
  scroller as the sticky header.
- Paginated Karya tables show 10 data rows per page. A table with 10 or fewer
  matching rows shows every row and no pager. More than 10 matching rows
  paginate. Request 10 rows for server-paginated data. Keep the displayed
  range, total pages, current page, and previous/next disabled states in sync.
  A page never shows more than 10 data rows.
- Make scrollbar changes through the shared scrollbar tokens and rules. Keep
  them thin and unobtrusive, and do not hide scrollbars when they are needed to
  reach content.
- Keep keyboard focus visible and preserve semantic elements, accessible names,
  and keyboard operation when styling controls.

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
   context, never from request input. The one exception is
   `apps/api/src/lib/employment-history.ts`, which lets an entity read the
   records a person left in an earlier entity. Its entity ids come only from
   `hrms_ce_employee_moves`, it stops at the move date, and it is read-only.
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
