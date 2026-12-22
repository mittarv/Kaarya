import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const {
  db,
  assertActiveMembership,
  assertPayrollUnlockedForDates,
  recomputeAttendanceRange,
  writeAuditLog,
  notifyRegularizationSubmitted,
  notifyRegularizationDecision,
  notifyMissedCheckoutSubmitted,
} = vi.hoisted(() => {
  const tx = {
    $queryRaw: vi.fn(),
    membership: { findUnique: vi.fn().mockResolvedValue({ shiftTypeId: "shift-1" }) },
    attendanceRecord: {
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    attendanceSegment: {
      updateMany: vi.fn(),
      create: vi.fn(),
      findMany: vi.fn(),
    },
    attendanceCorrectionHistory: {
      create: vi.fn(),
    },
    attendanceRegularizationRequest: {
      create: vi.fn(),
    },
  };
  const rootDb = {
    ...tx,
    organization: { findFirst: vi.fn() },
    biometricDevice: { findMany: vi.fn() },
    biometricUserMapping: { findMany: vi.fn() },
    biometricPunch: { findMany: vi.fn() },
    attendanceRecord: {
      ...tx.attendanceRecord,
      findMany: vi.fn(),
      findFirstOrThrow: vi.fn(),
    },
    $transaction: vi.fn(async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx)),
  };
  return {
    db: rootDb,
    assertActiveMembership: vi.fn(),
    assertPayrollUnlockedForDates: vi.fn(),
    recomputeAttendanceRange: vi.fn(),
    writeAuditLog: vi.fn(),
    notifyRegularizationSubmitted: vi.fn(),
    notifyRegularizationDecision: vi.fn(),
    notifyMissedCheckoutSubmitted: vi.fn(),
  };
});

vi.mock("../../lib/prisma.js", () => ({
  Prisma: {},
  prisma: db,
}));
vi.mock("../../lib/audit.js", () => ({
  writeAuditLog,
}));
vi.mock("../../lib/payroll-lock.js", () => ({
  assertPayrollUnlockedForDates,
}));
vi.mock("../leave/leave.service.js", () => ({
  assertActiveMembership,
  assertMembershipInOrg: vi.fn(),
}));
vi.mock("./attendance-day-engine.js", async () => {
  const actual = await vi.importActual<typeof import("./attendance-day-engine.js")>(
    "./attendance-day-engine.js",
  );
  return {
    ...actual,
    recomputeAttendanceRange,
  };
});
vi.mock("../notifications/events/attendance.js", () => ({
  notifyAttendanceCorrected: vi.fn(),
  notifyCompOffCredited: vi.fn(),
  notifyRegularizationDecision,
  notifyRegularizationSubmitted,
  notifyMissedCheckoutSubmitted,
}));
vi.mock("../employees/request-index.js", () => ({
  withRequestIndex: (_type: string, fn: unknown) => fn,
}));

import { HttpError } from "../../lib/http.js";
import { getOldestMissedCheckout, punchToday, submitMissedCheckout } from "./attendance.service.js";

const makeRecord = (overrides: Record<string, unknown> = {}) => ({
  id: "rec-1",
  organizationId: "org-1",
  membershipId: "mem-1",
  workDate: new Date("2026-10-05T00:00:00.000Z"),
  shiftTypeId: "shift-1",
  leaveRequestId: null,
  checkIn: new Date("2026-10-05T03:30:00.000Z"),
  checkOut: null,
  status: "present",
  statusNote: null,
  statusSource: "attendance_punch",
  locked: false,
  createdAt: new Date("2026-10-05T03:30:00.000Z"),
  updatedAt: new Date("2026-10-05T03:30:00.000Z"),
  shiftType: {
    id: "shift-1",
    name: "Day Shift",
    code: "DAY",
    startTime: "09:00",
    endTime: "18:00",
  },
  segments: [
    {
      id: "seg-1",
      checkIn: new Date("2026-10-05T03:30:00.000Z"),
      checkOut: null,
      source: "web",
    },
  ],
  regularizations: [],
  ...overrides,
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-10-06T05:00:00.000Z")); // 10:30 AM IST on 2026-10-06
  db.organization.findFirst.mockResolvedValue({ timezone: "Asia/Kolkata" });
  db.biometricDevice.findMany.mockResolvedValue([]);
  db.biometricUserMapping.findMany.mockResolvedValue([]);
  db.biometricPunch.findMany.mockResolvedValue([]);
  assertActiveMembership.mockResolvedValue(undefined);
  assertPayrollUnlockedForDates.mockResolvedValue(undefined);
  recomputeAttendanceRange.mockResolvedValue(undefined);
  writeAuditLog.mockResolvedValue(undefined);
  db.attendanceCorrectionHistory.create.mockResolvedValue({ id: "hist-1" });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("Kaarya punches", () => {
  const scope = { organizationId: "org-1", membershipId: "mem-1" };
  const checkIn = new Date("2026-10-06T03:30:00Z");
  const checkOut = new Date("2026-10-06T14:30:00Z");

  it("records a Kaarya check-in and closes it at 8 PM after a 6 PM shift end", async () => {
    const open = { id: "seg-1", checkIn, checkOut: null, source: "web" };
    const record = makeRecord({
      workDate: new Date("2026-10-06T00:00:00Z"),
      checkIn,
      segments: [open],
    });
    vi.setSystemTime(checkIn);
    db.attendanceRecord.findUnique.mockResolvedValueOnce(null);
    db.attendanceRecord.create.mockResolvedValueOnce(record);
    db.attendanceRecord.findFirstOrThrow.mockResolvedValueOnce(record);
    expect((await punchToday({ ...scope, action: "check_in" })).checkIn).toEqual(checkIn);
    expect(db.attendanceRecord.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        checkIn,
        segments: { create: { organizationId: "org-1", checkIn, source: "web" } },
      }),
    });

    vi.setSystemTime(checkOut);
    db.attendanceRecord.findUnique.mockResolvedValueOnce(record);
    db.attendanceSegment.updateMany.mockResolvedValueOnce({ count: 1 });
    db.attendanceSegment.findMany.mockResolvedValueOnce([{ ...open, checkOut }]);
    db.attendanceRecord.findFirstOrThrow.mockResolvedValueOnce({ ...record, checkOut });
    expect((await punchToday({ ...scope, action: "check_out" })).checkOut).toEqual(checkOut);
    expect(db.attendanceSegment.updateMany).toHaveBeenCalledWith({
      where: { id: "seg-1", organizationId: "org-1", checkOut: null },
      data: { checkOut },
    });
    expect(db.$queryRaw).toHaveBeenCalledTimes(2);
  });

  it.each(["segmented", "legacy"])(
    "blocks Kaarya checkout for a %s biometric check-in",
    async (shape) => {
      db.attendanceRecord.findUnique.mockResolvedValueOnce(
        makeRecord({
          checkIn,
          statusSource: "biometric",
          segments:
            shape === "segmented"
              ? [{ id: "bio", checkIn, checkOut: null, source: "biometric" }]
              : [],
        }),
      );
      vi.setSystemTime(checkOut);
      await expect(punchToday({ ...scope, action: "check_out" })).rejects.toMatchObject({
        message: "Check out using a biometric device.",
        status: 409,
      });
      expect(db.attendanceSegment.updateMany).not.toHaveBeenCalled();
      expect(db.attendanceSegment.create).not.toHaveBeenCalled();
    },
  );
});

