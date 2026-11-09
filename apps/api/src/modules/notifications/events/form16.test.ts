import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockNotifySafely, mockPrisma, mockRecipients } = vi.hoisted(() => {
  const mockNotifySafely = vi.fn();
  const mockRecipients = vi.fn();
  const mockPrisma = {
    membership: { findFirst: vi.fn() },
  };
  return { mockNotifySafely, mockPrisma, mockRecipients };
});

vi.mock("../../../lib/prisma.js", () => ({ prisma: mockPrisma }));
vi.mock("../../../lib/notification-recipients.js", () => ({
  resolvePermissionHolders: mockRecipients,
  loadMemberRecipient: vi.fn(),
}));
vi.mock("../notification.service.js", () => ({
  notifyAfter: vi.fn((_type, fn) => fn()),
  notifySafely: mockNotifySafely,
}));

import { notifyForm16Requested } from "./form16.js";

describe("notifyForm16Requested", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("escapes HTML in employee request note", async () => {
    mockRecipients.mockResolvedValueOnce([{ membershipId: "admin-1", email: "admin@example.com" }]);
    mockPrisma.membership.findFirst.mockResolvedValueOnce({
      user: { firstName: "John", lastName: "Doe", email: "john@example.com" },
    });

    await notifyForm16Requested("org-1", {
      requestId: "req-1",
      requestedAt: new Date(1700000000000),
      membershipId: "mem-1",
      financialYear: "2025-26",
      note: 'Need for <visa> "application" & tax',
    });

    expect(mockNotifySafely).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "payroll.form16_requested",
        content: expect.any(Function),
      }),
    );

    const contentFn = mockNotifySafely.mock.calls[0][0].content;
    const content = contentFn();
    expect(content.body).toBe("Need for &lt;visa&gt; &quot;application&quot; &amp; tax");
    expect(content.body).not.toContain("<visa>");
  });
});
