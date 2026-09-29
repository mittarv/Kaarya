# HRMS-44 — Salary Structure / CTC

**Ticket:** HRMS-44 · Salary Structure / CTC  
**Parent epic:** [HRMS-43](https://plane.mittarv.com/mitt-arv/browse/HRMS-43/) · Finance (Payroll & Statutory)  
**Plane:** `mitt-arv` / HRMS  
**Branch:** `feat/HRMS-44-salary-structure-ctc`  
**Status:** Implemented on `feat/HRMS-44-salary-structure-ctc` (polish + `entityId` rename landed; platform-wide `organizationId` rename deferred to HRMS-81)  
**Schema stance:** **New tables required.** Evolve around existing `SalaryGrade` / `Membership`; do not overload grades into CTC breakup.

**Naming (product):**

- **Instance** = platform install (`/god`, `/api/platform`).
- **Entity** = customer workspace you select (“Choose an entity”; Prisma `Organization` row; `/{orgSlug}`; `/api/org`). Salary structure is **entity-scoped**.
- **Entity profile** = legal/company details form inside an entity (Prisma `Company` row). Not a second workspace; not a salary-structure scope.
- **SalaryGrade** = job level / band (HRMS-36). Not a salary template.

Salary CTC tables use column `entityId` (entity workspace). Auth context remains `req.organizationId` and is written into `entityId`.

---

## 0. Epic context (HRMS-43)

HRMS-43 is the parent story. Children and dependency order:

| Order | Ticket  | Feature                | Depends on 44?                          |
| ----- | ------- | ---------------------- | --------------------------------------- |
| 1     | HRMS-44 | Salary Structure / CTC | — (this design)                         |
| 2     | HRMS-46 | Reimbursement          | Soft (must stay separate from CTC)      |
| 2–3   | HRMS-50 | Compliance & Statutory | Soft (employer contributions overlap)   |
| 3     | HRMS-45 | Payroll Processing     | **Hard** — needs versioned compensation |
| 4     | HRMS-47 | Payslips               | Via 45                                  |
| 4     | HRMS-49 | Payroll History        | Via 45                                  |
| 5     | HRMS-51 | Filing Status          | Via 50                                  |

**Epic rule:** 44 ships a stable **payroll read contract** (as-of compensation) before 45 starts calculation. 50 must not hardcode PF/ESI; if a statutory scheme produces an employer contribution that also appears in CTC, 44 stores it as a normal `employer_contribution` component — 50 owns rates/filing, 44 owns structure.

---

## 1. Purpose

Authorized Operations users configure **how compensation is structured** and assign it to employees. Employees see current CTC read-only in My Space. Payroll (HRMS-45) consumes **immutable compensation versions** by effective date.

Three layers (ticket §1):

1. **Salary Components** — master earning / deduction / employer contribution items
2. **Salary Structure Templates** — reusable component sets + calculation rules
3. **Employee Compensation** — versioned assignment of template + CTC to a membership

No hardcoded components or templates. Source of truth for pay structure is Operations; My Space is a projection.

---

## 2. Current baseline vs ticket

| Concern              | Today (`origin/dev`)                                               | HRMS-44 target                                                         |
| -------------------- | ------------------------------------------------------------------ | ---------------------------------------------------------------------- |
| Compensation model   | `SalaryGrade` min/max amounts on `Membership.salaryGradeId`        | New component → template → versioned employee compensation             |
| Product module       | `payroll` commented out in `registry.ts`                           | Enable `payroll` module; ship **Salary Structure** feature only        |
| Access / nav         | `payroll_*` permissions exist; not in `SHIPPED_ACCESS_FEATURE_IDS` | Ship granular compensation permissions + My Space compensation view    |
| Money storage        | `SalaryGrade.minAmount` / `maxAmount` as `Int?`                    | `Decimal(18,2)` for CTC and component amounts                          |
| Ops UI               | Structure → Levels only                                            | Operations / Payroll → Components, Templates, Employee Compensation    |
| My Space             | Profile (personal / identity / bank / statutory)                   | Read-only **Compensation** section (or dedicated route under My Space) |
| Payroll consumer API | None                                                               | As-of / period compensation lookup (stub consumer until HRMS-45)       |
| Audit                | `writeAuditLog` for structure CRUD                                 | Audit all component / template / assign / revise actions               |
| Sensitivity          | Profile financial fields masked                                    | CTC + breakdown field keys in sensitivity catalog                      |

### 2.1 Rejected alternatives

| Rejected                                                    | Why                                                                                        |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Encode CTC breakup on `SalaryGrade`                         | Grades are bands; templates are reusable calculation graphs; ticket requires three layers  |
| Mutate employee compensation in place                       | Violates FR-06/07 and payroll auditability                                                 |
| Live-link assignment lines to template rows                 | Violates FR-08 (template edit must not silently change assigned compensation)              |
| Single `payroll.edit` for all actions                       | Ticket §9 requires independently configurable permissions                                  |
| Hardcoded India PF/HRA component seeds                      | Ticket forbids hardcoded components; entities configure their own                          |
| Free-form formula DSL in MVP                                | High risk; defer until Fixed / % CTC / % Component / Remaining cover India-style templates |
| Scope salary templates to entity profile (`Company`) in MVP | Entity workspace is the only product boundary; profile is not a separate scope             |

---

## 3. Architecture

```
apps/web
  Operations (Payroll)
    OrgSalaryStructurePage (tabs: Components / Templates / Employee CTC)
  My Space
    OrgMyCompensationPage (read-only)
apps/api
  modules/payroll/
    salary-component.routes.ts
    salary-template.routes.ts
    employee-compensation.routes.ts
    calculation-engine.ts
    template-validation.ts
    serialize-*.ts
    *.validation.ts
    *.test.ts
  app.ts → mount under /api/org/payroll/...
  access-catalog + registry → enable payroll module + shipped features
MySQL
  SalaryComponent
  SalaryTemplate + SalaryTemplateLine
  EmployeeCompensation + EmployeeCompensationLine
  (SalaryGrade unchanged — optional template.suggestedGradeId later)
```

**AuthZ:** `requirePermission(...)` only. Never role-name checks. Salary queries always filter `entityId` (from auth `req.organizationId`).

**Module enablement:**

1. Uncomment `payroll` in `HRMS_MODULES` (`registry.ts`).
2. Add shipped feature IDs (see §6) to `SHIPPED_ACCESS_FEATURE_IDS`.
3. Nav via existing `buildNavigation` → Operations group → Payroll / Salary Structure.

---

## 4. Data model

All new CTC tables: `entityId`, UUID `id`, `createdAt` / `updatedAt`, `@@map("hrms_ce_*")`. Soft-deactivate where referenced (components, templates); never hard-delete rows that appear on historical compensation.

### 4.1 `SalaryComponent`

| Column              | Type                   | Notes                                               |
| ------------------- | ---------------------- | --------------------------------------------------- |
| `id`                | UUID                   | Stable unique ID (FR-01); rename does not break FKs |
| `entityId`          | UUID                   | Entity scope                                        |
| `name`              | VARCHAR(120)           | Display                                             |
| `nameKey`           | VARCHAR(120)           | Normalized uniqueness key                           |
| `code`              | VARCHAR(64)?           | Optional short code                                 |
| `codeKey`           | VARCHAR(64)?           | Unique when present                                 |
| `componentType`     | enum string            | `earning` \| `deduction` \| `employer_contribution` |
| `calculationMethod` | enum string            | See §5.1                                            |
| `defaultPercent`    | Decimal(9,4)?          | Optional default for %-based methods                |
| `defaultAmount`     | Decimal(18,2)?         | Optional default for fixed                          |
| `taxable`           | Boolean                | Default `true` for earnings; configurable           |
| `status`            | `active` \| `inactive` | Deactivate only (no hard delete when referenced)    |
| `sortOrder`         | Int                    | Display order                                       |
| `description`       | VARCHAR(500)?          | Optional                                            |

**Constraints:**

- `UNIQUE (entityId, nameKey)`
- Soft uniqueness for `codeKey` when non-null (application-enforced if MySQL nulls complicate uniqueness)

**Deactivation rule (ticket §3):**  
If component is referenced by any **active** template line → reject hard delete; allow deactivate. Deactivated components remain on existing templates but cannot be **added** to new templates or new template edits.

### 4.2 `SalaryTemplate`

| Column          | Type                              | Notes                                                                     |
| --------------- | --------------------------------- | ------------------------------------------------------------------------- |
| `id`            | UUID                              |                                                                           |
| `entityId`      | UUID                              | Entity scope                                                              |
| `name`          | VARCHAR(120)                      |                                                                           |
| `nameKey`       | VARCHAR(120)                      |                                                                           |
| `description`   | VARCHAR(500)?                     |                                                                           |
| `status`        | `draft` \| `active` \| `inactive` | Only `active` assignable to employees                                     |
| `currency`      | CHAR(3)                           | Default from entity currency; ISO-4217                                    |
| `salaryGradeId` | UUID?                             | **Optional** link to job level (MVP: nullable, unused in UI unless cheap) |
| `version`       | Int                               | Increments on structural edit after first activation (audit aid)          |

**Constraint:** `UNIQUE (entityId, nameKey)`.

### 4.3 `SalaryTemplateLine`

| Column                 | Type           | Notes                                   |
| ---------------------- | -------------- | --------------------------------------- |
| `id`                   | UUID           |                                         |
| `templateId`           | UUID           |                                         |
| `componentId`          | UUID           | Must be `active` when adding            |
| `calculationMethod`    | enum           | May override component default          |
| `percent`              | Decimal(9,4)?  | For percentage methods                  |
| `amount`               | Decimal(18,2)? | For fixed                               |
| `referenceComponentId` | UUID?          | Required when method = `% of component` |
| `sortOrder`            | Int            | Evaluation / display order              |

**Constraints:**

- `UNIQUE (templateId, componentId)`
- No self-reference on `referenceComponentId`
- Graph of `% of component` edges must be acyclic (validated on activate)

### 4.4 `EmployeeCompensation` (version header)

| Column                 | Type                                     | Notes                                             |
| ---------------------- | ---------------------------------------- | ------------------------------------------------- |
| `id`                   | UUID                                     | Version id                                        |
| `entityId`             | UUID                                     | Entity scope                                      |
| `membershipId`         | UUID                                     | Employee                                          |
| `templateId`           | UUID                                     | Template used at assignment time (reference only) |
| `templateNameSnapshot` | VARCHAR(120)                             | Freeze display name                               |
| `templateSnapshot`     | JSON                                     | Full lines + methods at assignment (FR-08)        |
| `annualCtc`            | Decimal(18,2)                            | Entered CTC                                       |
| `currency`             | CHAR(3)                                  |                                                   |
| `effectiveFrom`        | DATE                                     | Required                                          |
| `effectiveTo`          | DATE?                                    | Set when superseded; null = open-ended            |
| `status`               | `scheduled` \| `current` \| `historical` | Derived + stored                                  |
| `changeReason`         | VARCHAR(500)?                            | Increment / promotion / correction                |
| `createdByUserId`      | UUID                                     | Actor                                             |
| `supersedesId`         | UUID?                                    | Previous version                                  |

**Rules:**

- Never UPDATE monetary / line fields of a non-draft version. Revisions insert a new row.
- At most one `current` (and optionally future `scheduled`) per membership — enforced in transaction.
- On activate of a new version with `effectiveFrom = D`:
  - Close previous `current`: set `effectiveTo = D - 1 day`, `status = historical` (if `D` is today or past).
  - If `D` is in the future → new row `scheduled`; keep existing `current` until D.

### 4.5 `EmployeeCompensationLine` (frozen breakdown)

| Column                  | Type          | Notes           |
| ----------------------- | ------------- | --------------- |
| `id`                    | UUID          |                 |
| `compensationId`        | UUID          |                 |
| `componentId`           | UUID          | Stable id       |
| `componentNameSnapshot` | VARCHAR(120)  |                 |
| `componentType`         | enum          | Snapshot        |
| `calculationMethod`     | enum          | Snapshot        |
| `percent`               | Decimal(9,4)? | Snapshot inputs |
| `referenceComponentId`  | UUID?         | Snapshot        |
| `annualAmount`          | Decimal(18,2) | Calculated      |
| `taxable`               | Boolean       | Snapshot        |
| `sortOrder`             | Int           |                 |

Payroll and My Space read **these lines**, never recompute from live templates for historical accuracy.

### 4.6 Relation to `SalaryGrade`

Unchanged. Optional `SalaryTemplate.salaryGradeId` for future “default template by level.” MVP UI does not require grade mapping (ticket lists it as optional dependency).

### 4.7 Indexes

- `(entityId, status)` on components / templates
- `(entityId, membershipId, effectiveFrom)` on compensation
- `(membershipId, status)` on compensation
- `(templateId, sortOrder)` on template lines

---

## 5. Calculation engine

Pure function module: `calculation-engine.ts`. No DB I/O.

### 5.1 MVP calculation methods

| Method                 | Inputs                            | Behavior                                                                                       |
| ---------------------- | --------------------------------- | ---------------------------------------------------------------------------------------------- |
| `fixed`                | `amount`                          | Use amount as annual component value                                                           |
| `percent_of_ctc`       | `percent`, CTC                    | `CTC * percent / 100`                                                                          |
| `percent_of_component` | `percent`, `referenceComponentId` | `%` of already-resolved reference annual amount                                                |
| `remaining_of_ctc`     | CTC, other earning lines          | `CTC - sum(resolved earnings that are not remaining)` — **one** such earning line per template |

**MVP out of scope:** arbitrary formula AST, monthly vs annual toggle (store **annual**; payroll converts), attendance-linked components.

Rounding: banker’s or half-up to 2 decimal places — pick **half-up** and document; apply once per line after full resolve.

### 5.2 Evaluation order

1. Resolve all `fixed` and `percent_of_ctc`.
2. Topologically resolve `percent_of_component` (Kahn / DFS; fail on cycle).
3. Resolve single `remaining_of_ctc` earning last.
4. Deductions and employer contributions may reference earnings; same topo rules.
5. Validate allocation (see §5.3).

### 5.3 Template validation (required before `active`)

Block activation when any fail:

| Check                                                                                                                                        | Error code                    |
| -------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------- |
| At least one earning line                                                                                                                    | `template_missing_earnings`   |
| Referenced component missing / inactive (for new lines)                                                                                      | `template_component_inactive` |
| Circular `% of component`                                                                                                                    | `template_circular_reference` |
| More than one `remaining_of_ctc`                                                                                                             | `template_multiple_remaining` |
| `%` outside 0–100 (configurable max 1000 for employer?) — MVP 0–100 for employee earnings; employer contrib 0–100                            | `template_percent_invalid`    |
| Fixed amount &lt; 0                                                                                                                          | `template_amount_invalid`     |
| After resolve with sample CTC &gt; 0: unexplained gap or over-allocation on **earnings** beyond tolerance (₹0.01) when no `remaining_of_ctc` | `template_allocation_invalid` |
| With `remaining_of_ctc`: remaining &lt; 0                                                                                                    | `template_remaining_negative` |

Validation API: `POST /templates/:id/validate` with optional `{ sampleCtc }` (default 100000) returns line preview + errors. Activate calls the same validator.

### 5.4 Assignment calculation

On assign/revise: run engine with employee CTC + **snapshot of template lines** → persist header + lines. Response includes full breakdown for review UI before confirm (two-step: `preview` then `confirm`, or single POST with `confirm: true`).

---

## 6. Authorization

### 6.1 Access catalog changes

**Product module:** enable `payroll` in `registry.ts`.

**Features (shipped):**

| Feature ID         | Module     | Route                                    | Scope default | Notes                      |
| ------------------ | ---------- | ---------------------------------------- | ------------- | -------------------------- |
| `salary_structure` | `payroll`  | `/app/payroll/salary`                    | ORGANIZATION  | Ops config + assignment UI |
| `my_compensation`  | `my_space` | `/app/compensation` (or profile section) | SELF          | Locked employee view       |

Keep legacy `payroll_admin` + coarse `payroll.*` in catalog for future HRMS-45, but **do not** put `payroll_admin` in `SHIPPED_ACCESS_FEATURE_IDS` until payroll runs exist. Ship only `salary_structure` + `my_compensation`.

**Permissions (independently grantable — ticket §9):**

| Permission ID                    | Feature            | Capability                                                 |
| -------------------------------- | ------------------ | ---------------------------------------------------------- |
| `compensation.components.manage` | `salary_structure` | Create / edit / deactivate components                      |
| `compensation.templates.manage`  | `salary_structure` | Create / edit / activate / deactivate templates            |
| `compensation.assign`            | `salary_structure` | Assign / revise employee compensation                      |
| `compensation.view`              | `salary_structure` | View any in-scope employee compensation (Ops)              |
| `compensation.self.view`         | `my_compensation`  | View own current (and optional history) — **locked: true** |

Map Finance role template to: components.manage, templates.manage, assign, view, export later. Entity admin keeps all via `ALL_PERMISSIONS`.

**Scopes:** `compensation.view` / `assign` honor `SELF | TEAM | DEPARTMENT | ORGANIZATION | ENTITY` using the same directory scope helpers as People (`ensureMemberAccessible` / `directoryScopeFilter`). Access-scope enum values `ORGANIZATION` / `ENTITY` both mean **this entity workspace** in product terms (platform legacy naming).

### 6.2 AuthZ matrix

| Action                                | Permission                                                        |
| ------------------------------------- | ----------------------------------------------------------------- |
| List/create/edit/deactivate component | `compensation.components.manage`                                  |
| List templates                        | `compensation.templates.manage` **or** `compensation.view` (read) |
| Mutate / activate template            | `compensation.templates.manage`                                   |
| Preview / assign / revise             | `compensation.assign`                                             |
| Ops view employee CTC/history         | `compensation.view`                                               |
| My Space compensation                 | `compensation.self.view`                                          |
| Reveal masked CTC                     | existing `people.reveal_sensitive` + sensitivity rules            |

Employees **cannot** edit CTC, components, or templates (no self assign).

---

## 7. API contracts

Base: `/api/org/payroll`  
Envelope: `{ success, data, message?, fields?, code? }`  
All serializers via `serialize(...)`; never raw Prisma rows.

### 7.1 Components — `/api/org/payroll/salary-components`

| Method | Path          | Permission                                 | Behavior                                                                                        |
| ------ | ------------- | ------------------------------------------ | ----------------------------------------------------------------------------------------------- |
| GET    | `/`           | manage **or** templates.manage **or** view | List; filters `status`, `componentType`, `search`                                               |
| POST   | `/`           | components.manage                          | Create                                                                                          |
| GET    | `/:id`        | same as list                               | Detail                                                                                          |
| PUT    | `/:id`        | components.manage                          | Edit name/type/defaults/taxable (not id)                                                        |
| PATCH  | `/:id/status` | components.manage                          | active/inactive; block deactivate only if policy requires — **allow** deactivate even when used |
| DELETE | `/:id`        | components.manage                          | Soft-deactivate preferred; **409** `component_in_use` if hard-delete attempted while referenced |

### 7.2 Templates — `/api/org/payroll/salary-templates`

| Method | Path            | Permission               | Behavior                                                                                                                                               |
| ------ | --------------- | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| GET    | `/`             | templates.manage or view | List                                                                                                                                                   |
| POST   | `/`             | templates.manage         | Create `draft`                                                                                                                                         |
| GET    | `/:id`          | templates.manage or view | Detail + lines                                                                                                                                         |
| PUT    | `/:id`          | templates.manage         | Edit metadata/lines while draft/inactive; editing `active` creates structural change → bump `version`, keep status active only if re-validation passes |
| POST   | `/:id/validate` | templates.manage         | Dry-run validation + sample breakdown                                                                                                                  |
| POST   | `/:id/activate` | templates.manage         | Validate then `active`                                                                                                                                 |
| PATCH  | `/:id/status`   | templates.manage         | `inactive` (not assignable); reactivate requires validate                                                                                              |
| DELETE | `/:id`          | templates.manage         | Only if never assigned; else deactivate                                                                                                                |

**FR-08:** Editing an active template does **not** rewrite `EmployeeCompensation` / lines.

### 7.3 Employee compensation — `/api/org/payroll/compensations`

| Method | Path                     | Permission                                            | Behavior                                                                                                     |
| ------ | ------------------------ | ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| GET    | `/`                      | view                                                  | List current compensations; filters membership, status, search                                               |
| GET    | `/members/:membershipId` | view (scope)                                          | Current + history                                                                                            |
| POST   | `/preview`               | assign                                                | Compute breakdown without persist                                                                            |
| POST   | `/`                      | assign                                                | Assign first version or revise (`membershipId`, `templateId`, `annualCtc`, `effectiveFrom`, `changeReason?`) |
| GET    | `/:id`                   | view                                                  | Version detail + lines                                                                                       |
| GET    | `/as-of`                 | view **or** internal payroll service permission later | Query: `membershipId`, `on=YYYY-MM-DD` → version effective that day                                          |
| GET    | `/for-period`            | view                                                  | Query: `membershipId`, `from`, `to` → ordered versions overlapping period (**HRMS-45 contract**)             |

**Revision transaction:**

1. Lock membership compensation rows (transaction).
2. Preview calculate.
3. Insert new version + lines.
4. Close previous version dates/status.
5. Audit `ASSIGN` / `UPDATE` with before/after snapshots (amounts redacted per audit sanitize rules — add `annualctc`, `ctc`, `salary` keys to sensitive audit set).

### 7.4 My Space — `/api/org/me/compensation`

| Method | Path       | Permission | Behavior                                                      |
| ------ | ---------- | ---------- | ------------------------------------------------------------- |
| GET    | `/`        | self.view  | Current compensation + lines; empty state if none (not zeros) |
| GET    | `/history` | self.view  | Optional read-only history                                    |

Mask CTC / line amounts via field sensitivity before response when viewer lacks reveal (Ops views too).

### 7.5 Payroll integration contract (HRMS-45)

```ts
type CompensationPeriodSlice = {
  compensationId: string;
  membershipId: string;
  effectiveFrom: string; // ISO date
  effectiveTo: string | null;
  annualCtc: string; // decimal string
  currency: string;
  lines: Array<{
    componentId: string;
    componentType: "earning" | "deduction" | "employer_contribution";
    annualAmount: string;
    taxable: boolean;
  }>;
};

// GET /api/org/payroll/compensations/for-period?membershipId&from&to
// → CompensationPeriodSlice[]
```

Proration math is **out of scope for 44**; 44 only exposes slices. Mid-month example in ticket §7 is satisfied by returning two slices.

---

## 8. UI

### 8.1 Operations — Salary Structure

Route hub: `/app/payroll/salary` (feature `salary_structure`).

1. **Components** tab/page — table: Name · Type · Method · Taxable · Status · Actions. Create/Edit drawer. No delete when in use; Deactivate.
2. **Templates** tab/page — table: Name · Status · Currency · Line count · Actions. Builder: add lines, method fields, reference picker, Validate, Activate. Show validation errors inline.
3. **Employee compensation** — employee picker (scoped), select template, enter CTC + effective date, Preview breakdown, Confirm. History timeline (v1 historical, v2 current).

Follow existing Structure / Policies table + drawer patterns; avoid card-heavy layouts unless interaction needs a container.

### 8.2 My Space — Compensation

Read-only:

- Current CTC / year
- Effective from
- Template name (snapshot)
- Grouped breakdown: Earnings / Deductions / Employer contributions
- Taxable badge where applicable
- Empty state when unassigned

No edit controls. Optional history drawer.

### 8.3 Navigation

- Sidebar: under Payroll (once module shipped) or Operations → Salary Structure.
- My Space: Compensation entry via `my_compensation` feature.
- Placeholder `/app/payroll` home can redirect to salary until HRMS-45 exists.

---

## 9. Sensitivity & audit

### 9.1 Field sensitivity catalog additions

| Key                            | Label                   | Default                                                |
| ------------------------------ | ----------------------- | ------------------------------------------------------ |
| `compensation.annualCtc`       | Annual CTC              | highly_sensitive, full mask, revealRequiresReason true |
| `compensation.componentAmount` | Salary component amount | highly_sensitive                                       |
| `compensation.breakdown`       | CTC breakdown           | highly_sensitive                                       |

Ops list screens show masked values unless `people.reveal_sensitive` (or a future `compensation.reveal`) with reason when required.

### 9.2 Audit events

Use `writeAuditLog` with module `payroll`, feature `salary_structure` / `my_compensation`:

| Action                    | When                                                                                                        |
| ------------------------- | ----------------------------------------------------------------------------------------------------------- |
| CREATE / UPDATE / DISABLE | Component / template                                                                                        |
| CONFIGURATION_CHANGE      | Template activate / validation failure optional                                                             |
| ASSIGN                    | First compensation                                                                                          |
| UPDATE                    | Revision (include previous/new CTC, effective dates, template ids; amounts sanitized/redacted consistently) |
| REVEAL                    | Masked field reveal                                                                                         |

FR-10 coverage: actor, timestamps, previous/new values, effective date, resource ids.

---

## 10. Functional requirements traceability

| FR                            | Design coverage                                                                  |
| ----------------------------- | -------------------------------------------------------------------------------- |
| FR-01 Component management    | §4.1, §7.1                                                                       |
| FR-02 Template management     | §4.2–4.3, §7.2                                                                   |
| FR-03 Calculation engine      | §5                                                                               |
| FR-04 Template validation     | §5.3, activate endpoint                                                          |
| FR-05 Employee assignment     | §4.4–4.5, §7.3                                                                   |
| FR-06 Versioning              | New row per revision; status/effective dates                                     |
| FR-07 Historical immutable    | No in-place money updates                                                        |
| FR-08 Template edit isolation | `templateSnapshot` + frozen lines                                                |
| FR-09 Sensitive data          | §9.1                                                                             |
| FR-10 Audit                   | §9.2                                                                             |
| FR-11 Payroll integration     | `/as-of`, `/for-period`                                                          |
| FR-12 Currency/region         | `currency` on template + compensation; entity-specific statutory left to HRMS-50 |

### Edge cases (ticket §11)

| Edge case                                 | Handling                                                                      |
| ----------------------------------------- | ----------------------------------------------------------------------------- |
| Template does not allocate CTC            | Block activate (`template_allocation_invalid`) or require `remaining_of_ctc`  |
| Circular references                       | Block activate                                                                |
| Component deactivated while on template   | Keep existing template lines; block adding deactivated component to templates |
| Employee changes template                 | New compensation version                                                      |
| CTC change only                           | New version                                                                   |
| Template edited after assign              | Assignments unchanged                                                         |
| Mid-period change                         | `/for-period` returns multiple slices                                         |
| View-only user                            | No mutate routes                                                              |
| No compensation assigned                  | Empty state, not ₹0                                                           |
| Overlapping effective dates               | Reject in transaction                                                         |
| Assign inactive template                  | 400 `template_not_active`                                                     |
| Effective date before prior version start | 400 `effective_date_invalid`                                                  |

### Acceptance criteria → verification

| Criterion                               | Test / check                               |
| --------------------------------------- | ------------------------------------------ |
| Manage components; none hardcoded       | API tests + empty seed                     |
| Reusable templates + validation         | Unit tests on engine + activate 400s       |
| Assign + auto breakdown                 | Preview/assign integration test            |
| Revisions versioned with effective date | DB assert two rows; old historical         |
| History unchanged; template edit safe   | Mutate template; GET old version identical |
| Payroll can identify version for period | `/for-period` contract test                |
| My Space read-only                      | UI + self API lacks write routes           |
| Permissions honored                     | AuthZ tests per permission                 |
| Audit trail                             | Audit rows on assign/revise/config         |

---

## 11. Dependencies

| Dependency                        | Status     | 44 stance                            |
| --------------------------------- | ---------- | ------------------------------------ |
| Employee Records / Membership     | Exists     | Assign to `membershipId`             |
| Job Level / SalaryGrade (HRMS-36) | Exists     | Optional FK only                     |
| User & Access Management          | Exists     | Extend catalog                       |
| Data Sensitivity & Masking        | Exists     | New field keys                       |
| Audit Trail                       | Exists     | New events                           |
| Payroll (HRMS-45)                 | Not built  | Provide read contract only           |
| Entity profile / country          | Partial    | Currency on records; statutory in 50 |
| Approval workflow                 | N/A for 44 | Not required for assign in MVP       |

---

## 12. Delivery plan

### Phase A — Design sign-off (this doc)

- Confirm MVP calc methods (no formula DSL).
- Confirm permission IDs.
- Confirm My Space route vs Profile section.

### Phase B — Schema + engine + permissions

1. Prisma models + migration.
2. `calculation-engine` + `template-validation` unit tests.
3. Catalog / registry / Finance template updates.
4. Enable `payroll` module.

### Phase C — APIs

1. Components CRUD.
2. Templates + validate/activate.
3. Compensation preview/assign/revise + as-of/for-period.
4. `/me/compensation`.
5. Audit + sensitivity wiring.

### Phase D — UI

1. Ops Salary Structure pages.
2. My Space compensation view.
3. Nav + empty states + masking.

### Phase E — Hardening

1. Scope tests (TEAM/ENTITY).
2. Concurrent revision race test.
3. Docs update; Plane ticket checklist.

### Definition of done

- [x] No seeded/hardcoded salary components or templates
- [x] Components CRUD + deactivate-in-use rules
- [x] Templates validate (cycles, allocation, remaining) before activate
- [x] Assign/revise creates immutable versions with effective dates
- [x] Template edits do not change existing employee compensation
- [x] `/for-period` returns correct slices for mid-period changes
- [x] My Space read-only current CTC + breakdown + empty state
- [x] Granular permissions enforced; Finance template updated
- [x] Sensitivity + audit for CTC changes
- [x] `pnpm check` + targeted API/engine tests green

---

## 13. Locked PRD decisions

| Decision         | Locked from PRD                                                                         |
| ---------------- | --------------------------------------------------------------------------------------- |
| CTC meaning      | Cost-to-company: earnings + employer contributions allocate to CTC; deductions excluded |
| Remaining CTC    | One earning line; CTC − all other non-deduction resolved lines                          |
| My Space         | Dedicated `/app/compensation` under My Space                                            |
| Formula DSL      | Deferred                                                                                |
| Grade ↔ template | Optional FK only; no UI                                                                 |
| History          | Ops full history; My Space optional history                                             |
| Display          | Annual stored/shown; monthly = UI helper only                                           |
| Versioning       | New row per change; scheduled / current / historical                                    |
| Permissions      | Four independent capabilities; no Salary Admin role                                     |
| Hardcoded data   | None                                                                                    |
| Delivery         | Full MVP                                                                                |

---

## 14. Implementation file checklist (expected)

```
apps/api/prisma/schema.prisma                          # new models
apps/api/prisma/migrations/<ts>_salary_structure/…
apps/api/src/modules/registry.ts                       # enable payroll
apps/api/src/lib/access-catalog.ts                     # features + permissions + shipped set
apps/api/src/lib/permissions.ts                        # Finance template
apps/api/src/lib/field-sensitivity.ts                  # catalog keys
apps/api/src/lib/audit.ts                              # sensitive keys for ctc
apps/api/src/modules/payroll/
  calculation-engine.ts
  template-validation.ts
  salary-component.routes.ts
  salary-template.routes.ts
  employee-compensation.routes.ts
  me-compensation.routes.ts
  serialize-*.ts
  *.validation.ts
  *.test.ts
apps/api/src/app.ts                                    # mount routes
apps/web/src/pages/OrgSalaryStructurePage.tsx          # Ops: Components / Templates / Assignments tabs
apps/web/src/pages/OrgMyCompensationPage.tsx
apps/web/src/ui/OrgShell.tsx                           # labels/icons if needed
apps/web/src/app/App.tsx                               # routes
docs/technical-designs/hrms-44-salary-structure-ctc.md # this file
```

**UI note:** Ops ships as one tabbed page (`OrgSalaryStructurePage`) rather than three separate route files.
