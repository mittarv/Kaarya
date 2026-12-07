import { randomUUID } from "node:crypto";
import { Router, type Response } from "express";
import { z } from "zod";
import { actorDisplayName, writeAuditLog } from "../../lib/audit.js";
import { prisma } from "../../lib/prisma.js";
import { getBlobStorage } from "../../lib/storage/create-blob-storage.js";
import { companyPolicyObjectKey } from "../../lib/storage/document-keys.js";
import {
  requireAnyPermission,
  requireAuth,
  requireOrgMember,
  requirePermission,
  type AuthedRequest,
} from "../../middleware/auth.js";
import { requireModuleEnabled } from "../../middleware/module-enabled.js";
import {
  parsePolicyUpload,
  type PolicyUploadRequest,
} from "../../middleware/parse-policy-upload.js";
import { audienceApplies, isTargetType, type AudienceTarget } from "./applicability.js";
import {
  isLivePolicy,
  nextVersionLabel,
  promoteDuePolicyVersions,
  publishPolicyVersion,
  versionCompliance,
} from "./knowledge.service.js";
import {
  serializeAcknowledgement,
  serializePolicy,
  serializePolicyVersion,
} from "./serialize-knowledge.js";
import { isOrgDefaultMode, POLICY_INHERITANCE } from "./policy-inheritance.js";
import { remindPolicyAcknowledgement } from "../notifications/events/knowledge.js";

const router = Router();
router.use(requireAuth, requireOrgMember, requireModuleEnabled("knowledge"));

const paramId = (value: string | string[] | undefined) => String(value ?? "");
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const DOC_EXT: Record<string, string> = {
  "application/pdf": "pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "image/jpeg": "jpg",
  "image/png": "png",
};

const titleKeyFor = (title: string) => title.trim().toLowerCase();

/** Claim Organization default as an entity-only override (idempotent). */
const claimEntityOverride = async (
  policy: { id: string; inheritanceMode: string; title: string; sourceTemplateId: string | null },
  actorUserId: string,
) => {
  if (!isOrgDefaultMode(policy.inheritanceMode)) {
    return { claimed: false as const, policy };
  }
  const updated = await prisma.companyPolicy.update({
    where: { id: policy.id },
    data: {
      inheritanceMode: POLICY_INHERITANCE.ENTITY_OVERRIDE,
      updatedByUserId: actorUserId,
    },
  });
  return { claimed: true as const, policy: updated };
};

const versionInclude = {
  versions: { orderBy: { createdAt: "desc" as const } },
  targets: true,
};

const targetSchema = z.object({
  targetType: z.enum(["organization", "department", "designation", "location"]),
  targetValue: z.string().trim().max(191).optional().default("*"),
});

const versionInputSchema = z.object({
  versionLabel: z.string().trim().max(40).optional(),
  effectiveOn: z.string().regex(ISO_DATE).optional().nullable(),
  requiresAcknowledgement: z.boolean().optional().default(false),
  body: z.string().max(200_000).optional().nullable(),
  externalUrl: z
    .string()
    .trim()
    .max(2000)
    .optional()
    .nullable()
    .refine((value) => !value || /^https?:\/\//i.test(value), {
      message: "Link must start with http:// or https://",
    }),
  scheduledFor: z.string().datetime().optional().nullable(),
  publish: z.boolean().optional().default(false),
  removeFile: z.boolean().optional().default(false),
});

const createSchema = versionInputSchema.extend({
  title: z.string().trim().min(2).max(191),
  category: z.string().trim().max(120).optional().default(""),
  targets: z.array(targetSchema).optional().default([]),
});

const configureSchema = z.object({
  title: z.string().trim().min(2).max(191).optional(),
  category: z.string().trim().max(120).optional(),
  targets: z.array(targetSchema).optional(),
  effectiveOn: z.string().regex(ISO_DATE).optional().nullable(),
  requiresAcknowledgement: z.boolean().optional(),
});

const toBool = (value: unknown) => value === true || value === "true" || value === "1";
const toDate = (value?: string | null) => (value ? new Date(`${value}T00:00:00.000Z`) : null);

