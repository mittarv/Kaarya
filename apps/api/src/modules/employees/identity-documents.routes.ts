import path from "node:path";
import { Router } from "express";
import { isMissingStorageObject, sendStoredFile } from "../../lib/storage/create-blob-storage.js";
import type { StoredFile } from "../../lib/storage/types.js";
import { actorDisplayName, writeAuditLog } from "../../lib/audit.js";
import { shouldAutoApproveSelfRequest } from "../../lib/approval-policy.js";
import { isEmployeeSelfProfileComplete } from "../../lib/profile-completion.js";
import {
  deleteEmployeeDocumentFile,
  handleDocumentWriteError,
  IDENTITY_FILE_TYPE,
  openEmployeeDocumentFile,
  employeeDocumentContentType,
  saveEmployeeDocument,
  serializeEmployeeDocument,
} from "../../lib/employee-documents.js";
import { maskValue } from "../../lib/field-sensitivity.js";
import {
  addedBefore,
  employmentScope,
  fromEntityName,
  loadEarlierEmployment,
} from "../../lib/employment-history.js";
import { prisma } from "../../lib/prisma.js";
import { ensureMemberAccessible } from "../../lib/employee-access.js";
import {
  parseDocumentUpload,
  type DocumentUploadRequest,
} from "../../middleware/parse-document-upload.js";
import {
  requireAnyPermission,
  requireAuth,
  requireOrgMember,
  type AuthedRequest,
} from "../../middleware/auth.js";
import { reindexRequestSource } from "./request-index.js";
import { emitProfileUpdated } from "../../lib/profile-events.js";
import { notifyDocumentUploaded } from "../notifications/events/documents.js";

const identityExpiryRule = (documentType: string): "none" | "required" | "optional" => {
  switch (documentType) {
    case "aadhaar":
    case "voter_id":
      return "none";
    case "driving_license":
    case "passport":
      return "required";
    default:
      return "optional";
  }
};

const IDENTITY_LABELS: Record<string, string> = {
  aadhaar: "Aadhaar",
  passport: "Passport",
  national_id: "National ID",
  driving_license: "Driving licence",
  voter_id: "Voter ID",
  other: "Other",
};

const paramId = (value: string | string[] | undefined) => String(value ?? "");

const dateOnly = (value: Date | null | undefined) =>
  value ? value.toISOString().slice(0, 10) : null;

export const syncProfileIdentity = async (
  membershipId: string,
  options?: { clearIfNone?: boolean },
) => {
  const latest = await prisma.employeeIdentityDocument.findFirst({
    where: {
      membershipId,
      verificationStatus: { in: ["verified", "unverified"] },
    },
    orderBy: { createdAt: "desc" },
  });
  if (!latest) {
    const existing = await prisma.employeeProfile.findUnique({
      where: { membershipId },
      select: { identityVerificationStatus: true },
    });
    const staleStatus = existing?.identityVerificationStatus;
    if (!options?.clearIfNone && staleStatus !== "pending" && staleStatus !== "rejected") {
      return;
    }
  }
  await prisma.employeeProfile.upsert({
    where: { membershipId },
    create: {
      membershipId,
      identityDocumentType: latest?.documentType ?? null,
      governmentId: latest?.documentNumber ?? null,
      identityIssuingCountry: latest?.issuingCountry ?? null,
      identityExpiresOn: latest?.expiresOn ?? null,
      identityVerificationStatus: latest?.verificationStatus ?? null,
    },
    update: {
      identityDocumentType: latest?.documentType ?? null,
      governmentId: latest?.documentNumber ?? null,
      identityIssuingCountry: latest?.issuingCountry ?? null,
      identityExpiresOn: latest?.expiresOn ?? null,
      identityVerificationStatus: latest?.verificationStatus ?? null,
    },
  });
};

export const refreshIdentityProfileComplete = async (membershipId: string) => {
  const membership = await prisma.membership.findUnique({
    where: { id: membershipId },
    select: { id: true, organizationId: true, userId: true, roleSlug: true },
  });
  if (!membership) return;
  const [profileRow, userRow, identityCount] = await Promise.all([
    prisma.employeeProfile.findUnique({ where: { membershipId } }),
    prisma.user.findUnique({ where: { id: membership.userId }, select: { phone: true } }),
    prisma.employeeIdentityDocument.count({
      where: employmentScope(
        { organizationId: membership.organizationId, membershipId },
        await loadEarlierEmployment(prisma, membership.organizationId, membershipId),
        addedBefore,
      ),
    }),
  ]);
  const profileComplete =
    membership.roleSlug === "org_admin" ||
    isEmployeeSelfProfileComplete({
      phone: userRow?.phone,
      dateOfBirth: profileRow?.dateOfBirth,
      gender: profileRow?.gender,
      addressLine1: profileRow?.addressLine1,
      city: profileRow?.city,
      country: profileRow?.country,
      emergencyContactName: profileRow?.emergencyContactName,
      emergencyContactPhone: profileRow?.emergencyContactPhone,
      taxIdentifier: profileRow?.taxIdentifier,
      identityDocumentType: profileRow?.identityDocumentType,
      governmentId: profileRow?.governmentId,
      identityDocumentCount: identityCount,
    });
  await prisma.membership.update({
    where: { id: membershipId },
    data: { profileComplete },
  });
};

