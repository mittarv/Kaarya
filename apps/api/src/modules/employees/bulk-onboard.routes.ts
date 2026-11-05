import { randomUUID } from "node:crypto";
import path from "node:path";
import Busboy from "busboy";
import { Router, type NextFunction, type Response } from "express";
import * as XLSX from "xlsx";
import { actorDisplayName, writeAuditLog } from "../../lib/audit.js";
import { badRequest, notFound } from "../../lib/errors.js";
import { requirePermission, type AuthedRequest } from "../../middleware/auth.js";
import { prisma, type Prisma } from "../../lib/prisma.js";
import { getBlobStorage } from "../../lib/storage/create-blob-storage.js";
import {
  executeBulkImport,
  loadEntityReferenceData,
  sendWelcomeEmailsToMemberships,
} from "./bulk-onboard.importer.js";
import {
  BULK_ONBOARD_HEADERS,
  generateCsvTemplate,
  generateXlsxTemplate,
} from "./bulk-onboard.template.js";
import type { BulkOnboardRowRaw, ValidatedRow } from "./bulk-onboard.types.js";
import { validateBulkOnboardRows } from "./bulk-onboard.validator.js";

type BulkOnboardFile = {
  buffer: Buffer;
  fileName: string;
  mime: string;
};

interface RequestWithBulkFile extends AuthedRequest {
  bulkOnboardFile?: BulkOnboardFile;
}

const ALLOWED_EXTENSIONS = new Set(["xlsx", "xls", "csv"]);
const MAX_FILE_BYTES = 5 * 1024 * 1024; // 5 MB

