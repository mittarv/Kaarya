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

import { notifyCompOffDecision, notifyCompOffRequested } from "./comp-off.js";

describe("comp-off notification events", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("maps comp_off.requested to compOffSubmitted for leave.approve/admin reviewers", async () => {
    const admin = { membershipId: "adm-1", reason: "admin", permissions: [] };
    const approver = {
      membershipId: "mgr-1",
      reason: "approver",
      permissions: ["leave.approve"],
    };
    const plain = { membershipId: "hr-1", reason: "audience", permissions: [] };
    mockAudience.mockResolvedValue([admin, approver, plain]);

    await notifyCompOffRequested({
      id: "co-1",
      organizationId: "org-1",
      membershipId: "emp-1",
      workDate: new Date("2026-12-15T00:00:00.000Z"),
      createdAt: new Date("2026-12-22T00:00:00.000Z"),
      amount: "1",
      status: "pending",
      reason: "Worked on a scheduled holiday",
      membership: { user: { firstName: "Sindhu", lastName: "Gone", email: "sindhu@example.com" } },
    });

    expect(mockNotifySafely).toHaveBeenCalledTimes(1);
    const call = mockNotifySafely.mock.calls[0]![0];
    expect(call.type).toBe("comp_off.requested");
    expect(call.linkPath).toBe("approvals?pane=comp-off");
    expect(call.recipients).toEqual([admin, approver]);
    expect(call.emailTemplate).toBe("compOffSubmitted");
    expect(call.emailVars).toEqual({
      heading: "New Comp-Off Request Submitted",
      description: "Sindhu Gone has submitted a Compensatory off request for your approval.",
      employeeName: "Sindhu Gone",
      workedOn: "15 Dec 2026",
      requestedCompOffDate: "22 Dec 2026",
      ctaLabel: "Review request",
      footnote: "This notification has been sent to you for review and necessary action.",
    });
    // The employee's reason is shown in the app only, never in the email.
    expect(call.content().body).toContain("Worked on a scheduled holiday");
    expect(call.content().emailBody).not.toContain("Worked on a scheduled holiday");
  });

  it("maps comp_off.approved to compOffApproved and comp_off.rejected to compOffRejected", async () => {
    const employee = { membershipId: "emp-1", reason: "employee", permissions: [] };
    mockLoadMember.mockResolvedValue(employee);

    await notifyCompOffDecision(
      {
        id: "co-1",
        organizationId: "org-1",
        membershipId: "emp-1",
        workDate: new Date("2026-12-12T00:00:00.000Z"),
        expiresOn: new Date("2027-03-12T00:00:00.000Z"),
        amount: "0.5",
        status: "approved",
        reason: "Holiday work",
      },
      { membershipId: "adm-1", name: "Dheeraj Guntaka" },
    );

    const approvedCall = mockNotifySafely.mock.calls[0]![0];
    expect(approvedCall.type).toBe("comp_off.approved");
    expect(approvedCall.linkPath).toBe("time-leave?pane=comp-off");
    expect(approvedCall.emailTemplate).toBe("compOffApproved");
    expect(approvedCall.emailVars).toEqual({
      heading: "Comp-Off Request Approved",
      description: "Your Comp-Off request has been approved. View the details below.",
      workedOn: "12 Dec 2026",
      approvedCompOff: "0.5 days",
      approvedBy: "Dheeraj Guntaka",
      validUntil: "12 Mar 2027",
      ctaLabel: "View comp off",
      footnote: "This is an automated notification regarding your Comp-Off request.",
    });

    mockNotifySafely.mockClear();
    await notifyCompOffDecision(
      {
        id: "co-2",
        organizationId: "org-1",
        membershipId: "emp-1",
        workDate: new Date("2026-12-08T00:00:00.000Z"),
        amount: "1",
        status: "rejected",
        reason: "Weekend",
      },
      { membershipId: "adm-1", name: "Dheeraj Guntaka" },
      "No prior approval",
    );

    const rejectedCall = mockNotifySafely.mock.calls[0]![0];
    expect(rejectedCall.type).toBe("comp_off.rejected");
    expect(rejectedCall.linkPath).toBe("time-leave?pane=comp-off");
    expect(rejectedCall.emailTemplate).toBe("compOffRejected");
    expect(rejectedCall.emailVars).toEqual({
      heading: "Comp-Off Request Rejected",
      description:
        "Your Comp-Off request has been reviewed and rejected. Please check the details below.",
      workedOn: "8 Dec 2026",
      requestedCompOff: "1 day",
      rejectedBy: "Dheeraj Guntaka",
      reasonForRejection: "No prior approval",
      ctaLabel: "View comp off",
      footnote: "This is an automated notification regarding your Comp-Off request.",
    });
  });
});
