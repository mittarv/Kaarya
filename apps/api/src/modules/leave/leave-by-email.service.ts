import { createHash, randomBytes, randomUUID } from "node:crypto";
import { simpleParser } from "mailparser";
import { env } from "../../config/env.js";
import { Prisma, prisma } from "../../lib/prisma.js";
import { decryptSecret, encryptSecret } from "../../lib/crypto.js";
import { logger } from "../../lib/logger.js";
import { HttpError } from "../../lib/http.js";
import { createRequest, holidayDatesInRange, workingDaysForMember } from "./leave.service.js";
import { LEAVE_MESSAGES } from "./leave.constants.js";
import { resolveSubjectAudience } from "../../lib/notification-recipients.js";
import { notifySafely } from "../notifications/notification.service.js";
import {
  parseLeaveEmailDates,
  resolveEmailLeaveType,
  type EmailLeaveType,
} from "./leave-by-email.parser.js";
import { createLeaveImapClient, type LeaveMailboxConfig } from "./leave-by-email.imap.js";
import { verifyLeaveEmailAuth } from "./leave-by-email.auth.js";

const POLL_INTERVAL_MS = 60_000;
const SYNC_LOCK_MS = 120_000;
const MAX_MESSAGES_PER_SYNC = 25;
const MAX_RANGE_DAYS = 366;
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
}) => {
  const recipients = await resolveSubjectAudience(prisma, {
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
  });
  await notifySafely({
    organizationId: args.organizationId,
    type: "leave.email_balance_exhausted",
    eventKey: `leave.email_balance_exhausted:${args.messageIdHash}:${args.startDate}`,
    actorMembershipId: args.membershipId,
    entityType: "leave_request",
    linkPath: "leave?tab=team-leave",
    recipients,
    email: () => true,
    content: () => ({
      title: `Action needed: ${args.employeeName} has exhausted ${args.requestedType}`,
      body: `${args.employeeName} reported leave from ${args.startDate} to ${args.endDate}. Their ${args.requestedType} balance is insufficient, so the uncovered period was recorded as unpaid leave. Please review the leave record and take any required payroll or attendance action.`,
      ctaLabel: "Review leave",
    }),
  });
};

export type LeaveByEmailCredentials =
  | (LeaveMailboxConfig & { sourceMode: "mailbox"; aliasAddress: string })
  | { sourceMode: "group"; aliasAddress: string };

const normalizeEmail = (value: string) => value.trim().toLowerCase();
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

const hasLeaveSignal = (args: {
  body: string;
  content: string;
  leaveTypes: EmailLeaveType[];
  hasExplicitOrRelativeDates: boolean;
}) => {
  if (/^\s*(?:leave\s*type|dates)\s*:/im.test(args.body)) return true;
  if (
    /\b(ooo|out of office|leave|time off|absence|absent|away|pto|vacation|sick|unwell|not feeling well|day off|days off|off work|half[- ]day)\b/i.test(
      args.content,
    )
  ) {
    return true;
  }
  if (
    /\b(?:i(?:'m| am| will be|'ll be|ll be)|will be|taking|take|going)\s+(?:out|off)\b/i.test(
      args.content,
    ) ||
    /\b(?:out|off)\s+(?:today|tomorrow|on|from)\b/i.test(args.content) ||
    /\b(?:today|tomorrow)\s+off\b/i.test(args.content)
  ) {
    return true;
  }
  const typeMatch = resolveEmailLeaveType(args.content, args.leaveTypes);
  return (
    args.hasExplicitOrRelativeDates &&
    ((typeMatch.status === "selected" && !typeMatch.usedFallback) ||
      typeMatch.status === "inactive")
  );
};

