import { beforeEach, describe, expect, it, vi } from "vitest";

const { db, assertActiveMembership, writeAuditLog, notifyAttendanceCorrected } = vi.hoisted(() => {
  const tx = {
    attendanceRecord: {
      findFirst: vi.fn(),
      update: vi.fn(),
    },
    attendanceSegment: {
      update: vi.fn(),
      deleteMany: vi.fn(),
      create: vi.fn(),
      findMany: vi.fn(),
    },
    attendanceCorrectionHistory: {
      create: vi.fn(),
    },
    payrollPeriodLock: {
      findFirst: vi.fn(),
    },
  };
  const rootDb = {
    ...tx,
    $transaction: vi.fn(async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx)),
  };
  return {
    db: rootDb,
    assertActiveMembership: vi.fn(),
    writeAuditLog: vi.fn(),
    notifyAttendanceCorrected: vi.fn(),
  };
});

vi.mock("../../lib/prisma.js", () => ({
  Prisma: {},
  prisma: db,
}));
vi.mock("../../lib/audit.js", () => ({
  writeAuditLog,
}));
vi.mock("../leave/leave.service.js", () => ({
  assertActiveMembership,
  assertMembershipInOrg: vi.fn(),
}));
vi.mock("../notifications/events/attendance.js", () => ({
  notifyAttendanceCorrected,
  notifyCompOffCredited: vi.fn(),
  notifyRegularizationDecision: vi.fn(),
  notifyRegularizationSubmitted: vi.fn(),
}));
vi.mock("../employees/request-index.js", () => ({
  withRequestIndex: (_type: string, fn: unknown) => fn,
}));

import { bulkCorrect } from "./attendance.service.js";

const seg1 = {
  id: "seg-1",
  checkIn: new Date("2026-10-05T03:30:00.000Z"),
  checkOut: new Date("2026-10-05T07:00:00.000Z"),
  source: "web",
};
const seg2Closed = {
  id: "seg-2",
  checkIn: new Date("2026-10-05T08:00:00.000Z"),
  checkOut: new Date("2026-10-05T12:30:00.000Z"),
  source: "web",
};
const seg2Open = {
  id: "seg-2",
  checkIn: new Date("2026-10-05T08:00:00.000Z"),
  checkOut: null,
  source: "web",
};

beforeEach(() => {
  vi.clearAllMocks();
  assertActiveMembership.mockResolvedValue(undefined);
  db.payrollPeriodLock.findFirst.mockResolvedValue(null);
  writeAuditLog.mockResolvedValue(undefined);
  db.attendanceCorrectionHistory.create.mockResolvedValue({ id: "hist-1" });
  notifyAttendanceCorrected.mockResolvedValue(undefined);
});

