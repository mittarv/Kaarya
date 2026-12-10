import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  settings: vi.fn(),
  settingsUpdate: vi.fn(),
  leaveTypes: vi.fn(),
  unpaidTypeFind: vi.fn(),
  unpaidTypeUpsert: vi.fn(),
  activityFind: vi.fn(),
  activityCreate: vi.fn(),
  activityClaim: vi.fn(),
  activityUpdate: vi.fn(),
  members: vi.fn(),
  leaveRequests: vi.fn(),
  createRequest: vi.fn(),
}));

vi.mock("../../config/env.js", () => ({ env: {} }));
vi.mock("../../lib/prisma.js", () => {
  return {
    Prisma: { PrismaClientKnownRequestError: class extends Error {} },
    prisma: {
      leaveByEmailSettings: { findUnique: db.settings, update: db.settingsUpdate },
      leaveType: {
        findMany: db.leaveTypes,
        findFirst: db.unpaidTypeFind,
        upsert: db.unpaidTypeUpsert,
      },
      leaveByEmailMessage: {
        findUnique: db.activityFind,
        create: db.activityCreate,
        updateMany: db.activityClaim,
        update: db.activityUpdate,
      },
      membership: { findMany: db.members },
      leaveRequest: { findMany: db.leaveRequests },
    },
  };
});
vi.mock("./leave.service.js", () => ({
  createRequest: db.createRequest,
  holidayDatesInRange: vi.fn(),
  workingDaysForMember: vi.fn(),
}));
vi.mock("../../lib/notification-recipients.js", () => ({
  resolveSubjectAudience: vi.fn().mockResolvedValue([]),
}));
vi.mock("../notifications/notification.service.js", () => ({
  notifySafely: vi.fn().mockResolvedValue(undefined),
}));

import { HttpError } from "../../lib/http.js";
import { LEAVE_MESSAGES } from "./leave.constants.js";
import { holidayDatesInRange, workingDaysForMember } from "./leave.service.js";
import { receiveDirectLeaveEmail, saveLeaveByEmailSettings } from "./leave-by-email.service.js";

const source = (
  subject: string,
  body: string,
  options: {
    to?: string;
    date?: string;
    contentType?: string;
  } = {},
) =>
  Buffer.from(
    [
      "Message-ID: <group-test@example.com>",
      `Date: ${options.date ?? "Tue, 01 Dec 2026 09:00:00 +0530"}`,
      "From: Employee <employee@example.com>",
      `To: ${options.to ?? "private@inbound.test.example"}`,
      `Subject: ${subject}`,
      `Content-Type: ${options.contentType ?? "text/plain"}; charset=utf-8`,
      "",
      body,
    ].join("\r\n"),
  );

