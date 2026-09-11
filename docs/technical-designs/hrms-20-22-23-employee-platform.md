# HRMS Employee Platform Design

**Tickets:** HRMS-22 → HRMS-20 → HRMS-23 (delivery order)  
**Plane workspace:** `mitt-arv` · Project HRMS  
**Status:** Executable design against current `origin/dev` codebase  
**Schema stance:** **No new feature columns for MVP.** Index-only schema work allowed.

---

## 1. Purpose

Create a production-ready Employee Platform by hardening what already exists—not by inventing a parallel employee model. Membership remains the org-scoped employee record; documents stay employee-scoped; the directory is a read projection over the same tables.

This document separates **current baseline**, **gaps vs Plane tickets**, **target contracts**, and a **phased delivery** that can ship as three PRs.

---

## 2. Ticket summaries (Plane)

| Ticket      | Title                                       | Role in platform                                                         |
| ----------- | ------------------------------------------- | ------------------------------------------------------------------------ |
| **HRMS-22** | Employee Records — Core Profile + Documents | Canonical CRUD/lifecycle, masking, audit, document entry point           |
| **HRMS-20** | Document Repository — MVP                   | Upload/list/download/delete pipeline, private storage, validation, audit |
| **HRMS-23** | Employee Directory — List + Search          | Paginated discovery UI/API over Membership; filters + search + sort      |

**Shared out of scope (all three):** org-wide document library, versioning, folders, public links, org chart UI, custom employee fields (V1), client-side full-directory filtering.

---

## 3. Current-state baseline (code evidence)

### 3.1 Canonical model (already present)

| Concern         | Implementation                                                             | Location              |
| --------------- | -------------------------------------------------------------------------- | --------------------- |
| Identity        | `User`                                                                     | `schema.prisma`       |
| Employee record | `Membership` (+ org FKs)                                                   | `schema.prisma`       |
| Extended PII    | `EmployeeProfile`                                                          | `schema.prisma`       |
| Documents       | `EmployeeDocument` (type, title, fileName, mimeType, fileSize, storageKey) | `schema.prisma`       |
| Entity link     | `Department.companyId` → `Company`                                         | **not** on Membership |

### 3.2 What already works

- Employee invite / create / view / patch / offboard flows in `employees.routes.ts`
- Directory list with search, department/title/status/type filters, pagination in `GET /api/org/employees`
- Field sensitivity + masking in `field-sensitivity.ts` + reveal endpoint
- Employee documents CRUD under `/api/org/employees/:userId/documents` with private blob storage
- Scope helpers in `people-directory-scope.ts` / `employee-access.ts`
- Audit writes for many employee and document actions

### 3.3 Gap analysis vs tickets

| Gap                                                                           | Tickets | Severity | Notes                                                                     |
| ----------------------------------------------------------------------------- | ------- | -------- | ------------------------------------------------------------------------- |
| `ENTITY` scope treated like `ORGANIZATION`                                    | 22, 23  | **High** | `directoryScopeFilter` returns `null` for ENTITY — leaks across companies |
| No `companyId` / entity filter on directory                                   | 23      | **High** | Ticket requires Entity/Company filter via join                            |
| No `sortBy` / `sortOrder`                                                     | 23      | Medium   | Fixed name sort only                                                      |
| Document ops gated by `people.edit` / `people.read` only                      | 20, 22  | **High** | Need least-privilege `documents.*` permissions (catalog only)             |
| Reveal ignores `revealRequiresReason`                                         | 22      | **High** | Policy exists; endpoint does not enforce                                  |
| No optimistic concurrency on employee PATCH                                   | 22      | Medium   | Prefer `expectedUpdatedAt` check                                          |
| MIME trusted from client / extension                                          | 20      | **High** | Need content-signature (magic-byte) validation                            |
| Upload buffers whole file; orphan objects on partial failure                  | 20      | Medium   | Compensating cleanup + configurable limit                                 |
| Document delete access check uses `people.read` after requiring `people.edit` | 20      | Medium   | Bug in `employee-documents.routes.ts`                                     |
| Directory search indexes missing                                              | 23      | Medium   | Index-only migration on existing columns                                  |
| Frontend search not debounced / filters not URL-backed                        | 23      | Medium   | UX + stale response races                                                 |
| CI does not run tests; almost no route/integration coverage                   | all     | **High** | Design requires tests + CI                                                |

