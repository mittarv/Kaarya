import { Router } from "express";
import { isMissingStorageObject } from "../../lib/storage/create-blob-storage.js";
import path from "node:path";
import { actorDisplayName, writeAuditLog } from "../../lib/audit.js";
import {
  deleteEmployeeDocumentFile,
  documentTypeHasExpiry,
  documentTypeKeys,
  findMatchingQuickSlotDocument,
  handleDocumentWriteError,
  IDENTITY_FILE_TYPE,
  isRequiredDocumentType,
  normalizeDocumentMeta,
  readEmployeeDocumentFile,
  employeeDocumentContentType,
  recordProfileDocumentDecision,
  replaceEmployeeDocumentFile,
  resolveDocumentBackupOnApprove,
  revertOrDeleteRejectedDocument,
  saveCommittedDocumentBackupIfNeeded,
  saveEmployeeDocument,
  serializeEmployeeDocument,
  supersedeEmployeeDocument,
} from "../../lib/employee-documents.js";
import { prisma } from "../../lib/prisma.js";
import {
  notifyDocumentDecision,
  notifyDocumentUploaded,
} from "../notifications/events/documents.js";
import {
  parseDocumentUpload,
  type DocumentUploadRequest,
} from "../../middleware/parse-document-upload.js";
import { canSelfDecideRequest, shouldAutoApproveSelfRequest } from "../../lib/approval-policy.js";
import { ensureMemberAccessible } from "../../lib/employee-access.js";
import {
  refreshIdentityProfileComplete,
  syncProfileIdentity,
} from "./identity-documents.routes.js";
import { requireAuth, requirePermission, type AuthedRequest } from "../../middleware/auth.js";
import { reindexRequestSource } from "./request-index.js";
import { emitProfileUpdated } from "../../lib/profile-events.js";

const router = Router({ mergeParams: true });

const paramId = (value: string | string[] | undefined) => String(value ?? "");

const loadMembership = async (organizationId: string, idOrUserId: string) =>
  prisma.membership.findFirst({
    where: {
      organizationId,
      OR: [{ userId: idOrUserId }, { id: idOrUserId }],
    },
    select: {
      id: true,
      userId: true,
      roleSlug: true,
      departmentId: true,
      reportsToMembershipId: true,
    },
  });

const resolveUploadVerificationStatus = async (
  req: AuthedRequest,
  membership: { id: string; userId: string },
  fallbackStatus: string,
) => {
  const isOwner = membership.userId === req.user!.id;
  const selfUpload = !(req.permissions || []).includes("people.edit") || isOwner;
  const autoVerify = selfUpload && (await shouldAutoApproveSelfRequest(prisma, req, membership.id));
  const requiresApproval = selfUpload && !autoVerify;
  const verificationStatus = requiresApproval
    ? "pending"
    : autoVerify
      ? "verified"
      : fallbackStatus;
  return { isOwner, requiresApproval, verificationStatus };
};

const scopePermissionFor = (req: AuthedRequest, preferred: string, fallback: string) =>
  (req.permissions || []).includes(preferred) ? preferred : fallback;

const ensureDocumentAccess = async (
  req: AuthedRequest,
  res: import("express").Response,
  preferred: string,
  fallback: string,
) => {
  const membership = await loadMembership(req.organizationId!, paramId(req.params.userId));
  if (!membership) {
    res.status(404).json({ success: false, message: "Employee not found." });
    return null;
  }
  const access = await ensureMemberAccessible(
    req,
    res,
    membership,
    scopePermissionFor(req, preferred, fallback),
  );
  if (!access) {
    return null;
  }
  return membership;
};

router.get(
  "/",
  requireAuth,
  requirePermission("documents.read"),
  async (req: AuthedRequest, res) => {
    const membership = await ensureDocumentAccess(req, res, "documents.read", "documents.read");
    if (!membership) {
      return;
    }
    res.setHeader?.("Cache-Control", "private, no-store");
    const rows = await prisma.employeeDocument.findMany({
      where: {
        organizationId: req.organizationId!,
        membershipId: membership.id,
        verificationStatus: { not: "rejected" },
      },
      include: {
        uploadedBy: { select: { id: true, firstName: true, lastName: true, email: true } },
      },
      orderBy: { createdAt: "desc" },
    });
    res.json({ success: true, data: rows.map(serializeEmployeeDocument) });
  },
);

