import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  advanceCaseStage,
  bypassExitCase,
  createOffboardingCase,
  offboardEmployeeImmediately,
  returnCaseStage,
  skipNoticePeriod,
} from "./exit.service.js";
import { createClearanceRunForCase } from "./clearance.service.js";
import { computeNoticeDaysForMembership } from "./notice-policy.service.js";
import { parseBypassOffboarding } from "./exit.validation.js";
import type { ExitCaseRecord } from "./exit.types.js";
import { serializeExitCase } from "./serialize-exit.js";

const { db, checkOffboard, checkSettlement, audit } = vi.hoisted(() => ({
  db: {
    $transaction: vi.fn(),
    $queryRaw: vi.fn(),
    exitCase: { findFirst: vi.fn(), findUnique: vi.fn(), create: vi.fn(), update: vi.fn() },
    membership: { findFirst: vi.fn(), update: vi.fn() },
    organization: { findUniqueOrThrow: vi.fn() },
    employeeType: { findFirst: vi.fn() },
    exitNoticePolicy: { findUnique: vi.fn() },
    exitFieldDefinition: { count: vi.fn(), findMany: vi.fn() },
  },
  checkOffboard: vi.fn(),
  checkSettlement: vi.fn(),
  audit: vi.fn(),
}));

vi.mock("../../lib/prisma.js", () => ({ prisma: db }));
vi.mock("../../lib/audit.js", () => ({ writeAuditLog: audit }));
vi.mock("../../lib/employee-offboard.js", () => ({ loadOffboardCheck: checkOffboard }));
vi.mock("./clearance.service.js", () => ({
  checkClearanceGating: vi.fn(),
  createClearanceRunForCase: vi.fn(),
}));
vi.mock("./settlement.service.js", () => ({
  checkSettlementGating: checkSettlement,
  getOrInitSettlementCase: vi.fn(),
  lockExitCaseStage: async () => "settlement",
}));
vi.mock("../employees/request-index.js", () => ({
  withRequestIndex: (_kind: string, write: unknown) => write,
}));

const exitCase = {
  id: "case",
  organizationId: "org",
  membershipId: "employee",
  lastWorkingDay: new Date("2026-12-03T00:00:00Z"),
  status: "settlement",
  noticeApplicable: true,
};
const actor = { userId: "hr-user", name: "HR admin", reason: "Approved immediate exit" };
const initiation = { lastWorkingDay: "2026-12-03", noticeApplicable: true, values: {} };

beforeEach(() => {
  vi.resetAllMocks();
  db.$transaction.mockImplementation((run) => run(db));
  db.$queryRaw.mockResolvedValue([{ employmentStatus: "active" }]);
  checkOffboard.mockResolvedValue({ canOffboard: true, blockers: [] });
  checkSettlement.mockResolvedValue({ canProceed: true });
  db.exitCase.update.mockImplementation(async ({ data }) => ({
    ...exitCase,
    ...data,
    membership: {},
  }));
  db.exitFieldDefinition.count.mockResolvedValue(1);
  db.exitFieldDefinition.findMany.mockResolvedValue([]);
  db.membership.findFirst.mockResolvedValue({ employmentType: "Permanent" });
  db.employeeType.findFirst.mockResolvedValue({ id: "type-permanent", name: "Permanent" });
  db.exitNoticePolicy.findUnique.mockResolvedValue({
    defaultNoticeDays: 30,
    rulesJson: '[{"employeeTypeId":"type-permanent","noticeDays":45}]',
  });
});

