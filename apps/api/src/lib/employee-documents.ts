import { randomUUID } from "node:crypto";
import { env } from "../config/env.js";
import { verifyDocumentMime } from "./document-mime.js";
import { logger } from "./logger.js";
import { getBlobStorage } from "./storage/create-blob-storage.js";
import { employeeDocumentObjectKey } from "./storage/document-keys.js";
import { prisma } from "./prisma.js";

const DOC_TYPES: Record<string, string> = {
  "application/pdf": "pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "image/jpeg": "jpg",
  "image/png": "png",
};

export const allowedDocumentMime = (mime: string) => Object.hasOwn(DOC_TYPES, mime.toLowerCase());

export const maxDocumentBytes = () => env.employeeDocumentMaxBytes;

export const documentSizeLimitMessage = () => {
  const mb = Math.round((maxDocumentBytes() / (1024 * 1024)) * 10) / 10;
  return `Document must be under ${mb} MB.`;
};

export const EMPLOYEE_DOCUMENT_TYPES = [
  { key: "offer_letter", label: "Offer letter", category: "Employment" },
  { key: "employment_contract", label: "Employment contract", category: "Employment" },
  { key: "id_proof", label: "ID proof", category: "Identity" },
  { key: "address_proof", label: "Address proof", category: "Identity" },
  { key: "resume", label: "Resume / CV", category: "Career" },
  { key: "education_certificate", label: "Education certificate", category: "Education" },
  { key: "experience_letter", label: "Experience letter", category: "Career" },
  { key: "salary_slip", label: "Salary slip", category: "Payroll" },
  { key: "tax_form", label: "Tax form", category: "Statutory" },
  { key: "bank_details", label: "Bank details", category: "Banking" },
  { key: "other", label: "Other", category: "Other" },
] as const;

export type EmployeeDocumentTypeKey = (typeof EMPLOYEE_DOCUMENT_TYPES)[number]["key"];

const documentTypeKeys = new Set<string>(EMPLOYEE_DOCUMENT_TYPES.map((row) => row.key));

export const documentTypeLabel = (key: string) =>
  EMPLOYEE_DOCUMENT_TYPES.find((row) => row.key === key)?.label ?? key.replace(/_/g, " ");

export const documentCategory = (key: string) =>
  EMPLOYEE_DOCUMENT_TYPES.find((row) => row.key === key)?.category ?? "Other";

export const DOCUMENT_VERIFICATION_STATUSES = ["unverified", "pending", "verified"] as const;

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

export const saveEmployeeDocument = async (input: {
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
}) => {
  const verified = verifyDocumentMime(input.buffer, input.mimeType);
  if (!verified.ok) {
    throw new Error(verified.message);
  }
  const mime = verified.mime;
  if (!allowedDocumentMime(mime)) {
    throw new Error("Document must be a PDF, DOCX, JPG, or PNG.");
  }
  if (input.buffer.length > maxDocumentBytes()) {
    throw new Error(documentSizeLimitMessage());
  }
  const ext = DOC_TYPES[mime]!;
  const storageKey = `${randomUUID()}.${ext}`;
  const objectKey = employeeDocumentObjectKey(input.organizationId, input.membershipId, storageKey);
  const storage = getBlobStorage();
  await storage.putObject(objectKey, input.buffer, mime);
  try {
    return await prisma.employeeDocument.create({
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
      },
      include: {
        uploadedBy: { select: { id: true, firstName: true, lastName: true, email: true } },
      },
    });
  } catch (error) {
    try {
      await storage.deleteObject(objectKey);
    } catch (cleanupError) {
      logger.warn(
        {
          objectKey,
          err: cleanupError instanceof Error ? cleanupError.message : cleanupError,
        },
        "Failed to delete orphaned employee document blob after DB write failure",
      );
    }
    throw error;
  }
};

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
  uploadedBy: row.uploadedBy
    ? {
        id: row.uploadedBy.id,
        name: [row.uploadedBy.firstName, row.uploadedBy.lastName].filter(Boolean).join(" "),
        email: row.uploadedBy.email,
      }
    : null,
});
