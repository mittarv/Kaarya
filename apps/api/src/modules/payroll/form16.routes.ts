import { Router, type Response } from "express";
import { z } from "zod";
import { actorDisplayName, writeAuditLog } from "../../lib/audit.js";
import { historyOwner } from "../../lib/employment-history.js";
import { HttpError } from "../../lib/errors.js";
import { prisma } from "../../lib/prisma.js";
import {
  directoryScopeFilter,
  ensureMemberAccessible,
  loadDirectoryViewer,
  memberInDirectoryScope,
  resolvePermissionScope,
  widerScope,
  type AccessScope,
  type DirectoryMember,
  type DirectoryViewer,
} from "../../lib/employee-access.js";
import { getBlobStorage, sendStoredFile } from "../../lib/storage/create-blob-storage.js";
import type { StoredFile } from "../../lib/storage/types.js";
import { taxDocumentObjectKey } from "../../lib/storage/document-keys.js";
import {
  requireAnyPermission,
  requirePermission,
  type AuthedRequest,
} from "../../middleware/auth.js";
import {
  notifyForm16Published,
  notifyForm16PublishSummary,
} from "../notifications/events/form16.js";
import { personName } from "../notifications/events/format.js";
import {
  discardForm16Upload,
  deleteStagedFiles,
  parseForm16Upload,
  stageForm16Files,
  type Form16UploadRequest,
} from "./form16-upload.js";
import {
  FORM16_MAX_BATCH_FILES,
  FORM16_DOCUMENT_TYPES,
  completedFinancialYears,
  employedDuringFinancialYear,
  financialYearLabel,
  financialYearRange,
  form16DownloadName,
  form16Name,
  form16TypeLabel,
  isForm16DocumentType,
  publishedSlotKey,
  type Form16DocumentType,
} from "./form16.rules.js";
import {
  cancelForm16Batch,
  cancelStaleForm16Batches,
  confirmForm16Batch,
  createForm16Batch,
  createForm16Draft,
  discardForm16Draft,
  listForm16Overview,
  loadEmployeeForm16History,
  loadForm16Batch,
  loadForm16Employees,
  publishForm16Drafts,
  serializeForm16Batch,
  updateForm16BatchFile,
  withdrawForm16,
} from "./form16.service.js";

const router = Router();
const view = requireAnyPermission("form16.view", "form16.manage");
const manage = requirePermission("form16.manage");

const paramId = (value: string | string[] | undefined) => String(value ?? "");

const FORM16_READ_PERMISSIONS = ["form16.view", "form16.manage"] as const;

export const resolveForm16ReadScope = async (
  organizationId: string,
  viewer: Pick<DirectoryViewer, "roleSlug" | "designationId">,
  permissions?: string[],
): Promise<AccessScope> => {
  if (viewer.roleSlug === "org_admin") return "ORGANIZATION";
  const held = FORM16_READ_PERMISSIONS.filter((p) => permissions?.includes(p));
  if (held.length === 0) {
    return resolvePermissionScope(organizationId, viewer, "form16.view");
  }
  let effectiveScope: AccessScope | null = null;
  for (const perm of held) {
    const scope = await resolvePermissionScope(organizationId, viewer, perm);
    effectiveScope = effectiveScope ? widerScope(effectiveScope, scope) : scope;
  }
  return effectiveScope ?? "ORGANIZATION";
};

