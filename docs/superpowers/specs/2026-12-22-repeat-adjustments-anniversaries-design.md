# Repeating payslip adjustments and work-anniversary alerts

## Why

Finance enters the same deduction or extra pay month after month (a laptop
recovered over six payslips, an allowance paid over three) and has to remember
it each time. Finance also wants to know who reaches a work anniversary that
matters to them (12 months, 14 months, 24 months…), at the moment they run
that month's payroll, so they can act on increments or bonuses.

## 1. Repeat for N months

- The Adjust payslip "Add item" form gets a **Months** stepper (− n +), 1 to 60,
  default 1. Works for earnings and deductions; reimbursements stay one-off.
- Months = 1 behaves exactly as today.
- Months > 1 saves a **plan** (`PayrollRecurringAdjustment`: person, kind, label,
  amount, taxable, total months, the month it starts, stoppedAt) and adds the
  first line to this payslip.
- Every later payroll calculation adds the plan's line to that person's draft,
  for months on or after the start month, while instalments are left. The
  Finance view shows "· 2 of 6" beside the line. The PDF and the employee's view
  show the line as a normal row (label and amount only).
- An instalment counts only when it is on a payslip that is not skipped. A
  month with no payslip, or a skipped one, does not use one up.
- **Remove** on a repeating line asks: skip this month only (the plan runs one
  month longer) or stop the plan (no more lines from now on).
- **Edit** on a repeating line changes the plan too, so later months use the
  new name and amount.
- **Leaving (full and final):** on the payslip for the month the person leaves
  in, a repeating **deduction** takes all remaining instalments in one line
  ("Laptop deduction", amount × remaining, Finance view "· 4–6 of 6"). A
  repeating **earning** pays only that month's instalment and stops.
  (Ruling: earnings are not paid out early, since an instalment such as a
  retention bonus may depend on staying. Cost if wrong: Finance adds the rest
  by hand.)

## 2. Work-anniversary alerts

- Org setting **Anniversary alert months**: a list of whole months of service,
  default `12`. Edited from a "Anniversary alerts" button on the Payroll page
  (needs the permission that edits payroll runs).
- Months of service count from `joinedOn` (which already keeps tenure across a
  rejoin).
- When a payroll run is calculated, everyone on that run whose service reaches
  a listed month inside the run's period is shown in a banner on the run:
  "Asha Rao · 12 months on 23 Nov". It is a reminder only; pay does not change.
- The same calculation sends one in-app notification per run to people who can
  edit payroll runs ("3 people reach a work anniversary in December 2026"),
  once per run (event key per run).

## Out of scope

- Changing pay automatically on an anniversary.
- Repeating reimbursements.
- Recovering a repeating deduction when the person leaves with no payslip in
  their leaving month.

## Approaches considered

- **Copy the line forward on each calculation without a plan record.** No new
  table, but nothing knows the total or can be stopped cleanly. Rejected.
- **Plan record plus lines on payslips (chosen).** Payslips stay the record of
  what was paid; the plan only says what to add next.
- Anniversaries as a scheduled daily job: rejected; the run already loads the
  people and it is when Finance looks.
