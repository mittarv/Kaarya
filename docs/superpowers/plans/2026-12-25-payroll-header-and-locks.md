# Payroll Month Header, Period Locks and Out-of-Date Drafts Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give the payroll month page one clear next step, move period locks into Payroll, and warn when draft pay is out of date.

**Architecture:** The API reports the lock covering each month and gets one lock endpoint. The web app picks the main button with one pure function and wraps the payroll and locks screens in tabs. Out-of-date drafts come from the existing `calculateRun` in a preview mode that stops before saving, compared with the stored payslips.

**Tech Stack:** Express, Prisma and Vitest in `apps/api`; React, React Router and `tsx --test` in `apps/web`.

**Spec:** `docs/superpowers/specs/2026-12-25-payroll-header-and-locks-design.md`

## Global Constraints

- No database migration.
- Alerts use `--warning-surface`, `--warning-line` and `--warning-text`. No new colors.
- One primary button per toolbar.
- Guard routes with `requirePermission`. Every query filters on `organizationId` / `entityId` from the request context.
- `payroll-run.service.ts` is also edited by the entity-move branch: do not move or reformat surrounding code.
- Never reset, migrate or `db push` the shared local MySQL. Use a separate demo database.
- Commit to this branch only. Do not push.

## Review Focus

1. Drafts just calculated: nothing is out of date, arrears and TDS included (Task 4).
2. Salary edited in another tab while this page is open: Finalize checks again before asking (Task 6).
3. Switching month while a check is running: the old month's names never appear (Task 6).
4. Two locks each covering half a month: the page shows the lock's name and a link, with no Unlock (Task 1).
5. A draft for someone who left: listed as out of date, not a crash (Task 4).

---

### Task 1: API reports the lock, and can lock a month

**Files:**

- Modify: `apps/api/src/modules/payroll/payroll-run.service.ts` (beside `periodLockActive`)
- Modify: `apps/api/src/modules/payroll/payroll-run.routes.ts` (`runResponse`, `GET /`, new route)
- Modify: `apps/api/src/modules/payroll/payroll-run.rules.ts` (`payrollClosedMessage`)
- Test: `apps/api/src/modules/payroll/missing-payslips.test.ts`, `payroll-routes.test.ts`

**Interfaces:**

- Produces:
  - `periodLockFor(locks: LockRow[], period: { start: string; end: string }): PeriodLock | null`, where `LockRow = { id; periodName; startDate: Date; endDate: Date }` and `PeriodLock = { id: string; periodName: string; startDate: string; endDate: string; coversMonth: boolean }`. An exact match wins, else the first overlapping lock.
  - Run detail gains `periodLock: PeriodLock | null`; `periodLocked` stays. Each row of `GET /` gains `periodLocked: boolean`.
  - `POST /api/org/payroll/runs/:id/lock` (`...edit`) returns the run detail.

- [ ] **Step 1: Write failing tests**

```ts
const month = { start: "2026-12-01", end: "2026-12-31" };
// "an exact lock can be unlocked from the month"
expect(periodLockFor([lockRow("2026-12-01", "2026-12-31")], month)).toMatchObject({
  coversMonth: true,
});
// "a 26th to 25th lock is not the month's own"
expect(periodLockFor([lockRow("2026-11-26", "2026-12-25")], month)?.coversMonth).toBe(false);
// "two half-month locks are not the month's own"
expect(
  periodLockFor([lockRow("2026-12-01", "2026-12-15"), lockRow("2026-12-16", "2026-12-31")], month)
    ?.coversMonth,
).toBe(false);
// "no overlap"
expect(periodLockFor([lockRow("2026-10-01", "2026-10-31")], month)).toBeNull();
```

Route tests for `POST /:id/lock`, with `lockPayrollPeriod` mocked: `false` gives 409 and the message below; `true` gives 200 and one `CREATE` audit entry; a run of another entity gives 404.

- [ ] **Step 2: Run and see them fail:** `pnpm --filter api exec vitest run src/modules/payroll/missing-payslips.test.ts src/modules/payroll/payroll-routes.test.ts`
- [ ] **Step 3: Implement.**
  - `GET /` loads the entity's active locks once, not once per run.
  - The lock route follows `/:id/recalculate`: `lockPayrollRuns`, re-read the run, then `lockPayrollPeriod(tx, fresh, req.user!.id, today)`, with `today` from the organization's time zone.
  - 409 message: `Publish or skip every payslip first. A month can be locked once it is over.`
  - Audit through the existing `audit` helper: action `CREATE`, entity type `payroll_period_lock`, description `Locked leave and attendance for December 2026.` Not `UPDATE`: `writeAuditLog` drops an `UPDATE` with no `changedFields`.
  - `payrollClosedMessage` ends: `Unlock it on the payroll page to make changes.`
