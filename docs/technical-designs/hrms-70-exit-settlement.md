# HRMS-70 — Exit Settlement

**Ticket:** [HRMS-70](https://plane.mittarv.com/mitt-arv/browse/HRMS-70/)  
**Parent / consumer:** [HRMS-53](https://plane.mittarv.com/mitt-arv/browse/HRMS-53/)  
**Upstream stage:** [HRMS-69](https://plane.mittarv.com/mitt-arv/browse/HRMS-69/) Clearance

**This is the thing:** Settlement is the stage **after Clearance**. No settlement APIs/tables exist today; HRMS-53 must not invent payroll engines here.

See also: `docs/technical-designs/hrms-53-exit-case-management.md` §3.2.

## Purpose

Ops records settlement completion so ExitCase can move `settlement → closed`.

## Model

`ExitSettlementCase`: unique `exitCaseId`, `status` open|completed, notes, optional `amountsJson`, completedAt/By, optional document refs (HRMS-20).

## Rules

- Cannot close ExitCase until settlement `completed`
- MVP = manual complete + audit (no payslip/bank automation)

## APIs

`/api/org/exit/cases/:id/settlement`

## Out of scope

Payslips, statutory filings, payout rails (Finance / HRMS-43+).