describe("Exit finalization", () => {
  it("checks settlement before normally closing the case and marking the employee exited", async () => {
    db.exitCase.findFirst.mockResolvedValue(exitCase);
    const closed = await advanceCaseStage("org", "case", "closed", "hr");
    expect(checkSettlement).toHaveBeenCalledWith("case", db);
    expect(closed.status).toBe("closed");
    expect(closed.bypassedStages).toBeUndefined();
    expect(db.exitCase.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "case", organizationId: "org", status: "settlement" },
        data: expect.objectContaining({ closedByMembershipId: "hr", closedAt: expect.any(Date) }),
      }),
    );
    expect(db.membership.update).toHaveBeenCalledWith({
      where: { id: "employee", organizationId: "org" },
      data: { employmentStatus: "exited", lastWorkingDay: exitCase.lastWorkingDay },
    });
  });

  it("keeps normal offboarding open when settlement is incomplete", async () => {
    db.exitCase.findFirst.mockResolvedValue(exitCase);
    checkSettlement.mockResolvedValue({ canProceed: false });
    await expect(advanceCaseStage("org", "case", "closed", "hr")).rejects.toThrow(
      "Settlement is not completed",
    );
    expect(db.membership.update).not.toHaveBeenCalled();
  });

  it("opens the case before immediate offboarding and then skips its remaining stages", async () => {
    db.exitCase.findFirst.mockResolvedValue(null);
    const opened = { ...exitCase, status: "acknowledged" };
    db.exitCase.create.mockResolvedValue(opened);
    db.exitCase.findUnique.mockResolvedValue(opened);
    await expect(createOffboardingCase("org", "employee", "hr", initiation)).resolves.toMatchObject(
      { status: "acknowledged" },
    );
    expect(db.exitCase.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        noticeDays: 45,
        status: "acknowledged",
        membershipId: "employee",
      }),
    });
    expect(db.membership.update).not.toHaveBeenCalled();
    db.exitCase.findFirst.mockResolvedValue(opened);
    const closed = await bypassExitCase("org", "case", "hr", actor);
    expect(closed.bypassedStages).toEqual(["notice", "clearance", "settlement"]);
    expect(closed.membership?.employmentStatus).toBe("exited");
    expect(checkSettlement).not.toHaveBeenCalled();
    expect(audit).toHaveBeenCalledWith(
      db,
      expect.objectContaining({
        actorUserId: "hr-user",
        metadata: { bypassReason: actor.reason },
        updatedValues: { status: "closed", bypassedStages: closed.bypassedStages },
      }),
    );
  });

  it("creates and closes an immediate exit in one transaction using the entity date", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-03T21:00:00Z"));
    try {
      db.exitCase.findFirst.mockResolvedValue(null);
      db.organization.findUniqueOrThrow.mockResolvedValue({ timezone: "Asia/Kolkata" });
      db.exitCase.create.mockImplementation(async ({ data }) => ({ id: "case", ...data }));
      const closed = await offboardEmployeeImmediately("org", "employee", "hr", actor);
      expect(db.$transaction).toHaveBeenCalledTimes(1);
      expect(db.exitCase.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          organizationId: "org",
          membershipId: "employee",
          lastWorkingDay: new Date("2026-12-04T00:00:00Z"),
          noticeApplicable: false,
          noticeDays: 0,
        }),
      });
      expect(closed.status).toBe("closed");
      expect(closed.bypassedStages).toEqual(["acknowledged", "notice", "clearance", "settlement"]);
      expect(db.membership.update).toHaveBeenCalledWith({
        where: { id: "employee", organizationId: "org" },
        data: { employmentStatus: "exited", lastWorkingDay: new Date("2026-12-04T00:00:00Z") },
      });
      expect(audit).toHaveBeenCalledWith(
        db,
        expect.objectContaining({
          metadata: { bypassReason: actor.reason },
        }),
      );
      expect(checkSettlement).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("rejects a duplicate exit and organizational blockers before updating employment", async () => {
    db.exitCase.findFirst.mockResolvedValueOnce({ id: "open-case" });
    await expect(offboardEmployeeImmediately("org", "employee", "hr", actor)).rejects.toThrow(
      "An active exit case already exists",
    );
    expect(db.exitCase.create).not.toHaveBeenCalled();

    db.exitCase.findFirst.mockResolvedValue(null);
    db.organization.findUniqueOrThrow.mockResolvedValue({ timezone: "Asia/Kolkata" });
    db.exitCase.create.mockImplementation(async ({ data }) => ({ id: "case", ...data }));
    checkOffboard.mockResolvedValue({
      canOffboard: false,
      blockers: [{ label: "Department head", detail: "Reassign the department head first." }],
    });
    await expect(offboardEmployeeImmediately("org", "employee", "hr", actor)).rejects.toThrow(
      "Reassign the department head first",
    );
    expect(db.exitCase.update).not.toHaveBeenCalled();
    expect(db.membership.update).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });

  it("preserves completed clearance when bypassing an open case", async () => {
    db.exitCase.findFirst.mockResolvedValue({
      ...exitCase,
      status: "clearance",
      clearanceRun: { status: "completed" },
    });
    const closed = await bypassExitCase("org", "case", "hr", actor);
    expect(closed.bypassedStages).toEqual(["settlement"]);
    expect(checkSettlement).not.toHaveBeenCalled();
  });

  it("rejects organizational blockers, foreign cases, and retries for exited employees", async () => {
    db.exitCase.findFirst.mockResolvedValue({ ...exitCase, status: "notice" });
    checkOffboard.mockResolvedValue({
      canOffboard: false,
      blockers: [{ label: "Direct reports", detail: "Reassign reports first." }],
    });
    await expect(bypassExitCase("org", "case", "hr", actor)).rejects.toThrow(
      "Reassign reports first",
    );
    db.exitCase.findFirst.mockResolvedValue(null);
    await expect(bypassExitCase("another-org", "case", "hr", actor)).rejects.toThrow(
      "Open exit case not found",
    );
    expect(db.exitCase.findFirst).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: { id: "case", organizationId: "another-org", status: { not: "closed" } },
      }),
    );
    db.$queryRaw.mockResolvedValue([{ employmentStatus: "exited" }]);
    await expect(createOffboardingCase("org", "employee", "hr", initiation)).rejects.toThrow(
      "already off the active roster",
    );
    expect(db.exitCase.create).not.toHaveBeenCalled();
    expect(db.membership.update).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });

  it("requires a nonblank bypass reason within the allowed length", () => {
    expect(parseBypassOffboarding({ reason: "  " }).ok).toBe(false);
    expect(parseBypassOffboarding({ reason: "x".repeat(501) }).ok).toBe(false);
    expect(parseBypassOffboarding({ reason: "  Approved  " })).toEqual({
      ok: true,
      data: { reason: "Approved" },
    });
  });
});