describe("bulkCorrect multi-segment & payroll-lock preservation", () => {
  it("preserves existing single-segment replacement behavior", async () => {
    const record = {
      id: "rec-single",
      organizationId: "org-1",
      membershipId: "mem-1",
      workDate: new Date("2026-10-05T00:00:00.000Z"),
      checkIn: seg1.checkIn,
      checkOut: seg1.checkOut,
      status: "present",
      locked: false,
      segments: [seg1],
    };
    const newOut = new Date("2026-10-05T12:30:00.000Z");
    db.attendanceRecord.findFirst.mockResolvedValueOnce(record);
    db.attendanceRecord.update.mockResolvedValueOnce({
      ...record,
      checkOut: newOut,
    });
    db.attendanceSegment.findMany.mockResolvedValueOnce([{ ...seg1, checkOut: newOut }]);

    const res = await bulkCorrect({
      organizationId: "org-1",
      actorUserId: "hr-1",
      actorName: "HR Admin",
      reason: "Adjusted checkout",
      corrections: [{ recordId: "rec-single", checkOut: newOut.toISOString() }],
    });

    expect(res).toEqual({ updatedCount: 1, recordIds: ["rec-single"] });
    expect(db.attendanceSegment.deleteMany).toHaveBeenCalledTimes(1);
    expect(db.attendanceSegment.create).toHaveBeenCalledTimes(1);
    expect(db.attendanceCorrectionHistory.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ source: "bulk", changedFields: ["checkOut"] }),
      }),
    );
    expect(writeAuditLog).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ entityType: "attendance_bulk", actorUserId: "hr-1" }),
    );
  });

  it("closes an open segment in a multi-segment record without deleting closed segments or breaks", async () => {
    const record = {
      id: "rec-multi-open",
      organizationId: "org-1",
      membershipId: "mem-1",
      workDate: new Date("2026-10-05T00:00:00.000Z"),
      checkIn: seg1.checkIn,
      checkOut: null,
      status: "present",
      locked: false,
      segments: [seg1, seg2Open],
    };
    const newOut = new Date("2026-10-05T12:45:00.000Z");
    const seg2Fixed = { ...seg2Open, checkOut: newOut };

    db.attendanceRecord.findFirst.mockResolvedValueOnce(record);
    db.attendanceSegment.update.mockResolvedValueOnce(seg2Fixed);
    db.attendanceRecord.update
      .mockResolvedValueOnce({ ...record })
      .mockResolvedValueOnce({ ...record, checkIn: seg1.checkIn, checkOut: newOut });
    db.attendanceSegment.findMany
      .mockResolvedValueOnce([seg1, seg2Fixed])
      .mockResolvedValueOnce([seg1, seg2Fixed]);

    await bulkCorrect({
      organizationId: "org-1",
      actorUserId: "hr-1",
      actorName: "HR Admin",
      reason: "Close missed checkout",
      corrections: [{ recordId: "rec-multi-open", checkOut: newOut.toISOString() }],
    });

    expect(db.attendanceSegment.deleteMany).not.toHaveBeenCalled();
    expect(db.attendanceSegment.update).toHaveBeenCalledWith({
      where: { id: "seg-2" },
      data: { checkOut: newOut },
    });
    expect(db.attendanceRecord.update).toHaveBeenLastCalledWith({
      where: { id: "rec-multi-open" },
      data: { checkIn: seg1.checkIn, checkOut: newOut },
    });
  });

  it("updates a specific segment via segmentId and preserves all other segments", async () => {
    const record = {
      id: "rec-multi",
      organizationId: "org-1",
      membershipId: "mem-1",
      workDate: new Date("2026-10-05T00:00:00.000Z"),
      checkIn: seg1.checkIn,
      checkOut: seg2Closed.checkOut,
      status: "present",
      locked: false,
      segments: [seg1, seg2Closed],
    };
    const updatedSeg1Out = new Date("2026-10-05T07:15:00.000Z");
    const updatedSeg1 = { ...seg1, checkOut: updatedSeg1Out };

    db.attendanceRecord.findFirst.mockResolvedValueOnce(record);
    db.attendanceSegment.update.mockResolvedValueOnce(updatedSeg1);
    db.attendanceRecord.update
      .mockResolvedValueOnce({ ...record })
      .mockResolvedValueOnce({ ...record, checkIn: seg1.checkIn, checkOut: seg2Closed.checkOut });
    db.attendanceSegment.findMany
      .mockResolvedValueOnce([updatedSeg1, seg2Closed])
      .mockResolvedValueOnce([updatedSeg1, seg2Closed]);

    await bulkCorrect({
      organizationId: "org-1",
      actorUserId: "hr-1",
      actorName: "HR Admin",
      reason: "Adjust morning session end",
      corrections: [
        {
          recordId: "rec-multi",
          segmentId: "seg-1",
          checkOut: updatedSeg1Out.toISOString(),
        },
      ],
    });

    expect(db.attendanceSegment.deleteMany).not.toHaveBeenCalled();
    expect(db.attendanceSegment.update).toHaveBeenCalledWith({
      where: { id: "seg-1" },
      data: { checkIn: seg1.checkIn, checkOut: updatedSeg1Out },
    });
  });

  it("rejects simultaneous checkIn and checkOut overwrite on multi-segment records without segmentId", async () => {
    const record = {
      id: "rec-multi",
      organizationId: "org-1",
      membershipId: "mem-1",
      workDate: new Date("2026-10-05T00:00:00.000Z"),
      checkIn: seg1.checkIn,
      checkOut: seg2Closed.checkOut,
      status: "present",
      locked: false,
      segments: [seg1, seg2Closed],
    };
    db.attendanceRecord.findFirst.mockResolvedValueOnce(record);

    await expect(
      bulkCorrect({
        organizationId: "org-1",
        actorUserId: "hr-1",
        actorName: "HR Admin",
        reason: "Overwrite both",
        corrections: [
          {
            recordId: "rec-multi",
            checkIn: "2026-10-05T04:00:00.000Z",
            checkOut: "2026-10-05T13:00:00.000Z",
          },
        ],
      }),
    ).rejects.toThrow(/multiple work sessions/i);

    expect(db.attendanceSegment.deleteMany).not.toHaveBeenCalled();
    expect(db.attendanceRecord.update).not.toHaveBeenCalled();
  });

  it("allows payroll-locked multi-segment correction with authorized override and rejects unauthorized override", async () => {
    const record = {
      id: "rec-locked-payroll",
      organizationId: "org-1",
      membershipId: "mem-1",
      workDate: new Date("2026-10-05T00:00:00.000Z"),
      checkIn: seg1.checkIn,
      checkOut: null,
      status: "present",
      locked: false,
      segments: [seg1, seg2Open],
    };
    db.payrollPeriodLock.findFirst.mockResolvedValue({
      id: "lock-1",
      periodName: "Oct 2026",
      startDate: new Date("2026-10-01T00:00:00.000Z"),
      endDate: new Date("2026-10-31T00:00:00.000Z"),
    });

    // Unauthorized
    db.attendanceRecord.findFirst.mockResolvedValueOnce(record);
    await expect(
      bulkCorrect({
        organizationId: "org-1",
        actorUserId: "hr-1",
        actorName: "HR Admin",
        reason: "Fix",
        corrections: [{ recordId: "rec-locked-payroll", checkOut: "2026-10-05T12:45:00.000Z" }],
        payroll: { grantedPermissions: ["attendance.correct"], payrollOverrideReason: "Override" },
      }),
    ).rejects.toThrow("These dates fall in a locked payroll period.");

    // Authorized override
    const newOut = new Date("2026-10-05T12:45:00.000Z");
    const seg2Fixed = { ...seg2Open, checkOut: newOut };
    db.attendanceRecord.findFirst.mockResolvedValueOnce(record);
    db.attendanceSegment.update.mockResolvedValueOnce(seg2Fixed);
    db.attendanceRecord.update
      .mockResolvedValueOnce({ ...record })
      .mockResolvedValueOnce({ ...record, checkOut: newOut });
    db.attendanceSegment.findMany
      .mockResolvedValueOnce([seg1, seg2Fixed])
      .mockResolvedValueOnce([seg1, seg2Fixed]);

    const res = await bulkCorrect({
      organizationId: "org-1",
      actorUserId: "hr-1",
      actorName: "HR Admin",
      reason: "Approved payroll correction",
      corrections: [{ recordId: "rec-locked-payroll", checkOut: newOut.toISOString() }],
      payroll: {
        grantedPermissions: ["attendance.correct", "attendance.payroll_exception"],
        payrollOverrideReason: "Payroll rerun",
        actorUserId: "hr-1",
        actorName: "HR Admin",
      },
    });

    expect(res).toEqual({ updatedCount: 1, recordIds: ["rec-locked-payroll"] });
    expect(db.attendanceSegment.deleteMany).not.toHaveBeenCalled();
    expect(writeAuditLog).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ entityType: "payroll_period_lock" }),
    );
  });

  it("rejects foreign/nonexistent segmentId and multiple open segments", async () => {
    const multiClosed = {
      id: "rec-multi",
      organizationId: "org-1",
      membershipId: "mem-1",
      workDate: new Date("2026-10-05T00:00:00.000Z"),
      checkIn: seg1.checkIn,
      checkOut: seg2Closed.checkOut,
      status: "present",
      locked: false,
      segments: [seg1, seg2Closed],
    };
    db.attendanceRecord.findFirst.mockResolvedValueOnce(multiClosed);

    await expect(
      bulkCorrect({
        organizationId: "org-1",
        actorUserId: "hr-1",
        actorName: "HR Admin",
        reason: "Foreign segment",
        corrections: [
          {
            recordId: "rec-multi",
            segmentId: "seg-from-other-record",
            checkOut: "2026-10-05T07:15:00.000Z",
          },
        ],
      }),
    ).rejects.toThrow("Attendance segment not found.");

    const twoOpen = {
      ...multiClosed,
      id: "rec-two-open",
      checkOut: null,
      segments: [
        { ...seg1, checkOut: null },
        { ...seg2Open, id: "seg-2" },
      ],
    };
    db.attendanceRecord.findFirst.mockResolvedValueOnce(twoOpen);

    await expect(
      bulkCorrect({
        organizationId: "org-1",
        actorUserId: "hr-1",
        actorName: "HR Admin",
        reason: "Close",
        corrections: [{ recordId: "rec-two-open", checkOut: "2026-10-05T12:45:00.000Z" }],
      }),
    ).rejects.toThrow(/Multiple open work sessions/i);
  });

  it("rejects invalid check-out <= check-in and overlapping segment times", async () => {
    const multiClosed = {
      id: "rec-multi",
      organizationId: "org-1",
      membershipId: "mem-1",
      workDate: new Date("2026-10-05T00:00:00.000Z"),
      checkIn: seg1.checkIn,
      checkOut: seg2Closed.checkOut,
      status: "present",
      locked: false,
      segments: [seg1, seg2Closed],
    };

    // Invalid ordering on single-segment record
    db.attendanceRecord.findFirst.mockResolvedValueOnce({
      ...multiClosed,
      id: "rec-single",
      segments: [seg1],
    });
    await expect(
      bulkCorrect({
        organizationId: "org-1",
        actorUserId: "hr-1",
        actorName: "HR Admin",
        reason: "Bad order",
        corrections: [{ recordId: "rec-single", checkOut: seg1.checkIn.toISOString() }],
      }),
    ).rejects.toThrow("Check-out must be after check-in.");

    // Overlapping seg-1 into seg-2 (seg-2 starts at 08:00Z)
    db.attendanceRecord.findFirst.mockResolvedValueOnce(multiClosed);
    await expect(
      bulkCorrect({
        organizationId: "org-1",
        actorUserId: "hr-1",
        actorName: "HR Admin",
        reason: "Overlap",
        corrections: [
          {
            recordId: "rec-multi",
            segmentId: "seg-1",
            checkOut: "2026-10-05T08:30:00.000Z",
          },
        ],
      }),
    ).rejects.toThrow(/cannot overlap another work session/i);
  });

  it("updates only the last segment when all segments are closed, preserves status-only, and records accurate before/after snapshots", async () => {
    const multiClosed = {
      id: "rec-multi",
      organizationId: "org-1",
      membershipId: "mem-1",
      workDate: new Date("2026-10-05T00:00:00.000Z"),
      checkIn: seg1.checkIn,
      checkOut: seg2Closed.checkOut,
      status: "late",
      locked: false,
      segments: [seg1, seg2Closed],
    };
    const newOut = new Date("2026-10-05T13:00:00.000Z");
    const seg2Updated = { ...seg2Closed, checkOut: newOut };

    db.attendanceRecord.findFirst.mockResolvedValueOnce(multiClosed);
    db.attendanceSegment.update.mockResolvedValueOnce(seg2Updated);
    db.attendanceRecord.update
      .mockResolvedValueOnce({ ...multiClosed, status: "present" })
      .mockResolvedValueOnce({
        ...multiClosed,
        status: "present",
        checkIn: seg1.checkIn,
        checkOut: newOut,
      });
    db.attendanceSegment.findMany
      .mockResolvedValueOnce([seg1, seg2Updated])
      .mockResolvedValueOnce([seg1, seg2Updated]);

    await bulkCorrect({
      organizationId: "org-1",
      actorUserId: "hr-1",
      actorName: "HR Admin",
      reason: "Extend last session and mark present",
      corrections: [{ recordId: "rec-multi", status: "present", checkOut: newOut.toISOString() }],
    });

    expect(db.attendanceSegment.update).toHaveBeenCalledWith({
      where: { id: "seg-2" },
      data: { checkOut: newOut },
    });
    expect(db.attendanceCorrectionHistory.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          beforeValues: expect.objectContaining({
            segments: [
              {
                id: "seg-1",
                checkIn: seg1.checkIn.toISOString(),
                checkOut: seg1.checkOut.toISOString(),
              },
              {
                id: "seg-2",
                checkIn: seg2Closed.checkIn.toISOString(),
                checkOut: seg2Closed.checkOut.toISOString(),
              },
            ],
          }),
          afterValues: expect.objectContaining({
            segments: [
              {
                id: "seg-1",
                checkIn: seg1.checkIn.toISOString(),
                checkOut: seg1.checkOut.toISOString(),
              },
              {
                id: "seg-2",
                checkIn: seg2Closed.checkIn.toISOString(),
                checkOut: newOut.toISOString(),
              },
            ],
          }),
        }),
      }),
    );

    // Status-only correction does not touch segments
    vi.clearAllMocks();
    db.payrollPeriodLock.findFirst.mockResolvedValue(null);
    db.attendanceRecord.findFirst.mockResolvedValueOnce(multiClosed);
    db.attendanceRecord.update.mockResolvedValueOnce({ ...multiClosed, status: "present" });
    db.attendanceSegment.findMany.mockResolvedValueOnce([seg1, seg2Closed]);

    await bulkCorrect({
      organizationId: "org-1",
      actorUserId: "hr-1",
      actorName: "HR Admin",
      reason: "Waive late mark",
      corrections: [{ recordId: "rec-multi", status: "present" }],
    });

    expect(db.attendanceSegment.update).not.toHaveBeenCalled();
    expect(db.attendanceSegment.deleteMany).not.toHaveBeenCalled();
  });

  it("aborts the transaction without writing bulk audit log when a subsequent item fails", async () => {
    const rec1 = {
      id: "rec-1",
      organizationId: "org-1",
      membershipId: "mem-1",
      workDate: new Date("2026-10-05T00:00:00.000Z"),
      checkIn: seg1.checkIn,
      checkOut: seg1.checkOut,
      status: "late",
      locked: false,
      segments: [seg1],
    };
    const rec2Locked = { ...rec1, id: "rec-2", locked: true };

    db.attendanceRecord.findFirst.mockResolvedValueOnce(rec1).mockResolvedValueOnce(rec2Locked);
    db.attendanceRecord.update.mockResolvedValueOnce({ ...rec1, status: "present" });
    db.attendanceSegment.findMany.mockResolvedValueOnce([seg1]);

    await expect(
      bulkCorrect({
        organizationId: "org-1",
        actorUserId: "hr-1",
        actorName: "HR Admin",
        reason: "Batch update",
        corrections: [
          { recordId: "rec-1", status: "present" },
          { recordId: "rec-2", status: "present" },
        ],
      }),
    ).rejects.toThrow("This attendance record is locked.");

    expect(writeAuditLog).not.toHaveBeenCalled();
  });

  it("rejects foreign/nonexistent segmentId and multiple open segments", async () => {
    const multiClosed = {
      id: "rec-multi",
      organizationId: "org-1",
      membershipId: "mem-1",
      workDate: new Date("2026-10-05T00:00:00.000Z"),
      checkIn: seg1.checkIn,
      checkOut: seg2Closed.checkOut,
      status: "present",
      locked: false,
      segments: [seg1, seg2Closed],
    };
    db.attendanceRecord.findFirst.mockResolvedValueOnce(multiClosed);

    await expect(
      bulkCorrect({
        organizationId: "org-1",
        actorUserId: "hr-1",
        actorName: "HR Admin",
        reason: "Foreign segment",
        corrections: [
          {
            recordId: "rec-multi",
            segmentId: "seg-from-other-record",
            checkOut: "2026-10-05T07:15:00.000Z",
          },
        ],
      }),
    ).rejects.toThrow("Attendance segment not found.");

    const twoOpen = {
      ...multiClosed,
      id: "rec-two-open",
      checkOut: null,
      segments: [
        { ...seg1, checkOut: null },
        { ...seg2Open, id: "seg-2" },
      ],
    };
    db.attendanceRecord.findFirst.mockResolvedValueOnce(twoOpen);

    await expect(
      bulkCorrect({
        organizationId: "org-1",
        actorUserId: "hr-1",
        actorName: "HR Admin",
        reason: "Close",
        corrections: [{ recordId: "rec-two-open", checkOut: "2026-10-05T12:45:00.000Z" }],
      }),
    ).rejects.toThrow(/Multiple open work sessions/i);
  });

  it("rejects invalid check-out <= check-in and overlapping segment times", async () => {
    const multiClosed = {
      id: "rec-multi",
      organizationId: "org-1",
      membershipId: "mem-1",
      workDate: new Date("2026-10-05T00:00:00.000Z"),
      checkIn: seg1.checkIn,
      checkOut: seg2Closed.checkOut,
      status: "present",
      locked: false,
      segments: [seg1, seg2Closed],
    };

    // Invalid ordering on single-segment record
    db.attendanceRecord.findFirst.mockResolvedValueOnce({
      ...multiClosed,
      id: "rec-single",
      segments: [seg1],
    });
    await expect(
      bulkCorrect({
        organizationId: "org-1",
        actorUserId: "hr-1",
        actorName: "HR Admin",
        reason: "Bad order",
        corrections: [{ recordId: "rec-single", checkOut: seg1.checkIn.toISOString() }],
      }),
    ).rejects.toThrow("Check-out must be after check-in.");

    // Overlapping seg-1 into seg-2 (seg-2 starts at 08:00Z)
    db.attendanceRecord.findFirst.mockResolvedValueOnce(multiClosed);
    await expect(
      bulkCorrect({
        organizationId: "org-1",
        actorUserId: "hr-1",
        actorName: "HR Admin",
        reason: "Overlap",
        corrections: [
          {
            recordId: "rec-multi",
            segmentId: "seg-1",
            checkOut: "2026-10-05T08:30:00.000Z",
          },
        ],
      }),
    ).rejects.toThrow(/cannot overlap another work session/i);
  });

  it("updates only the last segment when all segments are closed, preserves status-only, and records accurate before/after snapshots", async () => {
    const multiClosed = {
      id: "rec-multi",
      organizationId: "org-1",
      membershipId: "mem-1",
      workDate: new Date("2026-10-05T00:00:00.000Z"),
      checkIn: seg1.checkIn,
      checkOut: seg2Closed.checkOut,
      status: "late",
      locked: false,
      segments: [seg1, seg2Closed],
    };
    const newOut = new Date("2026-10-05T13:00:00.000Z");
    const seg2Updated = { ...seg2Closed, checkOut: newOut };

    db.attendanceRecord.findFirst.mockResolvedValueOnce(multiClosed);
    db.attendanceSegment.update.mockResolvedValueOnce(seg2Updated);
    db.attendanceRecord.update
      .mockResolvedValueOnce({ ...multiClosed, status: "present" })
      .mockResolvedValueOnce({
        ...multiClosed,
        status: "present",
        checkIn: seg1.checkIn,
        checkOut: newOut,
      });
    db.attendanceSegment.findMany
      .mockResolvedValueOnce([seg1, seg2Updated])
      .mockResolvedValueOnce([seg1, seg2Updated]);

    await bulkCorrect({
      organizationId: "org-1",
      actorUserId: "hr-1",
      actorName: "HR Admin",
      reason: "Extend last session and mark present",
      corrections: [{ recordId: "rec-multi", status: "present", checkOut: newOut.toISOString() }],
    });

    expect(db.attendanceSegment.update).toHaveBeenCalledWith({
      where: { id: "seg-2" },
      data: { checkOut: newOut },
    });
    expect(db.attendanceCorrectionHistory.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          beforeValues: expect.objectContaining({
            segments: [
              {
                id: "seg-1",
                checkIn: seg1.checkIn.toISOString(),
                checkOut: seg1.checkOut.toISOString(),
              },
              {
                id: "seg-2",
                checkIn: seg2Closed.checkIn.toISOString(),
                checkOut: seg2Closed.checkOut.toISOString(),
              },
            ],
          }),
          afterValues: expect.objectContaining({
            segments: [
              {
                id: "seg-1",
                checkIn: seg1.checkIn.toISOString(),
                checkOut: seg1.checkOut.toISOString(),
              },
              {
                id: "seg-2",
                checkIn: seg2Closed.checkIn.toISOString(),
                checkOut: newOut.toISOString(),
              },
            ],
          }),
        }),
      }),
    );

    // Status-only correction does not touch segments
    vi.clearAllMocks();
    db.payrollPeriodLock.findFirst.mockResolvedValue(null);
    db.attendanceRecord.findFirst.mockResolvedValueOnce(multiClosed);
    db.attendanceRecord.update.mockResolvedValueOnce({ ...multiClosed, status: "present" });
    db.attendanceSegment.findMany.mockResolvedValueOnce([seg1, seg2Closed]);

    await bulkCorrect({
      organizationId: "org-1",
      actorUserId: "hr-1",
      actorName: "HR Admin",
      reason: "Waive late mark",
      corrections: [{ recordId: "rec-multi", status: "present" }],
    });

    expect(db.attendanceSegment.update).not.toHaveBeenCalled();
    expect(db.attendanceSegment.deleteMany).not.toHaveBeenCalled();
  });

  it("aborts the transaction without writing bulk audit log when a subsequent item fails", async () => {
    const rec1 = {
      id: "rec-1",
      organizationId: "org-1",
      membershipId: "mem-1",
      workDate: new Date("2026-10-05T00:00:00.000Z"),
      checkIn: seg1.checkIn,
      checkOut: seg1.checkOut,
      status: "late",
      locked: false,
      segments: [seg1],
    };
    const rec2Locked = { ...rec1, id: "rec-2", locked: true };

    db.attendanceRecord.findFirst.mockResolvedValueOnce(rec1).mockResolvedValueOnce(rec2Locked);
    db.attendanceRecord.update.mockResolvedValueOnce({ ...rec1, status: "present" });
    db.attendanceSegment.findMany.mockResolvedValueOnce([seg1]);

    await expect(
      bulkCorrect({
        organizationId: "org-1",
        actorUserId: "hr-1",
        actorName: "HR Admin",
        reason: "Batch update",
        corrections: [
          { recordId: "rec-1", status: "present" },
          { recordId: "rec-2", status: "present" },
        ],
      }),
    ).rejects.toThrow("This attendance record is locked.");

    expect(writeAuditLog).not.toHaveBeenCalled();
  });
});
