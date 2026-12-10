import { randomUUID } from "node:crypto";
import path from "node:path";
import Busboy from "busboy";
import { Router, type NextFunction, type Response } from "express";
import * as XLSX from "xlsx";
import { actorDisplayName, writeAuditLog } from "../../lib/audit.js";
import { badRequest, notFound } from "../../lib/errors.js";
import { requirePermission, type AuthedRequest } from "../../middleware/auth.js";
import { prisma } from "../../lib/prisma.js";
import {
  executeAttendanceImport,
  loadAttendanceEntityReferenceData,
} from "./attendance-upload.importer.js";
import {
  generateAttendanceCsvTemplate,
  generateAttendanceXlsxTemplate,
} from "./attendance-upload.template.js";
import type {
  AttendanceConflictMode,
  AttendanceImportFormat,
  DailySummaryRow,
  RawPunchRow,
} from "./attendance-upload.types.js";
import { validateAttendanceUpload } from "./attendance-upload.validator.js";

type UploadedFile = {
  buffer: Buffer;
  fileName: string;
  mime: string;
};

interface RequestWithFile extends AuthedRequest {
  uploadedFile?: UploadedFile;
}

const ALLOWED_EXTENSIONS = new Set(["xlsx", "xls", "csv"]);
const MAX_FILE_BYTES = 10 * 1024 * 1024; // 10 MB limit as per Section 13

const paramId = (value: string | string[] | undefined) => String(value ?? "");

const parseFileUploadMiddleware = (req: RequestWithFile, res: Response, next: NextFunction) => {
  const contentType = req.headers["content-type"] || "";
  if (!contentType.toLowerCase().includes("multipart/form-data")) {
    res.status(400).json({ success: false, message: "Upload must be multipart/form-data." });
    return;
  }

  const busboy = Busboy({
    headers: req.headers,
    limits: { files: 1, fileSize: MAX_FILE_BYTES },
  });

  let upload: UploadedFile | undefined;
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
      if (!tooLarge && !invalidExt) {
        upload = {
          buffer: Buffer.concat(chunks),
          fileName: info.filename,
          mime: info.mimeType,
        };
      }
    });
  });

  busboy.on("finish", () => {
    if (invalidExt) {
      res.status(400).json({
        success: false,
        message: "Invalid file type. Only .xlsx, .xls, and .csv files are supported.",
      });
      return;
    }
    if (tooLarge) {
      res.status(400).json({
        success: false,
        message: `File is too large. Maximum file size is ${MAX_FILE_BYTES / (1024 * 1024)} MB.`,
      });
      return;
    }
    req.uploadedFile = upload;
    next();
  });

  req.pipe(busboy);
};

export const attendanceUploadRouter = Router();

/**
 * GET /templates/:format
 * Downloads CSV or XLSX template with live reference data.
 */
attendanceUploadRouter.get(
  "/templates/:format",
  requirePermission("attendance.upload"),
  async (req: AuthedRequest, res) => {
    const rawFormat = paramId(req.params.format);
    const format: AttendanceImportFormat =
      rawFormat === "daily_summary" ? "daily_summary" : "raw_punch";
    const fileType = req.query.fileType === "csv" ? "csv" : "xlsx";

    const ref = await loadAttendanceEntityReferenceData(req.organizationId!);

    if (fileType === "csv") {
      const csv = generateAttendanceCsvTemplate(format, ref);
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="attendance_${format}_template.csv"`,
      );
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.send(csv);
      return;
    }

    const buffer = generateAttendanceXlsxTemplate(format, ref);
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="attendance_${format}_template.xlsx"`,
    );
    res.setHeader(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );
    res.send(buffer);
  },
);

/**
 * POST /validate
 * Parses file, runs validation rules, saves batch in 'validated' status, returns preview summary.
 */
