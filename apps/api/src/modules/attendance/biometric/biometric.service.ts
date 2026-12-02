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
import { parentClocksFromSegments, type SegmentClock } from "../attendance-segments.js";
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

export type DailyPunchEvent = {
  punchedAt: Date;
  direction: "in" | "out" | "unknown";
  source: string;
};

export type UnifiedSegment = {
  checkIn: Date;
  checkOut: Date | null;
  source: string;
};

/**
 * Pairs raw chronological events (from web and/or biometric) into sessions.
 */
export function pairDailyEventsIntoSegments(
  events: DailyPunchEvent[],
  pairingMode: "device" | "toggle" = "toggle",
): UnifiedSegment[] {
  if (!events.length) return [];

  const sorted = [...events].sort((a, b) => a.punchedAt.getTime() - b.punchedAt.getTime());
  const segments: UnifiedSegment[] = [];

  if (pairingMode === "device") {
    let currentIn: { punchedAt: Date; source: string } | null = null;

    for (const ev of sorted) {
      if (ev.direction === "in") {
        if (currentIn) {
          // Consecutive IN without OUT -> store previous IN as open session
          segments.push({
            checkIn: currentIn.punchedAt,
            checkOut: null,
            source: currentIn.source,
          });
        }
        currentIn = { punchedAt: ev.punchedAt, source: ev.source };
      } else if (ev.direction === "out") {
        if (currentIn) {
          const segSource = currentIn.source === ev.source ? currentIn.source : "mixed";
          segments.push({
            checkIn: currentIn.punchedAt,
            checkOut: ev.punchedAt,
            source: segSource,
          });
          currentIn = null;
        } else {
          // OUT without prior IN (common when machines always send status=1):
          // open a check-in session instead of fake same-timestamp check-out.
          currentIn = { punchedAt: ev.punchedAt, source: ev.source };
        }
      } else {
        // Unknown direction
        if (!currentIn) {
          currentIn = { punchedAt: ev.punchedAt, source: ev.source };
        } else {
          const segSource = currentIn.source === ev.source ? currentIn.source : "mixed";
          segments.push({
            checkIn: currentIn.punchedAt,
            checkOut: ev.punchedAt,
            source: segSource,
          });
          currentIn = null;
        }
      }
    }

    if (currentIn) {
      segments.push({
        checkIn: currentIn.punchedAt,
        checkOut: null,
        source: currentIn.source,
      });
    }
  } else {
    // Toggle mode: alternate In, Out, In, Out
    for (let i = 0; i < sorted.length; i += 2) {
      const inEv = sorted[i]!;
      const outEv = sorted[i + 1] ?? null;
      const segSource = !outEv || inEv.source === outEv.source ? inEv.source : "mixed";
      segments.push({
        checkIn: inEv.punchedAt,
        checkOut: outEv ? outEv.punchedAt : null,
        source: segSource,
      });
    }
  }

  return segments;
}

