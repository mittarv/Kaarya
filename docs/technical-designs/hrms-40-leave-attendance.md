# HRMS-40 — Leave & Attendance (Tech Design)

**Ticket:** HRMS-40 · Operations → Leave, Attendance & Policies  
**Related:** HRMS-60 (holiday calendars at organization / superadmin)

**Naming:** Organization = instance (`/god`, `/api/platform`). Entity = tenant (`/api/org`). Employee = `Membership`.

---

## What we’re building

One Leave & Attendance module, two layers over the **same records**:

1. **Policy** — leave types & shifts (entity); holiday calendars (organization, HRMS-60)
2. **Operations** — leave requests, balances, approvals, attendance days, regularization, reports

Operations UI and My Space share these tables. Gate with `requirePermission(...)` only — never role names. Always `serialize(...)`. Tenant id always from auth context.

**Out of scope:** auto public-holiday import, biometrics, geo-fence runtime, payroll calc, shift rostering, auto accrual engine.

---

## Architecture

| Decision          | Choice                                                                                                       |
| ----------------- | ------------------------------------------------------------------------------------------------------------ |
| Holiday calendars | Organization (superadmin). Leave types & shifts = entity.                                                    |
| Employee key      | `membershipId` + entity `organizationId` from auth.                                                          |
| Leave balance     | **Immutable ledger.** Balance = `SUM(amount)`. Corrections = new reversing rows — never UPDATE amounts.      |
| Units             | One fixed decimal scale for `dayCount`, ledger `amount`, and balance projections (same everywhere).          |
| Attendance        | One row per `(membershipId, workDate)`. Status recomputed from shift + leave (+ holiday only after attach).  |
| Approvals         | Shared pending inbox, **scope-filtered** (SELF / TEAM / ORGANIZATION). TEAM = `reportsToMembershipId` chain. |
| Payroll cutoff    | `PayrollPeriodLock` checked on **every** leave/attendance write (not only `AttendanceRecord.locked`).        |
| Comp-off          | Single path: `CompOffCredit` → ledger credit → `consumed`. No second balance store.                          |

```
superadmin ── Calendar settings ── /api/platform/holiday-calendars

entity web ── Policies / Leave / Attendance / Approvals / My Space
                 │
                 ▼
              /api/org ── leave/ · attendance/ · approvals/ · policies/
                 │
                 ▼
              LeaveType, ShiftType, LeaveRequest, LeaveBalanceLedger,
              AttendanceRecord, RegularizationRequest, PayrollPeriodLock,
              CompOffCredit, HolidayCalendar (instance)
```

---

## Data model

### Policy

- **`LeaveType`** (entity) — name, code, paid, allowance, carry-forward, optional accrualFrequency (config only), negativeBalanceAllowed, halfDayAllowed, effectiveOn, status. Unique `(organizationId, code)`. **No hard delete once referenced** — deactivate only (`status = inactive`). Inactive blocked for _new_ requests; historical rows keep the FK.
- **`ShiftType`** (entity) — times, workingDays, break, status + policy knobs. `lateMarkRule` / `overtimeRule` are **versioned typed JSON** (e.g. `{ "v": 1, ... }`), not free-form blobs. Overnight = `endTime < startTime`.
- **`HolidayCalendar` / `Holiday`** — organization-scoped (HRMS-60). Entity day engine uses holidays **only after** entity↔calendar attach (or an explicit temporary country→calendar rule). Until then, do not emit `holiday` status.

### Leave operations

- **`LeaveRequest`**
  - membership, leaveType, `startDate` / `endDate`, status (`pending` \| `approved` \| `rejected` \| `cancelled`)
  - `dayCount` (fixed decimal scale)
  - Half-day: **not** one flag for multi-day. Use either (a) half-day only when start=end, or (b) `startHalfDay` / `endHalfDay` (am/pm) on the range ends.
  - `balanceAtSubmit`, decision fields
  - Cancel after approve: `cancelledAt`, `cancelledByMembershipId`