router.post(
  "/",
  requireAuth,
  requirePermission("documents.upload"),
  parseDocumentUpload,
  async (req: DocumentUploadRequest & AuthedRequest, res) => {
    const membership = await ensureDocumentAccess(req, res, "documents.upload", "documents.upload");
    if (!membership) {
      return;
    }
    const upload = req.documentUpload;
    if (!upload) {
      res.status(400).json({ success: false, message: "Choose a document file." });
      return;
    }
    const meta = normalizeDocumentMeta({
      documentType: upload.documentType,
      title: upload.title,
    });
    if (!meta.ok) {
      res.status(400).json({ success: false, message: meta.message });
      return;
    }
    const needsExpiry = documentTypeHasExpiry(meta.documentType);
    if (needsExpiry && !upload.expiresOn) {
      res
        .status(400)
        .json({ success: false, message: "Expiry date is required for this document type." });
      return;
    }
    if (upload.expiresOn && !/^\d{4}-\d{2}-\d{2}$/.test(upload.expiresOn)) {
      res.status(400).json({ success: false, message: "Enter a valid expiry date." });
      return;
    }
    const expiresOn =
      needsExpiry && upload.expiresOn ? new Date(`${upload.expiresOn}T00:00:00.000Z`) : null;
    const {
      isOwner,
      requiresApproval,
      verificationStatus: initialStatus,
    } = await resolveUploadVerificationStatus(req, membership, upload.verificationStatus);

    // Check for replacement of required document types or quick bank/statutory slots (Aadhaar / PAN)
    const isRequiredType = isRequiredDocumentType(meta.documentType);
    const existingRequired = isRequiredType
      ? await prisma.employeeDocument.findFirst({
          where: {
            organizationId: req.organizationId!,
            membershipId: membership.id,
            documentType: meta.documentType,
          },
          orderBy: { createdAt: "desc" },
        })
      : null;

    if (existingRequired) {
      if (!isOwner) {
        res.status(403).json({
          success: false,
          message: "Only the employee can replace a rejected document.",
        });
        return;
      }
      if (existingRequired.verificationStatus !== "rejected") {
        res.status(400).json({
          success: false,
          message: "Only rejected required documents can be replaced.",
        });
        return;
      }
    }

    const existingQuickSlot = existingRequired
      ? null
      : await findMatchingQuickSlotDocument({
          organizationId: req.organizationId!,
          membershipId: membership.id,
          documentType: meta.documentType,
          title: meta.title,
        });
    const existingTarget = existingRequired ?? existingQuickSlot;

    try {
      const preserveOldFile =
        existingTarget && requiresApproval
          ? await saveCommittedDocumentBackupIfNeeded({
              organizationId: req.organizationId!,
              actorUserId: req.user!.id,
              actorName: actorDisplayName(req.user!),
              document: existingTarget,
            })
          : false;
      const row = existingTarget
        ? await supersedeEmployeeDocument({
            existingDocumentId: existingTarget.id,
            organizationId: req.organizationId!,
            membershipId: membership.id,
            uploadedByUserId: req.user!.id,
            oldStorageKey: existingTarget.storageKey,
            title: meta.title,
            fileName: upload.fileName,
            mimeType: upload.mime,
            buffer: upload.buffer,
            expiresOn,
            verificationStatus: requiresApproval ? "pending" : "verified",
            preserveOldFile,
          })
        : await saveEmployeeDocument({
            organizationId: req.organizationId!,
            membershipId: membership.id,
            uploadedByUserId: req.user!.id,
            documentType: meta.documentType,
            title: meta.title,
            fileName: upload.fileName,
            mimeType: upload.mime,
            buffer: upload.buffer,
            expiresOn,
            verificationStatus: initialStatus,
          });
      await writeAuditLog(prisma, {
        organizationId: req.organizationId!,
        actorUserId: req.user!.id,
        actorName: actorDisplayName(req.user!),
        action: existingTarget ? "UPDATE" : "CREATE",
        entityType: "employee_document",
        entityId: row.id,
        feature: "employee_records",
        description: existingTarget
          ? `Replaced document ${meta.title}.`
          : `Uploaded document ${meta.title}.`,
        metadata: {
          membershipId: membership.id,
          documentType: meta.documentType,
          title: meta.title,
          fileName: row.fileName,
          superseded: Boolean(existingTarget),
        },
      });
      if (requiresApproval) {
        await notifyDocumentUploaded(row, {
          membershipId: membership.id,
          name: actorDisplayName(req.user!),
        });
      }
      emitProfileUpdated({
        organizationId: req.organizationId!,
        membershipId: membership.id,
        kind: "document",
      });
      res.status(existingTarget ? 200 : 201).json({
        success: true,
        message: existingTarget ? "Document replaced." : "Document uploaded.",
        data: serializeEmployeeDocument(row),
      });
    } catch (err) {
      if (handleDocumentWriteError(res, err)) {
        return;
      }
      throw err;
    }
  },
);

