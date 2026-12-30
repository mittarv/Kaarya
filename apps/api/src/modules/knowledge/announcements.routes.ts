import { randomUUID } from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import { actorDisplayName, writeAuditLog } from "../../lib/audit.js";
import { prisma } from "../../lib/prisma.js";
import { getBlobStorage } from "../../lib/storage/create-blob-storage.js";
import { announcementImageObjectKey } from "../../lib/storage/document-keys.js";
import {
  requireAuth,
  requireOrgMember,
  requirePermission,
  type AuthedRequest,
} from "../../middleware/auth.js";
import { requireModuleEnabled } from "../../middleware/module-enabled.js";
import {
  ANNOUNCEMENT_IMAGE_EXT,
  parseAnnouncementUpload,
  type AnnouncementUploadFile,
  type AnnouncementUploadRequest,
} from "../../middleware/parse-announcement-upload.js";
import {
  applicableMembershipFilter,
  audienceApplies,
  isTargetType,
  type AudienceTarget,
} from "./applicability.js";
import {
  ANNOUNCEMENT_EXPIRY_DURATIONS,
  activePublishedAnnouncementWhere,
  computeAnnouncementExpiry,
  isPredefinedExpiryDuration,
  nextScheduledAnnouncementAt,
  promoteDueAnnouncements,
} from "./knowledge.service.js";
import { notifyAnnouncementPublished } from "../notifications/events/knowledge.js";
import { serializeAnnouncement } from "./serialize-knowledge.js";

const router = Router();
router.use(requireAuth, requireOrgMember, requireModuleEnabled("knowledge"));

const paramId = (value: string | string[] | undefined) => String(value ?? "");

const targetSchema = z.object({
  targetType: z.enum(["organization", "department", "designation", "location"]),
  targetValue: z.string().trim().min(1).max(191),
});

const upsertSchema = z
  .object({
    title: z.string().trim().max(191),
    content: z.string().trim().max(200_000),
    targets: z.array(targetSchema).optional().default([]),
    scheduledFor: z.string().datetime().optional().nullable(),
    expiresAt: z.string().datetime().optional().nullable(),
    expiryDuration: z.enum(ANNOUNCEMENT_EXPIRY_DURATIONS).optional().nullable(),
    publish: z.boolean().optional().default(false),
  })
  .superRefine((data, ctx) => {
    if (data.expiryDuration === "custom" && !data.expiresAt) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["expiresAt"],
        message: "Expiry date and time are required for custom expiry.",
      });
    }
    const publishing = Boolean(data.publish) || Boolean(data.scheduledFor);
    if (publishing) {
      if (data.title.trim().length < 2) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["title"],
          message: "Title is required to publish.",
        });
      }
      if (data.content.trim().length < 1) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["content"],
          message: "Body is required to publish.",
        });
      }
      return;
    }
    // Drafts may be incomplete, but need at least a title or body to reopen later.
    if (!data.title.trim() && !data.content.trim()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["title"],
        message: "Add a title or body before saving a draft.",
      });
    }
  });

const editSchema = z.object({
  title: z.string().trim().max(191).optional(),
  content: z.string().trim().max(200_000).optional(),
  targets: z.array(targetSchema).optional(),
  scheduledFor: z.string().datetime().optional().nullable(),
  expiresAt: z.string().datetime().optional().nullable(),
  expiryDuration: z.enum(ANNOUNCEMENT_EXPIRY_DURATIONS).optional().nullable(),
  status: z.enum(["draft", "scheduled", "published", "archived"]).optional(),
  publish: z.boolean().optional(),
  removeImage: z.boolean().optional().default(false),
});

type AnnouncementAuthedUploadRequest = AuthedRequest & AnnouncementUploadRequest;

const toOptionalBool = (value: unknown): boolean | undefined => {
  if (value === undefined || value === "") return undefined;
  if (value === true || value === "true" || value === "1") return true;
  if (value === false || value === "false" || value === "0") return false;
  return undefined;
};

