import { createHash, randomUUID } from "node:crypto";
import { parseAddressHeader, simpleParser, type AddressObject } from "mailparser";
import { Prisma, prisma } from "../../lib/prisma.js";
import { decryptSecret, encryptSecret } from "../../lib/crypto.js";
import { logger } from "../../lib/logger.js";
import { HttpError } from "../../lib/http.js";
import { createRequest, workingDaysForMember } from "./leave.service.js";
import { LEAVE_MESSAGES } from "./leave.constants.js";
import { loadMemberRecipient, resolveSubjectAudience } from "../../lib/notification-recipients.js";
import { notifySafely } from "../notifications/notification.service.js";
import {
  leaveEmailRequestReason,
  parseLeaveEmailDates,
  parseLeaveEmailNote,
  parseLeaveEmailSegments,
  type EmailLeaveType,
} from "./leave-by-email.parser.js";
import { createLeaveImapClient, type LeaveMailboxConfig } from "./leave-by-email.imap.js";
import { verifyLeaveEmailAuth } from "./leave-by-email.auth.js";

const SYNC_LOCK_MS = 120_000;
const MAX_MESSAGES_PER_SYNC = 25;
const MAX_RANGE_DAYS = 366;
/** How often the process looks at the clock. Mail is read only at the configured times. */
export const LEAVE_EMAIL_POLL_TICK_MS = 30_000;
export const DEFAULT_LEAVE_EMAIL_POLL_TIMES = ["11:00", "23:00"] as const;

const POLL_TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

export const normalizeLeaveEmailPollTimes = (value: unknown) => {
  const raw = Array.isArray(value) ? value : [];
  const times = [
    ...new Set(
      raw.map((entry) => String(entry).trim()).filter((entry) => POLL_TIME_PATTERN.test(entry)),
    ),
  ].sort();
  return (times.length ? times : [...DEFAULT_LEAVE_EMAIL_POLL_TIMES]).slice(0, 2);
};

export const parseLeaveEmailPollTimes = (value: unknown) => {
  const raw = Array.isArray(value) ? value.map((entry) => String(entry).trim()) : [];
  if (raw.some((entry) => !POLL_TIME_PATTERN.test(entry))) {
    throw new HttpError(400, "Choose a valid check time.");
  }
  const times = [...new Set(raw)].sort();
  if (!times.length || times.length > 2) {
    throw new HttpError(400, "Choose one or two check times.");
  }
  if (times.length !== raw.length) {
    throw new HttpError(400, "Choose two different check times.");
  }
  return times;
};

const clockInZone = (value: Date, timeZone: string) => {
  const format = (zone: string) =>
    new Intl.DateTimeFormat("en-GB", {
      timeZone: zone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).formatToParts(value);
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = format(timeZone || "Asia/Kolkata");
  } catch {
    parts = format("UTC");
  }
  const read = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  const hour = read("hour") === "24" ? "00" : read("hour");
  return {
    day: `${read("year")}-${read("month")}-${read("day")}`,
    time: `${hour}:${read("minute")}`,
  };
};

