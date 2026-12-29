import { randomUUID } from "node:crypto";
import { logger } from "../../lib/logger.js";
import { Prisma, prisma } from "../../lib/prisma.js";
import { resolveMailBrand, type MailBrand } from "./mail-brand.js";
import { deliverMail, getMailer, mailAttachmentsFor, renderMail } from "./mailer.js";
import { isCardTemplate } from "./templates.js";

const BATCH_SIZE = 25;
const CLAIM_SECONDS = 120;
/** Delay before attempt n+1, in minutes. The last failure marks the row `failed`. */
const RETRY_BACKOFF_MINUTES = [1, 5, 30, 120];
const MAX_ATTEMPTS = RETRY_BACKOFF_MINUTES.length + 1;
const OUTBOX_RETENTION_DAYS = 30;
const READ_NOTIFICATION_RETENTION_DAYS = 180;
const PURGE_EVERY_MS = 60 * 60 * 1000;

export const retryDelayMinutes = (attemptsSoFar: number) =>
  attemptsSoFar >= MAX_ATTEMPTS ? null : (RETRY_BACKOFF_MINUTES[attemptsSoFar - 1] ?? null);

const errorText = (error: unknown) =>
  (error instanceof Error ? error.message : String(error)).slice(0, 500);

/** MySQL 1146 / Prisma P2021: the notification migration has not been applied. */
export const isMissingTableError = (error: unknown) => {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return false;
  if (error.code === "P2021") return true;
  const cause = (error.meta?.driverAdapterError as { cause?: Record<string, unknown> } | undefined)
    ?.cause;
  return cause?.kind === "TableDoesNotExist" || String(cause?.originalCode ?? "") === "1146";
};

/**
 * Claims due rows with a single UPDATE ... LIMIT so concurrent API instances never pick
 * the same email. Timestamps come from UTC_TIMESTAMP because Prisma stores UTC.
 */
const claimDueEmails = async () => {
  const token = randomUUID();
  await prisma.$executeRaw`
    UPDATE hrms_ce_notification_emails
    SET claimToken = ${token},
        lockedUntil = UTC_TIMESTAMP(3) + INTERVAL ${CLAIM_SECONDS} SECOND,
        updatedAt = UTC_TIMESTAMP(3)
    WHERE status = 'pending'
      AND nextAttemptAt <= UTC_TIMESTAMP(3)
      AND (lockedUntil IS NULL OR lockedUntil < UTC_TIMESTAMP(3))
    ORDER BY nextAttemptAt
    LIMIT ${BATCH_SIZE}`;
  return prisma.notificationEmail.findMany({ where: { claimToken: token } });
};

