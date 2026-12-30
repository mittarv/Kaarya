import { randomUUID } from "node:crypto";
import { badRequest, HttpError, notFound } from "./errors.js";
import {
  addedBefore,
  employmentScope,
  fromEntityName,
  loadEarlierEmployment,
} from "./employment-history.js";
import { getBlobStorage, openStoredUpload } from "./storage/create-blob-storage.js";
import { employeeDocumentObjectKey } from "./storage/document-keys.js";
import { prisma, type Prisma } from "./prisma.js";
import { reindexRequestSource, withRequestIndex } from "../modules/employees/request-index.js";

const DOC_TYPES: Record<string, string> = {
  "application/pdf": "pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "image/jpeg": "jpg",
  "image/png": "png",
};

export const allowedDocumentMime = (mime: string) => Object.hasOwn(DOC_TYPES, mime.toLowerCase());

export const employeeDocumentContentType = (row: { mimeType: string; storageKey: string }) => {
  const mime = row.mimeType.trim().toLowerCase();
  if (allowedDocumentMime(mime)) return mime;
  // Older rows can have a generic MIME type. The stored file extension is assigned by the uploader.
  const extension = row.storageKey.split(".").at(-1)?.toLowerCase();
  const known = Object.entries(DOC_TYPES).find(([, ext]) => ext === extension);
  return known?.[0] ?? "application/octet-stream";
};

export const minDocumentBytes = 1024;
export const maxDocumentBytes = 10 * 1024 * 1024;
export const documentSizeRangeLabel = "1 KB – 10 MB";

export const EMPLOYEE_DOCUMENT_TYPES = [
  { key: "offer_letter", label: "Offer letter", category: "Employment", hasExpiry: false },
  {
    key: "employment_contract",
    label: "Employment contract",
    category: "Employment",
    hasExpiry: true,
  },
  { key: "id_proof", label: "ID proof", category: "Identity", hasExpiry: true },
  { key: "address_proof", label: "Address proof", category: "Identity", hasExpiry: false },
  { key: "identity_document", label: "Identity document", category: "Identity", hasExpiry: true },
  { key: "bank_statutory", label: "Bank and social security", category: "Bank", hasExpiry: false },
  { key: "resume", label: "Resume / CV", category: "Career", hasExpiry: false },
  {
    key: "education_certificate",
    label: "Education certificate",
    category: "Education",
    hasExpiry: false,
  },
  { key: "experience_letter", label: "Experience letter", category: "Career", hasExpiry: false },
  { key: "salary_slip", label: "Salary slip", category: "Payroll", hasExpiry: false },
  { key: "tax_form", label: "Tax form", category: "Statutory", hasExpiry: false },
  { key: "other", label: "Other", category: "Other", hasExpiry: false },
] as const;

export type EmployeeDocumentTypeKey = (typeof EMPLOYEE_DOCUMENT_TYPES)[number]["key"];

export const documentTypeKeys = new Set<string>(EMPLOYEE_DOCUMENT_TYPES.map((row) => row.key));

export const isDocumentTypeKey = (key: string): key is EmployeeDocumentTypeKey =>
  documentTypeKeys.has(key);

export const documentTypeLabel = (key: string) =>
  EMPLOYEE_DOCUMENT_TYPES.find((row) => row.key === key)?.label ?? key.replace(/_/g, " ");

export const documentCategory = (key: string) =>
  EMPLOYEE_DOCUMENT_TYPES.find((row) => row.key === key)?.category ?? "Other";

export const documentTypeHasExpiry = (key: string) =>
  EMPLOYEE_DOCUMENT_TYPES.find((row) => row.key === key)?.hasExpiry === true;

export const DOCUMENT_VERIFICATION_STATUSES = [
  "unverified",
  "pending",
  "verified",
  "rejected",
  "withdrawn",
] as const;

export const normalizeVerificationStatus = (value?: string | null) => {
  const next = value?.trim().toLowerCase() || "unverified";
  return (DOCUMENT_VERIFICATION_STATUSES as readonly string[]).includes(next) ? next : "unverified";
};