router.get(
  "/:documentId/download",
  requireAuth,
  requirePermission("documents.read"),
  async (req: AuthedRequest, res) => {
    const membership = await ensureDocumentAccess(req, res, "documents.read", "documents.read");
    if (!membership) {
      return;
    }
    const row = await prisma.employeeDocument.findFirst({
      where: {
        id: paramId(req.params.documentId),
        organizationId: req.organizationId,
        membershipId: membership.id,
      },
    });
    if (!row) {
      res.status(404).json({ success: false, message: "Document not found." });
      return;
    }
    let buffer: Buffer;
    try {
      buffer = await readEmployeeDocumentFile({
        organizationId: req.organizationId!,
        membershipId: row.membershipId,
        storageKey: row.storageKey,
      });
    } catch (err: unknown) {
      if (isMissingStorageObject(err)) {
        res.status(404).json({ success: false, message: "Document file not found on storage." });
        return;
      }
      throw err;
    }
    await writeAuditLog(prisma, {
      organizationId: req.organizationId!,
      actorUserId: req.user!.id,
      actorName: actorDisplayName(req.user!),
      action: "EXPORT",
      entityType: "employee_document",
      entityId: row.id,
      feature: "employee_records",
      description: `Downloaded document ${row.title}.`,
      metadata: {
        membershipId: row.membershipId,
        title: row.title,
        documentType: row.documentType,
        fileName: row.fileName,
      },
    });
    const inline =
      String(req.query.inline || "") === "1" || String(req.query.preview || "") === "1";
    const safeTitle = row.title.replace(/[^\w\s.-]/g, "").trim() || "document";
    const ext = path.extname(row.fileName) || "";
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("Content-Type", employeeDocumentContentType(row));
    res.setHeader(
      "Content-Disposition",
      `${inline ? "inline" : "attachment"}; filename="${safeTitle.replace(/"/g, "")}${ext}"`,
    );
    res.send(buffer);
  },
);

