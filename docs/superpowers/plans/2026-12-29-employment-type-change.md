# Employment type change: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An Admin changes a person's employee type and job role in one dated step. Leave and shift follow the new type, and history is kept.

**Architecture:** A new table holds each change as `scheduled`, `applied` or `cancelled`. One function applies a change in one transaction; confirming for today and the scheduler both call it. It follows `move.service.ts` and `move.scheduler.ts`.

**Tech Stack:** Express 5, Prisma 7 (MySQL 8.4), zod 4, vitest 4, React 19.

**Spec:** `docs/superpowers/specs/2026-12-29-employment-type-change-design.md`

**Order:** Tasks 1 to 4 are the first version. Tasks 5 and 6 wait for the PM and must not be started before an answer.

## Global Constraints

- Branch from `origin/dev`. Relative imports in `apps/api` end in `.js`.
- Every query filters on `organizationId` from the signed-in context. Every id in a request is checked to belong to it.
- Guard with `requirePermission("people.change_type")` and `ensureMemberAccessible`. Never branch on a role name.
- The employee ID, salary and band are never written by this feature.
- Changes are never deleted, only given a new status.
- The migration is hand-written and tested only on a new, separate database (`utf8mb4_unicode_ci`). Never reset, `migrate dev` or `db push` the shared one.
- UI follows `docs/design-system.md`. Dates use the existing date helpers.

## Review Focus

- The server was off on the start date: the change applies later, but leave is worked out for the start date (task 3).
- Two servers, or a double click, apply the same change: it happens once (task 3).
- A leave request is made after scheduling: the change waits with a reason, then goes through once the request is decided (task 3).
- The new type's shift or leave days are removed after scheduling: nothing is half applied (task 3).
- Intern to Full-Time and back in one leave year: days used are never counted twice (task 3).

### Task 1: Table, permission and shift per employee type

**Files:**

- Create: `apps/api/prisma/migrations/20261229120000_employment_changes/migration.sql`
- Modify: `apps/api/prisma/schema.prisma`, `apps/api/src/lib/permissions.ts`, `apps/api/src/lib/access-catalog.ts`, `apps/api/src/modules/organization/employee-type.routes.ts`, `apps/web/src/pages/OrgAccessPage.tsx`, `apps/web/src/pages/OrgEntityStructurePage.tsx`
- Test: `apps/api/src/lib/permissions.test.ts`, the employee type route test

**Produces:**

- Model `EmploymentChange` on `hrms_ce_employment_changes`: `id`, `organizationId`, `membershipId`, `effectiveOn` (date), `status` (varchar 16), `pendingKey` (nullable, unique), `employmentType`, `designationId` (nullable, null means "keep"), `leaveTreatment` (varchar 16, `carry` or `reset`), `leaveTargets` (JSON), `reason` (varchar 500), `before` and `after` (nullable JSON), `failure` (nullable varchar 500), `createdByUserId`, `createdAt`, `appliedAt`.
- `pendingKey` is the membership id while `scheduled`, otherwise null. This allows one scheduled change per person, because MySQL treats nulls in a unique index as distinct.
- `EmployeeType.defaultShiftTypeId`: nullable, relation to `ShiftType` with `onDelete: SetNull`.

- [ ] Test: `people.change_type` is held by `org_admin` and by no other role template. Run `npx vitest run src/lib/permissions.test.ts`: fails.
- [ ] Add the permission, catalog entry and access page label. Do not add it to `hrPermissions`. Run again: passes.
- [ ] Write the table, the column and the permission insert (Admin only), in the form of `20261224120000_employee_moves`. Apply all migrations to a new database, then `npx prisma migrate diff` against the schema reports no difference for these.
- [ ] Route tests: `PATCH /:id` on employee types saves an active shift of the same entity; another entity's shift or an inactive one gives 400; leaving the field out keeps the saved shift. Implement in the schema, `POST`, `PATCH` and `serializeEmployeeType`.
- [ ] Add "Default shift" to the employee type form on the entity structure page.
- [ ] Commit: `feat(people): add employment changes and a shift for each employee type`

