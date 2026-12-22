import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockNotifySafely, mockLoadMember, mockAudience } = vi.hoisted(() => ({
  mockNotifySafely: vi.fn(),
  mockLoadMember: vi.fn(),
  mockAudience: vi.fn(),
}));

vi.mock("../../../lib/prisma.js", () => ({ prisma: {} }));
vi.mock("../../../lib/notification-recipients.js", () => ({
  loadMemberRecipient: mockLoadMember,
  resolveSubjectAudience: mockAudience,
}));
vi.mock("../notification.service.js", () => ({
  notifyAfter: vi.fn((_type, fn) => fn()),
  notifySafely: mockNotifySafely,
}));

import {
  notifyLeaveAutoApproved,
  notifyLeaveCancelled,
  notifyLeaveDecision,
  notifyLeaveRecorded,
  notifyLeaveSubmitted,
} from "./leave.js";

describe("leave emails to the employee", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("'View my leave' opens the attendance calendar on the leave's first day", async () => {
    const employee = { membershipId: "mem-1", reason: "subject", permissions: [] };
    const admin = { membershipId: "adm-1", reason: "admin", permissions: ["leave.approve"] };
    mockLoadMember.mockResolvedValue(employee);
    mockAudience.mockResolvedValue([admin]);

    await notifyLeaveRecorded(
      {
        id: "leave-1",
        organizationId: "org-1",
        membershipId: "mem-1",
        // Date-only columns are stored as UTC midnight.
        startDate: new Date("2026-12-14T00:00:00.000Z"),
        endDate: new Date("2026-12-15T00:00:00.000Z"),
        dayCount: "2",
        leaveType: { name: "Sick" },
      },
      { membershipId: "hr-1", name: "HR" },
    );

    const toEmployee = mockNotifySafely.mock.calls
      .map(([args]) => args)
      .find((args) => args.recipients?.[0] === employee);
    expect(toEmployee.linkPath).toBe("time-leave?date=2026-12-14");
    expect(toEmployee.content().ctaLabel).toBe("View leave");
    expect(toEmployee.emailTemplate).toBe("leaveRecorded");
  });

  it("maps auto-approved and manually approved leave to leaveRecorded, leaving rejected unchanged", async () => {
    const employee = { membershipId: "emp-1", reason: "subject", permissions: [] };
    const admin = { membershipId: "adm-1", reason: "admin", permissions: ["leave.approve"] };
    mockLoadMember.mockResolvedValue(employee);
    mockAudience.mockResolvedValue([admin]);

    const req = {
      id: "lr-2",
      organizationId: "org-1",
      membershipId: "emp-1",
      startDate: new Date("2026-12-22T00:00:00Z"),
      endDate: new Date("2026-12-22T00:00:00Z"),
      createdAt: new Date("2026-12-21T00:00:00Z"),
      dayCount: "1",
      reason: "Family event",
      leaveType: { name: "Casual leave" },
      membership: { user: { firstName: "Asha", lastName: "Rao", email: "asha@example.com" } },
    };

    await notifyLeaveAutoApproved(req, { membershipId: "emp-1", name: "Asha Rao" });
    const autoCall = mockNotifySafely.mock.calls
      .map((call) => call[0])
      .find((args) => args.recipients?.[0] === employee);
    expect(autoCall.emailTemplate).toBe("leaveRecorded");
    expect(autoCall.emailVars.heading).toBe("Leave request approved");
    expect(autoCall.emailVars.description).toContain("automatically approved");
    expect(autoCall.content().ctaLabel).toBe("View leave");

    mockNotifySafely.mockClear();
    await notifyLeaveDecision(req, "approved", { membershipId: "hr-1", name: "HR" });
    const manualCall = mockNotifySafely.mock.calls[0][0];
    expect(manualCall.emailTemplate).toBe("leaveRecorded");
    expect(manualCall.emailVars.heading).toBe("Leave request approved");
    expect(manualCall.emailVars.description).toBe(
      "Your leave request has been approved. View the details below.",
    );
    expect(manualCall.content().ctaLabel).toBe("View leave");

    mockNotifySafely.mockClear();
    await notifyLeaveDecision(req, "rejected", { membershipId: "hr-1", name: "HR" }, "No balance");
    const rejectedCall = mockNotifySafely.mock.calls[0][0];
    expect(rejectedCall.emailTemplate).toBe("leaveRejected");
    expect(rejectedCall.emailVars.heading).toBe("Leave request rejected");
    expect(rejectedCall.emailVars.reasonForRejection).toBe("No balance");
    expect(rejectedCall.content().ctaLabel).toBe("View leave");

    mockNotifySafely.mockClear();
    await notifyLeaveCancelled(
      req,
      "approved",
      { membershipId: "emp-1", name: "Asha Rao" },
      "Plans changed",
    );
    const withdrawnCall = mockNotifySafely.mock.calls[0][0];
    expect(withdrawnCall.emailTemplate).toBe("leaveWithdrawn");
    expect(withdrawnCall.emailVars.heading).toBe("Approved leave withdrawn");
    expect(withdrawnCall.emailVars.withdrawalReason).toBeUndefined();
    expect(withdrawnCall.content().body).toContain("Plans changed");
    expect(withdrawnCall.content().emailBody).not.toContain("Plans changed");
    expect(withdrawnCall.content().ctaLabel).toBe("View leave");
  });

  it("maps notifyLeaveSubmitted to leaveSubmitted for approver audience while preserving employee on-behalf notice", async () => {
    const employee = { membershipId: "emp-1", reason: "subject", permissions: [] };
    const admin = { membershipId: "adm-1", reason: "admin", permissions: ["leave.approve"] };
    mockLoadMember.mockResolvedValue(employee);
    mockAudience.mockResolvedValue([admin]);

    await notifyLeaveSubmitted(
      {
        id: "lr-sub-1",
        organizationId: "org-1",
        membershipId: "emp-1",
        startDate: new Date("2027-01-01T00:00:00.000Z"),
        endDate: new Date("2027-01-01T00:00:00.000Z"),
        createdAt: new Date("2026-12-31T00:00:00.000Z"),
        dayCount: "1",
        reason: "Medical appointment.",
        leaveType: { name: "Casual" },
        membership: {
          user: { firstName: "Sindhu", lastName: "Gone", email: "sindhu@example.com" },
        },
      },
      { membershipId: "hr-1", name: "HR" },
    );

    const calls = mockNotifySafely.mock.calls.map((c) => c[0]);
    const approverCall = calls.find((c) => c.type === "leave.submitted");
    const onBehalfCall = calls.find((c) => c.type === "leave.submitted_on_behalf");
    expect(approverCall).toBeDefined();
    expect(approverCall.linkPath).toBe("leave?tab=approvals");
    expect(approverCall.emailTemplate).toBe("leaveSubmitted");
    expect(approverCall.emailVars).toMatchObject({
      heading: "New Leave Request Submitted",
      employeeName: "Sindhu Gone",
      requestDate: "31 Dec 2026",
      leaveDate: "1 Jan 2027",
      ctaLabel: "Review request",
    });
    expect(onBehalfCall).toBeDefined();
    expect(onBehalfCall.emailTemplate).toBeUndefined();
  });

  it("keeps a sensitive leave reason in the app and out of every email", async () => {
    const employee = { membershipId: "emp-1", reason: "subject", permissions: [] };
    const admin = { membershipId: "adm-1", reason: "admin", permissions: ["leave.approve"] };
    mockLoadMember.mockResolvedValue(employee);
    mockAudience.mockResolvedValue([admin]);
    const secret = "Chemotherapy session, PAN ABCDE1234F";
    const req = {
      id: "lr-secret",
      organizationId: "org-1",
      membershipId: "emp-1",
      startDate: new Date("2027-01-04T00:00:00.000Z"),
      endDate: new Date("2027-01-04T00:00:00.000Z"),
      createdAt: new Date("2027-01-01T00:00:00.000Z"),
      dayCount: "1",
      reason: secret,
      leaveType: { name: "Sick leave" },
      membership: { user: { firstName: "Asha", lastName: "Rao", email: "asha@example.com" } },
    };
    const actor = { membershipId: "emp-1", name: "Asha Rao" };

    await notifyLeaveSubmitted(req, actor);
    await notifyLeaveAutoApproved(req, actor);
    await notifyLeaveRecorded(req, { membershipId: "hr-1", name: "HR" });
    await notifyLeaveDecision(req, "approved", { membershipId: "hr-1", name: "HR" });
    await notifyLeaveCancelled(req, "approved", actor, secret);

    const calls = mockNotifySafely.mock.calls.map((call) => call[0]);
    expect(calls.length).toBeGreaterThan(4);
    for (const call of calls) {
      const recipient = call.recipients[0];
      const content = call.content(recipient);
      expect(JSON.stringify(call.emailVars ?? {})).not.toContain("Chemotherapy");
      expect(content.emailBody ?? content.body ?? "").not.toContain("Chemotherapy");
    }
    // The authenticated in-app notification still carries it for authorized viewers.
    expect(calls.some((call) => call.content(call.recipients[0]).body?.includes(secret))).toBe(
      true,
    );
  });
});
