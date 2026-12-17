# Finance Fixes and Payroll Features Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make payslips pay what the structure says, make custom formulas reliable, and add optional components, extra days worked, finance-added reimbursements and soft delete with reassign.

**Architecture:** The money rules stay in the pure modules: `formula-eval.ts`, `calculation-engine.ts` and `payslip-calc.ts`, each with vitest tests. The routes and `payroll-run.service.ts` only load data and pass it through. One Prisma migration adds the new columns. The web pages reuse the existing dialogs: the component form, `AssignCtcModal` and the payslip drawer in `OrgPayrollPage`.

**Tech Stack:** Express 5, Prisma (MySQL), zod, vitest, React/Vite, pdfkit.

**Spec:** `docs/superpowers/specs/2026-12-17-finance-fixes-design.md`

## Global Constraints

- Guard every route with `requirePermission("resource:action")`. Never branch on a role name.
- Return responses through `serialize…`. Take `organizationId` from `req.organizationId`, never from request input.
- Use soft deletes for components (`deletedAt`, `deletedByUserId`), and every component read filters `deletedAt: null`.
- Keep the `.js` extensions on relative API imports. Do not add tooling that imports the TypeScript compiler as a library.
- UI follows `docs/design-system.md`: tokens from `apps/web/src/index.css`, and no new fonts or colours.
- Amounts on published payslips never change.
- Low memory: run vitest with `--maxWorkers=1`. Typecheck with `GOMAXPROCS=2 GOMEMLIMIT=1500MiB npx tsc --noEmit --checkers 1`.
- Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. A salary version from before this change (no `componentCode`, and no `excludedComponentIds` on its payslip) must still calculate exactly as today. Tests: Task 4 "old slices unchanged" and Task 5 "falls back to live code".
2. An optional line is switched off on a payslip, and then the salary is revised mid-month. The switch-off applies to both versions, and the line is not paid at all. Test: Task 4 "excluded across two versions".
3. Extra days combined with LOP days in the same month, and extra days in a month with no salary. Extra pay must not depend on LOP, and no salary gives `no_compensation` as today. Test: Task 4 "extra days with LOP".
4. A component is renamed to a name that another component's formula uses. Saving checks names against the current catalog. Test: Task 7 "rename keeps formulas valid".
5. Delete is clicked for a component that only a deleted template or historical salaries use. It must soft-delete, not be refused. Test: Task 7 "history only → soft delete".

---

### Task 1: Schema and migration

**Files:**

- Modify: `apps/api/prisma/schema.prisma`
- Create: `apps/api/prisma/migrations/20261217120000_finance_fixes/migration.sql`

**Interfaces:**

- Produces:
  - `SalaryComponent`: `appliesToAll Boolean @default(true)`, `prorate Boolean @default(true)`, `referenceComponentId String?` (self relation `ComponentReference`, `onDelete: SetNull`), `deletedAt DateTime?`, `deletedByUserId String?`, plus `@@index([entityId, deletedAt])`.
  - `EmployeeCompensationLine`: `componentCode String? @db.VarChar(64)`.
  - `Payslip`: `extraDays Decimal @default(0) @db.Decimal(6, 2)`, `excludedComponentIds Json?`.

- [ ] **Step 1: Edit the schema** with the fields above.
- [ ] **Step 2: Write the SQL by hand.** MySQL may not be running, so `migrate dev` may not work. Write `ALTER TABLE` statements for `hrms_ce_salary_components`, `hrms_ce_employee_compensation_lines` and `hrms_ce_payslips`, with the FK `hrms_ce_salary_components_referenceComponentId_fkey` (ON DELETE SET NULL) and the index. Use the column names Prisma would generate. If MySQL is up, confirm with `pnpm --filter api exec prisma migrate diff`.
- [ ] **Step 3: Generate the client.** Run `pnpm --filter api exec prisma generate`. Expected: "Generated Prisma Client".
- [ ] **Step 4: Commit** with the message `feat(payroll): schema for optional components, extra days, soft-deleted components`.

### Task 2: Formula parsing and checking on save

**Files:**

- Modify: `apps/api/src/modules/payroll/formula-eval.ts`, `apps/web/src/lib/formula-eval.ts` (the same change)
- Test: `apps/api/src/modules/payroll/formula-eval.test.ts`

