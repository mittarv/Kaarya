import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../lib/prisma.js", () => ({
  Prisma: { PrismaClientKnownRequestError: class extends Error {} },
  prisma: {
    membership: { findFirst: vi.fn() },
    employeeType: { findFirst: vi.fn() },
    leaveAllowanceOverride: { findMany: vi.fn() },
    leaveType: { findFirst: vi.fn() },
    leaveBalanceLedger: { findMany: vi.fn(), createMany: vi.fn(), create: vi.fn() },
    leaveRequest: { findMany: vi.fn() },
  },
}));
vi.mock("../../lib/audit.js", () => ({ writeAuditLog: vi.fn() }));
vi.mock("../notifications/events/leave.js", () => ({
  notifyLeaveBalanceAdjusted: vi.fn(),
  notifyLeaveCancelled: vi.fn(),
  notifyLeaveDecision: vi.fn(),
  notifyLeaveRecorded: vi.fn(),
  notifyLeaveSubmitted: vi.fn(),
}));

import { todayInTimeZone } from "../../lib/date-only.js";
import { prisma } from "../../lib/prisma.js";
import { leaveCycleFor } from "./leave-cycle.js";
import { LEAVE_MESSAGES } from "./leave.constants.js";
import {
  adjustBalance,
  balanceSummary,
  createRequest,
  openingBalanceSourceId,
} from "./leave.service.js";
import { parseAdjustBalance } from "./leave.validation.js";

const db = vi.mocked(prisma, { deep: true });

const sickLeave = {
  id: "sick",
  name: "Sick leave",
  status: "active",
  annualAllowance: 15,
  compOff: false,
  carryForward: false,
  maxCarryForward: null,
  negativeBalanceAllowed: false,
  halfDayAllowed: true,
  minNoticeDays: 0,
};

const member = (joinedOn = "2024-08-10") => ({
  id: "m1",
  employmentStatus: "active",
  joinedOn: new Date(`${joinedOn}T00:00:00.000Z`),
  lastWorkingDay: null,
  employmentType: "Full-time",
  organization: { timezone: "Asia/Kolkata" },
});

const adjust = (amount: string) =>
  adjustBalance({
    organizationId: "o1",
    actorUserId: "u1",
    actorName: "HR",
    input: { membershipId: "m1", leaveTypeId: "sick", amount, note: "Correction" },
  });

beforeEach(() => {
  vi.clearAllMocks();
  db.membership.findFirst.mockResolvedValue(member() as never);
  db.employeeType.findFirst.mockResolvedValue({ id: "type-full-time" } as never);
  db.leaveAllowanceOverride.findMany.mockResolvedValue([
    { leaveTypeId: "sick", scopeKind: "employee-type", days: 15 },
  ] as never);
  db.leaveType.findFirst.mockResolvedValue(sickLeave as never);
  db.leaveBalanceLedger.findMany.mockResolvedValue([]);
  db.leaveBalanceLedger.createMany.mockResolvedValue({ count: 1 });
  db.leaveBalanceLedger.create.mockImplementation(
    async ({ data }) => ({ id: "entry-1", ...data }) as never,
  );
  db.leaveRequest.findMany.mockResolvedValue([]);
});

describe("adjust balance", () => {
  it("rejects removing more than the available balance", async () => {
    await expect(adjust("-20")).rejects.toMatchObject({
      status: 409,
      message: "You can remove at most 15 days (available balance).",
    });
    expect(db.leaveBalanceLedger.create).not.toHaveBeenCalled();
  });

  it("counts pending leave against what can be removed", async () => {
    const today = todayInTimeZone("Asia/Kolkata");
    db.leaveRequest.findMany.mockResolvedValue([
      { leaveTypeId: "sick", startDate: new Date(`${today}T00:00:00.000Z`), dayCount: "3.00" },
    ] as never);
    await expect(adjust("-13")).rejects.toMatchObject({
      message: "You can remove at most 12 days (available balance).",
    });
  });

  it("allows removing the whole available balance", async () => {
    const result = await adjust("-15");
    expect(result.balance).toBe("0.00");
  });

  it("allows going below zero when the leave type allows a negative balance", async () => {
    db.leaveType.findFirst.mockResolvedValue({
      ...sickLeave,
      negativeBalanceAllowed: true,
    } as never);
    const result = await adjust("-20");
    expect(result.balance).toBe("-5.00");
  });

  it("rejects an amount of 0", async () => {
    await expect(adjust("0")).rejects.toMatchObject({ status: 400 });
    expect(
      parseAdjustBalance({ membershipId: "m1", leaveTypeId: "t", amount: "0.00", note: "x" }),
    ).toMatchObject({ ok: false, message: LEAVE_MESSAGES.amountZero });
    expect(
      parseAdjustBalance({ membershipId: "m1", leaveTypeId: "t", amount: "-1.5", note: "x" }).ok,
    ).toBe(true);
  });

  it("grants the current leave year once, keyed by its start date", async () => {
    await adjust("2");
    const grant = db.leaveBalanceLedger.createMany.mock.calls[0]?.[0];
    const start = leaveCycleFor("2024-08-10", todayInTimeZone("Asia/Kolkata"))?.start;
    expect(grant).toMatchObject({ skipDuplicates: true });
    expect(grant?.data).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          amount: "15.00",
          sourceId: openingBalanceSourceId("m1", "sick", start ?? ""),
        }),
      ]),
    );
  });
});

describe("balance after the last working day", () => {
  it("stays in the leave year the employee left in", async () => {
    db.membership.findFirst.mockResolvedValue({
      ...member("2023-05-01"),
      lastWorkingDay: new Date("2026-04-30T00:00:00.000Z"),
    } as never);
    db.leaveBalanceLedger.findMany.mockResolvedValue([
      {
        leaveTypeId: "sick",
        amount: "15.00",
        entryType: "opening",
        effectiveFrom: new Date("2025-05-01T00:00:00.000Z"),
        createdAt: new Date("2025-05-01T00:00:00.000Z"),
      },
    ] as never);
    const summary = await balanceSummary(prisma, {
      organizationId: "o1",
      membershipId: "m1",
      leaveType: { ...sickLeave, carryForward: true, maxCarryForward: 5 },
    });
    expect(summary.cycle).toEqual({ start: "2025-05-01", end: "2026-04-30" });
    expect(summary.balance).toBe("15.00");
    expect(db.leaveBalanceLedger.createMany).not.toHaveBeenCalled();
  });
});

describe("apply before the joining date", () => {
  it("is rejected", async () => {
    db.membership.findFirst.mockResolvedValue(member("2099-01-01") as never);
    await expect(
      createRequest({
        organizationId: "o1",
        actorMembershipId: "m1",
        actorUserId: "u1",
        actorName: "Ravi",
        membershipId: "m1",
        leaveTypeId: "sick",
        startDate: "2098-12-30",
        endDate: "2098-12-31",
        startHalfDay: null,
        endHalfDay: null,
        dayCount: "2.00",
        reason: null,
      }),
    ).rejects.toMatchObject({ status: 400, message: LEAVE_MESSAGES.beforeJoining });
  });
});
