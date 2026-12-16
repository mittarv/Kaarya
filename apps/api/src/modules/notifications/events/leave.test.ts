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

import { notifyLeaveRecorded } from "./leave.js";

describe("leave emails to the employee", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("'View my leave' opens the attendance calendar on the leave's first day", async () => {
    const employee = { membershipId: "mem-1", reason: "subject", permissions: [] };
    mockLoadMember.mockResolvedValue(employee);
    mockAudience.mockResolvedValue([]);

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
    expect(toEmployee.content().ctaLabel).toBe("View my leave");
  });
});