const ensureForm16ReadAccessible = async (
  req: AuthedRequest,
  res: Response,
  target:
    | DirectoryMember
    | {
        id: string;
        userId: string;
        departmentId: string | null;
        reportsToMembershipId?: string | null;
      },
): Promise<boolean> => {
  const viewer = await loadDirectoryViewer(req);
  if (!viewer) {
    res.status(403).json({ success: false, message: "You do not have access to this entity." });
    return false;
  }
  if (viewer.roleSlug === "org_admin") return true;

  const member: DirectoryMember = {
    membershipId: "membershipId" in target ? target.membershipId : target.id,
    userId: target.userId,
    departmentId: target.departmentId,
    reportsToMembershipId: target.reportsToMembershipId ?? null,
  };
  const held = FORM16_READ_PERMISSIONS.filter((p) => req.permissions?.includes(p));
  const permissionsToCheck = held.length > 0 ? held : (["form16.view"] as const);

  for (const permission of permissionsToCheck) {
    const scope = await resolvePermissionScope(req.organizationId!, viewer, permission);
    if (await memberInDirectoryScope(req.organizationId!, scope, viewer, member)) {
      return true;
    }
  }
  res.status(403).json({ success: false, message: "You do not have access to this person." });
  return false;
};

const audit = (
  req: AuthedRequest,
  input: {
    action: string;
    entityType: string;
    entityId: string;
    description: string;
    metadata?: Record<string, unknown>;
    changedFields?: string[];
    previousValues?: Record<string, unknown>;
    updatedValues?: Record<string, unknown>;
  },
) =>
  writeAuditLog(prisma, {
    organizationId: req.organizationId!,
    actorUserId: req.user?.id ?? null,
    actorName: actorDisplayName(req.user),
    module: "payroll",
    feature: "form16",
    ...input,
  });

const offeredYears = () => completedFinancialYears(new Date());

const requireYear = (value: unknown) => {
  const years = offeredYears();
  if (typeof value !== "string" || !years.includes(value)) {
    throw new HttpError(400, "form16_bad_year", "Choose one of the financial years offered.");
  }
  return value;
};

const requireType = (value: unknown): Form16DocumentType => {
  if (!isForm16DocumentType(value)) {
    throw new HttpError(400, "form16_bad_type", "Choose Part A, Part B or Combined.");
  }
  return value;
};

const memberName = async (organizationId: string, membershipId: string) => {
  const row = await prisma.membership.findFirst({
    where: { id: membershipId, organizationId },
    select: { user: { select: { firstName: true, lastName: true, email: true } } },
  });
  return personName(row?.user, "an employee");
};

const describeDoc = (doc: { documentType: string; financialYear: string; version: number }) =>
  `${form16TypeLabel(doc.documentType, doc.financialYear)} (${financialYearLabel(doc.financialYear)}${doc.version > 1 ? `, v${doc.version}` : ""})`;

/** Publishes, writes one audit entry per document, and notifies employees. */
const publishAndNotify = async (
  req: AuthedRequest,
  documentIds: string[],
  options: { summaryEventId?: string; financialYear?: string } = {},
) => {
  const organizationId = req.organizationId!;
  const result = await publishForm16Drafts(organizationId, documentIds, req.user!.id);
  const docs = result.published.length
    ? await prisma.taxDocument.findMany({
        where: { organizationId, id: { in: result.published.map((row) => row.id) } },
        select: {
          id: true,
          documentType: true,
          financialYear: true,
          version: true,
          reissueReason: true,
          membership: {
            select: { user: { select: { firstName: true, lastName: true, email: true } } },
          },
        },
      })
    : [];
  for (const doc of docs) {
    const revised = result.published.find((row) => row.id === doc.id)?.revised;
    await audit(req, {
      action: "UPDATE",
      entityType: "tax_document",
      entityId: doc.id,
      description: `${revised ? "Re-issued" : "Published"} ${describeDoc(doc)} for ${personName(doc.membership.user, "an employee")}.${revised && doc.reissueReason ? ` Reason: ${doc.reissueReason}` : ""}`,
      metadata: { revised: Boolean(revised) },
      changedFields: ["status"],
      previousValues: { status: "draft" },
      updatedValues: { status: "published" },
    });
  }
  await notifyForm16Published(organizationId, result.published, {
    membershipId: req.membershipId ?? null,
    name: actorDisplayName(req.user) ?? null,
  });
  if (options.summaryEventId && req.membershipId && documentIds.length > 1) {
    await notifyForm16PublishSummary(organizationId, {
      actorMembershipId: req.membershipId,
      financialYear: options.financialYear ?? result.published[0]?.financialYear ?? "",
      publishedCount: result.published.length,
      failedCount: result.failed.length,
      eventId: options.summaryEventId,
    });
  }
  return result;
};

