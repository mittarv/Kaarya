import { beforeEach, describe, expect, it, vi } from "vitest";

const { assertPayrollUnlockedForDatesMock } = vi.hoisted(() => ({
  assertPayrollUnlockedForDatesMock: vi.fn(),
}));

vi.mock("../../lib/prisma.js", () => {
  const prismaMock = {
    membership: { findFirst: vi.fn() },
    employeeType: { findFirst: vi.fn() },
    leaveAllowanceOverride: { findMany: vi.fn() },
    leaveType: { findFirst: vi.fn() },
    leaveBalanceLedger: { findMany: vi.fn(), createMany: vi.fn() },
    leaveRequest: {
      findFirst: vi.fn(),
      findMany: vi.fn(),
      updateMany: vi.fn(),
      findFirstOrThrow: vi.fn(),
    },
    holiday: { findMany: vi.fn() },
    organizationHolidayCalendar: { findMany: vi.fn() },
    organization: { findUnique: vi.fn() },
    attendanceSettings: { findUnique: vi.fn() },
    shiftAssignment: { findFirst: vi.fn() },
    shiftType: { findFirst: vi.fn() },
    employeeProfile: { findUnique: vi.fn() },
    $transaction: vi.fn(),
  };
  return {
    Prisma: { PrismaClientKnownRequestError: class extends Error {} },
    prisma: prismaMock,
  };
});

vi.mock("../../lib/audit.js", () => ({ writeAuditLog: vi.fn() }));
vi.mock("../../lib/payroll-lock.js", () => ({
  assertPayrollUnlockedForDates: assertPayrollUnlockedForDatesMock,
  checkLeaveRequestSubmission: vi.fn().mockResolvedValue(false),
}));
vi.mock("../notifications/events/leave.js", () => ({
  notifyLeaveBalanceAdjusted: vi.fn(),
  notifyLeaveCancelled: vi.fn(),
  notifyLeaveDecision: vi.fn(),
  notifyLeaveRecorded: vi.fn(),
  notifyLeaveSubmitted: vi.fn(),
}));

import { HttpError } from "../../lib/http.js";
import { prisma } from "../../lib/prisma.js";
import { LEAVE_MESSAGES } from "./leave.constants.js";
import { updateRequest } from "./leave.service.js";

const db = vi.mocked(prisma, { deep: true });

const leaveType = {
  id: "lt-bereavement",
  organizationId: "org-1",
  name: "Bereavement Leave",
  code: "BL",
  status: "active",
  paid: true,
  annualAllowance: 5,
  compOff: false,
  carryForward: false,
  maxCarryForward: null,
  negativeBalanceAllowed: false,
  halfDayAllowed: false,
  minNoticeDays: 0,
};

const existingPending = {
  id: "req-1",
  organizationId: "org-1",
  membershipId: "m-emp",
  leaveTypeId: "lt-bereavement",
  startDate: new Date("2026-12-07T00:00:00.000Z"),
  endDate: new Date("2026-12-08T00:00:00.000Z"),
  startHalfDay: null,
  endHalfDay: null,
  dayCount: "2.00",
  status: "pending",
  reason: "Initial reason",
  leaveType,
};

