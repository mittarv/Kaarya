import { writeAuditLog } from "./audit.js";
import { HttpError } from "./http.js";
import { LEAVE_MESSAGES } from "../modules/leave/leave.constants.js";
import { ATTENDANCE_MESSAGES } from "../modules/attendance/attendance.constants.js";
import type { Prisma } from "./prisma.js";

type Db = Prisma.TransactionClient | typeof import("./prisma.js").prisma;

const toDate = (isoDate: string) => new Date(`${isoDate}T00:00:00.000Z`);

export type PayrollWriteContext = {
  grantedPermissions?: string[];
  payrollOverrideReason?: string | null;
  actorUserId?: string | null;
  actorName?: string | null;
  feature?: "leave" | "attendance" | "centers";
};

const canOverridePayrollLock = (
  granted: Set<string>,
  feature: "leave" | "attendance" | "centers",
) =>
  feature === "centers"
    ? granted.has("payroll.edit")
    : feature === "leave"
      ? granted.has("leave.payroll_exception")
      : granted.has("attendance.payroll_exception") || granted.has("leave.payroll_exception");

export const assertPayrollUnlockedForDates = async (
  db: Db,
  organizationId: string,
  startDate: string,
  endDate: string,
  context?: PayrollWriteContext,
) => {
  const locked = await db.payrollPeriodLock.findFirst({
    where: {
      organizationId,
      locked: true,
      startDate: { lte: toDate(endDate) },
      endDate: { gte: toDate(startDate) },
    },
    select: { id: true, periodName: true, startDate: true, endDate: true },
  });
  if (!locked) {
    return;
  }

  const feature = context?.feature ?? "leave";
  const granted = new Set(context?.grantedPermissions ?? []);
  const reason = context?.payrollOverrideReason?.trim();
  if (canOverridePayrollLock(granted, feature) && reason) {
    await writeAuditLog(db, {
      organizationId,
      actorUserId: context?.actorUserId ?? null,
      actorName: context?.actorName ?? null,
      action: "UPDATE",
      entityType: "payroll_period_lock",
      entityId: locked.id,
      feature,
      description: `Payroll lock override for ${locked.periodName}.`,
      metadata: {
        periodName: locked.periodName,
        startDate: locked.startDate.toISOString().slice(0, 10),
        endDate: locked.endDate.toISOString().slice(0, 10),
        overrideReason: reason,
        writeStartDate: startDate,
        writeEndDate: endDate,
      },
    });
    return;
  }

  const message =
    feature === "centers"
      ? "Backdating into a locked payroll period is not allowed."
      : feature === "attendance"
        ? ATTENDANCE_MESSAGES.payrollLocked
        : LEAVE_MESSAGES.payrollLocked;
  throw new HttpError(409, message);
};

/**
 * Leave requests may be submitted during a locked payroll period by default,
 * but the lock can opt into blocking new requests. Existing approvals and other
 * leave writes still use assertPayrollUnlockedForDates so payroll inputs stay frozen.
 * Returns true when a request overlaps a locked period so auto-approval can be deferred.
 */
export const checkLeaveRequestSubmission = async (
  db: Db,
  organizationId: string,
  startDate: string,
  endDate: string,
  context?: PayrollWriteContext,
): Promise<boolean> => {
  const locked = await db.payrollPeriodLock.findFirst({
    where: {
      organizationId,
      locked: true,
      startDate: { lte: toDate(endDate) },
      endDate: { gte: toDate(startDate) },
    },
    orderBy: [{ blockLeaveRequests: "desc" }, { startDate: "asc" }],
    select: { id: true, periodName: true, blockLeaveRequests: true },
  });
  if (!locked) return false;

  if (locked.blockLeaveRequests) {
    const granted = new Set(context?.grantedPermissions ?? []);
    const reason = context?.payrollOverrideReason?.trim();
    if (!canOverridePayrollLock(granted, "leave") || !reason) {
      throw new HttpError(409, `New leave requests are blocked for "${locked.periodName}".`);
    }
    await writeAuditLog(db, {
      organizationId,
      actorUserId: context?.actorUserId ?? null,
      actorName: context?.actorName ?? null,
      action: "UPDATE",
      entityType: "payroll_period_lock",
      entityId: locked.id,
      feature: "leave",
      description: `Payroll lock override for ${locked.periodName}.`,
      metadata: {
        periodName: locked.periodName,
        startDate: startDate,
        endDate: endDate,
        overrideReason: reason,
        action: "submit_leave_request",
      },
    });
  }

  return true;
};
