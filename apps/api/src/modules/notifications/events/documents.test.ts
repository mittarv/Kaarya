import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockNotifySafely, mockAudience, mockPrisma } = vi.hoisted(() => ({
  mockNotifySafely: vi.fn(),
  mockAudience: vi.fn(),
  mockPrisma: {
    membership: { findFirst: vi.fn(), findMany: vi.fn().mockResolvedValue([]) },
    appNotification: { createMany: vi.fn() },
  },
}));

vi.mock("../../../lib/prisma.js", () => ({ prisma: mockPrisma }));
vi.mock("../../../lib/notification-recipients.js", () => ({
  loadMemberRecipient: vi.fn(),
  resolveSubjectAudience: mockAudience,
}));
vi.mock("../notification.service.js", () => ({
  notifyAfter: vi.fn((_type, fn) => fn()),
  notifySafely: mockNotifySafely,
}));

import { notifyDocumentUploaded } from "./documents.js";

const admin = { membershipId: "admin-1", reason: "admin", permissions: [] };
const doc = {
  id: "doc-1",
  createdAt: new Date("2026-12-01T00:00:00.000Z"),
  organizationId: "org-1",
  membershipId: "mem-1",
  title: "Degree",
  documentType: "other",
  verificationStatus: "pending",
};
const actor = { membershipId: "mem-1", name: "Ravi Kumar" };

describe("notifyDocumentUploaded", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAudience.mockResolvedValue([admin]);
    mockPrisma.membership.findFirst.mockResolvedValue({
      id: "mem-1",
      userId: "user-1",
      user: { firstName: "Ravi", lastName: "Kumar", email: "r@example.test" },
    });
  });

  it("asks admins to review a document that needs approval", async () => {
    await notifyDocumentUploaded(doc, actor);
    const sent = mockNotifySafely.mock.calls[0]![0];
    expect(sent.recipients).toEqual([admin]);
    expect(sent.emailTemplate).toBe("requestPending");
    expect(sent.linkPath).toBe("approvals?pane=documents");
  });

  it("still tells admins when no approval is needed, and does not ask for one", async () => {
    await notifyDocumentUploaded({ ...doc, verificationStatus: "unverified" }, actor, "updated");
    const sent = mockNotifySafely.mock.calls[0]![0];
    expect(sent.emailTemplate).toBe("requestApproved");
    expect(sent.linkPath).toBe("people/user-1");
    expect(sent.content().body).toContain("No approval needed.");
  });

  it("treats a later update of the same document as a new event", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-01T10:00:00.000Z") });
    await notifyDocumentUploaded(doc, actor);
    vi.setSystemTime(new Date("2026-12-02T10:00:00.000Z"));
    await notifyDocumentUploaded(doc, actor, "updated");
    vi.useRealTimers();
    const [first, second] = mockNotifySafely.mock.calls.map(([sent]) => sent.eventKey);
    expect(first).not.toBe(second);
  });
});