const serializeIdentity = (
  row: {
    id: string;
    documentType: string;
    documentNumber: string | null;
    issuingCountry: string | null;
    expiresOn: Date | null;
    verificationStatus: string;
    createdAt: Date;
    document: {
      id: string;
      documentType: string;
      title: string;
      fileName: string;
      mimeType: string;
      fileSize: number;
      createdAt: Date;
      expiresOn: Date | null;
      verificationStatus: string | null;
      rejectionReason: string | null;
      uploadedBy: { id: string; firstName: string; lastName: string; email: string } | null;
    } | null;
  },
  canSeeFullNumber: boolean,
) => ({
  id: row.id,
  documentType: row.documentType,
  documentTypeLabel: IDENTITY_LABELS[row.documentType] ?? row.documentType,
  documentNumber: canSeeFullNumber ? row.documentNumber : maskValue(row.documentNumber, "last4"),
  issuingCountry: row.issuingCountry,
  expiresOn: dateOnly(row.expiresOn),
  verificationStatus: row.verificationStatus,
  createdAt: row.createdAt.toISOString(),
  file: row.document ? serializeEmployeeDocument(row.document) : null,
});

const loadTarget = async (req: AuthedRequest, res: import("express").Response) => {
  const userId = paramId(req.params.userId);
  if (userId && userId !== "undefined") {
    const membership = await prisma.membership.findFirst({
      where: { organizationId: req.organizationId, userId },
      select: {
        id: true,
        userId: true,
        roleSlug: true,
        departmentId: true,
        reportsToMembershipId: true,
      },
    });
    if (!membership) {
      res.status(404).json({ success: false, message: "Employee not found." });
      return null;
    }
    const permission = (req.permissions || []).includes("people.edit")
      ? "people.edit"
      : "people.read";
    const access = await ensureMemberAccessible(req, res, membership, permission);
    if (!access) return null;
    return membership;
  }

  if (!req.membershipId) {
    res.status(403).json({ success: false, message: "Employee profile not found." });
    return null;
  }
  const membership = await prisma.membership.findFirst({
    where: { id: req.membershipId, organizationId: req.organizationId },
    select: {
      id: true,
      userId: true,
      roleSlug: true,
      departmentId: true,
      reportsToMembershipId: true,
    },
  });
  if (!membership) {
    res.status(404).json({ success: false, message: "Employee profile not found." });
    return null;
  }
  return membership;
};

const canReadIdentityDocuments = (req: AuthedRequest, membership: { userId: string }) =>
  membership.userId === req.user!.id ||
  (req.permissions || []).some((permission) =>
    ["people.read", "people.edit", "documents.read", "profile.edit"].includes(permission),
  );

const router = Router({ mergeParams: true });

router.use(requireAuth, requireOrgMember);

router.get("/", async (req: AuthedRequest, res) => {
  const membership = await loadTarget(req, res);
  if (!membership) return;
  if (!canReadIdentityDocuments(req, membership)) {
    res.status(403).json({ success: false, message: "You cannot view identity documents." });
    return;
  }
  const canSeeFullNumber =
    membership.userId === req.user!.id || (req.permissions || []).includes("people.edit");
  res.setHeader?.("Cache-Control", "private, no-store");
  const own = { organizationId: req.organizationId!, membershipId: membership.id };
  const earlier = await loadEarlierEmployment(prisma, own.organizationId, own.membershipId);
  const rows = await prisma.employeeIdentityDocument.findMany({
    where: {
      ...employmentScope(own, earlier, addedBefore),
      verificationStatus: { not: "rejected" },
    },
    include: {
      document: {
        include: {
          uploadedBy: { select: { id: true, firstName: true, lastName: true, email: true } },
        },
      },
    },
    orderBy: { createdAt: "desc" },
  });
  res.json({
    success: true,
    data: rows.map((row) => ({
      ...serializeIdentity(row, canSeeFullNumber),
      fromEntity: fromEntityName(earlier, row.organizationId),
    })),
  });
});

