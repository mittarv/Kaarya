# HRMS-46 — DB Design (field notes)

Simple field guide for Reimbursement.  
Parent design: `hrms-46-reimbursement.md`

Flow: **Category** → **Claim** → **ClaimEvent** (+ receipt object)  
Scope: **entity** (DB FK column `entityId`).

---

## 1. ReimbursementCategory

Configurable expense bucket (Travel, Food, … — **not** hardcoded).

| Field            | Type     | Why it exists                                                      |
| ---------------- | -------- | ------------------------------------------------------------------ |
| `id`             | UUID     | Stable identity.                                                   |
| `entityId`       | UUID     | Entity boundary.                                                   |
| `name`           | text     | Display name.                                                      |
| `nameKey`        | text     | Unique per entity.                                                 |
| `policyLimit`    | decimal? | Null = no limit.                                                   |
| `limitType`      | enum     | `per_claim` / `per_month`.                                         |
| `excessPolicy`   | enum     | `block` / `allow_with_flag`.                                       |
| `receiptRequired`| bool     | Block submit if no receipt.                                        |
| `taxable`        | bool     | Carried into payroll payout line later.                            |
| `status`         | enum     | `active` / `inactive` — inactive blocks **new** claims only.       |
| `sortOrder`      | int      | UI order.                                                          |
| `description`    | text?    | Help text.                                                         |
| `createdAt`      | datetime | Audit.                                                             |
| `updatedAt`      | datetime | Audit.                                                             |

**Constraints:** `UNIQUE (entityId, nameKey)`.

---

## 2. ReimbursementClaim

One expense claim (immutable after terminal paid; revisions via new row on resubmit).

| Field                | Type     | Why it exists                                                         |
| -------------------- | -------- | --------------------------------------------------------------------- |
| `id`                 | UUID     | Claim id (payroll references this).                                   |
| `entityId`           | UUID     | Entity boundary.                                                      |
| `membershipId`       | UUID     | Claimant.                                                             |
| `categoryId`         | UUID     | Category at submit time (keep even if category later renamed).        |
| `status`             | enum     | See design status machine.                                            |
| `expenseDate`        | date     | When the expense occurred.                                            |
| `description`        | text     | Employee note.                                                        |
| `currency`           | char(3)  | Claim currency (default entity).                                      |
| `amountClaimed`      | decimal  | What the employee asked for.                                          |
| `amountApproved`     | decimal? | Set on approve/partial; payout uses this.                             |
| `exceededLimit`      | bool     | Flag when claim/approve above policy.                                 |
| `receiptStorageKey`  | text?    | Blob key fragment (full path via helper).                             |
| `receiptFileName`    | text?    | Original filename.                                                    |
| `receiptMimeType`    | text?    | MIME.                                                                 |
| `receiptFileSize`    | int?     | Bytes.                                                                |
| `reviewerComment`    | text?    | Latest review comment (also logged in events).                        |
| `resubmittedFromId`  | UUID?    | Prior rejected claim if this is a resubmit.                           |
| `payrollCycleId`     | UUID?    | Filled by HRMS-45 when queued.                                        |
| `payrollRecordId`    | UUID?    | Filled by HRMS-45 when paid (prevents double pay).                    |
| `paidAt`             | datetime?| When marked paid.                                                     |
| `submittedAt`        | datetime?| First submit time.                                                    |
| `createdAt`          | datetime | Created.                                                              |
| `updatedAt`          | datetime | Updated.                                                              |

**Indexes:**

- `(entityId, status)`
- `(entityId, membershipId, expenseDate)`
- `(entityId, categoryId, expenseDate)`
- Unique partial mindset: app-level guard against duplicate open claims with same membership+category+date+amount.

---

## 3. ReimbursementClaimEvent

Append-only history for audit / UI timeline.

| Field          | Type     | Why it exists                                      |
| -------------- | -------- | -------------------------------------------------- |
| `id`           | UUID     | Event id.                                          |
| `claimId`      | UUID     | Parent claim.                                      |
| `actorUserId`  | UUID?    | Who did it (null = system).                        |
| `action`       | text     | `create` / `submit` / `withdraw` / `approve` / …   |
| `fromStatus`   | text?    | Previous status.                                   |
| `toStatus`     | text?    | New status.                                        |
| `amountClaimed`| decimal? | Snapshot when relevant.                            |
| `amountApproved`| decimal?| Snapshot when relevant.                           |
| `comment`      | text?    | Reason / note.                                     |
| `createdAt`    | datetime | When.                                              |

---

## 4. Optional entity setting (can be JSON on org or small table)

| Key                              | Type     | Why                                      |
| -------------------------------- | -------- | ---------------------------------------- |
| `reimbursementFinanceThreshold`  | decimal? | Null = no second-level finance approval. |

MVP: store on a small `ReimbursementSettings` row `entityId` PK, or reuse a generic org settings JSON if one already exists — prefer dedicated 1:1 table for clarity.