describe("getOldestMissedCheckout", () => {
  it("returns the oldest eligible record first and counts remaining", async () => {
    const older = makeRecord({
      id: "rec-old",
      workDate: new Date("2026-10-04T00:00:00.000Z"),
      segments: [{ id: "seg-old", checkIn: new Date("2026-10-04T03:30:00.000Z"), checkOut: null }],
    });
    const newer = makeRecord({
      id: "rec-new",
      workDate: new Date("2026-10-05T00:00:00.000Z"),
    });
    db.attendanceRecord.findMany.mockResolvedValue([older, newer]);

    const result = await getOldestMissedCheckout({
      organizationId: "org-1",
      membershipId: "mem-1",
    });

    expect(result?.record.id).toBe("rec-old");
    expect(result?.remainingCount).toBe(2);
    expect(result?.openCheckIn.toISOString()).toBe("2026-10-04T03:30:00.000Z");
  });

  it("closes the 7-day window at midnight in the organization's time zone, not UTC", async () => {
    db.attendanceRecord.findMany.mockResolvedValue([makeRecord()]); // work date 2026-10-05

    vi.setSystemTime(new Date("2026-10-11T18:29:00.000Z")); // 23:59 IST on 2026-10-11
    expect(
      (await getOldestMissedCheckout({ organizationId: "org-1", membershipId: "mem-1" }))?.record
        .id,
    ).toBe("rec-1");

    vi.setSystemTime(new Date("2026-10-11T18:31:00.000Z")); // 00:01 IST on 2026-10-12
    expect(
      await getOldestMissedCheckout({ organizationId: "org-1", membershipId: "mem-1" }),
    ).toBeNull();
  });

  it("tells the popup the last day the missed check-out can still be fixed", async () => {
    db.attendanceRecord.findMany.mockResolvedValue([makeRecord()]); // work date 2026-10-05

    const result = await getOldestMissedCheckout({
      organizationId: "org-1",
      membershipId: "mem-1",
    });

    expect(result?.fixBy).toBe("2026-10-11");
  });

  it("sends that day's device punches so the employee can see what the device recorded", async () => {
    const punches = [
      { punchedAt: new Date("2026-10-05T03:30:00.000Z"), status: "processed" },
      { punchedAt: new Date("2026-10-05T03:30:20.000Z"), status: "processed" },
    ];
    db.attendanceRecord.findMany.mockResolvedValue([makeRecord()]);
    db.biometricPunch.findMany.mockResolvedValue(punches);

    const result = await getOldestMissedCheckout({
      organizationId: "org-1",
      membershipId: "mem-1",
    });

    expect(result?.punches).toEqual(punches);
    expect(db.biometricPunch.findMany).toHaveBeenCalledWith({
      where: {
        organizationId: "org-1",
        membershipId: "mem-1",
        punchedAt: {
          gte: new Date("2026-10-04T18:30:00.000Z"), // 00:00 IST on 2026-10-05
          lte: new Date("2026-10-05T18:29:59.999Z"), // 23:59:59.999 IST on 2026-10-05
        },
      },
      select: { punchedAt: true, status: true },
      orderBy: { punchedAt: "asc" },
    });
  });

  it("covers the next calendar day's punches for an overnight shift", async () => {
    vi.setSystemTime(new Date("2026-10-07T05:00:00.000Z"));
    db.attendanceRecord.findMany.mockResolvedValue([
      makeRecord({
        shiftType: { id: "n", name: "Night", code: "N", startTime: "21:00", endTime: "06:00" },
      }),
    ]);

    await getOldestMissedCheckout({ organizationId: "org-1", membershipId: "mem-1" });

    expect(db.biometricPunch.findMany.mock.calls[0]![0].where.punchedAt).toEqual({
      gte: new Date("2026-10-04T18:30:00.000Z"), // 00:00 IST on 2026-10-05
      lte: new Date("2026-10-06T18:29:59.999Z"), // 23:59:59.999 IST on 2026-10-06
    });
  });

  it("lists only the overnight shift's own punches, not the neighbouring nights'", async () => {
    vi.setSystemTime(new Date("2026-10-07T05:00:00.000Z"));
    db.attendanceRecord.findMany.mockResolvedValue([
      makeRecord({
        shiftType: { id: "n", name: "Night", code: "N", startTime: "21:00", endTime: "06:00" },
      }),
    ]);
    const previousNightOut = {
      punchedAt: new Date("2026-10-04T23:30:00.000Z"),
      status: "processed",
    }; // 05:00 IST 10-05
    const ownIn = { punchedAt: new Date("2026-10-05T15:40:00.000Z"), status: "processed" }; // 21:10 IST 10-05
    const ownOut = { punchedAt: new Date("2026-10-06T00:20:00.000Z"), status: "pending" }; // 05:50 IST 10-06
    const nextNightIn = { punchedAt: new Date("2026-10-06T15:30:00.000Z"), status: "processed" }; // 21:00 IST 10-06
    db.biometricPunch.findMany.mockResolvedValue([previousNightOut, ownIn, ownOut, nextNightIn]);

    const result = await getOldestMissedCheckout({
      organizationId: "org-1",
      membershipId: "mem-1",
    });

    expect(result?.punches).toEqual([ownIn, ownOut]);
  });

  describe("biometric day readiness", () => {
    const checkIn = new Date("2026-10-05T03:30:00.000Z");
    const biometricDay = (overrides: Record<string, unknown> = {}) =>
      makeRecord({
        statusSource: "biometric",
        segments: [{ id: "seg-1", checkIn, checkOut: null, source: "biometric" }],
        ...overrides,
      });
    // Shift ends 18:00 IST on 2026-10-05.
    const beforeShiftEnd = new Date("2026-10-05T12:29:00.000Z");
    const afterShiftEnd = new Date("2026-10-05T12:31:00.000Z");
    const ask = async () =>
      (await getOldestMissedCheckout({ organizationId: "org-1", membershipId: "mem-1" }))?.record
        .id ?? null;
    /** The employee's punches the readiness check finds; the listing query gets none. */
    const shiftPunches = (punches: Array<{ deviceId: string; punchedAt: Date; status: string }>) =>
      db.biometricPunch.findMany.mockImplementation(async (query: any) =>
        query.select.deviceId ? punches : [],
      );
    /** Each reader's latest uploaded punch, answered only for the readers asked about. */
    const readers = (lastPunchAt: Record<string, Date | null>) =>
      db.biometricDevice.findMany.mockImplementation(async (query: any) =>
        query.where.id.in
          .filter((id: string) => id in lastPunchAt)
          .map((id: string) => ({ lastPunchAt: lastPunchAt[id] })),
      );
    const checkInOn = (deviceId: string) => ({ deviceId, punchedAt: checkIn, status: "processed" });

    beforeEach(() => {
      db.attendanceRecord.findMany.mockResolvedValue([biometricDay()]);
      db.biometricUserMapping.findMany.mockResolvedValue([{ deviceUserId: "183" }]);
      shiftPunches([
        checkInOn("reader-a"),
        {
          deviceId: "reader-b",
          punchedAt: new Date("2026-10-05T08:00:00.000Z"),
          status: "processed",
        },
      ]);
    });

    it("waits until every reader used on the shift has uploaded punches past its end", async () => {
      // Reader A uploaded after the shift ended, reader B has not: B may still hold the check-out.
      readers({ "reader-a": afterShiftEnd, "reader-b": beforeShiftEnd });
      expect(await ask()).toBeNull();

      readers({ "reader-a": afterShiftEnd, "reader-b": null });
      expect(await ask()).toBeNull();

      readers({ "reader-a": afterShiftEnd, "reader-b": afterShiftEnd });
      expect(await ask()).toBe("rec-1");
    });

    it("ignores a reader the employee used only on an earlier shift", async () => {
      // The old reader is enabled but offline; it recorded nothing on this shift.
      shiftPunches([checkInOn("reader-a")]);
      readers({ "reader-a": afterShiftEnd, "reader-old": null });
      expect(await ask()).toBe("rec-1");

      expect(db.biometricPunch.findMany).toHaveBeenCalledWith({
        where: {
          organizationId: "org-1",
          OR: [{ membershipId: "mem-1" }, { deviceUserId: { in: ["183"] } }],
          punchedAt: {
            gte: new Date("2026-10-04T18:30:00.000Z"),
            lte: new Date("2026-10-05T18:29:59.999Z"),
          },
        },
        select: { deviceId: true, punchedAt: true, status: true },
      });
      expect(db.biometricDevice.findMany).toHaveBeenCalledWith({
        where: { organizationId: "org-1", id: { in: ["reader-a"] }, status: { not: "disabled" } },
        select: { lastPunchAt: true },
      });
    });

    it("does not treat a heartbeat as a sync: only uploaded punches count", async () => {
      // The reader connected after the shift ended but has not uploaded its attendance logs yet.
      shiftPunches([checkInOn("reader-a")]);
      db.biometricDevice.findMany.mockResolvedValue([
        { lastSeenAt: afterShiftEnd, lastPunchAt: beforeShiftEnd },
      ]);
      expect(await ask()).toBeNull();
    });

    it("waits while one of the shift's punches after check-in is still unprocessed", async () => {
      readers({ "reader-a": afterShiftEnd });
      shiftPunches([
        checkInOn("reader-a"),
        {
          deviceId: "reader-a",
          punchedAt: new Date("2026-10-05T12:35:00.000Z"),
          status: "pending",
        },
      ]);
      expect(await ask()).toBeNull();

      // An unprocessed punch from before the open check-in cannot close it.
      shiftPunches([
        {
          deviceId: "reader-a",
          punchedAt: new Date("2026-10-05T03:00:00.000Z"),
          status: "pending",
        },
        checkInOn("reader-a"),
      ]);
      expect(await ask()).toBe("rec-1");
    });

    it("does not wait on a pending punch from a later overnight shift", async () => {
      vi.setSystemTime(new Date("2026-10-07T05:00:00.000Z"));
      const nightIn = new Date("2026-10-05T15:40:00.000Z"); // 21:10 IST 10-05
      db.attendanceRecord.findMany.mockResolvedValue([
        biometricDay({
          shiftType: { id: "n", name: "Night", code: "N", startTime: "21:00", endTime: "06:00" },
          segments: [{ id: "seg-1", checkIn: nightIn, checkOut: null, source: "biometric" }],
        }),
      ]);
      readers({ "reader-a": new Date("2026-10-06T16:00:00.000Z") });
      const ownIn = { deviceId: "reader-a", punchedAt: nightIn, status: "processed" };
      // 21:00 IST 10-06: the next night's check-in, still waiting to be processed.
      const nextNightIn = {
        deviceId: "reader-a",
        punchedAt: new Date("2026-10-06T15:30:00.000Z"),
        status: "pending",
      };
      shiftPunches([ownIn, nextNightIn]);
      expect(await ask()).toBe("rec-1");

      // 05:50 IST 10-06 belongs to this night, so it still holds the prompt.
      shiftPunches([
        ownIn,
        {
          deviceId: "reader-a",
          punchedAt: new Date("2026-10-06T00:20:00.000Z"),
          status: "pending",
        },
        nextNightIn,
      ]);
      expect(await ask()).toBeNull();
    });
  });

  it("does not wait on a device for a day checked in on the web", async () => {
    db.attendanceRecord.findMany.mockResolvedValue([makeRecord()]); // open segment source "web"
    db.biometricDevice.findMany.mockResolvedValue([{ lastPunchAt: null }]);

    expect(
      (await getOldestMissedCheckout({ organizationId: "org-1", membershipId: "mem-1" }))?.record
        .id,
    ).toBe("rec-1");
    expect(db.biometricDevice.findMany).not.toHaveBeenCalled();
  });

  it("excludes records older than 7 days, payroll-locked, locked, pending regularization, and active overnight shifts", async () => {
    const tooOld = makeRecord({
      id: "rec-too-old",
      workDate: new Date("2026-09-28T00:00:00.000Z"), // > 7 days before 2026-10-06T05:00Z
    });
    const locked = makeRecord({ id: "rec-locked", locked: true });
    const withPendingReg = makeRecord({
      id: "rec-pending",
      regularizations: [{ id: "reg-1" }],
    });
    const payrollLocked = makeRecord({
      id: "rec-payroll",
      workDate: new Date("2026-10-03T00:00:00.000Z"),
    });
    const activeOvernight = makeRecord({
      id: "rec-night",
      workDate: new Date("2026-10-05T00:00:00.000Z"),
      shiftType: {
        id: "shift-night",
        name: "Night",
        code: "NIGHT",
        startTime: "22:00",
        endTime: "11:00", // ends 11:00 IST on 2026-10-06; now is 10:30 IST
      },
    });
    const eligible = makeRecord({
      id: "rec-eligible",
      workDate: new Date("2026-10-04T00:00:00.000Z"),
    });

    assertPayrollUnlockedForDates.mockImplementation(async (_db, _org, startDate) => {
      if (startDate === "2026-10-03") {
        throw new HttpError(409, "These dates fall in a locked payroll period.");
      }
    });

    db.attendanceRecord.findMany.mockResolvedValue([
      tooOld,
      locked,
      withPendingReg,
      payrollLocked,
      activeOvernight,
      eligible,
    ]);

    const result = await getOldestMissedCheckout({
      organizationId: "org-1",
      membershipId: "mem-1",
    });

    expect(result?.record.id).toBe("rec-eligible");
    expect(result?.remainingCount).toBe(1);
  });
});