**Interfaces:**

- Produces: `checkFormula(formula: string, knownNames: string[]): FormulaResult`. Unknown names are an error. When every name is known, it evaluates with every name = 1000, and `CTC`/`GROSS` = 1200000, and returns that value.

- [ ] **Step 1: Write the failing tests**
  - `formulaReferences("{PF-EE} * 2")` equals `["PF-EE"]`. It must not include "PF" or "EE".
  - `formulaReferences("ctc * 0.1 + gross")` equals `[]`. Upper and lower case `CTC`/`GROSS`/`REF` are all skipped.
  - `checkFormula("BASIC *", ["BASIC"])` gives `ok:false` with `code:"formula_syntax"`.
  - `checkFormula("LUNCH + 1", ["BASIC"])` gives `ok:false` with `code:"formula_unknown_ref"`, and the message contains `LUNCH`.
  - `checkFormula("min(BASIC*0.12, 21600)", ["Basic Salary","BASIC"])` gives `ok:true`.
- [ ] **Step 2: Run the tests and see them fail.** Run `pnpm --filter api exec vitest run src/modules/payroll/formula-eval.test.ts --maxWorkers=1`. Expected: FAIL.
- [ ] **Step 3: Implement.** In `formulaReferences`, take out the `{…}` spans before the bare-word scan, and skip `ctc`/`gross`/`ref` in any case. Then add `checkFormula`.
- [ ] **Step 4: Run the tests again.** Expected: PASS.
- [ ] **Step 5: Commit** with `fix(payroll): formula refs in braces, checkFormula`.

### Task 3: Engine self-reference, optional-line selection and presets

**Files:**

- Modify: `apps/api/src/modules/payroll/calculation-engine.ts`, `apps/web/src/lib/salary-structure-preview.ts` (the same self-reference rule), `apps/web/src/lib/salary-structure.ts` (presets)
- Test: `apps/api/src/modules/payroll/calculation-engine.test.ts`

**Interfaces:**

- Produces:
  - `selectOptionalLines(lines: CalcLineInput[], optionalIds: ReadonlySet<string>, chosenIds: ReadonlySet<string>): { ok: true; lines: CalcLineInput[] } | CalcFailure`
  - Failure codes:
    - `optional_component_is_balance`: an optional line uses `remaining_*`.
    - `optional_component_referenced`: an unchosen optional line is the `referenceComponentId` of a kept line, or a kept line's formula names it. Use the resolve-by-id/code/name logic already in `calculateCompensation`, moved into a helper `resolveLineRef(lines, ref)`.

- [ ] **Step 1: Write the failing tests**
  - A line `special` with `custom_formula` `"CTC - BASIC - SPECIAL"` and code `SPECIAL`: `calculateCompensation` gives `code:"template_circular_reference"`.
  - `selectOptionalLines` with optional `lunch` not chosen gives lines without `lunch`. Then `calculateCompensation(1_200_000, …)` with `remaining_of_ctc` special still has `allocationTotal` 1,200,000.
  - Optional line with `remaining_of_ctc` gives `optional_component_is_balance`.
  - Optional `lunch` referenced by a `percent_of_component` line gives `optional_component_referenced`.
  - The preset tests change to `min(BASIC * 0.12, 21600)`, capped at 21,600, and `BASIC * 15 / 26 / 12`. With Basic 300,000, gratuity is 14,423.08.
- [ ] **Step 2: Run the tests and see them fail.** Run `pnpm --filter api exec vitest run src/modules/payroll/calculation-engine.test.ts --maxWorkers=1`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - In the formula validation loop, a ref that resolves to the line's own `componentId` returns `template_circular_reference` with the message "`<name>` cannot use itself in its formula."
  - Add `selectOptionalLines`.
  - In web `FORMULA_PRESETS`: label "PF: 12% of Basic, max ₹1,800/month", formula `min(BASIC * 0.12, 21600)`. Gratuity formula `BASIC * 15 / 26 / 12`, with the hint "Yearly provision ≈ 4.81% of Basic."
- [ ] **Step 4: Run the tests again.** Expected: PASS.
- [ ] **Step 5: Commit** with `fix(payroll): catch formula self-reference, optional line selection, correct PF/gratuity presets`.

### Task 4: Payslip maths

**Files:**

