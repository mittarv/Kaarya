import { randomUUID } from "node:crypto";
import { badRequest, HttpError, notFound } from "./errors.js";
import { getBlobStorage } from "./storage/create-blob-storage.js";
import { employeeDocumentObjectKey } from "./storage/document-keys.js";
import { prisma } from "./prisma.js";
import { withRequestIndex } from "../modules/employees/request-index.js";

const DOC_TYPES: Record<string, string> = {
  "application/pdf": "pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "image/jpeg": "jpg",
  "image/png": "png",
};

export const allowedDocumentMime = (mime: string) => Object.hasOwn(DOC_TYPES, mime.toLowerCase());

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

    try {
      await deleteEmployeeDocumentFile({
        organizationId: input.organizationId,
        membershipId: input.membershipId,
        storageKey: oldStorageKey,
      });
    } catch {
      // Silently ignore if old file removal fails; new file and DB record are intact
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
    try {
      await deleteEmployeeDocumentFile({
        organizationId: input.organizationId,
        membershipId: input.membershipId,
        storageKey: input.oldStorageKey,
      });
    } catch {
      // Best-effort cleanup of replaced storage file
    }
    return updated;
  },
);

export const readEmployeeDocumentFile = async (input: {
  organizationId: string;
  membershipId: string;
  storageKey: string;
}) =>
  getBlobStorage().getObject(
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
