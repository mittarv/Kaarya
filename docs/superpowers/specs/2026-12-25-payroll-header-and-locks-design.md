# Payroll month header, period locks and out-of-date drafts

Size: medium. No database migration. Mockups were agreed in conversation; the
screens are described here so this file stands alone.

## Why

- The month page shows four buttons of similar weight, so the next step is unclear.
- Payroll Locks is a separate page under Finance, although it is part of
  finishing a month. A closed month sends people away to unlock it.
- When a salary or unpaid leave changes after drafts are calculated, the drafts
  are wrong until someone clicks Recalculate. Only a salary save says so, once.

## Goals

- One main button that is always the next step.
- Lock and unlock a month without leaving it.
- Nobody finalizes out-of-date pay without being told.

## Non-goals

- Changing what a lock blocks, or how pay is calculated.
- Recalculating automatically.
- Alerts for finalized or published payslips. Recalculate does not touch them.

## What people see

### Month page header

| State                                      | Main (blue) button |
| ------------------------------------------ | ------------------ |
| Drafts left, up to date                    | Finalize N drafts  |
| Drafts left, some out of date              | None; see below    |
| No drafts, some finalized                  | Publish N payslips |
| All published or skipped, month over, open | Lock November      |
| Same, but the month is still running       | None               |
| Locked                                     | None               |

- **Recalculate**: plain button, shown when it is today.
- **Download**: one menu with Payslips (PDF) and Payroll sheet (CSV).
- **Delete**: moves into a "⋯" menu, shown when it is today.
- Under the dates: "Leave and attendance open" or "locked". Open and still
  running adds "Can be locked after 31 Dec". Locked adds **Unlock**, which asks
  for a reason as it does today.

### Payroll page

- Two tabs: **Payroll runs** and **Period locks**. Payroll Locks leaves the sidebar.
- Payroll runs gains an **Attendance** column: Open or Locked.
- Period locks is today's Payroll Locks page. **Lock a period** opens the form
  in a dialog instead of keeping it on the page.

### Out-of-date drafts (amber)

- Recalculate becomes amber: "Recalculate 2 drafts". Finalize becomes a plain button.
- An amber notice reads "2 drafts are out of date" and lists each person with the
  reason, for example "Salary changed on 23 Dec". Each such row is marked in the table.
- Finalizing an out-of-date draft asks first: **Recalculate** or **Finalize anyway**.
- After recalculating, the page returns to normal.

## Rules

1. A draft is out of date only if recalculating would change its amounts or paid
   days, or drop the person. A change with no effect on pay shows nothing.
2. Causes named in the notice: salary, unpaid leave, reimbursements. Salary and
   leave show their date. Anything else reads "Pay details changed".
3. Locking from the month page needs every payslip published or skipped and the
   month to be over, the same as locking on publish.
4. **Unlock** on the month page works only when a lock covers exactly that month.
   For any other lock, such as 26th to 25th, show its name and a link to Period
   locks, because unlocking it would open days in another month.
5. People who can manage locks but not payroll see only the Period locks tab,
   with no salary figures.
6. The old Payroll Locks address opens the Period locks tab.
7. "Unlock the period in Attendance under Payroll locks" is reworded, since that
   place no longer exists.

## Approaches

**Where locks live.** Picked: month page and tab. Tab only still means leaving
the month. Month page only loses custom date ranges.

**Finding out-of-date drafts.**

| Way                                     | Trade-off                                             |
| --------------------------------------- | ----------------------------------------------------- |
| **Recalculate without saving, compare** | Exact, one set of rules. Slower on large companies    |
| Compare "last updated" times            | Fast, but false alarms, and misses deleted records    |
| Mark drafts when something is saved     | Fast to read, but every screen must remember to do it |

My call: the first.

## How it is built

- `calculateRun` gets a preview mode that returns results and writes nothing. It
  must be the same calculation, not a copy. The entity-move work edits this file
  too, so keep the change small.
- `GET /runs/:id/changes` returns the out-of-date drafts and reasons. The page
  loads it separately, so a slow check never delays the month. If it fails, the
  page stays normal and Recalculate still works.
- `POST /runs/:id/lock` (`payroll.edit`) reuses `lockPayrollPeriod`. Unlock uses
  the existing lock endpoint.
- The run response adds the lock covering the month: id, name, and whether it
  matches the month exactly. The run list adds locked or open.
- Amber uses the existing `--warning-*` tokens.

## Tests

- Preview writes nothing, and reports salary, unpaid leave and reimbursement changes.
- Paid leave, and changes to finalized or published people, report nothing.
- Lock is refused with drafts left, or before the month ends.
- A 26th to 25th lock cannot be unlocked from the month page.
- A lock-only user sees the locks tab and gets no payroll figures.
- The main button for every state in the table above.
- Both screens checked in the browser, phone width included.

## Order

1. Header, tabs and locks.
2. Out-of-date drafts.

Each can ship alone.