router.post(
  "/:documentId/decision",
  requireAuth,
  requirePermission("documents.verify"),
  async (req: AuthedRequest, res) => {
    const membership = await ensureDocumentAccess(req, res, "documents.verify", "documents.verify");
    if (!membership) {
      return;
    }
    // Block requester from approving or rejecting their own document when policy prohibits self-decision
    if (
      !(await canSelfDecideRequest(prisma, req, {
        membershipId: membership.id,
        userId: membership.userId,
      }))
    ) {
      res.status(403).json({
        success: false,
        message: "You cannot approve or reject your own document.",
      });
      return;
    }
    const decision = req.body?.decision;
    if (decision !== "approved" && decision !== "rejected") {
      res.status(400).json({
        success: false,
        message: "Decision must be 'approved' or 'rejected'.",
      });
      return;
    }
    const row = await prisma.employeeDocument.findFirst({
      where: {
        id: paramId(req.params.documentId),
        organizationId: req.organizationId,
        membershipId: membership.id,
      },
    });
    if (!row) {
      res.status(404).json({ success: false, message: "Document not found." });
      return;
    }
    if (row.verificationStatus !== "pending") {
      res.status(400).json({
        success: false,
        message: "Only pending documents can be reviewed.",
      });
      return;
    }
    const rejected = decision === "rejected";
    const reason = typeof req.body?.reason === "string" ? req.body.reason.trim() : null;
    if (rejected) {
      const outcome = await revertOrDeleteRejectedDocument({
        organizationId: req.organizationId!,
        membershipId: membership.id,
        actorUserId: req.user!.id,
        actorName: actorDisplayName(req.user!),
        document: row,
      });
      if (row.documentType === IDENTITY_FILE_TYPE) {
        if (outcome.reverted && prisma.employeeIdentityDocument?.updateMany) {
          await prisma.employeeIdentityDocument.updateMany({
            where: { documentId: row.id, organizationId: req.organizationId! },
            data: { verificationStatus: outcome.document.verificationStatus },
          });
        }
        await syncProfileIdentity(membership.id);
        await refreshIdentityProfileComplete(membership.id);
      } else if (
        (row.documentType === "bank_statutory" || row.documentType === "tax_form") &&
        prisma.employeeProfile?.findUnique &&
        prisma.employeeProfile?.updateMany
      ) {
        const existingProfile = await prisma.employeeProfile.findUnique({
          where: { membershipId: membership.id },
          select: {
            bankAccountNumber: true,
            bankAccountHolderName: true,
            bankName: true,
            bankCode: true,
          },
        });
        if (
          existingProfile &&
          (existingProfile.bankAccountNumber ||
            existingProfile.bankAccountHolderName ||
            existingProfile.bankName ||
            existingProfile.bankCode)
        ) {
          await prisma.employeeProfile.updateMany({
            where: { membershipId: membership.id },
            data: { bankVerificationStatus: "unverified" },
          });
        }
      }
      await writeAuditLog(prisma, {
        organizationId: req.organizationId!,
        actorUserId: req.user!.id,
        actorName: actorDisplayName(req.user!),
        action: "UPDATE",
        entityType: "employee_document",
        entityId: row.id,
        feature: "employee_records",
        description: `Rejected document ${row.title}.${reason ? ` Reason: ${reason}` : ""}`,
        metadata: {
          membershipId: membership.id,
          title: row.title,
          documentType: row.documentType,
          decision,
          reason,
        },
      });
      await recordProfileDocumentDecision({
        organizationId: req.organizationId!,
        membershipId: membership.id,
        documentId: row.id,
        documentType: row.documentType,
        title: row.title,
        fileName: row.fileName,
        submittedAt: row.createdAt ? row.createdAt.toISOString() : null,
        decision: "rejected",
        reason,
        actorUserId: req.user!.id,
        actorName: actorDisplayName(req.user!),
      });
      await notifyDocumentDecision(
        row,
        decision,
        { membershipId: req.membershipId ?? null, name: actorDisplayName(req.user!) },
        reason,
      );
      emitProfileUpdated({
        organizationId: req.organizationId!,
        membershipId: membership.id,
        kind: "document",
      });
      res.json({
        success: true,
        message: "Document rejected.",
        data: serializeEmployeeDocument(
          outcome.document ?? {
            ...row,
            verificationStatus: "rejected",
            rejectionReason: reason,
            uploadedBy: null,
          },
        ),
      });
      return;
    }

    const updated = await prisma.employeeDocument.update({
      where: { id: row.id },
      data: {
        verificationStatus: "verified",
        rejectionReason: null,
      },
      include: {
        uploadedBy: { select: { id: true, firstName: true, lastName: true, email: true } },
      },
    });
    await resolveDocumentBackupOnApprove({
      organizationId: req.organizationId!,
      membershipId: membership.id,
      documentId: updated.id,
      currentStorageKey: updated.storageKey,
      actorUserId: req.user!.id,
      actorName: actorDisplayName(req.user!),
    });
    void reindexRequestSource(req.organizationId!, "document", updated.id);
    if (updated.documentType === IDENTITY_FILE_TYPE) {
      if (prisma.employeeIdentityDocument?.updateMany) {
        await prisma.employeeIdentityDocument.updateMany({
          where: { documentId: updated.id, organizationId: req.organizationId! },
          data: { verificationStatus: updated.verificationStatus },
        });
      }
      await syncProfileIdentity(membership.id);
      await refreshIdentityProfileComplete(membership.id);
    } else if (
      (updated.documentType === "bank_statutory" || updated.documentType === "tax_form") &&
      prisma.employeeProfile?.findUnique &&
      prisma.employeeProfile?.updateMany
    ) {
      const existingProfile = await prisma.employeeProfile.findUnique({
        where: { membershipId: membership.id },
        select: {
          bankAccountNumber: true,
          bankAccountHolderName: true,
          bankName: true,
          bankCode: true,
        },
      });
      if (
        existingProfile &&
        (existingProfile.bankAccountNumber ||
          existingProfile.bankAccountHolderName ||
          existingProfile.bankName ||
          existingProfile.bankCode)
      ) {
        await prisma.employeeProfile.updateMany({
          where: { membershipId: membership.id },
          data: { bankVerificationStatus: "verified" },
        });
      }
    }
    await writeAuditLog(prisma, {
      organizationId: req.organizationId!,
      actorUserId: req.user!.id,
      actorName: actorDisplayName(req.user!),
      action: "UPDATE",
      entityType: "employee_document",
      entityId: row.id,
      feature: "employee_records",
      description: `Approved document ${row.title}.`,
      metadata: {
        membershipId: membership.id,
        title: row.title,
        documentType: row.documentType,
        decision,
        reason,
      },
    });
    await notifyDocumentDecision(
      updated,
      decision,
      { membershipId: req.membershipId ?? null, name: actorDisplayName(req.user!) },
      reason,
    );
    await recordProfileDocumentDecision({
      organizationId: req.organizationId!,
      membershipId: membership.id,
      documentId: updated.id,
      documentType: updated.documentType,
      title: updated.title,
      decision: "approved",
      reason: null,
      actorUserId: req.user!.id,
      actorName: actorDisplayName(req.user!),
    });
    emitProfileUpdated({
      organizationId: req.organizationId!,
      membershipId: membership.id,
      kind: "document",
    });
    res.json({
      success: true,
      message: "Document approved.",
      data: serializeEmployeeDocument(updated),
    });
  },
);