const normalizeAnnouncementBody = (
  req: AnnouncementAuthedUploadRequest,
): Record<string, unknown> => {
  if (!req.announcementUpload) {
    return (req.body ?? {}) as Record<string, unknown>;
  }
  const fields = req.announcementUpload.fields;
  const parseTargets = (raw?: string) => {
    if (raw === undefined) return undefined;
    if (!raw.trim()) return [];
    try {
      return JSON.parse(raw);
    } catch {
      return raw;
    }
  };
  const nullableIso = (raw?: string) => {
    if (raw === undefined) return undefined;
    const trimmed = raw.trim();
    return trimmed ? trimmed : null;
  };
  return {
    ...(fields.title !== undefined ? { title: fields.title } : {}),
    ...(fields.content !== undefined ? { content: fields.content } : {}),
    ...(fields.targets !== undefined ? { targets: parseTargets(fields.targets) } : {}),
    ...(fields.scheduledFor !== undefined
      ? { scheduledFor: nullableIso(fields.scheduledFor) }
      : {}),
    ...(fields.expiresAt !== undefined ? { expiresAt: nullableIso(fields.expiresAt) } : {}),
    ...(fields.expiryDuration !== undefined
      ? { expiryDuration: nullableIso(fields.expiryDuration) }
      : {}),
    ...(fields.status !== undefined && fields.status.trim()
      ? { status: fields.status.trim() }
      : {}),
    ...(toOptionalBool(fields.publish) !== undefined
      ? { publish: toOptionalBool(fields.publish) }
      : {}),
    ...(toOptionalBool(fields.removeImage) !== undefined
      ? { removeImage: toOptionalBool(fields.removeImage) }
      : {}),
  };
};

const storeAnnouncementImage = async (
  organizationId: string,
  announcementId: string,
  file: AnnouncementUploadFile,
) => {
  const ext = ANNOUNCEMENT_IMAGE_EXT[file.mime] ?? "png";
  const imageStorageKey = `${randomUUID()}.${ext}`;
  await getBlobStorage().putObject(
    announcementImageObjectKey(organizationId, announcementId, imageStorageKey),
    file.buffer,
    file.mime,
  );
  return {
    imageStorageKey,
    imageFileName: file.fileName.slice(0, 255),
    imageMimeType: file.mime,
    imageFileSize: file.buffer.length,
  };
};

const cleanupAnnouncementImage = async (
  organizationId: string,
  announcementId: string,
  storageKey: string | null | undefined,
) => {
  if (!storageKey) return;
  await getBlobStorage()
    .deleteObject(announcementImageObjectKey(organizationId, announcementId, storageKey))
    .catch(() => undefined);
};