describe("direct leave email delivery", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.settings.mockResolvedValue({
      sourceMode: "group",
      aliasAddress: "leave@example.com",
      inboundAddress: "private@inbound.test.example",
      entity: { timezone: "Asia/Kolkata", modules: [{ enabled: true }] },
    });
    db.leaveTypes.mockResolvedValue([]);
    db.activityFind.mockResolvedValue(null);
    db.activityCreate.mockImplementation(async ({ data }) => ({ id: "activity-1", ...data }));
    db.activityClaim.mockResolvedValue({ count: 1 });
    db.activityUpdate.mockResolvedValue({});
    db.settingsUpdate.mockResolvedValue({});
    db.members.mockResolvedValue([]);
    db.leaveRequests.mockResolvedValue([]);
    db.createRequest.mockResolvedValue({ id: "leave-req-1" });
    db.unpaidTypeFind.mockResolvedValue(null);
    db.unpaidTypeUpsert.mockResolvedValue({ id: "email-lop", paid: false });
  });

  it("records unassigned EMAIL_LOP only after the paid balance is exhausted", async () => {
    db.leaveTypes.mockResolvedValue([
      { id: "sick-1", name: "Sick Leave", status: "active", compOff: false, code: "SL" },
    ]);
    db.members.mockResolvedValue([
      {
        id: "member-1",
        userId: "user-1",
        user: { email: "employee@example.com", firstName: "Emp", lastName: "One" },
      },
    ]);
    db.createRequest
      .mockRejectedValueOnce(new HttpError(409, LEAVE_MESSAGES.insufficientBalance))
      .mockRejectedValueOnce(new HttpError(409, LEAVE_MESSAGES.insufficientBalance))
      .mockResolvedValueOnce({ id: "unpaid-request" });
    vi.mocked(workingDaysForMember).mockResolvedValue([0, 1, 2, 3, 4, 5, 6]);
    vi.mocked(holidayDatesInRange).mockResolvedValue(new Set());

    await receiveDirectLeaveEmail({
      organizationId: "entity-1",
      source: source("OOO", "I am on sick leave tomorrow"),
      receivedAt: new Date("2026-12-01T12:00:00Z"),
    });

    expect(db.createRequest).toHaveBeenCalledTimes(3);
    expect(db.createRequest).toHaveBeenLastCalledWith(
      expect.objectContaining({
        leaveTypeId: "email-lop",
        allowUnassignedUnpaid: true,
      }),
    );
    expect(db.activityUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ result: "processed", leaveRequestIds: ["unpaid-request"] }),
      }),
    );
  });

  it("records non-leave group traffic as skipped instead of claiming success", async () => {
    const accepted = await receiveDirectLeaveEmail({
      organizationId: "entity-1",
      source: source("Hello", "A general message"),
      receivedAt: new Date("2026-12-01T12:00:00Z"),
    });
    expect(accepted).toBe(true);
    expect(db.activityUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ result: "skipped" }) }),
    );
    expect(db.settingsUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ lastSyncStatus: "error" }) }),
    );
  });

  it("accepts the private group recipient and interprets today from the sent date", async () => {
    await receiveDirectLeaveEmail({
      organizationId: "entity-1",
      source: source("OOO", "I am on leave today"),
      receivedAt: new Date("2026-12-02T02:00:00Z"),
    });
    expect(db.activityCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ startDate: new Date("2026-12-01T00:00:00Z") }),
      }),
    );
    expect(db.members).toHaveBeenCalledOnce();
    expect(db.activityUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          result: "skipped",
          detail: "No active employee matches this sender address.",
        }),
      }),
    );
  });

  it("reclaims a failed message for safe reprocessing", async () => {
    db.activityFind.mockResolvedValue({
      id: "previous-attempt",
      result: "failed",
      createdAt: new Date("2026-12-01T09:00:00Z"),
    });
    await receiveDirectLeaveEmail({
      organizationId: "entity-1",
      source: source("OOO", "I am on leave today"),
      receivedAt: new Date("2026-12-01T12:00:00Z"),
    });
    expect(db.activityClaim).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: "previous-attempt", result: "failed" }),
        data: expect.objectContaining({ result: "processing" }),
      }),
    );
    expect(db.members).toHaveBeenCalledOnce();
  });

  it("rejects a temporary processing failure so the sending server can retry", async () => {
    db.members.mockRejectedValueOnce(new Error("database unavailable"));
    await expect(
      receiveDirectLeaveEmail({
        organizationId: "entity-1",
        source: source("OOO", "I am on leave today"),
        receivedAt: new Date("2026-12-01T12:00:00Z"),
      }),
    ).rejects.toThrow("database unavailable");
    expect(db.activityUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ result: "failed" }) }),
    );
    expect(db.settingsUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ lastSyncStatus: "error" }) }),
    );
  });

  it("does not report a duplicate as a new successful delivery", async () => {
    db.activityFind.mockResolvedValue({
      id: "already-processed",
      result: "processed",
      createdAt: new Date("2026-12-01T09:00:00Z"),
    });
    await receiveDirectLeaveEmail({
      organizationId: "entity-1",
      source: source("OOO", "I am on leave today"),
      receivedAt: new Date("2026-12-01T12:00:00Z"),
    });
    expect(db.activityClaim).not.toHaveBeenCalled();
    expect(db.members).not.toHaveBeenCalled();
    expect(db.settingsUpdate).not.toHaveBeenCalled();
  });

  it("allows same-day leave sent before midnight and delivered after midnight", async () => {
    db.leaveTypes.mockResolvedValue([
      { id: "sick-1", name: "Sick Leave", status: "active", compOff: false, code: "SL" },
    ]);
    db.members.mockResolvedValue([
      {
        id: "member-1",
        userId: "user-1",
        user: { email: "employee@example.com", firstName: "Emp", lastName: "One" },
      },
    ]);

    await receiveDirectLeaveEmail({
      organizationId: "entity-1",
      source: source("OOO", "I am on leave today", {
        date: "Mon, 30 Nov 2026 23:55:00 +0530",
      }),
      receivedAt: new Date("2026-12-01T00:05:00+05:30"),
    });

    expect(db.createRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        membershipId: "member-1",
        leaveTypeId: "sick-1",
        startDate: "2026-11-30",
        endDate: "2026-11-30",
      }),
    );
    expect(db.activityUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          result: "processed",
          leaveRequestIds: ["leave-req-1"],
        }),
      }),
    );
  });

  it("detects structured fields in HTML-only emails without subject leave keywords", async () => {
    db.leaveTypes.mockResolvedValue([
      { id: "casual-1", name: "Casual Leave", status: "active", compOff: false, code: "CL" },
      { id: "sick-1", name: "Sick Leave", status: "active", compOff: false, code: "SL" },
    ]);
    db.members.mockResolvedValue([
      {
        id: "member-1",
        userId: "user-1",
        user: { email: "employee@example.com", firstName: "Emp", lastName: "One" },
      },
    ]);

    await receiveDirectLeaveEmail({
      organizationId: "entity-1",
      source: source("Update", "<div>Leave type: Casual Leave</div><div>Dates: tomorrow</div>", {
        contentType: "text/html",
      }),
      receivedAt: new Date("2026-12-01T12:00:00Z"),
    });

    expect(db.createRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        membershipId: "member-1",
        leaveTypeId: "casual-1",
        startDate: "2026-12-02",
        endDate: "2026-12-02",
      }),
    );
    expect(db.activityUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ result: "processed" }),
      }),
    );
  });

  it("accepts natural leave phrasing in the body without subject keywords", async () => {
    db.leaveTypes.mockResolvedValue([
      { id: "sick-1", name: "Sick Leave", status: "active", compOff: false, code: "SL" },
    ]);
    db.members.mockResolvedValue([
      {
        id: "member-1",
        userId: "user-1",
        user: { email: "employee@example.com", firstName: "Emp", lastName: "One" },
      },
    ]);

    await receiveDirectLeaveEmail({
      organizationId: "entity-1",
      source: source("Heads up", "I will be away tomorrow"),
      receivedAt: new Date("2026-12-01T12:00:00Z"),
    });

    expect(db.createRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        membershipId: "member-1",
        leaveTypeId: "sick-1",
        startDate: "2026-12-02",
        endDate: "2026-12-02",
      }),
    );
    expect(db.activityUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ result: "processed" }),
      }),
    );
  });

  it("returns an actionable 400 error when saving group mode without an inbound domain", async () => {
    db.settings.mockResolvedValue(null);
    await expect(
      saveLeaveByEmailSettings("entity-1", {
        sourceMode: "group",
        aliasAddress: "leave@example.com",
      }),
    ).rejects.toMatchObject({
      status: 400,
      message:
        "The Kaarya mail receiver domain is not configured yet. Ask the instance operator to set LEAVE_EMAIL_INBOUND_DOMAIN.",
    });
  });
});
