import { Router } from "express";
import path from "node:path";
import { actorDisplayName, writeAuditLog } from "../../lib/audit.js";
import {
  deleteEmployeeDocumentFile,
  documentTypeHasExpiry,
  normalizeDocumentMeta,
  readEmployeeDocumentFile,
  saveEmployeeDocument,
  serializeEmployeeDocument,
} from "../../lib/employee-documents.js";
import { prisma } from "../../lib/prisma.js";
import { notifyOrgAdmins, notifyUser } from "../notifications/in-app.js";
import {
  parseDocumentUpload,
  type DocumentUploadRequest,
} from "../../middleware/parse-document-upload.js";
import { ensureMemberAccessible } from "../../lib/employee-access.js";
import {
  requireAuth,
  requireAnyPermission,
  requirePermission,
  type AuthedRequest,
} from "../../middleware/auth.js";

const router = Router({ mergeParams: true });

const paramId = (value: string | string[] | undefined) => String(value ?? "");

const loadMembership = async (organizationId: string, userId: string) =>
  prisma.membership.findFirst({
    where: { organizationId, userId },
    select: {
      id: true,
      userId: true,
      departmentId: true,
      reportsToMembershipId: true,
    },
  });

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
  requireAnyPermission("documents.read", "people.read"),
  async (req: AuthedRequest, res) => {
    const membership = await ensureDocumentAccess(req, res, "documents.read", "people.read");
    if (!membership) {
      return;
    }
    const rows = await prisma.employeeDocument.findMany({
      where: { organizationId: req.organizationId!, membershipId: membership.id },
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
  requireAnyPermission("documents.upload", "people.edit"),
  parseDocumentUpload,
  async (req: DocumentUploadRequest & AuthedRequest, res) => {
    const membership = await ensureDocumentAccess(req, res, "documents.upload", "people.edit");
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
    const selfUpload = !(req.permissions || []).includes("people.edit");
    try {
      const row = await saveEmployeeDocument({
        organizationId: req.organizationId!,
        membershipId: membership.id,
        uploadedByUserId: req.user!.id,
        documentType: meta.documentType,
        title: meta.title,
        fileName: upload.fileName,
        mimeType: upload.mime,
        buffer: upload.buffer,
        expiresOn,
        verificationStatus: selfUpload ? "pending" : upload.verificationStatus,
      });
      await writeAuditLog(prisma, {
        organizationId: req.organizationId!,
        actorUserId: req.user!.id,
        actorName: actorDisplayName(req.user!),
        action: "CREATE",
        entityType: "employee_document",
        entityId: row.id,
        feature: "employee_records",
        description: `Uploaded document ${meta.title}.`,
        metadata: {
          membershipId: membership.id,
          documentType: meta.documentType,
          title: meta.title,
          fileName: row.fileName,
        },
      });
      if (selfUpload) {
        const employeeName =
          `${req.user?.firstName ?? ""} ${req.user?.lastName ?? ""}`.trim() ||
          req.user?.email ||
          "An employee";
        const org = await prisma.organization.findUnique({
          where: { id: req.organizationId },
          select: { name: true },
        });
        await notifyOrgAdmins({
          organizationId: req.organizationId!,
          title: "Document waiting for approval",
          body: `${employeeName} uploaded ${meta.title}. It stays pending until an administrator reviews it.`,
          mail: {
            name: "profileChangePending",
            vars: {
              orgName: org?.name ?? "your entity",
              employeeName,
              section: "document",
            },
          },
        });
      }
      res.status(201).json({
        success: true,
        message: "Document uploaded.",
        data: serializeEmployeeDocument(row),
      });
    } catch (err) {
      res.status(400).json({
        success: false,
        message: err instanceof Error ? err.message : "Could not upload document.",
      });
    }
  },
);

router.get(
  "/:documentId/download",
  requireAuth,
  requireAnyPermission("documents.read", "people.read"),
  async (req: AuthedRequest, res) => {
    const membership = await ensureDocumentAccess(req, res, "documents.read", "people.read");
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
    const buffer = await readEmployeeDocumentFile({
      organizationId: req.organizationId!,
      membershipId: row.membershipId,
      storageKey: row.storageKey,
    });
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
    res.setHeader("Content-Type", row.mimeType);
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
  requirePermission("people.edit"),
  async (req: AuthedRequest, res) => {
    const membership = await ensureDocumentAccess(req, res, "people.edit", "people.edit");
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
    const rejected = req.body?.decision === "rejected";
    const updated = await prisma.employeeDocument.update({
      where: { id: row.id },
      data: { verificationStatus: rejected ? "rejected" : "verified" },
      include: {
        uploadedBy: { select: { id: true, firstName: true, lastName: true, email: true } },
      },
    });
    const owner = await prisma.user.findUnique({
      where: { id: membership.userId },
      select: { email: true, firstName: true },
    });
    const org = await prisma.organization.findUnique({
      where: { id: req.organizationId },
      select: { name: true },
    });
    if (owner) {
      await notifyUser({
        organizationId: req.organizationId!,
        userId: membership.userId,
        title: rejected ? "Document rejected" : "Document approved",
        body: `${row.title} was ${rejected ? "rejected" : "approved"}.`,
        email: owner.email,
        mail: {
          name: "profileChangeDecision",
          vars: {
            firstName: owner.firstName,
            orgName: org?.name ?? "your entity",
            section: "document",
            status: rejected ? "rejected" : "approved",
          },
        },
      });
    }
    res.json({
      success: true,
      message: rejected ? "Document rejected." : "Document approved.",
      data: serializeEmployeeDocument(updated),
    });
  },
);

router.delete(
  "/:documentId",
  requireAuth,
  requireAnyPermission("documents.delete", "people.edit"),
  async (req: AuthedRequest, res) => {
    const membership = await ensureDocumentAccess(req, res, "documents.delete", "people.edit");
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
    await deleteEmployeeDocumentFile({
      organizationId: req.organizationId!,
      membershipId: row.membershipId,
      storageKey: row.storageKey,
    });
    await prisma.employeeDocument.delete({ where: { id: row.id } });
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
    res.json({ success: true, message: "Document deleted." });
  },
);

export default router;