const parseBulkUploadMiddleware = (req: RequestWithBulkFile, res: Response, next: NextFunction) => {
  const contentType = req.headers["content-type"] || "";
  if (!contentType.toLowerCase().includes("multipart/form-data")) {
    res.status(400).json({ success: false, message: "Upload must be multipart/form-data." });
    return;
  }

  const busboy = Busboy({
    headers: req.headers,
    limits: { files: 1, fileSize: MAX_FILE_BYTES },
  });

  let upload: BulkOnboardFile | undefined;
  let tooLarge = false;
  let invalidExt = false;

  busboy.on("file", (_fieldName, stream, info) => {
    const ext = path
      .extname(info.filename || "")
      .replace(/^\./, "")
      .toLowerCase();
    if (!ALLOWED_EXTENSIONS.has(ext)) {
      invalidExt = true;
      stream.resume();
      return;
    }

    const chunks: Buffer[] = [];
    stream.on("data", (chunk: Buffer) => chunks.push(chunk));
    stream.on("limit", () => {
      tooLarge = true;
    });
    stream.on("end", () => {
      if (!tooLarge && chunks.length > 0) {
        upload = {
          buffer: Buffer.concat(chunks),
          fileName: info.filename || `upload.${ext}`,
          mime:
            info.mimeType ||
            (ext === "csv"
              ? "text/csv"
              : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"),
        };
      }
    });
  });

  busboy.on("error", (err) => {
    console.error("[bulk-onboard] Busboy error:", err);
    res.status(400).json({ success: false, message: "Could not read uploaded file." });
  });

  busboy.on("finish", () => {
    if (tooLarge) {
      res.status(400).json({
        success: false,
        message: "File exceeds the maximum allowed size of 5 MB.",
      });
      return;
    }
    if (invalidExt) {
      res.status(400).json({
        success: false,
        message: "Unsupported file type. Please upload a CSV (.csv) or Excel (.xlsx, .xls) file.",
      });
      return;
    }
    if (!upload) {
      res.status(400).json({
        success: false,
        message: "No file was uploaded. Please choose a CSV or XLSX file.",
      });
      return;
    }
    req.bulkOnboardFile = upload;
    next();
  });

  req.pipe(busboy);
};

export const bulkOnboardRouter = Router();

/**
 * GET /bulk-onboard/template
 * Download CSV or XLSX employee template with dynamic entity reference values.
 */
bulkOnboardRouter.get(
  "/template",
  requirePermission("people.bulk_onboard"),
  async (req: AuthedRequest, res) => {
    const format = String(req.query.format || "xlsx").toLowerCase();
    const ref = await loadEntityReferenceData(req.organizationId!);

    if (format === "csv") {
      const csv = generateCsvTemplate(ref);
      res.setHeader(
        "Content-Disposition",
        'attachment; filename="employee_bulk_onboard_template.csv"',
      );
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.send(csv);
      return;
    }

    const buffer = generateXlsxTemplate(ref);
    res.setHeader(
      "Content-Disposition",
      'attachment; filename="employee_bulk_onboard_template.xlsx"',
    );
    res.setHeader(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );
    res.send(buffer);
  },
);

/**
 * POST /bulk-onboard/upload
 * Parse and validate uploaded template, store original in blob storage, persist batch & rows.
 */
bulkOnboardRouter.post(
  "/upload",
  requirePermission("people.bulk_onboard"),
  parseBulkUploadMiddleware,
  async (req: RequestWithBulkFile, res) => {
    const file = req.bulkOnboardFile!;
    const organizationId = req.organizationId!;

    let wb: XLSX.WorkBook;
    try {
      const ext = path.extname(file.fileName).toLowerCase();
      if (ext === ".csv") {
        const text = file.buffer.toString("utf-8").replace(/^\uFEFF/, "");
        wb = XLSX.read(text, { type: "string", raw: true });
      } else {
        wb = XLSX.read(file.buffer, { type: "buffer", cellDates: false });
      }
    } catch {
      throw badRequest(
        "Failed to parse the uploaded file. Please ensure it is a valid CSV or Excel file.",
      );
    }

    const sheetName = wb.SheetNames[0];
    if (!sheetName) {
      throw badRequest("The uploaded file contains no sheets.");
    }

    const rawRows = XLSX.utils.sheet_to_json<BulkOnboardRowRaw>(wb.Sheets[sheetName], {
      defval: "",
    });

    if (rawRows.length === 0) {
      throw badRequest("The uploaded file contains no data rows.");
    }
    if (rawRows.length > 1000) {
      throw badRequest("Files above 1,000 rows must be split. Please upload smaller batches.");
    }

    // Load dynamic reference data for entity
    const ref = await loadEntityReferenceData(organizationId);

    // Run comprehensive validation engine
    const summary = validateBulkOnboardRows(rawRows, ref, file.fileName);

    // Store raw file in blob storage
    const safeName = file.fileName.replace(/[^a-zA-Z0-9._-]/g, "_");
    const storageKey = `employee-imports/${organizationId}/${randomUUID()}-${safeName}`;
    try {
      await getBlobStorage().putObject(storageKey, file.buffer, file.mime);
    } catch (err) {
      console.error("[bulk-onboard] Failed to save file to blob storage:", err);
      // Non-fatal if storage fails in local or test mode, but preserve key
    }

    // Persist batch and rows to database
    const batch = await prisma.employeeImportBatch.create({
      data: {
        organizationId,
        uploadedByUserId: req.user!.id,
        fileName: file.fileName,
        storageKey,
        status: "validated",
        totalRows: summary.totalRows,
        validRows: summary.validRows,
        warningRows: summary.warningRows,
        errorRows: summary.errorRows,
        importedRows: 0,
        sendWelcomeEmails: false,
        rows: {
          create: summary.rows.map((row) => ({
            rowNumber: row.rowNumber,
            rawData: row as unknown as Prisma.InputJsonValue,
            status: row.status,
            messages: row.messages as unknown as Prisma.InputJsonValue,
          })),
        },
      },
    });

    // Write audit log for file upload
    await writeAuditLog(prisma, {
      organizationId,
      actorUserId: req.user!.id,
      actorName: actorDisplayName(req.user),
      action: "CREATE",
      entityType: "employee_import_batch",
      entityId: batch.id,
      module: "people_structure",
      feature: "people_directory",
      source: "Bulk Import",
      metadata: {
        fileName: file.fileName,
        totalRows: summary.totalRows,
        validRows: summary.validRows,
        warningRows: summary.warningRows,
        errorRows: summary.errorRows,
      },
      description: `Uploaded bulk onboarding file '${file.fileName}' (${summary.totalRows} rows: ${summary.validRows} valid, ${summary.warningRows} warnings, ${summary.errorRows} errors).`,
    });

    res.status(201).json({
      success: true,
      data: {
        batchId: batch.id,
        fileName: summary.fileName,
        totalRows: summary.totalRows,
        validRows: summary.validRows,
        warningRows: summary.warningRows,
        errorRows: summary.errorRows,
        rows: summary.rows,
      },
    });
  },
);

/**
 * POST /bulk-onboard/batches/:batchId/import
 * Execute import of valid rows in chunked transactions.
 */
bulkOnboardRouter.post(
  "/batches/:batchId/import",
  requirePermission("people.bulk_onboard"),
  async (req: AuthedRequest, res) => {
    const batchId = String(req.params.batchId);
    const sendWelcomeEmails = Boolean(req.body?.sendWelcomeEmails);

    const result = await executeBulkImport({
      batchId,
      organizationId: req.organizationId!,
      actorUserId: req.user!.id,
      actorName: actorDisplayName(req.user) ?? "Unknown",
      sendWelcomeEmails,
    });

    res.json({
      success: true,
      data: result,
    });
  },
);

/**
 * GET /bulk-onboard/history
 * List historical employee import batches for this organization.
 */
bulkOnboardRouter.get(
  "/history",
  requirePermission("people.import_history"),
  async (req: AuthedRequest, res) => {
    const organizationId = req.organizationId!;

    // Clean up abandoned batches older than 7 days
    const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    await prisma.employeeImportBatch
      .updateMany({
        where: {
          organizationId,
          status: "validated",
          createdAt: { lt: sevenDaysAgo },
        },
        data: {
          status: "cancelled",
        },
      })
      .catch(() => undefined);

    const batches = await prisma.employeeImportBatch.findMany({
      where: { organizationId },
      orderBy: { createdAt: "desc" },
      take: 50,
      include: {
        uploadedByUser: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            email: true,
          },
        },
      },
    });

    res.json({
      success: true,
      data: batches,
    });
  },
);