attendanceUploadRouter.post(
  "/validate",
  requirePermission("attendance.upload"),
  parseFileUploadMiddleware,
  async (req: RequestWithFile, res) => {
    const file = req.uploadedFile;
    if (!file || !file.buffer || file.buffer.length === 0) {
      throw badRequest("No file uploaded or file was empty.");
    }

    const ext = path.extname(file.fileName).toLowerCase();
    let rawRows: Array<RawPunchRow | DailySummaryRow> = [];

    if (ext === ".csv") {
      const text = file.buffer.toString("utf-8").replace(/^\uFEFF/, "");
      // Pass raw: true so XLSX preserves date strings (e.g. DD-MM-YYYY) exactly as written
      // instead of guessing them using US locale (M/D/Y) and converting to distorted serial numbers.
      const wb = XLSX.read(text, { type: "string", raw: true });
      const firstSheet = wb.SheetNames[0];
      if (firstSheet) {
        rawRows = XLSX.utils.sheet_to_json<RawPunchRow | DailySummaryRow>(wb.Sheets[firstSheet]!, {
          defval: "",
        });
      }
    } else {
      const wb = XLSX.read(file.buffer, { type: "buffer", cellDates: false });
      // Look for sheet named "Punches", "Daily Summary", "Attendance", or first sheet
      const sheetName =
        wb.SheetNames.find((s) => /punch|summary|attendance/i.test(s)) || wb.SheetNames[0];
      if (sheetName) {
        rawRows = XLSX.utils.sheet_to_json<RawPunchRow | DailySummaryRow>(wb.Sheets[sheetName]!, {
          defval: "",
        });
      }
    }

    if (!rawRows || rawRows.length === 0) {
      throw badRequest("The uploaded spreadsheet contains no data rows.");
    }

    // Determine format
    const requestedFormat = req.query.format as string | undefined;
    let format: AttendanceImportFormat = "raw_punch";
    if (requestedFormat === "daily_summary" || requestedFormat === "raw_punch") {
      format = requestedFormat;
    } else {
      // Auto-detect based on headers
      const sample = rawRows[0] || {};
      const keys = Object.keys(sample);
      const isDaily = keys.some((k) => /work\s*date|check\s*in|check\s*out/i.test(k));
      format = isDaily ? "daily_summary" : "raw_punch";
    }

    // Check maximum rows per Section 13
    const maxRows = format === "raw_punch" ? 50000 : 10000;
    if (rawRows.length > maxRows) {
      throw badRequest(
        `File exceeds maximum allowed rows (${maxRows.toLocaleString()} rows for ${format}). Upload a smaller file or split by date range.`,
      );
    }

    const hasOverridePermission =
      Boolean(req.permissions?.includes("attendance.payroll_exception")) ||
      Boolean(req.permissions?.includes("leave.payroll_exception"));
    const allowPayrollException =
      (req.query.allowPayrollException === "true" ||
        req.body?.allowPayrollException === true ||
        req.body?.allowPayrollException === "true") &&
      hasOverridePermission;

    const ref = await loadAttendanceEntityReferenceData(req.organizationId!);
    const validation = validateAttendanceUpload(rawRows, format, ref, { allowPayrollException });

    // Save batch and rows in database
    const batchId = randomUUID();
    const batch = await prisma.attendanceImportBatch.create({
      data: {
        id: batchId,
        organizationId: req.organizationId!,
        uploadedByUserId: req.user!.id,
        format,
        conflictMode: "skip",
        fileName: file.fileName,
        fileSize: file.buffer.length,
        dateFrom: validation.dateFrom ? new Date(`${validation.dateFrom}T00:00:00.000Z`) : null,
        dateTo: validation.dateTo ? new Date(`${validation.dateTo}T00:00:00.000Z`) : null,
        status: "validated",
        totalRows: validation.totalRows,
        importedRows: 0,
        skippedRows: 0,
        errorRows: validation.errorRows,
      },
    });

    // Save rows in chunks
    const ROW_CHUNK = 200;
    for (let i = 0; i < validation.rows.length; i += ROW_CHUNK) {
      const slice = validation.rows.slice(i, i + ROW_CHUNK);
      await prisma.attendanceImportRow.createMany({
        data: slice.map((r) => ({
          id: randomUUID(),
          batchId: batch.id,
          rowNumber: r.rowNumber,
          employeeNumber: r.employeeNumber || null,
          membershipId: r.membershipId || null,
          workDate: r.workDate ? new Date(`${r.workDate}T00:00:00.000Z`) : null,
          status: r.status,
          messages: r.messages as object[],
          rawData: r as object,
        })),
      });
    }

    // Audit log
    await writeAuditLog(prisma, {
      organizationId: req.organizationId!,
      actorUserId: req.user!.id,
      actorName: actorDisplayName(req.user) ?? "Unknown",
      action: "CREATE",
      entityType: "attendance_import_batch",
      entityId: batch.id,
      module: "leave_attendance",
      feature: "team_attendance",
      source: "Attendance Upload",
      metadata: {
        batchId: batch.id,
        fileName: file.fileName,
        format,
        totalRows: validation.totalRows,
        validRows: validation.validRows,
        warningRows: validation.warningRows,
        errorRows: validation.errorRows,
        dateFrom: validation.dateFrom,
        dateTo: validation.dateTo,
      },
      description: `Uploaded '${file.fileName}' for attendance validation (${validation.totalRows} rows).`,
    });

    res.json({
      success: true,
      data: {
        batchId: batch.id,
        fileName: file.fileName,
        format,
        totalRows: validation.totalRows,
        validRows: validation.validRows,
        warningRows: validation.warningRows,
        errorRows: validation.errorRows,
        dateFrom: validation.dateFrom,
        dateTo: validation.dateTo,
        hasLockedPeriodRows: validation.hasLockedPeriodRows,
        lockedPeriods: ref.lockedPeriods,
        rows: validation.rows.slice(0, 500), // Preview first 500 rows
      },
    });
  },
);

