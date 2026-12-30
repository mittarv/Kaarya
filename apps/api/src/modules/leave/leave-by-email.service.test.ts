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
    organizationModule: { upsert: vi.fn(async () => ({})) },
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
  resolveSubjectAudience: vi.fn().mockResolvedValue([
    {
      membershipId: "admin-1",
      userId: "admin-user",
      email: "admin@example.com",
      name: "Ada Admin",
      reason: "admin",
    },
  ]),
  loadMemberRecipient: vi.fn().mockResolvedValue({
    membershipId: "member-1",
    userId: "user-1",
    email: "employee@example.com",
    name: "Employee",
    reason: "employee",
  }),
}));
vi.mock("../notifications/notification.service.js", () => ({
  notifySafely: vi.fn().mockResolvedValue(undefined),
}));

import { HttpError } from "../../lib/http.js";
import { LEAVE_MESSAGES } from "./leave.constants.js";
import { holidayDatesInRange, workingDaysForMember } from "./leave.service.js";
import { notifySafely } from "../notifications/notification.service.js";
import {
  isLeaveEmailPollDue,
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

  it("checks the mailbox at the configured times, defaulting to 11:00 and 23:00", () => {
    const at = (iso: string) => new Date(iso);
    expect(isLeaveEmailPollDue(null, "Asia/Kolkata", at("2026-12-16T05:30:00.000Z"), null)).toBe(
      true,
    );
    expect(isLeaveEmailPollDue(null, "Asia/Kolkata", at("2026-12-16T17:30:00.000Z"), null)).toBe(
      true,
    );
    expect(isLeaveEmailPollDue(null, "Asia/Kolkata", at("2026-12-16T05:29:00.000Z"), null)).toBe(
      true,
    );
    expect(
      isLeaveEmailPollDue(
        null,
        "Asia/Kolkata",
        at("2026-12-16T05:29:00.000Z"),
        at("2026-12-15T17:30:00.000Z"),
      ),
    ).toBe(false);
    expect(
      isLeaveEmailPollDue(
        ["23:00"],
        "Asia/Kolkata",
        at("2026-12-16T18:35:00.000Z"),
        at("2026-12-15T17:30:00.000Z"),
      ),
    ).toBe(true);
    expect(
      isLeaveEmailPollDue(
        ["23:00"],
        "Asia/Kolkata",
        at("2026-12-16T18:35:00.000Z"),
        at("2026-12-16T17:35:00.000Z"),
      ),
    ).toBe(false);
    expect(
      isLeaveEmailPollDue(
        null,
        "Asia/Kolkata",
        at("2026-12-16T05:30:20.000Z"),
        at("2026-12-16T05:30:05.000Z"),
      ),
    ).toBe(false);
    expect(
      isLeaveEmailPollDue(["09:15"], "Asia/Kolkata", at("2026-12-16T03:45:00.000Z"), null),
    ).toBe(true);
    expect(
      isLeaveEmailPollDue(["09:15"], "Asia/Kolkata", at("2026-12-16T05:30:00.000Z"), null),
    ).toBe(true);
    expect(
      isLeaveEmailPollDue(
        ["11:00"],
        "Asia/Kolkata",
        at("2026-12-16T05:31:00.000Z"),
        at("2026-12-15T05:30:00.000Z"),
      ),
    ).toBe(true);
    expect(
      isLeaveEmailPollDue(
        ["11:00"],
        "Asia/Kolkata",
        at("2026-12-16T05:31:00.000Z"),
        at("2026-12-16T05:30:10.000Z"),
      ),
    ).toBe(false);
    expect(
      isLeaveEmailPollDue(
        ["11:00", "23:00"],
        "Asia/Kolkata",
        at("2026-12-16T09:30:00.000Z"),
        at("2026-12-16T05:30:10.000Z"),
      ),
    ).toBe(false);
    expect(
      isLeaveEmailPollDue(
        ["11:00", "23:00"],
        "Asia/Kolkata",
        at("2026-12-16T17:31:00.000Z"),
        at("2026-12-16T05:30:10.000Z"),
      ),
    ).toBe(true);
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
    expect(notifySafely).toHaveBeenCalledTimes(2);
    const notified = vi.mocked(notifySafely).mock.calls.map((call) => call[0].recipients);
    expect(notified[0]?.map((recipient) => recipient.membershipId)).toEqual(["admin-1"]);
    expect(notified[1]?.map((recipient) => recipient.membershipId)).toEqual(["member-1"]);
  });

  it("emails the employee and files nothing when the month or leave type is missing", async () => {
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

    await processLeaveEmailMessage({
      organizationId: "entity-1",
      timezone: "Asia/Kolkata",
      aliasAddress: "leaves@example.com",
      leaveTypes: [
        { id: "sick-1", name: "Sick Leave", status: "active", compOff: false, code: "SL" },
      ],
      uidValidity: 10,
      uid: 21,
      source: source("OOO", "i am on leave from 17-21 leave type is sick", {
        date: "Wed, 16 Dec 2026 16:20:00 +0530",
      }),
      receivedAt: new Date("2026-12-16T10:50:00.000Z"),
    });

    expect(db.createRequest).not.toHaveBeenCalled();
    expect(db.activityUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          result: "skipped",
          detail: expect.stringContaining("month was not mentioned"),
          leaveRequestIds: [],
        }),
      }),
    );
    expect(notifySafely).toHaveBeenCalledTimes(1);
    expect(notifySafely).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "leave.email_incomplete",
        recipients: [expect.objectContaining({ membershipId: "member-1" })],
        content: expect.any(Function),
      }),
    );
    const content = vi.mocked(notifySafely).mock.calls[0]?.[0].content;
    expect(content?.({} as never).title).toBe("Your leave was not submitted");
    expect(content?.({} as never).body).toContain("the month was not mentioned");

    vi.mocked(notifySafely).mockClear();
    db.activityUpdate.mockClear();
    await processLeaveEmailMessage({
      organizationId: "entity-1",
      timezone: "Asia/Kolkata",
      aliasAddress: "leaves@example.com",
      leaveTypes: [
        { id: "sick-1", name: "Sick Leave", status: "active", compOff: false, code: "SL" },
      ],
      uidValidity: 10,
      uid: 22,
      source: source("OOO", "I am on leave from 17 Dec to 21 Dec"),
      receivedAt: new Date("2026-12-16T10:50:00.000Z"),
    });
    expect(db.createRequest).not.toHaveBeenCalled();
    expect(notifySafely).toHaveBeenCalledWith(
      expect.objectContaining({
        content: expect.any(Function),
      }),
    );
    const typeContent = vi.mocked(notifySafely).mock.calls[0]?.[0].content;
    expect(typeContent?.({} as never).body).toContain("the leave type was not mentioned");
  });

  it("files an explicit unpaid leave request against the entity unpaid type", async () => {
    const leaveTypes = [
      {
        id: "sick-1",
        name: "Sick Leave",
        status: "active",
        compOff: false,
        code: "SL",
        paid: true,
      },
      {
        id: "up-1",
        name: "Unpaid leaves",
        status: "active",
        compOff: false,
        code: "UP",
        paid: false,
      },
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
      uid: 28,
      source: source(
        "Leave request",
        [
          "Hi Team,",
          "I would like to request unpaid leave for personal reasons.",
          "From: 28 Dec",
          "To: 29 Dec",
          "Leave type: Unpaid Leave",
          "Thank you.",
        ].join("\n"),
        { date: "Wed, 23 Dec 2026 12:27:00 +0530" },
      ),
      receivedAt: new Date("2026-12-23T06:57:00.000Z"),
    });

    expect(db.createRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        leaveTypeId: "up-1",
        startDate: "2026-12-28",
        endDate: "2026-12-29",
        allowUnassignedUnpaid: true,
      }),
    );
    expect(db.activityUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ result: "processed", leaveRequestIds: ["leave-req-1"] }),
      }),
    );
  });

  it("creates the email unpaid type when the employee asks for unpaid leave and none is configured", async () => {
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
      leaveTypes: [
        {
          id: "sick-1",
          name: "Sick Leave",
          status: "active",
          compOff: false,
          code: "SL",
          paid: true,
        },
      ],
      uidValidity: 10,
      uid: 29,
      source: source("Leave request", "Leave type: Unpaid Leave\nFrom: 28 Dec\nTo: 29 Dec", {
        date: "Wed, 23 Dec 2026 12:27:00 +0530",
      }),
      receivedAt: new Date("2026-12-23T06:57:00.000Z"),
    });

    expect(db.unpaidTypeUpsert).toHaveBeenCalled();
    expect(db.createRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        leaveTypeId: "email-lop",
        startDate: "2026-12-28",
        endDate: "2026-12-29",
        allowUnassignedUnpaid: true,
      }),
    );
  });

  it("does not apply leave that misses the minimum notice period, and applies leave that meets it", async () => {
    const leaveTypes = [
      {
        id: "casual-1",
        name: "Casual Leave",
        status: "active",
        compOff: false,
        code: "CL",
        minNoticeDays: 10,
      },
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
      uid: 31,
      source: source("Leave request", "Leave type: Casual Leave\nDates: 23/12/2026 to 24/12/2026", {
        date: "Wed, 16 Dec 2026 16:20:00 +0530",
      }),
      receivedAt: new Date("2026-12-16T10:50:00.000Z"),
    });

    expect(db.createRequest).not.toHaveBeenCalled();
    expect(db.activityUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          result: "skipped",
          detail: expect.stringContaining("minimum notice period for Casual Leave is 10 days"),
          leaveRequestIds: [],
        }),
      }),
    );
    expect(notifySafely).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "leave.email_notice",
        recipients: [expect.objectContaining({ membershipId: "member-1" })],
      }),
    );
    const rejected = vi.mocked(notifySafely).mock.calls[0]?.[0].content;
    expect(rejected?.({} as never).title).toBe("Your leave was not applied");
    expect(rejected?.({} as never).body).toBe(
      "Leave for 2026-12-23 to 2026-12-24 was not applied because the minimum notice period for Casual Leave is 10 days. Please contact HR if you still need this time off.",
    );

    vi.mocked(notifySafely).mockClear();
    db.createRequest.mockClear();
    db.activityUpdate.mockClear();
    await processLeaveEmailMessage({
      organizationId: "entity-1",
      timezone: "Asia/Kolkata",
      aliasAddress: "leaves@example.com",
      leaveTypes,
      uidValidity: 10,
      uid: 32,
      source: source("Leave request", "Leave type: Casual Leave\nDates: 26/12/2026 to 27/12/2026", {
        date: "Wed, 16 Dec 2026 16:20:00 +0530",
      }),
      receivedAt: new Date("2026-12-16T10:50:00.000Z"),
    });

    expect(db.createRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        leaveTypeId: "casual-1",
        startDate: "2026-12-26",
        endDate: "2026-12-27",
      }),
    );
    expect(notifySafely).not.toHaveBeenCalled();
  });

  it("files the dates that meet notice and names the dates that do not", async () => {
    const leaveTypes = [
      {
        id: "casual-1",
        name: "Casual Leave",
        status: "active",
        compOff: false,
        code: "CL",
        minNoticeDays: 3,
      },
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
      uid: 33,
      source: source(
        "Leave request",
        "Leave type: Casual Leave\nDates: 17/12/2026 and 21/12/2026",
        { date: "Wed, 16 Dec 2026 16:20:00 +0530" },
      ),
      receivedAt: new Date("2026-12-16T10:50:00.000Z"),
    });

    expect(db.createRequest).toHaveBeenCalledTimes(1);
    expect(db.createRequest).toHaveBeenCalledWith(
      expect.objectContaining({ startDate: "2026-12-21", endDate: "2026-12-21" }),
    );
    const notice = vi.mocked(notifySafely).mock.calls[0]?.[0].content;
    expect(notice?.({} as never).title).toBe("Part of your leave was not applied");
    expect(notice?.({} as never).body).toBe(
      "Leave for 2026-12-21 was applied. Leave for 2026-12-17 was not applied because the minimum notice period for Casual Leave is 3 days. Please contact HR if you still need this time off.",
    );
  });

  it("does not file leave when the email never names a date", async () => {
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
      leaveTypes: [
        { id: "casual-1", name: "Casual Leave", status: "active", compOff: false, code: "CL" },
      ],
      uidValidity: 10,
      uid: 34,
      source: source("Question", "Could you send me the Casual Leave policy?"),
      receivedAt: new Date("2026-12-16T10:50:00.000Z"),
    });

    expect(db.createRequest).not.toHaveBeenCalled();
    const notice = vi.mocked(notifySafely).mock.calls[0]?.[0].content;
    expect(notice?.({} as never).body).toContain("the date was not mentioned");
  });

  it("saves a multipart reason once", async () => {
    db.members.mockResolvedValue([
      {
        id: "member-1",
        userId: "user-1",
        user: { email: "employee@example.com", firstName: "Emp", lastName: "One" },
      },
    ]);
    const boundary = "leave-boundary";
    const message = [
      "Message-ID: <multi@example.com>",
      "Date: Wed, 16 Dec 2026 16:20:00 +0530",
      "From: Employee <employee@example.com>",
      "To: leaves@example.com",
      "Subject: Leave request",
      `Content-Type: multipart/alternative; boundary="${boundary}"`,
      "",
      `--${boundary}`,
      "Content-Type: text/plain; charset=utf-8",
      "",
      "Leave type: Casual Leave",
      "Dates: 26/12/2026 to 27/12/2026",
      "Reason: Family appointment",
      `--${boundary}`,
      "Content-Type: text/html; charset=utf-8",
      "",
      "<p>Leave type: Casual Leave</p><p>Dates: 26/12/2026 to 27/12/2026</p><p>Reason: Family appointment</p>",
      `--${boundary}--`,
      "",
    ].join("\r\n");

    await processLeaveEmailMessage({
      organizationId: "entity-1",
      timezone: "Asia/Kolkata",
      aliasAddress: "leaves@example.com",
      leaveTypes: [
        { id: "casual-1", name: "Casual Leave", status: "active", compOff: false, code: "CL" },
      ],
      uidValidity: 10,
      uid: 35,
      source: Buffer.from(message),
      receivedAt: new Date("2026-12-16T10:50:00.000Z"),
    });

    expect(db.createRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        reason: "Family appointment",
      }),
    );
  });

  it("files each leave type once when the same email is sent as text and HTML", async () => {
    db.members.mockResolvedValue([
      {
        id: "member-1",
        userId: "user-1",
        user: { email: "employee@example.com", firstName: "Emp", lastName: "One" },
      },
    ]);
    const boundary = "leave-boundary";
    const sentence = "Casual Leave on 21 Dec and Sick Leave on 23 Dec";
    const message = [
      "Message-ID: <multi-types@example.com>",
      "Date: Wed, 16 Dec 2026 16:20:00 +0530",
      "From: Employee <employee@example.com>",
      "To: leaves@example.com",
      "Subject: Leave request",
      `Content-Type: multipart/alternative; boundary="${boundary}"`,
      "",
      `--${boundary}`,
      "Content-Type: text/plain; charset=utf-8",
      "",
      sentence,
      `--${boundary}`,
      "Content-Type: text/html; charset=utf-8",
      "",
      `<p>${sentence}</p>`,
      `--${boundary}--`,
      "",
    ].join("\r\n");

    await processLeaveEmailMessage({
      organizationId: "entity-1",
      timezone: "Asia/Kolkata",
      aliasAddress: "leaves@example.com",
      leaveTypes: [
        { id: "casual-1", name: "Casual Leave", status: "active", compOff: false, code: "CL" },
        { id: "sick-1", name: "Sick Leave", status: "active", compOff: false, code: "SL" },
      ],
      uidValidity: 10,
      uid: 36,
      source: Buffer.from(message),
      receivedAt: new Date("2026-12-16T10:50:00.000Z"),
    });

    expect(db.createRequest).toHaveBeenCalledTimes(2);
    expect(db.createRequest).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        leaveTypeId: "casual-1",
        startDate: "2026-12-21",
        endDate: "2026-12-21",
      }),
    );
    expect(db.createRequest).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        leaveTypeId: "sick-1",
        startDate: "2026-12-23",
        endDate: "2026-12-23",
      }),
    );
    expect(db.activityUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ result: "processed" }),
      }),
    );
  });

  it("files a December to January range in the next year when the year is omitted", async () => {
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
      leaveTypes: [
        { id: "casual-1", name: "Casual Leave", status: "active", compOff: false, code: "CL" },
      ],
      uidValidity: 10,
      uid: 37,
      source: source("Leave request", "Casual Leave from 30 December to 2 January", {
        date: "Wed, 16 Dec 2026 16:20:00 +0530",
      }),
      receivedAt: new Date("2026-12-16T10:50:00.000Z"),
    });

    expect(db.createRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        leaveTypeId: "casual-1",
        startDate: "2026-12-30",
        endDate: "2027-01-02",
      }),
    );
  });

  it("uses the written start year when a December range ends in January", async () => {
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
      leaveTypes: [
        { id: "casual-1", name: "Casual Leave", status: "active", compOff: false, code: "CL" },
      ],
      uidValidity: 10,
      uid: 38,
      source: source("Leave request", "Casual Leave from 30 December 2027 to 2 January", {
        date: "Wed, 16 Dec 2026 16:20:00 +0530",
      }),
      receivedAt: new Date("2026-12-16T10:50:00.000Z"),
    });

    expect(db.createRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        startDate: "2027-12-30",
        endDate: "2028-01-02",
      }),
    );
  });

  it("does not file a reversed range in the same month", async () => {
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
      leaveTypes: [
        { id: "casual-1", name: "Casual Leave", status: "active", compOff: false, code: "CL" },
      ],
      uidValidity: 10,
      uid: 39,
      source: source("Leave request", "Casual Leave from 21 December to 17 December", {
        date: "Wed, 16 Dec 2026 16:20:00 +0530",
      }),
      receivedAt: new Date("2026-12-16T10:50:00.000Z"),
    });

    expect(db.createRequest).not.toHaveBeenCalled();
    expect(db.activityUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ result: "skipped" }),
      }),
    );
  });

  it("skips that employee's weekly offs on short and long ranges", async () => {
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
    vi.mocked(workingDaysForMember).mockResolvedValue([1, 2, 3, 4, 5]);
    vi.mocked(holidayDatesInRange).mockResolvedValue(new Set(["2026-12-25"]));
    db.createRequest.mockImplementation(async (args: { startDate: string; endDate: string }) => {
      if (args.startDate !== args.endDate) {
        throw new HttpError(409, LEAVE_MESSAGES.insufficientBalance);
      }
      return { id: `req-${args.startDate}` };
    });

    await processLeaveEmailMessage({
      organizationId: "entity-1",
      timezone: "Asia/Kolkata",
      aliasAddress: "leaves@example.com",
      leaveTypes,
      uidValidity: 10,
      uid: 8,
      source: source("Leave", "Leave type: Sick Leave\nDates: 18th December to 20th December"),
      receivedAt: new Date("2026-12-01T12:00:00Z"),
    });
    const shortDays = db.createRequest.mock.calls.map((call) => call[0].startDate);
    expect(shortDays).toContain("2026-12-18");
    expect(shortDays).not.toContain("2026-12-19");
    expect(shortDays).not.toContain("2026-12-20");

    db.createRequest.mockClear();
    await processLeaveEmailMessage({
      organizationId: "entity-1",
      timezone: "Asia/Kolkata",
      aliasAddress: "leaves@example.com",
      leaveTypes,
      uidValidity: 10,
      uid: 9,
      source: source("Leave", "Leave type: Sick Leave\nDates: 21st December to 29th December"),
      receivedAt: new Date("2026-12-01T12:00:00Z"),
    });
    const longDays = db.createRequest.mock.calls.slice(1).map((call) => call[0].startDate);
    expect(longDays).toEqual([
      "2026-12-21",
      "2026-12-22",
      "2026-12-23",
      "2026-12-24",
      "2026-12-25",
      "2026-12-28",
      "2026-12-29",
    ]);
    expect(db.createRequest.mock.calls.every((call) => call[0].countHolidays === true)).toBe(true);
  });

  it("applies leave for an outside sender when the group rewrites From", async () => {
    db.members.mockResolvedValue([
      {
        id: "member-1",
        userId: "user-1",
        user: { email: "employee@example.com", firstName: "Emp", lastName: "One" },
      },
    ]);
    const message = [
      "Message-ID: <group-external@example.com>",
      "Date: Wed, 16 Dec 2026 16:20:00 +0530",
      "From: Emp One via leaves <leaves@example.com>",
      "Reply-To: Emp One <employee@example.com>",
      "X-Original-From: Emp One <employee@example.com>",
      "X-Original-Sender: employee@example.com",
      "To: leaves@example.com",
      "Subject: Sick leave",
      "Content-Type: text/plain; charset=utf-8",
      "",
      "Leave type: Sick Leave",
      "Dates: 18/12/2026",
    ].join("\r\n");

    await processLeaveEmailMessage({
      organizationId: "entity-1",
      timezone: "Asia/Kolkata",
      aliasAddress: "leaves@example.com",
      leaveTypes: [
        {
          id: "sick-1",
          name: "Sick Leave",
          status: "active",
          compOff: false,
          code: "SL",
          minNoticeDays: 0,
        },
      ],
      uidValidity: 10,
      uid: 41,
      source: Buffer.from(message),
      receivedAt: new Date("2026-12-16T10:50:00.000Z"),
    });

    expect(db.activityCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ senderEmail: "employee@example.com" }),
      }),
    );
    expect(db.createRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        membershipId: "member-1",
        leaveTypeId: "sick-1",
        startDate: "2026-12-18",
      }),
    );
  });

  it("applies leave when a rewritten message only keeps the employee on Reply-To", async () => {
    db.members.mockResolvedValue([
      {
        id: "member-1",
        userId: "user-1",
        user: { email: "employee@example.com", firstName: "Emp", lastName: "One" },
      },
    ]);
    const message = [
      "Message-ID: <group-reply-to@example.com>",
      "Date: Wed, 16 Dec 2026 16:20:00 +0530",
      "From: leaves <leaves@example.com>",
      "Reply-To: Emp One <employee@example.com>",
      "To: leaves@example.com",
      "Subject: Sick leave",
      "Content-Type: text/plain; charset=utf-8",
      "",
      "Leave type: Sick Leave",
      "Dates: 18/12/2026",
    ].join("\r\n");

    await processLeaveEmailMessage({
      organizationId: "entity-1",
      timezone: "Asia/Kolkata",
      aliasAddress: "leaves@example.com",
      leaveTypes: [
        {
          id: "sick-1",
          name: "Sick Leave",
          status: "active",
          compOff: false,
          code: "SL",
          minNoticeDays: 0,
        },
      ],
      uidValidity: 10,
      uid: 42,
      source: Buffer.from(message),
      receivedAt: new Date("2026-12-16T10:50:00.000Z"),
    });

    expect(db.createRequest).toHaveBeenCalledWith(
      expect.objectContaining({ membershipId: "member-1", startDate: "2026-12-18" }),
    );
  });

  it("does not let Reply-To choose the employee when From is someone else", async () => {
    db.members.mockResolvedValue([
      {
        id: "member-1",
        userId: "user-1",
        user: { email: "employee@example.com", firstName: "Emp", lastName: "One" },
      },
    ]);
    const message = [
      "Message-ID: <direct-spoof@example.com>",
      "Date: Wed, 16 Dec 2026 16:20:00 +0530",
      "From: Stranger <stranger@example.net>",
      "Reply-To: Emp One <employee@example.com>",
      "X-Original-From: Emp One <employee@example.com>",
      "To: leaves@example.com",
      "Subject: Sick leave",
      "Content-Type: text/plain; charset=utf-8",
      "",
      "Leave type: Sick Leave",
      "Dates: 18/12/2026",
    ].join("\r\n");

    await processLeaveEmailMessage({
      organizationId: "entity-1",
      timezone: "Asia/Kolkata",
      aliasAddress: "leaves@example.com",
      leaveTypes: [
        {
          id: "sick-1",
          name: "Sick Leave",
          status: "active",
          compOff: false,
          code: "SL",
          minNoticeDays: 0,
        },
      ],
      uidValidity: 10,
      uid: 43,
      source: Buffer.from(message),
      receivedAt: new Date("2026-12-16T10:50:00.000Z"),
    });

    expect(db.createRequest).not.toHaveBeenCalled();
    expect(db.activityUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          result: "skipped",
          detail: "No active employee matches this sender address.",
        }),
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

    expect(db.createRequest).not.toHaveBeenCalled();
    expect(db.activityCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          startDate: new Date("2026-11-30T00:00:00.000Z"),
          endDate: new Date("2026-11-30T00:00:00.000Z"),
        }),
      }),
    );
    expect(notifySafely).toHaveBeenCalledTimes(1);
    const bodies = vi
      .mocked(notifySafely)
      .mock.calls.map((call) => call[0].content({} as never).body);
    expect(bodies.join(" ")).toContain("the leave type was not mentioned");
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

  it("files a half day only when that leave type allows it", async () => {
    db.members.mockResolvedValue([
      {
        id: "member-1",
        userId: "user-1",
        user: { email: "employee@example.com", firstName: "Emp", lastName: "One" },
      },
    ]);
    const mail = (id: string) =>
      Buffer.from(
        [
          `Message-ID: <${id}@example.com>`,
          "Date: Fri, 18 Dec 2026 12:00:00 +0530",
          "From: Employee <employee@example.com>",
          "To: leaves@example.com",
          "Subject: Leave",
          "Content-Type: text/plain; charset=utf-8",
          "",
          "Leave type: Bereavement leave",
          "Date: 21 Dec 2026",
          "Half day",
        ].join("\r\n"),
      );
    const allowed = [
      {
        id: "bereavement-1",
        name: "Bereavement leave",
        status: "active",
        compOff: false,
        code: "BL",
        halfDayAllowed: true,
      },
    ];
    await processLeaveEmailMessage({
      organizationId: "entity-1",
      timezone: "Asia/Kolkata",
      aliasAddress: "leaves@example.com",
      leaveTypes: allowed,
      uidValidity: 10,
      uid: 51,
      source: mail("half-allowed"),
      receivedAt: new Date("2026-12-18T06:30:00.000Z"),
    });
    expect(db.createRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        leaveTypeId: "bereavement-1",
        startDate: "2026-12-21",
        endDate: "2026-12-21",
        startHalfDay: "am",
        endHalfDay: null,
      }),
    );

    db.createRequest.mockClear();
    await processLeaveEmailMessage({
      organizationId: "entity-1",
      timezone: "Asia/Kolkata",
      aliasAddress: "leaves@example.com",
      leaveTypes: [{ ...allowed[0], halfDayAllowed: false }],
      uidValidity: 10,
      uid: 52,
      source: mail("half-blocked"),
      receivedAt: new Date("2026-12-18T06:30:00.000Z"),
    });
    expect(db.createRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        startDate: "2026-12-21",
        startHalfDay: null,
        endHalfDay: null,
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