- [ ] **Step 4: Run the same command.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(payroll): report the lock covering a month, and lock from payroll`

### Task 2: Period locks tab

**Files:**

- Create: `apps/web/src/pages/OrgPayrollHomePage.tsx`, `apps/web/src/ui/UnlockPeriodModal.tsx`
- Modify: `apps/web/src/pages/OrgPayrollLocksPage.tsx`, `OrgPayrollPage.tsx` (list view), `OrgHomePage.tsx`, `apps/web/src/ui/OrgShell.tsx`, `apps/web/src/lib/finance-access.ts`, `apps/web/src/lib/payroll.ts` (types)
- Test: `apps/web/src/lib/finance-access.test.ts`

**Interfaces:**

- Consumes: `periodLocked` and `PeriodLock` from Task 1.
- Produces:
  - `payrollTabs(permissions: readonly string[] | undefined): Array<"runs" | "locks">` in `finance-access.ts`.
  - `UnlockPeriodModal({ lock, onClose, onUnlocked })`, where `lock: Pick<PeriodLock, "id" | "periodName" | "startDate" | "endDate"> | null`. It owns the reason field and the existing `PATCH /api/org/attendance/payroll-locks/:id` call.
  - `OrgPayrollPage` and `OrgPayrollLocksPage` accept `tabs?: ReactNode`, drawn under the page header. The month view ignores it.

- [ ] **Step 1: Write failing tests**

```ts
assert.deepEqual(payrollTabs(["payroll.view"]), ["runs"]);
assert.deepEqual(payrollTabs(["policies.configure"]), ["locks"]);
assert.deepEqual(payrollTabs(["payroll.edit"]), ["runs", "locks"]);
assert.deepEqual(payrollTabs(["payslip.self.view"]), []);
```

- [ ] **Step 2: Run and see them fail:** from `apps/web`, `pnpm exec tsx --test src/lib/finance-access.test.ts`
- [ ] **Step 3: Implement.**
  - `OrgPayrollHomePage` reads `?tab=locks`. It draws the locks page for that tab or when `"runs"` is not allowed, and otherwise the payroll page. A lock-only user never mounts `OrgPayrollPage`, so no payroll request is made.
  - Tabs reuse the `reim-tabs` markup, labels `Payroll runs` and `Period locks`, and show only when both are allowed.
  - `payroll-runs` in `OrgHomePage` allows anyone with at least one tab. `payroll-locks` redirects to `payroll-runs?tab=locks`.
  - The sidebar shows Payroll for either access and drops Payroll Locks.
  - The locks page heading becomes `Payroll`. Its form moves into a `FormModal` opened by a primary **Lock a period** button.
  - The runs table gains an `Attendance` column after Status: `Locked` or `Open`.
- [ ] **Step 4: Run** the test again, then `pnpm --filter web check:types`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): move payroll locks into a Payroll tab`

### Task 3: Month page header

**Files:**

- Modify: `apps/web/src/lib/payroll.ts`, `apps/web/src/ui/RowActions.tsx`, `apps/web/src/pages/OrgPayrollPage.tsx`, `apps/web/src/index.css`
- Test: `apps/web/src/lib/payroll.test.ts`

**Interfaces:**

- Consumes: `periodLock`, `POST /:id/lock`, `UnlockPeriodModal`.
- Produces:
  - `runNextStep(input: { counts: RunCounts; staleDrafts: number; periodLocked: boolean; monthEnded: boolean }): "finalize" | "publish" | "lock" | null`
  - `RowActions` accepts `trigger?: ReactNode` (always opens a menu, drawn as a ghost button) and `disabled?: boolean`, plus kinds `payslips` and `sheet`.

- [ ] **Step 1: Write failing tests.** `step(over)` fills in no payslips, 0 stale, unlocked, month ended.

```ts
assert.equal(step({ counts: { ...none, draft: 2 } }), "finalize");
assert.equal(step({ counts: { ...none, draft: 2 }, staleDrafts: 1 }), null);
assert.equal(step({ counts: { ...none, finalized: 3 } }), "publish");
assert.equal(step({ counts: { ...none, published: 5, skipped: 1 } }), "lock");
assert.equal(step({ counts: { ...none, published: 5 }, monthEnded: false }), null);
assert.equal(step({ counts: { ...none, published: 5 }, periodLocked: true }), null);
assert.equal(step({ counts: none }), null);
```