router.post(
  "/:documentId/replace",
  requireAuth,
  requirePermission("documents.upload"),
  parseDocumentUpload,
  async (req: DocumentUploadRequest & AuthedRequest, res) => {
    const membership = await ensureDocumentAccess(req, res, "documents.upload", "documents.upload");
    if (!membership) {
      return;
    }
    const row = await prisma.employeeDocument.findFirst({
      where: {
        id: paramId(req.params.documentId),
        organizationId: req.organizationId,
        membershipId: membership.id,
      },
    });
    if (!row) {
      res.status(404).json({ success: false, message: "Document not found." });
      return;
    }
    const canManageAll = (req.permissions || []).includes("people.edit");
    if (!canManageAll && row.uploadedByUserId !== req.user!.id) {
      res.status(403).json({
        success: false,
        message: "You can only edit documents you uploaded.",
      });
      return;
    }
    const upload = req.documentUpload;
    if (!upload) {
      res.status(400).json({ success: false, message: "Choose a document file." });
      return;
    }
    const meta = normalizeDocumentMeta({
      documentType: upload.documentType || row.documentType,
      title: upload.title || row.title,
    });
    if (!meta.ok) {
      res.status(400).json({ success: false, message: meta.message });
      return;
    }
    const needsExpiry = documentTypeHasExpiry(meta.documentType);
    if (needsExpiry && !upload.expiresOn) {
      res
        .status(400)
        .json({ success: false, message: "Expiry date is required for this document type." });
      return;
    }
    if (upload.expiresOn && !/^\d{4}-\d{2}-\d{2}$/.test(upload.expiresOn)) {
      res.status(400).json({ success: false, message: "Enter a valid expiry date." });
      return;
    }
    const expiresOn =
      needsExpiry && upload.expiresOn ? new Date(`${upload.expiresOn}T00:00:00.000Z`) : null;
    const { requiresApproval, verificationStatus } = await resolveUploadVerificationStatus(
      req,
      membership,
      upload.verificationStatus || row.verificationStatus,
    );

    try {
      const preserveOldFile = requiresApproval
        ? await saveCommittedDocumentBackupIfNeeded({
            organizationId: req.organizationId!,
            actorUserId: req.user!.id,
            actorName: actorDisplayName(req.user!),
            document: row,
          })
        : false;
      const updated = await replaceEmployeeDocumentFile({
        organizationId: req.organizationId!,
        membershipId: membership.id,
        documentId: row.id,
        documentType: meta.documentType,
        title: meta.title,
        fileName: upload.fileName,
        mimeType: upload.mime,
        buffer: upload.buffer,
        expiresOn,
        verificationStatus,
        preserveOldFile,
      });

      await writeAuditLog(prisma, {
        organizationId: req.organizationId!,
        actorUserId: req.user!.id,
        actorName: actorDisplayName(req.user!),
        action: "UPDATE",
        entityType: "employee_document",
        entityId: row.id,
        feature: "employee_records",
        description: `Replaced file for document ${meta.title}.`,
        metadata: {
          membershipId: membership.id,
          documentType: meta.documentType,
          title: meta.title,
          fileName: updated.fileName,
        },
      });

      if (requiresApproval) {
        await notifyDocumentUploaded(updated, {
          membershipId: membership.id,
          name: actorDisplayName(req.user!),
        });
      }

      emitProfileUpdated({
        organizationId: req.organizationId!,
        membershipId: membership.id,
        kind: "document",
      });
      res.json({
        success: true,
        message: "Document replaced.",
        data: serializeEmployeeDocument(updated),
      });
    } catch (err) {
      if (handleDocumentWriteError(res, err)) {
        return;
      }
      throw err;
    }
  },
);