router.post(
  "/",
  requireAnyPermission("people.edit", "profile.edit"),
  parseDocumentUpload,
  async (req: DocumentUploadRequest & AuthedRequest, res) => {
    const membership = await loadTarget(req, res);
    if (!membership) return;
    const canEdit =
      membership.userId === req.user!.id
        ? (req.permissions || []).includes("profile.edit") ||
          (req.permissions || []).includes("people.edit")
        : (req.permissions || []).includes("people.edit");
    if (!canEdit) {
      res.status(403).json({ success: false, message: "You cannot add identity documents." });
      return;
    }
    const upload = req.documentUpload;
    if (!upload) {
      res.status(400).json({ success: false, message: "Choose a document file." });
      return;
    }
    const rawType = (upload.identityDocumentType || upload.documentType || "").trim();
    if (!rawType || rawType.length > 191) {
      res.status(400).json({ success: false, message: "Select an identity document type." });
      return;
    }
    const otherDocumentType = upload.otherDocumentType.trim();
    const documentType = rawType.toLowerCase() === "other" ? otherDocumentType || "other" : rawType;
    const rawDocumentNumber = upload.documentNumber.trim();
    if (rawDocumentNumber && rawDocumentNumber.length < 3) {
      res
        .status(400)
        .json({ success: false, message: "Document number must be at least 3 characters." });
      return;
    }
    const documentNumber = rawDocumentNumber || null;
    const issuingCountry = upload.issuingCountry.trim();
    if (!issuingCountry) {
      res.status(400).json({ success: false, message: "Select the issuing country." });
      return;
    }
    const expiryRule = identityExpiryRule(documentType);
    const expiresOnRaw = upload.expiresOn.trim();
    if (expiryRule === "required" && !/^\d{4}-\d{2}-\d{2}$/.test(expiresOnRaw)) {
      res
        .status(400)
        .json({ success: false, message: "Expiry date is required for this document." });
      return;
    }
    if (expiresOnRaw && !/^\d{4}-\d{2}-\d{2}$/.test(expiresOnRaw)) {
      res.status(400).json({ success: false, message: "Enter a valid expiry date." });
      return;
    }
    const expiresOn =
      expiryRule !== "none" && expiresOnRaw ? new Date(`${expiresOnRaw}T00:00:00.000Z`) : null;
    const label = IDENTITY_LABELS[documentType] ?? documentType;
    const verificationStatus = (await shouldAutoApproveSelfRequest(prisma, req, membership.id))
      ? "verified"
      : membership.userId === req.user!.id
        ? "pending"
        : "unverified";

    let file: Awaited<ReturnType<typeof saveEmployeeDocument>> | null = null;
    try {
      file = await saveEmployeeDocument({
        organizationId: req.organizationId!,
        membershipId: membership.id,
        uploadedByUserId: req.user!.id,
        documentType: IDENTITY_FILE_TYPE,
        title: label,
        fileName: upload.fileName,
        mimeType: upload.mime,
        buffer: upload.buffer,
        expiresOn,
        verificationStatus,
      });
      const created = await prisma.employeeIdentityDocument.create({
        data: {
          organizationId: req.organizationId!,
          membershipId: membership.id,
          documentType,
          documentNumber,
          issuingCountry,
          expiresOn,
          verificationStatus,
          documentId: file.id,
        },
        include: {
          document: {
            include: {
              uploadedBy: { select: { id: true, firstName: true, lastName: true, email: true } },
            },
          },
        },
      });
      if (verificationStatus !== "pending") {
        await syncProfileIdentity(membership.id);
      }
      await refreshIdentityProfileComplete(membership.id);
      emitProfileUpdated({
        organizationId: req.organizationId!,
        membershipId: membership.id,
        kind: "document",
      });
      await writeAuditLog(prisma, {
        organizationId: req.organizationId!,
        actorUserId: req.user!.id,
        actorName: actorDisplayName(req.user!),
        action: "CREATE",
        entityType: "employee_identity_document",
        entityId: created.id,
        feature: "employee_records",
        description: `Added identity document ${label}.`,
        metadata: { membershipId: membership.id, documentType },
      });
      emitProfileUpdated({
        organizationId: req.organizationId!,
        membershipId: membership.id,
        kind: "document",
      });
      if (membership.userId === req.user!.id) {
        void notifyDocumentUploaded(file, {
          membershipId: membership.id,
          name: actorDisplayName(req.user!),
        });
      }
      res.status(201).json({ success: true, data: serializeIdentity(created, true) });
    } catch (error) {
      if (file) {
        await deleteEmployeeDocumentFile({
          organizationId: req.organizationId!,
          membershipId: membership.id,
          storageKey: file.storageKey,
        }).catch(() => undefined);
        await prisma.employeeDocument.delete({ where: { id: file.id } }).catch(() => undefined);
        void reindexRequestSource(req.organizationId!, "document", file.id);
      }
      if (handleDocumentWriteError(res, error)) {
        return;
      }
      throw error;
    }
  },
);

