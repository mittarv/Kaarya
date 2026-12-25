import { randomUUID } from "node:crypto";
import type { Response } from "express";
import { prisma } from "../../lib/prisma.js";
import { getBlobStorage } from "../../lib/storage/create-blob-storage.js";
import { importedPayslipObjectKey } from "../../lib/storage/document-keys.js";
import { fileSafe } from "./payslip-bulk-download.js";
import { periodLabel } from "./payroll-run.rules.js";

export type ImportedPayslipRow = {
  id: string;
  organizationId: string;
  membershipId: string;
  periodYear: number;
  periodMonth: number;
  source: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  storageKey: string;
};

export const serializeImportedPayslip = (row: ImportedPayslipRow) => ({
  id: row.id,
  source: row.source,
  fileName: row.fileName,
  fileSize: row.fileSize,
  period: {
    year: row.periodYear,
    month: row.periodMonth,
    label: periodLabel(row.periodYear, row.periodMonth),
  },
});

export const importedPayslipDownloadName = (row: ImportedPayslipRow) => {
  const month = String(row.periodMonth).padStart(2, "0");
  const base = fileSafe(row.fileName.replace(/\.pdf$/i, "")) || "payslip";
  return `${base}_${row.periodYear}-${month}.pdf`;
};

export const sendImportedPayslipPdf = async (
  res: Response,
  row: ImportedPayslipRow,
  inline = false,
) => {
  let body: Buffer;
  try {
    body = await getBlobStorage().getObject(
      importedPayslipObjectKey(row.organizationId, row.membershipId, row.storageKey),
    );
  } catch {
    res.status(404).json({ success: false, message: "The payslip file could not be found." });
    return;
  }
  res.setHeader("Content-Type", row.mimeType || "application/pdf");
  res.setHeader(
    "Content-Disposition",
    `${inline ? "inline" : "attachment"}; filename="${importedPayslipDownloadName(row)}"`,
  );
  res.setHeader("Cache-Control", "private, no-store");
  res.send(body);
};

export const saveImportedPayslip = async (input: {
  organizationId: string;
  membershipId: string;
  periodYear: number;
  periodMonth: number;
  fileName: string;
  buffer: Buffer;
  uploadedByUserId: string | null;
  source?: string;
}) => {
  const storageKey = `${randomUUID()}.pdf`;
  const objectKey = importedPayslipObjectKey(input.organizationId, input.membershipId, storageKey);
  await getBlobStorage().putObject(objectKey, input.buffer, "application/pdf");

  const existing = await prisma.importedPayslip.findUnique({
    where: {
      membershipId_periodYear_periodMonth: {
        membershipId: input.membershipId,
        periodYear: input.periodYear,
        periodMonth: input.periodMonth,
      },
    },
  });

  const data = {
    organizationId: input.organizationId,
    membershipId: input.membershipId,
    periodYear: input.periodYear,
    periodMonth: input.periodMonth,
    source: input.source ?? "upload",
    fileName: input.fileName,
    mimeType: "application/pdf",
    fileSize: input.buffer.length,
    storageKey,
    uploadedByUserId: input.uploadedByUserId,
  };

  const row = existing
    ? await prisma.importedPayslip.update({ where: { id: existing.id }, data })
    : await prisma.importedPayslip.create({ data });

  if (existing && existing.storageKey !== storageKey) {
    await getBlobStorage()
      .deleteObject(
        importedPayslipObjectKey(
          existing.organizationId,
          existing.membershipId,
          existing.storageKey,
        ),
      )
      .catch(() => undefined);
  }

  return { row, replaced: Boolean(existing) };
};

export const deleteImportedPayslipFile = async (row: {
  organizationId: string;
  membershipId: string;
  storageKey: string;
}) => {
  await getBlobStorage()
    .deleteObject(importedPayslipObjectKey(row.organizationId, row.membershipId, row.storageKey))
    .catch(() => undefined);
};