router.patch(
  "/:documentId",
  requireAuth,
  requirePermission("documents.upload"),
  async (req: AuthedRequest, res) => {
    const membership = await ensureDocumentAccess(req, res, "documents.upload", "documents.upload");
    if (!membership) {
      return;
    }
    const row = await prisma.employeeDocument.findFirst({
      where: {
        id: paramId(req.params.documentId),
        organizationId: req.organizationId,
        membershipId: membership.id,
      },
      include: {
        uploadedBy: { select: { id: true, firstName: true, lastName: true, email: true } },
      },
    });
    if (!row) {
      res.status(404).json({ success: false, message: "Document not found." });
      return;
    }
    const canManageAll = (req.permissions || []).includes("people.edit");
    if (!canManageAll && row.uploadedByUserId !== req.user!.id) {
      res.status(403).json({
        success: false,
        message: "You can only edit documents you uploaded.",
      });
      return;
    }

    const hasTitle = req.body?.title !== undefined;
    const hasDocType = req.body?.documentType !== undefined;
    const hasExpiry = req.body?.expiresOn !== undefined;

    if (!hasTitle && !hasDocType && !hasExpiry) {
      res.json({
        success: true,
        message: "Document updated.",
        data: serializeEmployeeDocument(row),
      });
      return;
    }

    let newTitle: string | undefined;
    if (hasTitle) {
      if (typeof req.body.title !== "string") {
        res
          .status(400)
          .json({ success: false, message: "Document name must be at least 2 characters." });
        return;
      }
      const trimmed = req.body.title.trim();
      if (trimmed.length < 2) {
        res
          .status(400)
          .json({ success: false, message: "Document name must be at least 2 characters." });
        return;
      }
      if (trimmed.length > 191) {
        res.status(400).json({ success: false, message: "Document name is too long." });
        return;
      }
      newTitle = trimmed;
    }

    let newDocType: string | undefined;
    if (hasDocType) {
      if (typeof req.body.documentType !== "string") {
        res.status(400).json({ success: false, message: "Select a valid document type." });
        return;
      }
      const trimmed = req.body.documentType.trim();
      if (!documentTypeKeys.has(trimmed)) {
        res.status(400).json({ success: false, message: "Select a valid document type." });
        return;
      }
      newDocType = trimmed;
    }

    const effectiveDocType = newDocType ?? row.documentType;
    const needsExpiry = documentTypeHasExpiry(effectiveDocType);

    let newExpiresOn: Date | null | undefined;
    if (hasExpiry) {
      const raw = req.body.expiresOn;
      if (raw === null || raw === "") {
        if (needsExpiry) {
          res.status(400).json({
            success: false,
            message: "Expiry date is required for this document type.",
          });
          return;
        }
        newExpiresOn = null;
      } else if (typeof raw === "string" && /^\d{4}-\d{2}-\d{2}$/.test(raw.trim())) {
        const parsed = new Date(`${raw.trim()}T00:00:00.000Z`);
        if (Number.isNaN(parsed.getTime())) {
          res.status(400).json({ success: false, message: "Enter a valid expiry date." });
          return;
        }
        newExpiresOn = parsed;
      } else {
        res.status(400).json({ success: false, message: "Enter a valid expiry date." });
        return;
      }
    } else if (hasDocType) {
      if (needsExpiry && !row.expiresOn) {
        res.status(400).json({
          success: false,
          message: "Expiry date is required for this document type.",
        });
        return;
      }
      if (!needsExpiry && row.expiresOn) {
        newExpiresOn = null;
      }
    }

    const isOwner = membership.userId === req.user!.id;
    const selfEdit = !canManageAll || isOwner;
    const reentersReview =
      selfEdit && (row.verificationStatus === "verified" || row.verificationStatus === "rejected");

    const data: {
      title?: string;
      documentType?: string;
      expiresOn?: Date | null;
      verificationStatus?: string;
      rejectionReason?: string | null;
    } = {};
    if (newTitle !== undefined) data.title = newTitle;
    if (newDocType !== undefined) data.documentType = newDocType;
    if (newExpiresOn !== undefined) data.expiresOn = newExpiresOn;
    if (reentersReview) {
      data.verificationStatus = "pending";
      data.rejectionReason = null;
    }

    const updated = await prisma.employeeDocument.update({
      where: { id: row.id },
      data,
      include: {
        uploadedBy: { select: { id: true, firstName: true, lastName: true, email: true } },
      },
    });
    void reindexRequestSource(req.organizationId!, "document", updated.id);

    await writeAuditLog(prisma, {
      organizationId: req.organizationId!,
      actorUserId: req.user!.id,
      actorName: actorDisplayName(req.user!),
      action: "UPDATE",
      entityType: "employee_document",
      entityId: row.id,
      feature: "employee_records",
      description: `Updated document ${updated.title}.`,
      metadata: {
        membershipId: row.membershipId,
        title: updated.title,
        documentType: updated.documentType,
        fileName: updated.fileName,
        verificationStatus: updated.verificationStatus,
      },
    });

    if (reentersReview) {
      await notifyDocumentUploaded(updated, {
        membershipId: membership.id,
        name: actorDisplayName(req.user!),
      });
    }

    res.json({
      success: true,
      message: "Document updated.",
      data: serializeEmployeeDocument(updated),
    });
  },
);

