import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../lib/prisma.js", () => ({
  Prisma: { PrismaClientKnownRequestError: class extends Error {} },
  prisma: {
    leaveSettings: { findUnique: vi.fn(), upsert: vi.fn() },
    membership: { findFirst: vi.fn(), findUnique: vi.fn() },
    employeeType: { findFirst: vi.fn() },
    leaveAllowanceOverride: { findMany: vi.fn() },
    leaveType: { findFirst: vi.fn() },
    leaveBalanceLedger: { findMany: vi.fn(), createMany: vi.fn(), create: vi.fn() },
    leaveRequest: {
      findMany: vi.fn(),
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      create: vi.fn(),
      updateMany: vi.fn(),
      findFirstOrThrow: vi.fn(),
    },
    payrollPeriodLocks: { findFirst: vi.fn() },
    organizationHolidayCalendar: { findMany: vi.fn() },
    shiftType: { findMany: vi.fn(), findFirst: vi.fn() },
    compOffCredit: { findMany: vi.fn().mockResolvedValue([]) },
    organization: { findFirst: vi.fn().mockResolvedValue({ timezone: "Asia/Kolkata" }) },
    attendanceRecord: { findMany: vi.fn().mockResolvedValue([]), update: vi.fn(), create: vi.fn() },
    attendanceSegment: { findMany: vi.fn().mockResolvedValue([]) },
    $transaction: vi.fn((fn: (tx: unknown) => unknown) => fn(prisma)),
  },
}));
vi.mock("../../lib/audit.js", () => ({ writeAuditLog: vi.fn() }));
vi.mock("../../lib/payroll-lock.js", () => ({
  assertPayrollUnlockedForDates: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../attendance/attendance-day-engine.js", () => ({
  recomputeAttendanceRange: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../attendance/attendance-record.service.js", () => ({
  recomputeAttendanceForLeave: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../notifications/events/leave.js", () => ({
  notifyLeaveAutoApproved: vi.fn(),
  notifyLeaveBalanceAdjusted: vi.fn(),
  notifyLeaveCancelled: vi.fn(),
  notifyLeaveDecision: vi.fn(),
  notifyLeaveRecorded: vi.fn(),
  notifyLeaveSubmitted: vi.fn(),
}));

import { prisma } from "../../lib/prisma.js";
import { recomputeAttendanceRange } from "../attendance/attendance-day-engine.js";
import { notifyLeaveAutoApproved, notifyLeaveSubmitted } from "../notifications/events/leave.js";
import { createRequest, getLeaveSettings, updateLeaveSettings } from "./leave.service.js";
import { serializeLeaveSettings } from "./serialize-leave.js";

const db = vi.mocked(prisma, { deep: true });

describe("serializeLeaveSettings", () => {
  it("serializes autoApproval boolean correctly", () => {
    expect(serializeLeaveSettings({ autoApproval: true })).toEqual({ autoApproval: true });
    expect(serializeLeaveSettings({ autoApproval: false })).toEqual({ autoApproval: false });
    expect(serializeLeaveSettings({})).toEqual({ autoApproval: false });
  });
});

describe("getLeaveSettings and updateLeaveSettings", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns default autoApproval=true if no settings exist", async () => {
    db.leaveSettings.findUnique.mockResolvedValue(null as never);
    const settings = await getLeaveSettings("org-1");
    expect(settings).toEqual({ autoApproval: true });
    expect(db.leaveSettings.findUnique).toHaveBeenCalledWith({ where: { entityId: "org-1" } });
  });

  it("returns stored autoApproval setting", async () => {
    db.leaveSettings.findUnique.mockResolvedValue({
      entityId: "org-1",
      autoApproval: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    } as never);
    const settings = await getLeaveSettings("org-1");
    expect(settings).toEqual({ autoApproval: true });
  });

  it("upserts leave settings and returns updated value", async () => {
    db.leaveSettings.upsert.mockResolvedValue({
      entityId: "org-1",
      autoApproval: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    } as never);

    const result = await updateLeaveSettings({
      organizationId: "org-1",
      autoApproval: true,
      actorUserId: "user-1",
      actorName: "Admin",
    });

    expect(result).toEqual({ autoApproval: true });
    expect(db.leaveSettings.upsert).toHaveBeenCalledWith({
      where: { entityId: "org-1" },
      create: { entityId: "org-1", autoApproval: true },
      update: { autoApproval: true },
    });
  });
});

