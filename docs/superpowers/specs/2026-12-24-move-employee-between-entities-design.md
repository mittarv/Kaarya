# Move an employee between entities

Size: a project. One new table. Build after
`2026-12-24-backdated-first-salary-design.md`.

## Why

An organization runs several entities. When Bargo moves from entity A to entity B,
HR has to offboard Bargo in A and onboard again in B. The leave balance, tax
already deducted and payslip history are lost to B, and Bargo loses access to
their own payslips from A.

In the code an entity is an `Organization` row. A person has one `Membership` per
entity, and payroll, leave types, salary templates, departments and employee
numbers all belong to one entity.

## Goals

- One action moves a person, completely or not at all.
- Bargo sees the full history from A inside B: payslips with their calculation, leave,
  attendance, claims, tax forms and documents. Since 30 Dec 2026 only Bargo and A's
  admins see them (HRMS-213); B's admins see ID proofs only.
- Pay, tax and leave carry on correctly in B.
- A's published payslips, payroll totals and filings do not change.

## Non-goals

- Moving several people at once.
- ~~A move date in the future.~~ Added on 29 Dec 2026: the move is scheduled and happens on that day.
- One person working in two entities at the same time.
- The separate "legal entity" list under Compliance. It stays as it is.

## Approaches

1. **Close in A, open in B, link the two (chosen).** History stays where it was
   issued and B reads it through the link. A paid the salary and deducted the tax,
   so its records stay true.
2. **Re-point every record from A to B.** One set of records, but A's closed
   payrolls would lose people and change their totals, and old payslips would sit
   in B payrolls that never ran.
3. **Copy the history into B.** B could work alone, but every month would exist
   twice and a later correction in A would leave B wrong.

## What people see

**Who:** anyone in entity A whose access includes the new **Move to another entity**
permission. It is listed with the other Employees permissions under Management in
Access & Permissions. Entity Admin and HR Admin have it by default, and an admin can
give it to other roles. Organization Superadmins have it inside any entity.

**Where:** Management > Employees.

    Onboarded (24) | Onboarding in progress (2) | Initiate Offboarding | Move to another entity

- The **Move to another entity** tab lists people moved out of and into this entity,
  with date and the other entity's name, and has a **Move an employee** button.
- The employee's own page has the same action, with the person already chosen.
- Without the permission, neither is shown and the API refuses. The tab is also hidden
  when the organization has only one active entity.

**What the person moving someone can see of B:** the names of active entities, and B's
departments, job titles, employee types, managers, shifts and leave types, only as choices in the form.
Nothing else in B. B does not have to approve the move. People in B who hold the same
permission get a notification naming the person, the date and who moved them.

**Step 1: details**

    Move Bargo to another entity
    New entity        [ B              v ]
    First day in B    [ 1 June 2026      ]
    Employee type     [ ... ]   Shift      [ from the type ]
    Department        [ ... ]   Job title  [ ... ]
    Manager           [ ... ]   Employee number [ EMP-0042 ]  (suggested, editable)

    Leave balance on 31 May
    A: Casual leave   4.5 days  ->  B: [ Casual leave v ]
    A: Study leave    2 days    ->  B: [ Do not carry v ]

The employee type is one of B's own; the type of the same name is suggested. Without a shift
or yearly leave days set up in B for it, the move is refused, also on the day of a scheduled
move. An employee ID that anyone else in B has or had cannot be given; IDs that are replaced
are kept in `hrms_ce_employee_number_history`.

**Step 2: check.** Anything that blocks the move is listed with a link to fix it.

**Step 3: confirm.** A summary, then **Move Bargo**. Afterwards it opens B's Assign
salary form starting on the first day in B. What A paid is not shown.

**Afterwards**

- In A: Bargo leaves the active list and shows "Moved to B on 1 June 2026".
- In B: a normal active employee. History from A carries a small "From A" label.
- Bargo signs in as before and lands in B. Old payslips are in the same list as
  new ones, each with the name of the company that issued it.
- A's admins do not see anything that happens in B.

## Blocked until fixed