/** Merge multipart fields (all strings) or a JSON body into a normalized object. */
const normalizeBody = (req: PolicyUploadRequest): Record<string, unknown> => {
  if (req.policyUpload) {
    const fields = req.policyUpload.fields;
    const parseTargets = (raw?: string) => {
      if (!raw) return undefined;
      try {
        return JSON.parse(raw);
      } catch {
        return [];
      }
    };
    return {
      title: fields.title,
      category: fields.category,
      versionLabel: fields.versionLabel || undefined,
      effectiveOn: fields.effectiveOn || undefined,
      body: fields.body || undefined,
      externalUrl: fields.externalUrl || undefined,
      scheduledFor: fields.scheduledFor || undefined,
      requiresAcknowledgement: toBool(fields.requiresAcknowledgement),
      publish: toBool(fields.publish),
      removeFile: toBool(fields.removeFile),
      targets: parseTargets(fields.targets),
    };
  }
  return (req.body ?? {}) as Record<string, unknown>;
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

/** Without a membership id (Organization Superadmin) there is no subject; never query with an undefined id. */
const loadSubject = async (organizationId: string, membershipId: string | undefined) => {
  if (!membershipId) return null;
  return prisma.membership.findFirst({
    where: { id: membershipId, organizationId },
    select: {
      id: true,
      departmentId: true,
      designationId: true,
      workLocation: true,
      isEmployed: true,
      employmentStatus: true,
    },
  });
};

const storePolicyFile = async (
  organizationId: string,
  policyId: string,
  file: { buffer: Buffer; mime: string; fileName: string },
) => {
  const ext = DOC_EXT[file.mime] ?? "bin";
  const storageKey = `${randomUUID()}.${ext}`;
  await getBlobStorage().putObject(
    companyPolicyObjectKey(organizationId, policyId, storageKey),
    file.buffer,
    file.mime,
  );
  return {
    storageKey,
    fileName: file.fileName,
    mimeType: file.mime,
    fileSize: file.buffer.length,
  };
};

const cleanupUnreferencedPolicyFile = async (
  organizationId: string,
  policyId: string,
  storageKey: string | null | undefined,
) => {
  if (!storageKey) return;
  const stillReferenced = await prisma.companyPolicyVersion.count({
    where: { organizationId, storageKey },
  });
  if (stillReferenced > 0) return;
  await getBlobStorage()
    .deleteObject(companyPolicyObjectKey(organizationId, policyId, storageKey))
    .catch(() => undefined);
};

/** Resolve the initial status of a freshly created version from its inputs. */
const initialVersionStatus = (input: {
  publish: boolean;
  scheduledFor: Date | null;
  now: Date;
}) => {
  if (input.scheduledFor && input.scheduledFor.getTime() > input.now.getTime()) {
    return "scheduled" as const;
  }
  if (input.publish) {
    return "publish-now" as const;
  }
  return "draft" as const;
};

const canManage = (req: AuthedRequest) =>
  (req.permissions ?? []).some((p) =>
    [
      "knowledge.upload",
      "knowledge.configure",
      "knowledge.archive",
      "knowledge.compliance",
    ].includes(p),
  );

/** GET /api/org/company-policies */
router.get(
  "/",
  requireAuth,
  requireAnyPermission(
    "knowledge.view",
    "knowledge.upload",
    "knowledge.configure",
    "knowledge.archive",
    "knowledge.compliance",
  ),
  async (req: AuthedRequest, res) => {
    await promoteDuePolicyVersions(req.organizationId!);
    const isExplicitAdminView = req.query.view === "admin" && canManage(req);

    type PolicyListItem = ReturnType<typeof serializePolicy> & {
      canAcknowledge: boolean;
      acknowledged: boolean;
    };
    let rawList: PolicyListItem[] = [];

    if (isExplicitAdminView) {
      // ADMIN MANAGEMENT VIEW (Under Overview / Management -> Policies)
      // Admins manage all policies across the organization (draft, scheduled, published, archived)
      const policies = await prisma.companyPolicy.findMany({
        where: { organizationId: req.organizationId!, deletedAt: null },
        include: versionInclude,
        orderBy: { updatedAt: "desc" },
      });
      const subject = req.membershipId
        ? await loadSubject(req.organizationId!, req.membershipId)
        : null;
      const canSelfAck = Boolean(subject?.isEmployed) && subject?.employmentStatus !== "exited";
      let ackByVersion = new Map<string, string>();
      if (canSelfAck && subject) {
        const acks = await prisma.companyPolicyAcknowledgement.findMany({
          where: { organizationId: req.organizationId!, membershipId: subject.id },
          select: { policyVersionId: true, status: true },
        });
        ackByVersion = new Map(acks.map((row) => [row.policyVersionId, row.status]));
      }
      rawList = policies.map((policy) => {
        const current = policy.versions.find((v) => v.id === policy.currentVersionId);
        const targets = policy.targets.map((row) => ({
          targetType: row.targetType,
          targetValue: row.targetValue,
        }));
        const applies =
          canSelfAck &&
          subject &&
          audienceApplies(targets, {
            departmentId: subject.departmentId,
            designationId: subject.designationId,
            workLocation: subject.workLocation,
          });
        return {
          ...serializePolicy(policy),
          canAcknowledge: Boolean(
            applies && current?.status === "published" && current.requiresAcknowledgement,
          ),
          acknowledged: current ? ackByVersion.get(current.id) === "acknowledged" : false,
        };
      });
    } else {
      // EMPLOYEE VIEW (Top sidebar section: Dashboard, Entity & Policies -> Policies)
      // Employees see ONLY published active policies targeted to them.
      const subject = req.membershipId
        ? await loadSubject(req.organizationId!, req.membershipId)
        : null;
      const canSelfAck = Boolean(subject?.isEmployed) && subject?.employmentStatus !== "exited";
      const policies = await prisma.companyPolicy.findMany({
        where: {
          organizationId: req.organizationId!,
          deletedAt: null,
          status: { in: ["active", "published"] },
        },
        include: versionInclude,
        orderBy: { updatedAt: "desc" },
      });
      const acks = subject
        ? await prisma.companyPolicyAcknowledgement.findMany({
            where: { organizationId: req.organizationId!, membershipId: subject.id },
            select: { policyVersionId: true, status: true },
          })
        : [];
      const ackByVersion = new Map(acks.map((row) => [row.policyVersionId, row.status]));
      const subjectAttrs = {
        departmentId: subject?.departmentId ?? null,
        designationId: subject?.designationId ?? null,
        workLocation: subject?.workLocation ?? null,
      };
      rawList = policies
        .filter((policy) => {
          const targets = policy.targets.map((row) => ({
            targetType: row.targetType,
            targetValue: row.targetValue,
          }));
          if (!audienceApplies(targets, subjectAttrs)) return false;
          const current = policy.versions.find((v) => v.id === policy.currentVersionId);
          return isLivePolicy(policy.status) && current?.status === "published";
        })
        .map((policy) => {
          const current = policy.versions.find((v) => v.id === policy.currentVersionId);
          const latestVersions = current ? [current] : [];
          return {
            ...serializePolicy({ ...policy, versions: latestVersions }),
            canAcknowledge: Boolean(
              canSelfAck && current?.status === "published" && current.requiresAcknowledgement,
            ),
            acknowledged: current ? ackByVersion.get(current.id) === "acknowledged" : false,
          };
        });
    }

    const pageParam =
      req.query.page !== undefined ? Math.max(1, Number(req.query.page) || 1) : null;
    const pageSize = Math.max(
      1,
      Math.min(100, Number(req.query.pageSize || req.query.limit || req.query.perPage) || 10),
    );
    const searchQuery =
      typeof req.query.search === "string" ? req.query.search.trim().toLowerCase() : "";
    const statusParam =
      typeof req.query.status === "string" ? req.query.status.trim().toLowerCase() : "all";
    const categoryParam = typeof req.query.category === "string" ? req.query.category.trim() : "";
    const viewParam = typeof req.query.view === "string" ? req.query.view.trim().toLowerCase() : "";
    const normalizeCategory = (value: string | null | undefined) => {
      return value?.trim().toLowerCase() ?? "";
    };

    const filtered = rawList.filter((item) => {
      if (searchQuery) {
        const matchesTitle = item.title.toLowerCase().includes(searchQuery);
        const matchesCategory = item.category?.toLowerCase().includes(searchQuery);
        if (!matchesTitle && !matchesCategory) return false;
      }
      if (categoryParam && normalizeCategory(item.category) !== normalizeCategory(categoryParam)) {
        return false;
      }
      // Status filtering by employee acknowledgement applies ONLY to employee view, NEVER to admin management view
      if (viewParam !== "admin") {
        if (statusParam === "pending") {
          if (!item.canAcknowledge || item.acknowledged) return false;
        } else if (statusParam === "acknowledged") {
          if (!item.acknowledged) return false;
        }
      }
      return true;
    });

    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const page = pageParam ?? 1;
    const paged =
      pageParam !== null ? filtered.slice((page - 1) * pageSize, page * pageSize) : filtered;

    const summary = {
      total: rawList.length,
      pending: rawList.filter((item) => item.canAcknowledge && !item.acknowledged).length,
      acknowledged: rawList.filter((item) => item.acknowledged).length,
      categories: Array.from(
        new Set(rawList.map((item) => item.category?.trim()).filter(Boolean)),
      ).sort(),
    };

    res.json({
      success: true,
      data: paged,
      pagination: {
        page,
        pageSize,
        total,
        totalPages,
      },
      summary,
    });
  },
);

/** GET /api/org/company-policies/me/acknowledgements */
router.get(
  "/me/acknowledgements",
  requireAuth,
  requirePermission("knowledge.view"),
  async (req: AuthedRequest, res) => {
    if (!req.membershipId) {
      res.json({ success: true, data: [] });
      return;
    }
    const rows = await prisma.companyPolicyAcknowledgement.findMany({
      where: { organizationId: req.organizationId!, membershipId: req.membershipId },
      orderBy: { updatedAt: "desc" },
    });
    res.json({ success: true, data: rows.map(serializeAcknowledgement) });
  },
);

/** GET /api/org/company-policies/:id */
router.get(
  "/:id",
  requireAuth,
  requireAnyPermission(
    "knowledge.view",
    "knowledge.upload",
    "knowledge.configure",
    "knowledge.archive",
    "knowledge.compliance",
  ),
  async (req: AuthedRequest, res) => {
    await promoteDuePolicyVersions(req.organizationId!);
    const policy = await prisma.companyPolicy.findFirst({
      where: { id: paramId(req.params.id), organizationId: req.organizationId!, deletedAt: null },
      include: versionInclude,
    });
    if (!policy) {
      res.status(404).json({ success: false, message: "Policy not found." });
      return;
    }
    if (!canManage(req)) {
      const subject = await loadSubject(req.organizationId!, req.membershipId);
      const targets = policy.targets.map((row) => ({
        targetType: row.targetType,
        targetValue: row.targetValue,
      }));
      const applies = audienceApplies(targets, {
        departmentId: subject?.departmentId ?? null,
        designationId: subject?.designationId ?? null,
        workLocation: subject?.workLocation ?? null,
      });
      const current = policy.versions.find((v) => v.id === policy.currentVersionId);
      if (
        !applies ||
        policy.status === "draft" ||
        policy.status === "archived" ||
        current?.status !== "published"
      ) {
        res.status(404).json({ success: false, message: "Policy not found." });
        return;
      }
      const ack = subject
        ? await prisma.companyPolicyAcknowledgement.findUnique({
            where: {
              membershipId_policyVersionId: {
                membershipId: subject.id,
                policyVersionId: current.id,
              },
            },
          })
        : null;
      const latestVersions = current ? [current] : [];
      res.json({
        success: true,
        data: {
          ...serializePolicy({ ...policy, versions: latestVersions }),
          acknowledged: ack?.status === "acknowledged",
          canAcknowledge: true,
        },
      });
      return;
    }
    const subject = req.membershipId
      ? await loadSubject(req.organizationId!, req.membershipId)
      : null;
    const canSelfAck = Boolean(subject?.isEmployed) && subject?.employmentStatus !== "exited";
    let acknowledged = false;
    let canAcknowledge = false;
    const current = policy.versions.find((v) => v.id === policy.currentVersionId);
    if (
      canSelfAck &&
      subject &&
      current?.status === "published" &&
      current.requiresAcknowledgement
    ) {
      const targets = policy.targets.map((row) => ({
        targetType: row.targetType,
        targetValue: row.targetValue,
      }));
      canAcknowledge = audienceApplies(targets, {
        departmentId: subject.departmentId,
        designationId: subject.designationId,
        workLocation: subject.workLocation,
      });
      if (canAcknowledge) {
        const ack = await prisma.companyPolicyAcknowledgement.findUnique({
          where: {
            membershipId_policyVersionId: {
              membershipId: subject.id,
              policyVersionId: current.id,
            },
          },
        });
        acknowledged = ack?.status === "acknowledged";
      }
    }
    res.json({
      success: true,
      data: { ...serializePolicy(policy), acknowledged, canAcknowledge },
    });
  },
);

const createFirstVersion = async (input: {
  req: AuthedRequest;
  policyId: string;
  organizationId: string;
  version: z.infer<typeof versionInputSchema>;
  file?: { buffer: Buffer; mime: string; fileName: string };
  existingLabels: string[];
}) => {
  const now = new Date();
  const scheduledFor = input.version.scheduledFor ? new Date(input.version.scheduledFor) : null;
  const status = initialVersionStatus({ publish: input.version.publish, scheduledFor, now });
  const fileMeta = input.file
    ? await storePolicyFile(input.organizationId, input.policyId, input.file)
    : null;
  let created;
  try {
    created = await prisma.companyPolicyVersion.create({
      data: {
        organizationId: input.organizationId,
        policyId: input.policyId,
        versionLabel: input.version.versionLabel?.trim() || nextVersionLabel(input.existingLabels),
        effectiveOn: toDate(input.version.effectiveOn),
        requiresAcknowledgement: input.version.requiresAcknowledgement,
        body: input.version.body?.trim() || null,
        externalUrl: input.version.externalUrl?.trim() || null,
        status: status === "publish-now" ? "draft" : status,
        scheduledFor: status === "scheduled" ? scheduledFor : null,
        createdByUserId: input.req.user!.id,
        ...fileMeta,
      },
    });
  } catch (err) {
    if (fileMeta) {
      await cleanupUnreferencedPolicyFile(
        input.organizationId,
        input.policyId,
        fileMeta.storageKey,
      );
    }
    throw err;
  }
  if (status === "publish-now") {
    return (
      (await publishPolicyVersion({
        organizationId: input.organizationId,
        versionId: created.id,
        publishAt: now,
        actorMembershipId: input.req.membershipId ?? null,
      })) ?? created
    );
  }
  return created;
};

/** POST /api/org/company-policies — create policy + first version */
router.post(
  "/",
  requireAuth,
  requirePermission("knowledge.upload"),
  parsePolicyUpload,
  async (req: PolicyUploadRequest & AuthedRequest, res: Response) => {
    const parsed = createSchema.safeParse(normalizeBody(req));
    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message: parsed.error.issues[0]?.message ?? "Invalid policy details.",
        code: "validation_error",
      });
      return;
    }
    const file = req.policyUpload?.file;
    const hasLink = Boolean(parsed.data.externalUrl?.trim());
    if (!file && !parsed.data.body?.trim() && !hasLink && parsed.data.publish) {
      res.status(400).json({
        success: false,
        message: "Add a file, a link, or body text before publishing.",
      });
      return;
    }
    const titleKey = titleKeyFor(parsed.data.title);
    const clash = await prisma.companyPolicy.findFirst({
      where: { organizationId: req.organizationId!, titleKey, deletedAt: null },
    });
    if (clash) {
      res.status(409).json({ success: false, message: "A policy with that title already exists." });
      return;
    }
    const targets = dedupeTargets(parsed.data.targets);
    try {
      const policy = await prisma.companyPolicy.create({
        data: {
          organizationId: req.organizationId!,
          title: parsed.data.title.trim(),
          titleKey,
          category: parsed.data.category.trim(),
          inheritanceMode: POLICY_INHERITANCE.ENTITY_LOCAL,
          status: parsed.data.publish ? "published" : "draft",
          createdByUserId: req.user!.id,
          updatedByUserId: req.user!.id,
          targets: targets.length
            ? {
                create: targets.map((target) => ({
                  targetType: target.targetType,
                  targetValue: target.targetValue,
                })),
              }
            : undefined,
        },
      });
      await createFirstVersion({
        req,
        policyId: policy.id,
        organizationId: req.organizationId!,
        version: parsed.data,
        file,
        existingLabels: [],
      });
      const full = await prisma.companyPolicy.findFirstOrThrow({
        where: { id: policy.id },
        include: versionInclude,
      });
      await writeAuditLog(prisma, {
        organizationId: req.organizationId!,
        actorUserId: req.user!.id,
        actorName: actorDisplayName(req.user),
        action: "CREATE",
        entityType: "company_policy",
        entityId: policy.id,
        module: "operations",
        feature: "knowledge_base",
        description: `Created policy ${policy.title}.`,
        metadata: { category: policy.category, publish: parsed.data.publish },
      });
      res.status(201).json({ success: true, data: serializePolicy(full) });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Could not create policy.";
      res.status(400).json({
        success: false,
        message: message.includes("Unknown argument")
          ? "Database is missing the latest policy fields. Ask an admin to run migrations."
          : message.startsWith("\nInvalid") || message.includes("Argument")
            ? "Could not save this policy. Check the file and fields and try again."
            : message.length < 180
              ? message
              : "Could not create policy.",
      });
    }
  },
);