export const safeLeaveByEmailSettings = (row: {
  sourceMode: string;
  aliasAddress: string;
  inboundAddress: string | null;
  imapHost: string;
  imapPort: number;
  imapUsername: string;
  imapFolder?: string;
  imapPasswordCipher: string;
  lastSyncAt: Date | null;
  lastSyncStatus: string;
  lastSyncError: string | null;
}) => ({
  configured:
    row.sourceMode === "mailbox" || (row.sourceMode === "group" && Boolean(row.inboundAddress)),
  sourceMode: row.sourceMode,
  aliasAddress: row.aliasAddress,
  inboundAddress: row.sourceMode === "group" ? row.inboundAddress : null,
  imapHost: row.sourceMode === "mailbox" ? row.imapHost : "",
  imapPort: row.sourceMode === "mailbox" ? row.imapPort : 993,
  imapUsername: row.sourceMode === "mailbox" ? row.imapUsername : "",
  imapFolder: row.sourceMode === "mailbox" ? row.imapFolder || "INBOX" : "INBOX",
  isPasswordConfigured: row.sourceMode === "mailbox" && Boolean(row.imapPasswordCipher),
  lastSyncAt: row.lastSyncAt,
  lastSyncStatus: row.lastSyncStatus,
  lastSyncError: row.lastSyncError,
});

export const saveLeaveByEmailSettings = async (
  organizationId: string,
  input: LeaveByEmailCredentials,
) => {
  const aliasAddress = normalizeEmail(input.aliasAddress);
  const existing = await prisma.leaveByEmailSettings.findUnique({
    where: { entityId: organizationId },
  });
  if (input.sourceMode === "group") {
    const domain = env.LEAVE_EMAIL_INBOUND_DOMAIN?.trim().toLowerCase();
    if (!domain || !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(domain)) {
      throw new HttpError(
        400,
        "The Kaarya mail receiver domain is not configured yet. Ask the instance operator to set LEAVE_EMAIL_INBOUND_DOMAIN.",
      );
    }
    const other = await prisma.leaveByEmailSettings.findFirst({
      where: { sourceMode: "group", aliasAddress, entityId: { not: organizationId } },
      select: { entityId: true },
    });
    if (other)
      throw new HttpError(409, "This group address is already connected to another entity.");
    const inboundAddress =
      existing?.sourceMode === "group" && existing.inboundAddress?.endsWith(`@${domain}`)
        ? existing.inboundAddress
        : `${randomBytes(18).toString("hex")}@${domain}`;
    const sameReceiver =
      existing?.sourceMode === "group" && existing.inboundAddress === inboundAddress;
    return prisma.leaveByEmailSettings.upsert({
      where: { entityId: organizationId },
      create: {
        entityId: organizationId,
        sourceMode: "group",
        aliasAddress,
        inboundAddress,
        imapHost: "",
        imapUsername: "",
        imapFolder: "INBOX",
        imapPasswordCipher: "",
        inboundTokenHash: null,
        lastSyncStatus: "never",
      },
      update: {
        sourceMode: "group",
        aliasAddress,
        inboundAddress,
        imapHost: "",
        imapUsername: "",
        imapFolder: "INBOX",
        imapPasswordCipher: "",
        inboundTokenHash: null,
        imapUidValidity: null,
        imapLastUid: 0,
        ...(sameReceiver ? {} : { lastSyncStatus: "never", lastSyncAt: null, lastSyncError: null }),
      },
    });
  }
  const folder = input.folder?.trim() || "INBOX";
  const canReuseSavedPassword =
    existing?.sourceMode === "mailbox" &&
    input.host === existing.imapHost &&
    input.port === existing.imapPort &&
    input.username === existing.imapUsername;
  const password =
    input.password || (canReuseSavedPassword ? decryptSecret(existing.imapPasswordCipher) : "");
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
  return prisma.leaveByEmailSettings.upsert({
    where: { entityId: organizationId },
    create: {
      entityId: organizationId,
      sourceMode: "mailbox",
      aliasAddress,
      inboundAddress: null,
      imapHost: input.host.trim(),
      imapPort: input.port,
      imapUsername: input.username.trim(),
      imapFolder: folder,
      imapPasswordCipher: encryptSecret(password),
      inboundTokenHash: null,
      imapUidValidity: mailbox.uidValidity,
      imapLastUid: mailbox.lastUid,
      lastSyncStatus: "success",
      lastSyncAt: new Date(),
      lastSyncError: null,
    },
    update: {
      sourceMode: "mailbox",
      aliasAddress,
      inboundAddress: null,
      imapHost: input.host.trim(),
      imapPort: input.port,
      imapUsername: input.username.trim(),
      imapFolder: folder,
      imapPasswordCipher: encryptSecret(password),
      inboundTokenHash: null,
      imapUidValidity: sameMailbox ? existing!.imapUidValidity : mailbox.uidValidity,
      imapLastUid: sameMailbox ? existing!.imapLastUid : mailbox.lastUid,
      lastSyncStatus: "success",
      lastSyncAt: new Date(),
      lastSyncError: null,
    },
  });
};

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