export const dispatchDueEmails = async () => {
  const rows = await claimDueEmails();
  if (!rows.length) return { sent: 0, retried: 0, failed: 0, skipped: 0 };

  const mailer = await getMailer();
  if (!mailer) {
    await prisma.notificationEmail.updateMany({
      where: { id: { in: rows.map((row) => row.id) } },
      data: {
        status: "skipped",
        claimToken: null,
        lockedUntil: null,
        lastError: "SMTP is not configured.",
      },
    });
    return { sent: 0, retried: 0, failed: 0, skipped: rows.length };
  }

  const result = { sent: 0, retried: 0, failed: 0, skipped: 0 };
  const brands = new Map<string, Promise<MailBrand>>();
  const brandFor = (organizationId: string) => {
    if (!brands.has(organizationId)) brands.set(organizationId, resolveMailBrand(organizationId));
    return brands.get(organizationId)!;
  };
  for (const row of rows) {
    const attempts = row.attempts + 1;
    try {
      const vars = Object.fromEntries(
        Object.entries((row.vars ?? {}) as Record<string, unknown>).map(([key, value]) => [
          key,
          String(value ?? ""),
        ]),
      );
      const template =
        vars.template === "announcement" ||
        vars.template === "leaveRecorded" ||
        vars.template === "leaveRejected" ||
        vars.template === "leaveWithdrawn" ||
        vars.template === "policyAcknowledgement" ||
        vars.template === "leaveSubmitted" ||
        vars.template === "profileChangeRequest" ||
        vars.template === "compOffSubmitted" ||
        vars.template === "compOffApproved" ||
        vars.template === "compOffRejected" ||
        vars.template === "serviceRequestSubmitted" ||
        vars.template === "serviceRequestApproved" ||
        vars.template === "serviceRequestRejected" ||
        vars.template === "serviceRequestWithdrawn" ||
        isCardTemplate(vars.template)
          ? vars.template
          : "notification";
      const brand = await brandFor(row.organizationId);
      const rendered = renderMail(template, vars, brand);
      await deliverMail(
        mailer,
        { to: row.toEmail, subject: row.subject, html: rendered.html },
        [
          ...(brand.logo ? [brand.logo] : []),
          ...mailAttachmentsFor(template, rendered.useHostedImages),
        ],
        { includeBrandMark: !rendered.useHostedImages },
      );
      await prisma.notificationEmail.update({
        where: { id: row.id },
        data: {
          status: "sent",
          attempts,
          sentAt: new Date(),
          claimToken: null,
          lockedUntil: null,
          lastError: null,
        },
      });
      result.sent += 1;
    } catch (error) {
      const delay = retryDelayMinutes(attempts);
      await prisma.notificationEmail.update({
        where: { id: row.id },
        data: {
          status: delay === null ? "failed" : "pending",
          attempts,
          nextAttemptAt: new Date(Date.now() + (delay ?? 0) * 60_000),
          claimToken: null,
          lockedUntil: null,
          lastError: errorText(error),
        },
      });
      if (delay === null) result.failed += 1;
      else result.retried += 1;
      logger.warn(
        { emailId: row.id, attempts, err: errorText(error) },
        "Notification email delivery failed",
      );
    }
  }
  return result;
};

export const purgeOldNotifications = async (now = new Date()) => {
  const day = 24 * 60 * 60 * 1000;
  await prisma.notificationEmail.deleteMany({
    where: {
      status: { in: ["sent", "skipped", "failed"] },
      updatedAt: { lt: new Date(now.getTime() - OUTBOX_RETENTION_DAYS * day) },
    },
  });
  await prisma.notification.deleteMany({
    where: {
      readAt: { not: null, lt: new Date(now.getTime() - READ_NOTIFICATION_RETENTION_DAYS * day) },
    },
  });
};

let timer: NodeJS.Timeout | null = null;
let running = false;
let rerun = false;
let lastPurgeAt = 0;

const runOnce = async () => {
  if (running) {
    rerun = true;
    return;
  }
  running = true;
  try {
    do {
      rerun = false;
      const result = await dispatchDueEmails();
      if (result.sent === BATCH_SIZE) rerun = true;
    } while (rerun);
    if (Date.now() - lastPurgeAt > PURGE_EVERY_MS) {
      lastPurgeAt = Date.now();
      await purgeOldNotifications();
    }
  } catch (error) {
    if (isMissingTableError(error)) {
      stopNotificationDispatcher();
      logger.warn(
        "Notification tables are missing; email dispatch is paused. Run `pnpm db:migrate` and restart the API.",
      );
      return;
    }
    logger.warn({ err: errorText(error) }, "Notification dispatcher run failed");
  } finally {
    running = false;
  }
};

/** Started by the HTTP server only; tests and scripts never send mail in the background. */
export const startNotificationDispatcher = (intervalMs = 10_000) => {
  if (timer) return;
  timer = setInterval(() => void runOnce(), intervalMs);
  timer.unref();
  void runOnce();
};

export const stopNotificationDispatcher = () => {
  if (timer) clearInterval(timer);
  timer = null;
};

export const kickNotificationDispatcher = () => {
  if (!timer) return;
  setImmediate(() => void runOnce());
};
