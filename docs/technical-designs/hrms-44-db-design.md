# HRMS-44 — DB Design (field notes)

Simple field guide for Salary Structure / CTC.  
Parent design: `hrms-44-salary-structure-ctc.md`

Flow: **Component** → **Template (+ lines)** → **Employee Compensation (+ lines)**  
Scope: **entity** (DB FK column `entityId`).

---

## 1. SalaryComponent

Master list of pay pieces (Basic, HRA, PF, etc.). The entity configures these — nothing is hardcoded.

| Field               | Type     | Why it exists                                                                             |
| ------------------- | -------- | ----------------------------------------------------------------------------------------- |
| `id`                | UUID     | Stable identity. Renaming Basic later must not break old templates or history.            |
| `entityId`           | UUID     | Entity id. Keeps every component inside one entity. Never mix entities.                   |
| `name`              | text     | What people see in UI (“House Rent Allowance”).                                           |
| `nameKey`           | text     | Normalized name for uniqueness (“house-rent-allowance”). Stops duplicate names.           |
| `code`              | text?    | Optional short label for reports/exports (e.g. `HRA`).                                    |
| `codeKey`           | text?    | Normalized code uniqueness when a code is set.                                            |
| `componentType`     | enum     | `earning` / `deduction` / `employer_contribution`. Controls grouping and payroll meaning. |
| `calculationMethod` | enum     | Default how this piece is computed (fixed, % CTC, % component, remaining).                |
| `defaultPercent`    | decimal? | Suggested % when creating template lines. Speeds setup; not a hard rule.                  |
| `defaultAmount`     | decimal? | Suggested fixed amount for template lines. Same idea as default %.                        |
| `taxable`           | bool     | Marks if this piece is taxable. Used in breakdown and later payslips.                     |
| `status`            | enum     | `active` / `inactive`. Soft-off so history stays intact; no hard delete when used.        |
| `sortOrder`         | int      | Display order in lists and builders.                                                      |
| `description`       | text?    | Optional help text for admins.                                                            |
| `createdAt`         | datetime | Audit / sorting.                                                                          |
| `updatedAt`         | datetime | Last change time.                                                                         |

---

## 2. SalaryTemplate

Reusable salary package (e.g. “IC Standard”). Combines components + rules. Only `active` ones can be assigned.

| Field            | Type     | Why it exists                                                     |
| ---------------- | -------- | ----------------------------------------------------------------- |
| `id`             | UUID     | Primary key for the package.                                      |
| `entityId`       | UUID     | Entity id. Entity boundary.                                       |
| `name`           | text     | Human name of the structure.                                      |
| `nameKey`        | text     | Unique key per entity so two templates can’t share the same name. |
| `description`    | text?    | What this package is for (role band, location, etc.).             |
| `status`         | enum     | `draft` (editing) / `active` (assignable) / `inactive` (retired). |
| `currency`       | char(3)  | INR/USD/etc. for this structure. Defaults from entity currency.   |
| `salaryGradeId`  | UUID?    | Optional link to job level/band. MVP can leave empty.             |
| `version`        | int      | Bumps when structure changes after first go-live. Helps audit.    |
| `createdAt`      | datetime | Created time.                                                     |
| `updatedAt`      | datetime | Last edit time.                                                   |

---

## 3. SalaryTemplateLine

One row inside a template = “include this component with this rule.”

| Field                  | Type     | Why it exists                                                         |
| ---------------------- | -------- | --------------------------------------------------------------------- |
| `id`                   | UUID     | Line identity.                                                        |
| `templateId`           | UUID     | Which template this line belongs to.                                  |
| `componentId`          | UUID     | Which salary component is included.                                   |
| `calculationMethod`    | enum     | Rule for this line (can override component default).                  |
| `percent`              | decimal? | Used when method is % of CTC or % of another component.               |
| `amount`               | decimal? | Used when method is fixed amount.                                     |
| `referenceComponentId` | UUID?    | “% of which component?” Required for percent-of-component.            |
| `sortOrder`            | int      | Calc + display order. Remaining CTC line usually last among earnings. |

---

## 4. EmployeeCompensation

One **version** of an employee’s CTC. Revisions add a new row — never overwrite the old one.

| Field                  | Type     | Why it exists                                                          |
| ---------------------- | -------- | ---------------------------------------------------------------------- |
| `id`                   | UUID     | This version’s id (payroll and history point here).                    |
| `entityId`             | UUID     | Entity id. Entity boundary.                                                |
| `membershipId`         | UUID     | Which employee (membership) this CTC belongs to.                       |
| `templateId`           | UUID     | Template used at assign time (reference only; not live-linked).        |
| `templateNameSnapshot` | text     | Frozen template name so renames don’t confuse history.                 |
| `templateSnapshot`     | JSON     | Full rules at assign time. Template edits later can’t change old pay.  |
| `annualCtc`            | decimal  | The CTC number entered for this version.                               |
| `currency`             | char(3)  | Currency of this CTC.                                                  |
| `effectiveFrom`        | date     | When this version starts (required for payroll periods).               |
| `effectiveTo`          | date?    | When it ended. Null = still open / current or scheduled.               |
| `status`               | enum     | `scheduled` / `current` / `historical`. Quick filter for UI + payroll. |
| `changeReason`         | text?    | Why it changed (hike, promotion, correction).                          |
| `createdByUserId`      | UUID     | Who assigned/revised it.                                               |
| `supersedesId`         | UUID?    | Points to the previous version (version chain).                        |
| `createdAt`            | datetime | When this version was created.                                         |
| `updatedAt`            | datetime | Metadata updates only — money fields stay frozen.                      |

---

## 5. EmployeeCompensationLine

Frozen breakdown for one compensation version. Payroll and My Space read **these**, not live templates.

| Field                   | Type     | Why it exists                                               |
| ----------------------- | -------- | ----------------------------------------------------------- |
| `id`                    | UUID     | Line identity.                                              |
| `compensationId`        | UUID     | Parent compensation version.                                |
| `componentId`           | UUID     | Stable component id (even if name changes later).           |
| `componentNameSnapshot` | text     | Name as it was at assign time (payslip/history friendly).   |
| `componentType`         | enum     | Earning / deduction / employer contribution at assign time. |
| `calculationMethod`     | enum     | How this amount was derived (for audit/debug).              |
| `percent`               | decimal? | Snapshot of % input used.                                   |
| `referenceComponentId`  | UUID?    | Snapshot of “% of X” reference, if any.                     |
| `annualAmount`          | decimal  | Final calculated annual value for this piece.               |
| `taxable`               | bool     | Tax flag frozen for this version.                           |
| `sortOrder`             | int      | Display order in breakdown UI.                              |

---

## How they connect

```
SalaryComponent
      ↑
SalaryTemplate ─── SalaryTemplateLine
      ↑ (referenced at assign)
EmployeeCompensation ─── EmployeeCompensationLine  (frozen)
      ↑
   Membership (employee)
```

**Also exists (not redesigned):** `SalaryGrade` = job level/band min–max. Optional link from template only — it is **not** the CTC breakup.

---

## Quick rules

1. Components/templates: deactivate, don’t hard-delete if used.
2. Employee pay: new version on every change.
3. History reads frozen lines — never recompute from the live template.
4. **CTC allocation (PRD):** earnings + employer contributions must equal CTC; deductions are excluded.
5. **Remaining CTC:** one earning line = CTC − all other non-deduction resolved lines.