### Task 2: Rules and review

**Files:**

- Create: `apps/api/src/modules/employees/type-change.rules.ts`, `type-change.rules.test.ts`, `type-change.service.ts`
- Modify: `apps/api/src/modules/leave/leave.service.ts` (export `effectiveAllowances`, taking only `designationId`, `employmentType` and `membershipId`), `apps/api/src/modules/leave/leave.constants.ts` (`LEAVE_SOURCE_TYPE_CHANGE = "employment_change"`)

**Produces:**

- `leaveAfterChange(input: { treatment: "carry" | "reset"; balance: number; oldDays: number | null; newDays: number; bookedFrom: number; carryForward: boolean; maxCarryForward: number | null }): number`, the balance the person should have once the change applies
- `changeDateProblem(input: { effectiveOn: string; today: string; firstDayHere: string | null; leaveYearStart: string | null; lastSettledDay: string | null; lastChangeOn: string | null }): string | null`
- `ChangeInput = { organizationId; membershipId; effectiveOn: string; employmentType: string; designationId: string | null; leaveTreatment: "carry" | "reset"; leaveTargets: Array<{ leaveTypeId: string; toLeaveTypeId: string | null }>; reason: string }`
- `loadChangeReview(db, input: ChangeInput, applying?: string): Promise<{ blockers: OffboardBlocker[]; before: Snapshot; after: Snapshot; leave: Array<{ leaveTypeId; name; balance: number; after: number; ends: boolean; needsTarget: boolean }>; noticeDays: { before: number; after: number } }>`. `Snapshot` holds display names for type, department, role and shift. `applying` is the id of the change being applied: the review then ignores that row as "already scheduled" and skips the payroll date checks, which were made when it was saved.

`balance` is the figure from `balanceSummary` in the leave year that holds `effectiveOn`. It already has every approved day of that year taken off. `bookedFrom` is the part of those days on or after `effectiveOn`. Balances use `parseUnits` and `formatUnits`.

- Fresh start: `newDays - bookedFrom`. Used for `reset`, for `oldDays === null`, and when `carryForward` is false.
- Carry: `balance`. With a limit, `min(balance + bookedFrom, maxCarryForward) - bookedFrom`.

- [ ] Rules tests:

```ts
const base = {
  treatment: "carry" as const,
  balance: 7,
  oldDays: 12,
  newDays: 24,
  bookedFrom: 0,
  carryForward: true,
  maxCarryForward: null,
};
expect(leaveAfterChange(base)).toBe(7);
expect(leaveAfterChange({ ...base, treatment: "reset" })).toBe(24);
expect(leaveAfterChange({ ...base, carryForward: false })).toBe(24);
expect(leaveAfterChange({ ...base, maxCarryForward: 4 })).toBe(4);
expect(leaveAfterChange({ ...base, oldDays: null, balance: 0 })).toBe(24);
expect(leaveAfterChange({ ...base, balance: -2 })).toBe(-2);
// Two of the five days off are booked after the date.
expect(leaveAfterChange({ ...base, treatment: "reset", bookedFrom: 2 })).toBe(22);
expect(leaveAfterChange({ ...base, maxCarryForward: 4, bookedFrom: 2 })).toBe(2);
```

- [ ] Date tests: before the first day here, a past date before `leaveYearStart`, on or before the last settled day, and on or before the last applied change each return a message naming the earliest allowed date. The first day itself and a future date return null.
- [ ] Run `npx vitest run src/modules/employees/type-change.rules.test.ts`: fails. Implement. Passes.
- [ ] Implement `loadChangeReview`. The department follows the chosen role (`resolveOrgStructureIds`). Blockers, each with a clear label:
  - the type is the same as now, or not set up in this entity
  - the role is no longer available
  - no leave days for the new type or role (leave module on)
  - no active default shift on the new type (attendance module on)
  - a leave type that ends with a balance and no choice in `leaveTargets` (carry only)
  - a target that is not in the new setup, or comp off matched with anything but comp off
  - pending leave with a day on or after the date; approved leave from the date on in a leave type that ends
  - a date problem or `assertPayrollUnlockedForDates`
  - the person is not actively employed, or has a last working day before the date
  - a type change or an entity move is already scheduled
