import type { NotificationRecipient } from "../../../lib/notification-recipients.js";
import { prisma } from "../../../lib/prisma.js";
import { applicableMembershipFilter } from "../../knowledge/applicability.js";
import { notifyAfter, notifySafely } from "../notification.service.js";

type Target = { targetType: string; targetValue: string };

const ANNOUNCEMENTS_LINK = "?announcements=1";
const POLICIES_LINK = "knowledge?tab=policies";

const audienceRecipients = async (
  organizationId: string,
  targets: Target[],
  membershipIds?: string[],
): Promise<NotificationRecipient[]> => {
  const filter = applicableMembershipFilter(organizationId, targets);
  const rows = await prisma.membership.findMany({
    where: membershipIds ? { AND: [filter, { id: { in: membershipIds } }] } : filter,
    select: { id: true, user: { select: { email: true, firstName: true } } },
  });
  return rows.map((row) => ({
    membershipId: row.id,
    email: row.user?.email || null,
    firstName: row.user?.firstName || "there",
    reason: "audience",
    permissions: [],
  }));
};

const excerpt = (text: string, max = 240) => {
  const plain = text
    .replace(/<[^>]*>/g, " ")
    .replace(/[#*_`>~[\]]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return plain.length > max ? `${plain.slice(0, max - 1)}…` : plain;
};

/** Everyone in the announcement's audience receives an in-app notification and email. */
export const notifyAnnouncementPublished = (
  organizationId: string,
  announcementId: string,
  actorMembershipId: string | null,
) =>
  notifyAfter("announcement.published", async () => {
    const announcement = await prisma.announcement.findFirst({
      where: { id: announcementId, organizationId, status: "published" },
      include: { targets: true },
    });
    if (!announcement) return;
    const recipients = await audienceRecipients(organizationId, announcement.targets);
    await notifySafely({
      organizationId,
      type: "announcement.published",
      eventKey: `announcement.published:${announcement.id}`,
      actorMembershipId,
      entityType: "announcement",
      entityId: announcement.id,
      linkPath: `${ANNOUNCEMENTS_LINK}&announcementId=${encodeURIComponent(announcement.id)}`,
      recipients,
      email: () => true,
      emailTemplate: "announcement",
      content: () => ({
        title: announcement.title,
        body: excerpt(announcement.content),
        ctaLabel: "View More Details",
      }),
    });
  });

const formatPolicyVersion = (versionLabel: string) => {
  const trimmed = versionLabel.trim();
  if (!trimmed) return "Version 1.0";
  return /^version\b/i.test(trimmed) ? trimmed : `Version ${trimmed}`;
};

const policyAcknowledgementEmailVars = (version: {
  id: string;
  policyId: string;
  versionLabel: string;
  policy: { title: string };
}) => {
  const policyVersion = formatPolicyVersion(version.versionLabel);
  return {
    heading: "Acknowledge New Policy",
    description: `${version.policy.title} is waiting for your acknowledgement.`,
    mobileDescription: `${policyVersion} waiting for your acknowledgement.`,
    policyName: version.policy.title,
    policyVersion,
    actionRequired: "Acknowledge to confirm you’ve read it.",
    policyId: version.policyId,
    policyVersionId: version.id,
    ctaLabel: "Review Policy",
    mobileCtaLabel: "View More Details",
    footnote: "This notification is a reminder to review and acknowledge the assigned policies.",
  };
};

/**
 * A newly published policy version. Versions that need acknowledgement also email,
 * since the member has something to do.
 */
export const notifyPolicyPublished = (
  organizationId: string,
  versionId: string,
  actorMembershipId: string | null,
) =>
  notifyAfter("policy.published", async () => {
    const version = await prisma.companyPolicyVersion.findFirst({
      where: { id: versionId, organizationId, status: "published" },
      include: { policy: { include: { targets: true } } },
    });
    if (!version || version.policy.deletedAt) return;
    const recipients = await audienceRecipients(organizationId, version.policy.targets);
    const needsAck = version.requiresAcknowledgement;
    await notifySafely({
      organizationId,
      type: needsAck ? "policy.acknowledgement_required" : "policy.published",
      eventKey: `policy.published:${version.id}`,
      actorMembershipId,
      entityType: "policy_version",
      entityId: version.id,
      linkPath: POLICIES_LINK,
      recipients,
      email: () => needsAck,
      ...(needsAck
        ? {
            emailTemplate: "policyAcknowledgement" as const,
            emailVars: policyAcknowledgementEmailVars(version),
          }
        : {}),
      content: () => ({
        title: needsAck
          ? `Please review and acknowledge: ${version.policy.title}`
          : `Policy updated: ${version.policy.title}`,
        body: `Version ${version.versionLabel} is now in effect.`,
        ctaLabel: needsAck ? "Review policy" : "View policy",
      }),
    });
  });

/** Nudges members who have not acknowledged a version yet. Returns how many were reached. */
export const remindPolicyAcknowledgement = async (args: {
  organizationId: string;
  versionId: string;
  pendingMembershipIds: string[];
  actorMembershipId: string | null;
}) => {
  if (!args.pendingMembershipIds.length) return 0;
  const version = await prisma.companyPolicyVersion.findFirst({
    where: { id: args.versionId, organizationId: args.organizationId },
    include: { policy: { include: { targets: true } } },
  });
  if (!version) return 0;
  const recipients = await audienceRecipients(
    args.organizationId,
    version.policy.targets,
    args.pendingMembershipIds,
  );
  const result = await notifySafely({
    organizationId: args.organizationId,
    type: "policy.acknowledgement_reminder",
    eventKey: `policy.reminder:${version.id}:${Date.now()}`,
    actorMembershipId: args.actorMembershipId,
    entityType: "policy_version",
    entityId: version.id,
    linkPath: POLICIES_LINK,
    recipients,
    email: () => true,
    emailTemplate: "policyAcknowledgement",
    emailVars: policyAcknowledgementEmailVars(version),
    content: () => ({
      title: `Reminder: acknowledge ${version.policy.title}`,
      body: `Version ${version.versionLabel} is waiting for your acknowledgement.`,
      ctaLabel: "Review policy",
    }),
  });
  return result.notified;
};