router.get("/:identityId/download", async (req: AuthedRequest, res) => {
  const membership = await loadTarget(req, res);
  if (!membership) return;
  if (!canReadIdentityDocuments(req, membership)) {
    res.status(403).json({ success: false, message: "You cannot view identity documents." });
    return;
  }
  const own = { organizationId: req.organizationId!, membershipId: membership.id };
  const earlier = await loadEarlierEmployment(prisma, own.organizationId, own.membershipId);
  const row = await prisma.employeeIdentityDocument.findFirst({
    where: {
      id: paramId(req.params.identityId),
      ...employmentScope(own, earlier, addedBefore),
      verificationStatus: { not: "rejected" },
    },
    include: { document: true },
  });
  if (!row?.document) {
    res.status(404).json({ success: false, message: "Identity document not found." });
    return;
  }
  const { document } = row;
  let file: StoredFile;
  try {
    file = await openEmployeeDocumentFile({
      organizationId: row.organizationId,
      membershipId: row.membershipId,
      storageKey: document.storageKey,
    });
  } catch (err: unknown) {
    if (isMissingStorageObject(err)) {
      res.status(404).json({ success: false, message: "Document file not found on storage." });
      return;
    }
    throw err;
  }
  const inline = String(req.query.inline || "") === "1" || String(req.query.preview || "") === "1";
  const safeTitle = document.title.replace(/[^\w\s.-]/g, "").trim() || "document";
  const ext = path.extname(document.fileName) || "";
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("Content-Type", employeeDocumentContentType(document));
  res.setHeader(
    "Content-Disposition",
    `${inline ? "inline" : "attachment"}; filename="${safeTitle.replace(/"/g, "")}${ext}"`,
  );
  await sendStoredFile(res, file, async () => {
    if (membership.id !== req.membershipId) {
      await writeAuditLog(prisma, {
        organizationId: req.organizationId!,
        actorUserId: req.user!.id,
        actorName: actorDisplayName(req.user!),
        action: "EXPORT",
        entityType: "employee_identity_document",
        entityId: row.id,
        feature: "employee_records",
        description: `${inline ? "Previewed" : "Downloaded"} identity document ${document.title}.`,
        metadata: {
          membershipId: membership.id,
          documentType: row.documentType,
          fileName: document.fileName,
        },
      });
    }
  });
});

router.delete(
  "/:identityId",
  requireAnyPermission("people.edit", "profile.edit"),
  async (req: AuthedRequest, res) => {
    const membership = await loadTarget(req, res);
    if (!membership) return;
    const canEdit =
      membership.userId === req.user!.id
        ? (req.permissions || []).includes("profile.edit") ||
          (req.permissions || []).includes("people.edit")
        : (req.permissions || []).includes("people.edit");
    if (!canEdit) {
      res.status(403).json({ success: false, message: "You cannot remove identity documents." });
      return;
    }
    const row = await prisma.employeeIdentityDocument.findFirst({
      where: {
        id: paramId(req.params.identityId),
        organizationId: req.organizationId!,
        membershipId: membership.id,
      },
      include: { document: true },
    });
    if (!row) {
      res.status(404).json({ success: false, message: "Identity document not found." });
      return;
    }
    await prisma.employeeIdentityDocument.delete({ where: { id: row.id } });
    await writeAuditLog(prisma, {
      organizationId: req.organizationId!,
      actorUserId: req.user!.id,
      actorName: actorDisplayName(req.user!),
      action: "DELETE",
      entityType: "employee_identity_document",
      entityId: row.id,
      feature: "employee_records",
      description: `Removed identity document ${IDENTITY_LABELS[row.documentType] ?? row.documentType}.`,
      metadata: { membershipId: membership.id, documentType: row.documentType },
    });
    if (row.document) {
      await deleteEmployeeDocumentFile({
        organizationId: req.organizationId!,
        membershipId: membership.id,
        storageKey: row.document.storageKey,
      }).catch(() => undefined);
      await prisma.employeeDocument
        .delete({ where: { id: row.document.id } })
        .catch(() => undefined);
    }
    await syncProfileIdentity(membership.id, {
      clearIfNone: row.verificationStatus === "verified" || row.verificationStatus === "unverified",
    });
    await refreshIdentityProfileComplete(membership.id);
    emitProfileUpdated({
      organizationId: req.organizationId!,
      membershipId: membership.id,
      kind: "document",
    });
    res.json({ success: true });
  },
);

export default router;
