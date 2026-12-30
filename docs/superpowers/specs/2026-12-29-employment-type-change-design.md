# Change an employee's type: design

Status: draft. It follows the Plane page "Employee Type Change". Answers marked **proposed** are ours and wait for the PM.

## What the Admin does

Employee page, Job details, **Change** beside Employee type. One guided window:

1. See the current type, choose the new one, and choose the date it starts. Both are required.
2. Keep or change the job role.
3. See the leave balance now and after, and choose **Carry forward** or **Reset**.
4. Review: old and new type, date, job role, leave, shift, leave days and notice period. Give a reason and confirm. There is no approval step.

A date of today or earlier applies at once. A later date is saved as "scheduled" and applies on that day in the entity's own time zone. It can be cancelled until then.

The employee ID is shown but cannot be changed here. The person keeps the same profile, documents and history.

## What Kaarya does today

- The type is plain text on the membership. Editing it replaces the old value: no date, no history.
- Leave days and notice period already read the type. Leave days set for a job title win over those set for the type. Notice falls back to the entity's default, so it is never missing.
- The current leave year's opening balance follows the new allowance on the next read.
- Shift is set per person. **An employee type has no shift**, although the page assumes that this setup exists.
- Company policies target the entity, department, job title or location, never the type.
- `moveEmployee` already carries leave balances, and `runDueMoves` already applies dated changes. This follows both.

## Decisions

| #   | Question                         | Decision                                                                                                                                                             | From     |
| --- | -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| 1   | Leave treatment                  | The Admin chooses Carry forward or Reset, once for all leave types. See "Leave" below.                                                                               | Page     |
| 2   | Attendance policy                | Each employee type gets a default shift, set where employee types are edited. The change applies it. The Admin does not pick one.                                    | Page     |
| 3   | Missing setup                    | Confirm is blocked, with the reason, when the new type and role have no leave days, or the type has no active shift. Each check is skipped if that module is off.    | Page     |
| 4   | Employee ID                      | Never changes here. A request that contains one is refused.                                                                                                          | Page     |
| 5   | Pending leave                    | Requests with a day on or after the date must be approved or rejected first.                                                                                         | Proposed |
| 6   | Who can do it                    | New permission `people.change_type`, given to Admin only. HR Admin does not get it unless the PM says so.                                                            | Page     |
| 7   | Own type                         | Nobody can change their own type.                                                                                                                                    | Proposed |
| 8   | Past dates                       | Allowed inside the current leave year, but not on or before the last day covered by a finalized payslip or a locked payroll period.                                  | Proposed |
| 9   | Editing the type on the profile  | Allowed only while it is empty. After that it goes through this window.                                                                                              | Proposed |
| 10  | One scheduled change at a time   | Yes. Cancel it to schedule another.                                                                                                                                  | Proposed |
| 11  | A scheduled change that is stuck | Nothing is changed. It keeps its date, shows the reason, tells the person who scheduled it, and is tried again until it works or is cancelled. Same as entity moves. | Proposed |

Only what the Admin chose is stored. If someone edits another part of the profile before a scheduled date, that edit survives.

## Leave

| Leave type                                     | Carry forward                                              | Reset                               |
| ---------------------------------------------- | ---------------------------------------------------------- | ----------------------------------- |
| In both setups                                 | Keeps today's balance until the next leave year            | Starts again at the new yearly days |
| In both, but its rules do not allow carry over | Starts again at the new yearly days                        | Same                                |
| In both, with a carry over limit               | Keeps today's balance, up to the limit                     | Starts again at the new yearly days |
| Only in the new setup                          | Starts at the new yearly days                              | Same                                |
| Only in the old setup, with a balance          | Admin picks the leave type it moves to, or "Do not carry"  | Ends                                |
| Comp off                                       | Not touched. It was earned, and keeps its own expiry date. | Not touched                         |

Leave already approved for the date or later still counts against the new balance. Approved leave from the date on in a leave type that ends must be cancelled first.

Example: 12 days a year, 5 used, and the new type gives 24. Carry forward leaves 7. Reset gives 24.

**Proposed:** Reset gives the full yearly days, not a share for the months left. Kaarya has no part-year grant today.

## Waiting for the PM

Items 1 and 2 must not be built until answered. For the rest, the answers above are used until the PM says otherwise.

1. **Old payroll and reimbursements.** The page says that the current Admin cannot see records from before the change. In a type change the entity and its Admin usually stay the same. That Admin still needs those records for corrections, arrears, tax and Form 16. Should they really be hidden, and who then handles corrections?
2. **Salary, band and level.** The page says "to be finalized separately" (FR-06). The first version leaves salary and band as they are, and tells people who can assign salaries that the type changed.
3. **HR Admin.** The page says only Admin and Entity Admin, and also "HR must select". Should HR Admin have this too?
4. **Policies by type.** Company policies cannot target an employee type today. Is leave, shift and notice period enough for the first version?
5. The answers marked proposed above, above all the leave table.

## Known limit

Payroll reads the type when it calculates. A change in the middle of a month uses the new type's statutory rules for that whole month.