const previousCalendarDay = (day: string) => {
  const date = new Date(`${day}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() - 1);
  return date.toISOString().slice(0, 10);
};

/**
 * True once a configured check time has arrived and that slot has not been completed.
 * A missed minute, including one from the previous local day, still runs on the next tick.
 */
export const isLeaveEmailPollDue = (
  pollTimes: unknown,
  timeZone: string | null | undefined,
  now: Date,
  lastSyncAt: Date | null,
) => {
  const times = normalizeLeaveEmailPollTimes(pollTimes);
  const zone = timeZone || "Asia/Kolkata";
  const current = clockInZone(now, zone);
  const todaySlot = times.filter((time) => time <= current.time).at(-1);
  const slotTime = todaySlot ?? times.at(-1);
  if (!slotTime) return false;
  const slotDay = todaySlot ? current.day : previousCalendarDay(current.day);
  if (!lastSyncAt) return true;
  const previous = clockInZone(lastSyncAt, zone);
  return slotDay > previous.day || (slotDay === previous.day && slotTime > previous.time);
};
const safeMailboxError = () =>
  "Could not connect to the mailbox. Check the IMAP server, username, app password, and access.";

const unpaidLeaveType = async (organizationId: string) => {
  const configured = await prisma.leaveType.findFirst({
    where: {
      organizationId,
      status: "active",
      paid: false,
      compOff: false,
      negativeBalanceAllowed: true,
    },
    orderBy: { name: "asc" },
  });
  if (configured) return configured;
  return prisma.leaveType.upsert({
    where: { organizationId_code: { organizationId, code: "EMAIL_LOP" } },
    update: { status: "active", paid: false, negativeBalanceAllowed: true },
    create: {
      organizationId,
      name: "Unpaid leave (email)",
      nameKey: "unpaid leave email",
      code: "EMAIL_LOP",
      paid: false,
      annualAllowance: 0,
      negativeBalanceAllowed: true,
    },
  });
};

const alertLeaveExhausted = async (args: {
  organizationId: string;
  membershipId: string;
  messageIdHash: string;
  employeeName: string;
  requestedType: string;
  startDate: string;
  endDate: string;
  reason: "balance" | "unnamed";
}) => {
  const [managers, employee] = await Promise.all([
    resolveSubjectAudience(prisma, {
      organizationId: args.organizationId,
      subjectMembershipId: args.membershipId,
      permissions: [
        "leave.view",
        "leave.approve",
        "leave.edit",
        "attendance.view",
        "attendance.approve",
        "attendance.edit",
      ],
      includeManager: false,
      includeDepartmentHead: false,
    }),
    loadMemberRecipient(prisma, args.organizationId, args.membershipId, "employee"),
  ]);
  const managersOnly = managers.filter((recipient) => recipient.membershipId !== args.membershipId);
  if (managersOnly.length) {
    await notifySafely({
      organizationId: args.organizationId,
      type: "leave.email_balance_exhausted",
      eventKey: `leave.email_balance_exhausted:${args.messageIdHash}:${args.startDate}`,
      actorMembershipId: args.membershipId,
      entityType: "leave_request",
      linkPath: "leave?tab=team-leave",
      recipients: managersOnly,
      email: () => true,
      content: () =>
        args.reason === "unnamed"
          ? {
              title: `Action needed: ${args.employeeName} was marked unpaid`,
              body: `${args.employeeName} reported leave from ${args.startDate} to ${args.endDate} and did not name a leave type, so the working days were recorded as unpaid leave. Please review the leave record and take any required payroll or attendance action.`,
              ctaLabel: "Review leave",
            }
          : {
              title: `Action needed: ${args.employeeName} has exhausted ${args.requestedType}`,
              body: `${args.employeeName} reported leave from ${args.startDate} to ${args.endDate}. Their ${args.requestedType} balance is insufficient, so the uncovered working days were recorded as unpaid leave. Please review the leave record and take any required payroll or attendance action.`,
              ctaLabel: "Review leave",
            },
    });
  }
  if (employee) {
    await notifySafely({
      organizationId: args.organizationId,
      type: "leave.email_balance_exhausted",
      eventKey: `leave.email_balance_exhausted:employee:${args.messageIdHash}:${args.startDate}`,
      actorMembershipId: null,
      entityType: "leave_request",
      linkPath: "leave",
      recipients: [employee],
      email: () => true,
      content: () =>
        args.reason === "unnamed"
          ? {
              title: "Your leave was recorded as unpaid",
              body: `Leave from ${args.startDate} to ${args.endDate} did not name a leave type, so the working days were recorded as unpaid leave. Weekly offs were not deducted.`,
              ctaLabel: "View leave",
            }
          : {
              title: `Your ${args.requestedType} balance was not enough`,
              body: `Leave from ${args.startDate} to ${args.endDate} could not be fully covered by ${args.requestedType}. The remaining working days were recorded as unpaid leave. Weekly offs were not deducted.`,
              ctaLabel: "View leave",
            },
    });
  }
};

const missingLeaveEmailReason = (missing: Set<"date" | "month" | "leave type">) => {
  const labels = [
    missing.has("date") ? "the date" : "",
    missing.has("month") ? "the month" : "",
    missing.has("leave type") ? "the leave type" : "",
  ].filter(Boolean);
  if (labels.length === 1) return `${labels[0]} was not mentioned`;
  if (labels.length === 2) return `${labels[0]} and ${labels[1]} were not mentioned`;
  return `${labels.slice(0, -1).join(", ")}, and ${labels.at(-1)} were not mentioned`;
};

const calendarDateInZone = (value: Date, timeZone: string) => {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(value);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
};

const daysUntil = (fromDate: string, startDate: string) =>
  Math.round(
    (Date.parse(`${startDate}T00:00:00Z`) - Date.parse(`${fromDate}T00:00:00Z`)) / 86_400_000,
  );

const noticePeriod = (days: number) => `${days} ${days === 1 ? "day" : "days"}`;

type NoticeSpan = { startDate: string; endDate: string };
type NoticeRejection = NoticeSpan & { leaveTypeName: string; minNoticeDays: number };

const formatNoticeSpan = (span: NoticeSpan) =>
  span.startDate === span.endDate ? span.startDate : `${span.startDate} to ${span.endDate}`;

const leaveNoticeMessage = (rejections: NoticeRejection[], accepted: NoticeSpan[]) => {
  const seen = new Map<string, number>();
  for (const item of rejections) {
    if (!seen.has(item.leaveTypeName)) seen.set(item.leaveTypeName, item.minNoticeDays);
  }
  const clauses = [...seen.entries()].map(
    ([name, days]) => `the minimum notice period for ${name} is ${noticePeriod(days)}`,
  );
  const because =
    clauses.length <= 1
      ? (clauses[0] ?? "the minimum notice period for this leave type was not met")
      : `${clauses.slice(0, -1).join(", ")}, and ${clauses.at(-1)}`;
  const rejectedDates = rejections.map(formatNoticeSpan).join(", ");
  const acceptedDates = accepted.map(formatNoticeSpan).join(", ");
  if (accepted.length) {
    return {
      title: "Part of your leave was not applied",
      body: `Leave for ${acceptedDates} was applied. Leave for ${rejectedDates} was not applied because ${because}. Please contact HR if you still need this time off.`,
    };
  }
  return {
    title: "Your leave was not applied",
    body: `Leave for ${rejectedDates} was not applied because ${because}. Please contact HR if you still need this time off.`,
  };
};

/** Tells the sender which dates missed the notice period, and which dates were filed. */
const alertLeaveNotice = async (args: {
  organizationId: string;
  membershipId: string;
  messageIdHash: string;
  rejections: NoticeRejection[];
  accepted: NoticeSpan[];
}) => {
  const employee = await loadMemberRecipient(
    prisma,
    args.organizationId,
    args.membershipId,
    "employee",
  );
  if (!employee || !args.rejections.length) return;
  await notifySafely({
    organizationId: args.organizationId,
    type: "leave.email_notice",
    eventKey: `leave.email_notice:${args.messageIdHash}`,
    actorMembershipId: null,
    entityType: "leave_request",
    linkPath: "leave",
    recipients: [employee],
    email: () => true,
    content: () => ({
      ...leaveNoticeMessage(args.rejections, args.accepted),
      ctaLabel: "View leave",
    }),
  });
};

/** Tells the sender the leave was not filed, and what to include when they resend it. */
const alertLeaveIncomplete = async (args: {
  organizationId: string;
  membershipId: string;
  messageIdHash: string;
  missing: Set<"date" | "month" | "leave type">;
}) => {
  const employee = await loadMemberRecipient(
    prisma,
    args.organizationId,
    args.membershipId,
    "employee",
  );
  if (!employee || !args.missing.size) return;
  const reason = missingLeaveEmailReason(args.missing);
  await notifySafely({
    organizationId: args.organizationId,
    type: "leave.email_incomplete",
    eventKey: `leave.email_incomplete:${args.messageIdHash}`,
    actorMembershipId: null,
    entityType: "leave_request",
    linkPath: "leave",
    recipients: [employee],
    email: () => true,
    content: () => ({
      title: "Your leave was not submitted",
      body: `We received your leave email, but it was not submitted because ${reason}. Nothing was added to your leave. Please send it again with the dates, the month, and the leave type. For example: "I am on leave from 17 Dec to 21 Dec. Leave type: Sick Leave."`,
      ctaLabel: "View leave",
    }),
  });
};

export type LeaveByEmailCredentials = LeaveMailboxConfig & {
  aliasAddress: string;
  pollTimes?: string[];
};

const normalizeEmail = (value: string) => value.trim().toLowerCase();

const addressesFromUnknown = (value: unknown): string[] => {
  if (value === null || value === undefined) return [];
  if (
    typeof value === "string" ||
    (Array.isArray(value) && value.every((item) => typeof item === "string"))
  ) {
    return parseAddressHeader(value as string | string[], { flatten: true })
      .value.map((item) => normalizeEmail(item.address ?? ""))
      .filter((address) => address.includes("@"));
  }
  if (Array.isArray(value)) return value.flatMap((item) => addressesFromUnknown(item));
  if (
    typeof value === "object" &&
    "value" in value &&
    Array.isArray((value as AddressObject).value)
  ) {
    return (value as AddressObject).value.flatMap((item) => {
      if (item.address)
        return [normalizeEmail(item.address)].filter((address) => address.includes("@"));
      return (item.group ?? [])
        .map((entry) => normalizeEmail(entry.address ?? ""))
        .filter((address) => address.includes("@"));
    });
  }
  return [];
};

/**
 * Internal mail keeps the employee on From. A group rewrites an outside sender so From is the
 * group address, and the employee is on the original-sender headers. Those headers count only
 * when From is the group, so a Reply-To on a direct message cannot file leave for someone else.
 */
export const leaveEmailSenderCandidates = (
  parsed: {
    from?: AddressObject;
    replyTo?: AddressObject;
    headers?: { get(name: string): unknown };
  },
  aliasAddress: string,
): string[] => {
  const alias = normalizeEmail(aliasAddress);
  const from = addressesFromUnknown(parsed.from).filter((address) => address !== alias);
  if (from.length) return [...new Set(from)];
  const original = [
    ...addressesFromUnknown(parsed.headers?.get("x-original-sender")),
    ...addressesFromUnknown(parsed.headers?.get("x-original-from")),
    ...addressesFromUnknown(parsed.replyTo),
  ].filter((address) => address !== alias);
  return [...new Set(original)];
};

const dateToKey = (value: Date) => value.toISOString().slice(0, 10);
const dateFromKey = (value: string) => new Date(`${value}T00:00:00.000Z`);
const plusDay = (value: string) => {
  const date = dateFromKey(value);
  date.setUTCDate(date.getUTCDate() + 1);
  return dateToKey(date);
};

const messageRangeDays = (startDate: string, endDate: string) =>
  Math.floor(
    (Date.parse(`${endDate}T00:00:00Z`) - Date.parse(`${startDate}T00:00:00Z`)) / 86_400_000,
  ) + 1;

const rangesWithoutExistingLeave = (
  startDate: string,
  endDate: string,
  existing: Array<{ startDate: Date; endDate: Date }>,
) => {
  const covered = new Set<string>();
  for (const request of existing) {
    const from =
      dateToKey(request.startDate) < startDate ? startDate : dateToKey(request.startDate);
    const to = dateToKey(request.endDate) > endDate ? endDate : dateToKey(request.endDate);
    for (let date = from; date <= to; date = plusDay(date)) {
      covered.add(date);
    }
  }

  const ranges: Array<{ startDate: string; endDate: string }> = [];
  let current: { startDate: string; endDate: string } | null = null;
  for (let date = startDate; date <= endDate; date = plusDay(date)) {
    if (covered.has(date)) {
      if (current) ranges.push(current);
      current = null;
    } else if (current) {
      current.endDate = date;
    } else {
      current = { startDate: date, endDate: date };
    }
  }
  if (current) ranges.push(current);
  return { coveredDays: covered.size, ranges };
};

const cleanHtml = (value: string) =>
  value
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<(?:br|\/?(?:div|p|li|tr|h[1-6]|blockquote))\b[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;|&#160;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'");

export const safeLeaveByEmailSettings = (row: {
  aliasAddress: string;
  imapHost: string;
  imapPort: number;
  imapUsername: string;
  imapFolder?: string;
  imapPasswordCipher: string;
  lastSyncAt: Date | null;
  lastSyncStatus: string;
  lastSyncError: string | null;
  pollTimes?: unknown;
}) => ({
  configured: Boolean(
    row.aliasAddress && row.imapHost && row.imapUsername && row.imapPasswordCipher,
  ),
  aliasAddress: row.aliasAddress,
  imapHost: row.imapHost,
  imapPort: row.imapPort,
  imapUsername: row.imapUsername,
  imapFolder: row.imapFolder || "INBOX",
  isPasswordConfigured: Boolean(row.imapPasswordCipher),
  lastSyncAt: row.lastSyncAt,
  lastSyncStatus: row.lastSyncStatus,
  lastSyncError: row.lastSyncError,
  pollTimes: normalizeLeaveEmailPollTimes(row.pollTimes),
});

export const saveLeaveByEmailSettings = async (
  organizationId: string,
  input: LeaveByEmailCredentials,
) => {
  const aliasAddress = normalizeEmail(input.aliasAddress);
  const existing = await prisma.leaveByEmailSettings.findUnique({
    where: { entityId: organizationId },
  });
  const folder = input.folder?.trim() || "INBOX";
  const canReuseSavedPassword =
    Boolean(existing?.imapPasswordCipher) &&
    input.host === existing?.imapHost &&
    input.port === existing?.imapPort &&
    input.username === existing?.imapUsername;
  const password =
    input.password || (canReuseSavedPassword ? decryptSecret(existing!.imapPasswordCipher) : "");
  if (!password) throw new HttpError(400, "Enter the mailbox app password to connect.");
  let mailbox: { uidValidity: number; lastUid: number };
  try {
    const client = await createLeaveImapClient({ ...input, folder, password });
    try {
      await client.connect();
      const info = await client.mailboxOpen(folder);
      mailbox = { uidValidity: Number(info.uidValidity), lastUid: Math.max(0, info.uidNext - 1) };
    } finally {
      if (client.usable) await client.logout().catch(() => undefined);
    }
  } catch {
    throw new HttpError(
      400,
      "Could not connect to the mailbox. Check IMAP access, server, username, folder, and app password.",
    );
  }
  const sameMailbox = Boolean(
    existing &&
    existing.imapHost.toLowerCase() === input.host.trim().toLowerCase() &&
    existing.imapPort === input.port &&
    existing.imapUsername.toLowerCase() === input.username.trim().toLowerCase() &&
    (existing.imapFolder || "INBOX") === folder &&
    existing.imapUidValidity === mailbox.uidValidity,
  );
  await prisma.organizationModule.upsert({
    where: { organizationId_moduleId: { organizationId, moduleId: "leave_by_email" } },
    create: {
      organizationId,
      moduleId: "leave_by_email",
      enabled: true,
      employeeAccess: false,
    },
    update: { enabled: true },
  });
  return prisma.leaveByEmailSettings.upsert({
    where: { entityId: organizationId },
    create: {
      entityId: organizationId,
      aliasAddress,
      imapHost: input.host.trim(),
      imapPort: input.port,
      imapUsername: input.username.trim(),
      imapFolder: folder,
      imapPasswordCipher: encryptSecret(password),
      imapUidValidity: mailbox.uidValidity,
      imapLastUid: mailbox.lastUid,
      pollTimes: parseLeaveEmailPollTimes(input.pollTimes ?? [...DEFAULT_LEAVE_EMAIL_POLL_TIMES]),
      lastSyncStatus: "success",
      lastSyncAt: new Date(),
      lastSyncError: null,
    },
    update: {
      aliasAddress,
      imapHost: input.host.trim(),
      imapPort: input.port,
      imapUsername: input.username.trim(),
      imapFolder: folder,
      imapPasswordCipher: encryptSecret(password),
      imapUidValidity: sameMailbox ? existing!.imapUidValidity : mailbox.uidValidity,
      imapLastUid: sameMailbox ? existing!.imapLastUid : mailbox.lastUid,
      pollTimes: input.pollTimes
        ? parseLeaveEmailPollTimes(input.pollTimes)
        : normalizeLeaveEmailPollTimes(existing?.pollTimes),
      lastSyncStatus: "success",
      lastSyncAt: new Date(),
      lastSyncError: null,
    },
  });
};

export const updateLeaveEmailPollTimes = async (organizationId: string, pollTimes: unknown) => {
  const times = parseLeaveEmailPollTimes(pollTimes);
  const existing = await prisma.leaveByEmailSettings.findUnique({
    where: { entityId: organizationId },
    select: { entityId: true },
  });
  if (!existing) {
    throw new HttpError(400, "Connect the leave mailbox before choosing check times.");
  }
  await prisma.leaveByEmailSettings.update({
    where: { entityId: organizationId },
    data: { pollTimes: times },
  });
  return times;
};

const movesEmailLeaveToUnpaid = (error: unknown) =>
  error instanceof HttpError &&
  (error.message === LEAVE_MESSAGES.insufficientBalance ||
    error.message === "This leave type is not assigned to this employee.");

const idempotencyKey = (
  messageId: string | null,
  uidValidity: number,
  uid: number,
  source: Buffer,
) =>
  createHash("sha256")
    .update(messageId?.trim() || (uid ? `imap:${uidValidity}:${uid}` : source))
    .digest("hex");

const createActivity = async (args: {
  organizationId: string;
  messageIdHash: string;
  messageId: string | null;
  senderEmail: string;
  startDate: string;
  endDate: string;
}) => {
  const existing = await prisma.leaveByEmailMessage.findUnique({
    where: {
      organizationId_messageIdHash: {
        organizationId: args.organizationId,
        messageIdHash: args.messageIdHash,
      },
    },
  });
  if (existing) {
    const retryable =
      existing.result === "failed" ||
      (existing.result === "processing" && existing.createdAt.getTime() < Date.now() - 10 * 60_000);
    if (!retryable) return null;
    const claimed = await prisma.leaveByEmailMessage.updateMany({
      where: { id: existing.id, result: existing.result, createdAt: existing.createdAt },
      data: { result: "processing", detail: null, createdAt: new Date() },
    });
    return claimed.count === 1 ? existing : null;
  }
  try {
    return await prisma.leaveByEmailMessage.create({
      data: {
        ...args,
        startDate: dateFromKey(args.startDate),
        endDate: dateFromKey(args.endDate),
        result: "processing",
      },
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return null;
    }
    throw error;
  }
};

export const processLeaveEmailMessage = async (args: {
  organizationId: string;
  timezone: string;
  aliasAddress: string;
  verifyAuth?: boolean;
  ignoreUnmatchedRecipient?: boolean;
  leaveTypes: EmailLeaveType[];
  uidValidity: number;
  uid: number;
  source: Buffer;
  receivedAt: Date;
}) => {
  const parsed = await simpleParser(args.source);
  const messageId = parsed.messageId?.trim() || null;
  const fromAddress = normalizeEmail(parsed.from?.value[0]?.address || "");
  const senderCandidates = leaveEmailSenderCandidates(parsed, args.aliasAddress);
  let senderEmail = senderCandidates[0] || fromAddress || "unknown";
  const recipientFields = [parsed.to, parsed.cc].flatMap((field) =>
    field ? (Array.isArray(field) ? field : [field]) : [],
  );
  const recipients = recipientFields.flatMap((field) =>
    field.value.map((address) => normalizeEmail(address.address ?? "")),
  );
  const targetAddress = normalizeEmail(args.aliasAddress);
  const recipientMatched = recipients.includes(targetAddress);
  if (!recipientMatched && args.ignoreUnmatchedRecipient) {
    return "ignored" as const;
  }
  const auth = args.verifyAuth ? await verifyLeaveEmailAuth(args.source) : null;
  if (auth?.temporaryError) {
    throw new Error("Sender email authentication is temporarily unavailable.");
  }
  const html = typeof parsed.html === "string" ? cleanHtml(parsed.html) : "";
  const plain = (parsed.text ?? "")
    .replace(/\bYou received this message because you are subscribed to[\s\S]*$/i, "")
    .trim();
  const htmlText = html
    .replace(/\bYou received this message because you are subscribed to[\s\S]*$/i, "")
    .trim();
  const canonicalBody = plain || htmlText;
  const content = [parsed.subject ?? "", canonicalBody]
    .join("\n")
    .replace(/\bYou received this message because you are subscribed to[\s\S]*$/i, "");
  const noteSource = canonicalBody;
  const referenceDate =
    parsed.date &&
    Number.isFinite(parsed.date.getTime()) &&
    parsed.date.getTime() <= args.receivedAt.getTime() + 5 * 60_000 &&
    parsed.date.getTime() >= args.receivedAt.getTime() - 7 * 86_400_000
      ? parsed.date
      : args.receivedAt;
  const appliedOn = calendarDateInZone(referenceDate, args.timezone || "UTC");
  const dates = parseLeaveEmailDates(content, referenceDate, args.timezone || "UTC");
  const messageIdHash = idempotencyKey(messageId, args.uidValidity, args.uid, args.source);
  const activity = await createActivity({
    organizationId: args.organizationId,
    messageIdHash,
    messageId,
    senderEmail,
    startDate: dates.startDate,
    endDate: dates.endDate,
  });
  if (!activity) return "duplicate" as const;

  const finish = async (
    result: "processed" | "skipped" | "failed",
    detail: string,
    ids: string[] = [],
  ) => {
    await prisma.leaveByEmailMessage.update({
      where: { id: activity.id },
      data: { result, detail: detail || null, leaveRequestIds: ids },
    });
  };

  try {
    if (!recipientMatched) {
      await finish("skipped", "This email was not addressed to the configured leave address.");
      return "skipped" as const;
    }
    if (!fromAddress && senderCandidates.length === 0) {
      await finish("skipped", "The sender address is missing.");
      return "skipped" as const;
    }
    if (auth && !auth.ok) {
      await finish("skipped", "This email did not pass sender authentication (DKIM/DMARC).");
      return "skipped" as const;
    }
    if (messageRangeDays(dates.startDate, dates.endDate) > MAX_RANGE_DAYS) {
      await finish("skipped", `The date range is longer than ${MAX_RANGE_DAYS} days.`);
      return "skipped" as const;
    }

    const matchingMembers = await prisma.membership.findMany({
      where: {
        organizationId: args.organizationId,
        isEmployed: true,
        employmentStatus: { in: ["active", "on_leave"] },
      },
      select: {
        id: true,
        userId: true,
        user: { select: { email: true, firstName: true, lastName: true } },
      },
    });
    const pool = senderCandidates.length > 0 ? senderCandidates : [senderEmail];
    let member: (typeof matchingMembers)[number] | undefined;
    for (const candidate of pool) {
      const hits = matchingMembers.filter((item) => normalizeEmail(item.user.email) === candidate);
      if (hits.length > 1) {
        await finish("skipped", "More than one active employee matches this sender address.");
        return "skipped" as const;
      }
      if (hits.length === 1) {
        member = hits[0];
        if (candidate !== senderEmail) {
          senderEmail = candidate;
          await prisma.leaveByEmailMessage.update({
            where: { id: activity.id },
            data: { senderEmail },
          });
        }
        break;
      }
    }
    if (!member) {
      await finish("skipped", "No active employee matches this sender address.");
      return "skipped" as const;
    }
    // Anchor the past-date check to the same reference date used to parse relative dates
    // so emails sent before midnight and delivered after midnight are not marked as past.
    const parsedSegments = parseLeaveEmailSegments(
      content,
      referenceDate,
      args.timezone || "UTC",
      args.leaveTypes,
    );
    const segments = parsedSegments;
    if (parsedSegments.some((segment) => segment.resolution.status === "requested-unpaid")) {
      const unpaid = await unpaidLeaveType(args.organizationId);
      const leaveType: EmailLeaveType = {
        id: unpaid.id,
        name: unpaid.name,
        status: unpaid.status,
        compOff: unpaid.compOff,
        code: unpaid.code,
        paid: unpaid.paid,
        minNoticeDays: unpaid.minNoticeDays,
        halfDayAllowed: unpaid.halfDayAllowed,
      };
      for (const segment of segments) {
        if (segment.resolution.status === "requested-unpaid") {
          segment.resolution = { status: "selected", leaveType };
        }
      }
    }
    const employeeName = `${member.user.firstName} ${member.user.lastName}`.trim();
    const createdIds: string[] = [];
    const failures: string[] = [];
    const usedTypeNames: string[] = [];
    let coveredDays = 0;
    let totalUnpaidDays = 0;
    let usedTodayFallback = false;
    const missingParts = new Set<"date" | "month" | "leave type">();
    const requestedReason = leaveEmailRequestReason(parseLeaveEmailNote(noteSource));
    const noticeRejections: NoticeRejection[] = [];
    const acceptedSpans: NoticeSpan[] = [];
    for (const segment of segments) {
      if (segment.resolution.status === "ambiguous" || segment.resolution.status === "inactive") {
        continue;
      }
      if (segment.dates.usedTodayFallback) missingParts.add("date");
      if (segment.dates.missingMonth) missingParts.add("month");
      if (segment.resolution.status === "unpaid") missingParts.add("leave type");
    }
    if (missingParts.size) {
      await alertLeaveIncomplete({
        organizationId: args.organizationId,
        membershipId: member.id,
        messageIdHash,
        missing: missingParts,
      });
      const notes: string[] = [];
      if (missingParts.has("date")) {
        notes.push(
          "The date was not mentioned, so that leave was not submitted. The employee was emailed.",
        );
      }
      if (missingParts.has("month")) {
        notes.push(
          "The month was not mentioned, so that leave was not submitted. The employee was emailed.",
        );
      }
      if (missingParts.has("leave type")) {
        notes.push(
          "The leave type was not mentioned, so that leave was not submitted. The employee was emailed.",
        );
      }
      await finish("skipped", notes.join(" "), []);
      return "skipped" as const;
    }
    const reversed = segments.some((segment) =>
      segment.dates.ranges.some((range) => range.endDate < range.startDate),
    );
    if (reversed) {
      await finish(
        "skipped",
        "The end date is before the start date, so that leave was not submitted.",
      );
      return "skipped" as const;
    }

    for (const segment of segments) {
      if (segment.resolution.status === "ambiguous" || segment.resolution.status === "inactive") {
        failures.push(
          segment.resolution.status === "ambiguous"
            ? "One part of the email mentions more than one leave type."
            : `The mentioned leave type (${segment.resolution.leaveTypeName}) is inactive or cannot be requested by email.`,
        );
        continue;
      }
      if (segment.dates.missingMonth) missingParts.add("month");
      if (segment.resolution.status === "unpaid") missingParts.add("leave type");
      if (segment.dates.missingMonth || segment.resolution.status !== "selected") continue;
      const leaveType = segment.resolution.leaveType;
      usedTypeNames.push(leaveType.name);
      if (segment.dates.usedTodayFallback) usedTodayFallback = true;

      const existingByRange = await Promise.all(
        segment.dates.ranges.map((requested) =>
          prisma.leaveRequest.findMany({
            where: {
              organizationId: args.organizationId,
              membershipId: member.id,
              status: { in: ["pending", "approved"] },
              startDate: { lte: dateFromKey(requested.endDate) },
              endDate: { gte: dateFromKey(requested.startDate) },
            },
            select: { startDate: true, endDate: true },
          }),
        ),
      );
      const uncoveredRanges: Array<{ startDate: string; endDate: string }> = [];
      segment.dates.ranges.forEach((requested, index) => {
        const existing = existingByRange[index];
        const result = rangesWithoutExistingLeave(requested.startDate, requested.endDate, existing);
        coveredDays += result.coveredDays;
        uncoveredRanges.push(...result.ranges);
      });
      let segmentUnpaidDays = 0;
      for (const range of uncoveredRanges) {
        const createdBefore = createdIds.length;
        const minNoticeDays = leaveType.minNoticeDays ?? 0;
        if (minNoticeDays > 0 && daysUntil(appliedOn, range.startDate) < minNoticeDays) {
          noticeRejections.push({
            leaveTypeName: leaveType.name,
            minNoticeDays,
            startDate: range.startDate,
            endDate: range.endDate,
          });
          continue;
        }
        try {
          // Keep range requests sequential so overlap checks see earlier requests from this email.
          // eslint-disable-next-line no-await-in-loop
          const requestArgs = {
            organizationId: args.organizationId,
            actorMembershipId: member.id,
            actorUserId: member.userId,
            actorName: employeeName || senderEmail,
            membershipId: member.id,
            leaveTypeId: leaveType.id,
            startDate: range.startDate,
            endDate: range.endDate,
            startHalfDay:
              segment.halfDay && leaveType.halfDayAllowed && range.startDate === range.endDate
                ? segment.halfDay
                : null,
            endHalfDay: null,
            dayCount: "0.00",
            reason: requestedReason,
            allowPastDates: true,
            allowSubmissionDuringPayrollLock: true,
            skipNoticeCheck: true,
            allowUnassignedUnpaid: leaveType.paid === false,
            countHolidays: true,
          };
          try {
            const request = await createRequest(requestArgs);
            createdIds.push(request.id);
          } catch (error) {
            if (!movesEmailLeaveToUnpaid(error)) {
              throw error;
            }
            const workingDays = await workingDaysForMember(prisma, args.organizationId, member.id);
            let unpaidDays = 0;
            for (let day = range.startDate; day <= range.endDate; day = plusDay(day)) {
              const weekday = dateFromKey(day).getUTCDay();
              if (!workingDays.includes(weekday)) continue;
              const singleDay = { ...requestArgs, startDate: day, endDate: day };
              try {
                // A remaining paid balance is spent before switching to unpaid leave.
                // eslint-disable-next-line no-await-in-loop
                const paid = await createRequest(singleDay);
                createdIds.push(paid.id);
              } catch (dayError) {
                if (!movesEmailLeaveToUnpaid(dayError)) {
                  throw dayError;
                }
                // eslint-disable-next-line no-await-in-loop
                const unpaidType = await unpaidLeaveType(args.organizationId);
                // eslint-disable-next-line no-await-in-loop
                const unpaid = await createRequest({
                  ...singleDay,
                  leaveTypeId: unpaidType.id,
                  allowUnassignedUnpaid: true,
                });
                createdIds.push(unpaid.id);
                unpaidDays += 1;
                totalUnpaidDays += 1;
                segmentUnpaidDays += 1;
              }
            }
          }
        } catch (error) {
          if (!(error instanceof HttpError) || error.status >= 500) throw error;
          failures.push(error.message);
        }
        if (createdIds.length > createdBefore) acceptedSpans.push(range);
      }

      if (segmentUnpaidDays > 0) {
        await alertLeaveExhausted({
          organizationId: args.organizationId,
          membershipId: member.id,
          messageIdHash,
          employeeName: employeeName || senderEmail,
          requestedType: leaveType.name,
          startDate: segment.dates.startDate,
          endDate: segment.dates.endDate,
          reason: "balance",
        });
      }
    }

    if (missingParts.size) {
      await alertLeaveIncomplete({
        organizationId: args.organizationId,
        membershipId: member.id,
        messageIdHash,
        missing: missingParts,
      });
    }
    if (noticeRejections.length) {
      await alertLeaveNotice({
        organizationId: args.organizationId,
        membershipId: member.id,
        messageIdHash,
        rejections: noticeRejections,
        accepted: acceptedSpans,
      });
    }

    const namedTypes = [...new Set(usedTypeNames.filter((name) => name !== "unpaid"))];
    const notes: string[] = [];
    if (usedTodayFallback) {
      notes.push(`No date was found; used today (${dates.startDate}).`);
    }
    if (coveredDays > 0) notes.push(`${coveredDays} date(s) were already covered by leave.`);
    if (missingParts.has("month")) {
      notes.push(
        "The month was not mentioned, so that leave was not submitted. The employee was emailed.",
      );
    }
    if (missingParts.has("leave type")) {
      notes.push(
        "The leave type was not mentioned, so that leave was not submitted. The employee was emailed.",
      );
    }
    if (noticeRejections.length) {
      notes.push(
        `${leaveNoticeMessage(noticeRejections, acceptedSpans).body} The employee was emailed.`,
      );
    }
    if (createdIds.length) {
      notes.push(
        namedTypes.length
          ? `Used ${namedTypes.join(" and ")}. Weekly offs were not deducted.`
          : "Working days were recorded as unpaid leave. Weekly offs were not deducted.",
      );
    }
    if (totalUnpaidDays)
      notes.push(
        `${totalUnpaidDays} working day(s) recorded as unpaid leave; administrators alerted.`,
      );
    if (failures.length) notes.push(...failures);
    await finish(
      failures.length ? "failed" : createdIds.length ? "processed" : "skipped",
      notes.join(" ") ||
        (createdIds.length ? "Leave request created from email." : "No leave was created."),
      createdIds,
    );
    return createdIds.length && !failures.length ? ("processed" as const) : ("skipped" as const);
  } catch (error) {
    logger.warn(
      { organizationId: args.organizationId, activityId: activity.id },
      "Leave by email message processing failed",
    );
    const detail =
      error instanceof HttpError
        ? error.message
        : "The message could not be processed. Check the leave activity and retry after resolving the issue.";
    await finish("failed", detail);
    throw error;
  }
};

const claimSync = async (entityId: string) => {
  const token = randomUUID();
  const count = await prisma.$executeRaw`
    UPDATE hrms_ce_leave_by_email_settings
    SET sync_claim_token = ${token},
        sync_locked_until = DATE_ADD(UTC_TIMESTAMP(3), INTERVAL 2 MINUTE)
    WHERE entity_id = ${entityId}
      AND (sync_locked_until IS NULL OR sync_locked_until < UTC_TIMESTAMP(3))`;
  return count === 1 ? token : null;
};

const releaseSync = async (entityId: string, token: string) => {
  await prisma.leaveByEmailSettings.updateMany({
    where: { entityId, syncClaimToken: token },
    data: { syncClaimToken: null, syncLockedUntil: null },
  });
};

const pollMailbox = async (settings: {
  entityId: string;
  aliasAddress: string;
  imapHost: string;
  imapPort: number;
  imapUsername: string;
  imapFolder?: string;
  imapPasswordCipher: string;
  imapUidValidity: number | null;
  imapLastUid: number;
  entity: { timezone: string | null; modules: Array<{ enabled: boolean }> };
}) => {
  if (!settings.entity.modules.some((module) => module.enabled)) return;
  const token = await claimSync(settings.entityId);
  if (!token) return;

  const folder = settings.imapFolder?.trim() || "INBOX";
  let client: Awaited<ReturnType<typeof createLeaveImapClient>> | null = null;
  try {
    client = await createLeaveImapClient({
      host: settings.imapHost,
      port: settings.imapPort,
      username: settings.imapUsername,
      folder,
      password: decryptSecret(settings.imapPasswordCipher),
    });
    await client.connect();
    const lock = await client.getMailboxLock(folder);
    try {
      const mailbox = client.mailbox;
      if (!mailbox) throw new Error("The inbox could not be opened.");
      const uidValidity = Number(mailbox.uidValidity);
      let lastUid = settings.imapLastUid;
      if (settings.imapUidValidity !== uidValidity) {
        lastUid = Math.max(0, mailbox.uidNext - 1);
        await prisma.leaveByEmailSettings.updateMany({
          where: { entityId: settings.entityId, syncClaimToken: token },
          data: {
            imapUidValidity: uidValidity,
            imapLastUid: lastUid,
            lastSyncAt: new Date(),
            lastSyncStatus: "success",
            lastSyncError: null,
          },
        });
        return;
      } else if (mailbox.uidNext <= lastUid + 1) {
        await prisma.leaveByEmailSettings.update({
          where: { entityId: settings.entityId },
          data: { lastSyncAt: new Date() },
        });
        return;
      }

      const mailboxEnd = Math.max(lastUid, mailbox.uidNext - 1);
      const addressedToLeave = await client.search(
        {
          uid: `${lastUid + 1}:${mailboxEnd}`,
          or: [{ to: settings.aliasAddress }, { cc: settings.aliasAddress }],
        },
        { uid: true },
      );
      if (!Array.isArray(addressedToLeave)) {
        throw new Error("The mailbox could not limit the check to the leave address.");
      }
      const pending = addressedToLeave
        .filter((uid) => uid > lastUid)
        .toSorted((left, right) => left - right);
      const batch = pending.slice(0, MAX_MESSAGES_PER_SYNC);
      const alias = normalizeEmail(settings.aliasAddress);
      const exactUids: number[] = [];
      if (batch.length) {
        for await (const message of client.fetch(
          batch,
          { uid: true, envelope: true },
          { uid: true },
        )) {
          const lists = [message.envelope?.to, message.envelope?.cc];
          const recipients = lists
            .flatMap((list) => list ?? [])
            .map((address) => normalizeEmail(address.address ?? ""));
          if (message.uid > lastUid && recipients.includes(alias)) {
            exactUids.push(message.uid);
          }
        }
      }

      let skipped = false;
      const leaveTypes = await prisma.leaveType.findMany({
        where: { organizationId: settings.entityId },
        select: {
          id: true,
          name: true,
          status: true,
          compOff: true,
          code: true,
          paid: true,
          minNoticeDays: true,
          halfDayAllowed: true,
        },
      });
      if (exactUids.length) {
        for await (const message of client.fetch(
          exactUids,
          {
            uid: true,
            source: true,
            internalDate: true,
          },
          { uid: true },
        )) {
          if (message.uid <= lastUid) continue;
          if (!message.source) {
            throw new Error("The mailbox did not return an email message.");
          }
          const result = await processLeaveEmailMessage({
            organizationId: settings.entityId,
            timezone: settings.entity.timezone || "UTC",
            aliasAddress: settings.aliasAddress,
            verifyAuth: true,
            ignoreUnmatchedRecipient: true,
            leaveTypes,
            uidValidity,
            uid: message.uid,
            source: message.source,
            receivedAt: message.internalDate ? new Date(message.internalDate) : new Date(),
          });
          if (result === "skipped") skipped = true;
          lastUid = message.uid;
          await prisma.leaveByEmailSettings.updateMany({
            where: { entityId: settings.entityId, syncClaimToken: token },
            data: {
              imapUidValidity: uidValidity,
              imapLastUid: lastUid,
              syncLockedUntil: new Date(Date.now() + SYNC_LOCK_MS),
            },
          });
        }
      }
      const caughtUp = pending.length <= MAX_MESSAGES_PER_SYNC;
      await prisma.leaveByEmailSettings.updateMany({
        where: { entityId: settings.entityId, syncClaimToken: token },
        data: {
          imapLastUid: caughtUp ? mailboxEnd : batch[batch.length - 1],
          lastSyncAt: new Date(),
          lastSyncStatus: skipped ? "error" : "success",
          lastSyncError: skipped
            ? "Some emails did not create leave. Review recent email activity."
            : null,
        },
      });
    } finally {
      lock.release();
    }
  } catch {
    await prisma.leaveByEmailSettings.updateMany({
      where: { entityId: settings.entityId, syncClaimToken: token },
      data: { lastSyncAt: new Date(), lastSyncStatus: "error", lastSyncError: safeMailboxError() },
    });
    logger.warn({ organizationId: settings.entityId }, "Leave by email inbox sync failed");
  } finally {
    if (client?.usable) await client.logout().catch(() => undefined);
    await releaseSync(settings.entityId, token);
  }
};

let pollTimer: ReturnType<typeof setTimeout> | null = null;
let pollRunning = false;

export const pollLeaveByEmailInboxes = async (options?: {
  force?: boolean;
  organizationId?: string;
}) => {
  if (pollRunning) return;
  pollRunning = true;
  try {
    const entityFilter = options?.organizationId ? { entityId: options.organizationId } : {};
    const unconfigured = await prisma.leaveByEmailSettings.findMany({
      where: {
        ...entityFilter,
        OR: [{ imapHost: "" }, { imapPasswordCipher: "" }],
        entity: { modules: { some: { moduleId: "leave_by_email", enabled: true } } },
      },
      select: { entityId: true, imapHost: true, imapPasswordCipher: true },
    });
    const missingMailboxIds = unconfigured
      .filter((row) => !row.imapHost.trim() || !row.imapPasswordCipher)
      .map((row) => row.entityId);
    if (missingMailboxIds.length) {
      await prisma.leaveByEmailSettings.updateMany({
        where: { entityId: { in: missingMailboxIds } },
        data: {
          lastSyncStatus: "error",
          lastSyncError:
            "No IMAP mailbox is saved. Connect the inbox that receives the leave address before mail can be read.",
        },
      });
    }
    const settings = await prisma.leaveByEmailSettings.findMany({
      where: {
        ...entityFilter,
        imapHost: { not: "" },
        imapPasswordCipher: { not: "" },
        entity: { modules: { some: { moduleId: "leave_by_email", enabled: true } } },
      },
      include: {
        entity: {
          select: {
            timezone: true,
            modules: { where: { moduleId: "leave_by_email" }, select: { enabled: true } },
          },
        },
      },
      take: 100,
      orderBy: { updatedAt: "asc" },
    });
    const now = new Date();
    for (const setting of settings) {
      if (options?.organizationId && setting.entityId !== options.organizationId) continue;
      if (
        !options?.force &&
        !isLeaveEmailPollDue(setting.pollTimes, setting.entity.timezone, now, setting.lastSyncAt)
      ) {
        continue;
      }
      await pollMailbox(setting);
    }
  } catch {
    logger.warn("Leave by email poller could not load mailbox settings");
  } finally {
    pollRunning = false;
  }
};

const scheduleNextLeaveEmailPoll = () => {
  pollTimer = setTimeout(() => {
    void pollLeaveByEmailInboxes().finally(scheduleNextLeaveEmailPoll);
  }, LEAVE_EMAIL_POLL_TICK_MS);
  pollTimer.unref?.();
};

export const startLeaveByEmailPoller = () => {
  if (pollTimer) return;
  void pollLeaveByEmailInboxes();
  scheduleNextLeaveEmailPoll();
};

export const stopLeaveByEmailPoller = () => {
  if (!pollTimer) return;
  clearTimeout(pollTimer);
  pollTimer = null;
};
