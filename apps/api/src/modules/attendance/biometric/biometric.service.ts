import { prisma } from "../../../lib/prisma.js";
import { logger } from "../../../lib/logger.js";
import { HttpError } from "../../../lib/http.js";
import {
  endOfDayInTimeZone,
  startOfDayInTimeZone,
  todayInTimeZone,
} from "../../../lib/date-only.js";
import { assertPayrollUnlockedForDates } from "../../../lib/payroll-lock.js";
import { recomputeAttendanceRange } from "../attendance-day-engine.js";
import { parentClocksFromSegments } from "../attendance-segments.js";
import { lockAttendanceMembership } from "../attendance-punch-lock.js";
import type { AttendanceShiftRef } from "../attendance-upload.types.js";
import { isOvernightShift, resolvePunchWorkDate } from "../attendance-upload.validator.js";
import {
  buildUpdateUserInfoCommand,
  formatAdmsCommandPollResponse,
  type ParsedAdmsCommandAck,
  type ParsedAdmsPunch,
} from "./adms.protocol.js";

export type DeviceSummary = {
  id: string;
  organizationId: string;
  serialNumber: string;
  name: string;
  location: string | null;
  timezone: string;
  status: string;
  lastSeenAt: Date | null;
  lastPunchAt: Date | null;
  attlogStamp: string | null;
  operlogStamp: string | null;
  ipAddress: string | null;
  firmwareVersion: string | null;
  pushVersion: string | null;
  createdAt: Date;
  updatedAt: Date;
};

type BiometricSegment = {
  id?: string;
  checkIn: Date;
  checkOut: Date | null;
  source: string;
};

const BIOMETRIC_WRONG_METHOD = "This check-in must be closed in Kaarya.";
const PUNCH_OUTSIDE_OPEN_SEGMENT = "Punch conflicts with an existing attendance segment.";
/** Minutes past midnight of an instant on the organization's wall clock. */
const wallMinutes = (instant: Date, timeZone: string) => {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(instant);
  const read = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((part) => part.type === type)?.value ?? "0");
  return read("hour") * 60 + read("minute");
};

/** Work date of a punch: the calendar date, or the previous day for an overnight shift (same rule as the CSV upload). */
export const punchWorkDate = (
  punchedAt: Date,
  timeZone: string,
  shift: AttendanceShiftRef | null,
) =>
  resolvePunchWorkDate(
    todayInTimeZone(timeZone, punchedAt),
    wallMinutes(punchedAt, timeZone),
    shift,
  );