router.get("/", view, async (req: AuthedRequest, res) => {
  const years = offeredYears();
  const requested = typeof req.query.financialYear === "string" ? req.query.financialYear : "";
  const financialYear = years.includes(requested) ? requested : years[0];

  const viewer = await loadDirectoryViewer(req);
  if (!viewer) {
    res
      .status(403)
      .json({ success: false, message: "You do not have access to this organization." });
    return;
  }
  const scope = await resolveForm16ReadScope(req.organizationId!, viewer, req.permissions);
  const scopeFilter = await directoryScopeFilter(req.organizationId!, scope, viewer);

  const overview = await listForm16Overview(
    req.organizationId!,
    financialYear,
    {
      status: typeof req.query.status === "string" ? req.query.status : undefined,
      departmentId: typeof req.query.departmentId === "string" ? req.query.departmentId : undefined,
      search: typeof req.query.search === "string" ? req.query.search : undefined,
    },
    scopeFilter,
  );
  res.json({
    success: true,
    data: {
      financialYears: years.map((value) => ({ value, label: financialYearLabel(value) })),
      financialYear,
      documentTypes: FORM16_DOCUMENT_TYPES.map((value) => ({
        value,
        label: form16TypeLabel(value, financialYear),
      })),
      ...overview,
    },
  });
});

router.get("/employees/:membershipId", view, async (req: AuthedRequest, res) => {
  const financialYear = requireYear(req.query.financialYear);
  const targetMemberId = paramId(req.params.membershipId);
  const target = await prisma.membership.findFirst({
    where: { id: targetMemberId, organizationId: req.organizationId! },
    select: { id: true, userId: true, departmentId: true, reportsToMembershipId: true },
  });
  if (!target) {
    res.status(404).json({ success: false, message: "Employee not found." });
    return;
  }
  if (!(await ensureForm16ReadAccessible(req, res, target))) return;

  const data = await loadEmployeeForm16History(req.organizationId!, targetMemberId, financialYear);
  res.json({ success: true, data });
});

router.get("/documents/:id/file", view, async (req: AuthedRequest, res) => {
  const organizationId = req.organizationId!;
  const doc = await prisma.taxDocument.findUnique({
    where: { id: paramId(req.params.id) },
    include: {
      membership: {
        select: {
          id: true,
          userId: true,
          departmentId: true,
          reportsToMembershipId: true,
          employeeNumber: true,
          user: { select: { firstName: true, lastName: true, email: true } },
        },
      },
    },
  });
  // Another entity's form opens only as part of a member's history here, once published.
  const subject =
    doc?.organizationId === organizationId
      ? doc.membership
      : doc?.status === "published"
        ? ((
            await historyOwner(prisma, organizationId, {
              organizationId: doc.organizationId,
              membershipId: doc.membershipId,
              on: financialYearRange(doc.financialYear).start,
            })
          )?.member ?? null)
        : null;
  if (!doc || !subject) throw new HttpError(404, "NOT_FOUND", "Document not found.");
  if (!(await ensureForm16ReadAccessible(req, res, subject))) return;
  let file: StoredFile;
  try {
    file = await getBlobStorage().openObject(
      taxDocumentObjectKey(doc.organizationId, doc.storageKey),
    );
  } catch {
    throw new HttpError(404, "form16_file_missing", "The file could not be found in storage.");
  }
  const name = form16DownloadName({
    documentType: doc.documentType as Form16DocumentType,
    financialYear: doc.financialYear,
    employeeNumber: doc.membership.employeeNumber,
    employeeName: personName(doc.membership.user),
    version: doc.version,
  });
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `attachment; filename="${name}"`);
  res.setHeader("Cache-Control", "private, no-store");
  await sendStoredFile(res, file, () =>
    audit(req, {
      action: "EXPORT",
      entityType: "tax_document",
      entityId: doc.id,
      description: `Downloaded ${describeDoc(doc)} of ${personName(doc.membership.user, "an employee")}.`,
      metadata: { status: doc.status },
    }),
  );
});

