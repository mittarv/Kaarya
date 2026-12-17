# Finance fixes and payroll features: design

Date: 2026-12-17. Branch: `fix/finance-calculations`.
Based on a 25-finding finance audit and on requests from the payroll team.

## Why

Payslips can pay the wrong amount today. Both a Gross line and its parts get paid, and
PT/TDS can fail without anyone seeing it. The payroll team also lacks four things it
needs every month:

- paying for extra days worked
- allowances that only some employees get
- deleting a component without hitting a dead end
- reimbursements typed in by finance that show as reimbursements

This work succeeds when:

- a payslip pays what the salary structure says
- every amount on the table, the view and the PDF adds up
- none of these four jobs needs a workaround

## Goals for this round

### A. Correct money (audit must-fix and should-fix)

| #   | Fix                                                                                                                                                                                                                                                 |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Payroll skips "reference-only" earning lines, for example a Monthly Gross whose parts are paid. It uses the same rule as the CTC engine (`isReferenceOnlyBase`), worked out from the lines stored on each salary version. This needs no new column. |
| 2   | A payroll-only deduction can use "% of a component". The catalog stores `referenceComponentId`, and the form asks for it.                                                                                                                           |
| 3   | If a payroll-only deduction fails to calculate, finalize is blocked, the same way negative net pay blocks it.                                                                                                                                       |
| 4   | The PF preset becomes `min(BASIC * 0.12, 21600)` (₹1,800 a month). The gratuity preset becomes `BASIC * 15 / 26 / 12`. Their tests are corrected.                                                                                                   |
| 7   | A formula that names its own component is rejected as circular.                                                                                                                                                                                     |
| 9   | Payroll-only components get a "Split by paid days" setting, on by default. PT and TDS turn it off, so they deduct the full month.                                                                                                                   |
| 12  | Payslip amounts are shown with 2 decimals. Lines then add up to the totals, and net pay matches what is stored and paid.                                                                                                                            |
| 14  | The payroll table hides the Reimbursements column when no payslip in the run has a reimbursement.                                                                                                                                                   |
| 15  | The PDF footer follows the content instead of sitting at the bottom of the A4 page. This removes the blank band.                                                                                                                                    |
| 17  | Salary-version lines store the component code at assignment. Payroll formulas use that stored code, so renaming a code does not break old months.                                                                                                   |
| 20  | Finalize recalculates the selected drafts first, then finalizes them. Stale numbers are never locked.                                                                                                                                               |
| 21  | The formula parser treats `{PF-EE}` as one name.                                                                                                                                                                                                    |

### B. Custom formulas that work

- Formulas are checked when a component is **saved**, not first at payroll. The check covers syntax and names. Allowed names are `CTC`, `GROSS`, `REF`, and any existing component code or name in the organization. A bad formula returns 400 with a plain message.
- The form says that amounts are **yearly**. It checks the formula as the user types, using a new endpoint, `POST /salary-components/validate-formula`. The endpoint returns either an error or a sample value, and the form shows the result under the field.
- Formulas that refer to themselves are rejected (fix 7 in table A). The presets are corrected (fix 4 in table A).

### C. Optional components ("only for selected employees")

1. A component gets an **"Applies to every employee"** setting, on by default. With it off, the component is _optional_.
2. Templates can include optional components like any other line.
3. When finance **assigns or revises a salary**, the dialog lists the template's optional components with checkboxes. They are unticked by default.
4. Unticked components are removed before the CTC is calculated. The balance line (special allowance or remaining CTC) takes up the difference, so CTC still adds up.
5. The choice is saved with the salary version, through its lines, and applies every month.
6. On a **draft payslip**, finance can switch an optional line off for that month only. This is stored on the payslip as `excludedComponentIds` (JSON).
7. A switched-off line pays nothing that month. Its amount does not move to the balance line, and the payslip gets a note.

### D. Extra days worked