describe("leave auto-approval in createRequest", () => {
  const member = {
    id: "m1",
    employmentStatus: "active",
    joinedOn: new Date("2024-01-01T00:00:00.000Z"),
    lastWorkingDay: null,
    employmentType: "Full-time",
    organization: { timezone: "Asia/Kolkata" },
  };

  const casualLeave = {
    id: "leave-casual",
    name: "Casual Leave",
    code: "CL",
    status: "active",
    annualAllowance: 12,
    compOff: false,
    carryForward: false,
    maxCarryForward: null,
    negativeBalanceAllowed: false,
    halfDayAllowed: true,
    minNoticeDays: 0,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    db.membership.findFirst.mockResolvedValue(member as never);
    db.membership.findUnique.mockResolvedValue(member as never);
    db.employeeType.findFirst.mockResolvedValue({ id: "type-full-time" } as never);
    db.leaveAllowanceOverride.findMany.mockResolvedValue([
      { leaveTypeId: "leave-casual", scopeKind: "employee-type", days: 12 },
    ] as never);
    db.leaveType.findFirst.mockResolvedValue(casualLeave as never);
    db.leaveBalanceLedger.findMany.mockResolvedValue([]);
    db.leaveRequest.findMany.mockResolvedValue([]);
    db.organizationHolidayCalendar.findMany.mockResolvedValue([]);
    db.shiftType.findMany.mockResolvedValue([]);
    db.shiftType.findFirst.mockResolvedValue(null as never);
  });

  it("rejects an unassigned paid type even with the internal unpaid flag", async () => {
    db.leaveAllowanceOverride.findMany.mockResolvedValue([]);

    await expect(
      createRequest({
        organizationId: "org-1",
        actorMembershipId: "m1",
        actorUserId: "u1",
        actorName: "Test User",
        membershipId: "m1",
        leaveTypeId: "leave-casual",
        startDate: "2026-11-10",
        endDate: "2026-11-10",
        startHalfDay: null,
        endHalfDay: null,
        dayCount: "1.00",
        reason: "Family event",
        allowPastDates: true,
        allowUnassignedUnpaid: true,
      }),
    ).rejects.toMatchObject({
      status: 409,
      message: "This leave type is not assigned to this employee.",
    });
    expect(db.leaveRequest.create).not.toHaveBeenCalled();
  });

  it("submits request as pending when autoApproval is false", async () => {
    db.leaveSettings.findUnique.mockResolvedValue({ autoApproval: false } as never);
    db.leaveRequest.create.mockResolvedValue({
      id: "req-1",
      organizationId: "org-1",
      membershipId: "m1",
      leaveTypeId: "leave-casual",
      startDate: new Date("2026-11-10"),
      endDate: new Date("2026-11-10"),
      dayCount: "1.00",
      status: "pending",
      balanceAtSubmit: "12.00",
      createdAt: new Date(),
      updatedAt: new Date(),
    } as never);

    const row = await createRequest({
      organizationId: "org-1",
      actorMembershipId: "m1",
      actorUserId: "u1",
      actorName: "Test User",
      membershipId: "m1",
      leaveTypeId: "leave-casual",
      startDate: "2026-11-10",
      endDate: "2026-11-10",
      startHalfDay: null,
      endHalfDay: null,
      dayCount: "1.00",
      reason: "Family event",
      allowPastDates: true,
    });

    expect(row.status).toBe("pending");
    expect(notifyLeaveSubmitted).toHaveBeenCalled();
    expect(notifyLeaveAutoApproved).not.toHaveBeenCalled();
  });

  it("auto-approves request when autoApproval is true", async () => {
    db.leaveSettings.findUnique.mockResolvedValue({ autoApproval: true } as never);
    const pendingRow = {
      id: "req-2",
      organizationId: "org-1",
      membershipId: "m1",
      leaveTypeId: "leave-casual",
      startDate: new Date("2026-11-10"),
      endDate: new Date("2026-11-10"),
      dayCount: "1.00",
      status: "pending",
      balanceAtSubmit: "12.00",
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    db.leaveRequest.create.mockResolvedValue(pendingRow as never);
    db.leaveRequest.findFirst.mockResolvedValue(pendingRow as never);
    db.leaveRequest.updateMany.mockResolvedValue({ count: 1 } as never);
    db.leaveBalanceLedger.create.mockResolvedValue({ id: "ledger-1" } as never);

    const approvedRow = {
      ...pendingRow,
      status: "approved",
      decisionNote: "Auto-approved",
    };
    db.leaveRequest.findFirstOrThrow.mockResolvedValue(approvedRow as never);

    const row = await createRequest({
      organizationId: "org-1",
      actorMembershipId: "m1",
      actorUserId: "u1",
      actorName: "Test User",
      membershipId: "m1",
      leaveTypeId: "leave-casual",
      startDate: "2026-11-10",
      endDate: "2026-11-10",
      startHalfDay: null,
      endHalfDay: null,
      dayCount: "1.00",
      reason: "Vacation",
      allowPastDates: true,
    });

    expect(row.status).toBe("approved");
    expect(notifyLeaveAutoApproved).toHaveBeenCalled();
    expect(notifyLeaveSubmitted).not.toHaveBeenCalled();
  });

  it("auto-approves request by default when no leaveSettings row exists (null)", async () => {
    db.leaveSettings.findUnique.mockResolvedValue(null as never);
    const pendingRow = {
      id: "req-no-row",
      organizationId: "org-1",
      membershipId: "m1",
      leaveTypeId: "leave-casual",
      startDate: new Date("2026-11-10"),
      endDate: new Date("2026-11-10"),
      dayCount: "1.00",
      status: "pending",
      balanceAtSubmit: "12.00",
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    db.leaveRequest.create.mockResolvedValue(pendingRow as never);
    db.leaveRequest.findFirst.mockResolvedValue(pendingRow as never);
    db.leaveRequest.updateMany.mockResolvedValue({ count: 1 } as never);
    db.leaveBalanceLedger.create.mockResolvedValue({ id: "ledger-1" } as never);

    const approvedRow = {
      ...pendingRow,
      status: "approved",
      decisionNote: "Auto-approved",
    };
    db.leaveRequest.findFirstOrThrow.mockResolvedValue(approvedRow as never);

    const row = await createRequest({
      organizationId: "org-1",
      actorMembershipId: "m1",
      actorUserId: "u1",
      actorName: "Test User",
      membershipId: "m1",
      leaveTypeId: "leave-casual",
      startDate: "2026-11-10",
      endDate: "2026-11-10",
      startHalfDay: null,
      endHalfDay: null,
      dayCount: "1.00",
      reason: "Vacation",
      allowPastDates: true,
    });

    expect(row.status).toBe("approved");
    expect(notifyLeaveAutoApproved).toHaveBeenCalled();
    expect(notifyLeaveSubmitted).not.toHaveBeenCalled();
  });

  it("returns approved request if post-processing throws after approval was committed", async () => {
    db.leaveSettings.findUnique.mockResolvedValue({ autoApproval: true } as never);
    const pendingRow = {
      id: "req-err-post",
      organizationId: "org-1",
      membershipId: "m1",
      leaveTypeId: "leave-casual",
      startDate: new Date("2026-11-10"),
      endDate: new Date("2026-11-10"),
      dayCount: "1.00",
      status: "pending",
      balanceAtSubmit: "12.00",
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    db.leaveRequest.create.mockResolvedValue(pendingRow as never);
    db.leaveRequest.findFirst.mockResolvedValue(pendingRow as never);
    db.leaveRequest.updateMany.mockResolvedValue({ count: 1 } as never);
    db.leaveBalanceLedger.create.mockResolvedValue({ id: "ledger-1" } as never);

    const approvedRow = {
      ...pendingRow,
      status: "approved",
      decisionNote: "Auto-approved",
    };
    db.leaveRequest.findFirstOrThrow.mockResolvedValue(approvedRow as never);

    // Mock recomputeAttendanceRange to throw
    vi.mocked(recomputeAttendanceRange).mockRejectedValueOnce(new Error("Attendance service down"));

    // When approveRequest throws after the transaction commits,
    // prisma.leaveRequest.findUnique finds the committed approved request
    db.leaveRequest.findUnique.mockResolvedValue(approvedRow as never);

    const row = await createRequest({
      organizationId: "org-1",
      actorMembershipId: "m1",
      actorUserId: "u1",
      actorName: "Test User",
      membershipId: "m1",
      leaveTypeId: "leave-casual",
      startDate: "2026-11-10",
      endDate: "2026-11-10",
      startHalfDay: null,
      endHalfDay: null,
      dayCount: "1.00",
      reason: "Vacation",
      allowPastDates: true,
    });

    expect(row.status).toBe("approved");
    expect(notifyLeaveAutoApproved).toHaveBeenCalled();
  });
});