- [ ] Commit: `feat(people): work out what an employment type change does`

### Task 3: Apply, schedule, cancel

**Files:**

- Create: `apps/api/src/modules/employees/type-change.routes.ts`, `type-change.scheduler.ts`, `type-change.db.test.ts`, `apps/api/src/modules/notifications/events/employment-change.ts`
- Modify: `type-change.service.ts`, `move.service.ts` (a scheduled type change blocks a move), `employees.routes.ts`, `apps/api/src/main.ts`

**Produces:**

- `applyChange(changeId: string): Promise<void>`: locks the membership with `FOR UPDATE`, re-reads the change, returns if it is not `scheduled`, re-runs the review, then in one transaction writes the membership (type, role, department, shift), the leave entries, `before` and `after`, the status and an audit entry
- `runDueChanges(now?: Date): Promise<void>`, `startTypeChangeScheduler(intervalMs?)`, `stopTypeChangeScheduler()`, in the form of `move.scheduler.ts`, including how it stores `failure` and notifies once for each new reason
- `POST /:id/type-change/review` returns the review. `POST /:id/type-change` saves, and applies at once when due. `GET /:id/type-changes` lists history, newest first. `POST /:id/type-changes/:changeId/cancel` works only while `scheduled`. Request bodies are strict, so an `employeeNumber` gives 400.

Leave entries: read `balance` for every leave type, update the membership, read `balanceSummary` again, and write the difference to `leaveAfterChange` as one `adjustment` row (`sourceType` `employment_change`, `sourceId` `<changeId>:<leaveTypeId>`, `effectiveFrom` the date). For a leave type that ends, write its balance off, and add it to the chosen target if there is one.

- [ ] Database tests, set up as `move.db.test.ts` (`TYPE_CHANGE_DB_TEST=1`, throwaway database):
  - today, carry: type, role, department and shift change; 7 of 12 days left stays 7; one audit entry; same membership id and employee ID; no new membership
  - today, reset: the same person gets 24
  - a balance in a leave type that ends moves to the chosen one; comp off is unchanged
  - Intern to Full-Time and back in one leave year with carry: the balance is the same as before
  - future: nothing changes until `runDueChanges` runs on that day
  - run three days late, with leave taken in between: that leave counts against the new balance
  - `applyChange` twice at once: one set of leave rows
  - a leave request made after scheduling: status stays `scheduled` with a `failure`, membership and leave unchanged; once it is rejected, the next run applies it
  - no leave days, or no shift, on the new type: review shows the blocker, and saving gives 409
  - a phone number edited after scheduling: the edit stays
  - old leave, attendance, payslips and claims: same rows before and after, and the employee can still open their payslips and claims
  - own membership: 403. Another entity's person, role or leave type: 404 or 400. HR Admin: 403
  - cancel, then schedule again: works. Cancel an applied change: 409
- [ ] Run them: fail. Implement. Pass.
- [ ] Notify the employee when it applies, the person who scheduled it when it is stopped, and holders of `compensation.assign` that the type changed and the salary did not.
- [ ] In `PATCH /:id`, reject a different `employmentType` when one is already set: 409, "Use Change employee type, so the date and history are kept." Add a route test, and one that an empty type can still be set.
- [ ] Commit: `feat(people): apply and schedule employment type changes`

### Task 4: The window and the history

**Files:**

- Create: `apps/web/src/ui/ChangeEmployeeTypeDialog.tsx`, `apps/web/src/ui/EmployeeTypeHistory.tsx`, `apps/web/src/lib/employee-type-change.ts`, `employee-type-change.test.ts`
- Modify: `apps/web/src/pages/OrgEmployeePage.tsx`, `apps/web/src/ui/EmployeeProfileFields.tsx`, `apps/web/package.json` (add the test file to `test`)

