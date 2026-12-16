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
      update: vi.fn(),
      updateMany: vi.fn(),
      findFirstOrThrow: vi.fn(),
    },
    payrollPeriodLocks: { findFirst: vi.fn() },
    organizationHolidayCalendar: { findMany: vi.fn() },
    shiftType: { findMany: vi.fn(), findFirst: vi.fn() },
    compOffCredit: { findMany: vi.fn().mockResolvedValue([]) },
    compOffUsage: {
      findMany: vi.fn().mockResolvedValue([]),
      deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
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
vi.mock("../employees/request-index.js", () => ({
  withRequestIndex: (_source: string, fn: unknown) => fn,
}));

import { prisma } from "../../lib/prisma.js";
import { writeAuditLog } from "../../lib/audit.js";
import { assertPayrollUnlockedForDates } from "../../lib/payroll-lock.js";
import { recomputeAttendanceRange } from "../attendance/attendance-day-engine.js";
import {
  notifyLeaveAutoApproved,
  notifyLeaveDecision,
  notifyLeaveSubmitted,
} from "../notifications/events/leave.js";
import {
  approveRequest,
  cancelRequest,
  createRequest,
  getLeaveSettings,
  rejectRequest,
  updateLeaveSettings,
} from "./leave.service.js";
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

  it("auto-approves own request via forceAutoApproveSelf even when autoApproval setting is false", async () => {
    db.leaveSettings.findUnique.mockResolvedValue({ autoApproval: false } as never);
    const pendingRow = {
      id: "req-sa",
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
    db.leaveRequest.findFirstOrThrow.mockResolvedValue({
      ...pendingRow,
      status: "approved",
      decisionNote: "Auto-approved",
    } as never);

    const row = await createRequest({
      organizationId: "org-1",
      actorMembershipId: "m1",
      actorUserId: "u1",
      actorName: "SuperAdmin",
      membershipId: "m1",
      leaveTypeId: "leave-casual",
      startDate: "2026-11-10",
      endDate: "2026-11-10",
      startHalfDay: null,
      endHalfDay: null,
      dayCount: "1.00",
      reason: "Personal",
      allowPastDates: true,
      forceAutoApproveSelf: true,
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

describe("cancelRequest start-date and timezone eligibility", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useRealTimers();
    db.leaveSettings.findUnique.mockResolvedValue({ autoApproval: false } as never);
    db.organization.findFirst.mockResolvedValue({ timezone: "Asia/Kolkata" } as never);
  });

  const makeLeave = (start: string, end: string, status = "approved") => ({
    id: "leave-1",
    organizationId: "org-1",
    membershipId: "m1",
    leaveTypeId: "leave-casual",
    startDate: new Date(`${start}T00:00:00.000Z`),
    endDate: new Date(`${end}T00:00:00.000Z`),
    dayCount: "1.00",
    status,
    leaveType: { id: "leave-casual", name: "Casual" },
    membership: {
      id: "m1",
      user: { firstName: "Ada", lastName: "Lovelace", email: "ada@test.com" },
    },
  });

  it("allows an employee to withdraw approved leave one day before startDate", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-03T10:00:00.000Z"));

    const existing = makeLeave("2026-12-04", "2026-12-06", "approved");
    db.leaveRequest.findFirst.mockResolvedValue(existing as never);
    db.leaveRequest.update.mockResolvedValue({ ...existing, status: "cancelled" } as never);

    const updated = await cancelRequest({
      organizationId: "org-1",
      requestId: "leave-1",
      actorMembershipId: "m1",
      actorUserId: "u1",
      actorName: "Ada Lovelace",
      allowCancelStarted: false,
    });

    expect(updated.status).toBe("cancelled");
    expect(db.leaveBalanceLedger.create).toHaveBeenCalled();
    vi.useRealTimers();
  });

  it("rejects employee withdrawal with 409 on the startDate and during multi-day leave", async () => {
    vi.useFakeTimers();
    for (const isoNow of ["2026-12-04T06:00:00.000Z", "2026-12-05T06:00:00.000Z"]) {
      vi.setSystemTime(new Date(isoNow));
      db.leaveRequest.findFirst.mockResolvedValue(makeLeave("2026-12-04", "2026-12-06") as never);

      await expect(
        cancelRequest({
          organizationId: "org-1",
          requestId: "leave-1",
          actorMembershipId: "m1",
          actorUserId: "u1",
          actorName: "Ada Lovelace",
          allowCancelStarted: false,
        }),
      ).rejects.toMatchObject({ status: 409 });
    }
    vi.useRealTimers();
  });

  it("uses the organization timezone at midnight boundaries (IST vs UTC)", async () => {
    vi.useFakeTimers();
    // 2026-12-03 19:00:00Z is already 2026-12-04 00:30:00 in Asia/Kolkata
    vi.setSystemTime(new Date("2026-12-03T19:00:00.000Z"));
    db.leaveRequest.findFirst.mockResolvedValue(makeLeave("2026-12-04", "2026-12-04") as never);

    await expect(
      cancelRequest({
        organizationId: "org-1",
        requestId: "leave-1",
        actorMembershipId: "m1",
        actorUserId: "u1",
        actorName: "Ada Lovelace",
        allowCancelStarted: false,
      }),
    ).rejects.toMatchObject({ status: 409 });

    // In America/Toronto (UTC-5), 2026-12-03T19:00:00Z is still 2026-12-03 14:00:00
    db.organization.findFirst.mockResolvedValueOnce({ timezone: "America/Toronto" } as never);
    const existing = makeLeave("2026-12-04", "2026-12-04");
    db.leaveRequest.findFirst.mockResolvedValueOnce(existing as never);
    db.leaveRequest.update.mockResolvedValueOnce({ ...existing, status: "cancelled" } as never);

    const updated = await cancelRequest({
      organizationId: "org-1",
      requestId: "leave-1",
      actorMembershipId: "m1",
      actorUserId: "u1",
      actorName: "Ada Lovelace",
      allowCancelStarted: false,
    });
    expect(updated.status).toBe("cancelled");
    vi.useRealTimers();
  });

  it("preserves HR/manager cancellation when allowCancelStarted is true and preserves payroll lock", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-05T10:00:00.000Z"));
    const existing = makeLeave("2026-12-04", "2026-12-06");
    db.leaveRequest.findFirst.mockResolvedValue(existing as never);
    db.leaveRequest.update.mockResolvedValue({ ...existing, status: "cancelled" } as never);

    const updated = await cancelRequest({
      organizationId: "org-1",
      requestId: "leave-1",
      actorMembershipId: "m-hr",
      actorUserId: "u-hr",
      actorName: "HR Admin",
      allowCancelStarted: true,
    });
    expect(updated.status).toBe("cancelled");

    vi.mocked(assertPayrollUnlockedForDates).mockRejectedValueOnce(
      Object.assign(new Error("Locked"), { status: 409 }),
    );
    await expect(
      cancelRequest({
        organizationId: "org-1",
        requestId: "leave-1",
        actorMembershipId: "m-hr",
        actorUserId: "u-hr",
        actorName: "HR Admin",
        allowCancelStarted: true,
      }),
    ).rejects.toMatchObject({ status: 409 });
    vi.useRealTimers();
  });
});

describe("self-approval and self-rejection protection", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const makePending = (membershipId = "m-hr-1") => ({
    id: "leave-self-1",
    organizationId: "org-1",
    membershipId,
    leaveTypeId: "lt-1",
    startDate: new Date("2026-12-10T00:00:00.000Z"),
    endDate: new Date("2026-12-10T00:00:00.000Z"),
    startHalfDay: null,
    endHalfDay: null,
    dayCount: "1.00",
    status: "pending",
    reason: "Personal",
  });

  it("blocks self-approval with 403 and triggers no side effects", async () => {
    db.leaveRequest.findFirst.mockResolvedValueOnce(makePending("m-hr-1") as never);

    await expect(
      approveRequest({
        organizationId: "org-1",
        requestId: "leave-self-1",
        approverMembershipId: "m-hr-1",
        approverUserId: "u-hr-1",
        approverName: "HR Manager",
      }),
    ).rejects.toMatchObject({ status: 403 });

    expect(db.leaveRequest.updateMany).not.toHaveBeenCalled();
    expect(db.leaveBalanceLedger.create).not.toHaveBeenCalled();
    expect(writeAuditLog).not.toHaveBeenCalled();
    expect(recomputeAttendanceRange).not.toHaveBeenCalled();
    expect(notifyLeaveDecision).not.toHaveBeenCalled();
  });

  it("blocks self-rejection with 403 and triggers no side effects", async () => {
    db.leaveRequest.findFirst.mockResolvedValueOnce({
      id: "leave-self-1",
      membershipId: "m-hr-1",
    } as never);

    await expect(
      rejectRequest({
        organizationId: "org-1",
        requestId: "leave-self-1",
        approverMembershipId: "m-hr-1",
        approverUserId: "u-hr-1",
        approverName: "HR Manager",
        decisionNote: "Self reject",
      }),
    ).rejects.toMatchObject({ status: 403 });

    expect(db.leaveRequest.updateMany).not.toHaveBeenCalled();
    expect(writeAuditLog).not.toHaveBeenCalled();
    expect(notifyLeaveDecision).not.toHaveBeenCalled();
  });

  it("allows another authorized approver or Super Admin (null membershipId) to approve", async () => {
    const pending = makePending("m-hr-1");
    db.leaveRequest.findFirst.mockResolvedValueOnce(pending as never);
    db.leaveType.findFirst.mockResolvedValueOnce({
      id: "lt-1",
      organizationId: "org-1",
      compOff: false,
      negativeBalanceAllowed: true,
      annualAllowance: "12.00",
      maxCarryForward: "0.00",
      accrualType: "upfront",
      cycleStartMonth: 1,
    } as never);
    db.leaveBalanceLedger.findMany.mockResolvedValueOnce([] as never);
    db.leaveRequest.updateMany.mockResolvedValueOnce({ count: 1 } as never);
    db.leaveBalanceLedger.create.mockResolvedValueOnce({} as never);
    db.leaveRequest.findFirstOrThrow.mockResolvedValueOnce({
      ...pending,
      status: "approved",
      approvedByMembershipId: null,
    } as never);

    const approved = await approveRequest({
      organizationId: "org-1",
      requestId: "leave-self-1",
      approverMembershipId: null,
      approverUserId: "u-superadmin",
      approverName: "Super Admin",
    });

    expect(approved.status).toBe("approved");
    expect(db.leaveRequest.updateMany).toHaveBeenCalledTimes(1);
    expect(notifyLeaveDecision).toHaveBeenCalledTimes(1);
  });

  it("allows another authorized approver to reject", async () => {
    const pending = makePending("m-hr-1");
    db.leaveRequest.findFirst.mockResolvedValueOnce({
      id: pending.id,
      membershipId: pending.membershipId,
    } as never);
    db.leaveRequest.updateMany.mockResolvedValueOnce({ count: 1 } as never);
    db.leaveRequest.findFirstOrThrow.mockResolvedValueOnce({
      ...pending,
      status: "rejected",
      approvedByMembershipId: "m-hr-2",
    } as never);

    const rejected = await rejectRequest({
      organizationId: "org-1",
      requestId: "leave-self-1",
      approverMembershipId: "m-hr-2",
      approverUserId: "u-hr-2",
      approverName: "Other HR",
      decisionNote: "Team coverage needed",
    });

    expect(rejected.status).toBe("rejected");
    expect(db.leaveRequest.updateMany).toHaveBeenCalledTimes(1);
    expect(notifyLeaveDecision).toHaveBeenCalledTimes(1);
  });

  it("blocks human-initiated decision with null approverMembershipId when userId matches requester", async () => {
    db.leaveRequest.findFirst.mockResolvedValueOnce({
      ...makePending("m-hr-1"),
      membership: { userId: "u-hr-1" },
    } as never);

    await expect(
      approveRequest({
        organizationId: "org-1",
        requestId: "leave-self-1",
        approverMembershipId: null,
        approverUserId: "u-hr-1",
        approverName: "Super Admin",
      }),
    ).rejects.toMatchObject({ status: 403 });

    db.leaveRequest.findFirst.mockResolvedValueOnce({
      id: "leave-self-1",
      membershipId: "m-hr-1",
      membership: { userId: "u-hr-1" },
    } as never);

    await expect(
      rejectRequest({
        organizationId: "org-1",
        requestId: "leave-self-1",
        approverMembershipId: null,
        approverUserId: "u-hr-1",
        approverName: "Super Admin",
        decisionNote: "Self reject",
      }),
    ).rejects.toMatchObject({ status: 403 });

    expect(db.leaveRequest.updateMany).not.toHaveBeenCalled();
  });

  it("allows system-driven automatic approval with null approverMembershipId even when actorUserId matches requester", async () => {
    const pending = {
      ...makePending("m-hr-1"),
      membership: { userId: "u-hr-1" },
    };
    db.leaveRequest.findFirst.mockResolvedValueOnce(pending as never);
    db.leaveType.findFirst.mockResolvedValueOnce({
      id: "lt-1",
      organizationId: "org-1",
      compOff: false,
      negativeBalanceAllowed: true,
      annualAllowance: "12.00",
      maxCarryForward: "0.00",
      accrualType: "upfront",
      cycleStartMonth: 1,
    } as never);
    db.leaveBalanceLedger.findMany.mockResolvedValueOnce([] as never);
    db.leaveRequest.updateMany.mockResolvedValueOnce({ count: 1 } as never);
    db.leaveBalanceLedger.create.mockResolvedValueOnce({} as never);
    db.leaveRequest.findFirstOrThrow.mockResolvedValueOnce({
      ...pending,
      status: "approved",
      approvedByMembershipId: null,
    } as never);

    const approved = await approveRequest({
      organizationId: "org-1",
      requestId: "leave-self-1",
      approverMembershipId: null,
      approverUserId: "u-hr-1",
      approverName: "Auto-approval",
      decisionNote: "Auto-approved",
      notify: false,
      isAutoApproval: true,
    });

    expect(approved.status).toBe("approved");
    expect(db.leaveRequest.updateMany).toHaveBeenCalledTimes(1);
  });
});