export const normalizeDocumentMeta = (input: { documentType?: string; title?: string }) => {
  const documentType = input.documentType?.trim() || "other";
  if (!documentTypeKeys.has(documentType)) {
    return { ok: false as const, message: "Select a valid document type." };
  }
  const title = input.title?.trim() || "";
  if (title.length < 2) {
    return { ok: false as const, message: "Document name must be at least 2 characters." };
  }
  if (title.length > 191) {
    return { ok: false as const, message: "Document name is too long." };
  }
  return { ok: true as const, documentType, title };
};

export const REQUIRED_EMPLOYEE_DOCUMENT_TYPES = [] as const;

export const IDENTITY_FILE_TYPE = "identity_document";
export const BANK_STATUTORY_FILE_TYPE = "bank_statutory";

export const HIDDEN_FROM_OTHER_DOCUMENTS = new Set([
  "id_proof",
  "address_proof",
  "identity_document",
  "bank_statutory",
  "tax_form",
]);

export const isRequiredDocumentType = (type: string) =>
  (REQUIRED_EMPLOYEE_DOCUMENT_TYPES as readonly string[]).includes(type);

const assertValidDocumentUpload = (mimeType: string, buffer: Buffer) => {
  const mime = mimeType.toLowerCase();
  if (!allowedDocumentMime(mime)) {
    throw badRequest("Document must be a PDF, DOCX, JPG, or PNG.");
  }
  if (buffer.length < minDocumentBytes || buffer.length > maxDocumentBytes) {
    throw badRequest(`Document must be ${documentSizeRangeLabel}.`);
  }
  return mime;
};

/** Writes known domain HTTP errors; callers rethrow infrastructure failures to errorHandler. */
export const handleDocumentWriteError = (
  res: { status: (code: number) => { json: (body: unknown) => unknown } },
  error: unknown,
) => {
  if (error instanceof HttpError) {
    res.status(error.status).json({ success: false, message: error.message });
    return true;
  }
  return false;
};

export const saveEmployeeDocument = withRequestIndex(
  "document",
  async (input: {
    organizationId: string;
    membershipId: string;
    uploadedByUserId: string | null;
    documentType: string;
    title: string;
    fileName: string;
    mimeType: string;
    buffer: Buffer;
    expiresOn?: Date | null;
    verificationStatus?: string;
    rejectionReason?: string | null;
  }) => {
    const mime = assertValidDocumentUpload(input.mimeType, input.buffer);
    const ext = DOC_TYPES[mime]!;
    const storageKey = `${randomUUID()}.${ext}`;
    const objectKey = employeeDocumentObjectKey(
      input.organizationId,
      input.membershipId,
      storageKey,
    );
    await getBlobStorage().putObject(objectKey, input.buffer, mime);
    return prisma.employeeDocument.create({
      data: {
        organizationId: input.organizationId,
        membershipId: input.membershipId,
        documentType: input.documentType,
        title: input.title,
        fileName: input.fileName,
        mimeType: mime,
        fileSize: input.buffer.length,
        storageKey,
        uploadedByUserId: input.uploadedByUserId,
        expiresOn: input.expiresOn ?? null,
        verificationStatus: normalizeVerificationStatus(input.verificationStatus),
        rejectionReason: input.rejectionReason ?? null,
      },
      include: {
        uploadedBy: { select: { id: true, firstName: true, lastName: true, email: true } },
      },
    });
  },
);