- Modify: `apps/api/src/modules/payroll/payslip-calc.ts`
- Test: `apps/api/src/modules/payroll/payslip-calc.test.ts`

**Interfaces:**

- Consumes: `isReferenceOnlyBase` from `calculation-engine.ts`.
- Produces:
  - `CompensationSliceLine` gains optional `calculationMethod?: string`, `referenceComponentId?: string | null` and `percent?: number | null`.
  - `PayslipCalcInput` gains `extraDays?: number` and `excludedComponentIds?: ReadonlySet<string>`.
  - `PayslipAdjustmentInput.kind` becomes `"earning" | "deduction" | "reimbursement"`.
  - `PayslipPayrollDeductionInput` gains `prorate?: boolean` (default true).
  - `PayslipItemDraft.source` gains `"extra_days"`.
  - The result gains `extraDays: number` and `extraDaysAmount: number`.
  - New note codes: `component_excluded`, `extra_days`.

- [ ] **Step 1: Write the failing tests** (September 2026, 30 days, `standard()` slice)
  - **Gross paid once:** the slice has Monthly Gross 204,000 fixed, and Basic/HRA/Allowance at 50/40/10% of it (`calculationMethod`/`referenceComponentId`/`percent` set). `grossEarnings` = 17,000, and no item has label "Monthly Gross".
  - **Old slices unchanged:** the existing tests pass untouched (lines without `calculationMethod`).
  - **Excluded:** `excludedComponentIds: new Set(["Special"])`. `grossEarnings` = 50,000, there is no Special item, and the notes include `component_excluded`.
  - **Excluded across two versions:** two slices split on 2026-09-16, both with Special, with Special excluded. There is no Special item.
  - **Extra days:** `extraDays: 2` gives the item `{source:"extra_days", label:"Extra days pay (2 days)", amount: 5333.33, taxable:true}`. That is (50,000+30,000)/30×2. `grossEarnings` = 85,333.33.
  - **Extra days with LOP:** `manualLopDays: 3, extraDays: 2`. Extra pay is still 5,333.33, and Basic+Special = 72,000.
  - **Reimbursement adjustment:** `{kind:"reimbursement", amount:1200, taxable:false}` goes to section `reimbursement`. `reimbursementTotal` = 1,200, net goes up by 1,200 and `grossEarnings` does not change.
  - **No proration:** a payroll deduction `{prorate:false, annualAmount:2400}` with 15 LOP days. The amount is 200. With the default (prorated), it is 100.
- [ ] **Step 2: Run the tests and see them fail.** Run `pnpm --filter api exec vitest run src/modules/payroll/payslip-calc.test.ts --maxWorkers=1`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - For each slice, skip earning lines where `isReferenceOnlyBase(line-as-calc-input, slice lines)` is true. When `calculationMethod` is missing, it is false, which keeps old data unchanged.
  - Skip `excludedComponentIds` in the monthly, once and periodic loops.
  - Extra pay is the sum of the latest covered slice's paid monthly earning rates (after both skips) ÷ `period.days` × `extraDays`, rounded with `roundMoney`.
  - Map reimbursement adjustments to section `reimbursement`, `taxable` as given.
  - With `prorate:false`, the deduction pays `rate` for the newest version that has any paid day (paid > 0), not per day.
- [ ] **Step 4: Run the tests again.** Expected: PASS.
- [ ] **Step 5: Commit** with `fix(payroll): pay Gross containers once, extra days, optional switch-off, reimbursement adjustments, PT without proration`.

### Task 5: Payroll run service

**Files:**

- Modify: `apps/api/src/modules/payroll/payroll-run.service.ts`, `apps/api/src/modules/payroll/payroll-run.rules.ts`
- Test: `apps/api/src/modules/payroll/payroll-run.rules.test.ts`

**Interfaces:**

- Consumes: Task 4 inputs, and Task 1 columns.
- Produces:
  - `BLOCKING_NOTE_CODES = ["negative_net_pay", "payroll_deduction_failed"] as const`
  - `blockingNotes(notes: Array<{code:string}>): string[]` in `payroll-run.rules.ts`