describe("updateRequest (Admin pending leave request editing)", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    db.leaveRequest.findFirst.mockResolvedValue(existingPending as never);
    db.leaveType.findFirst.mockResolvedValue(leaveType as never);
    db.leaveRequest.findMany.mockResolvedValue([] as never);
    db.membership.findFirst.mockResolvedValue({
      id: "m-emp",
      employmentStatus: "active",
      joinedOn: new Date("2024-01-01T00:00:00.000Z"),
      lastWorkingDay: null,
      designationId: "des-1",
      employmentType: "Full-time",
      organization: { timezone: "Asia/Kolkata" },
    } as never);
    db.employeeType.findFirst.mockResolvedValue({ id: "et-1" } as never);
    db.leaveAllowanceOverride.findMany.mockResolvedValue([
      { leaveTypeId: "lt-bereavement", scopeKind: "job-title", days: 2 },
    ] as never);
    db.leaveBalanceLedger.findMany.mockResolvedValue([] as never);
    db.leaveBalanceLedger.createMany.mockResolvedValue({ count: 1 } as never);
    db.holiday.findMany.mockResolvedValue([] as never);
    db.organizationHolidayCalendar.findMany.mockResolvedValue([] as never);
    db.organization.findUnique.mockResolvedValue({
      timezone: "Asia/Kolkata",
      leaveYearStartMonth: 1,
    } as never);
    db.attendanceSettings.findUnique.mockResolvedValue(null as never);
    db.shiftAssignment.findFirst.mockResolvedValue(null as never);
    db.shiftType.findFirst.mockResolvedValue(null as never);
    assertPayrollUnlockedForDatesMock.mockResolvedValue(undefined);

    db.$transaction.mockImplementation(async (fn: (tx: typeof db) => Promise<unknown>) => fn(db));
    db.leaveRequest.updateMany.mockResolvedValue({ count: 1 } as never);
    db.leaveRequest.findFirstOrThrow.mockResolvedValue({
      ...existingPending,
      reason: "Updated reason",
    } as never);
  });

  it("allows editing only Reason/Remark without self-overlap or balance double-counting", async () => {
    const result = await updateRequest({
      organizationId: "org-1",
      requestId: "req-1",
      actorMembershipId: "m-admin",
      actorUserId: "u-admin",
      actorName: "Admin",
      startDate: "2026-12-07",
      endDate: "2026-12-08",
      reason: "Updated reason",
    });

    expect(result.reason).toBe("Updated reason");

    // Both overlap checks (direct + previewRequest) must exclude the current request ID.
    for (const call of db.leaveRequest.findMany.mock.calls) {
      const where = call[0]?.where as { id?: { not?: string }; status?: unknown };
      if (where?.status) {
        // assertNoOverlap or loadPending
        expect(where.id).toEqual({ not: "req-1" });
      }
    }

    // Changing only reason/remark must not trigger payroll lock check.
    expect(assertPayrollUnlockedForDatesMock).not.toHaveBeenCalled();
  });

  it("allows changing only dates without changing Reason/Remark", async () => {
    db.leaveRequest.findFirstOrThrow.mockResolvedValue({
      ...existingPending,
      startDate: new Date("2026-12-10T00:00:00.000Z"),
      endDate: new Date("2026-12-11T00:00:00.000Z"),
    } as never);

    const result = await updateRequest({
      organizationId: "org-1",
      requestId: "req-1",
      actorMembershipId: "m-admin",
      actorUserId: "u-admin",
      actorName: "Admin",
      startDate: "2026-12-10",
      endDate: "2026-12-11",
    });

    expect(result.reason).toBe("Initial reason");
    expect(db.leaveRequest.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          reason: "Initial reason",
          dayCount: "2.00",
        }),
      }),
    );
  });

  it("allows changing only start date or only end date", async () => {
    // Existing request is 2026-12-07..2026-12-08 (2 days, allowance = 2 days).
    // Shortening to 2026-12-08..2026-12-08 (changing only startDate) -> 1 day.
    db.leaveRequest.findFirstOrThrow.mockResolvedValueOnce({
      ...existingPending,
      startDate: new Date("2026-12-08T00:00:00.000Z"),
      dayCount: "1.00",
    } as never);
    const startOnly = await updateRequest({
      organizationId: "org-1",
      requestId: "req-1",
      actorMembershipId: "m-admin",
      actorUserId: "u-admin",
      actorName: "Admin",
      startDate: "2026-12-08",
    });
    expect(startOnly.dayCount).toBe("1.00");

    // Changing only endDate to 2026-12-07 -> 1 day.
    db.leaveRequest.findFirstOrThrow.mockResolvedValueOnce({
      ...existingPending,
      endDate: new Date("2026-12-07T00:00:00.000Z"),
      dayCount: "1.00",
    } as never);
    const endOnly = await updateRequest({
      organizationId: "org-1",
      requestId: "req-1",
      actorMembershipId: "m-admin",
      actorUserId: "u-admin",
      actorName: "Admin",
      endDate: "2026-12-07",
    });
    expect(endOnly.dayCount).toBe("1.00");
  });

  it("rejects insufficient leave balance when extending duration beyond available balance", async () => {
    // Employee has 2 days allowance; extending 2026-12-07..2026-12-09 = 3 days should fail.
    await expect(
      updateRequest({
        organizationId: "org-1",
        requestId: "req-1",
        actorMembershipId: "m-admin",
        actorUserId: "u-admin",
        actorName: "Admin",
        startDate: "2026-12-07",
        endDate: "2026-12-09",
      }),
    ).rejects.toThrow(LEAVE_MESSAGES.insufficientBalance);
  });

  it("checks payroll lock for both new and original dates when dates change", async () => {
    db.leaveRequest.findFirstOrThrow.mockResolvedValue({
      ...existingPending,
      startDate: new Date("2026-12-09T00:00:00.000Z"),
      endDate: new Date("2026-12-10T00:00:00.000Z"),
    } as never);

    await updateRequest({
      organizationId: "org-1",
      requestId: "req-1",
      actorMembershipId: "m-admin",
      actorUserId: "u-admin",
      actorName: "Admin",
      startDate: "2026-12-09",
      endDate: "2026-12-10",
      reason: "Moved dates",
    });

    expect(assertPayrollUnlockedForDatesMock).toHaveBeenCalledTimes(2);
    expect(assertPayrollUnlockedForDatesMock).toHaveBeenNthCalledWith(
      1,
      expect.anything(),
      "org-1",
      "2026-12-09",
      "2026-12-10",
      expect.objectContaining({ feature: "leave" }),
    );
    expect(assertPayrollUnlockedForDatesMock).toHaveBeenNthCalledWith(
      2,
      expect.anything(),
      "org-1",
      "2026-12-07",
      "2026-12-08",
      expect.objectContaining({ feature: "leave" }),
    );
  });

  it("blocks date changes when payroll is locked", async () => {
    assertPayrollUnlockedForDatesMock.mockRejectedValueOnce(
      new HttpError(409, "Payroll is locked for this period."),
    );

    await expect(
      updateRequest({
        organizationId: "org-1",
        requestId: "req-1",
        actorMembershipId: "m-admin",
        actorUserId: "u-admin",
        actorName: "Admin",
        startDate: "2026-12-09",
        endDate: "2026-12-10",
      }),
    ).rejects.toThrow("Payroll is locked for this period.");

    expect(db.leaveRequest.updateMany).not.toHaveBeenCalled();
  });

  it("still blocks genuine overlap with another request", async () => {
    db.leaveRequest.findMany.mockResolvedValueOnce([
      {
        id: "req-other",
        startDate: new Date("2026-12-07T00:00:00.000Z"),
        endDate: new Date("2026-12-08T00:00:00.000Z"),
        startHalfDay: null,
        endHalfDay: null,
      },
    ] as never);

    await expect(
      updateRequest({
        organizationId: "org-1",
        requestId: "req-1",
        actorMembershipId: "m-admin",
        actorUserId: "u-admin",
        actorName: "Admin",
        startDate: "2026-12-07",
        endDate: "2026-12-08",
      }),
    ).rejects.toThrow("This leave overlaps an existing request.");
  });

  it("rejects non-pending requests and concurrent status changes", async () => {
    db.leaveRequest.findFirst.mockResolvedValueOnce({
      ...existingPending,
      status: "approved",
    } as never);

    await expect(
      updateRequest({
        organizationId: "org-1",
        requestId: "req-1",
        actorMembershipId: "m-admin",
        actorUserId: "u-admin",
        actorName: "Admin",
        reason: "Edited",
      }),
    ).rejects.toThrow("Only pending leave requests can be edited.");

    // Concurrent status change between initial read and transaction write
    db.leaveRequest.findFirst.mockResolvedValueOnce(existingPending as never);
    db.leaveRequest.updateMany.mockResolvedValueOnce({ count: 0 } as never);

    await expect(
      updateRequest({
        organizationId: "org-1",
        requestId: "req-1",
        actorMembershipId: "m-admin",
        actorUserId: "u-admin",
        actorName: "Admin",
        reason: "Edited",
      }),
    ).rejects.toThrow("Only pending leave requests can be edited.");
  });

  it("rejects unassigned leave types", async () => {
    db.leaveAllowanceOverride.findMany.mockResolvedValue([] as never);

    await expect(
      updateRequest({
        organizationId: "org-1",
        requestId: "req-1",
        actorMembershipId: "m-admin",
        actorUserId: "u-admin",
        actorName: "Admin",
        reason: "Edited",
      }),
    ).rejects.toThrow("This leave type is not assigned to this employee.");
  });

  it("rejects end date before start date", async () => {
    await expect(
      updateRequest({
        organizationId: "org-1",
        requestId: "req-1",
        actorMembershipId: "m-admin",
        actorUserId: "u-admin",
        actorName: "Admin",
        startDate: "2026-12-10",
        endDate: "2026-12-08",
      }),
    ).rejects.toThrow(LEAVE_MESSAGES.endBeforeStart);
  });
});