/** POST /api/org/company-policies/:id/versions — add a new version */
router.post(
  "/:id/versions",
  requireAuth,
  requirePermission("knowledge.upload"),
  parsePolicyUpload,
  async (req: PolicyUploadRequest & AuthedRequest, res: Response) => {
    const parsed = versionInputSchema.safeParse(normalizeBody(req));
    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message: parsed.error.issues[0]?.message ?? "Invalid version details.",
        code: "validation_error",
      });
      return;
    }
    const policy = await prisma.companyPolicy.findFirst({
      where: { id: paramId(req.params.id), organizationId: req.organizationId!, deletedAt: null },
      include: { versions: { select: { versionLabel: true } } },
    });
    if (!policy) {
      res.status(404).json({ success: false, message: "Policy not found." });
      return;
    }
    if (policy.status === "archived") {
      res.status(409).json({ success: false, message: "Archived policies cannot be edited." });
      return;
    }
    const file = req.policyUpload?.file;
    const hasLink = Boolean(parsed.data.externalUrl?.trim());
    if (!file && !parsed.data.body?.trim() && !hasLink && parsed.data.publish) {
      res.status(400).json({
        success: false,
        message: "Add a file, a link, or body text before publishing.",
      });
      return;
    }
    const label = parsed.data.versionLabel?.trim();
    if (label && policy.versions.some((row) => row.versionLabel === label)) {
      res.status(409).json({ success: false, message: "That version label is already used." });
      return;
    }
    let created;
    try {
      created = await createFirstVersion({
        req,
        policyId: policy.id,
        organizationId: req.organizationId!,
        version: parsed.data,
        file,
        existingLabels: policy.versions.map((row) => row.versionLabel),
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Could not save version.";
      res.status(400).json({
        success: false,
        message: message.length < 180 ? message : "Could not save version.",
      });
      return;
    }
    // Claim override only after the version write succeeds so a failed publish
    // does not silently opt the entity out of Organization updates.
    const claimed = await claimEntityOverride(policy, req.user!.id);
    if (claimed.claimed) {
      await writeAuditLog(prisma, {
        organizationId: req.organizationId!,
        actorUserId: req.user!.id,
        actorName: actorDisplayName(req.user),
        action: "UPDATE",
        entityType: "company_policy",
        entityId: policy.id,
        module: "operations",
        feature: "knowledge_base",
        description: `Entity customized Organization policy ${policy.title} (new version). Remaining entities keep Organization updates.`,
        metadata: { sourceTemplateId: policy.sourceTemplateId },
      });
    }
    await prisma.companyPolicy.update({
      where: { id: policy.id },
      data: { updatedByUserId: req.user!.id },
    });
    await writeAuditLog(prisma, {
      organizationId: req.organizationId!,
      actorUserId: req.user!.id,
      actorName: actorDisplayName(req.user),
      action: "CREATE",
      entityType: "company_policy_version",
      entityId: created.id,
      module: "operations",
      feature: "knowledge_base",
      description: `Added version ${created.versionLabel} to policy ${policy.title}.`,
      metadata: {
        policyId: policy.id,
        publish: parsed.data.publish,
        entityOnly: true,
        claimedOverride: claimed.claimed,
      },
    });
    res.status(201).json({
      success: true,
      message: claimed.claimed
        ? "Version saved for this entity only. This policy is now an Entity override."
        : "Version saved for this entity only.",
      data: serializePolicyVersion(created),
    });
  },
);

