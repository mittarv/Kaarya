import { randomUUID } from "node:crypto";
import { Router, type NextFunction, type Response } from "express";
import { Prisma, prisma } from "../../../lib/prisma.js";
import { getBlobStorage } from "../../../lib/storage/create-blob-storage.js";
import { handbookPolicyObjectKey } from "../../../lib/storage/document-keys.js";
import {
  requireAuth,
  requireInstancePanel,
  requireSuperadmin,
  type AuthedRequest,
} from "../../../middleware/auth.js";
import {
  parsePolicyUpload,
  type PolicyUploadRequest,
} from "../../../middleware/parse-policy-upload.js";
import { HANDBOOK_POLICY_MESSAGES } from "./handbook-policy.constants.js";
import {
  createHandbookSchema,
  titleKeyFor,
  updateHandbookSchema,
  versionHandbookSchema,
} from "./handbook-policy.validation.js";
import {
  serializeHandbookTemplate,
  serializeHandbookVersion,
} from "./serialize-handbook-policy.js";
import { notifyPolicyPublished } from "../../notifications/in-app.js";
import {
  activateOrgDefaultCopies,
  aggregateHandbookTemplateAcknowledgements,
  deactivateOrgDefaultCopies,
  detachTemplateFromAllEntities,
  propagatePublishedTemplateToAllEntities,
  pushPublishedVersionToOrgDefaults,
  syncOrgDefaultMetadataFromTemplate,
} from "../../organization/org-handbook-policies.js";

const router = Router();

type AsyncRoute = (req: AuthedRequest, res: Response, next: NextFunction) => Promise<void> | void;

const runAsync =
  (handler: AsyncRoute) => (req: AuthedRequest, res: Response, next: NextFunction) => {
    void Promise.resolve(handler(req, res, next)).catch(next);
  };

/** Organization (instance) superadmin — Organization-level entity handbook policies. */
const guards = [requireAuth, requireSuperadmin, requireInstancePanel("policies")] as const;

const paramId = (value: string | string[] | undefined) => String(value ?? "");

const DOC_EXT: Record<string, string> = {
  "application/pdf": "pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "image/jpeg": "jpg",
  "image/png": "png",
};

const fieldError = (res: Response, message: string) => {
  res.status(400).json({
    success: false,
    message,
    code: "validation_error",
  });
};

const notFound = (res: Response) => {
  res.status(404).json({
    success: false,
    message: HANDBOOK_POLICY_MESSAGES.notFound,
    code: "not_found",
  });
};

const isUniqueConflict = (error: unknown) =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";

const versionInclude = {
  versions: { orderBy: { createdAt: "desc" as const } },
  _count: { select: { organizationAttachments: true } },
};

const toBool = (value: unknown) => value === true || value === "true" || value === "1";
const toDate = (value?: string | null) => (value ? new Date(`${value}T00:00:00.000Z`) : null);

const normalizeBody = (req: PolicyUploadRequest): Record<string, unknown> => {
  if (req.policyUpload) {
    const fields = req.policyUpload.fields;
    return {
      title: fields.title,
      category: fields.category,
      status: fields.status || undefined,
      versionLabel: fields.versionLabel || undefined,
      effectiveOn: fields.effectiveOn || undefined,
      body: fields.body || undefined,
      externalUrl: fields.externalUrl || undefined,
      requiresAcknowledgement: toBool(fields.requiresAcknowledgement),
      publish: toBool(fields.publish),
    };
  }
  return (req.body ?? {}) as Record<string, unknown>;
};

const nextLabel = (labels: string[]) => {
  const nums = labels
    .map((label) => Number.parseFloat(label.replace(/^v/i, "")))
    .filter((n) => Number.isFinite(n));
  const next = (nums.length ? Math.max(...nums) : 0) + 1;
  return Number.isInteger(next) ? String(next) : next.toFixed(1);
};

