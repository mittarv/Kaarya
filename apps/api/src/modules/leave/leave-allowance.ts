export type AllowanceOverride = {
  leaveTypeId: string;
  scopeKind: string;
  days: number;
};

/** Build the member's explicit allowances, with job title taking priority. */
export const resolveAllowanceOverrides = (rows: AllowanceOverride[]) => {
  const values = new Map<string, number>();
  for (const row of rows) {
    if (row.scopeKind === "employee-type") values.set(row.leaveTypeId, row.days);
  }
  for (const row of rows) {
    if (row.scopeKind === "job-title") values.set(row.leaveTypeId, row.days);
  }
  return values;
};

/** A policy is visible only when assigned, except comp off already earned by the member. */
export const hasAvailableLeaveType = (
  leaveTypeId: string,
  compOff: boolean,
  allowances: ReadonlyMap<string, number>,
  earnedCompOffIds: ReadonlySet<string>,
) => allowances.has(leaveTypeId) || (compOff && earnedCompOffIds.has(leaveTypeId));
