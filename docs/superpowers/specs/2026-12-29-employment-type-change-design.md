# Change an employee's type: design

Status: draft. It follows the PM's seven steps. The answers marked **proposed** are waiting for the PM.

## What HR does

One guided window on the employee's page:

1. Choose the new employee type and the date it starts.
2. Keep or change the job role and the band.
3. See the leave and notice period that the new type and role bring. Keep or change the shift.
4. Keep the salary, or choose a template and enter the yearly amount.
5. Keep or change the employee ID.
6. Review old and new side by side, give a reason, and confirm. There is no approval step.

A date of today or earlier applies at once. A later date is saved as "scheduled" and applies on that day in the entity's own time zone. HR can cancel it until then.

## What Kaarya does today

- The type is plain text on the membership. Editing it replaces the old value: no date, no history.
- Leave days, notice period and statutory eligibility already read the type. A leave allowance set for a job title overrides the one for the type.
- The current leave year's opening balance is updated to the new allowance on the next read. A change in month 7 therefore gives the new type's full year.
- Shift is set per person. Company policies target the entity, department, job title or location, never the type.
- A band can have none, one or many salary templates. A template has no amount, so the yearly CTC is always entered.
- HR Admin does not hold `compensation.assign`. Only Admin and Finance do.

## Decisions

| #   | Question                                    | Decision                                                                                                                                                |
| --- | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Leave when the type changes mid-year        | **Proposed:** a share of each. Old allowance for the days before the date, new allowance from it, rounded to half a day. Days already used still count. |
| 2   | A leave type the new setup does not include | It ends on the date. Booked or pending leave of that type from the date on must be cancelled first.                                                     |
| 3   | Past dates                                  | **Proposed:** allowed, but not on or before the last day covered by a finalized payslip or a locked payroll period.                                     |
| 4   | Who can do it                               | New permission `people.change_type`, given to Admin and HR Admin. Nobody can change their own type.                                                     |
| 5   | Salary                                      | Optional, and needs `compensation.assign`. Without it the step is hidden, and people who can assign salaries are told that the type changed.            |
| 6   | Employee ID                                 | **Proposed:** the old ID stays in the history but is not searchable in the first version.                                                               |
| 7   | Editing the type on the profile             | Allowed only while it is empty. After that it goes through this window.                                                                                 |
| 8   | Probation dates and new letters             | **Proposed:** not part of this.                                                                                                                         |
| 9   | One scheduled change at a time              | Yes. Cancel it to schedule another.                                                                                                                     |

Only what HR chose to change is stored. If someone edits the person's department before a scheduled date, that edit survives unless the change also sets a department.

A scheduled change runs its checks again on its day, except the payroll date check. Payroll is often finalized before month end, and the existing arrears logic covers any pay difference. If one fails (ID taken, template archived, person left), nothing is changed, it is marked failed with the reason, and the person who scheduled it is notified.

## Known limit

Payroll reads the type when it calculates. A change in the middle of a month uses the new type's statutory rules for that whole month. Salary is still split by date, as today.

## Phase 2, a separate plan

PM step 2 also asks for attendance and other policies by type. That needs new setup: a default shift on each employee type, and "employee type" as a target for company policies. Phase 1 works without it.