export const replaceEmployeeDocumentFile = withRequestIndex(
  "document",
  async (input: {
    organizationId: string;
    membershipId: string;
    documentId: string;
    documentType?: string;
    title?: string;
    fileName: string;
    mimeType: string;
    buffer: Buffer;
    expiresOn?: Date | null;
    verificationStatus?: string;
    preserveOldFile?: boolean;
  }) => {
    const row = await prisma.employeeDocument.findFirst({
      where: {
        id: input.documentId,
        organizationId: input.organizationId,
        membershipId: input.membershipId,
      },
    });
    if (!row) {
      throw notFound("Document not found.");
    }
    const mime = assertValidDocumentUpload(input.mimeType, input.buffer);
    const ext = DOC_TYPES[mime]!;
    const newStorageKey = `${randomUUID()}.${ext}`;
    const newObjectKey = employeeDocumentObjectKey(
      input.organizationId,
      input.membershipId,
      newStorageKey,
    );
    await getBlobStorage().putObject(newObjectKey, input.buffer, mime);

    const oldStorageKey = row.storageKey;

    const updateData: {
      storageKey: string;
      fileName: string;
      mimeType: string;
      fileSize: number;
      title?: string;
      documentType?: string;
      expiresOn?: Date | null;
      verificationStatus?: string;
      rejectionReason?: string | null;
    } = {
      storageKey: newStorageKey,
      fileName: input.fileName,
      mimeType: mime,
      fileSize: input.buffer.length,
    };

    if (input.title) updateData.title = input.title;
    if (input.documentType) updateData.documentType = input.documentType;
    if (input.expiresOn !== undefined) updateData.expiresOn = input.expiresOn;
    if (input.verificationStatus !== undefined) {
      updateData.verificationStatus = normalizeVerificationStatus(input.verificationStatus);
      if (updateData.verificationStatus === "pending") {
        updateData.rejectionReason = null;
      }
    }

    let updated;
    try {
      updated = await prisma.employeeDocument.update({
        where: { id: row.id },
        data: updateData,
        include: {
          uploadedBy: { select: { id: true, firstName: true, lastName: true, email: true } },
        },
      });
    } catch (error) {
      try {
        await deleteEmployeeDocumentFile({
          organizationId: input.organizationId,
          membershipId: input.membershipId,
          storageKey: newStorageKey,
        });
      } catch {
        // Best-effort cleanup of newly uploaded file if DB update fails
      }
      throw error;
    }

    if (!input.preserveOldFile) {
      // Not awaited: the new file and row are saved, so the person need not wait for this.
      void deleteEmployeeDocumentFile({
        organizationId: input.organizationId,
        membershipId: input.membershipId,
        storageKey: oldStorageKey,
      }).catch(() => undefined);
    }

    return updated;
  },
);

export const supersedeEmployeeDocument = withRequestIndex(
  "document",
  async (input: {
    existingDocumentId: string;
    organizationId: string;
    membershipId: string;
    uploadedByUserId: string | null;
    oldStorageKey: string;
    title: string;
    fileName: string;
    mimeType: string;
    buffer: Buffer;
    expiresOn?: Date | null;
    verificationStatus?: "pending" | "unverified" | "verified";
    preserveOldFile?: boolean;
  }) => {
    const mime = assertValidDocumentUpload(input.mimeType, input.buffer);
    const ext = DOC_TYPES[mime]!;
    const storageKey = `${randomUUID()}.${ext}`;
    const objectKey = employeeDocumentObjectKey(
      input.organizationId,
      input.membershipId,
      storageKey,
    );
    await getBlobStorage().putObject(objectKey, input.buffer, mime);
    const updated = await (async () => {
      try {
        return await prisma.employeeDocument.update({
          where: { id: input.existingDocumentId },
          data: {
            title: input.title,
            fileName: input.fileName,
            mimeType: mime,
            fileSize: input.buffer.length,
            storageKey,
            uploadedByUserId: input.uploadedByUserId,
            expiresOn: input.expiresOn ?? null,
            verificationStatus: input.verificationStatus ?? "pending",
            rejectionReason: null,
            createdAt: new Date(),
          },
          include: {
            uploadedBy: { select: { id: true, firstName: true, lastName: true, email: true } },
          },
        });
      } catch (error) {
        try {
          await deleteEmployeeDocumentFile({
            organizationId: input.organizationId,
            membershipId: input.membershipId,
            storageKey,
          });
        } catch {
          // Best-effort cleanup of the newly uploaded file after the row update failed.
        }
        throw error;
      }
    })();
    if (!input.preserveOldFile) {
      // Not awaited: the new file and row are saved, so the person need not wait for this.
      void deleteEmployeeDocumentFile({
        organizationId: input.organizationId,
        membershipId: input.membershipId,
        storageKey: input.oldStorageKey,
      }).catch(() => undefined);
    }
    return updated;
  },
);

export const openEmployeeDocumentFile = async (input: {
  organizationId: string;
  membershipId: string;
  storageKey: string;
}) =>
  openStoredUpload(
    employeeDocumentObjectKey(input.organizationId, input.membershipId, input.storageKey),
  );

