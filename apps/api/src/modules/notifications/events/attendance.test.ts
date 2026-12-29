import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockNotifySafely, mockAudience } = vi.hoisted(() => ({
  mockNotifySafely: vi.fn(),
  mockAudience: vi.fn(),
}));

vi.mock("../../../lib/prisma.js", () => ({ prisma: {} }));
vi.mock("../../../lib/notification-recipients.js", () => ({
  loadMemberRecipient: vi.fn(),
  resolveSubjectAudience: mockAudience,
}));
vi.mock("../notification.service.js", () => ({
  notifyAfter: vi.fn((_type, fn) => fn()),
  notifySafely: mockNotifySafely,
}));

import { notifyMissedCheckoutSubmitted } from "./attendance.js";

const manager = {
  membershipId: "mgr-1",
  email: "m@example.test",
  firstName: "Meera",
  reason: "manager",
  permissions: [],
};
const admin = {
  membershipId: "admin-1",
  email: "a@example.test",
  firstName: "Asha",
  reason: "admin",
  permissions: ["attendance.approve"],
};
const approver = {
  membershipId: "hr-1",
  email: "h@example.test",
  firstName: "Hari",
  reason: "approver",
  permissions: ["attendance.approve"],
};

const notice = {
  organizationId: "org-1",
  membershipId: "mem-1",
  attendanceRecordId: "rec-1",
  workDate: "2026-10-05",
  checkOut: new Date("2026-10-05T18:29:00.000Z"),
  timeZone: "Asia/Kolkata",
  reason: "Device was down",
  actorName: "Alice Rao",
};

describe("notifyMissedCheckoutSubmitted", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("tells the reporting manager and the admins, with the day, the entered time, and the reason", async () => {
    mockAudience.mockResolvedValue([approver, manager, admin]);

    await notifyMissedCheckoutSubmitted(notice);

    expect(mockAudience).toHaveBeenCalledWith(expect.anything(), {
      organizationId: "org-1",
      subjectMembershipId: "mem-1",
      permissions: ["attendance.approve"],
      includeDepartmentHead: false,
    });
    expect(mockNotifySafely).toHaveBeenCalledTimes(1);
    const sent = mockNotifySafely.mock.calls[0]![0];
    expect(sent.recipients).toEqual([manager, admin]);
    expect(sent.emailVars).toMatchObject({ workDate: "5 Oct 2026", checkOutTime: "11:59 PM" });
    // What the employee typed stays in the app, not in email.
    expect(JSON.stringify(sent.emailVars)).not.toContain("Device was down");
    expect(sent.eventKey).toBe("attendance.missed_checkout:rec-1");
    expect(sent.linkPath).toBeNull();
    expect(sent.content()).toEqual({
      title: "Alice Rao entered a missed check-out",
      body: "Check-out for 5 Oct 2026 entered as 11:59 PM. Reason: Device was down",
    });
  });

  it("leaves the reason out when the employee gave none", async () => {
    mockAudience.mockResolvedValue([manager]);

    await notifyMissedCheckoutSubmitted({ ...notice, reason: null });

    expect(mockNotifySafely.mock.calls[0]![0].content().body).toBe(
      "Check-out for 5 Oct 2026 entered as 11:59 PM.",
    );
  });

  it("falls back to attendance approvers when there is no manager or admin", async () => {
    mockAudience.mockResolvedValue([approver]);

    await notifyMissedCheckoutSubmitted(notice);

    expect(mockNotifySafely.mock.calls[0]![0].recipients).toEqual([approver]);
  });

  it("sends nothing when nobody can review it", async () => {
    mockAudience.mockResolvedValue([]);

    await notifyMissedCheckoutSubmitted(notice);

    expect(mockNotifySafely).not.toHaveBeenCalled();
  });
});