- [ ] **Step 1: Write the failing test.** `blockingNotes([{code:"payroll_deduction_failed"},{code:"unpaid_leave"}])` equals `["payroll_deduction_failed"]`.
- [ ] **Step 2: Run the test and see it fail.** Run `pnpm --filter api exec vitest run src/modules/payroll/payroll-run.rules.test.ts --maxWorkers=1`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - `compensationSlice` passes `calculationMethod`, `referenceComponentId` and `percent` (decimal to number), with `code: line.componentCode ?? line.component?.code ?? null`.
  - The payroll deduction query adds `deletedAt: null` and passes `referenceComponentId: component.referenceComponentId`. It also passes `prorate: component.prorate` into `payrollDeductions`.
  - The payslip input gets `extraDays: decimalToNumber(slip.extraDays) ?? 0` and `excludedComponentIds: new Set(asStringArray(slip.excludedComponentIds))`. Adjustment kind `reimbursement` passes through.
  - Store `extraDays` on the payslip values.
  - Finalize first calls `calculateRun(tx, run, { actorUserId, membershipIds: <members of selected drafts> })`, then re-reads. It refuses with 409 when any selected slip has `blockingNotes(notes).length > 0` or `netPay < 0`. The message: "`N` payslip(s) need attention: a payroll deduction could not be calculated or net pay is negative."
- [ ] **Step 4: Run the tests again,** including `payroll-routes.test.ts`. Expected: PASS. Update the mocks only where finalize now calls the calculation.
- [ ] **Step 5: Commit** with `fix(payroll): recalc on finalize, block failed deductions, % of component and no-proration for payroll items`.

### Task 6: Payroll routes for extra days, reimbursement adjustments and optional switch-off

**Files:**

- Modify: `apps/api/src/modules/payroll/payroll-run.routes.ts`, `apps/api/src/modules/payroll/payslip-read.ts`, `apps/api/src/modules/payroll/serialize-payslip.ts`
- Test: `apps/api/src/modules/payroll/payroll-routes.test.ts`

**Interfaces:**

- Produces:
  - `PATCH /:id/payslips/:payslipId` accepts `{ manualLopDays?, extraDays? }`. Each is 0–31 in half-day steps, and at least one is required.
  - `ADJUSTMENT_KINDS = ["earning","deduction","reimbursement"]`. A reimbursement's `taxable` defaults to false.
  - `PATCH /:id/payslips/:payslipId/components/:componentId` takes `{ excluded: boolean }`. It is refused with 409 unless the component has `appliesToAll=false` and is on the member's salary version for the period.
  - The payslip detail gains `extraDays: number`, `optionalComponentIds: string[]` (optional components on the salary for the period) and `excludedComponents: Array<{componentId:string; label:string}>`.

- [ ] **Step 1: Write the failing route tests**
  - A PATCH with `extraDays: 2` on a draft stores `extraDays: 2`. On a finalized slip it returns 409.
  - A POST adjustment with `kind:"reimbursement"` creates it with `taxable:false`.
  - A PATCH on components with a non-optional component returns 409.
- [ ] **Step 2: Run the tests and see them fail.** Expected: FAIL.
- [ ] **Step 3: Implement** in the existing `editDraft` pattern (draft only, then recalculate).
- [ ] **Step 4: Run the tests again.** Expected: PASS.
- [ ] **Step 5: Commit** with `feat(payroll): extra days, finance reimbursements, per-month optional switch-off`.

### Task 7: Component routes for new fields, formula checks and soft delete

**Files:**

- Modify: `apps/api/src/modules/payroll/salary-component.routes.ts`, `apps/api/src/modules/payroll/serialize-payroll.ts`, `apps/api/src/modules/payroll/salary-template.routes.ts` (add `deletedAt: null` to the component reads at about lines 98, 173 and 286)
- Test: `apps/api/src/modules/payroll/payroll-routes.test.ts` (mount `salary-component.routes` the same way the other routers are mounted)

**Interfaces:**

