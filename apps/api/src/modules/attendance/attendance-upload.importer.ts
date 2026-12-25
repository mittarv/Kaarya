import { writeAuditLog } from "../../lib/audit.js";
import { toDate } from "../../lib/date-only.js";
import { FIRST_DAY_SELECT, firstDayHere } from "../../lib/employment-history.js";
import { badRequest, notFound } from "../../lib/errors.js";
import { logger } from "../../lib/logger.js";
import { assertPayrollUnlockedForDates } from "../../lib/payroll-lock.js";
import { prisma, type Prisma } from "../../lib/prisma.js";
import { recomputeAttendanceRange } from "./attendance-day-engine.js";
import { parentClocksFromSegments, type SegmentClock } from "./attendance-segments.js";
import type {
  AttendanceConflictMode,
  AttendanceEntityReferenceData,
  ImportAttendanceBatchOptions,
  ImportAttendanceBatchResult,
  ValidatedAttendanceRow,
  ValidatedDailySummaryRow,
  ValidatedPunchRow,
} from "./attendance-upload.types.js";

export const loadAttendanceEntityReferenceData = async (
  organizationId: string,
): Promise<AttendanceEntityReferenceData> => {
  const [org, employees, shifts, lockedPeriods, existingRecords] = await Promise.all([
    prisma.organization.findUnique({
      where: { id: organizationId },
      select: { id: true, name: true, timezone: true },
    }),
    prisma.membership.findMany({
      where: {
        organizationId,
        isEmployed: true,
      },
      select: {
        id: true,
        employeeNumber: true,
        ...FIRST_DAY_SELECT,
        lastWorkingDay: true,
        employmentStatus: true,
        shiftTypeId: true,
        user: { select: { firstName: true, lastName: true, email: true } },
      },
    }),
    prisma.shiftType.findMany({
      where: { organizationId, status: "active" },
      select: { id: true, name: true, startTime: true, endTime: true },
      orderBy: { createdAt: "asc" },
    }),
    prisma.payrollPeriodLock.findMany({
      where: { organizationId, locked: true },
      select: { id: true, periodName: true, startDate: true, endDate: true },
    }),
    prisma.attendanceRecord.findMany({
      where: { organizationId },
      select: {
        id: true,
        membershipId: true,
        workDate: true,
        status: true,
        statusSource: true,
        checkIn: true,
        checkOut: true,
      },
      take: 50000,
    }),
  ]);

  if (!org) {
    throw notFound("Organization not found.");
  }

  const defaultShift = shifts[0] || null;

  return {
    organizationId,
    organizationName: org.name,
    timeZone: org.timezone?.trim() || "Asia/Kolkata",
    defaultShift,
    shifts,
    employees: employees.map((e) => {
      const name = `${e.user.firstName} ${e.user.lastName}`.trim() || "Unnamed Employee";
      return {
        id: e.id,
        employeeNumber: e.employeeNumber || "",
        name,
        email: e.user.email,
        joinedOn: firstDayHere(e)?.toISOString().slice(0, 10) ?? null,
        lastWorkingDay: e.lastWorkingDay ? e.lastWorkingDay.toISOString().slice(0, 10) : null,
        employmentStatus: e.employmentStatus,
        shiftTypeId: e.shiftTypeId,
      };
    }),
    lockedPeriods: lockedPeriods.map((lp) => ({
      id: lp.id,
      name: lp.periodName,
      startDate: lp.startDate.toISOString().slice(0, 10),
      endDate: lp.endDate.toISOString().slice(0, 10),
    })),
    existingRecords: existingRecords.map((r) => ({
      id: r.id,
      membershipId: r.membershipId,
      workDate: r.workDate.toISOString().slice(0, 10),
      status: r.status,
      statusSource: r.statusSource,
      checkIn: r.checkIn ? r.checkIn.toISOString() : null,
      checkOut: r.checkOut ? r.checkOut.toISOString() : null,
    })),
  };
};

type PairedPunch = {
  punchedAt: Date;
  direction: "in" | "out" | "unknown";
  sourceReference?: string | null;
  deviceSource?: string | null;
};

/**
 * Pairs raw punches into check-in / check-out segments.
 * Deduplicates punches within 2 minutes.
 */
