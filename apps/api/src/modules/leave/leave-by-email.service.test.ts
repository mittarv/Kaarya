import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  settings: vi.fn(),
  settingsUpsert: vi.fn(),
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
  imapClient: {
    usable: true,
    connect: vi.fn(),
    mailboxOpen: vi.fn(),
    logout: vi.fn(),
  },
}));

vi.mock("../../lib/prisma.js", () => ({
  Prisma: { PrismaClientKnownRequestError: class extends Error {} },
  prisma: {
    leaveByEmailSettings: { findUnique: db.settings, upsert: db.settingsUpsert },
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
}));
vi.mock("./leave.service.js", () => ({
  createRequest: db.createRequest,
  holidayDatesInRange: vi.fn(),
  workingDaysForMember: vi.fn(),
}));
vi.mock("./leave-by-email.imap.js", () => ({
  createLeaveImapClient: vi.fn(async () => db.imapClient),
}));
vi.mock("./leave-by-email.auth.js", () => ({
  verifyLeaveEmailAuth: vi.fn().mockResolvedValue({ ok: true }),
}));
vi.mock("../../lib/crypto.js", () => ({
  encryptSecret: vi.fn((value: string) => `enc:${value}`),
  decryptSecret: vi.fn((value: string) => value.replace(/^enc:/, "")),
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
import {
  processLeaveEmailMessage,
  safeLeaveByEmailSettings,
  saveLeaveByEmailSettings,
} from "./leave-by-email.service.js";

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
      "Message-ID: <imap-test@example.com>",
      `Date: ${options.date ?? "Tue, 01 Dec 2026 09:00:00 +0530"}`,
      "From: Employee <employee@example.com>",
      `To: ${options.to ?? "leaves@example.com"}`,
      `Subject: ${subject}`,
      `Content-Type: ${options.contentType ?? "text/plain"}; charset=utf-8`,
      "",
      body,
    ].join("\r\n"),
  );

describe("leave by email message processing and setup", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.settings.mockResolvedValue(null);
    db.settingsUpsert.mockImplementation(async ({ create }) => create);
    db.leaveTypes.mockResolvedValue([]);
    db.activityFind.mockResolvedValue(null);
    db.activityCreate.mockImplementation(async ({ data }) => ({ id: "activity-1", ...data }));
    db.activityClaim.mockResolvedValue({ count: 1 });
    db.activityUpdate.mockResolvedValue({});
    db.members.mockResolvedValue([]);
    db.leaveRequests.mockResolvedValue([]);
    db.createRequest.mockResolvedValue({ id: "leave-req-1" });
    db.unpaidTypeFind.mockResolvedValue(null);
    db.unpaidTypeUpsert.mockResolvedValue({ id: "email-lop", paid: false });
    db.imapClient.connect.mockResolvedValue(undefined);
    db.imapClient.mailboxOpen.mockResolvedValue({ uidValidity: 123, uidNext: 45 });
    db.imapClient.logout.mockResolvedValue(undefined);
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

    await processLeaveEmailMessage({
      organizationId: "entity-1",
      timezone: "Asia/Kolkata",
      aliasAddress: "leaves@example.com",
      leaveTypes: [
        { id: "sick-1", name: "Sick Leave", status: "active", compOff: false, code: "SL" },
      ],
      uidValidity: 10,
      uid: 1,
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

  it("interprets today from the sent date and skips unknown senders", async () => {
    await processLeaveEmailMessage({
      organizationId: "entity-1",
      timezone: "Asia/Kolkata",
      aliasAddress: "leaves@example.com",
      leaveTypes: [],
      uidValidity: 10,
      uid: 2,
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
    await processLeaveEmailMessage({
      organizationId: "entity-1",
      timezone: "Asia/Kolkata",
      aliasAddress: "leaves@example.com",
      leaveTypes: [],
      uidValidity: 10,
      uid: 3,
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

  it("records failed status when processing throws", async () => {
    db.members.mockRejectedValueOnce(new Error("database unavailable"));
    await expect(
      processLeaveEmailMessage({
        organizationId: "entity-1",
        timezone: "Asia/Kolkata",
        aliasAddress: "leaves@example.com",
        leaveTypes: [],
        uidValidity: 10,
        uid: 4,
        source: source("OOO", "I am on leave today"),
        receivedAt: new Date("2026-12-01T12:00:00Z"),
      }),
    ).rejects.toThrow("database unavailable");
    expect(db.activityUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ result: "failed" }) }),
    );
  });

  it("does not reprocess a duplicate message", async () => {
    db.activityFind.mockResolvedValue({
      id: "already-processed",
      result: "processed",
      createdAt: new Date("2026-12-01T09:00:00Z"),
    });
    const result = await processLeaveEmailMessage({
      organizationId: "entity-1",
      timezone: "Asia/Kolkata",
      aliasAddress: "leaves@example.com",
      leaveTypes: [],
      uidValidity: 10,
      uid: 5,
      source: source("OOO", "I am on leave today"),
      receivedAt: new Date("2026-12-01T12:00:00Z"),
    });
    expect(result).toBe("duplicate");
    expect(db.activityClaim).not.toHaveBeenCalled();
    expect(db.members).not.toHaveBeenCalled();
  });

  it("allows same-day leave sent before midnight and delivered after midnight", async () => {
    const leaveTypes = [
      { id: "sick-1", name: "Sick Leave", status: "active", compOff: false, code: "SL" },
    ];
    db.members.mockResolvedValue([
      {
        id: "member-1",
        userId: "user-1",
        user: { email: "employee@example.com", firstName: "Emp", lastName: "One" },
      },
    ]);

    await processLeaveEmailMessage({
      organizationId: "entity-1",
      timezone: "Asia/Kolkata",
      aliasAddress: "leaves@example.com",
      leaveTypes,
      uidValidity: 10,
      uid: 6,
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
  });

  it("detects structured fields in HTML-only emails without subject leave keywords", async () => {
    const leaveTypes = [
      { id: "casual-1", name: "Casual Leave", status: "active", compOff: false, code: "CL" },
      { id: "sick-1", name: "Sick Leave", status: "active", compOff: false, code: "SL" },
    ];
    db.members.mockResolvedValue([
      {
        id: "member-1",
        userId: "user-1",
        user: { email: "employee@example.com", firstName: "Emp", lastName: "One" },
      },
    ]);

    await processLeaveEmailMessage({
      organizationId: "entity-1",
      timezone: "Asia/Kolkata",
      aliasAddress: "leaves@example.com",
      leaveTypes,
      uidValidity: 10,
      uid: 7,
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
  });

  it("tests the IMAP connection and folder before saving settings", async () => {
    await saveLeaveByEmailSettings("entity-1", {
      aliasAddress: "leaves@example.com",
      host: "imap.gmail.com",
      port: 993,
      username: "hr-inbox@example.com",
      folder: "Leave",
      password: "app-password",
    });

    expect(db.imapClient.connect).toHaveBeenCalledOnce();
    expect(db.imapClient.mailboxOpen).toHaveBeenCalledWith("Leave");
    expect(db.settingsUpsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          aliasAddress: "leaves@example.com",
          imapHost: "imap.gmail.com",
          imapUsername: "hr-inbox@example.com",
          imapFolder: "Leave",
          imapPasswordCipher: "enc:app-password",
          imapUidValidity: 123,
          imapLastUid: 44,
        }),
      }),
    );
  });

  it("reports legacy empty IMAP rows as unconfigured", () => {
    expect(
      safeLeaveByEmailSettings({
        aliasAddress: "leaves@example.com",
        imapHost: "",
        imapPort: 993,
        imapUsername: "",
        imapFolder: "INBOX",
        imapPasswordCipher: "",
        lastSyncAt: null,
        lastSyncStatus: "never",
        lastSyncError: null,
      }),
    ).toMatchObject({ configured: false, isPasswordConfigured: false });
  });
});