- [ ] **Step 2: Run and see them fail:** from `apps/web`, `pnpm exec tsx --test src/lib/payroll.test.ts`
- [ ] **Step 3: Implement.**
  - Order: Recalculate, Download, main button, `⋯`. Show conditions for Recalculate, downloads and Delete stay as they are.
  - Labels: `Finalize 2 drafts`, `Publish 3 payslips`, `Lock December`, with singular forms. Download holds `Payslips (PDF)` and `Payroll sheet (CSV)`.
  - `staleDrafts` is 0 until Task 6. When drafts are stale, Finalize is still drawn, as a ghost button.
  - Lock asks through `ConfirmDialog`: title `Lock December 2026?`, text `Leave and attendance for these dates cannot be changed until you unlock them.`
  - Under the dates: a pill `Leave and attendance locked` or `Leave and attendance open`, plus `Can be locked after 31 Dec 2026` while the month runs.
  - Locked with `coversMonth`: an **Unlock** button for anyone with `hasPayrollLockAccess`, which reloads the run. Otherwise: `Locked by "<periodName>"` with a link to `?tab=locks`.
- [ ] **Step 4: Run** the test again, then `pnpm --filter web check:types`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): one clear next step on the payroll month page`

Tasks 1 to 3 can ship here.

### Task 4: Find out-of-date drafts

**Files:**

- Modify: `apps/api/src/modules/payroll/payroll-run.service.ts` (`calculateRun`)
- Create: `apps/api/src/modules/payroll/stale-drafts.ts`
- Test: `apps/api/src/modules/payroll/stale-drafts.test.ts` (move the in-memory `database` and its row builders from `missing-payslips.test.ts` to `payroll-test-database.ts`, and import them in both)

**Interfaces:**

- Produces:
  - `calculateRun` option `preview?: PreviewRow[]`, where `PreviewRow = { payslipId: string; values: { currency; paidDays; unpaidLeaveDays; reimbursementTotal; netPay }; items: Array<{ section: string; label: string; amount: number }> }`.
  - `findStaleDrafts(tx: Tx, run: PayrollRunRow, actorUserId: string): Promise<StaleDraft[]>`, where `StaleDraft = { payslipId: string; name: string; reasons: string[] }`, sorted by name.

- [ ] **Step 1: Write failing tests.** Each starts from a real `calculateRun` on the in-memory tables.
  - `nothing is out of date right after calculating`, with a person who has arrears and TDS: `[]`.
  - `a salary changed later`: `[{ name: "Varsha", reasons: ["Salary changed on 23 Dec"] }]`.
  - `unpaid leave approved later`: `["Unpaid leave changed on 24 Dec"]`. `unpaid leave cancelled later`: the same wording.
  - `a reimbursement approved later`: `["Reimbursements changed"]`.
  - `a joining date moved into the month`: `["Pay details changed"]`.
  - `someone who left before the month`: listed with `["Pay details changed"]`.
  - `paid leave`, and `a salary change for someone published`: `[]`.
  - `checking writes nothing to payroll`: `payslip`, `payslipItem`, `payslipAdjustment`, `reimbursementClaim`, `payrollRun` and `auditLog` rows deep-equal a copy taken before.
- [ ] **Step 2: Run and see them fail:** `pnpm --filter api exec vitest run src/modules/payroll/stale-drafts.test.ts`
- [ ] **Step 3: Implement the preview.** With `options.preview` set, `calculateRun` skips both `retireDraft` calls, pushes a row and `continue`s right after `values` is built (only for people who already have a draft), and returns before the final `payrollRun.update`. `promoteDueCompensations` still runs: opening an employee's salary already does the same, and pay is wrong without it.
- [ ] **Step 4: Implement `findStaleDrafts`.**
  - A draft is out of date when it has no preview row, when any preview value differs, or when its items differ as a sorted list of `section|label|amount`. Compare money and days at 2 decimals.
  - Reasons, in this order, all that apply:
    - Salary: a `COMPENSATION_TIMELINE_STATUSES` version overlapping the month was created after the draft's `calculatedAt`. Use its `createdAt`.
    - Unpaid leave: `unpaidLeaveDays` differs. Date: the latest `updatedAt` after `calculatedAt` among that person's leave requests of unpaid types overlapping the month. Without one, `Unpaid leave changed`.
    - Reimbursements: `reimbursementTotal` differs.
    - None of these: `Pay details changed`.
  - Dates use the organization's time zone.
- [ ] **Step 5: Run** `pnpm --filter api exec vitest run src/modules/payroll`. Expected: PASS, existing tests unchanged.
- [ ] **Step 6: Commit** `feat(payroll): find drafts whose pay would change if recalculated`

### Task 5: Endpoint for out-of-date drafts

**Files:**

- Modify: `apps/api/src/modules/payroll/payroll-run.routes.ts`
- Test: `apps/api/src/modules/payroll/payroll-routes.test.ts`

**Interfaces:**

- Consumes: `findStaleDrafts`.
- Produces: `GET /api/org/payroll/runs/:id/changes` (`...edit`), returning `{ success: true, data: StaleDraft[] }`.

- [ ] **Step 1: Write failing tests:** a run of another entity gives 404; a closed and locked run gives `[]` without calling `findStaleDrafts`; otherwise its rows come back with only `payslipId`, `name` and `reasons`.
- [ ] **Step 2: Run and see them fail:** `pnpm --filter api exec vitest run src/modules/payroll/payroll-routes.test.ts`
- [ ] **Step 3: Implement** inside `prisma.$transaction(..., RUN_TX)`, so every read sees one moment. Do not call `lockPayrollRuns`: opening a page must not hold up someone finalizing.
- [ ] **Step 4: Run the same command.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(payroll): endpoint listing out-of-date drafts`

