const isoDate = (value: Date | null | undefined) =>
  value ? value.toISOString().slice(0, 10) : null;

const isoDateTime = (value: Date | null | undefined) => (value ? value.toISOString() : null);

type PersonUser = { firstName: string; lastName: string; email: string } | null | undefined;

const personName = (user: PersonUser) =>
  user ? [user.firstName, user.lastName].filter(Boolean).join(" ") || null : null;

type CreditRow = {
  id: string;
  amount: string;
  consumedAmount: string;
  status: string;
  expiresOn: Date | null;
};

/**
 * Where an approved comp off stands today. Used fully wins over expired so a credit
 * spent before it lapsed reads as used.
 */
export const compOffCreditState = (credit: CreditRow | null | undefined, today: string) => {
  if (!credit) return null;
  const open = Number(credit.amount) - Number(credit.consumedAmount);
  if (credit.status === "consumed" || open <= 0) return "used";
  if (credit.status === "expired") return "expired";
  if (credit.expiresOn && isoDate(credit.expiresOn)! < today) return "expired";
  return "active";
};

export const serializeCompOffRequest = (row: {
  id: string;
  membershipId: string;
  leaveTypeId: string;
  workDate: Date;
  dayPortion: string;
  amount: string;
  reason: string;
  status: string;
  reviewedAt: Date | null;
  decisionNote: string | null;
  cancelledAt: Date | null;
  createdAt: Date;
  proofStorageKey?: string | null;
  proofFileName?: string | null;
  proofMimeType?: string | null;
  proofFileSize?: number | null;
  leaveType?: { id: string; name: string; code: string } | null;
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
  reviewedBy?: { id: string; user?: PersonUser } | null;
  credit?: CreditRow | null;
  attendance?: {
    status: string;
    checkIn: Date | null;
    checkOut: Date | null;
    workedMinutes: number;
  } | null;
}) => {
  const today = new Date().toISOString().slice(0, 10);
  return {
    id: row.id,
    membershipId: row.membershipId,
    leaveTypeId: row.leaveTypeId,
    leaveTypeName: row.leaveType?.name ?? null,
    workDate: isoDate(row.workDate)!,
    dayPortion: row.dayPortion,
    amount: row.amount,
    reason: row.reason,
    status: row.status,
    reviewedAt: isoDateTime(row.reviewedAt),
    reviewedByName: row.reviewedBy ? personName(row.reviewedBy.user) : null,
    decisionNote: row.decisionNote,
    cancelledAt: isoDateTime(row.cancelledAt),
    createdAt: row.createdAt.toISOString(),
    proof: row.proofStorageKey
      ? {
          fileName: row.proofFileName || "proof",
          mimeType: row.proofMimeType,
          fileSize: row.proofFileSize,
        }
      : null,
    membership: row.membership
      ? {
          id: row.membership.id,
          employeeNumber: row.membership.employeeNumber,
          name: personName(row.membership.user),
          avatarUrl: row.membership.user?.avatarUrl ?? null,
          departmentName: row.membership.department?.name ?? null,
          designationName: row.membership.designation?.name ?? null,
        }
      : undefined,
    credit: row.credit
      ? {
          amount: row.credit.amount,
          used: row.credit.consumedAmount,
          expiresOn: isoDate(row.credit.expiresOn),
          state: compOffCreditState(row.credit, today),
        }
      : null,
    attendance: row.attendance
      ? {
          status: row.attendance.status,
          checkIn: isoDateTime(row.attendance.checkIn),
          checkOut: isoDateTime(row.attendance.checkOut),
          workedMinutes: row.attendance.workedMinutes,
        }
      : null,
  };
};

export const serializeCompOffSummary = (
  row:
    | { enabled: false }
    | {
        enabled: true;
        leaveType: { id: string; name: string; validityDays: number };
        available: string;
        earned: string;
        used: string;
        expired: string;
        pendingRequested: string;
        nextExpiry: Date | null;
      },
) =>
  row.enabled
    ? {
        enabled: true,
        leaveType: {
          id: row.leaveType.id,
          name: row.leaveType.name,
          validityDays: row.leaveType.validityDays,
        },
        available: row.available,
        earned: row.earned,
        used: row.used,
        expired: row.expired,
        pendingRequested: row.pendingRequested,
        nextExpiry: isoDate(row.nextExpiry),
      }
    : { enabled: false };
