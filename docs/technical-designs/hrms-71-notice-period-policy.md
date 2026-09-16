# HRMS-71 — Notice Period Policy

**Ticket:** [HRMS-71](https://plane.mittarv.com/mitt-arv/browse/HRMS-71/)  
**Consumer:** [HRMS-53](https://plane.mittarv.com/mitt-arv/browse/HRMS-53/)

**This is the thing:** Exit forms need **read-only notice days** from entity policy. HRMS-64 (handbook) and HRMS-42 (company policies) are **not** this engine.

See also: `docs/technical-designs/hrms-53-exit-case-management.md` §3.2.

## Purpose

Configure default (and optional employee-type) notice days; preview/calculate for Voluntary Exit & Offboarding.

## Model

`ExitNoticePolicy`: `organizationId`, `defaultNoticeDays`, optional rules by `employeeTypeId`, status.

## Rules

- `noticeDays = f(policy, membership, proposedLWD)` — employees cannot edit
- Offboarding `noticeApplicable=false` → skip/short-circuit Notice (same-day LWD)
- Snapshot `noticeDays` on `ExitCase` at create/ack

## APIs

`/api/org/exit/notice-policy` · `/api/org/exit/notice-preview`

## Out of scope

Jurisdiction matrices, auto calendar holds.