/** PATCH /api/org/company-policies/:id/draft — edit a draft, or publish it */
router.patch(
  "/:id/draft",
  requireAuth,
  requireAnyPermission("knowledge.upload", "knowledge.configure"),
  parsePolicyUpload,
  async (req: PolicyUploadRequest & AuthedRequest, res: Response) => {
    const raw = normalizeBody(req);
    if (raw.effectiveOn === "") raw.effectiveOn = undefined;
    if (raw.externalUrl === "") raw.externalUrl = null;
    const parsed = createSchema.safeParse(raw);
    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message: parsed.error.issues[0]?.message ?? "Invalid policy details.",
        code: "validation_error",
      });
      return;
    }
    const policy = await prisma.companyPolicy.findFirst({
      where: { id: paramId(req.params.id), organizationId: req.organizationId!, deletedAt: null },
      include: { versions: true, targets: true },
    });
    if (!policy) {
      res.status(404).json({ success: false, message: "Policy not found." });
      return;
    }
    if (policy.status === "archived") {
      res.status(409).json({ success: false, message: "Archived policies cannot be edited." });
      return;
    }
    if (parsed.data.publish && !(req.permissions ?? []).includes("knowledge.upload")) {
      res.status(403).json({
        success: false,
        message: "You do not have permission to publish a policy.",
      });
      return;
    }
    const current = policy.versions.find((version) => version.id === policy.currentVersionId);
    if (!current || (current.status !== "draft" && current.status !== "scheduled")) {
      res.status(409).json({
        success: false,
        message: "Only draft policies can be edited. Publish a new version for a live policy.",
      });
      return;
    }
    const file = req.policyUpload?.file;
    const removingFile = Boolean(parsed.data.removeFile && !file);
    const hasLink = Boolean(parsed.data.externalUrl?.trim() || current.externalUrl);
    const hasBody = Boolean(parsed.data.body?.trim() || current.body);
    const hasStoredFile = Boolean(current.storageKey) && !removingFile;
    if (parsed.data.publish && !file && !hasLink && !hasBody && !hasStoredFile) {
      res.status(400).json({
        success: false,
        message: "Add a file, a link, or body text before publishing.",
      });
      return;
    }
    const nextLabel = parsed.data.versionLabel?.trim();
    if (
      nextLabel &&
      nextLabel !== current.versionLabel &&
      policy.versions.some((version) => version.versionLabel === nextLabel)
    ) {
      res.status(409).json({ success: false, message: "That version label is already used." });
      return;
    }
    const titleKey = titleKeyFor(parsed.data.title);
    if (titleKey !== policy.titleKey) {
      const clash = await prisma.companyPolicy.findFirst({
        where: {
          organizationId: req.organizationId!,
          titleKey,
          deletedAt: null,
          id: { not: policy.id },
        },
      });
      if (clash) {
        res
          .status(409)
          .json({ success: false, message: "A policy with that title already exists." });
        return;
      }
    }
    const oldStorageKey = current.storageKey;
    const fileMeta = file ? await storePolicyFile(req.organizationId!, policy.id, file) : null;
    await prisma.companyPolicy.update({
      where: { id: policy.id },
      data: {
        title: parsed.data.title.trim(),
        titleKey,
        category: parsed.data.category.trim(),
        status: parsed.data.publish ? policy.status : "draft",
        updatedByUserId: req.user!.id,
      },
    });
    const versionData = {
      effectiveOn:
        parsed.data.effectiveOn === undefined
          ? current.effectiveOn
          : toDate(parsed.data.effectiveOn),
      requiresAcknowledgement: parsed.data.requiresAcknowledgement,
      body: parsed.data.body?.trim() || null,
      externalUrl: parsed.data.externalUrl?.trim() || null,
      ...(nextLabel ? { versionLabel: nextLabel } : {}),
      ...(parsed.data.scheduledFor !== undefined
        ? { scheduledFor: parsed.data.scheduledFor ? new Date(parsed.data.scheduledFor) : null }
        : {}),
    };
    await prisma.companyPolicyVersion.update({
      where: { id: current.id },
      data: fileMeta
        ? { ...versionData, ...fileMeta }
        : removingFile
          ? { ...versionData, storageKey: null, fileName: null, mimeType: null, fileSize: null }
          : versionData,
    });
    if ((fileMeta || removingFile) && oldStorageKey && oldStorageKey !== fileMeta?.storageKey) {
      await cleanupUnreferencedPolicyFile(req.organizationId!, policy.id, oldStorageKey);
    }
    if (raw.targets !== undefined) {
      const targets = dedupeTargets(parsed.data.targets);
      await prisma.companyPolicyTarget.deleteMany({ where: { policyId: policy.id } });
      if (targets.length) {
        await prisma.companyPolicyTarget.createMany({
          data: targets.map((target) => ({
            policyId: policy.id,
            targetType: target.targetType,
            targetValue: target.targetValue,
          })),
        });
      }
    }
    if (parsed.data.publish) {
      const published = await publishPolicyVersion({
        organizationId: req.organizationId!,
        versionId: current.id,
        actorMembershipId: req.membershipId ?? null,
      });
      if (!published) {
        res.status(409).json({ success: false, message: "Archived policies cannot be published." });
        return;
      }
    }
    await writeAuditLog(prisma, {
      organizationId: req.organizationId!,
      actorUserId: req.user!.id,
      actorName: actorDisplayName(req.user),
      action: "UPDATE",
      entityType: "company_policy",
      entityId: policy.id,
      module: "operations",
      feature: "knowledge_base",
      description: parsed.data.publish
        ? `Published policy ${parsed.data.title.trim()}.`
        : `Updated draft policy ${parsed.data.title.trim()}.`,
      metadata: { publish: parsed.data.publish },
    });
    const full = await prisma.companyPolicy.findFirstOrThrow({
      where: { id: policy.id },
      include: versionInclude,
    });
    res.json({
      success: true,
      message: parsed.data.publish ? "Policy published." : "Draft saved.",
      data: serializePolicy(full),
    });
  },
);

