# Payslips for months a backdated salary covers

Size: small. No database migration. Build this before the entity move.

## Why

Varsha is given a salary in December, effective 1 April. She should be paid for
April to December. Today that depends on the state of each month's payroll:

| Month's payroll     | Today                                              |
| ------------------- | -------------------------------------------------- |
| Not started         | Included when it is run                            |
| Started, still open | Missing until someone clicks Recalculate drafts    |
| Closed              | Left out, and no arrears are added in later months |

Arrears (`arrears.ts`) only correct months where the person already has a
finalized or published payslip. Someone with no payslip is never picked up, and
nobody is told.

## Goals

- Nobody with a salary for a month is silently missing from that month.
- Finance can add the person to those months in one click, closed months included.
- Nobody else's payslip changes.

## Non-goals

- Finalizing or publishing automatically. Finance reviews every new draft.
- Changing how arrears work for people who already have payslips.
- Late PF, tax or other filings for those past months. Finance handles them.

## What people see

**1. After saving a salary**

> Varsha has no payslip for April to November 2026.
> April to October are closed. Adding her reopens those payrolls for her payslip
> only; attendance and leave stay locked.
> [Add her to these months] [Not now]

- Without `payroll.edit`, there is no button: "Ask Finance to add her in Payroll."
- Months with no payroll yet are not listed. They include her when they are run.

**2. On each month's Payroll page**

> 1 person has a salary for this month but no payslip: Varsha. [Add]

This covers salaries saved before this change, and anyone who chose "Not now".
It also covers a month where every payslip is published, where the
Recalculate drafts button is hidden today.

## Rules

- **A month is missing** when a payroll run exists, the person was employed and
  had a salary on at least one day of it, and they have no payslip in that run.
- Employment dates come from the current stint and earlier stints. Someone who
  joined on 10 June starts in June, for 10 June onwards.
- A **skipped** payslip is not missing. Finance skipped it on purpose.
- Someone who has left is still added for the months they worked.
- A person marked exited with no last working day is not added. They stay in the
  existing list of people to fix.
- The server works out the months again when the button is clicked. The browser
  sends only the person, never a list of months.
- Months are added **oldest first**, in one transaction. If one fails, none are
  added.
- **A closed month** is reopened by clearing the run's `closedAt`. The attendance
  and leave lock stays on. Published payslips still cannot be changed. Publishing
  the new payslip with "Lock period" ticked closes the month again, as today.
- Finalize in month order, oldest first, so each month's tax counts the ones
  before it. The page says so when an earlier month still has a draft.
- Each month added, and each month reopened, is written to the audit log.

## Example

Varsha joined on 15 May, salary effective 1 April, saved on 24 December.
April to October are closed, November is open, December has not been run.

- April: not missing, she had not joined.
- May: added, paid from 15 May.
- June to October: added, those payrolls reopen.
- November: added.
- December: included when it is run.

## How it is built

- `payroll-run.service.ts`: one function that returns the missing months for a
  person, or the missing people for a run. Both screens use it. Reuse
  `rosterForPeriod`, `currentStint` and `earlierStints`.
- `POST /api/org/payroll/runs/add-missing` with `{ membershipId, runId? }`,
  guarded by `payroll.edit`. With `runId` it adds that month only.
  It calls `lockPayrollRuns` first, then `calculateRun` with
  `membershipIds: [membershipId]` for each month. That already limits the work to
  one person. Register it before the `/:id` routes.
- `POST /employee-compensation` returns `missingMonths` (label, open or closed)
  next to the existing `warning`.
- The run response returns `missingPeople` (id and name).
- Web: `AssignCtcModal.tsx` and `OrgPayrollPage.tsx`, with the existing banner and
  button components.

## Tests

- Closed, open and not-started months, as in the example above.
- Joined after the salary date; left before today; rejoined with a gap.
- A skipped payslip is not listed or replaced.
- Other people's payslips in a reopened month are identical before and after.
- The attendance and leave lock is still active after a month is reopened.
- A person with an April payslip but none for May gets an April arrears line once,
  not once per added month.
- Clicking twice adds nothing the second time.
- A person or run from another entity is refused.

## Approaches

1. **A payslip per missed month (chosen).** Matches the request that payroll is
   calculated for every month, and gives the employee a payslip for each.
2. **One lump sum in the next payroll.** Less work for Finance, but April to
   November would have no payslips, and leave without pay in those months would be
   hard to show.
3. **Add people automatically on save.** One click fewer, but saving a salary would
   reopen closed payrolls without Finance agreeing.

## My calls, please check

- A closed month reopens without unlocking attendance and leave.
- Adding people needs the right to edit payroll, not only to assign salaries.
