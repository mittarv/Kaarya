import { prisma } from "../../../lib/prisma.js";
import { logger } from "../../../lib/logger.js";
import { todayInTimeZone } from "../../../lib/date-only.js";
import { recomputeAttendanceRange } from "../attendance-day-engine.js";
import { parentClocksFromSegments, type SegmentClock } from "../attendance-segments.js";
import type { ParsedAdmsPunch } from "./adms.protocol.js";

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
  ipAddress: string | null;
  firmwareVersion: string | null;
  pushVersion: string | null;
  createdAt: Date;
  updatedAt: Date;
};

/**
 * Finds a biometric device by serial number, along with its organization.
 */
export async function getDeviceBySerialNumber(serialNumber: string) {
  const cleanSn = serialNumber.trim();
  return prisma.biometricDevice.findUnique({
    where: { serialNumber: cleanSn },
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
    where: { serialNumber: cleanSn },
    data,
  });
}

/**
 * Records raw punches from an ADMS batch into the BiometricPunch table with deduplication.
 */
export async function recordRawPunches(
  device: { id: string; organizationId: string; timezone: string },
  punches: ParsedAdmsPunch[],
) {
  if (!punches.length) return { insertedCount: 0, totalReceived: 0 };

  let insertedCount = 0;
  let lastPunchAt: Date | null = null;

  for (const punch of punches) {
    const dedupeKey = `${device.id}:${punch.deviceUserId}:${punch.deviceLocalTime}`;
    try {
      await prisma.biometricPunch.upsert({
        where: { dedupeKey },
        create: {
          organizationId: device.organizationId,
          deviceId: device.id,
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
    } catch (err) {
      logger.warn({ dedupeKey, err }, "Failed to upsert raw biometric punch");
    }
  }

  if (lastPunchAt) {
    await prisma.biometricDevice.update({
      where: { id: device.id },
      data: {
        lastPunchAt,
        lastSeenAt: new Date(),
        status: "online",
      },
    });
  }

  return { insertedCount, totalReceived: punches.length };
}

/**
 * Auto-matches unmapped biometric user IDs to active employees based on:
 * 1. Clean match with employeeNumber (case-insensitive)
 * 2. Match with membership.biometricId
 */
export async function autoMatchUnmappedUsers(organizationId: string) {
  // Find distinct unmapped deviceUserIds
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
    const targetId = item.deviceUserId.trim().toLowerCase();
    const matched = activeMemberships.find((m) => {
      const empNum = m.employeeNumber?.trim().toLowerCase();
      const bioId = m.biometricId?.trim().toLowerCase();
      return empNum === targetId || bioId === targetId;
    });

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

      matchedCount++;
    }
  }

  return matchedCount;
}

/**
 * Processes pending biometric punches:
 * 1. Resolves employee mapping (or flags as unmatched)
 * 2. Pairs punches into daily attendance segments
 * 3. Syncs into AttendanceRecord and recalculates day status
 */
export async function processPendingPunches(organizationId: string, options?: { limit?: number }) {
  const limit = options?.limit ?? 500;

  // 1. Fetch entity settings
  const settings = await prisma.biometricSettings.findUnique({
    where: { organizationId },
  });
  const pairingMode = settings?.pairingMode ?? "device";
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
      const targetId = punch.deviceUserId.trim().toLowerCase();
      const found = activeMembers.find(
        (m) =>
          m.employeeNumber?.trim().toLowerCase() === targetId ||
          m.biometricId?.trim().toLowerCase() === targetId,
      );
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

        // 2. Check locks or overrides
        if (existingRecord?.locked) {
          await tx.biometricPunch.updateMany({
            where: { id: { in: punchIds } },
            data: { status: "locked", failureReason: "Payroll period is locked" },
          });
          lockedCount += punchIds.length;
          return;
        }

        if (existingRecord?.leaveRequestId) {
          await tx.biometricPunch.updateMany({
            where: { id: { in: punchIds } },
            data: { status: "ignored", failureReason: "Employee on approved leave" },
          });
          ignoredCount += punchIds.length;
          return;
        }

        if (existingRecord?.regularizations && existingRecord.regularizations.length > 0) {
          await tx.biometricPunch.updateMany({
            where: { id: { in: punchIds } },
            data: { status: "ignored", failureReason: "Day has approved regularization" },
          });
          ignoredCount += punchIds.length;
          return;
        }

        // 3. Ensure attendance record exists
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

        // 4. Retrieve ALL biometric punches for this member & day
        const allDayBiometricPunches = await tx.biometricPunch.findMany({
          where: {
            organizationId,
            membershipId,
            status: { in: ["pending", "processed"] },
            punchedAt: {
              gte: new Date(`${workDate}T00:00:00.000Z`),
              lte: new Date(`${workDate}T23:59:59.999Z`),
            },
          },
          orderBy: { punchedAt: "asc" },
        });

        // Deduplicate punches within duplicateWindowMinutes
        const dedupedPunches: typeof allDayBiometricPunches = [];
        const windowMs = duplicateWindowMinutes * 60 * 1000;

        for (const p of allDayBiometricPunches) {
          const prev = dedupedPunches[dedupedPunches.length - 1];
          if (!prev) {
            dedupedPunches.push(p);
          } else {
            const diff = Math.abs(p.punchedAt.getTime() - prev.punchedAt.getTime());
            if (diff >= windowMs || p.inOutMode !== prev.inOutMode) {
              dedupedPunches.push(p);
            }
          }
        }

        // Build new biometric segments from deduped punches
        const newBiometricSegments: Array<{
          checkIn: Date;
          checkOut: Date | null;
          source: string;
        }> = [];

        if (pairingMode === "device") {
          // Device mode: inOutMode 0 = In, 1 = Out
          let currentIn: Date | null = null;
          for (const p of dedupedPunches) {
            if (p.inOutMode === 0) {
              // In punch
              if (currentIn) {
                // Consecutive In punch without Out: close previous at current time or keep open
                newBiometricSegments.push({
                  checkIn: currentIn,
                  checkOut: null,
                  source: "biometric",
                });
              }
              currentIn = p.punchedAt;
            } else if (p.inOutMode === 1) {
              // Out punch
              if (currentIn) {
                newBiometricSegments.push({
                  checkIn: currentIn,
                  checkOut: p.punchedAt,
                  source: "biometric",
                });
                currentIn = null;
              } else {
                // Out punch without an open In: create an in/out at same time
                newBiometricSegments.push({
                  checkIn: p.punchedAt,
                  checkOut: p.punchedAt,
                  source: "biometric",
                });
              }
            } else {
              // Other status modes (e.g. break)
              if (!currentIn) currentIn = p.punchedAt;
            }
          }
          if (currentIn) {
            newBiometricSegments.push({
              checkIn: currentIn,
              checkOut: null,
              source: "biometric",
            });
          }
        } else {
          // Toggle mode: alternating In, Out, In, Out
          for (let i = 0; i < dedupedPunches.length; i += 2) {
            const inPunch = dedupedPunches[i];
            const outPunch = dedupedPunches[i + 1];
            newBiometricSegments.push({
              checkIn: inPunch.punchedAt,
              checkOut: outPunch ? outPunch.punchedAt : null,
              source: "biometric",
            });
          }
        }

        // Delete previous biometric segments for this record
        await tx.attendanceSegment.deleteMany({
          where: {
            attendanceRecordId: record.id,
            source: "biometric",
          },
        });

        // Insert new biometric segments
        if (newBiometricSegments.length > 0) {
          await tx.attendanceSegment.createMany({
            data: newBiometricSegments.map((s) => ({
              organizationId,
              attendanceRecordId: record.id,
              checkIn: s.checkIn,
              checkOut: s.checkOut,
              source: "biometric",
            })),
          });
        }

        // Fetch all active segments for this record (web + biometric)
        const allSegments = await tx.attendanceSegment.findMany({
          where: { attendanceRecordId: record.id },
          orderBy: { checkIn: "asc" },
        });

        const clocks = parentClocksFromSegments(allSegments as SegmentClock[]);
        await tx.attendanceRecord.update({
          where: { id: record.id },
          data: {
            ...clocks,
            statusSource: "biometric",
          },
        });

        // Mark punches as processed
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

  // 3. Immediately trigger reprocessing
  return processPendingPunches(organizationId);
}