/** Single upload: one PDF for one employee, saved as a draft (optionally published now). */
router.post(
  "/documents",
  manage,
  parseForm16Upload({ maxFiles: 1 }),
  async (req: Form16UploadRequest, res: Response) => {
    const organizationId = req.organizationId!;
    try {
      const { fields, files } = req.form16Upload!;
      const financialYear = requireYear(fields.financialYear);
      const documentType = requireType(fields.documentType);
      const membershipId = String(fields.membershipId ?? "");
      if (files.some((file) => /\.zip$/i.test(file.fileName))) {
        throw new HttpError(400, "form16_zip_single", "Use Bulk upload for ZIP files.");
      }
      const member = membershipId
        ? await prisma.membership.findFirst({
            where: { id: membershipId, organizationId },
            select: { id: true, userId: true, departmentId: true, reportsToMembershipId: true },
          })
        : null;
      if (!member) throw new HttpError(404, "NOT_FOUND", "Choose an employee.");
      if (!(await ensureMemberAccessible(req, res, member, "form16.manage"))) return;

      const [employee] = await loadForm16Employees(organizationId, [membershipId]);
      if (!employee) throw new HttpError(404, "NOT_FOUND", "Choose an employee.");
      if (!employedDuringFinancialYear(employee, financialYear)) {
        throw new HttpError(
          400,
          "form16_not_eligible",
          `${employee.name} was not employed during ${financialYearLabel(financialYear)}.`,
        );
      }
      const published = await prisma.taxDocument.findUnique({
        where: { slotKey: publishedSlotKey(membershipId, financialYear, documentType) },
        select: { id: true },
      });
      if (published) {
        throw new HttpError(
          409,
          "form16_published_exists",
          `A ${form16TypeLabel(documentType, financialYear)} for ${financialYearLabel(financialYear)} is already published. Use Replace to issue a revised one.`,
        );
      }

      const [staged] = await stageForm16Files(organizationId, files);
      if (!staged || staged.problem || !staged.storageKey) {
        throw new HttpError(400, "form16_invalid_file", staged?.problem ?? "Choose a PDF file.");
      }
      let created;
      try {
        created = await prisma.$transaction((tx) =>
          createForm16Draft(tx, {
            organizationId,
            membershipId,
            financialYear,
            documentType,
            fileName: staged.fileName,
            storageKey: staged.storageKey!,
            fileSize: staged.size,
            uploadedByUserId: req.user!.id,
            replaceDraft: fields.replaceDraft === "true",
          }),
        );
      } catch (error) {
        await deleteStagedFiles(organizationId, [staged]);
        throw error;
      }
      await deleteStagedFiles(
        organizationId,
        created.removedStorageKeys.map((storageKey) => ({ storageKey })),
      );
      await audit(req, {
        action: "CREATE",
        entityType: "tax_document",
        entityId: created.document.id,
        description: `Uploaded ${describeDoc(created.document)} for ${employee.name}.`,
        metadata: { fileName: staged.fileName, fileSize: staged.size, files: 1 },
      });
      const publish =
        fields.publish === "true" ? await publishAndNotify(req, [created.document.id]) : null;
      res.status(201).json({
        success: true,
        data: {
          documentId: created.document.id,
          published: publish ? publish.published.length > 0 : false,
          failed: publish?.failed ?? [],
          history: await loadEmployeeForm16History(organizationId, membershipId, financialYear),
        },
      });
    } finally {
      await discardForm16Upload(req);
    }
  },
);