---

## 4. Target architecture

```
┌─────────────────────────────────────────────────────────────┐
│ apps/web                                                    │
│  People directory (URL filters, debounced search)           │
│  Employee record sections → Documents panel                 │
└───────────────┬─────────────────────────────┬───────────────┘
                │ REST / JSON envelopes       │ multipart
┌───────────────▼─────────────────────────────▼───────────────┐
│ apps/api Express                                            │
│  employees.routes · employee-documents.routes               │
│  employee-access (scope) · field-sensitivity · audit        │
│  access-catalog (people.* + documents.*)                    │
└───────────────┬─────────────────────────────┬───────────────┘
                │ Prisma                      │ BlobStorage
┌───────────────▼──────────────┐   ┌──────────▼───────────────┐
│ MySQL 8 · Membership         │   │ Private S3/GCS/local     │
│ EmployeeProfile · Documents  │   │ No public object URLs    │
│ Department.companyId join    │   │ Keys: org/member/doc     │
└──────────────────────────────┘   └──────────────────────────┘
```

### 4.1 Architecture decisions

1. **Membership is the employee record.** Wire APIs may expose `userId` for navigation but every ownership check uses `membershipId` + `organizationId`.
2. **Documents are employee-scoped only.** Org-wide repository is deferred.
3. **ENTITY scope** = departments whose `companyId` matches the viewer’s department’s `companyId` (join). Do **not** add `Membership.companyId` in MVP.
4. **Document permissions** are catalog/seed-only: `documents.read`, `documents.upload`, `documents.delete`. Scope resolution reuses `ensureMemberAccessible` patterns against the target employee.
5. **No public document URLs.** Download is authenticated streaming (or buffer-backed send today → stream later).
6. **Masking/reveal** is server-enforced; when `revealRequiresReason` is true, reason is mandatory and audited.
7. **Optimistic concurrency** via client-supplied `expectedUpdatedAt` compared to `Membership.updatedAt` (and profile `updatedAt` when profile fields change).
8. **Schema MVP = indexes only** for search/filter performance.

### 4.2 Rejected alternatives

| Rejected                              | Why                                                                                     |
| ------------------------------------- | --------------------------------------------------------------------------------------- |
| New `Membership.companyId`            | Redundant with department→company; only needed for department-less employees (deferred) |
| Duplicate directory table             | Violates HRMS-23 “single model”                                                         |
| Public signed URLs without auth gate  | Ticket forbids public access                                                            |
| Role-name checks (`if role === 'hr'`) | Catalog permissions already exist                                                       |
| Full-file client filtering            | Breaks scale + authorization                                                            |
| Premature Elasticsearch               | MySQL `LIKE` + indexes sufficient for V1                                                |

---

## 5. Authorization matrix

| Action             | Permission                                                | Scope applied                                    |
| ------------------ | --------------------------------------------------------- | ------------------------------------------------ |
| List directory     | `people.read`                                             | SELF / TEAM / DEPARTMENT / ENTITY / ORGANIZATION |
| View employee      | `people.read`                                             | same                                             |
| Edit employee      | `people.edit`                                             | same                                             |
| Reveal sensitive   | `people.reveal_sensitive`                                 | must also pass `people.read` scope to target     |
| List/download docs | `documents.read` (fallback: `people.read` during rollout) | employee scope                                   |
| Upload docs        | `documents.upload` (fallback: `people.edit`)              | employee scope                                   |
| Delete docs        | `documents.delete` (fallback: `people.edit`)              | employee scope                                   |

**ENTITY filter algorithm**