export const pairPunchesIntoSegments = (
  punches: PairedPunch[],
): { segments: SegmentClock[]; acceptedPunches: PairedPunch[] } => {
  if (punches.length === 0) {
    return { segments: [], acceptedPunches: [] };
  }

  // 1. Sort chronologically
  const sorted = [...punches].sort((a, b) => a.punchedAt.getTime() - b.punchedAt.getTime());

  // 2. Deduplicate punches within 2 minutes
  const TWO_MIN_MS = 2 * 60 * 1000;
  const deduplicated: PairedPunch[] = [sorted[0]!];
  for (let i = 1; i < sorted.length; i++) {
    const prev = deduplicated[deduplicated.length - 1]!;
    const curr = sorted[i]!;
    if (curr.punchedAt.getTime() - prev.punchedAt.getTime() > TWO_MIN_MS) {
      deduplicated.push(curr);
    }
  }

  // 3. Pairing
  const hasExplicitDirection = deduplicated.some(
    (p) => p.direction === "in" || p.direction === "out",
  );
  const segments: SegmentClock[] = [];

  if (hasExplicitDirection) {
    let currentIn: Date | null = null;
    for (const p of deduplicated) {
      if (p.direction === "in") {
        if (currentIn !== null) {
          // Consecutive IN without OUT -> store previous IN as open segment
          segments.push({ checkIn: currentIn, checkOut: null });
        }
        currentIn = p.punchedAt;
      } else if (p.direction === "out") {
        if (currentIn !== null) {
          segments.push({ checkIn: currentIn, checkOut: p.punchedAt });
          currentIn = null;
        }
        // OUT without IN is ignored as per Section 8
      } else {
        // Unknown direction when other punches have direction
        if (currentIn === null) {
          currentIn = p.punchedAt;
        } else {
          segments.push({ checkIn: currentIn, checkOut: p.punchedAt });
          currentIn = null;
        }
      }
    }
    if (currentIn !== null) {
      segments.push({ checkIn: currentIn, checkOut: null });
    }
  } else {
    // Alternating IN, OUT, IN, OUT starting with IN
    for (let i = 0; i < deduplicated.length; i += 2) {
      const inPunch = deduplicated[i]!;
      const outPunch = deduplicated[i + 1];
      segments.push({
        checkIn: inPunch.punchedAt,
        checkOut: outPunch ? outPunch.punchedAt : null,
      });
    }
  }

  return { segments, acceptedPunches: deduplicated };
};

