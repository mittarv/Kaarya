import { randomUUID } from "node:crypto";
import type { Response } from "express";
import {
  employmentScope,
  fromEntityName,
  type EmploymentPeriod,
} from "../../lib/employment-history.js";
import { prisma, type Prisma } from "../../lib/prisma.js";
import { getBlobStorage, sendStoredFile } from "../../lib/storage/create-blob-storage.js";
import type { StoredFile } from "../../lib/storage/types.js";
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
  updatedAt: Date;
};

export const serializeImportedPayslip = (row: ImportedPayslipRow) => ({
  id: row.id,
  source: row.source,
  fileName: row.fileName,
  fileSize: row.fileSize,
  publishedAt: row.updatedAt.toISOString(),
  period: {
    year: row.periodYear,
    month: row.periodMonth,
    label: periodLabel(row.periodYear, row.periodMonth),
  },
});

type PayrollPeriodRow = {
  membershipId: string;
  run: { periodYear: number; periodMonth: number };
};

/** One person's uploads here, and those an earlier entity added for months before they moved. */
export const importedPayslipScope = (
  organizationId: string,
  membershipId: string,
  earlier: EmploymentPeriod[],
): Prisma.ImportedPayslipWhereInput =>
  employmentScope({ organizationId, membershipId }, earlier, (ids, before) => {
    if (!before) return ids;
    const lastDay = new Date(before.getTime() - 86_400_000);
    const periodYear = lastDay.getUTCFullYear();
    return {
      ...ids,
      OR: [
        { periodYear: { lt: periodYear } },
        { periodYear, periodMonth: { lte: lastDay.getUTCMonth() + 1 } },
      ],
    };
  });

export const loadImportedPayslips = (
  organizationId: string,
  membershipId: string,
  earlier: EmploymentPeriod[],
) =>
  prisma.importedPayslip.findMany({
    where: importedPayslipScope(organizationId, membershipId, earlier),
    orderBy: [{ periodYear: "desc" }, { periodMonth: "desc" }],
  });

/**
 * An uploaded payslip replaces the payroll one for the same month in the same entity.
 * Payroll figures stay as they are.
 */
export const withoutReplacedPayslips = <T extends PayrollPeriodRow>(
  rows: T[],
  imported: Array<{ membershipId: string; periodYear: number; periodMonth: number }>,
) => {
  const replaced = new Set(
    imported.map((row) => payslipPeriodKey(row.membershipId, row.periodYear, row.periodMonth)),
  );
  return rows.filter(
    (row) =>
      !replaced.has(payslipPeriodKey(row.membershipId, row.run.periodYear, row.run.periodMonth)),
  );
};

/** One list, newest month first, for payroll payslips and uploaded ones. */
export const mergePayslips = <T extends { period: { year: number; month: number } }>(
  payslips: T[],
  imported: ImportedPayslipRow[],
  earlier: EmploymentPeriod[],
) =>
  [
    ...payslips.map((row) => ({ ...row, imported: false as const })),
    ...imported.map((row) => ({
      ...serializeImportedPayslip(row),
      fromEntity: fromEntityName(earlier, row.organizationId),
      imported: true as const,
    })),
  ].sort((a, b) => b.period.year - a.period.year || b.period.month - a.period.month);

export const payslipPeriodKey = (membershipId: string, year: number, month: number) =>
  `${membershipId}:${year}-${month}`;

/** Months that already have an uploaded, finalized or published payslip. */
export const loadPayslipPeriodKeys = async (organizationId: string, membershipIds: string[]) => {
  const membershipId = { in: membershipIds };
  const [imported, payslips] = await Promise.all([
    prisma.importedPayslip.findMany({
      where: { organizationId, membershipId },
      select: { membershipId: true, periodYear: true, periodMonth: true },
    }),
    prisma.payslip.findMany({
      where: {
        entityId: organizationId,
        membershipId,
        status: { in: ["finalized", "published"] },
      },
      select: { membershipId: true, run: { select: { periodYear: true, periodMonth: true } } },
    }),
  ]);
  return new Set([
    ...imported.map((row) => payslipPeriodKey(row.membershipId, row.periodYear, row.periodMonth)),
    ...payslips.map((row) =>
      payslipPeriodKey(row.membershipId, row.run.periodYear, row.run.periodMonth),
    ),
  ]);
};

export const readImportedPayslipFile = (row: ImportedPayslipRow) =>
  getBlobStorage().getObject(
    importedPayslipObjectKey(row.organizationId, row.membershipId, row.storageKey),
  );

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
  let file: StoredFile;
  try {
    file = await getBlobStorage().openObject(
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
  await sendStoredFile(res, file);
};

export const importedPayslipZipFiles = (rows: ImportedPayslipRow[]) =>
  rows.map((row) => ({
    name: importedPayslipDownloadName(row),
    load: () => readImportedPayslipFile(row),
  }));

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