/**
 * POST /import
 * Executes import for a validated batch.
 */
attendanceUploadRouter.post(
  "/import",
  requirePermission("attendance.upload"),
  async (req: AuthedRequest, res) => {
    const batchId = String(req.body?.batchId || "").trim();
    if (!batchId) {
      throw badRequest("batchId is required.");
    }

    const conflictMode = (req.body?.conflictMode || "skip") as AttendanceConflictMode;
    const reason = typeof req.body?.reason === "string" ? req.body.reason.trim() : null;
    const payrollExceptionReason =
      typeof req.body?.payrollExceptionReason === "string"
        ? req.body.payrollExceptionReason.trim()
        : null;

    const grantedPermissions = req.permissions || [];

    const result = await executeAttendanceImport({
      batchId,
      organizationId: req.organizationId!,
      actorUserId: req.user!.id,
      actorName: actorDisplayName(req.user) ?? "Unknown",
      conflictMode,
      reason,
      payrollExceptionReason,
      grantedPermissions,
    });

    res.json({
      success: true,
      data: result,
    });
  },
);

/**
 * GET /history
 * Lists historical attendance import batches.
 */
attendanceUploadRouter.get(
  "/history",
  requirePermission("attendance.upload"),
  async (req: AuthedRequest, res) => {
    const page = Math.max(1, Number(req.query.page) || 1);
    const perPage = Math.min(50, Math.max(5, Number(req.query.perPage) || 20));
    const skip = (page - 1) * perPage;

    const [total, batches] = await Promise.all([
      prisma.attendanceImportBatch.count({
        where: { organizationId: req.organizationId! },
      }),
      prisma.attendanceImportBatch.findMany({
        where: { organizationId: req.organizationId! },
        orderBy: { createdAt: "desc" },
        skip,
        take: perPage,
        include: {
          uploadedByUser: {
            select: { id: true, firstName: true, lastName: true, email: true },
          },
        },
      }),
    ]);

    res.json({
      success: true,
      data: batches.map((b) => ({
        id: b.id,
        fileName: b.fileName,
        fileSize: b.fileSize,
        format: b.format,
        conflictMode: b.conflictMode,
        status: b.status,
        totalRows: b.totalRows,
        importedRows: b.importedRows,
        skippedRows: b.skippedRows,
        errorRows: b.errorRows,
        dateFrom: b.dateFrom ? b.dateFrom.toISOString().slice(0, 10) : null,
        dateTo: b.dateTo ? b.dateTo.toISOString().slice(0, 10) : null,
        reason: b.reason,
        createdAt: b.createdAt.toISOString(),
        completedAt: b.completedAt ? b.completedAt.toISOString() : null,
        uploadedBy: {
          id: b.uploadedByUser.id,
          name: `${b.uploadedByUser.firstName} ${b.uploadedByUser.lastName}`.trim(),
          email: b.uploadedByUser.email,
        },
      })),
      pagination: {
        page,
        perPage,
        total,
      },
    });
  },
);