- Consumes: `checkFormula` (Task 2).
- Produces:
  - The body gains `appliesToAll?: boolean`, `prorate?: boolean` and `referenceComponentId?: string | null`.
  - Rules:
    - `referenceComponentId` is required when `calculationMethod==="percent_of_component"` and `appliesIn==="payroll"`.
    - It must be a live component of this org.
    - It is never itself.
    - `custom_formula` with a formula runs `checkFormula`. Known names are the codes and names of live components in the org, excluding this component (so self-reference fails).
  - `POST /validate-formula {formula, componentId?}` returns `{ success:true, data:{ ok:true, sample:number } }` or `{ success:true, data:{ ok:false, message } }`. It is guarded by `manage`.
  - `DELETE /:id` returns 409 `component_in_use`, with `data: { templates: Array<{id,name}>, employees: Array<{membershipId, compensationId, name}>, formulas: Array<{kind:"template"|"component", id, name}> }`. Otherwise it soft deletes: `deletedAt=now`, `deletedByUserId`, `status:"inactive"`, `nameKey:"deleted:<id>"`, `codeKey:null`. It writes an audit log entry.
  - "In use" means:
    - a template line on a template whose status is not deleted, as `componentId` or `referenceComponentId`
    - a compensation line on a version with status in `current`/`scheduled` (for statuses, follow `templateAssignmentsOn` in `salary-template.routes.ts`)
    - a live template line or live payroll-only component whose formula's `formulaReferences` resolve to this component's code or name
    - a live component with `referenceComponentId` equal to this id
  - Every `findMany`/`findFirst` on `salaryComponent` filters `deletedAt: null`.
  - The serializer adds `appliesToAll`, `prorate` and `referenceComponentId`.

- [ ] **Step 1: Write the failing tests**
  - A POST with formula `BASIC *` returns 400 `formula_syntax`.
  - A POST with `percent_of_component` + `payroll` and no reference returns 400.
  - `validate-formula` with `LUNCH*2` (no such component) gives `ok:false`.
  - **In use:** a DELETE while an active template uses the component returns 409, and `data.templates[0].name` is set.
  - **History only, so soft delete:** when only historical versions use it, the DELETE calls `tx.salaryComponent.update` with `deletedAt` set and never calls `delete`.
  - **Rename keeps formulas valid:** a PUT renaming component X is refused with 409 `component_in_use` when another live line's formula names X's old code or name. The message lists them.
- [ ] **Step 2: Run the tests and see them fail.** Expected: FAIL.
- [ ] **Step 3: Implement** the rules above. Put the usage lookup in `findComponentUsage(tx, entityId, component)`, used by both DELETE and PUT.
- [ ] **Step 4: Run the tests again.** Expected: PASS.
- [ ] **Step 5: Commit** with `feat(payroll): soft delete components with usage lists, check formulas on save`.

### Task 8: Salary assignment with optional components

**Files:**

- Modify: `apps/api/src/modules/payroll/employee-compensation.routes.ts`
- Test: `apps/api/src/modules/payroll/payroll-routes.test.ts`

**Interfaces:**

- Consumes: `selectOptionalLines` (Task 3).
- Produces:
  - `assignSchema` and the preview body gain `optionalComponentIds?: string[]` (uuid, at most 50).
  - The preview response gains `optionalComponents: Array<{componentId, name, chosen:boolean, locked:boolean, reason?:string}>`.
  - Compensation lines store `componentCode`.

- [ ] **Step 1: Write the failing test.** The preview with a template containing optional `lunch` and `optionalComponentIds: []` has no `lunch` in `lines`, and `allocationTotal` equals the CTC.
- [ ] **Step 2: Run the test and see it fail.** Expected: FAIL.
- [ ] **Step 3: Implement.**
  - `calcLinesFromTemplate` lines go through `selectOptionalLines`, with optional ids taken from `line.component.appliesToAll === false`.
  - `buildCalcFromTemplate` filters `component: { deletedAt: null }`.
  - On create, write `componentCode: line.code ?? null`.
- [ ] **Step 4: Run the tests again.** Expected: PASS.
- [ ] **Step 5: Commit** with `feat(payroll): choose optional components when assigning salary`.

### Task 9: Web salary structure (component form, delete dialog, assign dialog)

**Files:**

- Modify: `apps/web/src/pages/OrgSalaryStructurePage.tsx`, `apps/web/src/lib/salary-structure.ts` (types), `apps/web/src/ui/AssignCtcModal.tsx`

- [ ] **Step 1: Component form.**
  - Checkbox "Applies to every employee" (default ticked). Its note: "Untick for allowances only some people get. Choose them when assigning salary."
  - For payroll-only deductions:
    - Checkbox "Split by paid days" (default ticked). Its note: "Untick for PT and TDS."
    - With "% of component", a `Select` of live structure components for the reference.
  - Formula field:
    - The label becomes "Formula (yearly amount)".
    - While typing (debounced 400 ms), it calls `validate-formula` and shows either "Sample result: ₹…" or the error, using the existing field-error style.
    - Save is disabled while the check reports an error.
