# Employment type change: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** HR changes a person's employee type, role, band, shift, salary and ID in one dated step, applied completely or not at all, with history.

**Architecture:** A new table holds each change as `scheduled`, `applied`, `cancelled` or `failed`. One function applies a change in one transaction; confirming for today and the daily scheduler both call it. The salary write is moved out of its route into a shared function, so there is still one way to assign a salary.

**Tech Stack:** Express 5, Prisma 7 (MySQL 8.4), zod 4, vitest 4, React 19.

**Spec:** `docs/superpowers/specs/2026-12-29-employment-type-change-design.md`

## Global Constraints

- Branch from `origin/dev`. Relative imports in `apps/api` end in `.js`.
- Every query filters on `organizationId` from the signed-in context. Every id in a request is checked to belong to it.
- Guard with `requirePermission("people.change_type")` and `ensureMemberAccessible`. Never branch on a role name.
- Salary fields need `compensation.assign` and the payroll module as well. Without `compensation.view`, responses leave out template and amount.
- Audit entries and notifications never carry a salary amount.
- Changes are never deleted, only given a new status.
- The migration is hand-written and tested only on a new, separate database. Never reset, `migrate dev` or `db push` the shared one.
- UI follows `docs/design-system.md`. Dates use the existing date helpers.

## Review Focus

- Two changes in one leave year: the person ends with the share of all three periods, not two (task 2).
- The server was off on the start date: the change applies later but leave is still split on the start date (task 3).
- Two servers, or a double click, apply the same change: it happens once (task 3).
- The new employee ID was taken while the change waited: nothing changes, status `failed`, reason shown (task 3).
- An attendance file still using the old employee ID: the row is reported as not found, never matched to someone else (task 3).

### Task 1: Table, permission and shared salary function

**Files:**

- Create: `apps/api/prisma/migrations/20261229120000_employment_changes/migration.sql`, `apps/api/src/modules/payroll/compensation-assign.service.ts`
- Modify: `apps/api/prisma/schema.prisma`, `apps/api/src/lib/permissions.ts`, `apps/api/src/lib/access-catalog.ts`, `apps/web/src/pages/OrgAccessPage.tsx`, `apps/api/src/modules/payroll/employee-compensation.routes.ts`
- Test: `apps/api/src/lib/permissions.test.ts`

**Produces:**

- Model `EmploymentChange` on `hrms_ce_employment_changes`: `id`, `organizationId`, `membershipId`, `effectiveOn` (date), `status` (varchar 16), `pendingKey` (nullable, unique), `employmentType`, nullable `departmentId`, `designationId`, `salaryGradeId`, `shiftTypeId`, `employeeNumber`, `templateId`, `annualCtc` (same decimal type as `EmployeeCompensation.annualCtc`), `reason` (varchar 500), `before` and `after` (JSON), `failure` (nullable varchar 500), `createdByUserId`, `createdAt`, `appliedAt`. A null choice means "leave as it is".
- `pendingKey` is the membership id while `scheduled`, otherwise null. This allows one scheduled change per person, because MySQL treats nulls in a unique index as distinct.
- `assignCompensation(tx, input: { organizationId: string; membershipId: string; templateId: string; annualCtc: number; effectiveFrom: Date; changeReason: string | null; actor: { id: string; name: string | null }; replaceVersionId?: string; reassignVersionId?: string; replaceLater?: boolean; optionalComponentIds?: string[]; salaryTds?: TdsDetails }): Promise<CompensationWithLines>`. It throws `HttpError`, keeping today's status, code and message.

- [ ] Test: `people.change_type` is held by exactly `org_admin` and `hr`, beside the `people.move` test. Run `npx vitest run src/lib/permissions.test.ts`: fails.
- [ ] Add the permission, catalog entry and access page label. Run again: passes.
- [ ] Write the table SQL and the permission insert, copying the form of `20261224120000_employee_moves`. Apply all migrations to a new database, then `npx prisma migrate diff` against the schema reports no difference for this table.
- [ ] Move the body of the `POST /` transaction and its template checks into `assignCompensation`; the route calls it. No behaviour change: the existing payroll tests pass untouched (`npx vitest run src/modules/payroll`).
- [ ] Commit: `feat(people): add employment change table and permission`