/** Re-issue: a revised PDF becomes the next version; publishing supersedes the old one. */
router.post(
  "/documents/:id/replace",
  manage,
  parseForm16Upload({ maxFiles: 1 }),
  async (req: Form16UploadRequest, res: Response) => {
    const organizationId = req.organizationId!;
    try {
      const { fields, files } = req.form16Upload!;
      const reason = String(fields.reason ?? "").trim();
      if (reason.length < 3) {
        throw new HttpError(400, "form16_reason_required", "Enter a reason for the re-issue.");
      }
      if (reason.length > 500) {
        throw new HttpError(400, "form16_reason_long", "Keep the reason under 500 characters.");
      }
      const current = await prisma.taxDocument.findFirst({
        where: { id: paramId(req.params.id), organizationId },
        include: {
          membership: {
            select: { id: true, userId: true, departmentId: true, reportsToMembershipId: true },
          },
        },
      });
      if (!current) throw new HttpError(404, "NOT_FOUND", "Document not found.");
      if (!(await ensureMemberAccessible(req, res, current.membership, "form16.manage"))) return;
      if (current.status !== "published") {
        throw new HttpError(
          409,
          "form16_not_published",
          `Only a published ${form16Name(current.financialYear)} can be replaced.`,
        );
      }
      if (files.some((file) => /\.zip$/i.test(file.fileName))) {
        throw new HttpError(400, "form16_zip_single", "Upload the revised PDF, not a ZIP.");
      }
      const [staged] = await stageForm16Files(organizationId, files);
      if (!staged || staged.problem || !staged.storageKey) {
        throw new HttpError(400, "form16_invalid_file", staged?.problem ?? "Choose a PDF file.");
      }
      let created;
      try {
        created = await prisma.$transaction((tx) =>
          createForm16Draft(tx, {
            organizationId,
            membershipId: current.membershipId,
            financialYear: current.financialYear,
            documentType: current.documentType as Form16DocumentType,
            fileName: staged.fileName,
            storageKey: staged.storageKey!,
            fileSize: staged.size,
            uploadedByUserId: req.user!.id,
            reissueReason: reason,
            replaceDraft: true,
          }),
        );
      } catch (error) {
        await deleteStagedFiles(organizationId, [staged]);
        throw error;
      }
      await deleteStagedFiles(
        organizationId,
        created.removedStorageKeys.map((storageKey) => ({ storageKey })),
      );
      const name = await memberName(organizationId, current.membershipId);
      await audit(req, {
        action: "CREATE",
        entityType: "tax_document",
        entityId: created.document.id,
        description: `Uploaded revised ${describeDoc(created.document)} for ${name}. Reason: ${reason}`,
        metadata: { replaces: current.id, fileName: staged.fileName, reason },
      });
      const publish =
        fields.publish === "false" ? null : await publishAndNotify(req, [created.document.id]);
      res.status(201).json({
        success: true,
        data: {
          documentId: created.document.id,
          published: publish ? publish.published.length > 0 : false,
          failed: publish?.failed ?? [],
          history: await loadEmployeeForm16History(
            organizationId,
            current.membershipId,
            current.financialYear,
          ),
        },
      });
    } finally {
      await discardForm16Upload(req);
    }
  },
);

const publishSchema = z
  .object({
    documentIds: z.array(z.string().min(1)).max(FORM16_MAX_BATCH_FILES).optional(),
    batchId: z.string().min(1).optional(),
  })
  .refine((body) => body.documentIds?.length || body.batchId, {
    message: "Choose what to publish.",
  });