- [ ] **Step 2: Delete dialog.**
  - A 409 `component_in_use` shows three short lists from `data`:
    - templates with an "Open template" button (opens the existing template modal)
    - employees with a "Reassign" button (calls `openAssign(membershipId, reassignment)`, as the template flow does)
    - formulas with "Edit"
  - Its copy: "Remove it from these, then delete again. Past salaries and payslips keep it."
- [ ] **Step 3: Assign dialog.** List `preview.optionalComponents` as checkboxes. A locked one is disabled and shows `reason`. Send `optionalComponentIds` on preview and assign. On a revision, start with the current version's optional component ids.
- [ ] **Step 4: Check it.** Run `pnpm --filter web exec vitest run --maxWorkers=1` and the typecheck command. Expected: PASS.
- [ ] **Step 5: Commit** with `feat(web): optional components, formula check, delete with usage lists`.

### Task 10: Web payroll drawer, table and PDF

**Files:**

- Modify: `apps/web/src/pages/OrgPayrollPage.tsx`, `apps/web/src/ui/PayslipView.tsx`, `apps/web/src/lib/payroll.ts`, `apps/api/src/modules/payroll/payslip-pdf.ts`, `apps/api/src/modules/payroll/money-display.ts`
- Test: `apps/api/src/modules/payroll/payslip-pdf.test.ts`, `apps/web/src/lib/payroll.test.ts`

**Interfaces:**

- Produces:
  - `formatPayrollMoneyExact(value:number, currency:string)` in `money-display.ts`, which always shows 2 decimals.
  - `formatPayslipMoney` in `lib/payroll.ts`, which always shows 2 decimals.

- [ ] **Step 1: Write the failing tests**
  - `formatPayrollMoneyExact(8333.5,"INR")` equals `"₹8,333.50"`.
  - `formatPayslipMoney(11667,"INR")` equals `"₹11,667.00"`.
  - `pdfLayout` (export the page-height calculation as `payslipPageHeight(bodyHeight:number):number`): `payslipPageHeight(400)` equals `400 + 12 + 72`, because the footer follows the content. The page is never shorter than 400 points.
- [ ] **Step 2: Run the tests and see them fail.** Expected: FAIL.
- [ ] **Step 3: Implement.**
  - The PDF uses `formatPayrollMoneyExact`, places the footer at `bodyHeight + 12` and adds "Extra days: N" to the attendance line when greater than 0.
  - `PayslipView` and the run table use `formatPayslipMoney`.
  - The table hides the Reimbursements column, its header and its compact detail when every row's `reimbursementTotal` is 0.
  - In the drawer:
    - an "Extra days worked" number input beside the LOP input, sending `PATCH {extraDays}`
    - the adjustment type `Select` gets "Reimbursement"
    - optional lines show a switch; `excludedComponents` show with a "Pay this month" switch
  - `rowAction` (line about 557) also allows section `reimbursement` items whose source is `adjustment`.
- [ ] **Step 4: Run the tests again.** Expected: PASS.
- [ ] **Step 5: Commit** with `feat(payroll): exact amounts on payslips, no PDF gap, extra days and reimbursement in drawer`.

### Task 11: Full check and running app

- [ ] **Step 1: Run the API tests.** Run `pnpm --filter api exec vitest run src/modules/payroll src/modules/statutory --maxWorkers=1`. Expected: all pass.
- [ ] **Step 2: Run `pnpm check`, then `pnpm build`.** Expected: no errors.
- [ ] **Step 3: Start the app.** Start Docker Desktop, then run `docker compose up -d`, `pnpm db:migrate` and the dev servers (through `.claude/launch.json`).
- [ ] **Step 4: Create a test organization** through first-run setup on localhost. Keep the test login in a local file that is never committed, not in chat.
- [ ] **Step 5: Walk the browser checks** from the spec's Verification section. Fix anything that breaks, test-first.
- [ ] **Step 6: Final review.** Run a whole-branch review with the `superpowers:requesting-code-review` skill, then fix what it finds.
