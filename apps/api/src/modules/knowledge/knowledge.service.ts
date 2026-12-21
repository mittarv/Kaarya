import { logger } from "../../lib/logger.js";
import { prisma } from "../../lib/prisma.js";
import {
  notifyAnnouncementPublished,
  notifyPolicyPublished,
} from "../notifications/events/knowledge.js";
import { applicableMembershipFilter, type AudienceTarget } from "./applicability.js";

/** Next default version label. Bumps the major integer: "1.0" → "2.0" → … */
export const nextVersionLabel = (existingLabels: string[]): string => {
  const majors = existingLabels
    .map((label) => Number.parseInt(label, 10))
    .filter((value) => Number.isFinite(value));
  const max = majors.length ? Math.max(...majors) : 0;
  return `${max + 1}.0`;
};

/** A scheduled row becomes published once its scheduled time has passed. */
export const scheduledDue = (scheduledFor: Date | null, now: Date): boolean =>
  scheduledFor !== null && scheduledFor.getTime() <= now.getTime();

/** Pure status resolver used by both live reads and background promotion. */
export const resolveScheduledStatus = (
  status: string,
  scheduledFor: Date | null,
  now: Date,
): string => (status === "scheduled" && scheduledDue(scheduledFor, now) ? "published" : status);

/**
 * Versions visible to employees (non-managers).
 * When a new version is published, previous versions become superseded.
 * Draft and scheduled versions are only visible to managers.
 */
export const isEmployeeVisibleVersion = (status: string): boolean =>
  status === "published" || status === "superseded";

/** Live policies. `active` is the legacy value; new publishes use `published`. */
export const isLivePolicy = (status: string): boolean =>
  status === "active" || status === "published";

/**
 * Publish a policy version: supersede any other published version of the same
 * policy, mark this one published, and point the policy's currentVersionId at
 * it. Idempotent — keeps the original publishedAt if already set.
 */
export const publishPolicyVersion = async (input: {
  organizationId: string;
  versionId: string;
  publishAt?: Date;
  actorMembershipId?: string | null;
}) => {
  const now = input.publishAt ?? new Date();
  let newlyPublished = false;
  const result = await prisma.$transaction(async (tx) => {
    const version = await tx.companyPolicyVersion.findFirst({
      where: { id: input.versionId, organizationId: input.organizationId },
      include: { policy: { select: { status: true, deletedAt: true } } },
    });
    if (!version || version.policy.deletedAt || version.policy.status === "archived") {
      return null;
    }
    newlyPublished = version.status !== "published";
    await tx.companyPolicyVersion.updateMany({
      where: { policyId: version.policyId, status: "published", id: { not: version.id } },
      data: { status: "superseded" },
    });
    const updated = await tx.companyPolicyVersion.update({
      where: { id: version.id },
      data: { status: "published", publishedAt: version.publishedAt ?? now, scheduledFor: null },
    });
    await tx.companyPolicy.update({
      where: { id: version.policyId },
      data: { currentVersionId: version.id, status: "published" },
    });
    return updated;
  });
  if (result && newlyPublished) {
    await notifyPolicyPublished(input.organizationId, result.id, input.actorMembershipId ?? null);
  }
  return result;
};

/** Promote any policy versions whose scheduled time has arrived. */
export const promoteDuePolicyVersions = async (organizationId: string, now = new Date()) => {
  const due = await prisma.companyPolicyVersion.findMany({
    where: { organizationId, status: "scheduled", scheduledFor: { lte: now } },
    select: { id: true },
  });
  for (const version of due) {
    await publishPolicyVersion({ organizationId, versionId: version.id, publishAt: now });
  }
  return due.length;
};

export const ANNOUNCEMENT_EXPIRY_DURATIONS = ["1d", "3d", "7d", "15d", "30d", "custom"] as const;
export type AnnouncementExpiryDuration = (typeof ANNOUNCEMENT_EXPIRY_DURATIONS)[number];