router.post("/documents/publish", manage, async (req: AuthedRequest, res) => {
  const parsed = publishSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    throw new HttpError(400, "form16_publish_input", "Choose what to publish.");
  }
  const organizationId = req.organizationId!;
  const viewer = await loadDirectoryViewer(req);
  if (!viewer) {
    res
      .status(403)
      .json({ success: false, message: "You do not have access to this organization." });
    return;
  }
  const scope = await resolvePermissionScope(organizationId, viewer, "form16.manage");
  const scopeFilter = await directoryScopeFilter(organizationId, scope, viewer);

  const explicitIds = parsed.data.documentIds ?? [];
  if (scopeFilter && explicitIds.length > 0) {
    const inScope = await prisma.taxDocument.findMany({
      where: {
        organizationId,
        id: { in: explicitIds },
        status: "draft",
        membership: scopeFilter,
      },
      select: { id: true },
    });
    const inScopeSet = new Set(inScope.map((d) => d.id));
    const outOfScope = explicitIds.filter((id) => !inScopeSet.has(id));
    if (outOfScope.length > 0) {
      throw new HttpError(403, "FORBIDDEN", "Some documents are outside your management scope.");
    }
  }

  let ids = [...explicitIds];
  let financialYear: string | undefined;
  if (parsed.data.batchId) {
    const batch = await loadForm16Batch(organizationId, parsed.data.batchId);
    financialYear = batch.financialYear;
    const drafts = await prisma.taxDocument.findMany({
      where: {
        organizationId,
        uploadBatchId: batch.id,
        status: "draft",
        ...(scopeFilter ? { membership: scopeFilter } : {}),
      },
      select: { id: true },
    });
    ids = [...new Set([...ids, ...drafts.map((row) => row.id)])];
  }
  if (!ids.length) {
    throw new HttpError(400, "form16_nothing_to_publish", "There are no drafts to publish.");
  }
  const result = await publishAndNotify(req, ids, {
    summaryEventId: parsed.data.batchId ?? ids.toSorted().join(",").slice(0, 120),
    financialYear,
  });
  if (parsed.data.batchId && result.published.length) {
    await prisma.taxDocumentUploadBatch.updateMany({
      where: { id: parsed.data.batchId, organizationId },
      data: { status: "published" },
    });
  }
  res.json({
    success: true,
    data: { published: result.published.length, failed: result.failed },
  });
});

const withdrawSchema = z.object({ reason: z.string().trim().min(3).max(500) });

router.post("/documents/:id/withdraw", manage, async (req: AuthedRequest, res) => {
  const parsed = withdrawSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    throw new HttpError(400, "form16_reason_required", "Enter a reason for withdrawing it.");
  }
  const target = await prisma.taxDocument.findFirst({
    where: { id: paramId(req.params.id), organizationId: req.organizationId! },
    include: {
      membership: {
        select: { id: true, userId: true, departmentId: true, reportsToMembershipId: true },
      },
    },
  });
  if (!target) throw new HttpError(404, "NOT_FOUND", "Document not found.");
  if (!(await ensureMemberAccessible(req, res, target.membership, "form16.manage"))) return;

  const doc = await withdrawForm16(
    req.organizationId!,
    target.id,
    parsed.data.reason,
    req.user!.id,
  );
  const name = await memberName(req.organizationId!, doc.membershipId);
  await audit(req, {
    action: "UPDATE",
    entityType: "tax_document",
    entityId: doc.id,
    description: `Withdrew ${describeDoc(doc)} of ${name}. Reason: ${parsed.data.reason}`,
    changedFields: ["status", "withdrawnReason"],
    previousValues: { status: "published" },
    updatedValues: { status: "withdrawn", withdrawnReason: parsed.data.reason },
  });
  res.json({
    success: true,
    data: await loadEmployeeForm16History(req.organizationId!, doc.membershipId, doc.financialYear),
  });
});

