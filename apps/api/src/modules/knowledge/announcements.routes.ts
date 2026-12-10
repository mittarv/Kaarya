import { Router } from "express";
import { z } from "zod";
import { actorDisplayName, writeAuditLog } from "../../lib/audit.js";
import { prisma } from "../../lib/prisma.js";
import {
  requireAuth,
  requireOrgMember,
  requirePermission,
  type AuthedRequest,
} from "../../middleware/auth.js";
import { requireModuleEnabled } from "../../middleware/module-enabled.js";
import {
  applicableMembershipFilter,
  audienceApplies,
  isTargetType,
  type AudienceTarget,
} from "./applicability.js";
import { promoteDueAnnouncements } from "./knowledge.service.js";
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
    publish: z.boolean().optional().default(false),
  })
  .superRefine((data, ctx) => {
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
  status: z.enum(["draft", "scheduled", "published", "archived"]).optional(),
  publish: z.boolean().optional(),
});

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

const loadSubject = (organizationId: string, membershipId: string) =>
  prisma.membership.findFirst({
    where: { id: membershipId, organizationId },
    select: { id: true, departmentId: true, designationId: true, workLocation: true },
  });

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
    const subject = await loadSubject(req.organizationId!, req.membershipId);
    const rows = await prisma.announcement.findMany({
      where: { organizationId: req.organizationId!, status: "published" },
      include: { targets: true, reads: { where: { membershipId: req.membershipId } } },
      orderBy: { publishedAt: "desc" },
    });
    const subjectAttrs = {
      departmentId: subject?.departmentId ?? null,
      designationId: subject?.designationId ?? null,
      workLocation: subject?.workLocation ?? null,
    };
    const data = rows
      .filter((row) => appliesToSubject(row.targets, subjectAttrs))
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
      res.json({ success: true, data: { unread: 0 } });
      return;
    }
    const subject = await loadSubject(req.organizationId!, req.membershipId);
    const rows = await prisma.announcement.findMany({
      where: { organizationId: req.organizationId!, status: "published" },
      include: { targets: true, reads: { where: { membershipId: req.membershipId } } },
    });
    const subjectAttrs = {
      departmentId: subject?.departmentId ?? null,
      designationId: subject?.designationId ?? null,
      workLocation: subject?.workLocation ?? null,
    };
    const count = rows.filter(
      (row) => appliesToSubject(row.targets, subjectAttrs) && row.reads.length === 0,
    ).length;
    res.json({ success: true, data: { unread: count } });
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
      const subject = await loadSubject(req.organizationId!, req.membershipId);
      const applies = appliesToSubject(row.targets, {
        departmentId: subject?.departmentId ?? null,
        designationId: subject?.designationId ?? null,
        workLocation: subject?.workLocation ?? null,
      });
      if (!applies || row.status !== "published") {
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
  async (req: AuthedRequest, res) => {
    const parsed = upsertSchema.safeParse(req.body);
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
    const { status, publishedAt } = resolveStatus(parsed.data.publish, scheduledFor, now);
    const targets = dedupeTargets(parsed.data.targets);
    const row = await prisma.announcement.create({
      data: {
        organizationId: req.organizationId!,
        title: parsed.data.title.trim(),
        content: parsed.data.content.trim(),
        status,
        publishedAt,
        scheduledFor: status === "scheduled" ? scheduledFor : null,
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
      metadata: { status },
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
  async (req: AuthedRequest, res) => {
    const parsed = editSchema.safeParse(req.body);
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
    await prisma.$transaction(async (tx) => {
      await tx.announcement.update({
        where: { id: existing.id },
        data: {
          title: nextTitle,
          content: nextContent,
          status,
          publishedAt,
          scheduledFor: status === "scheduled" ? scheduledFor : null,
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

/** DELETE /api/org/announcements/:id — soft delete / recall */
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
      description: `Recalled announcement ${existing.title}.`,
    });
    res.json({ success: true, message: "Announcement recalled." });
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