const EXPIRY_DURATION_DAYS: Record<Exclude<AnnouncementExpiryDuration, "custom">, number> = {
  "1d": 1,
  "3d": 3,
  "7d": 7,
  "15d": 15,
  "30d": 30,
};

export const isPredefinedExpiryDuration = (
  value: string | null | undefined,
): value is Exclude<AnnouncementExpiryDuration, "custom"> =>
  Boolean(value && value in EXPIRY_DURATION_DAYS);

export const computeAnnouncementExpiry = (
  duration: Exclude<AnnouncementExpiryDuration, "custom">,
  publishedAt: Date,
): Date => new Date(publishedAt.getTime() + EXPIRY_DURATION_DAYS[duration] * 24 * 60 * 60 * 1000);

/** Active, published announcements that have not reached their expiry time. */
export const activePublishedAnnouncementWhere = (organizationId: string, now = new Date()) => ({
  organizationId,
  status: "published" as const,
  OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
});

const claimAndPublishDueAnnouncements = async (
  due: Array<{ id: string; organizationId: string; expiryDuration?: string | null }>,
  now: Date,
) => {
  let promoted = 0;
  for (const row of due) {
    const computedExpiresAt = isPredefinedExpiryDuration(row.expiryDuration)
      ? computeAnnouncementExpiry(row.expiryDuration, now)
      : undefined;
    // Claim each row atomically so concurrent requests/instances never notify twice.
    const claimed = await prisma.announcement.updateMany({
      where: {
        id: row.id,
        organizationId: row.organizationId,
        status: "scheduled",
        scheduledFor: { lte: now },
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      },
      data: {
        status: "published",
        publishedAt: now,
        ...(computedExpiresAt ? { expiresAt: computedExpiresAt } : {}),
      },
    });
    if (claimed.count !== 1) continue;
    promoted += 1;
    await notifyAnnouncementPublished(row.organizationId, row.id, null);
  }
  return promoted;
};

/** Promote any announcements whose scheduled time has arrived for an organization. */
export const promoteDueAnnouncements = async (organizationId: string, now = new Date()) => {
  const due = await prisma.announcement.findMany({
    where: {
      organizationId,
      status: "scheduled",
      scheduledFor: { lte: now },
      OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
    },
    select: { id: true, organizationId: true, expiryDuration: true },
  });
  if (!due.length) return 0;
  return claimAndPublishDueAnnouncements(due, now);
};

/** Promote due scheduled announcements across all organizations. */
export const promoteAllDueAnnouncements = async (now = new Date()) => {
  const due = await prisma.announcement.findMany({
    where: {
      status: "scheduled",
      scheduledFor: { lte: now },
      OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
    },
    select: { id: true, organizationId: true, expiryDuration: true },
  });
  if (!due.length) return 0;
  return claimAndPublishDueAnnouncements(due, now);
};

/** Earliest upcoming scheduled publication timestamp for an organization (metadata-free). */
export const nextScheduledAnnouncementAt = async (
  organizationId: string,
  now = new Date(),
): Promise<string | null> => {
  const next = await prisma.announcement.findFirst({
    where: {
      organizationId,
      status: "scheduled",
      scheduledFor: { gt: now },
      OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
    },
    orderBy: { scheduledFor: "asc" },
    select: { scheduledFor: true },
  });
  return next?.scheduledFor ? next.scheduledFor.toISOString() : null;
};

let announcementSchedulerTimer: NodeJS.Timeout | null = null;
let announcementSchedulerRunning = false;

const runAnnouncementScheduler = async () => {
  if (announcementSchedulerRunning) return;
  announcementSchedulerRunning = true;
  try {
    await promoteAllDueAnnouncements();
  } catch (error) {
    logger.warn(
      { err: error instanceof Error ? error.message : String(error) },
      "Scheduled announcement promotion failed",
    );
  } finally {
    announcementSchedulerRunning = false;
  }
};

/** Started by the HTTP server only; tests and scripts never promote in the background. */
export const startAnnouncementScheduler = (intervalMs = 10_000) => {
  if (announcementSchedulerTimer) return;
  announcementSchedulerTimer = setInterval(() => void runAnnouncementScheduler(), intervalMs);
  announcementSchedulerTimer.unref();
  void runAnnouncementScheduler();
};

