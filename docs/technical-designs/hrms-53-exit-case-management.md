# HRMS-53 — Exit Case Management (Voluntary Exit & Offboarding)

**Ticket:** [HRMS-53](https://plane.mittarv.com/mitt-arv/browse/HRMS-53/) · Exit Case Management - Voluntary Exit & Offboarding  
**Modules:** My Space (employee) · Operations (role-based)  
**Plane state (at design time):** Backlog  
**Naming:** Organization = instance (`/god`, `/api/platform`). Entity = tenant (`/api/org`). Employee = `Membership`.

**Companion tickets (new — required deps missing in product):**

| Ticket      | Purpose                                       |
| ----------- | --------------------------------------------- |
| **HRMS-69** | Exit Clearance Checklist (pipeline stage)     |
| **HRMS-70** | Exit Settlement (pipeline stage)              |
| **HRMS-71** | Notice Period Policy (employment notice calc) |

---

## 1. Purpose

Build one **ExitCase** workflow for:

1. **Voluntary Exit** — employee starts from My Space
2. **Offboarding** — Operations starts for org-initiated exit

Both share the same case model and downstream pipeline:

`Draft → Acknowledged → Notice → Clearance → Settlement → Closed`

(Offboarding skips Draft acknowledgement and **starts at Acknowledged**.)

The critical product rule: **exit forms are admin-configurable** (`FieldDefinition` + `FieldValue`). Frontend must not hardcode form layouts.

---

## 2. Current baseline (code evidence)

| Area                    | Today                                                                                                             | Gap vs HRMS-53                                                               |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Ops offboard            | `POST /api/org/employees/:id/offboard` sets `employmentStatus=exited`, optional `lastWorkingDay` / `offboardNote` | Instant deactivate — **no ExitCase, no stages, no dynamic form**             |
| Offboard blockers       | `loadOffboardCheck` (direct reports, dept head, sole admin, access manager)                                       | Keep as **Closed-gate / clearance inputs**, not a substitute for ExitCase    |
| Employee docs           | `EmployeeDocument` + private storage (HRMS-20/22)                                                                 | Reuse for exit supporting files; do not invent a second blob store           |
| Custom employee fields  | `EmployeeCustomFieldDefinition` (profile)                                                                         | **Do not reuse** for exit — different applies-to / visibility / locked rules |
| Audit                   | `writeAuditLog` (HRMS-14)                                                                                         | Extend with exit entity types + config events                                |
| UAM / scopes            | `requirePermission` + directory scopes (HRMS-12/23)                                                               | Need new `exit.*` permissions; enforce visibility server-side                |
| Clearance / Settlement  | **Not in schema or API**                                                                                          | Ticket assumes “existing” — **false**; ship as HRMS-69 / HRMS-70             |
| Notice period policy    | **Not in schema or API**                                                                                          | Ticket assumes policy calc — **false**; ship as HRMS-71                      |
| My Space voluntary exit | No surface                                                                                                        | New My Space entry + case status view                                        |

---

## 3. Dependency map

### 3.1 Done tickets — usable but with gaps

| Dep                 | Plane   | State | Use in HRMS-53                                                         | Gaps to close (how)                                                                                                                                                                                                      |
| ------------------- | ------- | ----- | ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Employee Records    | HRMS-22 | Done  | `membershipId` is employee key; profile/read for case context          | Offboard UI today bypasses ExitCase — **replace** deactivate entry points with “Initiate Offboarding” → ExitCase; only set `exited` on **Closed** (or explicit final action). Keep blockers from `employee-offboard.ts`. |
| Document Repository | HRMS-20 | Done  | File fields store `EmployeeDocument` / storageKey refs in `FieldValue` | Exit uploads must use existing private storage + magic-byte validation patterns; gate with `exit.*` not only `people.edit`.                                                                                              |
| Audit Trail         | HRMS-14 | Done  | All create/status/config/value/doc events                              | Add entity types e.g. `exit_case`, `exit_field_definition`; include case id + field id in payload.                                                                                                                       |
| UAM                 | HRMS-12 | Done  | Permission catalog + job-role grants                                   | Add `exit.view`, `exit.create_voluntary`, `exit.create_offboarding`, `exit.acknowledge`, `exit.manage_pipeline`, `exit.configure_fields`. Never branch on role names.                                                    |
| Directory / scopes  | HRMS-23 | Done  | Ops list of cases scoped SELF/TEAM/ORGANIZATION/(ENTITY when fixed)    | Reuse `directoryScopeFilter` / `resolvePermissionScope`; do not return unscoped org-wide lists to TEAM.                                                                                                                  |

### 3.2 Missing deps — **new tickets** (not optional)

Ticket §18/§19 says “Existing Clearance and Settlement integration” and notice calc from policy. **Neither exists.** Treat as blockers for full pipeline; MVP can ship ExitCase + dynamic forms + status machine with **stub stage transitions** only if companions are filed and sequenced.

| New ticket                       | Why                      | MVP contract                                                                                                                                                 |
| -------------------------------- | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **HRMS-69 Clearance**            | No checklist tables/APIs | Checklist templates + per-case item completion; ExitCase cannot leave Clearance until required items done (or waiver permission + audit)                     |
| **HRMS-70 Settlement**           | No settlement records    | Settlement case stub (amounts/notes/status); ExitCase cannot leave Settlement until marked complete                                                          |
| **HRMS-71 Notice Period Policy** | No notice rules          | Entity policy: default notice days / by employee type; compute read-only notice from proposed LWD; Offboarding can set `noticeApplicable=false` for same-day |

### 3.3 Related backlog (do not block MVP)

| Ticket                        | Relation                                                                                                         |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| HRMS-64 Policies / Handbook   | Acknowledgements ≠ exit fields; may later link “policy ack before exit”                                          |
| HRMS-42 Company & Policies    | Company metadata only — not notice engine                                                                        |
| HRMS-40/41 Leave & Attendance | On Closed, cancel pending leave / attendance recompute (later slice); period lock still applies if dates overlap |

---

## 4. Architecture

```
apps/web
  My Space → Voluntary Exit (dynamic form + own case status)
  Operations → Exit Cases (list/detail + stage actions)
  Settings/Policies → Exit Field Configuration (admin)

apps/api  /api/org/exit/
  field-definitions/     ← configure + list by exitType + visibility
  cases/                 ← create voluntary / offboarding, get, list scoped
  cases/:id/acknowledge|advance|values|documents
  notice-preview/        ← uses HRMS-71 policy when available

  /api/org/exit/clearance/   ← HRMS-69
  /api/org/exit/settlement/  ← HRMS-70

Membership (employee) ──< ExitCase >── ExitFieldValue >── ExitFieldDefinition
                              │
                              ├─ ClearanceRun (HRMS-69)
                              └─ SettlementCase (HRMS-70)
```

**Hard rules (repo):** `requirePermission(...)` only; always `serialize(...)`; tenant id from auth context; soft-delete style for config where needed; no secrets in logs.

---

## 5. Data model (entity-scoped)

### 5.1 `ExitCase` (`hrms_ce_exit_cases`)

| Column                                          | Notes                                                   |
| ----------------------------------------------- | ------------------------------------------------------- |
| `id`                                            | UUID                                                    |
| `organizationId`                                | Tenant from auth                                        |
| `membershipId`                                  | Employee                                                |
| `exitType`                                      | `voluntary` \| `offboarding`                            |
| `status`                                        | enum below                                              |
| `lastWorkingDay`                                | `DATE` — locked system field                            |
| `noticeApplicable`                              | bool (offboarding default true; voluntary usually true) |
| `noticeDays`                                    | int nullable — system-calculated snapshot               |
| `initiatedByMembershipId`                       | Actor                                                   |
| `acknowledgedByMembershipId` / `acknowledgedAt` | Voluntary only                                          |
| `closedAt` / `closedByMembershipId`             |                                                         |
| `fieldConfigVersion`                            | int — snapshot when case created (config change safety) |
| timestamps                                      |                                                         |

**Status enum:** `draft` → `acknowledged` → `notice` → `clearance` → `settlement` → `closed`  
Allowed transitions only forward (plus cancel/withdraw later if product asks). Offboarding create → `acknowledged`.

**Uniqueness:** at most **one open** case per membership (`status != closed`) — unique partial via MySQL pattern used elsewhere (or enforced in txn).

### 5.2 `ExitFieldDefinition` (`hrms_ce_exit_field_definitions`)

| Column           | Notes                                                                                                 |
| ---------------- | ----------------------------------------------------------------------------------------------------- |
| `organizationId` |                                                                                                       |
| `key`            | Stable slug (`reason_for_leaving`, …); unique per org                                                 |
| `label`          |                                                                                                       |
| `fieldType`      | `text` \| `textarea` \| `date` \| `dropdown` \| `file` \| `checkbox` \| `number` \| `system_readonly` |
| `appliesTo`      | `voluntary` \| `offboarding` \| `both`                                                                |
| `required`       | bool — ignored/forced for locked system fields                                                        |
| `optionsJson`    | dropdown options                                                                                      |
| `visibility`     | `employee` \| `operations` \| `both` — **default `operations` for new custom fields**                 |
| `isLocked`       | system fields cannot be deleted / made optional                                                       |
| `isActive`       | soft-remove from forms; keep row                                                                      |
| `displayOrder`   | int                                                                                                   |
| `version`        | bump on material edits                                                                                |

**Seed locked system fields:** Employee, Exit Type, Last Working Day, Status (not rendered as free inputs — bound to case columns).  
**Seed voluntary defaults** and **offboarding defaults** per ticket §§6–7.

### 5.3 `ExitFieldValue` (`hrms_ce_exit_field_values`)

| Column                                                  | Notes                                             |
| ------------------------------------------------------- | ------------------------------------------------- |
| `exitCaseId`                                            |                                                   |
| `fieldDefinitionId`                                     |                                                   |
| `valueText` / `valueNumber` / `valueDate` / `valueBool` | typed columns (avoid opaque JSON for query/audit) |
| `documentId`                                            | nullable FK → `EmployeeDocument` for file fields  |
| unique `(exitCaseId, fieldDefinitionId)`                |                                                   |

Historical values **survive** definition deactivate/delete (`isActive=false`; never hard-delete defs with values).

---

## 6. Dynamic form contract

1. Client requests definitions: `GET /api/org/exit/field-definitions?exitType=voluntary`
2. Server filters `appliesTo` + **visibility for caller** (employee never sees operations-only).
3. Sort `displayOrder`; render by `fieldType`.
4. On submit, validate required + dropdown ∈ options; write `ExitCase` + `ExitFieldValue` in one txn.
5. Reads of case values re-apply visibility — **UI hide ≠ security**.

Config change rules (ticket §13):

- New fields apply to **new** cases only
- Closed cases omit empty defs that didn’t exist at `fieldConfigVersion`
- Edits to labels/options don’t rewrite old values; optional `optionsSnapshot` on value row if needed later

---

## 7. Flows

### 7.1 Voluntary Exit (employee)

1. My Space → Voluntary Exit
2. Load visible voluntary fields + notice preview (HRMS-71)
3. Submit → `ExitCase(exitType=voluntary, status=draft)`
4. Ops `exit.acknowledge` → `acknowledged`
5. Advance → `notice` → `clearance` (HRMS-69) → `settlement` (HRMS-70) → `closed`
6. On `closed`: run existing offboard finalization (`employmentStatus=exited`, blockers must be clear)

### 7.2 Offboarding (operations)

1. People / Exit → Initiate Offboarding (pick membership)
2. Dynamic offboarding form
3. Create → `status=acknowledged` (no employee ack)
4. If `noticeApplicable=false`, allow skip/short-circuit **Notice** stage (same-day LWD) with audit
5. Same Clearance → Settlement → Closed

### 7.3 Replace today’s one-shot offboard

- `OrgEmployeeOffboard` deactivate button becomes **Initiate Offboarding** (or deep-link to new Exit UI)
- `POST .../offboard` remains as **internal finalize** called only from ExitCase → Closed (or deprecated after cutover)

---

## 8. Permissions

| Permission                | Who                  | Capability                                   |
| ------------------------- | -------------------- | -------------------------------------------- |
| `exit.configure_fields`   | Admin / HR configure | Field definition CRUD / reorder / visibility |
| `exit.create_voluntary`   | Employee (self)      | Create own voluntary case                    |
| `exit.create_offboarding` | Ops                  | Start offboarding for scoped memberships     |
| `exit.view`               | Employee/Ops         | Self vs scoped list/detail                   |
| `exit.acknowledge`        | Ops                  | Draft → Acknowledged                         |
| `exit.manage_pipeline`    | Ops                  | Advance Notice/Clearance/Settlement/Closed   |
| `exit.waive_clearance`    | Optional later       | Close clearance with reason + audit          |

Scopes: mirror leave — SELF sees own case; TEAM/ORGANIZATION for ops lists.

---

## 9. Audit events

Log via `writeAuditLog`: case created; status changed; voluntary acknowledged; offboarding initiated; field config CRUD/reorder/visibility/required/options; field values updated; documents uploaded/replaced; confidential field accessed (if marked); case closed.

---

## 10. Build order

| Slice | Deliver                                                               | Depends       |
| ----- | --------------------------------------------------------------------- | ------------- |
| **A** | Schema: ExitCase + FieldDefinition + FieldValue + seeds + permissions | —             |
| **B** | Admin Exit Field Configuration UI + APIs                              | A             |
| **C** | Voluntary create + My Space UI; Ops acknowledge                       | A–B           |
| **D** | Offboarding create from Ops/People; replace one-shot UX               | A–B, blockers |
| **E** | Pipeline advances + Closed → finalize membership exited               | C–D           |
| **F** | HRMS-71 notice preview wired                                          | E + HRMS-71   |
| **G** | HRMS-69 clearance gate                                                | E + HRMS-69   |
| **H** | HRMS-70 settlement gate                                               | E + HRMS-70   |

Each slice: migration → API → tests → UI → `pnpm check`.

---

## 11. Acceptance mapping (ticket §17)

| Criterion                                                | Design coverage              |
| -------------------------------------------------------- | ---------------------------- |
| Dynamic voluntary form                                   | Slices B–C                   |
| Dynamic offboarding form                                 | B–D                          |
| Same ExitCase, different `exitType`                      | §5.1                         |
| Status workflow                                          | §5.1 + §7                    |
| Admin configure appliesTo / required / options / reorder | B                            |
| Locked system fields                                     | Seed + API rejects           |
| Visibility enforced in API                               | §6                           |
| New fields default Operations-only                       | §5.2                         |
| Historical values preserved                              | §5.3 + §6                    |
| No-notice offboarding                                    | `noticeApplicable` + HRMS-71 |
| Audit                                                    | §9                           |

---

## 12. Out of scope (this ticket)

- Full payroll / severance calculation engines (Finance tickets)
- Legal e-sign / government exit filings
- Auto public resignation letter templates
- Replacing leave cancel/attendance day engine (hook only on Closed)

---

## 13. This is the thing

**HRMS-53 is the ExitCase + configurable forms + status machine.**  
Today’s People “Offboard” deactivate is a **legacy shortcut**, not the product.  
Clearance, Settlement, and Notice Policy are **called out as existing in the ticket but are not built** — they are **HRMS-69 / 70 / 71**. Do not pretend they exist in the API. Ship 53’s core first; gate later stages on those companions.
