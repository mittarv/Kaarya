import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { prisma } from "./prisma.js";

const ROOT = path.resolve(process.cwd(), "uploads");

const DOC_TYPES: Record<string, string> = {
  "application/pdf": "pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "image/jpeg": "jpg",
  "image/png": "png",
};

export const allowedDocumentMime = (mime: string) => Object.hasOwn(DOC_TYPES, mime.toLowerCase());

export const maxDocumentBytes = 10 * 1024 * 1024;

export const EMPLOYEE_DOCUMENT_TYPES = [
  { key: "offer_letter", label: "Offer letter" },
  { key: "employment_contract", label: "Employment contract" },
  { key: "id_proof", label: "ID proof" },
  { key: "address_proof", label: "Address proof" },
  { key: "resume", label: "Resume / CV" },
  { key: "education_certificate", label: "Education certificate" },
  { key: "experience_letter", label: "Experience letter" },
  { key: "salary_slip", label: "Salary slip" },
  { key: "tax_form", label: "Tax form" },
  { key: "bank_details", label: "Bank details" },
  { key: "other", label: "Other" },
] as const;

export type EmployeeDocumentTypeKey = (typeof EMPLOYEE_DOCUMENT_TYPES)[number]["key"];

const documentTypeKeys = new Set<string>(EMPLOYEE_DOCUMENT_TYPES.map((row) => row.key));

export const documentTypeLabel = (key: string) =>
  EMPLOYEE_DOCUMENT_TYPES.find((row) => row.key === key)?.label ?? key.replace(/_/g, " ");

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

const documentDir = (organizationId: string, membershipId: string) =>
  path.join(ROOT, "orgs", organizationId, "employees", membershipId);

export const saveEmployeeDocument = async (input: {
  organizationId: string;
  membershipId: string;
  uploadedByUserId: string | null;
  documentType: string;
  title: string;
  fileName: string;
  mimeType: string;
  buffer: Buffer;
}) => {
  const mime = input.mimeType.toLowerCase();
  if (!allowedDocumentMime(mime)) {
    throw new Error("Document must be a PDF, DOCX, JPG, or PNG.");
  }
  if (input.buffer.length > maxDocumentBytes) {
    throw new Error("Document must be under 10 MB.");
  }
  const ext = DOC_TYPES[mime]!;
  const storageKey = `${randomUUID()}.${ext}`;
  const dir = documentDir(input.organizationId, input.membershipId);
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, storageKey), input.buffer);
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
    },
    include: {
      uploadedBy: { select: { id: true, firstName: true, lastName: true, email: true } },
    },
  });
};

export const readEmployeeDocumentFile = async (input: {
  organizationId: string;
  membershipId: string;
  storageKey: string;
}) => {
  const filePath = path.join(
    documentDir(input.organizationId, input.membershipId),
    input.storageKey,
  );
  return fs.readFile(filePath);
};

export const deleteEmployeeDocumentFile = async (input: {
  organizationId: string;
  membershipId: string;
  storageKey: string;
}) => {
  const filePath = path.join(
    documentDir(input.organizationId, input.membershipId),
    input.storageKey,
  );
  await fs.unlink(filePath).catch(() => undefined);
};

export const serializeEmployeeDocument = (row: {
  id: string;
  documentType: string;
  title: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  createdAt: Date;
  uploadedBy: { id: string; firstName: string; lastName: string; email: string } | null;
}) => ({
  id: row.id,
  documentType: row.documentType,
  documentTypeLabel: documentTypeLabel(row.documentType),
  title: row.title,
  fileName: row.fileName,
  mimeType: row.mimeType,
  fileSize: row.fileSize,
  uploadedAt: row.createdAt.toISOString(),
  uploadedBy: row.uploadedBy
    ? {
        id: row.uploadedBy.id,
        name: [row.uploadedBy.firstName, row.uploadedBy.lastName].filter(Boolean).join(" "),
        email: row.uploadedBy.email,
      }
    : null,
});
