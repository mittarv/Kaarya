import { createHash, randomUUID } from "node:crypto";
import { env } from "../../config/env.js";
import { logger } from "../../lib/logger.js";
import type { NotificationRecipient, RecipientReason } from "../../lib/notification-recipients.js";
import { Prisma, prisma } from "../../lib/prisma.js";
import { kickNotificationDispatcher } from "./dispatcher.js";
import type { CardTemplate } from "./templates.js";

export type NotificationContent = {
  title: string;
  body?: string | null;
  /** Email copy of `body`; set it to keep employee-written free text out of mailboxes. */
  emailBody?: string | null;
  /** Button label in the email; the button opens `linkPath`. */
  ctaLabel?: string;
};

export type NotifyInput = {
  organizationId: string;
  type: string;
  /** Identifies one occurrence of the event; combined with each recipient for dedupe. */
  eventKey: string;
  actorMembershipId?: string | null;
  entityType?: string | null;
  entityId?: string | null;
  /** Relative to the entity root, e.g. `leave?tab=approvals`. */
  linkPath?: string | null;
  recipients: NotificationRecipient[];
  content: (recipient: NotificationRecipient) => NotificationContent;
  /** Defaults to everyone except department heads and broadcast audiences. */
  email?: (recipient: NotificationRecipient) => boolean;
  /** Optional dedicated email template name for the outbox dispatcher. */
  emailTemplate?:
    | "announcement"
    | "leaveRecorded"
    | "leaveRejected"
    | "leaveWithdrawn"
    | "policyAcknowledgement"
    | "leaveSubmitted"
    | "profileChangeRequest"
    | "compOffSubmitted"
    | "compOffApproved"
    | "compOffRejected"
    | "serviceRequestSubmitted"
    | "serviceRequestApproved"
    | "serviceRequestRejected"
    | "serviceRequestWithdrawn"
    | CardTemplate;
  /** Optional extra vars merged into NotificationEmail.vars. */
  emailVars?: Record<string, string>;
};

const EMAIL_BY_DEFAULT: ReadonlySet<RecipientReason> = new Set([
  "employee",
  "admin",
  "approver",
  "manager",
]);

const REASON_FOOTNOTE: Record<RecipientReason, string> = {
  employee: "You are receiving this because it concerns your record.",
  admin: "You are receiving this as an entity admin.",
  approver: "You are receiving this because your role can act on this request.",
  manager: "You are receiving this as the employee's reporting manager.",
  department_head: "You are receiving this as the department head.",
  audience: "You are receiving this because you are in the audience.",
};

const clip = (value: string, max: number) =>
  value.length > max ? `${value.slice(0, max - 1)}…` : value;

/** Keys past the column width are hashed rather than cut, so the recipient suffix survives. */
export const dedupeKeyFor = (eventKey: string, membershipId: string) => {
  const raw = `${eventKey}:${membershipId}`;
  return raw.length <= 191 ? raw : createHash("sha256").update(raw).digest("hex");
};

export const entityUrl = (orgSlug: string, linkPath?: string | null) => {
  const base = env.appUrl.replace(/\/$/, "");
  const path = (linkPath ?? "").replace(/^\//, "");
  if (!path) return `${base}/${orgSlug}`;
  return path.startsWith("?") ? `${base}/${orgSlug}${path}` : `${base}/${orgSlug}/${path}`;
};

/**
 * Writes one in-app notification per recipient and queues their email. The actor never
 * notifies themselves. Replaying the same `eventKey` is a no-op.
 */
export const notify = async (input: NotifyInput) => {
  const recipients = input.recipients.filter(
    (recipient) => recipient.membershipId !== input.actorMembershipId,
  );
  if (!recipients.length) return { notified: 0, emailed: 0 };

  const org = await prisma.organization.findUnique({
    where: { id: input.organizationId },
    select: { name: true, slug: true },
  });
  if (!org) return { notified: 0, emailed: 0 };

  const prepared = recipients.map((recipient) => {
    const content = input.content(recipient);
    return {
      recipient,
      content,
      row: {
        id: randomUUID(),
        organizationId: input.organizationId,
        recipientMembershipId: recipient.membershipId,
        actorMembershipId: input.actorMembershipId ?? null,
        type: input.type,
        reason: recipient.reason,
        title: clip(content.title, 191),
        body: content.body ? clip(content.body, 1000) : null,
        entityType: input.entityType ?? null,
        entityId: input.entityId ?? null,
        linkPath: input.linkPath ?? null,
        dedupeKey: dedupeKeyFor(input.eventKey, recipient.membershipId),
      },
    };
  });

  await prisma.notification.createMany({
    data: prepared.map((item) => item.row),
    skipDuplicates: true,
  });
  const stored = await prisma.notification.findMany({
    where: { dedupeKey: { in: prepared.map((item) => item.row.dedupeKey) } },
    select: { id: true, dedupeKey: true },
  });
  const storedIdByKey = new Map(stored.map((row) => [row.dedupeKey, row.id]));

  const wantsEmail = input.email ?? ((recipient) => EMAIL_BY_DEFAULT.has(recipient.reason));
  const emails = prepared
    .filter((item) => item.recipient.email && wantsEmail(item.recipient))
    .map((item) => ({
      organizationId: input.organizationId,
      notificationId: storedIdByKey.get(item.row.dedupeKey) ?? null,
      toEmail: item.recipient.email!,
      subject: clip(`${item.content.title} · ${org.name}`, 191),
      dedupeKey: item.row.dedupeKey,
      vars: {
        subject: clip(`${item.content.title} · ${org.name}`, 191),
        heading: item.content.title,
        body: item.content.emailBody ?? item.content.body ?? "",
        firstName: item.recipient.firstName,
        orgName: org.name,
        ctaUrl: entityUrl(org.slug, input.linkPath),
        ctaLabel: item.content.ctaLabel ?? "Open in Kaarya",
        footnote: REASON_FOOTNOTE[item.recipient.reason],
        ...(input.emailTemplate ? { template: input.emailTemplate } : {}),
        ...input.emailVars,
      } satisfies Prisma.InputJsonObject,
    }));

  if (emails.length) {
    await prisma.notificationEmail.createMany({ data: emails, skipDuplicates: true });
    kickNotificationDispatcher();
  }

  return { notified: prepared.length, emailed: emails.length };
};

/** Notifications must never fail the business action that produced them. */
export const notifySafely = async (input: NotifyInput) => {
  try {
    return await notify(input);
  } catch (error) {
    logger.warn(
      { err: error, type: input.type, eventKey: input.eventKey },
      "Failed to record notification",
    );
    return { notified: 0, emailed: 0 };
  }
};

/** Runs a recipient lookup + notify pair without letting either break the caller. */
export const notifyAfter = async (label: string, work: () => Promise<unknown>) => {
  try {
    await work();
  } catch (error) {
    logger.warn({ err: error, event: label }, "Failed to build notification");
  }
};