/**
 * Finds a biometric device by serial number, along with its organization.
 */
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
    include: {
      device: { select: { timezone: true } },
    },
    orderBy: { punchedAt: "asc" },
    take: limit,
  });

  if (!pendingPunches.length) return { processed: 0, unmatched: 0, locked: 0, ignored: 0 };

  // Pre-load mappings
  const userMappings = await prisma.biometricUserMapping.findMany({
    where: { organizationId },
    select: { deviceUserId: true, membershipId: true },
  });
  const mappingMap = new Map(userMappings.map((m) => [m.deviceUserId, m.membershipId]));

  // Also pre-load active memberships for fallback match
  const activeMembers = await prisma.membership.findMany({
    where: { organizationId, employmentStatus: "active" },
    select: { id: true, employeeNumber: true, biometricId: true },
  });

  let processedCount = 0;
  let unmatchedCount = 0;
  let lockedCount = 0;
  let ignoredCount = 0;

  // Group punches by (membershipId, workDate)
  type PunchGroup = {
    membershipId: string;
    workDate: string; // YYYY-MM-DD
    timeZone: string;
    punchIds: string[];
    punches: Array<{
      id: string;
      punchedAt: Date;
      inOutMode: number;
    }>;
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

    const timeZone = punch.device?.timezone || "Asia/Kolkata";
    const workDate = todayInTimeZone(timeZone, punch.punchedAt);
    const groupKey = `${membershipId}:${workDate}`;

    if (!groups.has(groupKey)) {
      groups.set(groupKey, {
        membershipId,
        workDate,
        timeZone,
        punchIds: [],
        punches: [],
      });
    }

    const group = groups.get(groupKey)!;
    group.punchIds.push(punch.id);
    group.punches.push({
      id: punch.id,
      punchedAt: punch.punchedAt,
      inOutMode: punch.inOutMode,
    });
  }

  // Process each day group
  for (const group of groups.values()) {
    const { membershipId, workDate, punchIds } = group;

    try {
      await prisma.$transaction(async (tx) => {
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

        // 2. Check payroll locks
        try {
          await assertPayrollUnlockedForDates(tx, organizationId, workDate, workDate, {
            feature: "attendance",
          });
        } catch (err) {
          if (err instanceof HttpError && err.status === 409) {
            await tx.biometricPunch.updateMany({
              where: { id: { in: punchIds } },
              data: { status: "locked", failureReason: "Payroll period is locked" },
            });
            lockedCount += punchIds.length;
            return;
          }
          throw err;
        }

        if (existingRecord?.locked) {
          await tx.biometricPunch.updateMany({
            where: { id: { in: punchIds } },
            data: { status: "locked", failureReason: "Payroll period is locked" },
          });
          lockedCount += punchIds.length;
          return;
        }

        // 3. Check approved leave (record link or approved request)
        const approvedLeave = await tx.leaveRequest.findFirst({
          where: {
            membershipId,
            status: "approved",
            startDate: { lte: workDateObj },
            endDate: { gte: workDateObj },
          },
          select: { id: true },
        });

        if (existingRecord?.leaveRequestId || approvedLeave) {
          await tx.biometricPunch.updateMany({
            where: { id: { in: punchIds } },
            data: { status: "ignored", failureReason: "Employee on approved leave" },
          });
          ignoredCount += punchIds.length;
          return;
        }

        // 4. Check approved regularizations
        if (existingRecord?.regularizations && existingRecord.regularizations.length > 0) {
          await tx.biometricPunch.updateMany({
            where: { id: { in: punchIds } },
            data: { status: "ignored", failureReason: "Day has approved regularization" },
          });
          ignoredCount += punchIds.length;
          return;
        }

        // 5. Ensure attendance record exists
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
            include: {
              segments: true,
              regularizations: true,
            },
          }));

        // Stamp membership on this batch before the day-wide read. New punches are
        // inserted with membershipId=null; without this the query below misses them,
        // we write an empty attendance row, mark punches processed, and
        // recomputeAttendanceRange deletes the empty row — check-in never appears.
        await tx.biometricPunch.updateMany({
          where: { id: { in: punchIds } },
          data: { membershipId },
        });

        // 6. Retrieve ALL biometric punches for this member & day
        const allDayBiometricPunches = await tx.biometricPunch.findMany({
          where: {
            organizationId,
            status: { in: ["pending", "processed"] },
            punchedAt: {
              gte: startOfDayInTimeZone(workDate, group.timeZone),
              lte: endOfDayInTimeZone(workDate, group.timeZone),
            },
            OR: [{ membershipId }, { id: { in: punchIds } }],
          },
          orderBy: { punchedAt: "asc" },
        });

        const dayPunchIdSet = new Set(allDayBiometricPunches.map((p) => p.id));
        if (!punchIds.every((id) => dayPunchIdSet.has(id))) {
          throw new Error(
            `Biometric day read missed ${punchIds.length} pending punch(es) for ${membershipId} on ${workDate}`,
          );
        }

        // 7. Deduplicate accidental double-scans.
        // Toggle mode alternates by order (1st=in, 2nd=out, …). Ingest dedupeKey only
        // collapses identical deviceLocalTime, so a second beep 1–2s later would otherwise
        // become an immediate checkout. Keep a short ~15s floor for that bounce; a real
        // re-check-in ~1 minute later still opens a new session. Device mode keeps the
        // configured duplicateWindowMinutes (and allows different inOutMode through).
        const dedupedBiometricPunches: typeof allDayBiometricPunches = [];
        // Toggle ignores the admin minute setting (UI disables it) and always uses ~15s.
        const windowMs = pairingMode === "toggle" ? 15_000 : duplicateWindowMinutes * 60 * 1000;

        for (const p of allDayBiometricPunches) {
          const prev = dedupedBiometricPunches[dedupedBiometricPunches.length - 1];
          if (!prev) {
            dedupedBiometricPunches.push(p);
          } else {
            const diff = Math.abs(p.punchedAt.getTime() - prev.punchedAt.getTime());
            const keep =
              pairingMode === "toggle"
                ? diff >= windowMs
                : diff >= windowMs || p.inOutMode !== prev.inOutMode;
            if (keep) {
              dedupedBiometricPunches.push(p);
            }
          }
        }

        // 8. Build unified event list merging web and biometric punches chronologically
        const events: DailyPunchEvent[] = [];

        // Include non-biometric segments (e.g. web punches)
        if (record.segments && record.segments.length > 0) {
          for (const seg of record.segments) {
            if (seg.source !== "biometric") {
              events.push({
                punchedAt: seg.checkIn,
                direction: "in",
                source: seg.source || "web",
              });
              if (seg.checkOut) {
                events.push({
                  punchedAt: seg.checkOut,
                  direction: "out",
                  source: seg.source || "web",
                });
              }
            }
          }
        }

        // Include deduped biometric punches
        for (const p of dedupedBiometricPunches) {
          const dir =
            pairingMode === "toggle"
              ? "unknown"
              : p.inOutMode === 0
                ? "in"
                : p.inOutMode === 1
                  ? "out"
                  : "unknown";

          events.push({
            punchedAt: p.punchedAt,
            direction: dir,
            source: "biometric",
          });
        }

        // 9. Pair unified chronological events into sessions
        const unifiedSegments = pairDailyEventsIntoSegments(events, pairingMode);
        if (punchIds.length > 0 && unifiedSegments.length === 0) {
          throw new Error(
            `Biometric pairing produced no segments for ${membershipId} on ${workDate}`,
          );
        }

        // 10. Replace segments for this record
        await tx.attendanceSegment.deleteMany({
          where: { attendanceRecordId: record.id },
        });

        if (unifiedSegments.length > 0) {
          await tx.attendanceSegment.createMany({
            data: unifiedSegments.map((s) => ({
              organizationId,
              attendanceRecordId: record.id,
              checkIn: s.checkIn,
              checkOut: s.checkOut,
              source: s.source,
            })),
          });
        }

        // 11. Compute parent clocks
        const clocks = parentClocksFromSegments(unifiedSegments as SegmentClock[]);
        const allWeb = unifiedSegments.every((s) => s.source === "web");
        const allBio = unifiedSegments.every((s) => s.source === "biometric");
        const statusSource = allWeb ? "web" : allBio ? "biometric" : "mixed";

        await tx.attendanceRecord.update({
          where: { id: record.id },
          data: {
            ...clocks,
            statusSource,
          },
        });

        // 12. Mark punches as processed
        await tx.biometricPunch.updateMany({
          where: { id: { in: punchIds } },
          data: {
            status: "processed",
            processedAt: new Date(),
            membershipId,
          },
        });

        processedCount += punchIds.length;
      });

      // Recalculate attendance stats (working hours, present, late, etc.)
      await recomputeAttendanceRange(prisma, {
        organizationId,
        membershipId,
        startDate: workDate,
        endDate: workDate,
      });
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
