/** Salary structure screens. Own-pay access (`compensation.self.view`) is not included. */
export const SALARY_ACCESS_PERMISSIONS = [
  "compensation.view",
  "compensation.assign",
  "compensation.components.manage",
  "compensation.templates.manage",
] as const;

/** Reimbursement administration. Own claims (`reimbursement.self.*`) are not included. */
export const REIMBURSEMENT_OPS_PERMISSIONS = [
  "reimbursement.categories.manage",
  "reimbursement.claims.review",
  "reimbursement.claims.finance_approve",
  "reimbursement.disbursement.manage",
  "reimbursement.reports.view",
] as const;

/** Monthly payroll runs. Own payslips (`payslip.self.view`) are not included. */
export const PAYROLL_RUN_PERMISSIONS = [
  "payroll.view",
  "payroll.create",
  "payroll.edit",
  "payroll.delete",
  "payroll.export",
] as const;

export const FINANCE_ACCESS_PERMISSIONS = [
  ...SALARY_ACCESS_PERMISSIONS,
  ...REIMBURSEMENT_OPS_PERMISSIONS,
  ...PAYROLL_RUN_PERMISSIONS,
] as const;

const hasAny = (permissions: readonly string[] | undefined, ids: readonly string[]) =>
  ids.some((id) => permissions?.includes(id));

export const hasSalaryAccess = (permissions: readonly string[] | undefined) =>
  hasAny(permissions, SALARY_ACCESS_PERMISSIONS);

export const hasReimbursementOpsAccess = (permissions: readonly string[] | undefined) =>
  hasAny(permissions, REIMBURSEMENT_OPS_PERMISSIONS);

export const hasPayrollAccess = (permissions: readonly string[] | undefined) =>
  hasAny(permissions, PAYROLL_RUN_PERMISSIONS);

/** Who can freeze or reopen a payroll period. */
export const PAYROLL_LOCK_PERMISSIONS = [
  "attendance.payroll_exception",
  "leave.payroll_exception",
  "payroll.edit",
  "policies.configure",
] as const;

export const hasPayrollLockAccess = (permissions: readonly string[] | undefined) =>
  hasAny(permissions, PAYROLL_LOCK_PERMISSIONS);

/** Payroll runs and payslips disappear when the organization turns the module off. */
export const payrollModuleEnabled = (modules: ReadonlyArray<{ id: string }> | undefined) =>
  Boolean(modules?.some((module) => module.id === "payroll"));

export const hasFinanceAccess = (permissions: readonly string[] | undefined) =>
  hasSalaryAccess(permissions) ||
  hasReimbursementOpsAccess(permissions) ||
  hasPayrollAccess(permissions);
