# HRMS-46 — Reimbursement

**Ticket:** HRMS-46 · Reimbursement  
**Parent epic:** [HRMS-43](https://plane.mittarv.com/mitt-arv/browse/HRMS-43/) · Finance (Payroll & Statutory)  
**Plane:** `mitt-arv` / HRMS  
**Branch:** `feat/HRMS-46-reimbursement` (based on `feat/HRMS-44-salary-structure-ctc`)  
**Status:** Executable design against current codebase (post–HRMS-44)  
**Schema stance:** **New tables required.** Do not overload Salary CTC tables. Reimbursement is expense claims; recurring allowances stay in HRMS-44.

**Naming (product):**

- **Entity** = customer workspace (Prisma `Organization`; column `entityId` on new reimbursement tables).
- Auth context remains `req.organizationId` and is written into `entityId`.
- Platform-wide `organizationId` → `entityId` rename remains HRMS-81 (out of scope).

---

## 0. Epic context

| Order | Ticket  | Feature            | Depends on 46?                                     |
| ----- | ------- | ------------------ | -------------------------------------------------- |
| 1     | HRMS-44 | Salary Structure   | Soft — keep separate from CTC                      |
| 2     | HRMS-46 | Reimbursement      | — (this design)                                    |
| 3     | HRMS-45 | Payroll Processing | **Hard** — pulls Ready-for-Payout claims by cutoff |
| 4     | HRMS-47 | Payslips           | Via 45                                             |
| 4     | HRMS-49 | Payroll History    | Via 45                                             |

**Epic rule:** 46 ships a stable **payroll payout queue** (`status = ready_for_payout` / `queued_for_payroll`) before 45 starts Pull Data. 44 must not absorb reimbursements as salary components.

---

## 1. Purpose

1. **Categories** — entity-scoped expense policies (limits, receipt rules, taxable).
2. **Claims** — employee-submitted expenses with documents and status history.
3. **Review** — Ops approve / partial / reject within permission scope.
4. **Payout handoff** — approved amounts become eligible for HRMS-45 payroll (no double pay).

My Space is the employee surface; Operations is categories + review + disbursement queue.

---

## 2. Baseline vs target

| Concern      | Today                           | HRMS-46 target                                                  |
| ------------ | ------------------------------- | --------------------------------------------------------------- |
| Models       | None                            | Category + Claim + ClaimEvent (+ receipt object key)            |
| Permissions  | None                            | Five granular reimbursement permissions                         |
| Ops UI       | Payroll = Salary Structure only | Add Reimbursement section/tabs                                  |
| My Space     | Compensation only               | Reimbursement claims list + submit                              |
| Payroll link | None                            | Claim holds `payrollCycleId` / `payrollRecordId` stubs until 45 |

### Rejected alternatives

| Rejected                                    | Why                                       |
| ------------------------------------------- | ----------------------------------------- |
| Encode claims as `SalaryComponent` lines    | Recurring vs expense; PRD forbids mixing  |
| Hardcoded Travel/Food categories            | PRD requires config                       |
| Mutate claim amounts in place after approve | Need claimed vs approved + audit history  |
| Single `reimbursement.admin` permission     | PRD §13 requires independent capabilities |

---

## 3. Architecture

```
apps/web
  Operations → Reimbursement
    Categories tab
    Claims review tab
    Disbursement queue tab (ready / queued / paid)
  My Space → Reimbursement
    Submit + list + detail
apps/api
  modules/payroll/   # same product module as salary structure
    reimbursement-category.routes.ts
    reimbursement-claim.routes.ts
    me-reimbursement.routes.ts
    reimbursement-policy.ts      # limit checks, duplicates
    serialize-reimbursement.ts
MySQL
  ReimbursementCategory
  ReimbursementClaim
  ReimbursementClaimEvent
```

**Mounts:**

- `/api/org/payroll/reimbursement-categories`
- `/api/org/payroll/reimbursement-claims`
- `/api/org/me/reimbursement-claims`

**AuthZ:** `requirePermission(...)` only. Always filter `entityId` from `req.organizationId`. Claim list review uses `directoryScopeFilter` like compensation list.

---

## 4. Data model (summary)

See [hrms-46-db-design.md](./hrms-46-db-design.md).

### Status machine (claim)

```
draft → submitted → under_review → approved | partially_approved | rejected
approved|partially_approved → ready_for_payout → queued_for_payroll → paid
submitted|under_review → withdrawn
rejected → (resubmit creates new claim row linked via resubmittedFromId OR new submission event)
```

**`under_review`:** set automatically on first Ops GET of a `submitted` claim (start-review event). Review queue lists both `submitted` and `under_review`.

**MVP resubmit:** create a **new claim** with `resubmittedFromId` pointing at the rejected claim; keep old claim immutable.

### Money

- Store `Decimal(18,2)` for `amountClaimed` / `amountApproved`.
- Currency: claim-level `currency` (default entity currency); multi-currency conversion **out of MVP**.

### Receipts

Reuse blob storage (`getBlobStorage`) with keys under  
`entity/{entityId}/reimbursement/{claimId}/{storageKey}`  
(same pattern as company policy / employee documents).

---

## 5. Permissions (catalog)

Feature IDs (shipped):

- `reimbursement` — Ops
- `my_reimbursement` — My Space

| Permission id                          | Capability                 | Default scope              |
| -------------------------------------- | -------------------------- | -------------------------- |
| `reimbursement.categories.manage`      | Category CRUD / activate   | ORGANIZATION / ENTITY      |
| `reimbursement.claims.review`          | Approve / partial / reject | TEAM → ENTITY configurable |
| `reimbursement.claims.finance_approve` | Second-level approval      | ENTITY                     |
| `reimbursement.disbursement.manage`    | Queue / payment status     | ENTITY                     |
| `reimbursement.reports.view`           | Reports                    | ENTITY                     |
| `reimbursement.self.submit`            | Employee submit / withdraw | SELF                       |
| `reimbursement.self.view`              | Employee view own claims   | SELF                       |

Finance role template: include categories.manage, claims.review, disbursement.manage, reports.view.  
Employee / job-role seed: self.submit + self.view.

---

## 6. API sketch

### Categories

- `GET/POST /api/org/payroll/reimbursement-categories`
- `PUT /:id`, `PATCH /:id/status`

### Claims (Ops)

- `GET /api/org/payroll/reimbursement-claims?status=&membershipId=`
- `GET /:id`
- `POST /:id/review` body `{ action: approve|partial|reject, amountApproved?, comment }`
- `POST /:id/finance-approve` (no-op path if finance threshold not configured)
- `POST /:id/disbursement` body `{ action: mark_ready|queue|mark_paid|mark_failed }` (45 may auto-queue)

### Claims (Me)

- `GET/POST /api/org/me/reimbursement-claims`
- `PUT /:id` (draft or submitted; field edits on submitted **keep** `submitted` — use `withdraw` to demote)
- `POST /:id/submit`, `POST /:id/withdraw`
- `POST /:id/receipt` multipart
- `GET /:id/receipt`

### Payroll read contract (for HRMS-45)

- `GET /api/org/payroll/reimbursement-claims/for-period?from=&to=`  
  MVP returns claims in `ready_for_payout` only (keyed off `readyForPayoutAt` within the window).  
  Disbursement `queue` moves rows to `queued_for_payroll`, which removes them from this contract.  
  HRMS-45 must still treat pulls as idempotent (`payrollRecordId` / skip already-linked rows) if it ever re-queries.  
  Response shape: `{ claimId, membershipId, amountApproved, taxable, currency, categoryId, status }`.

---

## 7. Policy rules (MVP)

1. **Receipt required** — block submit if missing.
2. **Per claim limit** — if amount > limit: either `block` or `allow_with_flag` (category.`excessPolicy`).
3. **Per month limit** — sum of approved+submitted in calendar month for that membership+category; same excess policy.
4. **Duplicate flag** — same membership + category + expenseDate + amountClaimed within tolerance → warn (Ops still decides); block only if exact duplicate `submitted`/`under_review` exists.
5. **Finance threshold** — entity setting `reimbursementFinanceThreshold` (nullable). If set and `amountApproved` ≥ threshold, status stays `approved` until finance approve → then `ready_for_payout`. If null, first approve goes straight to `ready_for_payout`.

---

## 8. UI

### Ops (`/app/reimbursement` or Payroll hub tab)

- Tabs: Categories | Review | Disbursement
- Match Salary Structure / Policies empty states (`structure-empty`, `app-hero`).

### My Space (`/app/reimbursement` under My Space)

- List + status pills + Submit modal
- Detail drawer: amounts, receipt, events timeline

---

## 9. Audit & sensitivity

Audit all category mutations and claim submit / review / finance / disbursement / withdraw.  
Sensitive keys: `reimbursement.amount`, `reimbursement.receipt` (mask in Ops without reveal permission if we extend sensitivity catalog — MVP: amounts visible to reviewers with review permission).

---

## 10. Phased delivery

### Phase A — Design (this doc)

### Phase B — Schema + catalog

1. Prisma models + migration (`entityId`).
2. Access catalog + Finance template + shipped features.
3. Nav labels in `OrgShell` / My Space.

### Phase C — APIs

1. Categories.
2. Me claims + receipt upload.
3. Ops review + events.
4. Disbursement + `for-period` contract.
5. Policy helpers + unit tests.

### Phase D — UI

1. Ops page (3 tabs).
2. My Space page.
3. Empty states + masking/audit wiring.

### Phase E — Hardening

1. Scope tests (TEAM vs ENTITY).
2. Duplicate / limit tests.
3. Docs DoD; Plane checklist.

### Definition of done

- [x] No hardcoded categories
- [x] Category CRUD + deactivate blocks new claims
- [x] Employee submit with mandatory receipt enforcement
- [x] Approve / partial / reject with claimed vs approved amounts
- [x] Events history retained; resubmit via new claim + link
- [x] Ready-for-payout queue + `for-period` contract for HRMS-45
- [x] Granular permissions; Finance template updated
- [x] Audit on mutating actions
- [x] `pnpm check` + targeted tests green

**Status:** Implemented on `feat/HRMS-46-reimbursement` (MVP).

---

## 11. Locked MVP decisions

| Decision              | Lock                                                              |
| --------------------- | ----------------------------------------------------------------- |
| Separate from CTC     | Yes                                                               |
| Tables use `entityId` | Yes                                                               |
| Multi-currency FX     | Out of MVP (store currency code only)                             |
| Resubmit              | New claim + `resubmittedFromId`                                   |
| Finance 2nd level     | Optional threshold; skip if unset                                 |
| Payroll inclusion     | Contract only; real pull in HRMS-45                               |
| Notifications         | Soft — snackbar in UI MVP; email later                            |
| Reports               | Basic Ops aggregates in Disbursement tab; full reports can follow |

---

## 12. Implementation file checklist (expected)

```
apps/api/prisma/schema.prisma
apps/api/prisma/migrations/<ts>_reimbursement/
apps/api/src/lib/access-catalog.ts
apps/api/src/lib/permissions.ts
apps/api/src/modules/payroll/
  reimbursement-category.routes.ts
  reimbursement-claim.routes.ts
  me-reimbursement.routes.ts
  reimbursement-policy.ts
  serialize-reimbursement.ts
  *.test.ts
apps/api/src/app.ts / payroll.routes.ts
apps/web/src/pages/OrgReimbursementPage.tsx
apps/web/src/pages/OrgMyReimbursementPage.tsx
apps/web/src/pages/OrgHomePage.tsx
apps/web/src/ui/OrgShell.tsx
docs/technical-designs/hrms-46-reimbursement.md
docs/technical-designs/hrms-46-db-design.md
```