/**
 * GET /batches/:id
 * Fetches batch details and rows.
 */
attendanceUploadRouter.get(
  "/batches/:id",
  requirePermission("attendance.upload"),
  async (req: AuthedRequest, res) => {
    const batchId = paramId(req.params.id);
    const batch = await prisma.attendanceImportBatch.findFirst({
      where: { id: batchId, organizationId: req.organizationId! },
      include: {
        uploadedByUser: { select: { id: true, firstName: true, lastName: true, email: true } },
        rows: { orderBy: { rowNumber: "asc" }, take: 1000 },
      },
    });

    if (!batch) {
      throw notFound("Attendance import batch not found.");
    }

    res.json({
      success: true,
      data: {
        id: batch.id,
        fileName: batch.fileName,
        format: batch.format,
        conflictMode: batch.conflictMode,
        status: batch.status,
        totalRows: batch.totalRows,
        importedRows: batch.importedRows,
        skippedRows: batch.skippedRows,
        errorRows: batch.errorRows,
        dateFrom: batch.dateFrom ? batch.dateFrom.toISOString().slice(0, 10) : null,
        dateTo: batch.dateTo ? batch.dateTo.toISOString().slice(0, 10) : null,
        createdAt: batch.createdAt.toISOString(),
        completedAt: batch.completedAt ? batch.completedAt.toISOString() : null,
        uploadedBy: {
          id: batch.uploadedByUser.id,
          name: `${batch.uploadedByUser.firstName} ${batch.uploadedByUser.lastName}`.trim(),
          email: batch.uploadedByUser.email,
        },
        rows: batch.rows.map((r) => ({
          id: r.id,
          rowNumber: r.rowNumber,
          employeeNumber: r.employeeNumber,
          workDate: r.workDate ? r.workDate.toISOString().slice(0, 10) : null,
          status: r.status,
          messages: r.messages,
          rawData: r.rawData,
        })),
      },
    });
  },
);

/**
 * GET /batches/:id/errors
 * Downloads CSV or XLSX with error rows and messages.
 */
attendanceUploadRouter.get(
  "/batches/:id/errors",
  requirePermission("attendance.upload"),
  async (req: AuthedRequest, res) => {
    const batchId = paramId(req.params.id);
    const batch = await prisma.attendanceImportBatch.findFirst({
      where: { id: batchId, organizationId: req.organizationId! },
      include: {
        rows: {
          where: { status: "error" },
          orderBy: { rowNumber: "asc" },
        },
      },
    });

    if (!batch) {
      throw notFound("Attendance import batch not found.");
    }

    const exportRows = batch.rows.map((r) => {
      const msgs = Array.isArray(r.messages)
        ? (r.messages as Array<{ field?: string; message: string }>)
            .map((m) => (m.field ? `[${m.field}] ${m.message}` : m.message))
            .join("; ")
        : "";
      const raw = (r.rawData as Record<string, unknown>) || {};
      return {
        "Row Number": r.rowNumber,
        "Employee ID": r.employeeNumber || (raw["Employee ID"] as string) || "",
        "Work / Punch Date": r.workDate
          ? r.workDate.toISOString().slice(0, 10)
          : ((raw["Punch Date"] || raw["Work Date"] || "") as string),
        Errors: msgs,
        ...raw,
      };
    });

    const ws = XLSX.utils.json_to_sheet(exportRows);
    const fileType = req.query.fileType === "xlsx" ? "xlsx" : "csv";

    if (fileType === "xlsx") {
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, "Errors");
      const buffer = XLSX.write(wb, { type: "buffer", bookType: "xlsx" });
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="attendance_errors_${batch.id}.xlsx"`,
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
      `attachment; filename="attendance_errors_${batch.id}.csv"`,
    );
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.send(csv);
  },
);