```
viewerCompanyId = viewer.department.companyId
if null → empty set
else membership.department.companyId == viewerCompanyId
```

---

## 6. API contracts (target)

### 6.1 Envelope

```json
{ "success": true, "data": {}, "message": "optional" }
{ "success": false, "message": "...", "code": "optional", "fields": {} }
```

### 6.2 Directory — `GET /api/org/employees`

Query:

| Param                                                                           | Notes                                                        |
| ------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| `search`                                                                        | name, email, employeeNumber (+ phone only if reveal-capable) |
| `departmentId`, `designationId`, `employmentStatus`, `employmentType`, `roster` | existing                                                     |
| `companyId`                                                                     | **new filter** via `department.companyId`                    |
| `sortBy`                                                                        | `name` \| `employeeNumber` \| `department` \| `joinedOn`     |
| `sortOrder`                                                                     | `asc` \| `desc`                                              |
| `page`, `perPage`                                                               | existing                                                     |

### 6.3 Employee update — `PATCH /api/org/employees/:userId`

Body may include `expectedUpdatedAt` (ISO). On mismatch → `409` `code: stale_record`.

### 6.4 Reveal — `POST /api/org/employees/:userId/reveal-field`

```json
{ "fieldKey": "phone", "reason": "Payroll verification" }
```

If policy `revealRequiresReason` and reason empty → `400`.

### 6.5 Documents — `/api/org/employees/:userId/documents`

- `GET /` list
- `POST /` multipart (`document`, `documentType`, `title`)
- `GET /:documentId/download` authenticated
- `DELETE /:documentId`

Always constrain `organizationId` + `membershipId` of path employee. Never trust client storage keys.

---

## 7. Data / indexes (MVP)

**No new columns.** Add indexes:

```sql
-- directory / search aids (MySQL)
CREATE INDEX hrms_ce_memberships_org_status_dept_idx
  ON hrms_ce_memberships (organizationId, employmentStatus, departmentId);
CREATE INDEX hrms_ce_memberships_org_designation_idx
  ON hrms_ce_memberships (organizationId, designationId);
CREATE INDEX hrms_ce_memberships_org_employee_number_idx
  ON hrms_ce_memberships (organizationId, employeeNumber);
```

User name/email search continues via join; consider covering indexes later if EXPLAIN shows need.

**Deferred follow-ups (not MVP):** `contentHash` on documents; denormalized `Membership.companyId`.

---

## 8. Document pipeline (HRMS-20)

1. AuthZ → resolve membership by path `userId` + org
2. Validate size (config: `EMPLOYEE_DOCUMENT_MAX_BYTES`, default 10MiB; ticket mentions 25MiB as product ceiling — expose via env)
3. Infer declared MIME; **verify magic bytes**
4. `putObject` private key
5. Insert `EmployeeDocument` row
6. On DB failure after put → **delete object** (compensating)
7. Audit `DOCUMENT_UPLOADED` without file bytes
8. Download: AuthZ → load row scoped to membership → stream/send → audit
9. Delete: AuthZ → delete row then object (or object then row with reconcile job later)

---

## 9. Frontend boundaries

| Area          | Target                                                                                                  |
| ------------- | ------------------------------------------------------------------------------------------------------- |
| Directory     | Debounced search (300ms), abort/stale ignore; filters in URL query; pagination reset on criteria change |
| Employee page | Section isolation; documents panel uses document permissions                                            |
| Reveal        | Prompt for reason when policy requires; never trust client-unmasked cache without server reveal         |
| Errors        | Shared envelopes; accessible empty/loading states                                                       |

---

## 10. Non-functional requirements

| Area          | Target                                                                              |
| ------------- | ----------------------------------------------------------------------------------- |
| Directory p95 | < 300ms for 10k members with indexes (single org, typical filters)                  |
| Upload memory | Bound by configured max bytes; prefer stream-to-storage in follow-up                |
| Privacy       | No public URLs; tenant + membership scoping on every query                          |
| Audit         | Create/update/deactivate/reveal/document CUD logged                                 |
| Tests         | Route/integration for scope, reveal reason, document ownership; CI runs `pnpm test` |
| Observability | Structured logs with `organizationId`, `membershipId`, `documentId`                 |