router.delete(
  "/:documentId",
  requireAuth,
  requirePermission("documents.delete"),
  async (req: AuthedRequest, res) => {
    const membership = await ensureDocumentAccess(req, res, "documents.delete", "documents.delete");
    if (!membership) {
      return;
    }
    const row = await prisma.employeeDocument.findFirst({
      where: {
        id: paramId(req.params.documentId),
        organizationId: req.organizationId,
        membershipId: membership.id,
      },
    });
    if (!row) {
      res.status(404).json({ success: false, message: "Document not found." });
      return;
    }
    const canManageAll = (req.permissions || []).includes("people.edit");
    if (!canManageAll && row.uploadedByUserId !== req.user!.id) {
      res.status(403).json({
        success: false,
        message: "You can only delete documents you uploaded.",
      });
      return;
    }
    await resolveDocumentBackupOnApprove({
      organizationId: req.organizationId!,
      membershipId: row.membershipId,
      documentId: row.id,
      currentStorageKey: row.storageKey,
      actorUserId: req.user!.id,
      actorName: actorDisplayName(req.user!),
    });
    await deleteEmployeeDocumentFile({
      organizationId: req.organizationId!,
      membershipId: row.membershipId,
      storageKey: row.storageKey,
    });
    await prisma.employeeDocument.delete({ where: { id: row.id } });
    void reindexRequestSource(req.organizationId!, "document", row.id);
    await writeAuditLog(prisma, {
      organizationId: req.organizationId!,
      actorUserId: req.user!.id,
      actorName: actorDisplayName(req.user!),
      action: "DELETE",
      entityType: "employee_document",
      entityId: row.id,
      feature: "employee_records",
      description: `Deleted document ${row.title}.`,
      metadata: {
        membershipId: row.membershipId,
        title: row.title,
        documentType: row.documentType,
        fileName: row.fileName,
      },
    });
    emitProfileUpdated({
      organizationId: req.organizationId!,
      membershipId: membership.id,
      kind: "document",
    });
    res.json({ success: true, message: "Document deleted." });
  },
);

export default router;
