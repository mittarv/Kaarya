# HRMS-69 — Exit Clearance Checklist

**Ticket:** [HRMS-69](https://plane.mittarv.com/mitt-arv/browse/HRMS-69/)  
**Parent / consumer:** [HRMS-53](https://plane.mittarv.com/mitt-arv/browse/HRMS-53/) Exit Case Management

**This is the thing:** Clearance is a **pipeline stage** on `ExitCase`. HRMS-53 assumed an existing clearance workflow — **none exists in the repo**. This ticket builds it.

See also: `docs/technical-designs/hrms-53-exit-case-management.md` §3.2.

## Purpose

Checklist (asset return, access revoke, knowledge transfer, …) must complete before ExitCase leaves `clearance`.

## Model

- `ExitClearanceTemplate` + items (entity defaults)
- `ExitClearanceRun` per `exitCaseId`
- `ExitClearanceItem`: required, pending|done|waived, actor, note

## Rules

- Entering Clearance clones template → run
- Block advance to Settlement until required items done or waived (`exit.waive_clearance` + audit)
- Fold existing `loadOffboardCheck` blockers into Closed/clearance gates

## APIs

`/api/org/exit/clearance/templates` · `/api/org/exit/cases/:id/clearance`

## Out of scope

Automated IdP/IT ticket revoke (manual checklist MVP).