### Task 2: Rules and review

**Files:**

- Create: `apps/api/src/modules/employees/type-change.rules.ts`, `type-change.rules.test.ts`, `type-change.service.ts`
- Modify: `apps/api/src/modules/leave/leave.service.ts` (export `effectiveAllowances`, taking only `designationId` and `employmentType`), `apps/api/src/modules/leave/leave.constants.ts` (`LEAVE_SOURCE_TYPE_CHANGE = "employment_change"`)

**Produces:**

- `leaveShareAdjustment(input: { oldDays: number; newDays: number; cycle: { start: string; end: string }; effectiveOn: string }): number`
- `changeDateProblem(input: { effectiveOn: string; firstDayHere: string | null; lastSettledDay: string | null; lastChangeOn: string | null }): string | null`
- `ChangeInput = { organizationId; membershipId; effectiveOn: string; employmentType: string; departmentId; designationId; salaryGradeId; shiftTypeId; employeeNumber: string | null; salary: { templateId: string; annualCtc: number } | null; reason: string }`, where the unnamed ids are `string | null`
- `loadChangeReview(db, input: ChangeInput, applying?: string): Promise<{ blockers: OffboardBlocker[]; before: Snapshot; after: Snapshot; leave: Array<{ leaveTypeId; name; oldDays; newDays; thisYear: number; ends: boolean }>; noticeDays: { before: number | null; after: number | null } }>`. `Snapshot` holds display names for type, department, role, band, shift and employee ID, and never salary. `applying` is the id of the scheduled change being applied: the review then ignores that row as "already scheduled" and skips the payroll date checks, which were made when it was saved.

The adjustment is `(oldDays - newDays) * daysBefore / daysInCycle`, rounded to 0.5, and `0` rather than `-0`. The cycle is the leave year that holds today when the change applies. `daysBefore` counts cycle days before `effectiveOn`, limited to 0 and the cycle length. The opening balance already moves to `newDays` by itself, so this one row brings the year to the correct share, and later changes add up.

- [ ] Rules tests, with a cycle of 2026-01-01 to 2026-12-31:

```ts
const cycle = { start: "2026-01-01", end: "2026-12-31" };
expect(leaveShareAdjustment({ oldDays: 12, newDays: 24, cycle, effectiveOn: "2026-07-02" })).toBe(
  -6,
);
expect(leaveShareAdjustment({ oldDays: 12, newDays: 24, cycle, effectiveOn: "2026-01-01" })).toBe(
  0,
);
expect(leaveShareAdjustment({ oldDays: 12, newDays: 24, cycle, effectiveOn: "2025-11-01" })).toBe(
  0,
);
// Two changes: 12 to 24 at mid-year, back to 12 on 1 October. Opening 12, share 15.
const first = leaveShareAdjustment({ oldDays: 12, newDays: 24, cycle, effectiveOn: "2026-07-02" });
const second = leaveShareAdjustment({ oldDays: 24, newDays: 12, cycle, effectiveOn: "2026-10-01" });
expect(12 + first + second).toBe(15);
```

- [ ] Date tests: before the first day here, on or before the last settled day, and on or before the last applied change each return a message naming the earliest allowed date. The first day itself and a future date return null.
- [ ] Run `npx vitest run src/modules/employees/type-change.rules.test.ts`: fails. Implement. Passes.
- [ ] Implement `loadChangeReview`. Blockers, each with a clear label: nothing changes; type not set up in this entity; role, department, band or shift invalid (reuse `resolveOrgStructureIds`); date problem or `assertPayrollUnlockedForDates`; employee ID in use; person not actively employed or serving notice with a last working day before the date; a change already scheduled; booked or pending leave from the date on in a leave type that ends.
- [ ] Commit: `feat(people): work out what an employment type change does`

### Task 3: Apply, schedule, cancel

**Files:**

- Create: `apps/api/src/modules/employees/type-change.routes.ts`, `type-change.scheduler.ts`, `type-change.db.test.ts`, `apps/api/src/modules/notifications/events/employment-change.ts`
- Modify: `type-change.service.ts`, `employees.routes.ts`, `apps/api/src/main.ts`

**Produces:**

