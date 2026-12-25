import { ApiError, getToken } from "./api";
import { readRequestOrganizationId } from "./org-routes";

export type Form16DocumentType = "form16_part_a" | "form16_part_b" | "form16_combined";

/** Multipart POST with upload progress, which `fetch` cannot report. */
export const postWithProgress = <T>(
  path: string,
  body: FormData,
  onProgress: (fraction: number) => void,
) =>
  new Promise<T>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", path);
    const token = getToken();
    if (token) xhr.setRequestHeader("Authorization", `Bearer ${token}`);
    const organizationId = readRequestOrganizationId();
    if (organizationId) xhr.setRequestHeader("x-organization-id", organizationId);
    xhr.upload.addEventListener("progress", (event) => {
      if (event.lengthComputable) onProgress(event.loaded / event.total);
    });
    xhr.addEventListener("error", () =>
      reject(new ApiError("Something went wrong. Please try again.", 0, "network_error")),
    );
    xhr.addEventListener("load", () => {
      let parsed: { message?: string; code?: string; error?: { message?: string } } = {};
      try {
        parsed = JSON.parse(xhr.responseText || "{}");
      } catch {
        parsed = {};
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve(parsed as T);
        return;
      }
      reject(
        new ApiError(
          parsed.message || parsed.error?.message || "Upload failed.",
          xhr.status,
          parsed.code,
        ),
      );
    });
    xhr.send(body);
  });

/** The certificate is Form 16 up to FY 2025-26, and Form 130 from tax year 2026-27. */
export const form16Name = (financialYear: string) =>
  Number(financialYear.slice(0, 4)) >= 2026 ? "Form 130" : "Form 16";

export const FORM16_TYPES: Form16DocumentType[] = [
  "form16_part_a",
  "form16_part_b",
  "form16_combined",
];

export const FORM16_SHORT_LABEL: Record<Form16DocumentType, string> = {
  form16_part_a: "Part A",
  form16_part_b: "Part B",
  form16_combined: "Combined",
};

export type Form16SlotStatus = "published" | "draft" | "not_uploaded";

export type Form16Slot = {
  status: Form16SlotStatus;
  published: { id: string; version: number; publishedAt: string | null } | null;
  draft: { id: string; version: number; createdAt: string } | null;
};

export type Form16Row = {
  membershipId: string;
  name: string;
  employeeNumber: string | null;
  departmentId: string | null;
  department: string | null;
  hasPan: boolean;
  eligible: boolean;
  status: Form16SlotStatus;
  parts: Record<Form16DocumentType, Form16Slot>;
  publishedAt: string | null;
  request: { requestedAt: string; note: string | null } | null;
};

export type Form16Overview = {
  financialYears: Array<{ value: string; label: string }>;
  financialYear: string;
  documentTypes: Array<{ value: Form16DocumentType; label: string }>;
  summary: {
    eligible: number;
    uploaded: number;
    published: number;
    missing: number;
    requested: number;
    withoutPan: number;
  };
  departments: Array<{ id: string; name: string }>;
  rows: Form16Row[];
  formerDrafts: Array<{
    membershipId: string;
    name: string;
    employeeNumber: string | null;
    documentIds: string[];
  }>;
};

export type Form16DocumentStatus = "draft" | "published" | "superseded" | "withdrawn";

export type Form16Document = {
  /** The earlier entity that issued this. Such records are read only. */
  fromEntity?: string | null;
  id: string;
  membershipId: string;
  documentType: Form16DocumentType;
  documentLabel: string;
  financialYear: string;
  version: number;
  status: Form16DocumentStatus;
  fileName: string;
  fileSize: number;
  uploadedBy: string | null;
  uploadedAt: string;
  reissueReason: string | null;
  publishedBy: string | null;
  publishedAt: string | null;
  supersededAt: string | null;
  withdrawnReason: string | null;
  withdrawnBy: string | null;
  withdrawnAt: string | null;
};

export type Form16History = {
  employee: {
    membershipId: string;
    name: string;
    employeeNumber: string | null;
    department: string | null;
    exited: boolean;
    hasPan: boolean;
    eligible: boolean;
  };
  documents: Form16Document[];
};

export type Form16FileResult = "matched" | "unmatched" | "ambiguous" | "exists" | "invalid";

export type Form16BatchPerson = {
  membershipId: string;
  name: string;
  employeeNumber: string | null;
};

export type Form16Batch = {
  id: string;
  financialYear: string;
  documentType: Form16DocumentType;
  documentLabel: string;
  status: "uploaded" | "confirmed" | "published" | "cancelled";
  totalFiles: number;
  matchedFiles: number;
  unmatchedFiles: number;
  draftsToPublish: number;
  createdAt: string;
  files: Array<{
    id: string;
    fileName: string;
    fileSize: number;
    result: Form16FileResult;
    matchedBy: "pan" | "employee_id" | "manual" | null;
    message: string | null;
    removed: boolean;
    replaceExisting: boolean;
    employee: Form16BatchPerson | null;
    candidates: Form16BatchPerson[];
  }>;
};

export const FILE_RESULT_LABEL: Record<Form16FileResult, string> = {
  matched: "Matched",
  unmatched: "Unmatched",
  ambiguous: "Ambiguous",
  exists: "Already exists",
  invalid: "Invalid",
};

export const DOC_STATUS_LABEL: Record<Form16DocumentStatus, string> = {
  draft: "Draft",
  published: "Published",
  superseded: "Superseded",
  withdrawn: "Withdrawn",
};

/** Files that will be saved when a bulk upload is confirmed. */
export const confirmableCount = (batch: Form16Batch) =>
  batch.files.filter(
    (file) =>
      !file.removed &&
      file.employee &&
      (file.result === "matched" || (file.result === "exists" && file.replaceExisting)),
  ).length;

export const formatFileSize = (bytes: number) =>
  bytes >= 1024 * 1024
    ? `${(bytes / (1024 * 1024)).toFixed(1)} MB`
    : `${Math.max(1, Math.round(bytes / 1024))} KB`;

export type MyForm16Year = {
  financialYear: string;
  label: string;
  /** False for a year known only from an earlier entity. */
  employedHere: boolean;
  documents: Array<{
    id: string;
    documentType: Form16DocumentType;
    documentLabel: string;
    version: number;
    revised: boolean;
    publishedAt: string | null;
    fileSize: number;
    fromEntity?: string | null;
  }>;
  request: { status: "open" | "fulfilled"; requestedAt: string } | null;
};

export type MyForm16 = { entityName: string; years: MyForm16Year[] };
