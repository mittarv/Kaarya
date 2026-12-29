import { toDate, todayInTimeZone } from "../../lib/date-only.js";
import { HttpError } from "../../lib/http.js";
import { logger } from "../../lib/logger.js";
import { prisma } from "../../lib/prisma.js";
import { notifyTypeChangeStopped } from "../notifications/events/employment-change.js";
import { applyChange } from "./type-change.service.js";

/**
 * Applies scheduled changes whose day has come in the entity's time zone. One that is stopped keeps
 * its date and the reason, and is tried again until it goes through or is cancelled.
 */
export const runDueChanges = async (now = new Date()) => {
  const due = await prisma.employmentChange.findMany({
    // The earliest time zone is 14 hours ahead of UTC.
    where: {
      status: "scheduled",
      effectiveOn: { lte: toDate(todayInTimeZone("Pacific/Kiritimati", now)) },
    },
    include: {
      organization: { select: { timezone: true } },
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
      await applyChange(row.id);
    } catch (error) {
      if (!(error instanceof HttpError)) {
        logger.error({ err: error, changeId: row.id }, "Scheduled employee type change failed");
        continue;
      }
      const failure = error.message.slice(0, 500);
      if (failure === row.failure) continue;
      const saved = await prisma.employmentChange.updateMany({
        where: { id: row.id, status: "scheduled" },
        data: { failure },
      });
      if (!saved.count) continue;
      const { firstName, lastName } = row.membership.user;
      void notifyTypeChangeStopped({
        changeId: row.id,
        organizationId: row.organizationId,
        membershipId: row.membershipId,
        userId: row.membership.userId,
        employeeName: `${firstName} ${lastName}`.trim(),
        to: row.employmentType,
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
    await runDueChanges();
  } catch (error) {
    logger.warn({ err: error }, "Scheduled employee type changes could not be read");
  } finally {
    running = false;
  }
};

/** Started by the HTTP server only. */
export const startTypeChangeScheduler = (intervalMs = 5 * 60_000) => {
  if (timer) return;
  timer = setInterval(() => void run(), intervalMs);
  timer.unref();
  void run();
};

export const stopTypeChangeScheduler = () => {
  if (timer) clearInterval(timer);
  timer = null;
};