---

## 11. Delivery sequence

```mermaid
flowchart LR
  F[Foundation: contracts, ENTITY scope, documents.* catalog, reveal reason, indexes, CI tests]
  T22[HRMS-22 core records hardening]
  T20[HRMS-20 document pipeline]
  T23[HRMS-23 directory filters/search/sort]
  E2E[Cross-feature E2E + security + perf]
  F --> T22
  T22 --> T20
  T22 --> T23
  T20 --> E2E
  T23 --> E2E
```

1. **Foundation + HRMS-22** (this PR branch)
2. **HRMS-20** and **HRMS-23** in parallel from the 22 branch tip
3. Cross-feature verification before marking Plane tickets Done

### Definition of ready

- Plane acceptance criteria mapped
- Design approved for schema stance (no new columns)
- Branch from current `dev`

### Definition of done

- Ticket acceptance checklist green
- Tests covering new AuthZ paths in CI
- No public document URLs
- ENTITY scope + company filter verified
- Reveal reason enforced when configured

---

## 12. Ticket acceptance traceability

### HRMS-22

| Criterion                      | Plan                                       |
| ------------------------------ | ------------------------------------------ |
| Canonical employee model       | Keep Membership + Profile                  |
| CRUD + deactivate              | Harden existing routes + concurrency       |
| Documents from record          | Existing panel; permissions split          |
| Masking / reveal               | Enforce reason policy                      |
| Audit                          | Existing + fill gaps on reveal deny/reason |
| Search/filter (record listing) | Shared with 23                             |

### HRMS-20

| Criterion                     | Plan                             |
| ----------------------------- | -------------------------------- |
| Employee-scoped docs          | Already                          |
| Upload/list/download/delete   | Harden validation + cleanup      |
| Private storage               | Already BlobStorage              |
| MIME + size validation        | Magic bytes + env max            |
| AuthZ before every op         | `documents.*` + membership scope |
| Audit                         | Dedicated document actions       |
| Compensating failure handling | Delete object if DB write fails  |

### HRMS-23

| Criterion                    | Plan                    |
| ---------------------------- | ----------------------- |
| Single data source           | Membership queries only |
| Search name/email/ID         | Existing + indexes      |
| Filters incl. Entity/Company | `companyId` query param |
| Pagination                   | Existing                |
| Sort                         | `sortBy` / `sortOrder`  |
| Permission-aware             | Scope filter + masking  |
| Debounced UX                 | Frontend                |

---

## 13. Risks & mitigations

| Risk                           | Mitigation                                                |
| ------------------------------ | --------------------------------------------------------- |
| ENTITY previously over-broad   | Fix filter + add tenant/entity isolation tests            |
| Permission rename breaks UI    | Temporary fallback to `people.*` during rollout           |
| Magic-byte false negatives     | Allowlist signatures; clear error messages                |
| Migration half-applied indexes | Idempotent `CREATE INDEX` migration                       |
| Stacked PRs drift              | 20/23 branch from 22 tip; rebase on `dev` after 22 merges |

---

## 14. Open assumptions

1. Every employee with ENTITY-scoped access has a `departmentId` with a `companyId`. Department-less employees are out of ENTITY visibility until a later PRD.
2. Product accepts env-configurable max upload ≤ 25MB.
3. `documents.*` permissions are seeded into org role templates and editable in Access UI like other catalog permissions.
4. Directory “Entity/Company” filter is optional UI control for users with org/entity-wide scope.

---

## 15. Ownership

| Area                        | Owner        |
| --------------------------- | ------------ |
| API employees / documents   | Backend      |
| Access catalog / scopes     | Backend      |
| People UI / documents panel | Frontend     |
| Plane acceptance sign-off   | Product / QA |