router.delete("/documents/:id", manage, async (req: AuthedRequest, res) => {
  const target = await prisma.taxDocument.findFirst({
    where: { id: paramId(req.params.id), organizationId: req.organizationId! },
    include: {
      membership: {
        select: { id: true, userId: true, departmentId: true, reportsToMembershipId: true },
      },
    },
  });
  if (!target) throw new HttpError(404, "NOT_FOUND", "Document not found.");
  if (!(await ensureMemberAccessible(req, res, target.membership, "form16.manage"))) return;

  const doc = await discardForm16Draft(req.organizationId!, target.id);
  const name = await memberName(req.organizationId!, doc.membershipId);
  await audit(req, {
    action: "DELETE",
    entityType: "tax_document",
    entityId: doc.id,
    description: `Deleted ${doc.status === "draft" ? "draft " : ""}${describeDoc(doc)} for ${name}.`,
  });
  res.json({
    success: true,
    data: await loadEmployeeForm16History(req.organizationId!, doc.membershipId, doc.financialYear),
  });
});

/* ------------------------------------------------------------------ bulk upload */

router.post(
  "/batches",
  manage,
  parseForm16Upload({ maxFiles: FORM16_MAX_BATCH_FILES }),
  async (req: Form16UploadRequest, res: Response) => {
    const organizationId = req.organizationId!;
    try {
      const { fields, files } = req.form16Upload!;
      const financialYear = requireYear(fields.financialYear);
      const documentType = requireType(fields.documentType);
      const viewer = await loadDirectoryViewer(req);
      if (!viewer) {
        res
          .status(403)
          .json({ success: false, message: "You do not have access to this organization." });
        return;
      }
      const scope = await resolvePermissionScope(organizationId, viewer, "form16.manage");
      const scopeFilter = await directoryScopeFilter(organizationId, scope, viewer);

      await cancelStaleForm16Batches(organizationId);
      const staged = await stageForm16Files(organizationId, files);
      if (!staged.length) {
        throw new HttpError(400, "form16_empty_upload", "No files were found in the upload.");
      }
      let batch;
      try {
        batch = await createForm16Batch({
          organizationId,
          financialYear,
          documentType,
          uploadedByUserId: req.user!.id,
          staged,
          scopeFilter,
        });
      } catch (error) {
        await deleteStagedFiles(organizationId, staged);
        throw error;
      }
      await audit(req, {
        action: "IMPORT",
        entityType: "tax_document_batch",
        entityId: batch.id,
        description: `Uploaded ${staged.length} ${form16Name(financialYear)} file${staged.length === 1 ? "" : "s"} (${form16TypeLabel(documentType, financialYear)}, ${financialYearLabel(financialYear)}): ${batch.matchedFiles} matched, ${batch.unmatchedFiles} need attention.`,
        metadata: {
          files: staged.length,
          matched: batch.matchedFiles,
          unmatched: batch.unmatchedFiles,
        },
      });
      res.status(201).json({
        success: true,
        data: await serializeForm16Batch(
          await loadForm16Batch(organizationId, batch.id),
          scopeFilter,
        ),
      });
    } finally {
      await discardForm16Upload(req);
    }
  },
);

router.get("/batches/:id", manage, async (req: AuthedRequest, res) => {
  const viewer = await loadDirectoryViewer(req);
  if (!viewer) {
    res
      .status(403)
      .json({ success: false, message: "You do not have access to this organization." });
    return;
  }
  const scope = await resolvePermissionScope(req.organizationId!, viewer, "form16.manage");
  const scopeFilter = await directoryScopeFilter(req.organizationId!, scope, viewer);

  const batch = await loadForm16Batch(req.organizationId!, paramId(req.params.id));
  res.json({ success: true, data: await serializeForm16Batch(batch, scopeFilter) });
});

const fileUpdateSchema = z
  .object({
    membershipId: z.string().min(1).nullable().optional(),
    removed: z.boolean().optional(),
    replaceExisting: z.boolean().optional(),
  })
  .strict();