| Situation                                                                            | What to do                                                  |
| ------------------------------------------------------------------------------------ | ----------------------------------------------------------- |
| Has direct reports, heads a department, or is the only admin or access manager       | Existing offboarding checks (`loadOffboardCheck`)           |
| Has an open exit case                                                                | Close or cancel it                                          |
| A has a finalized or published payslip that pays for a day on or after the move date | Choose a later date, or have Finance reopen a finalized one |
| A owes arrears and has no unsettled month left to pay them in                        | Reopen a finalized month, or pay them outside payroll       |
| Pending leave, comp-off, attendance correction or other request                      | Approve or reject it in A                                   |
| A claim is pending, or approved but unpaid with no unsettled month left in A         | Decide or pay it in A                                       |
| Already active in B, or runs B as an admin who is not an employee                    | Not supported; remove that access first                     |
| The move date is not after the first day of the current stint in A                   | Choose another date                                         |
| The days from the move date are in a locked period in A or B                         | Unlock the period, or choose a later date                   |

## What happens to each kind of record

| Record                                | On the move                                                                                                                                                                      |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Employment in A                       | Last working day is the day before. Uses the existing `exited` status, so every current filter and login check works; the move record is what makes it show as moved, not exited |
| Employment in B                       | `joinedOn` keeps the original joining date, for tenure and anniversaries. `rejoinedOn` is the first day in B, which payroll already treats as the day pay starts                 |
| Personal, bank and tax details        | Copied, including PAN and UAN. The PF account number is not copied, because it belongs to the employer                                                                           |
| Custom fields                         | Copied where B has a field with the same name                                                                                                                                    |
| Payslips and payroll                  | Stay in A. Only the employee and A's admins see them                                                                                                                             |
| Attendance before the move            | Stays in A. Only the employee and A's admins see it                                                                                                                              |
| Attendance on or after the move date  | Moves to B                                                                                                                                                                       |
| Leave history                         | Stays in A. Only the employee and A's admins see it                                                                                                                              |
| Leave balance                         | Set in B, see below                                                                                                                                                              |
| Approved leave after the move date    | Cancelled in A and created as approved in B, using the matched leave type. Leave across the move date is split                                                                   |
| Comp-off credits                      | Unused part moves to B with its expiry date                                                                                                                                      |
| Claims                                | Stay in A. Only the employee and A's admins see them                                                                                                                             |
| Repeating deductions and extra pay    | Remaining instalments continue in B, see below                                                                                                                                   |
| Salary                                | Assigned fresh in B, because templates belong to an entity                                                                                                                       |
| Documents and identity documents      | Stay in A. B's admins see ID proofs only; the employee and A's admins see all                                                                                                    |
| Form 16 / Form 130                    | Each company issues its own for the months it paid. Bargo sees both                                                                                                              |
| Biometric mapping                     | Removed in A so punches on a shared device stop landing there. Created in B if the same device ID is free, otherwise HR is told to map it                                        |
| Policy acknowledgements               | Start fresh, because B has its own policies                                                                                                                                      |
| Rewards, announcements, notifications | Stay in A                                                                                                                                                                        |

## Rules that need care

### Leave balance

The first time B works out a balance it grants the full allowance for the current
leave year, although Bargo already used part of that year in A. Without a correction
Bargo would get the year's leave twice. On the move:

1. Let B work out its own balance as it does today.
2. Add one adjustment so the balance equals the days carried from A.

The adjustment uses its own source type, so it is clear where it came from. The
leave engine does not change, and from the next leave year B's rules apply.
Days marked "Do not carry" are dropped. A leave type in B that nothing was matched to
keeps B's normal allowance. Two types in A may be matched to the same type in B; their
days are added together.

### Mid-month moves

A pays up to the day before and B pays from the first day. Both payslips split the
month by days, as they already do for joiners and leavers.

### Not a final settlement

The payslip for a person's last month is treated as full and final today. For a
move it must not be: no "Full and Final Settlement" heading, no final payslip
email, and no taking of all remaining instalments at once. `isFinalSettlement`
is used in the calculation, the run list, the PDF and the payslip view. The fact
that it was a move is saved in the payslip's employee details, so an issued
payslip never changes its heading later.

Yearly or quarterly pay earned in A is paid by A up to the last day, as for any
leaver. B starts counting from the first day there.

### Repeating items

A takes the instalment for its last month. The plan in A stops after it, and a new
plan in B starts the following month with the instalments left. Nothing is taken
twice in a month that both entities pay.

### Income tax and Professional Tax

For a move inside the same tax year, B's calculation adds the taxable pay and tax
on A's finalized and published payslips. It is read when B calculates, not copied,
because A's last payslip may be finalized after the move.

- It is added to whatever HR typed for employers before the organization.
- B's draft shows a warning while A's last payslip is not finalized.
- A's Professional Tax counts toward the yearly limit in B only when both entities have the same
  state saved in Professional Tax (India), because the limit is per state. If a state is missing it
  is not counted, and the payslip cannot be finalized until Finance saves the states or types in a
  Professional Tax amount.
