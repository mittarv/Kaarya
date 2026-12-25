# Move an employee between entities: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One action moves a person from entity A to entity B, completely or not at all, and B can read the history A issued.

**Architecture:** History stays in A. A new append-only table links the two memberships, and one helper (`lib/employment-history.ts`) turns that link into a bounded, read-only list of earlier periods. The move itself is one transaction in `modules/employees/move.service.ts`; its check and its write run the same rules. Payroll reads A's settled payslips through the helper when B calculates.

**Tech Stack:** Express 5, Prisma 7 (MySQL 8.4), zod 4, vitest 4, React 19, TanStack Query.

**Spec:** `docs/superpowers/specs/2026-12-24-move-employee-between-entities-design.md`

## Global Constraints

- Entity ids for history come only from `hrms_ce_employee_moves`, never from a request.
- History is read-only and stops the day before the move. Every write uses the current membership.
- `people.move` in A guards every move endpoint, within its access scope.
- Move rows are never edited or deleted. A's payslips, totals and claims are never written by a move.
- Edits in `payroll-run.service.ts` and `payroll-run.routes.ts` stay small and local: another branch is changing them.
- Audit entries carry no salary, bank or tax values.
- The migration is hand-written and tested only on a new, separate database.
- Finance has not confirmed tax between two companies. Build as designed and say so.

## Review Focus

- Changing a payslip, claim, document or form id to one from A for someone who never moved: 404 (task 1, 4).
- A mid-month move: B's payslip for that month must count A's payslip for the same month in tax and Professional Tax (task 3).
- A leave request across the move date with a half day at either end keeps its half days on the right side (task 2).
- Returning to A after B: A's old leave ledger and stopped plans must not be counted again (task 2, 3).
- Two people press Move at the same moment, or press it twice: one move, one clear message (task 2).

### Task 1: Move table, history helper, payslips across entities

**Files:** create `apps/api/prisma/migrations/20261224120000_employee_moves/migration.sql`, `apps/api/src/lib/employment-history.ts` and its test; modify `schema.prisma`, `lib/permissions.ts`, `lib/access-catalog.ts`, `payslip-read.ts`, `me-payslip.routes.ts`, `payroll-employee.routes.ts`, `AGENTS.md`.

**Produces:**

- `EmploymentPeriod = { membershipId: string; organizationId: string; organizationName: string; before: Date }`
- `loadEarlierEmployments(db, organizationId: string, membershipIds: string[]): Promise<Map<string, EmploymentPeriod[]>>`, newest period first. An entity the person is in now is never listed.
- `loadEarlierEmployment(db, organizationId, membershipId): Promise<EmploymentPeriod[]>`
- `Viewer.earlier?: EmploymentPeriod[]` in `payslip-read.ts`; payslip list rows gain `entityName` and `fromEntity` (null for the current entity).

- [ ] Helper tests: A to B; A to B to A; A to B to C; never moved; a membership id from another entity returns nothing; the bound is the move date.
- [ ] Payslip tests: self list and admin list include A's rows before the date; an A payslip id opens in B only through the helper; self reads stay published only.
- [ ] Write the migration (table, foreign keys, `people.move` for every existing `org_admin` and `hr` role) and run it on a new database. Commit.

### Task 2: The check and the move

**Files:** create `modules/employees/move.service.ts`, `move.rules.ts`, `move.routes.ts` and tests, `notifications/events/employee-move.ts`; modify `leave.service.ts` (one exported reader), `employees.routes.ts` (mount, list rows), `serialize-member.ts`.

**Produces:**

- `splitLeave(leave, effectiveOn): { stays: LeaveRange | null; moves: LeaveRange | null }` in `move.rules.ts`
- `hasOpenMonth(input: { from: string | null; last: string; settled: ReadonlySet<string> }): boolean`
- `balancesOnMove(db, { organizationId, membershipId, on, released }): Promise<Array<{ leaveTypeId; name; compOff; days }>>`
- `loadMoveCheck(db, input): Promise<{ canMove; blockers: OffboardBlocker[]; leave; ... }>`
- `moveEmployee(input): Promise<{ moveId; toMembershipId; ... }>`
- `GET /:id/move-check?toOrganizationId&effectiveOn`, `POST /:id/move`, `GET /moves`, `GET /move-options?toOrganizationId`

- [ ] One test per blocker, one for the clean case.
- [ ] Balance test with different leave years: B's balance on the first day equals the days carried; two A types into one B type add up; not carried is zero for a matched type and normal for an unmatched one.
- [ ] Database tests on the separate database: full move, rollback on a late failure, two moves at once, A to B to A, third-entity department refused. Commit.

### Task 3: Payroll

**Files:** modify `payroll-run.service.ts`, `payroll-run.routes.ts`, `payroll-run.rules.ts`, `serialize-payslip.ts`, `employee-tds.service.ts`, `professional-tax.ts`, `notifications/events/payroll.ts`, `move.service.ts` (plans).

**Produces:** `employee.moved: true` in the payslip snapshot; `loadTdsHistory` and `loadProfessionalTaxWithheld` take `earlier?: Map<string, EmploymentPeriod[]>`; note code `tds_previous_entity_pending`.

- [ ] A's last payslip after a move is not a final settlement anywhere, and stays so once issued.
- [ ] 6 instalments, 2 taken in A: the plan in B has 4 and starts the month after.
- [ ] Tax for the year equals the same pay in one entity; Professional Tax stops at 2,500 across both. Commit.

### Task 4: Remaining history

**Files:** modify leave, attendance, claim, Form 16, document and identity reads for one person; the first-day-in-entity checks (`leave.service.ts`, `attendance-upload.validator.ts`, attendance list absences, `form16.rules.ts`, headcount reports).

- [ ] For each reader: A's record before the date is returned with `fromEntity`; one after the date and one of a person who never moved are not. Commit.

### Task 5: Screens, then the button

**Files:** create `apps/web/src/ui/MoveEmployeeDialog.tsx`, `EntityMovesPanel.tsx`, `apps/web/src/lib/employee-move.ts` and its test; modify `OrgHomePage.tsx`, `OrgEmployeePage.tsx`, `OrgAccessPage.tsx` and the history lists that show a "From A" label.

- [ ] Three steps: details, check, confirm. Tab and button need `people.move` and a second active entity.
- [ ] `pnpm check`, `pnpm build`, `pnpm test`, then a real move in the browser on the separate database. Commit.