/** PATCH /api/org/company-policies/:id — configure metadata */
router.patch(
  "/:id",
  requireAuth,
  requirePermission("knowledge.configure"),
  async (req: AuthedRequest, res) => {
    const parsed = configureSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message: parsed.error.issues[0]?.message ?? "Invalid policy details.",
        code: "validation_error",
      });
      return;
    }
    const policy = await prisma.companyPolicy.findFirst({
      where: { id: paramId(req.params.id), organizationId: req.organizationId!, deletedAt: null },
    });
    if (!policy) {
      res.status(404).json({ success: false, message: "Policy not found." });
      return;
    }
    if (policy.status === "archived") {
      res.status(409).json({ success: false, message: "Archived policies cannot be edited." });
      return;
    }
    const data: {
      title?: string;
      titleKey?: string;
      category?: string;
      updatedByUserId: string;
    } = { updatedByUserId: req.user!.id };
    if (parsed.data.title && parsed.data.title.trim() !== policy.title) {
      const titleKey = titleKeyFor(parsed.data.title);
      const clash = await prisma.companyPolicy.findFirst({
        where: {
          organizationId: req.organizationId!,
          titleKey,
          deletedAt: null,
          id: { not: policy.id },
        },
      });
      if (clash) {
        res
          .status(409)
          .json({ success: false, message: "A policy with that title already exists." });
        return;
      }
      data.title = parsed.data.title.trim();
      data.titleKey = titleKey;
    }
    if (parsed.data.category !== undefined) {
      data.category = parsed.data.category.trim();
    }
    await prisma.$transaction(async (tx) => {
      await tx.companyPolicy.update({ where: { id: policy.id }, data });
      if (parsed.data.targets) {
        const targets = dedupeTargets(parsed.data.targets);
        await tx.companyPolicyTarget.deleteMany({ where: { policyId: policy.id } });
        if (targets.length) {
          await tx.companyPolicyTarget.createMany({
            data: targets.map((target) => ({
              policyId: policy.id,
              targetType: target.targetType,
              targetValue: target.targetValue,
            })),
          });
        }
      }
      if (
        (parsed.data.effectiveOn !== undefined ||
          parsed.data.requiresAcknowledgement !== undefined) &&
        policy.currentVersionId
      ) {
        await tx.companyPolicyVersion.update({
          where: { id: policy.currentVersionId },
          data: {
            effectiveOn:
              parsed.data.effectiveOn === undefined ? undefined : toDate(parsed.data.effectiveOn),
            requiresAcknowledgement: parsed.data.requiresAcknowledgement,
          },
        });
      }
    });
    // Claim only after the configure write commits successfully.
    const claimed = await claimEntityOverride(policy, req.user!.id);
    if (claimed.claimed) {
      await writeAuditLog(prisma, {
        organizationId: req.organizationId!,
        actorUserId: req.user!.id,
        actorName: actorDisplayName(req.user),
        action: "UPDATE",
        entityType: "company_policy",
        entityId: policy.id,
        module: "operations",
        feature: "knowledge_base",
        description: `Entity customized Organization policy ${policy.title} (configure).`,
        metadata: { sourceTemplateId: policy.sourceTemplateId },
      });
    }
    const full = await prisma.companyPolicy.findFirstOrThrow({
      where: { id: policy.id },
      include: versionInclude,
    });
    await writeAuditLog(prisma, {
      organizationId: req.organizationId!,
      actorUserId: req.user!.id,
      actorName: actorDisplayName(req.user),
      action: "UPDATE",
      entityType: "company_policy",
      entityId: policy.id,
      module: "operations",
      feature: "knowledge_base",
      description: `Updated policy ${full.title}.`,
    });
    res.json({ success: true, data: serializePolicy(full) });
  },
);