export const executeAttendanceImport = async (
  options: ImportAttendanceBatchOptions,
): Promise<ImportAttendanceBatchResult> => {
  const { batchId, organizationId, actorUserId, actorName } = options;
  const conflictMode: AttendanceConflictMode = options.conflictMode || "skip";
  const reason = options.reason?.trim() || null;
  const granted = new Set(options.grantedPermissions || []);

  if (conflictMode === "replace") {
    if (!granted.has("attendance.correct")) {
      throw badRequest(
        "Permission 'attendance.correct' is required to replace attendance records.",
      );
    }
    if (!reason) {
      throw badRequest("A reason is required when replacing attendance records.");
    }
  }

  const batch = await prisma.attendanceImportBatch.findFirst({
    where: { id: batchId, organizationId },
    include: {
      rows: { orderBy: { rowNumber: "asc" } },
      organization: { select: { id: true, name: true, timezone: true } },
    },
  });

  if (!batch) {
    throw notFound("Attendance import batch not found.");
  }

  // Check payroll locks if batch dates overlap with locked payroll periods
  if (batch.dateFrom && batch.dateTo) {
    const minDateStr = batch.dateFrom.toISOString().slice(0, 10);
    const maxDateStr = batch.dateTo.toISOString().slice(0, 10);
    const lockedPeriods = await prisma.payrollPeriodLock.findMany({
      where: {
        organizationId,
        locked: true,
        startDate: { lte: batch.dateTo },
        endDate: { gte: batch.dateFrom },
      },
      select: { id: true },
    });

    if (lockedPeriods.length > 0) {
      await assertPayrollUnlockedForDates(prisma, organizationId, minDateStr, maxDateStr, {
        feature: "attendance",
        grantedPermissions: options.grantedPermissions,
        payrollOverrideReason: options.payrollExceptionReason,
        actorUserId: options.actorUserId,
        actorName: options.actorName,
      });
    }
  }

  // Atomically transition status from validated to importing
  const updateResult = await prisma.attendanceImportBatch.updateMany({
    where: {
      id: batchId,
      organizationId,
      status: "validated",
    },
    data: {
      status: "importing",
      conflictMode,
      reason,
    },
  });

  if (updateResult.count === 0) {
    if (batch.status === "importing") {
      throw badRequest("This batch is currently being imported.");
    }
    if (batch.status === "completed") {
      throw badRequest("This batch has already been imported.");
    }
    if (batch.status === "cancelled") {
      throw badRequest("This batch was cancelled.");
    }
    throw badRequest(`Cannot import batch in '${batch.status}' status.`);
  }

  const importableRows = batch.rows.filter(
    (r) => (r.status === "valid" || r.status === "warning") && r.membershipId && r.workDate,
  );

  const parsedItems: Array<{
    dbId: string;
    membershipId: string;
    workDateStr: string;
    validatedRow: ValidatedAttendanceRow;
  }> = [];

  for (const record of importableRows) {
    try {
      const data = record.rawData as unknown as ValidatedAttendanceRow;
      if (data && record.membershipId && record.workDate) {
        parsedItems.push({
          dbId: record.id,
          membershipId: record.membershipId,
          workDateStr: record.workDate.toISOString().slice(0, 10),
          validatedRow: data,
        });
      }
    } catch {
      // Ignore invalid JSON
    }
  }

  // Group by (membershipId, workDate)
  type DayGroup = {
    membershipId: string;
    workDateStr: string;
    rowIds: string[];
    punchRows: ValidatedPunchRow[];
    summaryRow?: ValidatedDailySummaryRow;
  };

  const dayGroupsMap = new Map<string, DayGroup>();
  for (const item of parsedItems) {
    const key = `${item.membershipId}:${item.workDateStr}`;
    const group = dayGroupsMap.get(key) || {
      membershipId: item.membershipId,
      workDateStr: item.workDateStr,
      rowIds: [],
      punchRows: [],
    };
    group.rowIds.push(item.dbId);
    if (batch.format === "raw_punch") {
      group.punchRows.push(item.validatedRow as ValidatedPunchRow);
    } else {
      group.summaryRow = item.validatedRow as ValidatedDailySummaryRow;
    }
    dayGroupsMap.set(key, group);
  }

  const dayGroups = Array.from(dayGroupsMap.values());
  const CHUNK_SIZE = 50;
  let importedRows = 0;
  let skippedRows = batch.rows.length - importableRows.length;
  let failedRows = 0;

  // Track affected members and date ranges for day-engine recalculation
  const affectedMembers = new Map<string, { minDate: string; maxDate: string }>();

  for (let i = 0; i < dayGroups.length; i += CHUNK_SIZE) {
    const chunk = dayGroups.slice(i, i + CHUNK_SIZE);

    let chunkImported = 0;
    let chunkSkipped = 0;
    const chunkAffected = new Map<string, { minDate: string; maxDate: string }>();

    try {
      await prisma.$transaction(
        async (tx) => {
          for (const group of chunk) {
            const { membershipId, workDateStr, rowIds } = group;
            const workDateObj = toDate(workDateStr);

            // Check existing record
            const existingRecord = await tx.attendanceRecord.findUnique({
              where: {
                membershipId_workDate: {
                  membershipId,
                  workDate: workDateObj,
                },
              },
              include: { segments: true },
            });

            // 1. Skip mode handling
            if (conflictMode === "skip" && existingRecord) {
              await tx.attendanceImportRow.updateMany({
                where: { id: { in: rowIds } },
                data: { status: "skipped" },
              });
              chunkSkipped += rowIds.length;
              continue;
            }

            // 2. Merge mode: Protect manual or regularization records
            if (
              conflictMode === "merge" &&
              existingRecord &&
              (existingRecord.statusSource === "manual" ||
                existingRecord.statusSource === "regularization")
            ) {
              await tx.attendanceImportRow.updateMany({
                where: { id: { in: rowIds } },
                data: {
                  status: "skipped",
                  messages: [
                    {
                      type: "warning",
                      message: `Day has manual/regularization status '${existingRecord.statusSource}'; skipped under merge mode.`,
                    },
                  ],
                },
              });
              chunkSkipped += rowIds.length;
              continue;
            }

            // Prepare segments and punches for this day
            let segmentsToApply: SegmentClock[] = [];
            let punchesToCreate: Array<{
              punchedAt: Date;
              direction: string;
              sourceReference: string;
              dedupeKey: string;
            }> = [];

            if (batch.format === "raw_punch") {
              const rawPunches: PairedPunch[] = group.punchRows
                .filter((r) => r.punchedAtUtc)
                .map((r) => ({
                  punchedAt: new Date(r.punchedAtUtc!),
                  direction: r.direction || "unknown",
                  deviceSource: r.deviceSource,
                  sourceReference: batchId,
                }));

              // If merge mode and existing record has segments, include existing clocks
              if (conflictMode === "merge" && existingRecord?.segments?.length) {
                for (const seg of existingRecord.segments) {
                  rawPunches.push({
                    punchedAt: seg.checkIn,
                    direction: "in",
                    sourceReference: "existing_segment",
                  });
                  if (seg.checkOut) {
                    rawPunches.push({
                      punchedAt: seg.checkOut,
                      direction: "out",
                      sourceReference: "existing_segment",
                    });
                  }
                }
              }

              const paired = pairPunchesIntoSegments(rawPunches);
              segmentsToApply = paired.segments;

              for (const p of paired.acceptedPunches) {
                const dedupeKey = `${membershipId}:${p.punchedAt.toISOString()}`;
                punchesToCreate.push({
                  punchedAt: p.punchedAt,
                  direction: p.direction,
                  sourceReference: p.sourceReference || batchId,
                  dedupeKey,
                });
              }
            } else {
              // Daily summary format
              const sum = group.summaryRow;
              if (sum && (sum.checkInUtc || sum.checkOutUtc)) {
                if (sum.checkInUtc) {
                  segmentsToApply.push({
                    checkIn: new Date(sum.checkInUtc),
                    checkOut: sum.checkOutUtc ? new Date(sum.checkOutUtc) : null,
                  });
                  punchesToCreate.push({
                    punchedAt: new Date(sum.checkInUtc),
                    direction: "in",
                    sourceReference: batchId,
                    dedupeKey: `${membershipId}:${sum.checkInUtc}`,
                  });
                }
                if (sum.checkOutUtc) {
                  punchesToCreate.push({
                    punchedAt: new Date(sum.checkOutUtc),
                    direction: "out",
                    sourceReference: batchId,
                    dedupeKey: `${membershipId}:${sum.checkOutUtc}`,
                  });
                }
              }
            }

            if (segmentsToApply.length === 0) {
              await tx.attendanceImportRow.updateMany({
                where: { id: { in: rowIds } },
                data: { status: "skipped" },
              });
              chunkSkipped += rowIds.length;
              continue;
            }

            const clocks = parentClocksFromSegments(segmentsToApply);

            // 3. Replace mode: Write correction history
            if (conflictMode === "replace" && existingRecord) {
              const beforeValues = {
                checkIn: existingRecord.checkIn?.toISOString() ?? null,
                checkOut: existingRecord.checkOut?.toISOString() ?? null,
                status: existingRecord.status,
                statusSource: existingRecord.statusSource,
                segments: existingRecord.segments.map((s) => ({
                  checkIn: s.checkIn.toISOString(),
                  checkOut: s.checkOut?.toISOString() ?? null,
                })),
              };
              const afterValues = {
                checkIn: clocks.checkIn?.toISOString() ?? null,
                checkOut: clocks.checkOut?.toISOString() ?? null,
                status: "present",
                statusSource: "import",
                segments: segmentsToApply.map((s) => ({
                  checkIn: new Date(s.checkIn).toISOString(),
                  checkOut: s.checkOut ? new Date(s.checkOut).toISOString() : null,
                })),
              };

              await tx.attendanceCorrectionHistory.create({
                data: {
                  organizationId,
                  membershipId,
                  attendanceRecordId: existingRecord.id,
                  beforeValues: beforeValues as Prisma.InputJsonValue,
                  afterValues: afterValues as Prisma.InputJsonValue,
                  changedFields: ["checkIn", "checkOut", "segments", "statusSource"],
                  reason,
                  actorUserId,
                  actorName,
                  source: "import",
                },
              });
            }

            // Create or update AttendanceRecord
            let recordId = existingRecord?.id;
            if (existingRecord) {
              // Delete old segments
              await tx.attendanceSegment.deleteMany({
                where: { attendanceRecordId: existingRecord.id },
              });

              await tx.attendanceRecord.update({
                where: { id: existingRecord.id },
                data: {
                  checkIn: clocks.checkIn,
                  checkOut: clocks.checkOut,
                  statusSource: "import",
                },
              });
            } else {
              const created = await tx.attendanceRecord.create({
                data: {
                  organizationId,
                  membershipId,
                  workDate: workDateObj,
                  checkIn: clocks.checkIn,
                  checkOut: clocks.checkOut,
                  status: "present",
                  statusSource: "import",
                },
              });
              recordId = created.id;
            }

            // Create segments
            if (recordId && segmentsToApply.length > 0) {
              await tx.attendanceSegment.createMany({
                data: segmentsToApply.map((s) => ({
                  organizationId,
                  attendanceRecordId: recordId!,
                  checkIn: new Date(s.checkIn),
                  checkOut: s.checkOut ? new Date(s.checkOut) : null,
                })),
              });
            }

            // Store AttendancePunches (skip duplicate dedupeKey)
            for (const p of punchesToCreate) {
              await tx.attendancePunch.upsert({
                where: { dedupeKey: p.dedupeKey },
                create: {
                  organizationId,
                  membershipId,
                  punchedAt: p.punchedAt,
                  direction: p.direction,
                  source: "import",
                  sourceReference: p.sourceReference,
                  dedupeKey: p.dedupeKey,
                },
                update: {},
              });
            }

            // Mark import rows as imported
            await tx.attendanceImportRow.updateMany({
              where: { id: { in: rowIds } },
              data: {
                status: "imported",
                membershipId,
              },
            });

            chunkImported += rowIds.length;

            // Track affected dates
            const currentAff = chunkAffected.get(membershipId) || {
              minDate: workDateStr,
              maxDate: workDateStr,
            };
            if (workDateStr < currentAff.minDate) currentAff.minDate = workDateStr;
            if (workDateStr > currentAff.maxDate) currentAff.maxDate = workDateStr;
            chunkAffected.set(membershipId, currentAff);
          }
        },
        { timeout: 45000 },
      );

      // Merge chunk counters only after transaction commit
      importedRows += chunkImported;
      skippedRows += chunkSkipped;

      for (const [memId, range] of chunkAffected) {
        const existing = affectedMembers.get(memId);
        if (!existing) {
          affectedMembers.set(memId, range);
        } else {
          if (range.minDate < existing.minDate) existing.minDate = range.minDate;
          if (range.maxDate > existing.maxDate) existing.maxDate = range.maxDate;
        }
      }
    } catch (chunkErr) {
      logger.error({ chunkErr }, "[attendance-upload] Error importing chunk");
      const allRowIds = chunk.flatMap((g) => g.rowIds);
      failedRows += allRowIds.length;
      const errMsg = chunkErr instanceof Error ? chunkErr.message : "Import chunk failed";

      await prisma.attendanceImportRow.updateMany({
        where: { id: { in: allRowIds } },
        data: {
          status: "error",
          messages: [{ type: "error", message: `Transaction failed: ${errMsg}` }],
        },
      });
    }
  }

  // Recalculate status for all affected employees and dates via attendance engine
  for (const [memId, range] of affectedMembers) {
    try {
      await recomputeAttendanceRange(prisma, {
        organizationId,
        membershipId: memId,
        startDate: range.minDate,
        endDate: range.maxDate,
      });

      // Restore statusSource: "import" for days that have punches and were calculated as present/late
      await prisma.attendanceRecord.updateMany({
        where: {
          organizationId,
          membershipId: memId,
          workDate: { gte: toDate(range.minDate), lte: toDate(range.maxDate) },
          checkIn: { not: null },
          status: { in: ["present", "late", "half_day"] },
          statusSource: "engine",
        },
        data: { statusSource: "import" },
      });
    } catch (recompErr) {
      console.warn(
        `[attendance-upload] Day-engine recompute warning for member ${memId}:`,
        recompErr,
      );
    }
  }

  // Final batch status
  const finalStatus = importedRows > 0 ? "completed" : failedRows > 0 ? "failed" : "completed";

  await prisma.attendanceImportBatch.update({
    where: { id: batchId },
    data: {
      status: finalStatus,
      importedRows,
      skippedRows,
      errorRows: failedRows,
      completedAt: new Date(),
    },
  });

  // Audit log
  await writeAuditLog(prisma, {
    organizationId,
    actorUserId,
    actorName,
    action: "IMPORT",
    entityType: "attendance_import_batch",
    entityId: batchId,
    module: "leave_attendance",
    feature: "team_attendance",
    source: "Attendance Upload",
    metadata: {
      batchId,
      format: batch.format,
      conflictMode,
      totalRows: batch.rows.length,
      importedRows,
      skippedRows,
      failedRows,
      reason,
    },
    description: `Imported attendance data from '${batch.fileName}' (${importedRows} rows imported, ${skippedRows} skipped, ${failedRows} failed).`,
  });

  return {
    batchId,
    totalRows: batch.rows.length,
    importedRows,
    skippedRows,
    failedRows,
    status: finalStatus,
  };
};
