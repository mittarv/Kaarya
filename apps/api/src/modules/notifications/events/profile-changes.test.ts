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

import { notifyProfileChangeDecided, notifyProfileChangeSubmitted } from "./profile-changes.js";

describe("profile change notification events", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("maps profile_change.submitted to profileChangeRequest for reviewers without exposing section details in emailVars", async () => {
    const admin = { membershipId: "adm-1", reason: "admin", permissions: [] };
    const editor = { membershipId: "hr-1", reason: "audience", permissions: ["people.edit"] };
    const plain = { membershipId: "mgr-1", reason: "manager", permissions: [] };
    mockAudience.mockResolvedValue([admin, editor, plain]);

    await notifyProfileChangeSubmitted(
      {
        id: "pc-1",
        organizationId: "org-1",
        membershipId: "emp-1",
        section: "Bank & Tax",
        employeeName: "Pavan Daravath",
        createdAt: new Date("2026-12-21T10:00:00.000Z"),
      },
      { membershipId: "emp-1", name: "Pavan Daravath" },
    );

    expect(mockNotifySafely).toHaveBeenCalledTimes(1);
    const call = mockNotifySafely.mock.calls[0]![0];
    expect(call.type).toBe("profile_change.submitted");
    expect(call.linkPath).toBe("approvals?pane=profile-changes");
    expect(call.recipients).toEqual([admin, editor]);
    expect(call.emailTemplate).toBe("profileChangeRequest");
    expect(call.emailVars).toEqual({
      heading: "Profile Change Request",
      mobileHeading: "Profile Changes Pending",
      description:
        "Pavan Daravath has requested an update to their profile details. Please review and approve the changes.",
      mobileDescription:
        "Pavan Daravath has requested a change to their profile details. Your approval is required.",
      employeeName: "Pavan Daravath",
      ctaLabel: "Review request",
      footnote: "This notification has been sent to you for review and necessary action.",
    });
    expect(call.emailVars.section).toBeUndefined();
  });

  it("keeps profile_change.approved/rejected on the existing generic notification template", async () => {
    const employee = { membershipId: "emp-1", reason: "employee", permissions: [] };
    mockLoadMember.mockResolvedValue(employee);

    await notifyProfileChangeDecided(
      {
        id: "pc-1",
        organizationId: "org-1",
        membershipId: "emp-1",
        section: "Contact",
        employeeName: "Pavan Daravath",
        createdAt: new Date("2026-12-21T10:00:00.000Z"),
      },
      { membershipId: "adm-1", name: "Laxmi" },
      "approved",
      null,
    );

    const call = mockNotifySafely.mock.calls[0]![0];
    expect(call.type).toBe("profile_change.approved");
    expect(call.emailTemplate).toBeUndefined();
  });
});
