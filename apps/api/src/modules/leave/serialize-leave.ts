const isoDate = (value: Date | null | undefined) =>
  value ? value.toISOString().slice(0, 10) : null;

const isoDateTime = (value: Date | null | undefined) => (value ? value.toISOString() : null);

type PersonUser = { firstName: string; lastName: string; email: string } | null | undefined;

const personName = (user: PersonUser) =>
  user ? [user.firstName, user.lastName].filter(Boolean).join(" ") || null : null;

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
  leaveType?: { id: string; name: string; code: string; paid?: boolean } | null;
  membership?: {
    id: string;
    employeeNumber: string | null;
    user?: {
      firstName: string;
      lastName: string;
      email: string;
      avatarUrl?: string | null;
    } | null;
    department?: { id: string; name: string } | null;
    designation?: { name: string } | null;
  } | null;
  approvedBy?: { id: string; user?: PersonUser } | null;
  cancelledBy?: { id: string; user?: PersonUser } | null;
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
    ? {
        id: row.leaveType.id,
        name: row.leaveType.name,
        code: row.leaveType.code,
        paid: row.leaveType.paid,
      }
    : undefined,
  membership: row.membership
    ? {
        id: row.membership.id,
        employeeNumber: row.membership.employeeNumber,
        name: personName(row.membership.user),
        firstName: row.membership.user?.firstName ?? null,
        lastName: row.membership.user?.lastName ?? null,
        avatarUrl: row.membership.user?.avatarUrl ?? null,
        departmentId: row.membership.department?.id ?? null,
        departmentName: row.membership.department?.name ?? null,
        designationName: row.membership.designation?.name ?? null,
      }
    : undefined,
  approvedByName: row.approvedBy ? personName(row.approvedBy.user) : null,
  cancelledByName: row.cancelledBy ? personName(row.cancelledBy.user) : null,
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
  carriedForward?: string;
  annualAllowance?: number;
  minNoticeDays?: number;
  paid?: boolean;
  compOff?: boolean;
  status?: string;
  cycleStart?: string | null;
  cycleEnd?: string | null;
  /** Interval of this cycle. Null is a leave year. */
  resetIntervalDays?: number | null;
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
  carriedForward: row.carriedForward ?? "0.00",
  annualAllowance: row.annualAllowance ?? null,
  minNoticeDays: row.minNoticeDays ?? 0,
  paid: row.paid ?? true,
  compOff: row.compOff ?? false,
  status: row.status,
  cycleStart: row.cycleStart ?? null,
  cycleEnd: row.cycleEnd ?? null,
  resetIntervalDays: row.resetIntervalDays ?? null,
});

export const serializeLeavePreview = (row: {
  leaveType: { id: string; name: string; paid: boolean; compOff: boolean; minNoticeDays: number };
  dayCount: string;
  balance: { entitlement: string; used: string; pending: string; available: string };
  paidDays: string;
  unpaidDays: string;
  notice: { minNoticeDays: number; gapDays: number; violated: boolean };
  issues: string[];
}) => ({
  leaveType: {
    id: row.leaveType.id,
    name: row.leaveType.name,
    paid: row.leaveType.paid,
    compOff: row.leaveType.compOff,
    minNoticeDays: row.leaveType.minNoticeDays,
  },
  dayCount: row.dayCount,
  balance: {
    total: row.balance.entitlement,
    used: row.balance.used,
    pending: row.balance.pending,
    available: row.balance.available,
  },
  paidDays: row.paidDays,
  unpaidDays: row.unpaidDays,
  notice: {
    minNoticeDays: row.notice.minNoticeDays,
    gapDays: row.notice.gapDays,
    violated: row.notice.violated,
  },
  issues: [...row.issues],
});

export const serializeLeaveSettings = (row: { autoApproval?: boolean | null }) => ({
  autoApproval: Boolean(row.autoApproval),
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