describe("Skipping the notice period", () => {
  it("serializes earlier notice status values as the current pipeline stage", () => {
    const date = new Date("2026-12-03T00:00:00Z");
    const record = { ...exitCase, status: "NOTICE_PERIOD", createdAt: date, updatedAt: date };
    expect(serializeExitCase(record as unknown as ExitCaseRecord).status).toBe("notice");
  });

  it.each(["acknowledged", "notice", "notice_period", "NOTICE_PERIOD"])(
    "moves %s to clearance with only notice skipped",
    async (status) => {
      db.exitCase.findFirst.mockResolvedValue({ ...exitCase, status, bypassedStages: null });
      const result = await skipNoticePeriod("org", "case", "Approved", actor, {
        departmentId: "hr",
      });
      expect(result.status).toBe("clearance");
      expect(result.bypassedStages).toEqual(["notice"]);
      expect(db.exitCase.update).toHaveBeenLastCalledWith({
        where: { id: "case", organizationId: "org", status },
        data: { status: "clearance", bypassedStages: ["notice"] },
      });
      expect(db.exitCase.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: "case", organizationId: "org", membership: { departmentId: "hr" } },
        }),
      );
      expect(createClearanceRunForCase).toHaveBeenCalledWith(db, "case", "org");
      expect(audit).toHaveBeenCalledWith(
        db,
        expect.objectContaining({
          updatedValues: { status: "clearance", bypassedStages: ["notice"] },
        }),
      );
      expect(db.membership.update).not.toHaveBeenCalled();
    },
  );

  it("rejects a skip when notice does not apply or the case already passed notice", async () => {
    db.exitCase.findFirst.mockResolvedValueOnce({
      ...exitCase,
      status: "acknowledged",
      noticeApplicable: false,
    });
    db.exitCase.findFirst.mockResolvedValueOnce({ ...exitCase, status: "clearance" });
    await expect(skipNoticePeriod("org", "case", "", actor, null)).rejects.toThrow(
      "Notice can only be skipped",
    );
    await expect(skipNoticePeriod("org", "case", "", actor, null)).rejects.toThrow(
      "Notice can only be skipped",
    );
    expect(db.exitCase.update).not.toHaveBeenCalled();
  });

  it("retains skipped notice when immediately offboarding during clearance", async () => {
    db.exitCase.findFirst.mockResolvedValue({
      ...exitCase,
      status: "clearance",
      bypassedStages: ["notice"],
    });
    const result = await bypassExitCase("org", "case", "hr", actor);
    expect(result.bypassedStages).toEqual(["notice", "clearance", "settlement"]);
  });

  it("clears the skip marker when notice is started again", async () => {
    db.exitCase.findFirst.mockResolvedValue({
      ...exitCase,
      status: "acknowledged",
      bypassedStages: ["notice"],
    });
    const result = await advanceCaseStage("org", "case", "notice", "hr");
    expect(result.status).toBe("notice");
    expect(result.bypassedStages).toEqual([]);
  });
});