export const deleteEmployeeDocumentFile = async (input: {
  organizationId: string;
  membershipId: string;
  storageKey: string;
}) =>
  getBlobStorage().deleteObject(
    employeeDocumentObjectKey(input.organizationId, input.membershipId, input.storageKey),
  );

export const serializeEmployeeDocument = (row: {
  id: string;
  documentType: string;
  title: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  createdAt: Date;
  expiresOn?: Date | null;
  verificationStatus?: string | null;
  rejectionReason?: string | null;
  uploadedBy: { id: string; firstName: string; lastName: string; email: string } | null;
}) => ({
  id: row.id,
  documentType: row.documentType,
  documentTypeLabel: documentTypeLabel(row.documentType),
  category: documentCategory(row.documentType),
  title: row.title,
  fileName: row.fileName,
  mimeType: row.mimeType,
  fileSize: row.fileSize,
  uploadedAt: row.createdAt.toISOString(),
  expiresOn: row.expiresOn ? row.expiresOn.toISOString().slice(0, 10) : null,
  verificationStatus: normalizeVerificationStatus(row.verificationStatus),
  rejectionReason: row.rejectionReason ?? null,
  uploadedBy: row.uploadedBy
    ? {
        id: row.uploadedBy.id,
        name: [row.uploadedBy.firstName, row.uploadedBy.lastName].filter(Boolean).join(" "),
        email: row.uploadedBy.email,
      }
    : null,
});

const personLabel = (person: { firstName: string; lastName: string; email: string }) =>
  [person.firstName, person.lastName].filter(Boolean).join(" ") || person.email;

/** Pending My Profile upload, shaped for the Approvals queue. */
export const serializePendingVerification = (
  row: Parameters<typeof serializeEmployeeDocument>[0] & {
    membership: {
      userId: string;
      user: { firstName: string; lastName: string; email: string };
    };
  },
) => ({
  ...serializeEmployeeDocument(row),
  userId: row.membership.userId,
  employee: {
    userId: row.membership.userId,
    name: personLabel(row.membership.user),
    email: row.membership.user.email,
  },
});

/** Pending uploads for the Approvals queue. Null membership ids means the whole entity. */
export const pendingVerificationWhere = (input: {
  organizationId: string;
  membershipIds: string[] | null;
  viewerUserId?: string | null;
}) => ({
  organizationId: input.organizationId,
  verificationStatus: "pending" as const,
  ...(input.membershipIds === null ? {} : { membershipId: { in: input.membershipIds } }),
  ...(input.viewerUserId ? { membership: { userId: { not: input.viewerUserId } } } : {}),
});

const QUICK_BANK_DOC_TYPES = new Set(["bank_statutory", "tax_form"]);
const QUICK_BANK_SLOT_TITLES = new Set(["aadhaar", "pan"]);

const matchesQuickBankSlotTitle = (candidate: string | null | undefined, slotTitle: string) => {
  const normCandidate = (candidate ?? "").trim().toLowerCase();
  const normSlot = slotTitle.trim().toLowerCase();
  if (!normCandidate || !normSlot) return false;
  return normCandidate === normSlot || normCandidate.startsWith(`${normSlot} `);
};

type DocumentOwner = { organizationId: string; membershipId: string };

const addedByInclude = {
  uploadedBy: { select: { id: true, firstName: true, lastName: true, email: true } },
} as const;

/** Files that prove who someone is, whichever section they were uploaded in. */
const ID_PROOF: Prisma.EmployeeDocumentWhereInput = {
  OR: [
    { documentType: { in: ["id_proof", IDENTITY_FILE_TYPE] } },
    {
      documentType: { in: [...QUICK_BANK_DOC_TYPES] },
      OR: [...QUICK_BANK_SLOT_TITLES].flatMap((title) => [
        { title },
        { title: { startsWith: `${title} ` } },
      ]),
    },
  ],
};

/** An earlier entity's files: all of them for the person, only ID proofs for anyone else. */
const earlierFiles =
  (own: DocumentOwner, viewerMembershipId: string | null | undefined) =>
  (ids: DocumentOwner, before: Date | null): Prisma.EmployeeDocumentWhereInput => ({
    ...addedBefore(ids, before),
    ...(before && own.membershipId !== viewerMembershipId ? ID_PROOF : {}),
  });