const processMessage = async (args: {
  organizationId: string;
  timezone: string;
  aliasAddress: string;
  inboundAddress?: string | null;
  requireLeaveSignal?: boolean;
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
  const senderEmail = normalizeEmail(parsed.from?.value[0]?.address || "unknown");
  const recipientFields = [parsed.to, parsed.cc].flatMap((field) =>
    field ? (Array.isArray(field) ? field : [field]) : [],
  );
  const recipients = recipientFields.flatMap((field) =>
    field.value.map((address) => normalizeEmail(address.address ?? "")),
  );
  const allowedRecipients = [args.aliasAddress, args.inboundAddress]
    .filter((address): address is string => Boolean(address))
    .map(normalizeEmail);
  const recipientMatched = recipients.some((recipient) => allowedRecipients.includes(recipient));
  if (!recipientMatched && args.ignoreUnmatchedRecipient) {
    return "ignored" as const;
  }
  const auth = args.verifyAuth ? await verifyLeaveEmailAuth(args.source) : null;
  if (auth?.temporaryError) {
    throw new Error("Sender email authentication is temporarily unavailable.");
  }
  const html = typeof parsed.html === "string" ? cleanHtml(parsed.html) : "";
  const body = [parsed.text ?? "", html].join("\n");
  const content = [parsed.subject ?? "", body].join("\n");
  const referenceDate =
    parsed.date &&
    Number.isFinite(parsed.date.getTime()) &&
    parsed.date.getTime() <= args.receivedAt.getTime() + 5 * 60_000 &&
    parsed.date.getTime() >= args.receivedAt.getTime() - 7 * 86_400_000
      ? parsed.date
      : args.receivedAt;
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
    if (!parsed.from?.value[0]?.address) {
      await finish("skipped", "The sender address is missing.");
      return "skipped" as const;
    }
    if (auth && !auth.ok) {
      await finish("skipped", "This email did not pass sender authentication (DKIM/DMARC).");
      return "skipped" as const;
    }
    if (
      args.requireLeaveSignal &&
      !hasLeaveSignal({
        body,
        content,
        leaveTypes: args.leaveTypes,
        hasExplicitOrRelativeDates: !dates.usedTodayFallback,
      })
    ) {
      await finish("skipped", "The message did not identify a leave request.");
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
    const matches = matchingMembers.filter(
      (member) => normalizeEmail(member.user.email) === senderEmail,
    );
    if (matches.length !== 1) {
      await finish(
        "skipped",
        matches.length > 1
          ? "More than one active employee matches this sender address."
          : "No active employee matches this sender address.",
      );
      return "skipped" as const;
    }
    const member = matches[0];
    // Anchor the past-date check to the same reference date used to parse relative dates
    // so emails sent before midnight and delivered after midnight are not marked as past.
    const referenceDay = parseLeaveEmailDates(
      "today",
      referenceDate,
      args.timezone || "UTC",
    ).startDate;
    if (dates.ranges.some((range) => range.startDate < referenceDay)) {
      await finish(
        "skipped",
        "The message dates are in the past and were not recorded as new leave.",
      );
      return "skipped" as const;
    }

    const leaveTypeResolution = resolveEmailLeaveType(content, args.leaveTypes);
    if (leaveTypeResolution.status !== "selected") {
      const detail =
        leaveTypeResolution.status === "ambiguous"
          ? "The email mentions more than one leave type. Mention only one leave type and resend it."
          : leaveTypeResolution.status === "inactive"
            ? `The mentioned leave type (${leaveTypeResolution.leaveTypeName}) is inactive or cannot be requested by email.`
            : "No active Sick Leave type exists for this entity. Configure Sick Leave under Leave & Attendance.";
      await finish("skipped", detail);
      return "skipped" as const;
    }
    const leaveType = leaveTypeResolution.leaveType;

    const existingByRange = await Promise.all(
      dates.ranges.map((requested) =>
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
    let coveredDays = 0;
    const uncoveredRanges: Array<{ startDate: string; endDate: string }> = [];
    dates.ranges.forEach((requested, index) => {
      const existing = existingByRange[index];
      const result = rangesWithoutExistingLeave(requested.startDate, requested.endDate, existing);
      coveredDays += result.coveredDays;
      uncoveredRanges.push(...result.ranges);
    });
    if (!uncoveredRanges.length) {
      const detail = dates.usedTodayFallback
        ? `This message did not include a date, so today (${dates.startDate}) was used. The date is already covered by leave.`
        : "All dates in this message are already covered by a pending or approved leave request.";
      await finish("skipped", detail);
      return "skipped" as const;
    }

    const employeeName = `${member.user.firstName} ${member.user.lastName}`.trim();
    const createdIds: string[] = [];
    const failures: string[] = [];
    let totalUnpaidDays = 0;
    for (const range of uncoveredRanges) {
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
          startHalfDay: null,
          endHalfDay: null,
          dayCount: "0.00",
          reason: `Requested by email sent to ${args.aliasAddress}.`,
          allowPastDates: true,
          allowSubmissionDuringPayrollLock: true,
          skipNoticeCheck: true,
        };
        try {
          const request = await createRequest(requestArgs);
          createdIds.push(request.id);
        } catch (error) {
          if (
            !(error instanceof HttpError) ||
            error.message !== LEAVE_MESSAGES.insufficientBalance
          ) {
            throw error;
          }
          const [workingDays, holidays] = await Promise.all([
            workingDaysForMember(prisma, args.organizationId, member.id),
            holidayDatesInRange(prisma, args.organizationId, range.startDate, range.endDate),
          ]);
          let unpaidDays = 0;
          for (let day = range.startDate; day <= range.endDate; day = plusDay(day)) {
            const weekday = dateFromKey(day).getUTCDay();
            if (!workingDays.includes(weekday) || holidays.has(day)) continue;
            const singleDay = { ...requestArgs, startDate: day, endDate: day };
            try {
              // A remaining paid balance is spent before switching to unpaid leave.
              // eslint-disable-next-line no-await-in-loop
              const paid = await createRequest(singleDay);
              createdIds.push(paid.id);
            } catch (dayError) {
              if (
                !(dayError instanceof HttpError) ||
                dayError.message !== LEAVE_MESSAGES.insufficientBalance
              ) {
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
            }
          }
          if (unpaidDays)
            await alertLeaveExhausted({
              organizationId: args.organizationId,
              membershipId: member.id,
              messageIdHash,
              employeeName: employeeName || senderEmail,
              requestedType: leaveType.name,
              startDate: range.startDate,
              endDate: range.endDate,
            });
        }
      } catch (error) {
        if (!(error instanceof HttpError) || error.status >= 500) throw error;
        failures.push(error.message);
      }
    }

    const notes: string[] = [];
    if (dates.usedTodayFallback) {
      notes.push(`No date was found; used today (${dates.startDate}).`);
    }
    if (coveredDays > 0) notes.push(`${coveredDays} date(s) were already covered by leave.`);
    notes.push(
      leaveTypeResolution.usedFallback
        ? `No leave type was named; used ${leaveType.name}.`
        : `Used ${leaveType.name}.`,
    );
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

/** The SMTP listener accepts one entity's address at RCPT TO before calling this. */
export const receiveDirectLeaveEmail = async (args: {
  organizationId: string;
  source: Buffer;
  receivedAt?: Date;
}) => {
  const settings = await prisma.leaveByEmailSettings.findUnique({
    where: { entityId: args.organizationId },
    include: {
      entity: {
        select: {
          timezone: true,
          modules: { where: { moduleId: "leave_by_email" }, select: { enabled: true } },
        },
      },
    },
  });
  if (
    !settings ||
    !["group", "smtp"].includes(settings.sourceMode) ||
    !settings.entity.modules.some((module) => module.enabled)
  )
    return false;
  const leaveTypes = await prisma.leaveType.findMany({
    where: { organizationId: args.organizationId },
    select: { id: true, name: true, status: true, compOff: true, code: true },
  });
  try {
    const result = await processMessage({
      organizationId: args.organizationId,
      timezone: settings.entity.timezone || "UTC",
      aliasAddress: settings.aliasAddress,
      inboundAddress: settings.sourceMode === "group" ? settings.inboundAddress : null,
      requireLeaveSignal: settings.sourceMode === "group",
      leaveTypes,
      uidValidity: 0,
      uid: 0,
      source: args.source,
      receivedAt: args.receivedAt ?? new Date(),
    });
    if (result !== "duplicate") {
      await prisma.leaveByEmailSettings.update({
        where: { entityId: args.organizationId },
        data: {
          lastSyncAt: new Date(),
          lastSyncStatus: result === "processed" ? "success" : "error",
          lastSyncError:
            result === "processed"
              ? null
              : "No leave was created from the latest email. Review recent email activity.",
        },
      });
    }
  } catch (error) {
    await prisma.leaveByEmailSettings.update({
      where: { entityId: args.organizationId },
      data: {
        lastSyncAt: new Date(),
        lastSyncStatus: "error",
        lastSyncError: "A temporary processing error occurred. The sending mail server will retry.",
      },
    });
    throw error;
  }
  return true;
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

      let processed = 0;
      let skipped = false;
      const leaveTypes = await prisma.leaveType.findMany({
        where: { organizationId: settings.entityId },
        select: { id: true, name: true, status: true, compOff: true, code: true },
      });
      for await (const message of client.fetch(
        `${lastUid + 1}:*`,
        {
          uid: true,
          source: true,
          internalDate: true,
        },
        { uid: true },
      )) {
        if (message.uid <= lastUid) continue;
        if (processed >= MAX_MESSAGES_PER_SYNC) break;
        if (!message.source) {
          throw new Error("The mailbox did not return an email message.");
        }
        const result = await processMessage({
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
        processed += 1;
        await prisma.leaveByEmailSettings.updateMany({
          where: { entityId: settings.entityId, syncClaimToken: token },
          data: {
            imapUidValidity: uidValidity,
            imapLastUid: lastUid,
            syncLockedUntil: new Date(Date.now() + SYNC_LOCK_MS),
          },
        });
      }
      await prisma.leaveByEmailSettings.updateMany({
        where: { entityId: settings.entityId, syncClaimToken: token },
        data: {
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

let pollTimer: ReturnType<typeof setInterval> | null = null;
let pollRunning = false;

export const pollLeaveByEmailInboxes = async () => {
  if (pollRunning) return;
  pollRunning = true;
  try {
    const settings = await prisma.leaveByEmailSettings.findMany({
      where: {
        sourceMode: "mailbox",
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
    for (const setting of settings) await pollMailbox(setting);
  } catch {
    logger.warn("Leave by email poller could not load mailbox settings");
  } finally {
    pollRunning = false;
  }
};

export const startLeaveByEmailPoller = () => {
  if (pollTimer) return;
  pollTimer = setInterval(() => void pollLeaveByEmailInboxes(), POLL_INTERVAL_MS);
  pollTimer.unref?.();
  void pollLeaveByEmailInboxes();
};

export const stopLeaveByEmailPoller = () => {
  if (!pollTimer) return;
  clearInterval(pollTimer);
  pollTimer = null;
};
