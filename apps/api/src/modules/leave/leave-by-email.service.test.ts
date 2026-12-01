import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  settings: vi.fn(),
  settingsUpdate: vi.fn(),
  leaveTypes: vi.fn(),
  activityFind: vi.fn(),
  activityCreate: vi.fn(),
  activityClaim: vi.fn(),
  activityUpdate: vi.fn(),
  members: vi.fn(),
}));

vi.mock("../../config/env.js", () => ({ env: {} }));
vi.mock("../../lib/prisma.js", () => {
  return {
    Prisma: { PrismaClientKnownRequestError: class extends Error {} },
    prisma: {
      leaveByEmailSettings: { findUnique: db.settings, update: db.settingsUpdate },
      leaveType: { findMany: db.leaveTypes },
      leaveByEmailMessage: {
        findUnique: db.activityFind,
        create: db.activityCreate,
        updateMany: db.activityClaim,
        update: db.activityUpdate,
      },
      membership: { findMany: db.members },
    },
  };
});
vi.mock("./leave.service.js", () => ({
  createRequest: vi.fn(),
  holidayDatesInRange: vi.fn(),
  workingDaysForMember: vi.fn(),
}));

import { receiveDirectLeaveEmail } from "./leave-by-email.service.js";

const source = (subject: string, body: string, to = "private@inbound.test.example") =>
  Buffer.from(
    [
      "Message-ID: <group-test@example.com>",
      "Date: Tue, 01 Dec 2026 09:00:00 +0530",
      "From: Employee <employee@example.com>",
      `To: ${to}`,
      `Subject: ${subject}`,
      "Content-Type: text/plain; charset=utf-8",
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
});
