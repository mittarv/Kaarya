import { createHash } from "node:crypto";
import { simpleParser } from "mailparser";
import { Prisma, prisma } from "../../lib/prisma.js";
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

const MAX_RANGE_DAYS = 366;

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

export type LeaveByEmailCredentials = { sourceMode: "smtp"; aliasAddress: string };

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
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;|&#160;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"');

export const safeLeaveByEmailSettings = (row: {
  sourceMode: string;
  aliasAddress: string;
  lastSyncAt: Date | null;
  lastSyncStatus: string;
  lastSyncError: string | null;
}) => ({
  configured: row.sourceMode === "smtp",
  sourceMode: row.sourceMode,
  aliasAddress: row.aliasAddress,
  lastSyncAt: row.lastSyncAt,
  lastSyncStatus: row.lastSyncStatus,
  lastSyncError: row.lastSyncError,
});

export const saveLeaveByEmailSettings = async (
  organizationId: string,
  input: LeaveByEmailCredentials,
) => {
  const aliasAddress = normalizeEmail(input.aliasAddress);
  const other = await prisma.leaveByEmailSettings.findFirst({
    where: { sourceMode: "smtp", aliasAddress, entityId: { not: organizationId } },
    select: { entityId: true },
  });
  if (other) throw new HttpError(409, "This receiving address is already used by another entity.");
  return prisma.leaveByEmailSettings.upsert({
    where: { entityId: organizationId },
    create: {
      entityId: organizationId,
      sourceMode: "smtp",
      aliasAddress,
      imapHost: "",
      imapUsername: "",
      imapPasswordCipher: "",
      inboundTokenHash: null,
      lastSyncStatus: "never",
    },
    update: {
      sourceMode: "smtp",
      aliasAddress,
      imapHost: "",
      imapUsername: "",
      imapPasswordCipher: "",
      inboundTokenHash: null,
      lastSyncStatus: "never",
      lastSyncAt: null,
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
  const html = typeof parsed.html === "string" ? cleanHtml(parsed.html) : "";
  const content = [parsed.subject ?? "", parsed.text ?? "", html].join("\n");
  const dates = parseLeaveEmailDates(content, args.receivedAt, args.timezone || "UTC");
  const messageIdHash = idempotencyKey(messageId, args.uidValidity, args.uid, args.source);
  const activity = await createActivity({
    organizationId: args.organizationId,
    messageIdHash,
    messageId,
    senderEmail,
    startDate: dates.startDate,
    endDate: dates.endDate,
  });
  if (!activity) return;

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
    if (!recipients.includes(normalizeEmail(args.aliasAddress))) {
      await finish("skipped", "This email was not addressed to the configured leave address.");
      return;
    }
    if (!parsed.from?.value[0]?.address) {
      await finish("skipped", "The sender address is missing.");
      return;
    }
    if (messageRangeDays(dates.startDate, dates.endDate) > MAX_RANGE_DAYS) {
      await finish("skipped", `The date range is longer than ${MAX_RANGE_DAYS} days.`);
      return;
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
      return;
    }
    const member = matches[0];
    const receivedDay = parseLeaveEmailDates(
      "today",
      args.receivedAt,
      args.timezone || "UTC",
    ).startDate;
    if (dates.ranges.some((range) => range.startDate < receivedDay)) {
      await finish(
        "skipped",
        "The message dates are in the past and were not recorded as new leave.",
      );
      return;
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
      return;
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
      return;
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
              const unpaid = await createRequest({ ...singleDay, leaveTypeId: unpaidType.id });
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
        if (!(error instanceof HttpError)) throw error;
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
      createdIds.length ? "processed" : "skipped",
      notes.join(" ") ||
        (createdIds.length ? "Leave request created from email." : "No leave was created."),
      createdIds,
    );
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
  if (settings?.sourceMode !== "smtp" || !settings.entity.modules.some((module) => module.enabled))
    return false;
  const leaveTypes = await prisma.leaveType.findMany({
    where: { organizationId: args.organizationId },
    select: { id: true, name: true, status: true, compOff: true, code: true },
  });
  try {
    await processMessage({
      organizationId: args.organizationId,
      timezone: settings.entity.timezone || "UTC",
      aliasAddress: settings.aliasAddress,
      leaveTypes,
      uidValidity: 0,
      uid: 0,
      source: args.source,
      receivedAt: args.receivedAt ?? new Date(),
    });
    await prisma.leaveByEmailSettings.update({
      where: { entityId: args.organizationId },
      data: { lastSyncAt: new Date(), lastSyncStatus: "success", lastSyncError: null },
    });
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