const dedupeTargets = (targets: AudienceTarget[]) => {
  const seen = new Set<string>();
  const out: AudienceTarget[] = [];
  for (const target of targets) {
    if (!isTargetType(target.targetType)) continue;
    const key = `${target.targetType}:${target.targetValue}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(target);
  }
  return out;
};

const canManage = (req: AuthedRequest) => (req.permissions ?? []).includes("announcements.create");

const resolveStatus = (publish: boolean, scheduledFor: Date | null, now: Date) => {
  if (scheduledFor && scheduledFor.getTime() > now.getTime()) {
    return { status: "scheduled" as const, publishedAt: null as Date | null };
  }
  if (publish) {
    return { status: "published" as const, publishedAt: now };
  }
  return { status: "draft" as const, publishedAt: null as Date | null };
};

const appliesToSubject = (
  targets: { targetType: string; targetValue: string }[],
  subject: {
    departmentId: string | null;
    designationId: string | null;
    workLocation: string | null;
  },
) => audienceApplies(targets, subject);

const loadEmployedSubject = (organizationId: string, membershipId: string) =>
  prisma.membership.findFirst({
    where: {
      id: membershipId,
      organizationId,
      isEmployed: true,
      employmentStatus: { not: "exited" },
    },
    select: { id: true, departmentId: true, designationId: true, workLocation: true },
  });

const earliestExpiryIso = (rows: Array<{ expiresAt: Date | null }>): string | null => {
  let earliest: Date | null = null;
  for (const row of rows) {
    if (!row.expiresAt) continue;
    if (!earliest || row.expiresAt.getTime() < earliest.getTime()) {
      earliest = row.expiresAt;
    }
  }
  return earliest ? earliest.toISOString() : null;
};

const loadEmployeeAnnouncements = async (
  organizationId: string,
  membershipId: string,
  now = new Date(),
) => {
  const subject = await loadEmployedSubject(organizationId, membershipId);
  if (!subject) return { rows: [], unreadCount: 0, unseenCount: 0, nextExpiresAt: null };

  const [rows, nextScheduledAt] = await Promise.all([
    prisma.announcement.findMany({
      where: activePublishedAnnouncementWhere(organizationId, now),
      include: {
        targets: true,
        reads: { where: { membershipId } },
        exposures: { where: { membershipId } },
      },
      orderBy: { publishedAt: "desc" },
    }),
    nextScheduledAnnouncementAt(organizationId, now),
  ]);
  const applicable = rows.filter((row) => appliesToSubject(row.targets, subject));
  const unreadCount = applicable.filter((row) => row.reads.length === 0).length;
  const unseenCount = applicable.filter(
    (row) => row.reads.length === 0 && row.exposures.length === 0,
  ).length;
  const nextExpiresAt = earliestExpiryIso(applicable);
  return { rows: applicable, unreadCount, unseenCount, nextExpiresAt, nextScheduledAt };
};

/** GET /api/org/announcements */
router.get(
  "/",
  requireAuth,
  requirePermission("announcements.view"),
  async (req: AuthedRequest, res) => {
    await promoteDueAnnouncements(req.organizationId!);
    if (canManage(req)) {
      const rows = await prisma.announcement.findMany({
        where: { organizationId: req.organizationId!, status: { not: "deleted" } },
        include: { targets: true },
        orderBy: { updatedAt: "desc" },
      });
      res.json({ success: true, data: rows.map((row) => serializeAnnouncement(row)) });
      return;
    }
    if (!req.membershipId) {
      res.json({ success: true, data: [] });
      return;
    }
    const subject = await loadEmployedSubject(req.organizationId!, req.membershipId);
    if (!subject) {
      res.json({ success: true, data: [] });
      return;
    }
    const rows = await prisma.announcement.findMany({
      where: activePublishedAnnouncementWhere(req.organizationId!),
      include: { targets: true, reads: { where: { membershipId: req.membershipId } } },
      orderBy: { publishedAt: "desc" },
    });
    const data = rows
      .filter((row) => appliesToSubject(row.targets, subject))
      .map((row) =>
        serializeAnnouncement(row, {
          read: row.reads.length > 0,
          readAt: row.reads[0]?.readAt ?? null,
        }),
      );
    res.json({ success: true, data });
  },
);

/** GET /api/org/announcements/unread-count */
router.get(
  "/unread-count",
  requireAuth,
  requirePermission("announcements.view"),
  async (req: AuthedRequest, res) => {
    await promoteDueAnnouncements(req.organizationId!);
    if (!req.membershipId) {
      res.json({ success: true, data: { unread: 0, unseen: 0 } });
      return;
    }
    const state = await loadEmployeeAnnouncements(req.organizationId!, req.membershipId);
    res.json({ success: true, data: { unread: state.unreadCount, unseen: state.unseenCount } });
  },
);

/** GET /api/org/announcements/employee-feed — always returns this membership's audience. */
router.get(
  "/employee-feed",
  requireAuth,
  requirePermission("announcements.view"),
  async (req: AuthedRequest, res) => {
    await promoteDueAnnouncements(req.organizationId!);
    if (!req.membershipId) {
      res.json({
        success: true,
        data: {
          announcements: [],
          unreadCount: 0,
          unseenCount: 0,
          nextExpiresAt: null,
          nextScheduledAt: null,
        },
      });
      return;
    }
    const state = await loadEmployeeAnnouncements(req.organizationId!, req.membershipId);
    const announcements = state.rows.map((row) =>
      Object.assign(
        serializeAnnouncement(row, {
          read: row.reads.length > 0,
          readAt: row.reads[0]?.readAt ?? null,
        }),
        {
          firstShownAt: row.exposures[0]?.firstShownAt.toISOString() ?? null,
          dismissedAt: row.exposures[0]?.dismissedAt?.toISOString() ?? null,
        },
      ),
    );
    res.json({
      success: true,
      data: {
        announcements,
        unreadCount: state.unreadCount,
        unseenCount: state.unseenCount,
        nextExpiresAt: state.nextExpiresAt,
        nextScheduledAt: state.nextScheduledAt,
      },
    });
  },
);

/** POST /api/org/announcements/employee-popup — claims unseen unread announcements for auto display. */
router.post(
  "/employee-popup",
  requireAuth,
  requirePermission("announcements.view"),
  async (req: AuthedRequest, res) => {
    await promoteDueAnnouncements(req.organizationId!);
    if (!req.membershipId) {
      res.json({
        success: true,
        data: {
          announcements: [],
          unreadCount: 0,
          unseenCount: 0,
          nextExpiresAt: null,
          nextScheduledAt: null,
        },
      });
      return;
    }
    const state = await loadEmployeeAnnouncements(req.organizationId!, req.membershipId);
    const unseen = state.rows.filter((row) => row.reads.length === 0 && row.exposures.length === 0);
    if (unseen.length) {
      await prisma.announcementExposure.createMany({
        data: unseen.map((row) => ({
          organizationId: req.organizationId!,
          announcementId: row.id,
          membershipId: req.membershipId!,
        })),
        skipDuplicates: true,
      });
    }
    const announcements = unseen.map((row) => serializeAnnouncement(row, { read: false }));
    res.json({
      success: true,
      data: {
        announcements,
        unreadCount: state.unreadCount,
        unseenCount: Math.max(0, state.unseenCount - unseen.length),
        nextExpiresAt: state.nextExpiresAt,
        nextScheduledAt: state.nextScheduledAt,
      },
    });
  },
);

const dismissSchema = z.object({ announcementIds: z.array(z.string().uuid()) });
const employeeReadSchema = z.object({ announcementId: z.string().uuid() });

/** POST /api/org/announcements/employee-read — explicit employee read, including admin-employees. */
router.post(
  "/employee-read",
  requireAuth,
  requirePermission("announcements.view"),
  async (req: AuthedRequest, res) => {
    const parsed = employeeReadSchema.safeParse(req.body);
    if (!parsed.success || !req.membershipId) {
      res.status(400).json({ success: false, message: "Invalid announcement read request." });
      return;
    }
    const row = await prisma.announcement.findFirst({
      where: {
        id: parsed.data.announcementId,
        ...activePublishedAnnouncementWhere(req.organizationId!),
      },
      include: { targets: true },
    });
    if (!row) {
      res.status(404).json({ success: false, message: "Announcement not found." });
      return;
    }
    const subject = await loadEmployedSubject(req.organizationId!, req.membershipId);
    if (!subject || !appliesToSubject(row.targets, subject)) {
      res.status(404).json({ success: false, message: "Announcement not found." });
      return;
    }
    const read = await prisma.announcementRead.upsert({
      where: {
        announcementId_membershipId: {
          announcementId: row.id,
          membershipId: req.membershipId,
        },
      },
      create: { announcementId: row.id, membershipId: req.membershipId },
      update: {},
      select: { readAt: true },
    });
    res.json({
      success: true,
      data: { announcementId: row.id, readAt: read.readAt.toISOString() },
    });
  },
);

/** POST /api/org/announcements/employee-dismiss — records dismissal without marking read. */
router.post(
  "/employee-dismiss",
  requireAuth,
  requirePermission("announcements.view"),
  async (req: AuthedRequest, res) => {
    const parsed = dismissSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ success: false, message: "Invalid announcement dismissal request." });
      return;
    }
    if (req.membershipId && parsed.data.announcementIds.length) {
      await prisma.announcementExposure.updateMany({
        where: {
          organizationId: req.organizationId!,
          membershipId: req.membershipId,
          announcementId: { in: parsed.data.announcementIds },
        },
        data: { dismissedAt: new Date() },
      });
    }
    res.json({ success: true });
  },
);

/** GET /api/org/announcements/:id/image — serves an announcement's optional image attachment. */
router.get(
  "/:id/image",
  requireAuth,
  requirePermission("announcements.view"),
  async (req: AuthedRequest, res) => {
    await promoteDueAnnouncements(req.organizationId!);
    const row = await prisma.announcement.findFirst({
      where: { id: paramId(req.params.id), organizationId: req.organizationId! },
      include: { targets: true },
    });
    if (!row || row.status === "deleted" || !row.imageStorageKey) {
      res.status(404).json({ success: false, message: "Announcement image not found." });
      return;
    }
    if (!canManage(req)) {
      if (!req.membershipId) {
        res
          .status(403)
          .json({ success: false, message: "You do not have access to this announcement." });
        return;
      }
      const subject = await loadEmployedSubject(req.organizationId!, req.membershipId);
      if (
        !subject ||
        !appliesToSubject(row.targets, subject) ||
        row.status !== "published" ||
        (row.expiresAt !== null && row.expiresAt.getTime() <= Date.now())
      ) {
        res.status(404).json({ success: false, message: "Announcement image not found." });
        return;
      }
    }
    try {
      const buffer = await getBlobStorage().getObject(
        announcementImageObjectKey(req.organizationId!, row.id, row.imageStorageKey),
      );
      const safeName =
        (row.imageFileName || "announcement-image").replace(/[^\w\s.-]/g, "").trim() ||
        "announcement-image";
      res.setHeader("Content-Type", row.imageMimeType || "application/octet-stream");
      res.setHeader("Content-Disposition", `inline; filename="${safeName}"`);
      res.setHeader("Cache-Control", "private, max-age=300");
      res.send(buffer);
    } catch {
      res.status(404).json({ success: false, message: "Announcement image not found." });
    }
  },
);

/** GET /api/org/announcements/:id — marks read for employees */
router.get(
  "/:id",
  requireAuth,
  requirePermission("announcements.view"),
  async (req: AuthedRequest, res) => {
    await promoteDueAnnouncements(req.organizationId!);
    const row = await prisma.announcement.findFirst({
      where: { id: paramId(req.params.id), organizationId: req.organizationId! },
      include: { targets: true },
    });
    if (!row || row.status === "deleted") {
      res.status(404).json({ success: false, message: "Announcement not found." });
      return;
    }
    if (!canManage(req)) {
      if (!req.membershipId) {
        res
          .status(403)
          .json({ success: false, message: "You do not have access to this announcement." });
        return;
      }
      const subject = await loadEmployedSubject(req.organizationId!, req.membershipId);
      if (
        !subject ||
        !appliesToSubject(row.targets, subject) ||
        row.status !== "published" ||
        (row.expiresAt !== null && row.expiresAt.getTime() <= Date.now())
      ) {
        res.status(404).json({ success: false, message: "Announcement not found." });
        return;
      }
      await prisma.announcementRead.upsert({
        where: {
          announcementId_membershipId: {
            announcementId: row.id,
            membershipId: req.membershipId,
          },
        },
        create: { announcementId: row.id, membershipId: req.membershipId },
        update: {},
      });
      res.json({ success: true, data: serializeAnnouncement(row, { read: true }) });
      return;
    }
    res.json({ success: true, data: serializeAnnouncement(row) });
  },
);

/** POST /api/org/announcements */
router.post(
  "/",
  requireAuth,
  requirePermission("announcements.create"),
  parseAnnouncementUpload,
  async (req: AnnouncementAuthedUploadRequest, res) => {
    const parsed = upsertSchema.safeParse(normalizeAnnouncementBody(req));
    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message: parsed.error.issues[0]?.message ?? "Invalid announcement.",
        code: "validation_error",
      });
      return;
    }
    const now = new Date();
    const scheduledFor = parsed.data.scheduledFor ? new Date(parsed.data.scheduledFor) : null;
    if (scheduledFor && scheduledFor.getTime() <= now.getTime()) {
      res.status(400).json({
        success: false,
        message: "Scheduled publication time must be in the future.",
        code: "validation_error",
      });
      return;
    }
    const { status, publishedAt } = resolveStatus(parsed.data.publish, scheduledFor, now);
    const expiryDuration = parsed.data.expiryDuration ?? (parsed.data.expiresAt ? "custom" : "7d");
    let expiresAt: Date | null = null;
    if (isPredefinedExpiryDuration(expiryDuration)) {
      expiresAt =
        status === "published"
          ? computeAnnouncementExpiry(expiryDuration, publishedAt ?? now)
          : null;
    } else {
      if (!parsed.data.expiresAt) {
        res.status(400).json({
          success: false,
          message: "Expiry date and time are required for custom expiry.",
          code: "validation_error",
        });
        return;
      }
      expiresAt = new Date(parsed.data.expiresAt);
    }
    const activeFrom = status === "scheduled" && scheduledFor ? scheduledFor : now;
    if (
      expiresAt &&
      (status === "published" || status === "scheduled") &&
      expiresAt.getTime() <= activeFrom.getTime()
    ) {
      res.status(400).json({
        success: false,
        message: "Expiry must be later than the publication time.",
        code: "validation_error",
      });
      return;
    }
    const targets = dedupeTargets(parsed.data.targets);
    const announcementId = randomUUID();
    const imageFile = req.announcementUpload?.file;
    const imageMeta = imageFile
      ? await storeAnnouncementImage(req.organizationId!, announcementId, imageFile)
      : null;
    let row;
    try {
      row = await prisma.announcement.create({
        data: {
          id: announcementId,
          organizationId: req.organizationId!,
          title: parsed.data.title.trim(),
          content: parsed.data.content.trim(),
          ...imageMeta,
          status,
          publishedAt,
          scheduledFor: status === "scheduled" ? scheduledFor : null,
          expiresAt,
          expiryDuration,
          createdByUserId: req.user!.id,
          updatedByUserId: req.user!.id,
          targets: targets.length
            ? {
                create: targets.map((t) => ({
                  targetType: t.targetType,
                  targetValue: t.targetValue,
                })),
              }
            : undefined,
        },
        include: { targets: true },
      });
    } catch (error) {
      if (imageMeta) {
        await cleanupAnnouncementImage(
          req.organizationId!,
          announcementId,
          imageMeta.imageStorageKey,
        );
      }
      throw error;
    }
    await writeAuditLog(prisma, {
      organizationId: req.organizationId!,
      actorUserId: req.user!.id,
      actorName: actorDisplayName(req.user),
      action: "CREATE",
      entityType: "announcement",
      entityId: row.id,
      module: "operations",
      feature: "announcements",
      description: `Created announcement ${row.title}.`,
      metadata: { status, hasImage: Boolean(row.imageStorageKey) },
    });
    if (row.status === "published") {
      await notifyAnnouncementPublished(req.organizationId!, row.id, req.membershipId ?? null);
    }
    res.status(201).json({ success: true, data: serializeAnnouncement(row) });
  },
);

/** PATCH /api/org/announcements/:id */
router.patch(
  "/:id",
  requireAuth,
  requirePermission("announcements.edit"),
  parseAnnouncementUpload,
  async (req: AnnouncementAuthedUploadRequest, res) => {
    const parsed = editSchema.safeParse(normalizeAnnouncementBody(req));
    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message: parsed.error.issues[0]?.message ?? "Invalid announcement.",
        code: "validation_error",
      });
      return;
    }
    const existing = await prisma.announcement.findFirst({
      where: { id: paramId(req.params.id), organizationId: req.organizationId! },
    });
    if (!existing || existing.status === "deleted") {
      res.status(404).json({ success: false, message: "Announcement not found." });
      return;
    }
    const now = new Date();
    const scheduledFor =
      parsed.data.scheduledFor === undefined
        ? existing.scheduledFor
        : parsed.data.scheduledFor
          ? new Date(parsed.data.scheduledFor)
          : null;
    const nextExpiryDuration =
      parsed.data.expiryDuration !== undefined
        ? parsed.data.expiryDuration
        : parsed.data.expiresAt !== undefined && parsed.data.expiresAt !== null
          ? "custom"
          : existing.expiryDuration;
    const expiryDurationChanged =
      parsed.data.expiryDuration !== undefined &&
      parsed.data.expiryDuration !== existing.expiryDuration;
    const customExpiresAt =
      parsed.data.expiresAt === undefined
        ? existing.expiresAt
        : parsed.data.expiresAt
          ? new Date(parsed.data.expiresAt)
          : null;
    const expiresAtChanged =
      parsed.data.expiresAt !== undefined &&
      (existing.expiresAt?.getTime() ?? null) !== (customExpiresAt?.getTime() ?? null);
    const scheduleChanged =
      parsed.data.scheduledFor !== undefined &&
      (existing.scheduledFor?.getTime() ?? null) !== (scheduledFor?.getTime() ?? null);
    if (scheduleChanged && scheduledFor && scheduledFor.getTime() <= now.getTime()) {
      res.status(400).json({
        success: false,
        message: "Scheduled publication time must be in the future.",
        code: "validation_error",
      });
      return;
    }
    let status = parsed.data.status ?? existing.status;
    if (parsed.data.publish === true) {
      status = scheduledFor && scheduledFor.getTime() > now.getTime() ? "scheduled" : "published";
    } else if (parsed.data.publish === false && status === "published") {
      status = "draft";
    }
    let publishedAt = existing.publishedAt;
    if (status === "published") {
      if (!parsed.data.title?.trim() && existing.title.trim().length < 2) {
        res.status(400).json({ success: false, message: "Title is required to publish." });
        return;
      }
      if (!parsed.data.content?.trim() && existing.content.trim().length < 1) {
        res.status(400).json({ success: false, message: "Body is required to publish." });
        return;
      }
      publishedAt = publishedAt ?? now;
    }
    if (status === "draft") {
      publishedAt = null;
    }
    if (status === "scheduled" && scheduledFor && scheduledFor.getTime() <= now.getTime()) {
      status = "published";
      publishedAt = publishedAt ?? now;
    }
    let expiresAt: Date | null = existing.expiresAt;
    if (isPredefinedExpiryDuration(nextExpiryDuration)) {
      if (status === "draft" || status === "scheduled") {
        expiresAt = null;
      } else if (status === "published") {
        if (existing.status !== "published") {
          expiresAt = computeAnnouncementExpiry(nextExpiryDuration, publishedAt ?? now);
        } else if (expiryDurationChanged) {
          expiresAt = computeAnnouncementExpiry(
            nextExpiryDuration,
            existing.publishedAt ?? publishedAt ?? now,
          );
        } else {
          expiresAt = existing.expiresAt;
        }
      }
    } else if (nextExpiryDuration === "custom") {
      expiresAt = customExpiresAt;
      if (!expiresAt) {
        res.status(400).json({
          success: false,
          message: "Expiry date and time are required for custom expiry.",
          code: "validation_error",
        });
        return;
      }
    } else {
      expiresAt = customExpiresAt;
    }
    const activating =
      existing.status !== status && (status === "published" || status === "scheduled");
    const activeFrom = status === "scheduled" && scheduledFor ? scheduledFor : now;
    if (
      expiresAt &&
      (status === "published" || status === "scheduled") &&
      (expiresAtChanged ||
        expiryDurationChanged ||
        scheduleChanged ||
        activating ||
        parsed.data.publish === true) &&
      expiresAt.getTime() <= activeFrom.getTime()
    ) {
      res.status(400).json({
        success: false,
        message: "Expiry must be later than the publication time.",
        code: "validation_error",
      });
      return;
    }
    const nextTitle = parsed.data.title !== undefined ? parsed.data.title.trim() : existing.title;
    const nextContent =
      parsed.data.content !== undefined ? parsed.data.content.trim() : existing.content;
    if (status === "published" || status === "scheduled") {
      if (nextTitle.trim().length < 2) {
        res.status(400).json({ success: false, message: "Title is required to publish." });
        return;
      }
      if (nextContent.trim().length < 1) {
        res.status(400).json({ success: false, message: "Body is required to publish." });
        return;
      }
    }
    const imageFile = req.announcementUpload?.file;
    const removingImage = Boolean(parsed.data.removeImage && !imageFile);
    const oldImageKey = existing.imageStorageKey;
    const imageMeta = imageFile
      ? await storeAnnouncementImage(req.organizationId!, existing.id, imageFile)
      : null;
    try {
      await prisma.$transaction(async (tx) => {
        await tx.announcement.update({
          where: { id: existing.id },
          data: {
            title: nextTitle,
            content: nextContent,
            ...(imageMeta
              ? imageMeta
              : removingImage
                ? {
                    imageStorageKey: null,
                    imageFileName: null,
                    imageMimeType: null,
                    imageFileSize: null,
                  }
                : {}),
            status,
            publishedAt,
            scheduledFor: status === "scheduled" ? scheduledFor : null,
            expiresAt,
            expiryDuration: nextExpiryDuration,
            updatedByUserId: req.user!.id,
          },
        });
        if (parsed.data.targets) {
          const targets = dedupeTargets(parsed.data.targets);
          await tx.announcementTarget.deleteMany({ where: { announcementId: existing.id } });
          if (targets.length) {
            await tx.announcementTarget.createMany({
              data: targets.map((t) => ({
                announcementId: existing.id,
                targetType: t.targetType,
                targetValue: t.targetValue,
              })),
            });
          }
        }
      });
    } catch (error) {
      if (imageMeta) {
        await cleanupAnnouncementImage(req.organizationId!, existing.id, imageMeta.imageStorageKey);
      }
      throw error;
    }
    if ((imageMeta || removingImage) && oldImageKey && oldImageKey !== imageMeta?.imageStorageKey) {
      await cleanupAnnouncementImage(req.organizationId!, existing.id, oldImageKey);
    }
    const row = await prisma.announcement.findFirstOrThrow({
      where: { id: existing.id },
      include: { targets: true },
    });
    await writeAuditLog(prisma, {
      organizationId: req.organizationId!,
      actorUserId: req.user!.id,
      actorName: actorDisplayName(req.user),
      action: "UPDATE",
      entityType: "announcement",
      entityId: row.id,
      module: "operations",
      feature: "announcements",
      description: `Updated announcement ${row.title}.`,
      metadata: { status },
    });
    if (existing.status !== "published" && row.status === "published") {
      await notifyAnnouncementPublished(req.organizationId!, row.id, req.membershipId ?? null);
    }
    res.json({ success: true, data: serializeAnnouncement(row) });
  },
);

/** DELETE /api/org/announcements/:id — soft delete */
router.delete(
  "/:id",
  requireAuth,
  requirePermission("announcements.delete"),
  async (req: AuthedRequest, res) => {
    const existing = await prisma.announcement.findFirst({
      where: { id: paramId(req.params.id), organizationId: req.organizationId! },
    });
    if (!existing || existing.status === "deleted") {
      res.status(404).json({ success: false, message: "Announcement not found." });
      return;
    }
    await prisma.announcement.update({
      where: { id: existing.id },
      data: { status: "deleted", updatedByUserId: req.user!.id },
    });
    await writeAuditLog(prisma, {
      organizationId: req.organizationId!,
      actorUserId: req.user!.id,
      actorName: actorDisplayName(req.user),
      action: "DELETE",
      entityType: "announcement",
      entityId: existing.id,
      module: "operations",
      feature: "announcements",
      description: `Deleted announcement ${existing.title || "Untitled announcement"}.`,
      metadata: { previousStatus: existing.status },
    });
    res.json({ success: true, message: "Announcement deleted." });
  },
);

/** GET /api/org/announcements/:id/stats */
router.get(
  "/:id/stats",
  requireAuth,
  requirePermission("announcements.stats"),
  async (req: AuthedRequest, res) => {
    const announcement = await prisma.announcement.findFirst({
      where: { id: paramId(req.params.id), organizationId: req.organizationId! },
      include: { targets: true },
    });
    if (!announcement || announcement.status === "deleted") {
      res.status(404).json({ success: false, message: "Announcement not found." });
      return;
    }
    const targets: AudienceTarget[] = announcement.targets.map((row) => ({
      targetType: row.targetType,
      targetValue: row.targetValue,
    }));
    const [audience, reads] = await Promise.all([
      prisma.membership.count({
        where: applicableMembershipFilter(req.organizationId!, targets),
      }),
      prisma.announcementRead.count({ where: { announcementId: announcement.id } }),
    ]);
    res.json({
      success: true,
      data: {
        audience,
        reads,
        readPercent: audience === 0 ? 0 : Math.round((reads / audience) * 100),
      },
    });
  },
);

export default router;