describe("submitMissedCheckout", () => {
  it("preserves closed segments, updates only the open segment, writes history & audit, and creates no regularization request", async () => {
    const seg1 = {
      id: "seg-1",
      checkIn: new Date("2026-10-05T03:30:00.000Z"),
      checkOut: new Date("2026-10-05T07:00:00.000Z"),
      source: "web",
    };
    const seg2Open = {
      id: "seg-2",
      checkIn: new Date("2026-10-05T08:00:00.000Z"),
      checkOut: null,
      source: "web",
    };
    const closedSeg2 = {
      ...seg2Open,
      checkOut: new Date("2026-10-05T12:45:00.000Z"),
    };

    const record = makeRecord({
      segments: [seg1, seg2Open],
    });
    db.attendanceRecord.findFirst.mockResolvedValue(record);
    db.attendanceSegment.updateMany.mockResolvedValue({ count: 1 });
    db.attendanceSegment.findMany.mockResolvedValue([seg1, closedSeg2]);
    db.attendanceRecord.update.mockResolvedValue({
      ...record,
      checkOut: closedSeg2.checkOut,
      segments: [seg1, closedSeg2],
    });
    db.attendanceRecord.findFirstOrThrow.mockResolvedValue({
      ...record,
      checkOut: closedSeg2.checkOut,
      segments: [seg1, closedSeg2],
    });

    const result = await submitMissedCheckout({
      organizationId: "org-1",
      membershipId: "mem-1",
      actorUserId: "user-1",
      actorName: "Alice",
      attendanceRecordId: "rec-1",
      checkOut: "2026-10-05T12:45:00.000Z",
      reason: "Forgot to check out at 6:15 PM",
    });

    expect(db.attendanceSegment.updateMany).toHaveBeenCalledWith({
      where: { id: "seg-2", attendanceRecordId: "rec-1", checkOut: null },
      data: { checkOut: new Date("2026-10-05T12:45:00.000Z"), organizationId: "org-1" },
    });
    expect(db.attendanceRecord.update).toHaveBeenCalledWith({
      where: { id: "rec-1" },
      data: {
        checkIn: seg1.checkIn,
        checkOut: closedSeg2.checkOut,
      },
    });
    expect(db.attendanceCorrectionHistory.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          source: "missed_checkout",
          reason: "Forgot to check out at 6:15 PM",
          actorUserId: "user-1",
          actorName: "Alice",
          changedFields: ["checkOut"],
        }),
      }),
    );
    expect(writeAuditLog).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        actorUserId: "user-1",
        actorName: "Alice",
        actorType: "USER",
        action: "UPDATE",
        entityType: "attendance_record",
        entityId: "rec-1",
        changedFields: ["checkOut"],
        previousValues: { checkOut: null },
        updatedValues: { checkOut: "2026-10-05T12:45:00.000Z" },
      }),
    );
    expect(db.attendanceRegularizationRequest.create).not.toHaveBeenCalled();
    expect(notifyRegularizationSubmitted).not.toHaveBeenCalled();
    expect(notifyRegularizationDecision).not.toHaveBeenCalled();
    expect(result.record.checkOut?.toISOString()).toBe("2026-10-05T12:45:00.000Z");
  });

  it("allows valid next-day checkout and preserves original workDate", async () => {
    const record = makeRecord({
      workDate: new Date("2026-10-05T00:00:00.000Z"),
      segments: [
        { id: "seg-1", checkIn: new Date("2026-10-05T16:30:00.000Z"), checkOut: null }, // 22:00 IST
      ],
      shiftType: {
        id: "shift-night",
        name: "Night",
        code: "NIGHT",
        startTime: "22:00",
        endTime: "06:00",
      },
    });
    const nextDayOut = new Date("2026-10-06T00:30:00.000Z"); // 06:00 IST on 2026-10-06
    db.attendanceRecord.findFirst.mockResolvedValue(record);
    db.attendanceSegment.updateMany.mockResolvedValue({ count: 1 });
    db.attendanceSegment.findMany.mockResolvedValue([
      { id: "seg-1", checkIn: new Date("2026-10-05T16:30:00.000Z"), checkOut: nextDayOut },
    ]);
    db.attendanceRecord.update.mockResolvedValue({ ...record, checkOut: nextDayOut });
    db.attendanceRecord.findFirstOrThrow.mockResolvedValue({ ...record, checkOut: nextDayOut });

    await submitMissedCheckout({
      organizationId: "org-1",
      membershipId: "mem-1",
      actorUserId: "user-1",
      actorName: "Alice",
      attendanceRecordId: "rec-1",
      checkOut: nextDayOut.toISOString(),
      reason: "Night shift ended at 6 AM",
    });

    expect(recomputeAttendanceRange).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ startDate: "2026-10-05", endDate: "2026-10-05" }),
    );
  });

  it("rejects future checkout, checkout <= check-in, other employee, locked, and concurrent submissions", async () => {
    // Future checkout
    await expect(
      submitMissedCheckout({
        organizationId: "org-1",
        membershipId: "mem-1",
        actorUserId: "user-1",
        actorName: "Alice",
        attendanceRecordId: "rec-1",
        checkOut: "2026-10-06T06:00:00.000Z", // > 05:00Z now
        reason: "Forgot",
      }),
    ).rejects.toThrow("Check-out cannot be in the future.");

    // Other employee
    db.attendanceRecord.findFirst.mockResolvedValueOnce(makeRecord({ membershipId: "mem-other" }));
    await expect(
      submitMissedCheckout({
        organizationId: "org-1",
        membershipId: "mem-1",
        actorUserId: "user-1",
        actorName: "Alice",
        attendanceRecordId: "rec-1",
        checkOut: "2026-10-05T12:00:00.000Z",
        reason: "Forgot",
      }),
    ).rejects.toThrow("You can only submit a missed check-out for your own attendance.");

    // Checkout equal to check-in
    db.attendanceRecord.findFirst.mockResolvedValueOnce(makeRecord());
    await expect(
      submitMissedCheckout({
        organizationId: "org-1",
        membershipId: "mem-1",
        actorUserId: "user-1",
        actorName: "Alice",
        attendanceRecordId: "rec-1",
        checkOut: "2026-10-05T03:30:00.000Z",
        reason: "Forgot",
      }),
    ).rejects.toThrow("Check-out must be after check-in.");

    // Concurrent submission (updateMany returns count 0)
    db.attendanceRecord.findFirst.mockResolvedValueOnce(makeRecord());
    db.attendanceSegment.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(
      submitMissedCheckout({
        organizationId: "org-1",
        membershipId: "mem-1",
        actorUserId: "user-1",
        actorName: "Alice",
        attendanceRecordId: "rec-1",
        checkOut: "2026-10-05T12:00:00.000Z",
        reason: "Forgot",
      }),
    ).rejects.toThrow("This missed check-out has already been submitted.");
  });

  it("succeeds and repairs organizationId when open segment has a mismatched organizationId", async () => {
    const seg1 = {
      id: "seg-1",
      organizationId: "org-1",
      checkIn: new Date("2026-10-05T03:30:00.000Z"),
      checkOut: new Date("2026-10-05T07:00:00.000Z"),
      source: "web",
    };
    const seg2Mismatched = {
      id: "seg-2",
      organizationId: "org-stale",
      checkIn: new Date("2026-10-05T08:00:00.000Z"),
      checkOut: null,
      source: "web",
    };
    const checkOutAt = new Date("2026-10-05T12:30:00.000Z");
    const seg2Repaired = { ...seg2Mismatched, organizationId: "org-1", checkOut: checkOutAt };

    const record = makeRecord({
      organizationId: "org-1",
      segments: [seg1, seg2Mismatched],
    });
    db.attendanceRecord.findFirst.mockResolvedValueOnce(record);
    db.attendanceSegment.updateMany.mockResolvedValueOnce({ count: 1 });
    db.attendanceSegment.findMany.mockResolvedValueOnce([seg1, seg2Repaired]);
    db.attendanceRecord.update.mockResolvedValueOnce({ ...record, checkOut: checkOutAt });
    db.attendanceRecord.findFirstOrThrow.mockResolvedValueOnce({
      ...record,
      checkOut: checkOutAt,
      segments: [seg1, seg2Repaired],
    });

    const result = await submitMissedCheckout({
      organizationId: "org-1",
      membershipId: "mem-1",
      actorUserId: "user-1",
      actorName: "Alice",
      attendanceRecordId: "rec-1",
      checkOut: checkOutAt.toISOString(),
      reason: "Forgot checkout on mismatched segment",
    });

    expect(db.attendanceSegment.updateMany).toHaveBeenCalledWith({
      where: { id: "seg-2", attendanceRecordId: "rec-1", checkOut: null },
      data: { checkOut: checkOutAt, organizationId: "org-1" },
    });
    expect(db.attendanceSegment.findMany).toHaveBeenCalledWith({
      where: { attendanceRecordId: "rec-1" },
      orderBy: { checkIn: "asc" },
    });
    expect(db.attendanceRecord.update).toHaveBeenCalledWith({
      where: { id: "rec-1" },
      data: { checkIn: seg1.checkIn, checkOut: checkOutAt },
    });
    expect(db.attendanceCorrectionHistory.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ source: "missed_checkout", changedFields: ["checkOut"] }),
      }),
    );
    expect(writeAuditLog).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        changedFields: ["checkOut"],
        previousValues: { checkOut: null },
        updatedValues: { checkOut: checkOutAt.toISOString() },
      }),
    );
    expect(db.attendanceRegularizationRequest.create).not.toHaveBeenCalled();
    expect(result.record.checkOut?.toISOString()).toBe(checkOutAt.toISOString());
  });

  it("rejects duplicate submission on an already-closed segment and rejects records with no open segment", async () => {
    const closedRecord = makeRecord({
      checkOut: new Date("2026-10-05T12:00:00.000Z"),
      segments: [
        {
          id: "seg-1",
          checkIn: new Date("2026-10-05T03:30:00.000Z"),
          checkOut: new Date("2026-10-05T12:00:00.000Z"),
          source: "web",
        },
      ],
    });
    db.attendanceRecord.findFirst.mockResolvedValueOnce(closedRecord);

    await expect(
      submitMissedCheckout({
        organizationId: "org-1",
        membershipId: "mem-1",
        actorUserId: "user-1",
        actorName: "Alice",
        attendanceRecordId: "rec-1",
        checkOut: "2026-10-05T12:30:00.000Z",
        reason: "Duplicate attempt",
      }),
    ).rejects.toThrow("This attendance record has no open check-in to close.");
    expect(db.attendanceSegment.updateMany).not.toHaveBeenCalled();
  });

  it("does not allow updating a segment belonging to a different AttendanceRecord", async () => {
    // Parent rec-1 has no open segment of its own, even if another record has an open segment
    const recordWithoutOpen = makeRecord({
      id: "rec-1",
      segments: [],
      checkIn: new Date("2026-10-05T03:30:00.000Z"),
      checkOut: new Date("2026-10-05T12:00:00.000Z"),
    });
    db.attendanceRecord.findFirst.mockResolvedValueOnce(recordWithoutOpen);

    await expect(
      submitMissedCheckout({
        organizationId: "org-1",
        membershipId: "mem-1",
        actorUserId: "user-1",
        actorName: "Alice",
        attendanceRecordId: "rec-1",
        checkOut: "2026-10-05T12:30:00.000Z",
        reason: "Wrong parent",
      }),
    ).rejects.toThrow("This attendance record has no open check-in to close.");
    expect(db.attendanceSegment.updateMany).not.toHaveBeenCalled();
  });

  it("supports GET-to-POST missed-checkout flow when open segment has a mismatched organizationId", async () => {
    const mismatchedOpenSegment = {
      id: "seg-mismatched",
      organizationId: "org-stale",
      checkIn: new Date("2026-10-05T03:30:00.000Z"),
      checkOut: null,
      source: "web",
    };
    const checkOutAt = new Date("2026-10-05T12:30:00.000Z");
    const repairedSegment = {
      ...mismatchedOpenSegment,
      organizationId: "org-1",
      checkOut: checkOutAt,
    };
    const record = makeRecord({
      id: "rec-1",
      organizationId: "org-1",
      membershipId: "mem-1",
      segments: [mismatchedOpenSegment],
    });

    db.attendanceRecord.findMany.mockResolvedValueOnce([record]);
    const getResult = await getOldestMissedCheckout({
      organizationId: "org-1",
      membershipId: "mem-1",
    });

    expect(getResult).not.toBeNull();
    expect(getResult?.record.id).toBe("rec-1");
    expect(getResult?.remainingCount).toBe(1);
    expect(getResult?.openCheckIn.toISOString()).toBe(mismatchedOpenSegment.checkIn.toISOString());

    db.attendanceRecord.findFirst.mockResolvedValueOnce(record);
    db.attendanceSegment.updateMany.mockResolvedValueOnce({ count: 1 });
    db.attendanceSegment.findMany.mockResolvedValueOnce([repairedSegment]);
    db.attendanceRecord.update.mockResolvedValueOnce({ ...record, checkOut: checkOutAt });
    db.attendanceRecord.findFirstOrThrow.mockResolvedValueOnce({
      ...record,
      checkOut: checkOutAt,
      segments: [repairedSegment],
    });

    const postResult = await submitMissedCheckout({
      organizationId: "org-1",
      membershipId: "mem-1",
      actorUserId: "user-1",
      actorName: "Alice",
      attendanceRecordId: getResult!.record.id,
      checkOut: checkOutAt.toISOString(),
      reason: "GET to POST mismatched orgId test",
    });

    expect(db.attendanceSegment.updateMany).toHaveBeenCalledWith({
      where: { id: "seg-mismatched", attendanceRecordId: "rec-1", checkOut: null },
      data: { checkOut: checkOutAt, organizationId: "org-1" },
    });
    expect(db.attendanceSegment.findMany).toHaveBeenCalledWith({
      where: { attendanceRecordId: "rec-1" },
      orderBy: { checkIn: "asc" },
    });
    expect(db.attendanceRecord.update).toHaveBeenCalledWith({
      where: { id: "rec-1" },
      data: { checkIn: mismatchedOpenSegment.checkIn, checkOut: checkOutAt },
    });
    expect(recomputeAttendanceRange).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        organizationId: "org-1",
        membershipId: "mem-1",
        startDate: "2026-10-05",
        endDate: "2026-10-05",
      }),
    );
    expect(db.attendanceCorrectionHistory.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          organizationId: "org-1",
          membershipId: "mem-1",
          attendanceRecordId: "rec-1",
          source: "missed_checkout",
          changedFields: ["checkOut"],
        }),
      }),
    );
    expect(writeAuditLog).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        organizationId: "org-1",
        action: "UPDATE",
        entityType: "attendance_record",
        entityId: "rec-1",
        changedFields: ["checkOut"],
        previousValues: { checkOut: null },
        updatedValues: { checkOut: checkOutAt.toISOString() },
      }),
    );
    expect(db.attendanceRegularizationRequest.create).not.toHaveBeenCalled();
    expect(postResult.record.checkOut?.toISOString()).toBe(checkOutAt.toISOString());
  });

  it("tells the employee's manager about a saved missed check-out", async () => {
    const checkOutAt = new Date("2026-10-05T12:30:00.000Z");
    const closedSeg = {
      id: "seg-1",
      checkIn: new Date("2026-10-05T03:30:00.000Z"),
      checkOut: checkOutAt,
      source: "web",
    };
    const record = makeRecord();
    db.attendanceRecord.findFirst.mockResolvedValueOnce(record);
    db.attendanceSegment.updateMany.mockResolvedValueOnce({ count: 1 });
    db.attendanceSegment.findMany.mockResolvedValueOnce([closedSeg]);
    db.attendanceRecord.update.mockResolvedValueOnce({ ...record, checkOut: checkOutAt });
    db.attendanceRecord.findFirstOrThrow.mockResolvedValueOnce({
      ...record,
      checkOut: checkOutAt,
      segments: [closedSeg],
    });

    await submitMissedCheckout({
      organizationId: "org-1",
      membershipId: "mem-1",
      actorUserId: "user-1",
      actorName: "Alice",
      attendanceRecordId: "rec-1",
      checkOut: checkOutAt.toISOString(),
      reason: "  Device was down  ",
    });

    expect(notifyMissedCheckoutSubmitted).toHaveBeenCalledTimes(1);
    expect(notifyMissedCheckoutSubmitted).toHaveBeenCalledWith({
      organizationId: "org-1",
      membershipId: "mem-1",
      attendanceRecordId: "rec-1",
      workDate: "2026-10-05",
      checkOut: checkOutAt,
      timeZone: "Asia/Kolkata",
      reason: "Device was down",
      actorName: "Alice",
    });
    expect(db.attendanceCorrectionHistory.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ reason: "Device was down" }),
      }),
    );
  });

  it("saves a missed check-out without a reason and still tells the manager", async () => {
    const checkOutAt = new Date("2026-10-05T12:30:00.000Z");
    const closedSeg = {
      id: "seg-1",
      checkIn: new Date("2026-10-05T03:30:00.000Z"),
      checkOut: checkOutAt,
      source: "web",
    };
    const record = makeRecord();
    db.attendanceRecord.findFirst.mockResolvedValueOnce(record);
    db.attendanceSegment.updateMany.mockResolvedValueOnce({ count: 1 });
    db.attendanceSegment.findMany.mockResolvedValueOnce([closedSeg]);
    db.attendanceRecord.update.mockResolvedValueOnce({ ...record, checkOut: checkOutAt });
    db.attendanceRecord.findFirstOrThrow.mockResolvedValueOnce({
      ...record,
      checkOut: checkOutAt,
      segments: [closedSeg],
    });

    await submitMissedCheckout({
      organizationId: "org-1",
      membershipId: "mem-1",
      actorUserId: "user-1",
      actorName: "Alice",
      attendanceRecordId: "rec-1",
      checkOut: checkOutAt.toISOString(),
      reason: "   ",
    });

    expect(db.attendanceSegment.updateMany).toHaveBeenCalled();
    expect(notifyMissedCheckoutSubmitted).toHaveBeenCalledWith(
      expect.objectContaining({ reason: null }),
    );
  });

  it("enforces shift-based checkout date for same-day, overnight, and unassigned shifts", async () => {
    const setupSuccessMocks = (record: ReturnType<typeof makeRecord>, checkOutAt: Date) => {
      const closedSeg = {
        id: "seg-1",
        checkIn: record.segments[0]!.checkIn,
        checkOut: checkOutAt,
        source: "web",
      };
      db.attendanceRecord.findFirst.mockResolvedValueOnce(record);
      db.attendanceSegment.updateMany.mockResolvedValueOnce({ count: 1 });
      db.attendanceSegment.findMany.mockResolvedValueOnce([closedSeg]);
      db.attendanceRecord.update.mockResolvedValueOnce({ ...record, checkOut: checkOutAt });
      db.attendanceRecord.findFirstOrThrow.mockResolvedValueOnce({
        ...record,
        checkOut: checkOutAt,
        segments: [closedSeg],
      });
    };

    // Same-day shifts: 09:00-18:00, 10:00-19:00, 14:00-23:59 accept workDate and reject next day
    for (const shift of [
      { id: "s1", name: "Morning", code: "MORN", startTime: "09:00", endTime: "18:00" },
      { id: "s2", name: "Day", code: "DAY", startTime: "10:00", endTime: "19:00" },
      { id: "s3", name: "Late", code: "LATE", startTime: "14:00", endTime: "23:59" },
    ]) {
      const validOut = new Date("2026-10-05T13:30:00.000Z"); // 19:00 IST on 2026-10-05
      const record = makeRecord({ shiftType: shift });
      setupSuccessMocks(record, validOut);
      await expect(
        submitMissedCheckout({
          organizationId: "org-1",
          membershipId: "mem-1",
          actorUserId: "user-1",
          actorName: "Alice",
          attendanceRecordId: "rec-1",
          checkOut: validOut.toISOString(),
          reason: "Forgot to check out",
        }),
      ).resolves.toBeTruthy();

      db.attendanceRecord.findFirst.mockResolvedValueOnce(makeRecord({ shiftType: shift }));
      await expect(
        submitMissedCheckout({
          organizationId: "org-1",
          membershipId: "mem-1",
          actorUserId: "user-1",
          actorName: "Alice",
          attendanceRecordId: "rec-1",
          checkOut: "2026-10-05T19:00:00.000Z", // 00:30 IST on 2026-10-06 (next local day)
          reason: "Forgot to check out",
        }),
      ).rejects.toThrow("Check-out must be on the original work date.");
    }

    // Overnight shifts: 21:00-06:00 and 22:00-07:00 accept next day and reject workDate
    for (const shift of [
      { id: "n1", name: "Night 1", code: "N1", startTime: "21:00", endTime: "06:00" },
      { id: "n2", name: "Night 2", code: "N2", startTime: "22:00", endTime: "07:00" },
    ]) {
      const nextDayOut = new Date("2026-10-06T00:30:00.000Z"); // 06:00 IST on 2026-10-06
      const nightRecord = makeRecord({
        shiftType: shift,
        segments: [
          {
            id: "seg-1",
            checkIn: new Date("2026-10-05T15:30:00.000Z"), // 21:00 IST on 2026-10-05
            checkOut: null,
            source: "web",
          },
        ],
      });
      setupSuccessMocks(nightRecord, nextDayOut);
      await expect(
        submitMissedCheckout({
          organizationId: "org-1",
          membershipId: "mem-1",
          actorUserId: "user-1",
          actorName: "Alice",
          attendanceRecordId: "rec-1",
          checkOut: nextDayOut.toISOString(),
          reason: "Forgot to check out",
        }),
      ).resolves.toBeTruthy();

      db.attendanceRecord.findFirst.mockResolvedValueOnce(nightRecord);
      await expect(
        submitMissedCheckout({
          organizationId: "org-1",
          membershipId: "mem-1",
          actorUserId: "user-1",
          actorName: "Alice",
          attendanceRecordId: "rec-1",
          checkOut: "2026-10-05T18:00:00.000Z", // 23:30 IST on 2026-10-05 (same local day)
          reason: "Forgot to check out",
        }),
      ).rejects.toThrow(
        "Check-out must be on the following calendar day for your overnight shift.",
      );
    }

    // No assigned shift: defaults to original workDate and rejects next day
    const noShiftRecord = makeRecord({ shiftType: null, shiftTypeId: null });
    setupSuccessMocks(noShiftRecord, new Date("2026-10-05T12:30:00.000Z"));
    await expect(
      submitMissedCheckout({
        organizationId: "org-1",
        membershipId: "mem-1",
        actorUserId: "user-1",
        actorName: "Alice",
        attendanceRecordId: "rec-1",
        checkOut: "2026-10-05T12:30:00.000Z",
        reason: "Forgot to check out",
      }),
    ).resolves.toBeTruthy();

    db.attendanceRecord.findFirst.mockResolvedValueOnce(noShiftRecord);
    await expect(
      submitMissedCheckout({
        organizationId: "org-1",
        membershipId: "mem-1",
        actorUserId: "user-1",
        actorName: "Alice",
        attendanceRecordId: "rec-1",
        checkOut: "2026-10-05T19:00:00.000Z", // 00:30 IST on 2026-10-06
        reason: "Forgot to check out",
      }),
    ).rejects.toThrow("Check-out must be on the original work date.");
  });
});
