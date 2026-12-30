import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  settingsFindMany: vi.fn(),
  settingsUpdate: vi.fn(),
  settingsUpdateMany: vi.fn(),
  executeRaw: vi.fn(),
  leaveTypes: vi.fn(),
  activityFind: vi.fn(),
  activityClaim: vi.fn(),
  activityCreate: vi.fn(),
  activityUpdate: vi.fn(),
  members: vi.fn(),
  leaveRequests: vi.fn(),
  createRequest: vi.fn(),
  createLeaveImapClient: vi.fn(),
  verifyLeaveEmailAuth: vi.fn(),
  decryptSecret: vi.fn(),
  messages: [] as Array<{ uid: number; source: Buffer; internalDate?: Date }>,
  lockRelease: vi.fn(),
  getMailboxLock: vi.fn(),
  logout: vi.fn(),
  search: vi.fn(),
  fetch: vi.fn(),
}));

vi.mock("../../config/env.js", () => ({ env: {} }));
vi.mock("../../lib/prisma.js", () => ({
  Prisma: { PrismaClientKnownRequestError: class extends Error {} },
  prisma: {
    $executeRaw: mocks.executeRaw,
    leaveByEmailSettings: {
      findMany: mocks.settingsFindMany,
      update: mocks.settingsUpdate,
      updateMany: mocks.settingsUpdateMany,
    },
    leaveType: { findMany: mocks.leaveTypes },
    leaveByEmailMessage: {
      findUnique: mocks.activityFind,
      updateMany: mocks.activityClaim,
      create: mocks.activityCreate,
      update: mocks.activityUpdate,
    },
    membership: { findMany: mocks.members },
    leaveRequest: { findMany: mocks.leaveRequests },
  },
}));
vi.mock("../../lib/crypto.js", () => ({
  encryptSecret: vi.fn(),
  decryptSecret: mocks.decryptSecret,
}));
vi.mock("./leave.service.js", () => ({
  createRequest: mocks.createRequest,
  holidayDatesInRange: vi.fn(),
  workingDaysForMember: vi.fn(),
}));
vi.mock("../../lib/notification-recipients.js", () => ({
  resolveSubjectAudience: vi.fn().mockResolvedValue([]),
}));
vi.mock("../notifications/notification.service.js", () => ({
  notifySafely: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("./leave-by-email.imap.js", () => ({
  createLeaveImapClient: mocks.createLeaveImapClient,
}));
vi.mock("./leave-by-email.auth.js", () => ({
  verifyLeaveEmailAuth: mocks.verifyLeaveEmailAuth,
}));

import { pollLeaveByEmailInboxes } from "./leave-by-email.service.js";

const buildEmail = (options: { messageId: string; to: string; subject: string; body: string }) =>
  Buffer.from(
    [
      `Message-ID: <${options.messageId}>`,
      "Date: Tue, 01 Dec 2026 09:00:00 +0530",
      "From: Employee <employee@example.com>",
      `To: ${options.to}`,
      `Subject: ${options.subject}`,
      "Content-Type: text/plain; charset=utf-8",
      "",
      options.body,
    ].join("\r\n"),
  );

describe("IMAP mailbox leave polling", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.messages = [];
    mocks.decryptSecret.mockReturnValue("app-password");
    mocks.executeRaw.mockResolvedValue(1);
    mocks.settingsUpdate.mockResolvedValue({});
    mocks.settingsUpdateMany.mockResolvedValue({ count: 1 });
    mocks.leaveTypes.mockResolvedValue([
      { id: "sick-1", name: "Sick Leave", status: "active", compOff: false, code: "SL" },
    ]);
    mocks.members.mockResolvedValue([
      {
        id: "member-1",
        userId: "user-1",
        user: { email: "employee@example.com", firstName: "Emp", lastName: "One" },
      },
    ]);
    mocks.leaveRequests.mockResolvedValue([]);
    mocks.createRequest.mockResolvedValue({ id: "leave-req-1" });
    mocks.activityFind.mockResolvedValue(null);
    mocks.activityClaim.mockResolvedValue({ count: 1 });
    mocks.activityCreate.mockImplementation(async ({ data }) => ({ id: "activity-1", ...data }));
    mocks.activityUpdate.mockResolvedValue({});
    mocks.lockRelease.mockReturnValue(undefined);
    mocks.getMailboxLock.mockResolvedValue({ release: mocks.lockRelease });
    mocks.logout.mockResolvedValue(undefined);

    mocks.settingsFindMany.mockResolvedValue([
      {
        entityId: "entity-1",
        aliasAddress: "leave@example.com",
        imapHost: "imap.gmail.com",
        imapPort: 993,
        imapUsername: "shared@example.com",
        imapFolder: "Leave",
        imapPasswordCipher: "cipher",
        imapUidValidity: 100,
        imapLastUid: 10,
        entity: { timezone: "Asia/Kolkata", modules: [{ enabled: true }] },
      },
    ]);

    mocks.search.mockImplementation(async (query: { or?: Array<{ to?: string; cc?: string }> }) => {
      const addresses = (query.or ?? [])
        .flatMap((part) => [part.to, part.cc])
        .filter((address): address is string => Boolean(address))
        .map((address) => address.toLowerCase());
      return mocks.messages
        .filter((message) => {
          const header = message.source.toString().toLowerCase();
          return addresses.some(
            (address) => header.includes(`to: ${address}`) || header.includes(`cc: ${address}`),
          );
        })
        .map((message) => message.uid);
    });
    mocks.fetch.mockImplementation(async function* (
      range: number[],
      query?: { envelope?: boolean; source?: boolean },
    ) {
      const wanted = new Set(range);
      for (const message of mocks.messages) {
        if (!wanted.has(message.uid)) continue;
        if (query?.envelope && !query.source) {
          const text = message.source.toString();
          const read = (header: string) => {
            const line = text.match(new RegExp(`^${header}: (.+)$`, "im"))?.[1] ?? "";
            return line.match(/<([^>]+)>/)?.[1] ?? line.match(/[^\s,]+@[^\s,]+/)?.[0] ?? "";
          };
          yield {
            uid: message.uid,
            envelope: {
              to: read("To") ? [{ address: read("To") }] : [],
              cc: read("Cc") ? [{ address: read("Cc") }] : [],
            },
          };
          continue;
        }
        yield message;
      }
    });
    mocks.createLeaveImapClient.mockImplementation(async () => ({
      usable: true,
      connect: vi.fn().mockResolvedValue(undefined),
      getMailboxLock: mocks.getMailboxLock,
      mailbox: { uidValidity: 100, uidNext: Math.max(20, ...mocks.messages.map((m) => m.uid + 1)) },
      search: mocks.search,
      fetch: mocks.fetch,
      logout: mocks.logout,
    }));
  });

  it("opens the configured IMAP folder, verifies DKIM/DMARC, and creates leave", async () => {
    mocks.verifyLeaveEmailAuth.mockResolvedValue({ ok: true });
    mocks.messages = [
      {
        uid: 11,
        internalDate: new Date("2026-12-01T09:00:00+05:30"),
        source: buildEmail({
          messageId: "ok-1@example.com",
          to: "leave@example.com",
          subject: "Sick leave today",
          body: "Taking leave today.",
        }),
      },
    ];

    await pollLeaveByEmailInboxes({ force: true });

    expect(mocks.createLeaveImapClient).toHaveBeenCalledWith(
      expect.objectContaining({
        host: "imap.gmail.com",
        port: 993,
        username: "shared@example.com",
        folder: "Leave",
      }),
    );
    expect(mocks.getMailboxLock).toHaveBeenCalledWith("Leave");
    expect(mocks.verifyLeaveEmailAuth).toHaveBeenCalledTimes(1);
    expect(mocks.createRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        membershipId: "member-1",
        leaveTypeId: "sick-1",
        startDate: "2026-12-01",
      }),
    );
    expect(mocks.settingsUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ imapLastUid: 11 }),
      }),
    );
    expect(mocks.settingsUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ lastSyncStatus: "success", lastSyncError: null }),
      }),
    );
  });

  it("skips unauthenticated emails and records reason without creating leave", async () => {
    mocks.verifyLeaveEmailAuth.mockResolvedValue({ ok: false });
    mocks.messages = [
      {
        uid: 12,
        source: buildEmail({
          messageId: "bad-auth@example.com",
          to: "leave@example.com",
          subject: "Sick leave today",
          body: "Spoofed email",
        }),
      },
    ];

    await pollLeaveByEmailInboxes({ force: true });

    expect(mocks.createRequest).not.toHaveBeenCalled();
    expect(mocks.activityUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          result: "skipped",
          detail: "This email did not pass sender authentication (DKIM/DMARC).",
        }),
      }),
    );
    expect(mocks.settingsUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ imapLastUid: 12 }),
      }),
    );
    expect(mocks.settingsUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ lastSyncStatus: "error" }),
      }),
    );
  });

  it("does not advance imapLastUid or lock out retry when auth has a temporary error", async () => {
    mocks.verifyLeaveEmailAuth.mockResolvedValue({ ok: false, temporaryError: true });
    mocks.messages = [
      {
        uid: 13,
        source: buildEmail({
          messageId: "temp-err@example.com",
          to: "leave@example.com",
          subject: "Sick leave today",
          body: "Taking leave today",
        }),
      },
    ];

    await pollLeaveByEmailInboxes({ force: true });

    expect(mocks.activityCreate).not.toHaveBeenCalled();
    expect(mocks.createRequest).not.toHaveBeenCalled();
    expect(mocks.settingsUpdateMany).not.toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ imapLastUid: 13 }),
      }),
    );
    expect(mocks.settingsUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ lastSyncStatus: "error" }),
      }),
    );
  });

  it("silently ignores shared-inbox mail not addressed to aliasAddress without setting sync error", async () => {
    mocks.messages = [
      {
        uid: 14,
        source: buildEmail({
          messageId: "newsletter@example.com",
          to: "shared@example.com",
          subject: "Monthly newsletter",
          body: "Unrelated email in inbox",
        }),
      },
    ];

    await pollLeaveByEmailInboxes({ force: true });

    expect(mocks.search).toHaveBeenCalledWith(
      expect.objectContaining({
        or: [{ to: "leave@example.com" }, { cc: "leave@example.com" }],
      }),
      { uid: true },
    );
    expect(mocks.fetch).not.toHaveBeenCalled();
    expect(mocks.verifyLeaveEmailAuth).not.toHaveBeenCalled();
    expect(mocks.activityCreate).not.toHaveBeenCalled();
    expect(mocks.createRequest).not.toHaveBeenCalled();
    expect(mocks.settingsUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ imapLastUid: 19 }),
      }),
    );
    expect(mocks.settingsUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ lastSyncStatus: "success", lastSyncError: null }),
      }),
    );
  });

  it("does not download a body when search only substring-matches the leave address", async () => {
    mocks.messages = [
      {
        uid: 16,
        source: buildEmail({
          messageId: "near@example.com",
          to: "sickleave@example.com",
          subject: "Not leave",
          body: "This body must stay on the server.",
        }),
      },
    ];
    mocks.search.mockResolvedValue([16]);

    await pollLeaveByEmailInboxes({ force: true });

    const sourceFetches = mocks.fetch.mock.calls.filter((call) => call[1]?.source === true);
    expect(sourceFetches).toHaveLength(0);
    expect(mocks.fetch).toHaveBeenCalledWith([16], { uid: true, envelope: true }, { uid: true });
    expect(mocks.createRequest).not.toHaveBeenCalled();
    expect(mocks.verifyLeaveEmailAuth).not.toHaveBeenCalled();
  });

  it("advances past a full batch of partial matches with more mail waiting", async () => {
    const source = buildEmail({
      messageId: "unrelated@example.com",
      to: "sickleave@example.com",
      subject: "Unrelated mail",
      body: "Private",
    });
    mocks.messages = Array.from({ length: 26 }, (_, index) => ({ uid: 11 + index, source }));
    mocks.search.mockResolvedValue(mocks.messages.map((message) => message.uid));

    await pollLeaveByEmailInboxes({ force: true });

    expect(mocks.fetch.mock.calls.some(([, query]) => query.source)).toBe(false);
    expect(mocks.settingsUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ imapLastUid: 35 }) }),
    );
  });

  it("downloads leave-address mail and leaves personal mail in the same inbox unread", async () => {
    mocks.verifyLeaveEmailAuth.mockResolvedValue({ ok: true });
    mocks.messages = [
      {
        uid: 14,
        source: buildEmail({
          messageId: "personal@example.com",
          to: "shared@example.com",
          subject: "Personal note",
          body: "Please ignore this.",
        }),
      },
      {
        uid: 15,
        source: buildEmail({
          messageId: "group@example.com",
          to: "leave@example.com",
          subject: "Sick leave today",
          body: "Taking leave today.",
        }),
      },
    ];

    await pollLeaveByEmailInboxes({ force: true });

    expect(mocks.fetch).toHaveBeenCalledWith([15], expect.any(Object), { uid: true });
    expect(mocks.createRequest).toHaveBeenCalledTimes(1);
  });

  it("forces a check only for the entity whose mailbox was just saved", async () => {
    const mailbox = {
      imapHost: "imap.gmail.com",
      imapPort: 993,
      imapFolder: "Leave",
      imapPasswordCipher: "cipher",
      imapUidValidity: 100,
      imapLastUid: 10,
      entity: { timezone: "Asia/Kolkata", modules: [{ enabled: true }] },
    };
    mocks.settingsFindMany.mockResolvedValue([
      {
        ...mailbox,
        entityId: "entity-1",
        aliasAddress: "leave@example.com",
        imapUsername: "shared@example.com",
      },
      {
        ...mailbox,
        entityId: "entity-2",
        aliasAddress: "other@example.com",
        imapUsername: "other@example.com",
      },
    ]);

    await pollLeaveByEmailInboxes({ force: true, organizationId: "entity-1" });

    expect(mocks.createLeaveImapClient).toHaveBeenCalledTimes(1);
    expect(mocks.createLeaveImapClient).toHaveBeenCalledWith(
      expect.objectContaining({ username: "shared@example.com" }),
    );
  });
});