/** POST /api/org/company-policies/:id/override — unlock Organization default for entity edits */
router.post(
  "/:id/override",
  requireAuth,
  requirePermission("knowledge.configure"),
  async (req: AuthedRequest, res) => {
    const policy = await prisma.companyPolicy.findFirst({
      where: { id: paramId(req.params.id), organizationId: req.organizationId!, deletedAt: null },
      include: versionInclude,
    });
    if (!policy) {
      res.status(404).json({ success: false, message: "Policy not found." });
      return;
    }
    if (!isOrgDefaultMode(policy.inheritanceMode)) {
      res.json({
        success: true,
        data: serializePolicy(policy),
        message: "Already entity-scoped. Changes stay on this entity only.",
      });
      return;
    }
    const updated = await prisma.companyPolicy.update({
      where: { id: policy.id },
      data: {
        inheritanceMode: POLICY_INHERITANCE.ENTITY_OVERRIDE,
        updatedByUserId: req.user!.id,
      },
      include: versionInclude,
    });
    await writeAuditLog(prisma, {
      organizationId: req.organizationId!,
      actorUserId: req.user!.id,
      actorName: actorDisplayName(req.user),
      action: "UPDATE",
      entityType: "company_policy",
      entityId: policy.id,
      module: "operations",
      feature: "knowledge_base",
      description: `Customized Organization policy ${policy.title} for this entity only.`,
      metadata: { sourceTemplateId: policy.sourceTemplateId },
    });
    res.json({
      success: true,
      message:
        "Policy customized for this entity only. Organization updates will not overwrite it.",
      data: serializePolicy(updated),
    });
  },
);