router.patch("/batches/:id/files/:fileId", manage, async (req: AuthedRequest, res) => {
  const parsed = fileUpdateSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    throw new HttpError(400, "form16_file_input", "Nothing to change.");
  }
  const viewer = await loadDirectoryViewer(req);
  if (!viewer) {
    res
      .status(403)
      .json({ success: false, message: "You do not have access to this organization." });
    return;
  }
  const scope = await resolvePermissionScope(req.organizationId!, viewer, "form16.manage");
  const scopeFilter = await directoryScopeFilter(req.organizationId!, scope, viewer);

  if (parsed.data.membershipId) {
    const member = await prisma.membership.findFirst({
      where: { id: parsed.data.membershipId, organizationId: req.organizationId! },
      select: { id: true, userId: true, departmentId: true, reportsToMembershipId: true },
    });
    if (!member || !(await ensureMemberAccessible(req, res, member, "form16.manage"))) return;
  }

  const result = await updateForm16BatchFile({
    organizationId: req.organizationId!,
    batchId: paramId(req.params.id),
    fileId: paramId(req.params.fileId),
    ...parsed.data,
    scopeFilter,
  });
  if (result.assignment) {
    const who =
      result.assignment === "assigned" && parsed.data.membershipId
        ? await memberName(req.organizationId!, parsed.data.membershipId)
        : null;
    await audit(req, {
      action: result.assignment === "assigned" ? "ASSIGN" : "UNASSIGN",
      entityType: "tax_document_batch",
      entityId: result.batch.id,
      description:
        result.assignment === "assigned"
          ? `Matched '${result.file.fileName}' to ${who} by hand.`
          : `Cleared the employee match for '${result.file.fileName}'.`,
      metadata: { fileId: result.file.id },
    });
  }
  res.json({ success: true, data: await serializeForm16Batch(result.batch, scopeFilter) });
});

router.post("/batches/:id/confirm", manage, async (req: AuthedRequest, res) => {
  const organizationId = req.organizationId!;
  const viewer = await loadDirectoryViewer(req);
  if (!viewer) {
    res
      .status(403)
      .json({ success: false, message: "You do not have access to this organization." });
    return;
  }
  const scope = await resolvePermissionScope(organizationId, viewer, "form16.manage");
  const scopeFilter = await directoryScopeFilter(organizationId, scope, viewer);

  const result = await confirmForm16Batch({
    organizationId,
    batchId: paramId(req.params.id),
    actorUserId: req.user!.id,
    scopeFilter,
  });
  await audit(req, {
    action: "CREATE",
    entityType: "tax_document_batch",
    entityId: result.batch.id,
    description: `Saved ${result.created.length} ${form16Name(result.batch.financialYear)} draft${result.created.length === 1 ? "" : "s"} from a bulk upload (${financialYearLabel(result.batch.financialYear)})${result.failed.length ? `; ${result.failed.length} skipped` : ""}.`,
    metadata: { created: result.created.length, failed: result.failed.length },
  });
  const publish =
    req.body?.publish === true && result.created.length
      ? await publishAndNotify(req, result.created, {
          summaryEventId: result.batch.id,
          financialYear: result.batch.financialYear,
        })
      : null;
  if (publish?.published.length) {
    await prisma.taxDocumentUploadBatch.update({
      where: { id: result.batch.id },
      data: { status: "published" },
    });
  }
  res.json({
    success: true,
    data: {
      created: result.created.length,
      failed: result.failed,
      published: publish?.published.length ?? 0,
      publishFailed: publish?.failed ?? [],
    },
  });
});

router.post("/batches/:id/cancel", manage, async (req: AuthedRequest, res) => {
  const batch = await cancelForm16Batch(req.organizationId!, paramId(req.params.id));
  await audit(req, {
    action: "CANCEL",
    entityType: "tax_document_batch",
    entityId: batch.id,
    description: `Cancelled a ${form16Name(batch.financialYear)} bulk upload of ${batch.totalFiles} file${batch.totalFiles === 1 ? "" : "s"}.`,
  });
  res.json({ success: true });
});

export default router;
