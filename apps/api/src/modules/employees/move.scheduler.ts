import { toDate, todayInTimeZone } from "../../lib/date-only.js";
import { HttpError } from "../../lib/http.js";
import { logger } from "../../lib/logger.js";
import { prisma } from "../../lib/prisma.js";
import { notifyScheduledMoveStopped } from "../notifications/events/employee-move.js";
import { moveEmployee, type MoveInput } from "./move.service.js";

/**
 * Carries out scheduled moves whose first day has come in the old entity's time zone. One that is
 * stopped keeps its date and the reason, and is tried again until it goes through or is cancelled.
 */
export const runDueMoves = async (now = new Date()) => {
  const due = await prisma.scheduledMove.findMany({
    // The earliest time zone is 14 hours ahead of UTC.
    where: {
      status: "scheduled",
      effectiveOn: { lte: toDate(todayInTimeZone("Pacific/Kiritimati", now)) },
    },
    include: {
      organization: { select: { timezone: true } },
      toOrganization: { select: { name: true } },
      membership: {
        select: { userId: true, user: { select: { firstName: true, lastName: true } } },
      },
    },
    orderBy: { effectiveOn: "asc" },
  });
  for (const row of due) {
    const effectiveOn = row.effectiveOn.toISOString().slice(0, 10);
    const timeZone = row.organization.timezone?.trim() || "Asia/Kolkata";
    if (effectiveOn > todayInTimeZone(timeZone, now)) continue;
    try {
      await moveEmployee({
        ...(row.request as unknown as Pick<
          MoveInput,
          | "departmentId"
          | "designationId"
          | "employmentType"
          | "reportsToMembershipId"
          | "shiftTypeId"
          | "employeeNumber"
          | "leave"
          | "leaveMode"
          | "actor"
        >),
        organizationId: row.organizationId,
        membershipId: row.membershipId,
        toOrganizationId: row.toOrganizationId,
        effectiveOn,
        scheduledMoveId: row.id,
      });
    } catch (error) {
      if (!(error instanceof HttpError)) {
        logger.error({ err: error, scheduledMoveId: row.id }, "Scheduled move failed");
        continue;
      }
      const failure = error.message.slice(0, 500);
      if (failure === row.failure) continue;
      const saved = await prisma.scheduledMove.updateMany({
        where: { id: row.id, status: "scheduled" },
        data: { failure },
      });
      if (!saved.count) continue;
      const { firstName, lastName } = row.membership.user;
      void notifyScheduledMoveStopped({
        scheduledMoveId: row.id,
        organizationId: row.organizationId,
        userId: row.membership.userId,
        membershipId: row.membershipId,
        employeeName: `${firstName} ${lastName}`.trim(),
        toEntityName: row.toOrganization.name,
        effectiveOn,
        reason: failure,
      });
    }
  }
};

let timer: NodeJS.Timeout | null = null;
let running = false;

const run = async () => {
  if (running) return;
  running = true;
  try {
    await runDueMoves();
  } catch (error) {
    logger.warn({ err: error }, "Scheduled moves could not be read");
  } finally {
    running = false;
  }
};

/** Started by the HTTP server only. */
export const startMoveScheduler = (intervalMs = 5 * 60_000) => {
  if (timer) return;
  timer = setInterval(() => void run(), intervalMs);
  timer.unref();
  void run();
};

export const stopMoveScheduler = () => {
  if (timer) clearInterval(timer);
  timer = null;
};