/** One person's documents as listed to them and to HR, with those from an earlier entity. */
export const listPersonDocuments = async (
  own: DocumentOwner,
  viewerMembershipId: string | null | undefined,
) => {
  const earlier = await loadEarlierEmployment(prisma, own.organizationId, own.membershipId);
  const rows = await prisma.employeeDocument.findMany({
    where: {
      ...employmentScope(own, earlier, earlierFiles(own, viewerMembershipId)),
      verificationStatus: { not: "rejected" },
    },
    include: addedByInclude,
    orderBy: { createdAt: "desc" },
  });
  return rows.map((row) => ({
    ...serializeEmployeeDocument(row),
    fromEntity: fromEntityName(earlier, row.organizationId),
  }));
};

/** A document to open, from here or an earlier entity. Changing one needs the entity's own row. */
export const findPersonDocument = async (
  own: DocumentOwner,
  documentId: string,
  viewerMembershipId: string | null | undefined,
) =>
  prisma.employeeDocument.findFirst({
    where: {
      id: documentId,
      ...employmentScope(
        own,
        await loadEarlierEmployment(prisma, own.organizationId, own.membershipId),
        (ids, before) => ({
          ...earlierFiles(own, viewerMembershipId)(ids, before),
          // An earlier entity's rejected file is not listed, so it does not open either.
          ...(before ? { verificationStatus: { not: "rejected" } } : {}),
        }),
      ),
    },
  });

/**
 * Finds an existing document for a quick-upload bank/statutory slot (`Aadhaar` or `PAN`)
 * so re-uploading replaces that slot cleanly instead of creating duplicate rows.
 */
export const findMatchingQuickSlotDocument = async (input: {
  organizationId: string;
  membershipId: string;
  documentType: string;
  title: string;
}) => {
  if (!QUICK_BANK_DOC_TYPES.has(input.documentType)) return null;
  const normTitle = input.title.trim().toLowerCase();
  const matchedSlot = [...QUICK_BANK_SLOT_TITLES].find(
    (slot) => normTitle === slot || normTitle.startsWith(`${slot} `),
  );
  if (!matchedSlot) return null;
  const rows = await prisma.employeeDocument.findMany({
    where: {
      organizationId: input.organizationId,
      membershipId: input.membershipId,
      documentType: { in: [...QUICK_BANK_DOC_TYPES] },
    },
    orderBy: { createdAt: "desc" },
  });
  return rows.find((row) => matchesQuickBankSlotTitle(row.title, matchedSlot)) ?? null;
};

export const DOC_BACKUP_RESOURCE_TYPE = "employee_document_backup";
export const DOC_BACKUP_RESOLVED_RESOURCE_TYPE = "employee_document_backup_resolved";
export const PROFILE_DOC_DECISION_RESOURCE_TYPE = "profile_doc_decision";

export type EmployeeDocumentBackupSnapshot = {
  title: string;
  documentType: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  storageKey: string;
  uploadedByUserId: string | null;
  expiresOn: string | null;
  verificationStatus: string;
};

/** Maps a document type to the profile section tab where its approval notice appears. */
export const profileTabSectionForDocumentType = (
  documentType: string,
): "identity" | "bank" | null => {
  if (
    documentType === IDENTITY_FILE_TYPE ||
    documentType === "id_proof" ||
    documentType === "address_proof"
  ) {
    return "identity";
  }
  if (documentType === BANK_STATUTORY_FILE_TYPE || documentType === "tax_form") {
    return "bank";
  }
  return null;
};