const nextCalendarDate = (isoDate: string) => {
  const date = new Date(`${isoDate}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
};

const DEVICE_IN_MODES = new Set([0, 3, 4]);
const DEVICE_OUT_MODES = new Set([1, 2, 5]);

/** Apply new device events without replaying or replacing recorded attendance. */
export function applyBiometricPunches(
  punches: ReadonlyArray<{ id: string; punchedAt: Date; inOutMode: number }>,
  recordedSegments: readonly BiometricSegment[],
  pairingMode: "device" | "toggle",
) {
  const segments = recordedSegments.map((segment) => ({ ...segment }));
  const added: BiometricSegment[] = [];
  const closed: Array<{ id: string; checkOut: Date }> = [];
  const ignored = new Map<string, string>();
  let latest = segments.at(-1);
  let open = segments.findLast((segment) => segment.checkOut === null);

  for (const punch of punches) {
    const { id, punchedAt, inOutMode } = punch;
    if (open && open.source !== "biometric") {
      ignored.set(id, BIOMETRIC_WRONG_METHOD);
      continue;
    }
    if (latest && punchedAt <= (latest.checkOut ?? latest.checkIn)) {
      ignored.set(id, PUNCH_OUTSIDE_OPEN_SEGMENT);
      continue;
    }

    if (pairingMode === "toggle" && open && punchedAt.getTime() - open.checkIn.getTime() < 15_000) {
      ignored.set(id, "Duplicate device punch.");
      continue;
    }

    const isIn = pairingMode === "toggle" ? !open : DEVICE_IN_MODES.has(inOutMode);
    const isOut = pairingMode === "toggle" ? Boolean(open) : DEVICE_OUT_MODES.has(inOutMode);
    if (isIn && !open) {
      latest = open = { checkIn: punchedAt, checkOut: null, source: "biometric" };
      segments.push(open);
      added.push(open);
    } else if (isOut && open) {
      open.checkOut = punchedAt;
      if (open.id) closed.push({ id: open.id, checkOut: punchedAt });
      open = undefined;
    } else {
      ignored.set(id, open ? "Employee is already checked in." : "No open biometric check-in.");
    }
  }

  return { segments, added, closed, ignored };
}

export async function getDeviceBySerialNumber(serialNumber: string) {
  const cleanSn = serialNumber.trim();
  const devices = await prisma.biometricDevice.findMany({
    where: { serialNumber: cleanSn },
    orderBy: { createdAt: "asc" },
    include: {
      organization: {
        select: {
          id: true,
          name: true,
          timezone: true,
          modules: {
            where: { moduleId: "biometric_essl", enabled: true },
            select: { enabled: true },
          },
        },
      },
    },
  });
  return (
    devices.find((device) => device.status !== "disabled" && device.organization.modules.length) ??
    devices[0] ??
    null
  );
}

/** All enabled organization registrations that should receive this machine's punches. */
export async function getActiveDevicesBySerialNumber(serialNumber: string) {
  return prisma.biometricDevice.findMany({
    where: {
      serialNumber: serialNumber.trim(),
      status: { not: "disabled" },
      organization: { modules: { some: { moduleId: "biometric_essl", enabled: true } } },
    },
    orderBy: { createdAt: "asc" },
  });
}

/**
 * Records device heartbeat and marks it online.
 */
export async function recordDeviceHeartbeat(
  serialNumber: string,
  ipAddress?: string,
  meta?: { firmwareVersion?: string; pushVersion?: string },
) {
  const cleanSn = serialNumber.trim();
  const data: Record<string, unknown> = {
    lastSeenAt: new Date(),
    status: "online",
  };
  if (ipAddress) data.ipAddress = ipAddress;
  if (meta?.firmwareVersion) data.firmwareVersion = meta.firmwareVersion;
  if (meta?.pushVersion) data.pushVersion = meta.pushVersion;

  return prisma.biometricDevice.updateMany({
    where: {
      serialNumber: cleanSn,
      status: { not: "disabled" },
    },
    data,
  });
}

/**
 * Records raw punches from an ADMS batch into the BiometricPunch table with deduplication.
 * Guarantees all-or-nothing durable persistence before stamp is advanced.
 */
export async function recordRawPunches(
  device:
    | { id: string; organizationId: string; timezone: string }
    | Array<{ id: string; organizationId: string; timezone: string }>,
  punches: ParsedAdmsPunch[],
  incomingStamp?: string | null,
) {
  if (!punches.length) return { insertedCount: 0, totalReceived: 0 };
  const devices = Array.isArray(device) ? device : [device];

  return prisma.$transaction(async (tx) => {
    let insertedCount = 0;
    let lastPunchAt: Date | null = null;

    for (const registeredDevice of devices) {
      for (const punch of punches) {
        const dedupeKey = `${registeredDevice.id}:${punch.deviceUserId}:${punch.deviceLocalTime}`;
        await tx.biometricPunch.upsert({
          where: { dedupeKey },
          create: {
            organizationId: registeredDevice.organizationId,
            deviceId: registeredDevice.id,
            deviceUserId: punch.deviceUserId,
            punchedAt: punch.punchedAt,
            deviceLocalTime: punch.deviceLocalTime,
            inOutMode: punch.inOutMode,
            verifyMode: punch.verifyMode,
            workCode: punch.workCode,
            status: "pending",
            rawLine: punch.rawLine,
            dedupeKey,
          },
          update: {}, // Ignore if already stored
        });
        insertedCount++;
        if (!lastPunchAt || punch.punchedAt > lastPunchAt) {
          lastPunchAt = punch.punchedAt;
        }
      }

      const nextStamp =
        incomingStamp && incomingStamp.trim()
          ? incomingStamp.trim()
          : lastPunchAt
            ? String(lastPunchAt.getTime())
            : null;

      await tx.biometricDevice.update({
        where: { id: registeredDevice.id },
        data: {
          ...(lastPunchAt ? { lastPunchAt } : {}),
          lastSeenAt: new Date(),
          status: "online",
          ...(nextStamp ? { attlogStamp: nextStamp } : {}),
        },
      });
    }

    return { insertedCount, totalReceived: punches.length * devices.length };
  });
}

/**
 * True when device user ID and employee number are an exact match (case-insensitive).
 * Full-string equality only — never partial (e.g. "183" must not match "183TBP").
 */
export function deviceUserMatchesEmployeeNumber(
  deviceUserId: string | null | undefined,
  employeeNumber: string | null | undefined,
): boolean {
  if (!deviceUserId || !employeeNumber) return false;
  const left = deviceUserId.trim().toLowerCase();
  const right = employeeNumber.trim().toLowerCase();
  return left.length > 0 && left === right;
}

type AutoMatchCandidate = {
  id: string;
  employeeNumber: string | null;
  biometricId: string | null;
};

/**
 * Resolve a single membership for a device user ID.
 * Prefer an explicit biometricId match across the org. Fall back to an exact
 * employeeNumber match. If more than one membership still fits at the chosen
 * priority, leave unmatched (ambiguous).
 */
export function resolveAutoMatchMembership(
  deviceUserId: string,
  memberships: AutoMatchCandidate[],
): AutoMatchCandidate | null {
  const rawTarget = deviceUserId.trim();
  if (!rawTarget) return null;
  const targetLower = rawTarget.toLowerCase();

  const biometricMatches = memberships.filter(
    (m) => m.biometricId && m.biometricId.trim().toLowerCase() === targetLower,
  );
  if (biometricMatches.length === 1) return biometricMatches[0]!;
  if (biometricMatches.length > 1) return null;

  const employeeMatches = memberships.filter((m) =>
    deviceUserMatchesEmployeeNumber(rawTarget, m.employeeNumber),
  );
  if (employeeMatches.length === 1) return employeeMatches[0]!;
  return null;
}

/**
 * Auto-matches unmapped biometric user IDs to active employees based on:
 * 1. Explicit biometricId match (numeric or alphanumeric)
 * 2. Exact employeeNumber match (case-insensitive full string; numeric or alphanumeric)
 */
export async function autoMatchUnmappedUsers(organizationId: string) {
  const unmappedPunches = await prisma.biometricPunch.findMany({
    where: {
      organizationId,
      status: "unmatched",
    },
    select: { deviceUserId: true },
    distinct: ["deviceUserId"],
  });

  if (!unmappedPunches.length) return 0;

  const activeMemberships = await prisma.membership.findMany({
    where: { organizationId, employmentStatus: "active" },
    select: { id: true, employeeNumber: true, biometricId: true },
  });

  let matchedCount = 0;
  for (const item of unmappedPunches) {
    const matched = resolveAutoMatchMembership(item.deviceUserId, activeMemberships);

    if (matched) {
      await prisma.biometricUserMapping.upsert({
        where: {
          organizationId_deviceUserId: {
            organizationId,
            deviceUserId: item.deviceUserId,
          },
        },
        create: {
          organizationId,
          deviceUserId: item.deviceUserId,
          membershipId: matched.id,
        },
        update: {
          membershipId: matched.id,
        },
      });

      // Update unmapped punches to pending for reprocessing
      await prisma.biometricPunch.updateMany({
        where: {
          organizationId,
          deviceUserId: item.deviceUserId,
          status: "unmatched",
        },
        data: {
          membershipId: matched.id,
          status: "pending",
        },
      });

      // Same name push as Assign / Add Mapping so the device display stays in sync.
      await queueDeviceUserNameSync(organizationId, item.deviceUserId, matched.id);

      matchedCount++;
    }
  }

  return matchedCount;
}

/**
 * Processes pending biometric punches:
 * 1. Resolves employee mapping (or flags as unmatched)
 * 2. Respects locks, approved leaves, and approved regularizations
 * 3. Merges chronological events (web + biometric) into daily attendance sessions
 * 4. Syncs into AttendanceRecord and recalculates day status
 */
export async function processPendingPunches(organizationId: string, options?: { limit?: number }) {
  const limit = options?.limit ?? 500;

  // 1. Fetch entity settings
  const settings = await prisma.biometricSettings.findUnique({
    where: { organizationId },
  });
  // Default toggle: many eSSL devices send status=1 for every punch, so
  // device-mode in/out flags are unreliable. Explicit "device" still wins.
  // Schema default + migration backfill use toggle; only an explicit "device" row opts out.
  const pairingMode: "device" | "toggle" = settings?.pairingMode === "device" ? "device" : "toggle";
  const duplicateWindowMinutes = settings?.duplicateWindowMinutes ?? 2;
  const autoMatch = settings?.autoMatchOnEmployeeNumber ?? true;

  // Run auto-match if configured
  if (autoMatch) {
    await autoMatchUnmappedUsers(organizationId);
  }

  // 2. Fetch pending punches
  const pendingPunches = await prisma.biometricPunch.findMany({
    where: {
      organizationId,
      status: "pending",
    },
    orderBy: { punchedAt: "asc" },
    take: limit,
  });

  if (!pendingPunches.length) return { processed: 0, unmatched: 0, locked: 0, ignored: 0 };

  const organization = await prisma.organization.findFirst({
    where: { id: organizationId },
    select: { timezone: true },
  });
  const timeZone = organization?.timezone?.trim() || "Asia/Kolkata";

  // Pre-load mappings
  const userMappings = await prisma.biometricUserMapping.findMany({
    where: { organizationId },
    select: { deviceUserId: true, membershipId: true },
  });
  const mappingMap = new Map(userMappings.map((m) => [m.deviceUserId, m.membershipId]));

  // Also pre-load active memberships for fallback match
  const activeMembers = await prisma.membership.findMany({
    where: { organizationId, employmentStatus: "active" },
    select: {
      id: true,
      employeeNumber: true,
      biometricId: true,
      shiftType: { select: { id: true, name: true, startTime: true, endTime: true } },
    },
  });
  // Same shift rule as the day engine: the employee's shift, else the oldest active shift.
  const defaultShift = await prisma.shiftType.findFirst({
    where: { organizationId, status: "active" },
    orderBy: { createdAt: "asc" },
    select: { id: true, name: true, startTime: true, endTime: true },
  });
  const shiftByMember = new Map(
    activeMembers.map((member) => [member.id, member.shiftType ?? null] as const),
  );
  const shiftFor = (membershipId: string): AttendanceShiftRef | null =>
    shiftByMember.get(membershipId) ?? defaultShift ?? null;

  let processedCount = 0;
  let unmatchedCount = 0;
  let lockedCount = 0;
  let ignoredCount = 0;

  // Group punches by (membershipId, workDate)
  type PunchGroup = {
    membershipId: string;
    workDate: string; // YYYY-MM-DD
    punchIds: string[];
  };
  const groups = new Map<string, PunchGroup>();

  for (const punch of pendingPunches) {
    let membershipId = punch.membershipId || mappingMap.get(punch.deviceUserId);

    // If still no membership, try auto-match
    if (!membershipId && autoMatch) {
      const found = resolveAutoMatchMembership(punch.deviceUserId, activeMembers);

      if (found) {
        membershipId = found.id;
        // Persist mapping
        await prisma.biometricUserMapping.upsert({
          where: {
            organizationId_deviceUserId: {
              organizationId,
              deviceUserId: punch.deviceUserId,
            },
          },
          create: {
            organizationId,
            deviceUserId: punch.deviceUserId,
            membershipId: found.id,
          },
          update: { membershipId: found.id },
        });
        mappingMap.set(punch.deviceUserId, found.id);
      }
    }

    if (!membershipId) {
      await prisma.biometricPunch.update({
        where: { id: punch.id },
        data: { status: "unmatched" },
      });
      unmatchedCount++;
      continue;
    }

    const workDate = punchWorkDate(punch.punchedAt, timeZone, shiftFor(membershipId));
    const groupKey = `${membershipId}:${workDate}`;

    if (!groups.has(groupKey)) {
      groups.set(groupKey, {
        membershipId,
        workDate,
        punchIds: [],
      });
    }

    const group = groups.get(groupKey)!;
    group.punchIds.push(punch.id);
  }

  // Process each day group
  for (const group of groups.values()) {
    const { membershipId, workDate, punchIds } = group;

    try {
      const result = await prisma.$transaction(async (tx) => {
        await lockAttendanceMembership(tx, organizationId, membershipId);
        // 1. Check existing record
        const workDateObj = new Date(`${workDate}T00:00:00.000Z`);
        const existingRecord = await tx.attendanceRecord.findUnique({
          where: {
            membershipId_workDate: {
              membershipId,
              workDate: workDateObj,
            },
          },
          include: {
            segments: { orderBy: { checkIn: "asc" } },
            regularizations: { where: { status: "approved" }, take: 1 },
          },
        });

        if (existingRecord && existingRecord.organizationId !== organizationId) {
          throw new HttpError(404, "Attendance record not found.");
        }

        // 2. Check payroll locks
        try {
          await assertPayrollUnlockedForDates(tx, organizationId, workDate, workDate, {
            feature: "attendance",
          });
        } catch (err) {
          if (err instanceof HttpError && err.status === 409) {
            const locked = await tx.biometricPunch.updateMany({
              where: { organizationId, id: { in: punchIds }, status: "pending" },
              data: { status: "locked", failureReason: "Payroll period is locked" },
            });
            return { changed: false, locked: locked.count };
          }
          throw err;
        }

        if (existingRecord?.locked) {
          const locked = await tx.biometricPunch.updateMany({
            where: { organizationId, id: { in: punchIds }, status: "pending" },
            data: { status: "locked", failureReason: "Payroll period is locked" },
          });
          return { changed: false, locked: locked.count };
        }

        // 3. Check approved leave (record link or approved request)
        const approvedLeave = await tx.leaveRequest.findFirst({
          where: {
            organizationId,
            membershipId,
            status: "approved",
            startDate: { lte: workDateObj },
            endDate: { gte: workDateObj },
          },
          select: { id: true },
        });

        if (existingRecord?.leaveRequestId || approvedLeave) {
          const ignored = await tx.biometricPunch.updateMany({
            where: { organizationId, id: { in: punchIds }, status: "pending" },
            data: { status: "ignored", failureReason: "Employee on approved leave" },
          });
          return { changed: false, ignored: ignored.count };
        }

        // 4. Check approved regularizations
        if (existingRecord?.regularizations && existingRecord.regularizations.length > 0) {
          const ignored = await tx.biometricPunch.updateMany({
            where: { organizationId, id: { in: punchIds }, status: "pending" },
            data: { status: "ignored", failureReason: "Day has approved regularization" },
          });
          return { changed: false, ignored: ignored.count };
        }

        // Stamp membership on this batch before the day-wide read. New punches are
        // inserted with membershipId=null; without this the query below misses them,
        // we write an empty attendance row, mark punches processed, and
        // recomputeAttendanceRange deletes the empty row — check-in never appears.
        await tx.biometricPunch.updateMany({
          where: { organizationId, id: { in: punchIds }, status: "pending" },
          data: { membershipId },
        });

        // 6. Retrieve ALL biometric punches for this member & day. An overnight shift's day
        // runs into the next calendar day, so read both and keep the punches that belong to it.
        const shift = shiftFor(membershipId);
        const overnight = isOvernightShift(shift);
        const allDayBiometricPunches = (
          await tx.biometricPunch.findMany({
            where: {
              organizationId,
              status: { in: ["pending", "processed"] },
              punchedAt: {
                gte: startOfDayInTimeZone(workDate, timeZone),
                lte: endOfDayInTimeZone(
                  overnight ? nextCalendarDate(workDate) : workDate,
                  timeZone,
                ),
              },
              OR: [{ membershipId }, { id: { in: punchIds } }],
            },
            orderBy: { punchedAt: "asc" },
          })
        ).filter(
          (punch) => !overnight || punchWorkDate(punch.punchedAt, timeZone, shift) === workDate,
        );

        const batch = new Set(punchIds);
        const pending = new Set(
          allDayBiometricPunches
            .filter((punch) => batch.has(punch.id) && punch.status !== "processed")
            .map((punch) => punch.id),
        );
        const foundIds = new Set(allDayBiometricPunches.map((punch) => punch.id));
        const missing = punchIds.filter((id) => !foundIds.has(id));
        if (
          missing.length &&
          (
            await tx.biometricPunch.findMany({
              where: { organizationId, id: { in: missing }, status: "pending" },
              select: { id: true },
            })
          ).length
        ) {
          throw new Error(
            `Biometric day read missed ${punchIds.length} pending punch(es) for ${membershipId} on ${workDate}`,
          );
        }

        // Toggle mode checks for repeated arrivals while pairing with the open segment.
        const dedupedBiometricPunches: typeof allDayBiometricPunches = [];
        const duplicates = new Set<string>();
        const windowMs = duplicateWindowMinutes * 60_000;
        for (const punch of allDayBiometricPunches) {
          const previous = dedupedBiometricPunches.at(-1);
          if (
            pairingMode === "device" &&
            previous &&
            punch.inOutMode === previous.inOutMode &&
            punch.punchedAt.getTime() - previous.punchedAt.getTime() < windowMs
          ) {
            if (pending.has(punch.id)) duplicates.add(punch.id);
          } else {
            dedupedBiometricPunches.push(punch);
          }
        }

        const legacySegment =
          existingRecord?.checkIn && existingRecord.segments.length === 0
            ? {
                checkIn: existingRecord.checkIn,
                checkOut: existingRecord.checkOut,
                source: existingRecord.statusSource === "biometric" ? "biometric" : "web",
              }
            : null;
        const recordedSegments = legacySegment ? [legacySegment] : (existingRecord?.segments ?? []);
        const plan = applyBiometricPunches(
          dedupedBiometricPunches.filter((punch) => pending.has(punch.id)),
          recordedSegments,
          pairingMode,
        );
        for (const id of duplicates) {
          plan.ignored.set(id, "Duplicate device punch.");
        }

        // Use the existing audit log status to retain mismatches without changing attendance.
        let ignoredCount = 0;
        for (const reason of new Set(plan.ignored.values())) {
          const ids = [...plan.ignored]
            .filter(([, message]) => message === reason)
            .map(([id]) => id);
          const ignored = await tx.biometricPunch.updateMany({
            where: { organizationId, id: { in: ids }, status: "pending" },
            data: {
              status: "ignored",
              failureReason: reason,
              processedAt: new Date(),
              membershipId,
            },
          });
          ignoredCount += ignored.count;
        }

        const processedIds = [...pending].filter((id) => !plan.ignored.has(id));
        let processedCount = 0;
        if (processedIds.length) {
          const processed = await tx.biometricPunch.updateMany({
            where: { organizationId, id: { in: processedIds }, status: "pending" },
            data: { status: "processed", processedAt: new Date(), membershipId },
          });
          processedCount = processed.count;
        }

        // Ignored punches and retries leave effective attendance untouched.
        const closedLegacy = legacySegment && plan.segments[0]?.checkOut !== legacySegment.checkOut;
        if (!plan.added.length && !plan.closed.length && !closedLegacy) {
          return { changed: false, processed: processedCount, ignored: ignoredCount };
        }

        const record =
          existingRecord ??
          (await tx.attendanceRecord.create({
            data: {
              organizationId,
              membershipId,
              workDate: workDateObj,
              status: "present",
              statusSource: "biometric",
            },
          }));

        for (const { id, checkOut } of plan.closed) {
          const updated = await tx.attendanceSegment.updateMany({
            where: { id, organizationId, attendanceRecordId: record.id, checkOut: null },
            data: { checkOut },
          });
          if (!updated.count)
            throw new HttpError(409, "Attendance changed while applying the punch.");
        }
        const added = legacySegment ? [plan.segments[0]!, ...plan.added] : plan.added;
        if (added.length) {
          await tx.attendanceSegment.createMany({
            data: added.map(({ checkIn, checkOut, source }) => ({
              organizationId,
              attendanceRecordId: record.id,
              checkIn,
              checkOut,
              source,
            })),
          });
        }

        await tx.attendanceRecord.update({
          where: { id: record.id },
          data: {
            ...parentClocksFromSegments(plan.segments),
            statusSource: plan.segments.every((segment) => segment.source === "biometric")
              ? "biometric"
              : "mixed",
          },
        });
        return { changed: true, processed: processedCount, ignored: ignoredCount };
      });

      processedCount += result.processed ?? 0;
      ignoredCount += result.ignored ?? 0;
      lockedCount += result.locked ?? 0;
      if (result.changed) {
        await recomputeAttendanceRange(prisma, {
          organizationId,
          membershipId,
          startDate: workDate,
          endDate: workDate,
        });
      }
    } catch (err) {
      logger.error({ membershipId, workDate, err }, "Failed to process punch group");
    }
  }

  return {
    processed: processedCount,
    unmatched: unmatchedCount,
    locked: lockedCount,
    ignored: ignoredCount,
  };
}

/**
 * Manually maps an unmapped device user ID to an employee and reprocesses their punches.
 */
export async function mapUnmatchedUser(
  organizationId: string,
  deviceUserId: string,
  membershipId: string,
) {
  const membership = await prisma.membership.findFirst({
    where: { id: membershipId, organizationId },
    select: { id: true },
  });
  if (!membership) {
    throw new HttpError(404, "Employee not found in this organization.");
  }

  // 1. Create or update mapping
  await prisma.biometricUserMapping.upsert({
    where: {
      organizationId_deviceUserId: {
        organizationId,
        deviceUserId,
      },
    },
    create: {
      organizationId,
      deviceUserId,
      membershipId,
    },
    update: {
      membershipId,
    },
  });

  // 2. Mark historical unmatched punches as pending
  await prisma.biometricPunch.updateMany({
    where: {
      organizationId,
      deviceUserId,
      status: "unmatched",
    },
    data: {
      membershipId,
      status: "pending",
    },
  });

  // 3. Push employee display name to machines that already know this PIN
  const nameSync = await queueDeviceUserNameSync(organizationId, deviceUserId, membershipId);

  // 4. Immediately trigger reprocessing
  const result = await processPendingPunches(organizationId);
  return { ...result, nameSync };
}

/**
 * Resolves the on-device display name for a membership (preferred name, else legal name).
 */
export async function resolveMembershipDisplayName(
  organizationId: string,
  membershipId: string,
): Promise<string | null> {
  const membership = await prisma.membership.findFirst({
    where: { id: membershipId, organizationId },
    select: {
      profile: { select: { preferredName: true } },
      user: { select: { firstName: true, lastName: true } },
    },
  });
  if (!membership) return null;

  const preferred = membership.profile?.preferredName?.trim();
  if (preferred) return preferred;

  const full = `${membership.user.firstName} ${membership.user.lastName}`.trim();
  return full || null;
}

/**
 * Queues ADMS `DATA UPDATE USERINFO` commands so machines that already received
 * punches for this PIN show the Kaarya employee name after their next poll.
 *
 * Only targets devices that have seen this deviceUserId (avoids creating empty
 * users on unrelated machines).
 */
export async function queueDeviceUserNameSync(
  organizationId: string,
  deviceUserId: string,
  membershipId: string,
): Promise<{ queued: number; skippedReason?: string }> {
  const displayName = await resolveMembershipDisplayName(organizationId, membershipId);
  if (!displayName) {
    return { queued: 0, skippedReason: "no_display_name" };
  }

  const command = buildUpdateUserInfoCommand(deviceUserId, displayName);
  if (!command) {
    return { queued: 0, skippedReason: "invalid_command" };
  }

  const deviceRows = await prisma.biometricPunch.findMany({
    where: {
      organizationId,
      deviceUserId,
      device: { status: { not: "disabled" } },
    },
    select: { deviceId: true },
    distinct: ["deviceId"],
  });

  if (deviceRows.length === 0) {
    return { queued: 0, skippedReason: "no_devices" };
  }

  // Drop any still-pending / unacked name updates for the same PIN on these devices.
  const pinPrefix = `DATA UPDATE USERINFO PIN=${deviceUserId.trim()}\t`;
  await prisma.biometricDeviceCommand.updateMany({
    where: {
      organizationId,
      deviceId: { in: deviceRows.map((d) => d.deviceId) },
      status: { in: ["pending", "sent"] },
      command: { startsWith: pinPrefix },
    },
    data: { status: "failed", returnCode: null },
  });

  let queued = 0;
  for (const row of deviceRows) {
    await prisma.biometricDeviceCommand.create({
      data: {
        organizationId,
        deviceId: row.deviceId,
        command,
        status: "pending",
      },
    });
    queued++;
  }

  logger.info(
    { organizationId, deviceUserId, membershipId, queued, displayName },
    "[ADMS] Queued device user name sync after assign",
  );
  return { queued };
}

/** Queue refreshed employee names for every biometric ID already linked to them. */
export async function queueMembershipDeviceNameSync(
  organizationId: string,
  membershipId: string,
): Promise<number> {
  const mappings = await prisma.biometricUserMapping.findMany({
    where: { organizationId, membershipId },
    select: { deviceUserId: true },
  });
  let queued = 0;
  for (const mapping of mappings) {
    const result = await queueDeviceUserNameSync(
      organizationId,
      mapping.deviceUserId,
      membershipId,
    );
    queued += result.queued;
  }
  return queued;
}

/**
 * Returns pending / unacked ADMS commands for a device poll (`GET /iclock/getrequest`),
 * marks them sent, and formats the wire response.
 *
 * Re-delivers `sent` commands that were never ACKed so a dropped poll response
 * does not leave the machine stuck on the old display name.
 * Callers must gate on biometric module + device status before invoking this
 * (see `handleGetRequest`); this still refuses disabled devices as a safety net.
 */
export async function takePendingDeviceCommands(serialNumber: string): Promise<string> {
  const sn = serialNumber.trim();
  if (!sn) return "OK\n";

  const devices = await getActiveDevicesBySerialNumber(sn);
  if (!devices.length) return "OK\n";
  const deviceIds = devices.map((device) => device.id);

  const now = new Date();
  // Serialize polls for one device and give an unacked command a short retry
  // window. This prevents overlapping polls from returning the same command.
  const retryBefore = new Date(now.getTime() - 30_000);
  const pending = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM hrms_ce_biometric_devices WHERE serialNumber = ${sn} ORDER BY id FOR UPDATE`;
    const commands = await tx.biometricDeviceCommand.findMany({
      where: {
        deviceId: { in: deviceIds },
        OR: [{ status: "pending" }, { status: "sent", sentAt: { lt: retryBefore } }],
      },
      orderBy: { cmdSeq: "asc" },
      take: 20,
      select: { id: true, cmdSeq: true, command: true },
    });

    if (commands.length > 0) {
      await tx.biometricDeviceCommand.updateMany({
        where: {
          deviceId: { in: deviceIds },
          id: { in: commands.map((command) => command.id) },
          status: { in: ["pending", "sent"] },
        },
        data: { status: "sent", sentAt: now },
      });
    }
    return commands;
  });

  return formatAdmsCommandPollResponse(pending);
}

/**
 * Applies device command ACKs from `POST /iclock/devicecmd`.
 */
export async function acknowledgeDeviceCommands(
  serialNumber: string,
  acks: ParsedAdmsCommandAck[],
): Promise<void> {
  if (acks.length === 0) return;

  const sn = serialNumber.trim();
  if (!sn) return;

  const now = new Date();
  for (const ack of acks) {
    const status = ack.returnCode === 0 ? "acked" : "failed";
    await prisma.biometricDeviceCommand.updateMany({
      where: {
        device: { serialNumber: sn },
        cmdSeq: ack.cmdSeq,
        status: { in: ["pending", "sent"] },
      },
      data: {
        status,
        returnCode: ack.returnCode,
        ackedAt: now,
      },
    });
  }
}