- **`LeaveBalanceLedger`**
  - signed `amount` (same scale), `entryType` (`opening` \| `adjustment` \| `request_debit` \| `request_credit` \| `comp_off` \| `carry_forward` \| …)
  - `sourceType` + `sourceId` + **unique `(sourceType, sourceId, entryType)`** — blocks double-debit on retry
  - Immutable: never UPDATE amounts; reverse with a new row

### Attendance operations

- **`AttendanceRecord`** — unique `(membershipId, workDate)`; check-in/out; status; optional `locked`
- **`AttendanceRegularizationRequest`** — proposed change + approval
- **`AttendanceCorrectionHistory`** (or equivalent) — before/after snapshot, actor, timestamp for bulk/manual corrections (payroll disputes)
- Approvals: MVP = scoped union of pending leave + regularization; optional `ApprovalItem` table later

### Cross-cutting

- **`PayrollPeriodLock`** — non-overlapping periods per entity (unique / exclusion constraint). Every leave or attendance write that touches dates in a locked period fails unless exception permission + reason audit.
- **`CompOffCredit`** — `available` → posts ledger credit → `consumed`. One balance path only.

---

## Core rules (must implement)

### Leave approve (concurrency)

In **one transaction**:

1. `UPDATE LeaveRequest … WHERE id = ? AND status = 'pending'` (affected rows must be 1)
2. Re-sum ledger for that membership + leave type
3. Insert debit (`request_debit`) — unique on `(sourceType, sourceId, entryType)` fails fast on retry
4. Set request `approved`

### Overlap

Reject overlapping leave for the same membership when the other request is **not** `cancelled`.  
Half-day same calendar day: **AM + PM OK**; same period (both AM or both PM) **not** OK.

### Cancel after approve

One transaction: insert reversing ledger credit + set `cancelled` / `cancelledAt` / `cancelledByMembershipId` + **recompute attendance** for each day in `[startDate, endDate]`.

### Approval inbox scope

| Scope        | Sees pending for                                             |
| ------------ | ------------------------------------------------------------ |
| SELF         | Own requests only (if shown)                                 |
| TEAM         | Memberships where viewer is in `reportsToMembershipId` chain |
| ORGANIZATION | All entity pending                                           |

Never return all-org pending to TEAM/SELF approvers.

### Membership status

Block **new** leave requests and attendance writes when employment status is inactive/terminated.

### Attendance day engine

Order: weekly off → holiday (**only if calendar attached**) → on leave → punches + shift rules → `present` / `late` / `absent` / ….  
Recompute on punch, leave decision, cancel, regularization, correction.

---

## Permissions & UI

`leave.view|approve|adjust|export`, `attendance.view|configure|approve|correct|export` (+ policy configure). Holiday calendar configure = **superadmin** only.

| UI                                      | Responsibility                                 |
| --------------------------------------- | ---------------------------------------------- |
| Superadmin → Calendar settings          | Holiday calendars                              |
| Entity → Policies                       | Leave types, shifts                            |
| Entity → Leave / Attendance / Approvals | Ops + scoped inbox                             |
| My Space                                | Request leave, balance, attendance, regularize |

---

## Build order

| Slice | Deliver                                       | Hardening gate                                                                                               |
| ----- | --------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| **1** | Policy fields + finer permissions             | LeaveType: deactivate-only when referenced                                                                   |
| **2** | Leave request + ledger + approve + My Space   | **P0:** approve txn + unique ledger source; overlap; cancel+recompute+cancelledBy; scoped inbox              |
| **3** | Leave dashboard / calendar / adjust / reports | **P1:** decimal scale; ledger immutability; half-day shape; period lock on leave writes; CompOff single path |
| **4** | Attendance day engine + dashboards            | **P2:** holiday only after attach; ShiftType JSON v1; block terminated; correction history                   |
| **5** | Regularization, bulk correct, payroll lock UX | Period lock on all attendance writes                                                                         |
| **6** | Comp-off bridge + richer reports              | CompOff → ledger → consumed only                                                                             |

Each slice: migration → API → tests (ledger concurrency, overlap, cancel, scope) → UI → `pnpm check`.