- Only payslips in rupees count, as today.

### Reading history across entities

This is the one place where a request reads another entity's records, so it must be
narrow:

- One helper takes the signed-in entity and a membership in it. It returns the
  earlier memberships from the move table, each with its entity and end date.
- Only records from before that end date are returned. A later move back to A, or on
  to C, therefore works, and A never sees B's records unless the person returns.
- Entity ids always come from the move table, never from the request.
- History is read-only. Every write still uses the current membership.
- Only the employee reads it, on their own pages. B's admins see ID proofs, and the tax year's
  total on B's payslip, and nothing else from A.
- Bargo's own pages use the same helper, and still show published payslips only.

`AGENTS.md` rule 3 says every query filters on the signed-in entity. This helper is
the only exception, and that rule should be updated to name it.

### Returning to an entity

A person has one membership per entity. Moving back to A reopens the old one and
records the earlier period as a stint, as **Reactivate** does today. The history
helper joins the periods in order.

### Joining date

`joinedOn` is used in about 35 API files. Most want tenure and are right. These
want the first day in B and must be checked: earliest date for leave and attendance,
absences in the attendance list, Form 16 "employed during this year", and
headcount reports.

## Data

New table `hrms_ce_employee_moves`:

    id, userId
    fromMembershipId, fromOrganizationId
    toMembershipId, toOrganizationId
    effectiveOn        first day in the new entity
    createdByUserId, createdAt

Unique on `(fromMembershipId, effectiveOn)`. Indexed on `toMembershipId`. Rows are
never edited or deleted.

## How it is built

- `apps/api/src/modules/employees/move.service.ts`: the check, and the move.
- `GET /api/org/employees/:id/move-check` and `POST /api/org/employees/:id/move`, plus a
  read for the choices in B and one for the list of moves. All need the new
  `people.move` permission in A, and respect its access scope for the person.
- `people.move` is added to the access catalog and to the HR Admin template. Existing
  entities must receive it too, not only new ones.
- B's id comes from the request, so the server checks that B is an active entity of this
  organization and that every chosen department, job title, manager, shift and leave type
  belongs to B.
- The move runs in one transaction. It locks both entities' payrolls in a fixed
  order, then the membership, and runs every check again before writing.
- An audit entry is written in A and in B. Neither contains salary or bank details.
- The history helper sits in `apps/api/src/lib` and is used by the payslip, leave,
  attendance, claim, tax form and document reads for one person.
- B's monthly payroll list and totals do not include months A paid.

## Order of work

Each step can be reviewed alone. The tab and button stay hidden until step 5.

1. Move table, history helper, and payslips read across entities.
2. The check and the move: employment, profile, leave balance, attendance.
3. Payroll: not a final settlement, repeating items, tax and Professional Tax.
4. Remaining history: leave, attendance, claims, tax forms, documents.
5. The screens, then the button.

## Tests

- Bargo, January to May in A and from 1 June in B: 5 payslips from A plus B's in
  Bargo's own list, with A's name on A's payslips. B's admins list and open only B's.
- A's payroll totals are identical before and after.
- Move on the 1st, mid-month, and on the last day; paid days add up to the month.
- Leave balance on the first day in B equals the days carried, not that plus B's
  allowance, including with different leave year rules in A and B.
- Tax for the year in B equals the tax for the same pay in one entity.
- 6 instalments with 2 taken in A: 4 more in B, none doubled.
- A to B to A, and A to B to C: each entity sees only what it should.
- B cannot open an A payslip for someone who never moved, or by changing an id.
- Each blocker stops the move. A failure half way leaves nothing changed.
- Two moves at the same moment: one succeeds.
- Without `people.move` every move endpoint refuses. A department that belongs to a third
  entity is refused.

## Known limits

- A wrong move is fixed by moving the person back, from the next day at the earliest.
- If A corrects an old salary after the move, A has to reopen its last month to pay
  the arrears. Published months cannot be reopened, so that is paid outside payroll.

## My calls, please check

1. Old payslips are in Bargo's own list only. B's tax calculation still counts them, so
   B's payslip shows the taxable pay and tax of the year so far as one total.
2. The carried leave balance replaces B's allowance for the rest of the leave year.
3. A pays claims that were approved before the move.
4. Rewards stay in A and are not shown in B.
5. The PF account number has to be entered again in B.
6. A's admins can move someone into B without B approving it; B is notified.

Finance should confirm how tax is handled between two companies before step 3.
