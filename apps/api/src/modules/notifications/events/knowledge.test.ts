import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockNotifySafely,
  mockAnnouncementFindFirst,
  mockVersionFindFirst,
  mockMembershipFindMany,
  mockApplicableFilter,
} = vi.hoisted(() => ({
  mockNotifySafely: vi.fn(),
  mockAnnouncementFindFirst: vi.fn(),
  mockVersionFindFirst: vi.fn(),
  mockMembershipFindMany: vi.fn(),
  mockApplicableFilter: vi.fn(() => ({ organizationId: "org-1" })),
}));

vi.mock("../../../lib/prisma.js", () => ({
  prisma: {
    announcement: { findFirst: mockAnnouncementFindFirst },
    companyPolicyVersion: { findFirst: mockVersionFindFirst },
    membership: { findMany: mockMembershipFindMany },
  },
}));
vi.mock("../../knowledge/applicability.js", () => ({
  applicableMembershipFilter: mockApplicableFilter,
}));
vi.mock("../notification.service.js", () => ({
  notifyAfter: vi.fn((_type, fn) => fn()),
  notifySafely: mockNotifySafely,
}));

import {
  notifyAnnouncementPublished,
  notifyPolicyPublished,
  remindPolicyAcknowledgement,
} from "./knowledge.js";

describe("knowledge notification events", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockNotifySafely.mockResolvedValue({ notified: 1, emailed: 1 });
    mockMembershipFindMany.mockResolvedValue([
      { id: "mem-1", user: { email: "sindhu@example.com", firstName: "Sindhu" } },
    ]);
  });

  it("maps acknowledgement-required policy publication to policyAcknowledgement with dynamic fields", async () => {
    mockVersionFindFirst.mockResolvedValue({
      id: "ver-1",
      policyId: "pol-1",
      versionLabel: "1.0",
      requiresAcknowledgement: true,
      policy: {
        title: "POSH Policy",
        deletedAt: null,
        targets: [{ targetType: "department", targetValue: "eng" }],
      },
    });

    await notifyPolicyPublished("org-1", "ver-1", "admin-1");

    expect(mockApplicableFilter).toHaveBeenCalledWith("org-1", [
      { targetType: "department", targetValue: "eng" },
    ]);
    expect(mockNotifySafely).toHaveBeenCalledTimes(1);
    const call = mockNotifySafely.mock.calls[0]![0];
    expect(call.type).toBe("policy.acknowledgement_required");
    expect(call.linkPath).toBe("knowledge?tab=policies");
    expect(call.emailTemplate).toBe("policyAcknowledgement");
    expect(call.email({ membershipId: "mem-1", reason: "audience" })).toBe(true);
    expect(call.emailVars).toMatchObject({
      heading: "Acknowledge New Policy",
      description: "POSH Policy is waiting for your acknowledgement.",
      mobileDescription: "Version 1.0 waiting for your acknowledgement.",
      policyName: "POSH Policy",
      policyVersion: "Version 1.0",
      actionRequired: "Acknowledge to confirm you’ve read it.",
      policyId: "pol-1",
      policyVersionId: "ver-1",
      ctaLabel: "Review Policy",
      mobileCtaLabel: "View More Details",
    });
  });

  it("does not email or use policyAcknowledgement when requiresAcknowledgement is false", async () => {
    mockVersionFindFirst.mockResolvedValue({
      id: "ver-2",
      policyId: "pol-2",
      versionLabel: "2.0",
      requiresAcknowledgement: false,
      policy: {
        title: "Travel Guidelines",
        deletedAt: null,
        targets: [],
      },
    });

    await notifyPolicyPublished("org-1", "ver-2", "admin-1");

    const call = mockNotifySafely.mock.calls[0]![0];
    expect(call.type).toBe("policy.published");
    expect(call.emailTemplate).toBeUndefined();
    expect(call.email({ membershipId: "mem-1", reason: "audience" })).toBe(false);
  });

  it("maps remindPolicyAcknowledgement to policyAcknowledgement for pending members only", async () => {
    mockVersionFindFirst.mockResolvedValue({
      id: "ver-1",
      policyId: "pol-1",
      versionLabel: "Version 1.0",
      requiresAcknowledgement: true,
      policy: {
        title: "POSH",
        deletedAt: null,
        targets: [{ targetType: "all", targetValue: "*" }],
      },
    });

    await remindPolicyAcknowledgement({
      organizationId: "org-1",
      versionId: "ver-1",
      pendingMembershipIds: ["mem-1"],
      actorMembershipId: "admin-1",
    });

    expect(mockMembershipFindMany).toHaveBeenCalledWith({
      where: { AND: [{ organizationId: "org-1" }, { id: { in: ["mem-1"] } }] },
      select: { id: true, user: { select: { email: true, firstName: true } } },
    });
    const call = mockNotifySafely.mock.calls[0]![0];
    expect(call.type).toBe("policy.acknowledgement_reminder");
    expect(call.emailTemplate).toBe("policyAcknowledgement");
    expect(call.emailVars).toMatchObject({
      policyName: "POSH",
      policyVersion: "Version 1.0",
      ctaLabel: "Review Policy",
    });
  });

  it("keeps announcement publications on the announcement template", async () => {
    mockAnnouncementFindFirst.mockResolvedValue({
      id: "ann-1",
      title: "Republic Day",
      content: "Office closed.",
      targets: [],
    });

    await notifyAnnouncementPublished("org-1", "ann-1", "admin-1");

    const call = mockNotifySafely.mock.calls[0]![0];
    expect(call.emailTemplate).toBe("announcement");
  });
});