export const getActiveDocumentBackup = async (
  organizationId: string,
  documentId: string,
): Promise<EmployeeDocumentBackupSnapshot | null> => {
  if (!prisma.auditLog?.findFirst) return null;
  const latest = await prisma.auditLog.findFirst({
    where: {
      organizationId,
      resourceId: documentId,
      resourceType: { in: [DOC_BACKUP_RESOURCE_TYPE, DOC_BACKUP_RESOLVED_RESOURCE_TYPE] },
    },
    orderBy: { id: "desc" },
    select: { resourceType: true, previousValues: true },
  });
  if (!latest || latest.resourceType !== DOC_BACKUP_RESOURCE_TYPE) return null;
  const prev = latest.previousValues as Partial<EmployeeDocumentBackupSnapshot> | null;
  if (!prev || typeof prev.storageKey !== "string" || typeof prev.fileName !== "string") {
    return null;
  }
  return {
    title: typeof prev.title === "string" ? prev.title : "Document",
    documentType: typeof prev.documentType === "string" ? prev.documentType : "other",
    fileName: prev.fileName,
    mimeType: typeof prev.mimeType === "string" ? prev.mimeType : "application/pdf",
    fileSize: typeof prev.fileSize === "number" ? prev.fileSize : 0,
    storageKey: prev.storageKey,
    uploadedByUserId: typeof prev.uploadedByUserId === "string" ? prev.uploadedByUserId : null,
    expiresOn: typeof prev.expiresOn === "string" ? prev.expiresOn : null,
    verificationStatus:
      typeof prev.verificationStatus === "string" ? prev.verificationStatus : "verified",
  };
};

/**
 * Preserves a committed (`verified` or `unverified`) document snapshot before it is overwritten
 * by a `pending` replacement upload so rejection can revert cleanly back to the prior file.
 */
export const saveCommittedDocumentBackupIfNeeded = async (input: {
  organizationId: string;
  actorUserId: string;
  actorName?: string | null;
  document: {
    id: string;
    title: string;
    documentType: string;
    fileName: string;
    mimeType: string;
    fileSize: number;
    storageKey: string;
    uploadedByUserId: string | null;
    expiresOn: Date | null;
    verificationStatus: string;
  };
}): Promise<boolean> => {
  const { document: doc } = input;
  if (doc.verificationStatus !== "verified" && doc.verificationStatus !== "unverified") {
    return false;
  }
  const existing = await getActiveDocumentBackup(input.organizationId, doc.id);
  if (!existing && prisma.auditLog?.create) {
    const snapshot: EmployeeDocumentBackupSnapshot = {
      title: doc.title,
      documentType: doc.documentType,
      fileName: doc.fileName,
      mimeType: doc.mimeType,
      fileSize: doc.fileSize,
      storageKey: doc.storageKey,
      uploadedByUserId: doc.uploadedByUserId,
      expiresOn: doc.expiresOn ? doc.expiresOn.toISOString() : null,
      verificationStatus: doc.verificationStatus,
    };
    await prisma.auditLog.create({
      data: {
        organizationId: input.organizationId,
        actorUserId: input.actorUserId,
        actorName: input.actorName || "System",
        action: "SNAPSHOT",
        module: "people",
        feature: "employee_records",
        resourceType: DOC_BACKUP_RESOURCE_TYPE,
        resourceId: doc.id,
        description: `Backed up prior committed version of ${doc.title}.`,
        changedFields: [],
        previousValues: snapshot as unknown as Record<string, string | number | null>,
        updatedValues: {},
      },
    });
  }
  return true;
};

/** Cleans up any preserved prior file backup once a pending replacement document is approved. */
export const resolveDocumentBackupOnApprove = async (input: {
  organizationId: string;
  membershipId: string;
  documentId: string;
  currentStorageKey: string;
  actorUserId: string;
  actorName?: string | null;
}) => {
  const backup = await getActiveDocumentBackup(input.organizationId, input.documentId);
  if (!backup) return;
  if (prisma.auditLog?.create) {
    await prisma.auditLog.create({
      data: {
        organizationId: input.organizationId,
        actorUserId: input.actorUserId,
        actorName: input.actorName || "System",
        action: "APPROVE",
        module: "people",
        feature: "employee_records",
        resourceType: DOC_BACKUP_RESOLVED_RESOURCE_TYPE,
        resourceId: input.documentId,
        description: `Resolved backup for approved document ${backup.title}.`,
        changedFields: [],
        previousValues: {},
        updatedValues: {},
      },
    });
  }
  if (backup.storageKey !== input.currentStorageKey) {
    await deleteEmployeeDocumentFile({
      organizationId: input.organizationId,
      membershipId: input.membershipId,
      storageKey: backup.storageKey,
    }).catch(() => undefined);
  }
};

/**
 * Reverts a rejected replacement document back to its prior committed version if one exists,
 * or removes a rejected brand-new upload completely so it disappears from profile and storage.
 */
