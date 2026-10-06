const isoDate = (value: Date | null | undefined) =>
  value ? value.toISOString().slice(0, 10) : null;

const isoDateTime = (value: Date | null | undefined) => (value ? value.toISOString() : null);

export const serializeLeaveRequest = (row: {
  id: string;
  organizationId: string;
  membershipId: string;
  leaveTypeId: string;
  startDate: Date;
  endDate: Date;
  startHalfDay: string | null;
  endHalfDay: string | null;
  dayCount: string;
  status: string;
  balanceAtSubmit: string;
  reason: string | null;
  approvedByMembershipId: string | null;
  approvedAt: Date | null;
  decisionNote: string | null;
  cancelledAt: Date | null;
  cancelledByMembershipId: string | null;
  cancelReason: string | null;
  createdAt: Date;
  updatedAt: Date;
  leaveType?: { id: string; name: string; code: string } | null;
  membership?: {
    id: string;
    employeeNumber: string | null;
    user?: { firstName: string; lastName: string; email: string } | null;
  } | null;
}) => ({
  id: row.id,
  organizationId: row.organizationId,
  membershipId: row.membershipId,
  leaveTypeId: row.leaveTypeId,
  startDate: isoDate(row.startDate)!,
  endDate: isoDate(row.endDate)!,
  startHalfDay: row.startHalfDay,
  endHalfDay: row.endHalfDay,
  dayCount: row.dayCount,
  status: row.status,
  balanceAtSubmit: row.balanceAtSubmit,
  reason: row.reason,
  approvedByMembershipId: row.approvedByMembershipId,
  approvedAt: isoDateTime(row.approvedAt),
  decisionNote: row.decisionNote,
  cancelledAt: isoDateTime(row.cancelledAt),
  cancelledByMembershipId: row.cancelledByMembershipId,
  cancelReason: row.cancelReason,
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
  leaveType: row.leaveType
    ? { id: row.leaveType.id, name: row.leaveType.name, code: row.leaveType.code }
    : undefined,
  membership: row.membership
    ? {
        id: row.membership.id,
        employeeNumber: row.membership.employeeNumber,
        name: row.membership.user
          ? [row.membership.user.firstName, row.membership.user.lastName]
              .filter(Boolean)
              .join(" ") || row.membership.user.email
          : null,
      }
    : undefined,
});

export const serializeBalance = (row: {
  leaveTypeId: string;
  leaveTypeName: string;
  leaveTypeCode: string;
  balance: string;
  used?: string;
  pending?: string;
  available?: string;
  entitlement?: string;
  adjusted?: string;
  annualAllowance?: number;
  minNoticeDays?: number;
  paid?: boolean;
  status?: string;
}) => ({
  leaveTypeId: row.leaveTypeId,
  leaveTypeName: row.leaveTypeName,
  leaveTypeCode: row.leaveTypeCode,
  balance: row.balance,
  used: row.used ?? "0.00",
  pending: row.pending ?? "0.00",
  available: row.available ?? row.balance,
  entitlement:
    row.entitlement ??
    (typeof row.annualAllowance === "number" ? String(row.annualAllowance) : row.balance),
  adjusted: row.adjusted ?? "0.00",
  annualAllowance: row.annualAllowance ?? null,
  minNoticeDays: row.minNoticeDays ?? 0,
  paid: row.paid ?? true,
  status: row.status,
});

export const serializeLedgerEntry = (row: {
  id: string;
  membershipId: string;
  leaveTypeId: string;
  amount: string;
  entryType: string;
  sourceType: string;
  sourceId: string;
  note: string | null;
  effectiveFrom: Date | null;
  effectiveTo: Date | null;
  createdAt: Date;
}) => ({
  id: row.id,
  membershipId: row.membershipId,
  leaveTypeId: row.leaveTypeId,
  amount: row.amount,
  entryType: row.entryType,
  sourceType: row.sourceType,
  sourceId: row.sourceId,
  note: row.note,
  effectiveFrom: isoDate(row.effectiveFrom),
  effectiveTo: isoDate(row.effectiveTo),
  createdAt: row.createdAt.toISOString(),
});