- A draft payslip gets an **"Extra days worked"** field next to "Loss-of-pay days". It takes 0 to 31, in whole or half days, and is stored as `Payslip.extraDays`.
- Extra pay = monthly earnings rate ÷ days in the month × extra days. The rate comes from the latest salary version and leaves out reference-only lines and lines switched off this month.
- The pay shows as one taxable earning line, "Extra days pay (N days)", and is part of gross.
- The PDF attendance line shows the extra days.

### E. Reimbursements added by finance

- Payslip adjustments get a third type, **Reimbursement**, next to Earning and Deduction.
- A reimbursement adjustment goes in the Reimbursements section and is not taxable by default. It is added to net pay but not to gross.
- It can be edited and deleted like the other adjustments.

### F. Deleting a component

Delete is a **soft delete**:

- It stamps `deletedAt` and `deletedByUserId` and sets the status to inactive.
- It changes `nameKey` to `deleted:<id>`, so the name can be used again.
- Every read filters on `deletedAt: null`.
- History (old salary versions and payslips) keeps its link to the component.

Delete is **refused while the component is still in use**. The response lists what uses it:

- templates (not deleted) that have the component as a line or as a % reference
- employees whose **current or scheduled** salary includes it
- formulas in templates or payroll-only components that name its code or name

The delete dialog shows these lists, with the same actions as template delete:

- **Open template**, to remove or replace the line
- **Reassign**, which opens the existing assign-salary dialog for that employee
- a link to edit each formula

```mermaid
flowchart LR
  D[Delete component] --> Q{Used by active template,<br/>current/scheduled salary,<br/>or a formula?}
  Q -->|yes| L[Show lists: Open template /<br/>Reassign employee / Edit formula]
  L --> D
  Q -->|no| S[Soft delete: deletedAt, inactive,<br/>name freed; history kept]
```

## Not in this round

Listed here so they are not lost:

- #10: applying statutory schemes (PF/ESI/PT slabs) in payroll. This is its own project.
- #11: a TDS engine (regimes, declarations, projection). This is its own project.
- #13: replacing the name-based "Gross" rule with an explicit flag on the template line.
- #16: sharing the engine between web and API through `packages/`.
- #18: counting attendance absences as loss of pay. This needs a product decision.
- #8, #19, #22–#24: smaller polish items.

## Must not happen

- Amounts on **published** payslips must not change.
- A component that history points at must never be hard-deleted.
- Nothing may silently become zero. A formula problem is either an error when saving or a blocker at finalize.

## Constraints

- Follow AGENTS.md:
  - guard routes with `requirePermission`
  - return responses through `serialize`
  - take `organizationId` from the auth context
  - use soft deletes
  - use design-system tokens
  - keep tables to 10 rows per page
- The machine is low on memory. Typecheck with `--checkers 1` and run vitest with `--maxWorkers=1`.
- Schema changes need a Prisma migration (MySQL).

## Approaches considered (C, optional components)

1. **Decide on each payslip, every month** (the user's first idea). Rejected: it can pay less than the CTC letter, and finance has to remember to tick it every month.
2. **Decide once on the salary version, with a per-month switch-off.** **The user chose this.**
3. **A separate eligibility list on the component** (employees and groups). Rejected: it adds a second place to manage pay, and that list can disagree with the salary version.

## Calls made while writing this (please check)

- An optional component cannot be the balance line. This applies to Remaining CTC and Remaining gross.
- If another line in the template uses an optional component as a % or formula reference, it cannot be left out when assigning. The dialog shows a reason.
- When a salary is revised, the dialog starts with the optional components the current version already has ticked.
- Extra days are paid at the rate of the latest salary version in the month.

## Left to the builder

- Migration names, and whether each new flag is a column or a JSON field.
- The exact wording of messages, following the existing tone.
- Whether "validate-formula" reuses the template validation route or gets its own route.

## Verification

1. Write unit tests (vitest) for every money rule above first.
2. Run `pnpm check` and the build.
3. Check manually in the running app on a local test organization:
   - create components, including an optional one and one with a formula
   - create a template, then assign salaries with and without the optional component ticked
   - run payroll with LOP, extra days, a reimbursement added by finance, and a PT item
   - check the table, the view and the PDF
   - delete a component that is in use and one that is not