**Produces:** `changeFormProblem(form, review): string | null`, `changeRequest(form, person): ChangeRequest` (an unchanged role is sent as null)

- [ ] Tests: a missing type, date, leave choice or reason gives a message; a leave type that needs a target gives a message until one, or "Do not carry", is chosen; an unchanged role becomes null. Run `pnpm --filter @hrms/web test`: fails. Implement. Passes.
- [ ] Build the dialog from `FormModal`, `Select`, `DetailList` and `Callout`, as `MoveEmployeeDialog` does. Steps: Type and date; Job role; Leave; Review. Neither leave choice is selected at first. Review shows the shift, leave days, notice period and "Employee ID: stays the same". Blockers show there with Confirm disabled.
- [ ] The confirm button reads "Change now", or "Schedule for 1 Feb 2027" for a later date.
- [ ] In Job details: Employee type is read only once set, with a "Change" button for people who hold the permission. Show a scheduled change with its reason if it is stopped, and Cancel. List past changes (date, from, to, by whom, reason), 10 rows a page.
- [ ] Check in the running app on a throwaway database, desktop and phone width: today, future, cancel, carry, reset, and each missing setup. Save screenshots.
- [ ] Run `pnpm check` and `pnpm build`. Commit: `feat(web): change employee type in one guided window`

### Task 5: Hide old payroll and reimbursements from Admins (waits for the PM)

**Do not start** until question 1 of the spec is answered. If the answer is "keep them visible", delete this task.

What the page asks for, made exact:

- "Old" means a payslip, payroll line or claim for a month that ended before the month of the last applied change. The month of the change counts as new.
- Admin lists, details, exports and downloads leave old records out. The employee's own pages do not change.
- Kaarya's own calculations (arrears, year-to-date tax, Form 16) still read them.
- Run totals still include them. Otherwise totals would stop matching what was paid.

**Files to change:** in `apps/api/src/modules/payroll`: `payroll-run.routes.ts`, `payroll-employee.routes.ts`, `imported-payslip-admin.routes.ts`, `reimbursement-claim.routes.ts`, `billables-read.routes.ts`, `form16.routes.ts`. One shared filter in `apps/api/src/lib`, not a copy in each route.

- [ ] Write the tests after the answer. At least: an Admin gets 404 for an old payslip and claim by direct link, the employee can download both, and arrears and Form 16 give the same figures as before.

### Task 6: Salary, band and level (waits for the PM)

**Do not start** until FR-06 on the page is final. What is already known:

- A band can have none, one or many salary templates, and a template has no amount. The yearly amount must always be entered.
- Changing a salary needs `compensation.assign`, which Admin and Finance hold.
- Move the body of the `POST /` transaction in `employee-compensation.routes.ts` into a shared function first, so there is one way to assign a salary.
- Audit entries and notifications never carry an amount.
- Missing salary setup becomes one more blocker on Review.

## Page requirements and where they are built

| Page                                 | Task                                        |
| ------------------------------------ | ------------------------------------------- |
| FR-01 new type, FR-02 effective date | 2, 3, 4                                     |
| FR-03 automatic policies             | 1 (shift), 2 (leave, notice, missing setup) |
| FR-04 job role                       | 2, 4                                        |
| FR-05 leave treatment                | 2, 3, 4                                     |
| FR-06 compensation                   | 6, waits for the PM                         |
| FR-07 employee ID                    | 3 (refused and tested), 4 (shown)           |
| FR-08 review and confirm             | 2, 4                                        |
| Section 4 permissions                | 1                                           |
| Section 7 history and audit          | 3, 4                                        |
| Section 8 old records kept           | 3                                           |
| Section 8 hidden from Admins         | 5, waits for the PM                         |
| Section 10 edge cases                | 2, 3; missing compensation in 6             |
| Company policies by employee type    | Not planned. Question 4 of the spec         |