describe("Returning to an earlier stage", () => {
  it("moves a settlement case back and audits the previous stage without modifying employment", async () => {
    db.exitCase.findFirst.mockResolvedValue(exitCase);
    const updated = await returnCaseStage(
      "org",
      "case",
      { from: "settlement", to: "acknowledged", note: "Revisit acknowledgment" },
      actor,
      { departmentId: "hr" },
    );
    expect(updated.status).toBe("acknowledged");
    expect(db.exitCase.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "case", organizationId: "org", membership: { departmentId: "hr" } },
      }),
    );
    expect(db.exitCase.update).toHaveBeenCalledWith({
      where: { id: "case", organizationId: "org", status: "settlement" },
      data: { status: "acknowledged" },
    });
    expect(audit).toHaveBeenCalledWith(
      db,
      expect.objectContaining({
        previousValues: { status: "settlement" },
        updatedValues: { status: "acknowledged" },
      }),
    );
    expect(db.membership.update).not.toHaveBeenCalled();
  });

  it("restores a skipped notice period when returning from clearance", async () => {
    db.exitCase.findFirst.mockResolvedValue({
      ...exitCase,
      status: "clearance",
      bypassedStages: ["notice"],
    });
    const updated = await returnCaseStage(
      "org",
      "case",
      { from: "clearance", to: "notice", note: "" },
      actor,
      null,
    );
    expect(updated.status).toBe("notice");
    expect(updated.bypassedStages).toEqual([]);
  });

  it("rejects stale, closed, future, and inapplicable moves", async () => {
    db.exitCase.findFirst.mockResolvedValue({ ...exitCase, noticeApplicable: false });
    const invalidMoves = [
      { from: "clearance", to: "draft" },
      { from: "closed", to: "settlement" },
      { from: "notice", to: "clearance" },
      { from: "settlement", to: "notice" },
    ] as const;
    await Promise.all(
      invalidMoves.map((input) =>
        expect(
          returnCaseStage("org", "case", { ...input, note: "" }, actor, null),
        ).rejects.toThrow(),
      ),
    );
    expect(db.exitCase.update).not.toHaveBeenCalled();
  });
});

describe("Notice periods during offboarding", () => {
  it("uses the type override stored as JSON text", async () => {
    await expect(computeNoticeDaysForMembership("org", "employee")).resolves.toMatchObject({
      applicableNoticeDays: 45,
      ruleSource: "employee_type",
    });
  });

  it("uses the entity default when the stored rules are not an array", async () => {
    db.exitNoticePolicy.findUnique.mockResolvedValue({ defaultNoticeDays: 30, rulesJson: {} });
    await expect(computeNoticeDaysForMembership("org", "employee")).resolves.toMatchObject({
      applicableNoticeDays: 30,
      ruleSource: "default",
    });
  });
});