export const stopAnnouncementScheduler = () => {
  if (announcementSchedulerTimer) clearInterval(announcementSchedulerTimer);
  announcementSchedulerTimer = null;
};

export type ComplianceRow = {
  membershipId: string;
  userId: string;
  name: string;
  email: string;
  department: string | null;
  designation: string | null;
  status: "acknowledged" | "pending";
  acknowledgedAt: string | null;
};

/**
 * Version-specific compliance. Pending is computed lazily as
 * (applicable employed members) − (members who acknowledged this exact version),
 * so joiners after publish and re-acks for new versions are always correct.
 */
export type VersionComplianceOptions = {
  page?: number;
  pageSize?: number;
  search?: string;
  status?: string;
};

export const versionCompliance = async (
  organizationId: string,
  versionId: string,
  options?: VersionComplianceOptions,
) => {
  const version = await prisma.companyPolicyVersion.findFirst({
    where: { id: versionId, organizationId },
    include: { policy: { include: { targets: true } } },
  });
  if (!version) {
    return null;
  }
  const targets: AudienceTarget[] = version.policy.targets.map((row) => ({
    targetType: row.targetType,
    targetValue: row.targetValue,
  }));
  const [applicable, acks] = await Promise.all([
    prisma.membership.findMany({
      where: applicableMembershipFilter(organizationId, targets),
      select: {
        id: true,
        user: { select: { id: true, firstName: true, lastName: true, email: true } },
        department: { select: { name: true } },
        designation: { select: { name: true } },
      },
    }),
    prisma.companyPolicyAcknowledgement.findMany({
      where: { organizationId, policyVersionId: versionId, status: "acknowledged" },
      select: { membershipId: true, acknowledgedAt: true },
    }),
  ]);
  const ackedAt = new Map(acks.map((row) => [row.membershipId, row.acknowledgedAt]));
  const allRows: ComplianceRow[] = applicable.map((member) => {
    const acknowledgedAt = ackedAt.get(member.id) ?? null;
    return {
      membershipId: member.id,
      userId: member.user.id,
      name:
        [member.user.firstName, member.user.lastName].filter(Boolean).join(" ") ||
        member.user.email,
      email: member.user.email,
      department: member.department?.name ?? null,
      designation: member.designation?.name ?? null,
      status: acknowledgedAt ? ("acknowledged" as const) : ("pending" as const),
      acknowledgedAt: acknowledgedAt ? acknowledgedAt.toISOString() : null,
    };
  });
  const acknowledged = allRows.filter((row) => row.status === "acknowledged").length;
  const applicableCount = allRows.length;
  const pending = applicableCount - acknowledged;
  const percent = applicableCount === 0 ? 100 : Math.round((acknowledged / applicableCount) * 100);

  let filteredRows = allRows;
  if (options) {
    if (options.status === "acknowledged") {
      filteredRows = filteredRows.filter((row) => row.status === "acknowledged");
    } else if (options.status === "pending") {
      filteredRows = filteredRows.filter((row) => row.status === "pending");
    }
    if (options.search) {
      const q = options.search.toLowerCase().trim();
      if (q) {
        filteredRows = filteredRows.filter(
          (row) => row.name.toLowerCase().includes(q) || row.email.toLowerCase().includes(q),
        );
      }
    }
  }

  const totalFiltered = filteredRows.length;
  const page = options?.page ? Math.max(1, options.page) : 1;
  const pageSize = options?.pageSize ? Math.max(1, options.pageSize) : 10;
  const totalPages = Math.max(1, Math.ceil(totalFiltered / pageSize));

  const rows = options ? filteredRows.slice((page - 1) * pageSize, page * pageSize) : allRows;

  return {
    version,
    rows,
    summary: { applicable: applicableCount, acknowledged, pending, percent },
    pagination: {
      page,
      pageSize,
      total: totalFiltered,
      totalPages,
    },
  };
};
