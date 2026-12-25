import { ZipArchive } from "archiver";
import type { Response } from "express";
import { renderPayslipPdf } from "./payslip-pdf.js";
import type { PayslipDetail } from "./serialize-payslip.js";

/** Clean string for filesystem-safe zip entry and file names. */
export const fileSafe = (value: string | null | undefined): string => {
  const str = String(value ?? "").trim();
  const cleaned = str
    .replace(/[^A-Za-z0-9._-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .replace(/_+/g, "_");
  return cleaned || "file";
};

/**
 * Creates filename for PDF entry inside ZIP according to specification:
 * <EmployeeID>_<EmployeeName>_<YYYY-MM>.pdf
 * Duplicate filenames append _2, _3, etc.
 */
export const buildPayslipPdfFileName = (slip: PayslipDetail, usedNames: Set<string>): string => {
  const empId = fileSafe(slip.employee.employeeNumber || "EMP");
  const name = fileSafe(slip.employee.name || "Employee");
  const month = String(slip.period.month).padStart(2, "0");
  const base = `${empId}_${name}_${slip.period.year}-${month}`;

  let finalName = `${base}.pdf`;
  let counter = 2;
  while (usedNames.has(finalName)) {
    finalName = `${base}_${counter}.pdf`;
    counter++;
  }
  usedNames.add(finalName);
  return finalName;
};

/**
 * Streams payslip PDFs inside a ZIP archive directly to the client response.
 */
export const streamPayslipsZip = async (args: {
  res: Response;
  zipFileName: string;
  slips?: PayslipDetail[];
  /** Ready-made PDFs, read one at a time. */
  files?: Array<{ name: string; load: () => Promise<Buffer> }>;
  fetchBatch?: (skip: number, batchSize: number) => Promise<PayslipDetail[]>;
}): Promise<void> => {
  const { res, zipFileName, slips, files = [], fetchBatch } = args;

  res.setHeader("Content-Type", "application/zip");
  res.setHeader("Content-Disposition", `attachment; filename="${fileSafe(zipFileName)}"`);
  res.setHeader("Cache-Control", "private, no-store");

  const archive = new ZipArchive({
    zlib: { level: 6 },
  });

  archive.on("error", (err: Error) => {
    if (!res.headersSent) {
      res.status(500).json({ success: false, message: err.message });
    } else {
      res.destroy(err);
    }
  });

  archive.pipe(res);

  const usedNames = new Set<string>();

  if (fetchBatch) {
    const BATCH_SIZE = 100;
    let skip = 0;
    while (true) {
      const batch = await fetchBatch(skip, BATCH_SIZE);
      if (!batch || batch.length === 0) break;
      for (const slip of batch) {
        const pdfBuffer = await renderPayslipPdf(slip);
        const entryName = buildPayslipPdfFileName(slip, usedNames);
        archive.append(pdfBuffer, { name: entryName });
      }
      skip += batch.length;
      if (batch.length < BATCH_SIZE) break;
    }
  } else if (slips) {
    for (const slip of slips) {
      const pdfBuffer = await renderPayslipPdf(slip);
      const entryName = buildPayslipPdfFileName(slip, usedNames);
      archive.append(pdfBuffer, { name: entryName });
    }
  }

  for (const file of files) {
    archive.append(await file.load(), { name: file.name });
  }

  await archive.finalize();
};
