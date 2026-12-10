import { todayInTimeZone } from "../../lib/date-only.js";
import { segmentWorkedMinutes } from "./attendance-segments.js";
import { isOvernightShift } from "./attendance.constants.js";

const isoDate = (value: Date | null | undefined) =>
  value ? value.toISOString().slice(0, 10) : null;

const isoDateTime = (value: Date | null | undefined) => (value ? value.toISOString() : null);

const shiftIsoDate = (iso: string, days: number) => {
  const date = new Date(`${iso}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};

const isLiveAttendanceDay = (
  workDate: string,
  shiftType: { startTime?: string | null; endTime?: string | null } | null | undefined,
  options?: { today?: string; timeZone?: string; now?: Date },
) => {
  const now = options?.now ?? new Date();
  const today = options?.today ?? todayInTimeZone(options?.timeZone ?? "UTC", now);
  if (workDate >= today) return true;
  if (
    shiftType?.startTime &&
    shiftType?.endTime &&
    isOvernightShift(shiftType.startTime, shiftType.endTime) &&
    workDate === shiftIsoDate(today, -1)
  ) {
    // Allow live accumulation only while the overnight shift has not yet reached its end time.
    const [endH, endM] = shiftType.endTime.slice(0, 5).split(":").map(Number);
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: options?.timeZone ?? "UTC",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).formatToParts(now);
    const nowH = Number(parts.find((p) => p.type === "hour")?.value ?? "0");
    const nowM = Number(parts.find((p) => p.type === "minute")?.value ?? "0");
    return nowH * 60 + nowM < (endH ?? 0) * 60 + (endM ?? 0);
  }
  return false;
};

export const serializeAttendanceRecord = (
  row: {
    id: string;
    organizationId: string;
    membershipId: string;
    workDate: Date;
    shiftTypeId: string | null;
    leaveRequestId: string | null;
    checkIn: Date | null;
    checkOut: Date | null;
    segments?: Array<{ id: string; checkIn: Date; checkOut: Date | null; source?: string | null }>;
    status: string;
    statusNote: string | null;
    statusSource: string | null;
    locked: boolean;
    createdAt: Date;
    updatedAt: Date;
    shiftType?: {
      id: string;
      name: string;
      code: string;
      startTime?: string | null;
      endTime?: string | null;
    } | null;
    membership?: {
      id: string;
      employeeNumber: string | null;
      departmentId: string | null;
      user?: { firstName: string; lastName: string; email: string } | null;
    } | null;
  },
  options?: { today?: string; timeZone?: string; now?: Date },
) => {
  const workDate = isoDate(row.workDate)!;
  const includeOpen = isLiveAttendanceDay(workDate, row.shiftType, options);
  const segments = row.segments ?? [];
  const hasClosedSegment = segments.some((segment) => segment.checkOut !== null);
  const workedMinutes =
    segments.length && (includeOpen || hasClosedSegment)
      ? segmentWorkedMinutes(segments, (options?.now ?? new Date()).getTime(), includeOpen)
      : null;

  return {
    id: row.id,
    organizationId: row.organizationId,
    membershipId: row.membershipId,
    workDate,
    shiftTypeId: row.shiftTypeId,
    leaveRequestId: row.leaveRequestId,
    checkIn: isoDateTime(row.checkIn),
    checkOut: isoDateTime(row.checkOut),
    segments: segments.map((segment) => ({
      id: segment.id,
      checkIn: segment.checkIn.toISOString(),
      checkOut: isoDateTime(segment.checkOut),
      source: segment.source ?? "web",
    })),
    workedMinutes,
    status: row.status,
    statusNote: row.statusNote,
    statusSource: row.statusSource,
    locked: row.locked,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    shiftType: row.shiftType
      ? {
          id: row.shiftType.id,
          name: row.shiftType.name,
          code: row.shiftType.code,
          ...(row.shiftType.startTime ? { startTime: row.shiftType.startTime } : {}),
          ...(row.shiftType.endTime ? { endTime: row.shiftType.endTime } : {}),
        }
      : undefined,
    membership: row.membership
      ? {
          id: row.membership.id,
          employeeNumber: row.membership.employeeNumber,
          departmentId: row.membership.departmentId,
          name: row.membership.user
            ? [row.membership.user.firstName, row.membership.user.lastName]
                .filter(Boolean)
                .join(" ") || row.membership.user.email
            : null,
        }
      : undefined,
  };
};

export const serializeRegularization = (row: {
  id: string;
  organizationId: string;
  membershipId: string;
  attendanceRecordId: string;
  proposedCheckIn: Date | null;
  proposedCheckOut: Date | null;
  proposedStatus: string | null;
  reason: string;
  status: string;
  approvedByMembershipId: string | null;
  approvedAt: Date | null;
  decisionNote: string | null;
  createdAt: Date;
  updatedAt: Date;
  record?: {
    id: string;
    workDate: Date;
    status: string;
    checkIn: Date | null;
    checkOut: Date | null;
  } | null;
  membership?: {
    id: string;
    employeeNumber: string | null;
    user?: { firstName: string; lastName: string; email: string } | null;
  } | null;
}) => ({
  id: row.id,
  organizationId: row.organizationId,
  membershipId: row.membershipId,
  attendanceRecordId: row.attendanceRecordId,
  proposedCheckIn: isoDateTime(row.proposedCheckIn),
  proposedCheckOut: isoDateTime(row.proposedCheckOut),
  proposedStatus: row.proposedStatus,
  reason: row.reason,
  status: row.status,
  approvedByMembershipId: row.approvedByMembershipId,
  approvedAt: isoDateTime(row.approvedAt),
  decisionNote: row.decisionNote,
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
  record: row.record
    ? {
        id: row.record.id,
        workDate: isoDate(row.record.workDate)!,
        status: row.record.status,
        checkIn: isoDateTime(row.record.checkIn),
        checkOut: isoDateTime(row.record.checkOut),
      }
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

export const serializeCompOffCredit = (row: {
  id: string;
  organizationId: string;
  membershipId: string;
  leaveTypeId: string;
  sourceWorkDate: Date;
  sourceNote: string | null;
  amount: string;
  status: string;
  consumedAmount: string;
  expiresOn: Date | null;
  createdAt: Date;
  updatedAt: Date;
  leaveType?: { id: string; name: string; code: string } | null;
}) => ({
  id: row.id,
  organizationId: row.organizationId,
  membershipId: row.membershipId,
  leaveTypeId: row.leaveTypeId,
  sourceWorkDate: isoDate(row.sourceWorkDate)!,
  sourceNote: row.sourceNote,
  amount: row.amount,
  status: row.status,
  consumedAmount: row.consumedAmount,
  expiresOn: isoDate(row.expiresOn),
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
  leaveType: row.leaveType
    ? { id: row.leaveType.id, name: row.leaveType.name, code: row.leaveType.code }
    : undefined,
});