/** POST /api/org/company-policies/:id/archive — soft delete */
router.post(
  "/:id/archive",
  requireAuth,
  requirePermission("knowledge.archive"),
  async (req: AuthedRequest, res) => {
    const policy = await prisma.companyPolicy.findFirst({
      where: { id: paramId(req.params.id), organizationId: req.organizationId!, deletedAt: null },
    });
    if (!policy) {
      res.status(404).json({ success: false, message: "Policy not found." });
      return;
    }
    if (isOrgDefaultMode(policy.inheritanceMode)) {
      res.status(409).json({
        success: false,
        message:
          "Customize this Organization policy for the entity first, or remove it from Organization policies in superadmin.",
        code: "org_default_locked",
      });
      return;
    }
    if (req.body?.mode === "retain") {
      await prisma.$transaction(async (tx) => {
        await tx.companyPolicy.update({
          where: { id: policy.id },
          data: {
            status: "archived",
            updatedByUserId: req.user!.id,
            titleKey: `archived:${policy.id}`,
          },
        });
        await tx.companyPolicyVersion.updateMany({
          where: {
            policyId: policy.id,
            status: { in: ["published", "scheduled", "draft"] },
          },
          data: { status: "archived", scheduledFor: null },
        });
        if (policy.sourceTemplateId) {
          await tx.organizationHandbookPolicy.updateMany({
            where: {
              organizationId: req.organizationId!,
              templateId: policy.sourceTemplateId,
              companyPolicyId: policy.id,
            },
            data: { companyPolicyId: null },
          });
        }
      });
      await writeAuditLog(prisma, {
        organizationId: req.organizationId!,
        actorUserId: req.user!.id,
        actorName: actorDisplayName(req.user),
        action: "UPDATE",
        entityType: "company_policy",
        entityId: policy.id,
        module: "operations",
        feature: "knowledge_base",
        description: `Archived policy ${policy.title}.`,
      });
      res.json({
        success: true,
        message: "Policy archived. Employees no longer see it as a current policy.",
      });
      return;
    }
    await prisma.$transaction(async (tx) => {
      await tx.companyPolicy.update({
        where: { id: policy.id },
        data: {
          status: "archived",
          deletedAt: new Date(),
          deletedByUserId: req.user!.id,
          // Tombstone the title so the live-title unique index frees the name.
          titleKey: `deleted:${policy.id}`,
        },
      });
      // Free the handbook attachment so later Organization publishes can rematerialize.
      if (policy.sourceTemplateId) {
        await tx.organizationHandbookPolicy.updateMany({
          where: {
            organizationId: req.organizationId!,
            templateId: policy.sourceTemplateId,
            companyPolicyId: policy.id,
          },
          data: { companyPolicyId: null },
        });
      }
    });
    await writeAuditLog(prisma, {
      organizationId: req.organizationId!,
      actorUserId: req.user!.id,
      actorName: actorDisplayName(req.user),
      action: "DELETE",
      entityType: "company_policy",
      entityId: policy.id,
      module: "operations",
      feature: "knowledge_base",
      description: `Archived policy ${policy.title}.`,
    });
    res.json({ success: true, message: "Policy deleted." });
  },
);

/** GET /api/org/company-policies/versions/:versionId/download */
router.get(
  "/versions/:versionId/download",
  requireAuth,
  requirePermission("knowledge.view"),
  async (req: AuthedRequest, res) => {
    const version = await prisma.companyPolicyVersion.findFirst({
      where: { id: paramId(req.params.versionId), organizationId: req.organizationId! },
      include: { policy: { include: { targets: true } } },
    });
    if (!version || version.policy.deletedAt) {
      res.status(404).json({ success: false, message: "Version not found." });
      return;
    }
    if (!canManage(req)) {
      if (
        !isLivePolicy(version.policy.status) ||
        version.id !== version.policy.currentVersionId ||
        version.status !== "published"
      ) {
        res.status(404).json({ success: false, message: "Version not found." });
        return;
      }
      const subject = await loadSubject(req.organizationId!, req.membershipId);
      const targets = version.policy.targets.map((row) => ({
        targetType: row.targetType,
        targetValue: row.targetValue,
      }));
      if (
        !audienceApplies(targets, {
          departmentId: subject?.departmentId ?? null,
          designationId: subject?.designationId ?? null,
          workLocation: subject?.workLocation ?? null,
        })
      ) {
        res.status(404).json({ success: false, message: "Version not found." });
        return;
      }
    }
    const safeTitle =
      `${version.policy.title} ${version.versionLabel}`.replace(/[^\w\s.-]/g, "").trim() ||
      "policy";
    if (version.storageKey) {
      try {
        const buffer = await getBlobStorage().getObject(
          companyPolicyObjectKey(req.organizationId!, version.policyId, version.storageKey),
        );
        const ext = version.mimeType ? (DOC_EXT[version.mimeType] ?? "") : "";
        res.setHeader("Content-Type", version.mimeType || "application/octet-stream");
        res.setHeader(
          "Content-Disposition",
          `attachment; filename="${safeTitle}${ext ? `.${ext}` : ""}"`,
        );
        res.send(buffer);
        return;
      } catch {
        if (!version.externalUrl && !version.body) {
          res.status(404).json({
            success: false,
            message: "Policy file is missing from storage. Re-upload the file or attach a link.",
          });
          return;
        }
      }
    }
    if (version.externalUrl) {
      res.json({
        success: true,
        data: { kind: "link", url: version.externalUrl },
      });
      return;
    }
    if (version.body) {
      res.setHeader("Content-Type", "text/plain; charset=utf-8");
      res.setHeader("Content-Disposition", `attachment; filename="${safeTitle}.txt"`);
      res.send(version.body);
      return;
    }
    res.status(404).json({ success: false, message: "This version has no downloadable content." });
  },
);