- `applyChange(changeId: string): Promise<void>`: locks the membership with `FOR UPDATE`, re-reads the change, returns if it is not `scheduled`, re-runs the review, then writes the membership, leave adjustments, salary (`assignCompensation`, dated `effectiveOn`), `before`/`after`, status and audit entry in one transaction
- `runDueChanges(now?: Date): Promise<void>`, due when `effectiveOn` is today or earlier in the entity's time zone
- `startEmploymentChangeScheduler(intervalMs = 60_000)` and `stopEmploymentChangeScheduler()`, in the form of the announcement scheduler
- `POST /:id/type-change/review` returns the review. `POST /:id/type-change` saves, and applies at once when due. `GET /:id/type-changes` lists history, newest first. `POST /:id/type-changes/:changeId/cancel` works only while `scheduled`.

- [ ] Database tests, set up as `move.db.test.ts` (`TYPE_CHANGE_DB_TEST=1`, throwaway database):
  - today: type, role, band, shift, ID and salary all change; leave is split; one audit entry without an amount
  - future: nothing changes until `runDueChanges` runs on that day
  - run three days late: leave is split on `effectiveOn`
  - `applyChange` twice at once: one set of leave rows, one salary version
  - ID taken meanwhile: membership, leave and salary unchanged, status `failed`, reason saved
  - template archived meanwhile: same result
  - an attendance upload with the old ID after the change: row reported as not found
  - payroll for the month finalized before the scheduled day: the change still applies, and the existing arrears logic covers the pay difference
  - a department edited after scheduling a change without a department: the edit stays
  - own membership: 403. Another entity's person, role or template: 404 or 400. Salary without `compensation.assign`: 403
  - cancel, then schedule again: works. Cancel an applied change: 409
- [ ] Run them: fail. Implement. Pass.
- [ ] A failed apply rolls back, then saves `failed` and `failure` and clears `pendingKey` in a second transaction. Only an `HttpError` or a duplicate ID marks it failed; any other error is logged and tried again on the next run.
- [ ] Notify the employee when it applies, the person who scheduled it when it fails, and holders of `compensation.assign` when no salary was included.
- [ ] In `PATCH /:id`, reject a different `employmentType` when one is already set: 409, "Use Change employee type, so the date and history are kept." Add a route test, and one that an empty type can still be set.
- [ ] Commit: `feat(people): apply and schedule employment type changes`

### Task 4: The window and the history

**Files:**

- Create: `apps/web/src/ui/ChangeEmployeeTypeDialog.tsx`, `apps/web/src/ui/EmployeeTypeHistory.tsx`, `apps/web/src/lib/employee-type-change.ts`, `employee-type-change.test.ts`
- Modify: `apps/web/src/pages/OrgEmployeePage.tsx`, `apps/web/src/ui/EmployeeProfileFields.tsx`, `apps/web/package.json` (add the test file to `test`)

**Produces:** `changeFormProblem(form, step): string | null`, `changeRequest(form, person): ChangeRequest` (unchanged fields sent as null), `templatesForBand(templates, salaryGradeId): SalaryTemplate[]`

- [ ] Tests: unchanged fields become null; a missing type, date or reason gives a message; a chosen template needs an amount above 0; a band with one template selects it, with several selects none, with none lists all active templates. Run `pnpm --filter @hrms/web test`: fails. Implement. Passes.
- [ ] Build the dialog from `FormModal`, `Select`, `DetailList` and `Callout`, as `MoveEmployeeDialog` does. Steps: Type and date; Role, band and shift; Leave and notice (read only); Salary (hidden without `compensation.assign`); Employee ID; Review. Blockers show on Review with Confirm disabled.
- [ ] The confirm button reads "Change now", or "Schedule for 1 Feb 2027" for a later date.
- [ ] On the Job section: make Employee Type read only once set, with a "Change employee type" button; show a scheduled change with Cancel; list past changes (date, from, to, by whom, reason), 10 rows a page.
- [ ] Check in the running app on a throwaway database, desktop and phone width: today, future, cancel, a blocker, and HR Admin without salary access. Save screenshots.
- [ ] Run `pnpm check` and `pnpm build`. Commit: `feat(web): change employee type in one guided window`