/**
 * GET /bulk-onboard/batches/:batchId/errors
 * Download error report for a batch with original row values + error column.
 */
bulkOnboardRouter.get(
  "/batches/:batchId/errors",
  requirePermission("people.import_history"),
  async (req: AuthedRequest, res) => {
    const batchId = String(req.params.batchId);
    const organizationId = req.organizationId!;
    const format = String(req.query.format || "csv").toLowerCase();

    const batch = await prisma.employeeImportBatch.findFirst({
      where: { id: batchId, organizationId },
      include: {
        rows: {
          where: { status: { in: ["error", "warning"] } },
          orderBy: { rowNumber: "asc" },
        },
      },
    });

    if (!batch) {
      throw notFound("Import batch not found.");
    }

    const headers = [...BULK_ONBOARD_HEADERS, "Errors / Warnings"];
    const aoaRows: string[][] = [headers];

    for (const r of batch.rows) {
      const parsed = r.rawData as unknown as ValidatedRow;
      const raw = parsed?.raw || {};
      const messages = (parsed?.messages || [])
        .map((m) => `[${m.type.toUpperCase()}] ${m.field ? `${m.field}: ` : ""}${m.message}`)
        .join("; ");

      const rowValues = BULK_ONBOARD_HEADERS.map((h) => raw[h] || "");
      rowValues.push(messages);
      aoaRows.push(rowValues);
    }

    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet(aoaRows);
    XLSX.utils.book_append_sheet(wb, ws, "Errors");

    // Write audit log
    await writeAuditLog(prisma, {
      organizationId,
      actorUserId: req.user!.id,
      actorName: actorDisplayName(req.user),
      action: "EXPORT",
      entityType: "employee_import_batch",
      entityId: batch.id,
      module: "people_structure",
      feature: "people_directory",
      source: "Bulk Import",
      description: `Downloaded error report for batch ${batch.id} (${batch.rows.length} rows).`,
    });

    if (format === "xlsx") {
      const buffer = XLSX.write(wb, { type: "buffer", bookType: "xlsx" });
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="bulk_onboard_errors_${batch.id}.xlsx"`,
      );
      res.setHeader(
        "Content-Type",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      );
      res.send(buffer);
      return;
    }

    const csv = XLSX.utils.sheet_to_csv(ws);
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="bulk_onboard_errors_${batch.id}.csv"`,
    );
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.send(csv);
  },
);

/**
 * POST /bulk-onboard/send-welcome-emails
 * Send welcome emails to one or many imported employees who were not notified at import time.
 */
bulkOnboardRouter.post(
  "/send-welcome-emails",
  requirePermission("people.bulk_onboard"),
  async (req: AuthedRequest, res) => {
    const membershipIds = Array.isArray(req.body?.membershipIds)
      ? req.body.membershipIds.map(String)
      : [];

    if (membershipIds.length === 0) {
      throw badRequest("Select at least one employee to send welcome emails.");
    }

    const batchId =
      typeof req.body?.batchId === "string" && req.body.batchId.trim()
        ? req.body.batchId.trim()
        : undefined;

    const result = await sendWelcomeEmailsToMemberships({
      organizationId: req.organizationId!,
      membershipIds,
      batchId,
      actorUserId: req.user!.id,
      actorName: actorDisplayName(req.user) ?? "Unknown",
    });

    res.json({
      success: true,
      data: result,
    });
  },
);