/** POST /api/org/company-policies/versions/:versionId/acknowledge */
router.post(
  "/versions/:versionId/acknowledge",
  requireAuth,
  requirePermission("knowledge.view"),
  async (req: AuthedRequest, res) => {
    const version = await prisma.companyPolicyVersion.findFirst({
      where: { id: paramId(req.params.versionId), organizationId: req.organizationId! },
      include: { policy: { include: { targets: true } } },
    });
    if (
      !version ||
      version.policy.deletedAt ||
      version.policy.status === "draft" ||
      version.policy.status === "archived" ||
      version.status !== "published"
    ) {
      res.status(404).json({ success: false, message: "Version not available to acknowledge." });
      return;
    }
    const subject = await loadSubject(req.organizationId!, req.membershipId);
    if (!subject || !subject.isEmployed || subject.employmentStatus === "exited") {
      res.status(403).json({
        success: false,
        message:
          "Only employed members can acknowledge policies. Operator-only admin accounts are excluded.",
      });
      return;
    }
    const targets: AudienceTarget[] = version.policy.targets.map((row) => ({
      targetType: row.targetType,
      targetValue: row.targetValue,
    }));
    if (
      !audienceApplies(targets, {
        departmentId: subject.departmentId,
        designationId: subject.designationId,
        workLocation: subject.workLocation,
      })
    ) {
      res.status(403).json({ success: false, message: "This policy does not apply to you." });
      return;
    }
    const now = new Date();
    const ack = await prisma.companyPolicyAcknowledgement.upsert({
      where: {
        membershipId_policyVersionId: {
          membershipId: subject.id,
          policyVersionId: version.id,
        },
      },
      create: {
        organizationId: req.organizationId!,
        membershipId: subject.id,
        policyId: version.policyId,
        policyVersionId: version.id,
        status: "acknowledged",
        acknowledgedAt: now,
        effectiveOnSnapshot: version.effectiveOn,
        source: "web",
      },
      update: { status: "acknowledged", acknowledgedAt: now },
    });
    await writeAuditLog(prisma, {
      organizationId: req.organizationId!,
      actorUserId: req.user!.id,
      actorName: actorDisplayName(req.user),
      action: "ACKNOWLEDGE",
      entityType: "company_policy_acknowledgement",
      entityId: ack.id,
      module: "operations",
      feature: "knowledge_base",
      description: `Acknowledged policy ${version.policy.title} ${version.versionLabel}.`,
      metadata: { policyId: version.policyId, policyVersionId: version.id },
    });
    res.json({ success: true, data: serializeAcknowledgement(ack) });
  },
);

/** GET /api/org/company-policies/versions/:versionId/compliance */
router.get(
  "/versions/:versionId/compliance",
  requireAuth,
  requirePermission("knowledge.compliance"),
  async (req: AuthedRequest, res) => {
    const page = req.query.page !== undefined ? Math.max(1, Number(req.query.page) || 1) : 1;
    const pageSize =
      req.query.pageSize !== undefined
        ? Math.max(1, Math.min(100, Number(req.query.pageSize) || 10))
        : 10;
    const search = typeof req.query.search === "string" ? req.query.search.trim() : "";
    const status = typeof req.query.status === "string" ? req.query.status.trim() : "all";

    const result = await versionCompliance(req.organizationId!, paramId(req.params.versionId), {
      page,
      pageSize,
      search,
      status,
    });
    if (!result) {
      res.status(404).json({ success: false, message: "Version not found." });
      return;
    }
    res.json({
      success: true,
      data: {
        version: serializePolicyVersion(result.version),
        summary: result.summary,
        rows: result.rows,
        pagination: result.pagination,
      },
    });
  },
);

/** POST /api/org/company-policies/versions/:versionId/remind */
router.post(
  "/versions/:versionId/remind",
  requireAuth,
  requirePermission("knowledge.remind"),
  async (req: AuthedRequest, res) => {
    const result = await versionCompliance(req.organizationId!, paramId(req.params.versionId));
    if (!result) {
      res.status(404).json({ success: false, message: "Version not found." });
      return;
    }
    if (result.version.status !== "published" || !result.version.requiresAcknowledgement) {
      res.status(400).json({
        success: false,
        code: "reminders_not_applicable",
        message: "Only published versions that require acknowledgement can be reminded.",
      });
      return;
    }
    const pendingIds = result.rows
      .filter((row) => row.status === "pending")
      .map((row) => row.membershipId);
    const reminded = await remindPolicyAcknowledgement({
      organizationId: req.organizationId!,
      versionId: result.version.id,
      pendingMembershipIds: pendingIds,
      actorMembershipId: req.membershipId ?? null,
    });
    if (reminded > 0) {
      await writeAuditLog(prisma, {
        organizationId: req.organizationId!,
        actorUserId: req.user!.id,
        actorName: actorDisplayName(req.user),
        action: "UPDATE",
        entityType: "company_policy_version",
        entityId: result.version.id,
        module: "operations",
        feature: "knowledge_base",
        description: `Sent acknowledgement reminders to ${reminded} member${reminded === 1 ? "" : "s"}.`,
        metadata: { reminded },
      });
    }
    res.json({
      success: true,
      message: reminded
        ? `Reminder sent to ${reminded} member${reminded === 1 ? "" : "s"}.`
        : "Everyone has already acknowledged this version.",
      data: { pending: pendingIds.length, reminded },
    });
  },
);

/** GET /api/org/company-policies/versions/:versionId/export — CSV */
router.get(
  "/versions/:versionId/export",
  requireAuth,
  requirePermission("knowledge.export"),
  async (req: AuthedRequest, res) => {
    const result = await versionCompliance(req.organizationId!, paramId(req.params.versionId));
    if (!result) {
      res.status(404).json({ success: false, message: "Version not found." });
      return;
    }
    const escape = (value: string) => `"${value.replace(/"/g, '""')}"`;
    const header = ["Name", "Email", "Department", "Designation", "Status", "Acknowledged at"];
    const lines = [header.map(escape).join(",")];
    for (const row of result.rows) {
      lines.push(
        [
          row.name,
          row.email,
          row.department ?? "",
          row.designation ?? "",
          row.status,
          row.acknowledgedAt ?? "",
        ]
          .map((value) => escape(String(value)))
          .join(","),
      );
    }
    await writeAuditLog(prisma, {
      organizationId: req.organizationId!,
      actorUserId: req.user!.id,
      actorName: actorDisplayName(req.user),
      action: "EXPORT",
      entityType: "company_policy_version",
      entityId: result.version.id,
      module: "operations",
      feature: "knowledge_base",
      description: `Exported acknowledgement compliance for ${result.version.versionLabel}.`,
    });
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="policy-compliance-${result.version.id}.csv"`,
    );
    res.send(lines.join("\n"));
  },
);

export default router;