### Task 6: Amber alert

**Files:**

- Modify: `apps/web/src/pages/OrgPayrollPage.tsx`, `apps/web/src/lib/payroll.ts`, `apps/web/src/index.css`
- Test: `apps/web/src/lib/payroll.test.ts`

**Interfaces:**

- Consumes: `GET /:id/changes`, `runNextStep`.
- Produces: `StaleDraft` type; `staleAmong(stale: StaleDraft[], ids: string[]): StaleDraft[]`; `staleTitle(count: number): string`.

- [ ] **Step 1: Write failing tests**

```ts
assert.equal(staleTitle(1), "1 draft is out of date");
assert.equal(staleTitle(2), "2 drafts are out of date");
assert.deepEqual(
  staleAmong([varsha, ravi], [ravi.payslipId]).map((row) => row.name),
  ["Ravi"],
);
```

- [ ] **Step 2: Run and see them fail:** from `apps/web`, `pnpm exec tsx --test src/lib/payroll.test.ts`
- [ ] **Step 3: Implement.**
  - Load `/changes` in an effect on `detail`, only when `canEdit` and drafts exist. Clear the old result first and ignore an answer for an earlier `detail`. On failure, keep the page normal and show no error.
  - With stale drafts, Recalculate reads `Recalculate 2 drafts` in the warning tokens. A `payrun-callout` above the filters shows `staleTitle`, then `Recalculate before you finalize.`, then `Name: reasons`. Stale rows get a refresh icon beside `Draft`, with the accessible name `Out of date`.
  - Every finalize path goes through `askAction`. For `finalize` it fetches `/changes` again before opening the dialog; if that fails, it uses the last result.
  - If a chosen draft is stale, the dialog lists those people. Its confirm button is **Recalculate**, which recalculates and closes without finalizing. A ghost button in the text is **Finalize anyway**.
- [ ] **Step 4: Run** the test again, then `pnpm --filter web check:types`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): show when payroll drafts are out of date`

### Task 7: Full check

- [ ] **Step 1:** Run `pnpm --filter api test` and `pnpm --filter web test`. Expected: all pass.
- [ ] **Step 2:** Run `pnpm check`, then `pnpm build`. On this PC the format step fails on Windows line endings alone; confirm with `pnpm exec prettier --check . --end-of-line auto`.
- [ ] **Step 3:** On a separate demo database, at desktop and 375px width, check:
  - Every row of the spec's button table.
  - Lock and unlock a month, and a 26th to 25th lock.
  - A lock-only user: one screen, and no request to `/api/org/payroll`.
  - The old `payroll-locks` address.
  - Change a salary in a second tab, then finalize in the first: the dialog warns.
  - Menus and dialogs by keyboard.
- [ ] **Step 4:** Time `/changes` with 500 demo employees and report the number. Over 3 seconds, tell the user before shipping Tasks 4 to 6.
- [ ] **Step 5:** Remove only the demo data created here. Review the whole branch with superpowers:requesting-code-review and fix what it finds, test first.