export const revertOrDeleteRejectedDocument = async (input: {
  organizationId: string;
  membershipId: string;
  actorUserId: string;
  actorName?: string | null;
  document: {
    id: string;
    documentType: string;
    title: string;
    storageKey: string;
  };
}) => {
  const { document: row } = input;
  const backup = await getActiveDocumentBackup(input.organizationId, row.id);
  if (backup) {
    const restored = await prisma.employeeDocument.update({
      where: { id: row.id },
      data: {
        title: backup.title,
        documentType: backup.documentType,
        fileName: backup.fileName,
        mimeType: backup.mimeType,
        fileSize: backup.fileSize,
        storageKey: backup.storageKey,
        uploadedByUserId: backup.uploadedByUserId,
        expiresOn: backup.expiresOn ? new Date(backup.expiresOn) : null,
        verificationStatus: backup.verificationStatus,
        rejectionReason: null,
      },
      include: {
        uploadedBy: { select: { id: true, firstName: true, lastName: true, email: true } },
      },
    });
    if (prisma.auditLog?.create) {
      await prisma.auditLog.create({
        data: {
          organizationId: input.organizationId,
          actorUserId: input.actorUserId,
          actorName: input.actorName || "System",
          action: "REJECT",
          module: "people",
          feature: "employee_records",
          resourceType: DOC_BACKUP_RESOLVED_RESOURCE_TYPE,
          resourceId: row.id,
          description: `Reverted rejected replacement document ${row.title} to previous file.`,
          changedFields: [],
          previousValues: {},
          updatedValues: {},
        },
      });
    }
    if (row.storageKey !== backup.storageKey) {
      await deleteEmployeeDocumentFile({
        organizationId: input.organizationId,
        membershipId: input.membershipId,
        storageKey: row.storageKey,
      }).catch(() => undefined);
    }
    await reindexRequestSource(input.organizationId, "document", row.id);
    return { reverted: true as const, document: restored };
  }

  if (row.documentType === IDENTITY_FILE_TYPE && prisma.employeeIdentityDocument?.deleteMany) {
    await prisma.employeeIdentityDocument.deleteMany({
      where: { documentId: row.id, organizationId: input.organizationId },
    });
  }
  await prisma.employeeDocument.delete({ where: { id: row.id } });
  await deleteEmployeeDocumentFile({
    organizationId: input.organizationId,
    membershipId: input.membershipId,
    storageKey: row.storageKey,
  }).catch(() => undefined);
  await reindexRequestSource(input.organizationId, "document", row.id);
  return { reverted: false as const, document: null };
};

/**
 * Records a profile section decision notice for an uploaded document so the employee sees
 * `"Changes Approved"` or `"Changes Rejected"` once on My Profile, then clears on next view.
 */
export const recordProfileDocumentDecision = async (input: {
  organizationId: string;
  membershipId: string;
  documentId: string;
  documentType: string;
  title: string;
  fileName?: string | null;
  submittedAt?: string | null;
  decision: "approved" | "rejected";
  reason?: string | null;
  actorUserId: string;
  actorName?: string | null;
}) => {
  const tabSection = profileTabSectionForDocumentType(input.documentType);
  const resolvedSection = tabSection ?? (input.decision === "rejected" ? "other" : null);
  if (!resolvedSection || !prisma.auditLog?.create) return;
  await prisma.auditLog.create({
    data: {
      organizationId: input.organizationId,
      actorUserId: input.actorUserId,
      actorName: input.actorName || "System",
      action: input.decision === "approved" ? "APPROVE" : "REJECT",
      module: "people",
      feature: "employee_records",
      resourceType: PROFILE_DOC_DECISION_RESOURCE_TYPE,
      resourceId: `${input.membershipId}:${resolvedSection}:${input.documentId}`,
      description: `${input.decision === "approved" ? "Approved" : "Rejected"} ${input.title}.`,
      changedFields: [],
      previousValues: {},
      updatedValues: {},
      metadata: {
        membershipId: input.membershipId,
        tabSection: resolvedSection,
        documentId: input.documentId,
        documentType: input.documentType,
        title: input.title,
        ...(input.fileName ? { fileName: input.fileName } : {}),
        ...(input.submittedAt ? { submittedAt: input.submittedAt } : {}),
        decision: input.decision,
        reason: input.reason ?? null,
      },
    },
  });
};