const storeHandbookFile = async (
  templateId: string,
  file: { buffer: Buffer; mime: string; fileName: string },
) => {
  const ext = DOC_EXT[file.mime] ?? "bin";
  const storageKey = `${randomUUID()}.${ext}`;
  await getBlobStorage().putObject(
    handbookPolicyObjectKey(templateId, storageKey),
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

const loadTemplate = (id: string) =>
  prisma.handbookPolicyTemplate.findFirst({
    where: { id, deletedAt: null },
    include: versionInclude,
  });

const hasPublishableContent = (input: {
  body?: string | null;
  externalUrl?: string | null;
  file?: unknown;
}) => Boolean(input.body?.trim()) || Boolean(input.externalUrl?.trim()) || Boolean(input.file);

/** GET /api/platform/handbook-policies */
router.get(
  "/",
  ...guards,
  runAsync(async (req, res) => {
    const search = typeof req.query.search === "string" ? req.query.search.trim() : "";
    const status =
      typeof req.query.status === "string" && req.query.status !== "all"
        ? req.query.status.trim()
        : null;

    const rows = await prisma.handbookPolicyTemplate.findMany({
      where: {
        deletedAt: null,
        ...(status ? { status } : {}),
        ...(search
          ? {
              OR: [{ title: { contains: search } }, { category: { contains: search } }],
            }
          : {}),
      },
      include: versionInclude,
      orderBy: [{ category: "asc" }, { title: "asc" }],
    });

    const ackMap = await aggregateHandbookTemplateAcknowledgements(rows.map((r) => r.id));

    res.json({
      success: true,
      data: rows.map((row) => serializeHandbookTemplate(row, ackMap.get(row.id))),
    });
  }),
);

/** POST /api/platform/handbook-policies */
router.post(
  "/",
  ...guards,
  parsePolicyUpload,
  runAsync(async (req, res) => {
    const parsed = createHandbookSchema.safeParse(normalizeBody(req as PolicyUploadRequest));
    if (!parsed.success) {
      fieldError(res, parsed.error.issues[0]?.message ?? HANDBOOK_POLICY_MESSAGES.fieldsInvalid);
      return;
    }

    const file = (req as PolicyUploadRequest).policyUpload?.file;
    if (parsed.data.publish && !hasPublishableContent({ ...parsed.data, file })) {
      fieldError(res, "Add a file, a link, or body text before publishing.");
      return;
    }

    const titleKey = titleKeyFor(parsed.data.title);
    try {
      const created = await prisma.$transaction(async (tx) => {
        const template = await tx.handbookPolicyTemplate.create({
          data: {
            title: parsed.data.title.trim(),
            titleKey,
            category: parsed.data.category.trim(),
            status: parsed.data.status,
          },
        });

        const fileMeta = file ? await storeHandbookFile(template.id, file) : null;
        const versionLabel = parsed.data.versionLabel?.trim() || "1.0";
        const published = Boolean(parsed.data.publish);
        const version = await tx.handbookPolicyTemplateVersion.create({
          data: {
            templateId: template.id,
            versionLabel,
            effectiveOn: toDate(parsed.data.effectiveOn),
            status: published ? "published" : "draft",
            requiresAcknowledgement: parsed.data.requiresAcknowledgement,
            body: parsed.data.body?.trim() || null,
            externalUrl: parsed.data.externalUrl?.trim() || null,
            publishedAt: published ? new Date() : null,
            ...fileMeta,
          },
        });
        return tx.handbookPolicyTemplate.update({
          where: { id: template.id },
          data: { currentVersionId: version.id },
          include: versionInclude,
        });
      });

      const published = Boolean(parsed.data.publish);
      let propagated = 0;
      if (published && created.status === "active") {
        const result = await propagatePublishedTemplateToAllEntities(created.id);
        propagated = result.entities;
        await notifyPolicyPublished({ policyTitle: created.title });
      }

      res.status(201).json({
        success: true,
        message: published
          ? `Organization policy created and applied to ${propagated} entit${propagated === 1 ? "y" : "ies"}.`
          : "Organization policy saved as draft.",
        data: serializeHandbookTemplate(created),
      });
    } catch (error) {
      if (isUniqueConflict(error)) {
        res.status(409).json({
          success: false,
          message: HANDBOOK_POLICY_MESSAGES.titleExists,
          code: "title_exists",
        });
        return;
      }
      throw error;
    }
  }),
);

/** GET /api/platform/handbook-policies/:id */
router.get(
  "/:id",
  ...guards,
  runAsync(async (req, res) => {
    const row = await loadTemplate(paramId(req.params.id));
    if (!row) {
      notFound(res);
      return;
    }
    const ackMap = await aggregateHandbookTemplateAcknowledgements([row.id]);
    res.json({ success: true, data: serializeHandbookTemplate(row, ackMap.get(row.id)) });
  }),
);

/** PUT /api/platform/handbook-policies/:id */
router.put(
  "/:id",
  ...guards,
  runAsync(async (req, res) => {
    const id = paramId(req.params.id);
    const existing = await loadTemplate(id);
    if (!existing) {
      notFound(res);
      return;
    }

    const parsed = updateHandbookSchema.safeParse(req.body);
    if (!parsed.success) {
      fieldError(res, parsed.error.issues[0]?.message ?? HANDBOOK_POLICY_MESSAGES.fieldsInvalid);
      return;
    }

    const data: {
      title?: string;
      titleKey?: string;
      category?: string;
      status?: string;
    } = {};
    if (parsed.data.title && parsed.data.title.trim() !== existing.title) {
      data.title = parsed.data.title.trim();
      data.titleKey = titleKeyFor(parsed.data.title);
    }
    if (parsed.data.category !== undefined) data.category = parsed.data.category.trim();
    if (parsed.data.status) data.status = parsed.data.status;

    try {
      const row = await prisma.handbookPolicyTemplate.update({
        where: { id },
        data,
        include: versionInclude,
      });
      const synced =
        data.title || data.category ? await syncOrgDefaultMetadataFromTemplate(id) : { updated: 0 };
      res.json({
        success: true,
        message:
          synced.updated > 0
            ? `Organization policy updated on ${synced.updated} entit${synced.updated === 1 ? "y" : "ies"} still on Organization default.`
            : "Organization policy updated.",
        data: serializeHandbookTemplate(row),
      });
    } catch (error) {
      if (isUniqueConflict(error)) {
        res.status(409).json({
          success: false,
          message: HANDBOOK_POLICY_MESSAGES.titleExists,
          code: "title_exists",
        });
        return;
      }
      throw error;
    }
  }),
);

/** POST /api/platform/handbook-policies/:id/versions */
router.post(
  "/:id/versions",
  ...guards,
  parsePolicyUpload,
  runAsync(async (req, res) => {
    const id = paramId(req.params.id);
    const existing = await loadTemplate(id);
    if (!existing) {
      notFound(res);
      return;
    }

    const parsed = versionHandbookSchema.safeParse(normalizeBody(req as PolicyUploadRequest));
    if (!parsed.success) {
      fieldError(res, parsed.error.issues[0]?.message ?? HANDBOOK_POLICY_MESSAGES.fieldsInvalid);
      return;
    }

    const file = (req as PolicyUploadRequest).policyUpload?.file;
    if (parsed.data.publish && !hasPublishableContent({ ...parsed.data, file })) {
      fieldError(res, "Add a file, a link, or body text before publishing.");
      return;
    }

    const versionLabel =
      parsed.data.versionLabel?.trim() ||
      nextLabel(existing.versions.map((version) => version.versionLabel));
    if (existing.versions.some((version) => version.versionLabel === versionLabel)) {
      res.status(409).json({
        success: false,
        message: "That version label is already used.",
        code: "version_label_exists",
      });
      return;
    }
    const published = Boolean(parsed.data.publish);

    let version;
    try {
      version = await prisma.$transaction(async (tx) => {
        const fileMeta = file ? await storeHandbookFile(id, file) : null;
        const created = await tx.handbookPolicyTemplateVersion.create({
          data: {
            templateId: id,
            versionLabel,
            effectiveOn: toDate(parsed.data.effectiveOn),
            status: published ? "published" : "draft",
            requiresAcknowledgement: parsed.data.requiresAcknowledgement,
            body: parsed.data.body?.trim() || null,
            externalUrl: parsed.data.externalUrl?.trim() || null,
            publishedAt: published ? new Date() : null,
            ...fileMeta,
          },
        });
        if (published) {
          const templateUpdate: {
            currentVersionId: string;
            title?: string;
            titleKey?: string;
            category?: string;
          } = { currentVersionId: created.id };
          if (parsed.data.title && parsed.data.title.trim() !== existing.title) {
            templateUpdate.title = parsed.data.title.trim();
            templateUpdate.titleKey = titleKeyFor(parsed.data.title);
          }
          if (
            parsed.data.category !== undefined &&
            parsed.data.category.trim() !== existing.category
          ) {
            templateUpdate.category = parsed.data.category.trim();
          }

          await tx.handbookPolicyTemplate.update({
            where: { id },
            data: templateUpdate,
          });
        }
        return created;
      });
    } catch (error) {
      if (isUniqueConflict(error)) {
        res.status(409).json({
          success: false,
          message: HANDBOOK_POLICY_MESSAGES.titleExists,
          code: "title_exists",
        });
        return;
      }
      throw error;
    }

    let updatedEntities = 0;
    if (published) {
      if (parsed.data.title || parsed.data.category) {
        await syncOrgDefaultMetadataFromTemplate(id);
      }
      await propagatePublishedTemplateToAllEntities(id);
      const pushed = await pushPublishedVersionToOrgDefaults(id, version.id);
      updatedEntities = pushed.updated;
      await notifyPolicyPublished({ policyTitle: parsed.data.title?.trim() || existing.title });
    }

    res.status(201).json({
      success: true,
      message: published
        ? `Version published. Updated ${updatedEntities} entit${updatedEntities === 1 ? "y" : "ies"} still on Organization default (entity overrides unchanged).`
        : "Draft version saved.",
      data: serializeHandbookVersion(version),
    });
  }),
);

/** GET /api/platform/handbook-policies/:id/versions/:versionId/download */
router.get(
  "/:id/versions/:versionId/download",
  ...guards,
  runAsync(async (req, res) => {
    const templateId = paramId(req.params.id);
    const versionId = paramId(req.params.versionId);
    const version = await prisma.handbookPolicyTemplateVersion.findFirst({
      where: { id: versionId, templateId },
      include: { template: { select: { title: true, deletedAt: true } } },
    });
    if (!version || version.template.deletedAt) {
      notFound(res);
      return;
    }

    const safeTitle =
      `${version.template.title} ${version.versionLabel}`.replace(/[^\w\s.-]/g, "").trim() ||
      "policy";

    if (version.storageKey) {
      try {
        const buffer = await getBlobStorage().getObject(
          handbookPolicyObjectKey(templateId, version.storageKey),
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
      res.json({ success: true, data: { kind: "link", url: version.externalUrl } });
      return;
    }

    if (version.body) {
      res.setHeader("Content-Type", "text/plain; charset=utf-8");
      res.setHeader("Content-Disposition", `attachment; filename="${safeTitle}.txt"`);
      res.send(version.body);
      return;
    }

    res.status(404).json({
      success: false,
      message: "This version has no downloadable content.",
    });
  }),
);

/** PATCH /api/platform/handbook-policies/:id/status */
router.patch(
  "/:id/status",
  ...guards,
  runAsync(async (req, res) => {
    const id = paramId(req.params.id);
    const existing = await loadTemplate(id);
    if (!existing) {
      notFound(res);
      return;
    }
    const status = typeof req.body?.status === "string" ? req.body.status.trim() : "";
    if (status !== "active" && status !== "inactive") {
      fieldError(res, HANDBOOK_POLICY_MESSAGES.statusInvalid);
      return;
    }
    const row = await prisma.handbookPolicyTemplate.update({
      where: { id },
      data: { status },
      include: versionInclude,
    });
    if (status === "active") {
      await activateOrgDefaultCopies(id);
      await propagatePublishedTemplateToAllEntities(id);
    } else {
      await deactivateOrgDefaultCopies(id);
    }
    res.json({
      success: true,
      message:
        status === "active"
          ? "Organization policy activated and applied to all active entities."
          : "Organization policy deactivated. Entity overrides and entity-local policies are unchanged.",
      data: serializeHandbookTemplate(row),
    });
  }),
);

/** DELETE /api/platform/handbook-policies/:id — soft delete (detaches entities first) */
router.delete(
  "/:id",
  ...guards,
  runAsync(async (req, res) => {
    const id = paramId(req.params.id);
    const existing = await loadTemplate(id);
    if (!existing) {
      notFound(res);
      return;
    }
    if (existing._count.organizationAttachments > 0) {
      await detachTemplateFromAllEntities(id);
    }
    await prisma.handbookPolicyTemplate.update({
      where: { id },
      data: {
        deletedAt: new Date(),
        titleKey: `deleted:${id}`,
        status: "inactive",
      },
    });
    res.json({ success: true, message: "Handbook policy deleted." });
  }),
);

export default router;
