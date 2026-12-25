import { Router } from "express";
import { actorDisplayName, writeAuditLog } from "../../lib/audit.js";
import { HttpError } from "../../lib/errors.js";
import { prisma } from "../../lib/prisma.js";
import { requireAnyPermission, type AuthedRequest } from "../../middleware/auth.js";
import { requireModuleEnabled } from "../../middleware/module-enabled.js";
import { looksLikePdf } from "./form16.rules.js";
import { isSameEmployeeName, parseImportedPayslipFileName } from "./imported-payslip-filename.js";
import {
  deleteImportedPayslipFile,
  loadPayslipPeriodKeys,
  payslipPeriodKey,
  saveImportedPayslip,
  serializeImportedPayslip,
} from "./imported-payslip.js";
import {
  expandImportedPayslipFiles,
  IMPORTED_PAYSLIP_MAX_FILES,
  parseImportedPayslipUpload,
  type ImportedPayslipUploadRequest,
} from "./imported-payslip-upload.js";
import { periodLabel } from "./payroll-run.rules.js";

const router = Router();
const payrollOn = requireModuleEnabled("payroll");
const view = [
  requireAnyPermission("payroll.view", "payroll.export", "payroll.edit", "payroll.create"),
  payrollOn,
] as const;
const manage = [requireAnyPermission("payroll.edit", "payroll.create"), payrollOn] as const;

const paramId = (value: string | string[] | undefined) => String(value ?? "");

const employeeName = (user: { firstName: string; lastName: string }) =>
  [user.firstName, user.lastName].filter(Boolean).join(" ") || "Employee";

const parsePeriod = (yearRaw: string | undefined, monthRaw: string | undefined) => {
  const year = Number(yearRaw);
  const month = Number(monthRaw);
  if (!Number.isInteger(year) || year < 2000 || year > 2100) return null;
  if (!Number.isInteger(month) || month < 1 || month > 12) return null;
  return { year, month };
};

/** File names the admin agreed to replace, sent as a JSON list. */
const parseReplaceNames = (raw: string | undefined): Set<string> | null => {
  if (!raw) return null;
  try {
    const names: unknown = JSON.parse(raw);
    return Array.isArray(names) ? new Set(names.map(String)) : null;
  } catch {
    return null;
  }
};

const pdfProblem = (fileName: string, buffer: Buffer) => {
  if (!/\.pdf$/i.test(fileName)) return "Not a PDF file.";
  if (buffer.length === 0) return "The file is empty.";
  if (!looksLikePdf(buffer)) return "The file is not a valid PDF.";
  return null;
};

router.get("/", ...view, async (req: AuthedRequest, res) => {
  const rows = await prisma.importedPayslip.findMany({
    where: { organizationId: req.organizationId! },
    include: {
      membership: {
        select: {
          id: true,
          employeeNumber: true,
          user: { select: { firstName: true, lastName: true } },
        },
      },
    },
    orderBy: [{ periodYear: "desc" }, { periodMonth: "desc" }, { createdAt: "desc" }],
  });
  res.json({
    success: true,
    data: {
      payslips: rows.map((row) => ({
        ...serializeImportedPayslip(row),
        employee: {
          membershipId: row.membership.id,
          name: employeeName(row.membership.user),
          employeeNumber: row.membership.employeeNumber,
        },
      })),
    },
  });
});

router.get("/employees", ...view, async (req: AuthedRequest, res) => {
  const rows = await prisma.membership.findMany({
    where: { organizationId: req.organizationId!, isEmployed: true },
    select: {
      id: true,
      employeeNumber: true,
      employmentStatus: true,
      user: { select: { firstName: true, lastName: true } },
    },
    orderBy: [{ employeeNumber: "asc" }],
  });
  res.json({
    success: true,
    data: {
      employees: rows.map((row) => ({
        membershipId: row.id,
        name: employeeName(row.user),
        employeeNumber: row.employeeNumber,
        employmentStatus: row.employmentStatus,
      })),
    },
  });
});

router.post(
  "/",
  ...manage,
  parseImportedPayslipUpload({ maxFiles: 1 }),
  async (req: ImportedPayslipUploadRequest, res) => {
    const upload = req.importedPayslipUpload;
    const file = upload?.files[0];
    if (!file) {
      res.status(400).json({ success: false, message: "Choose a payslip PDF." });
      return;
    }
    const problem = pdfProblem(file.fileName, file.buffer);
    if (problem) {
      res.status(400).json({ success: false, message: problem });
      return;
    }
    const membershipId = upload?.fields.membershipId?.trim() ?? "";
    const period = parsePeriod(upload?.fields.periodYear, upload?.fields.periodMonth);
    if (!membershipId || !period) {
      res.status(400).json({ success: false, message: "Choose an employee and a month." });
      return;
    }
    const membership = await prisma.membership.findFirst({
      where: { id: membershipId, organizationId: req.organizationId! },
      select: {
        id: true,
        employeeNumber: true,
        user: { select: { firstName: true, lastName: true } },
      },
    });
    if (!membership) {
      res.status(404).json({ success: false, message: "Employee not found." });
      return;
    }
    const exists = (await loadPayslipPeriodKeys(req.organizationId!, [membership.id])).has(
      payslipPeriodKey(membership.id, period.year, period.month),
    );
    if (exists && upload?.fields.replace !== "1") {
      res.status(409).json({
        success: false,
        code: "payslip_exists",
        message: `${employeeName(membership.user)} already has a payslip for ${periodLabel(period.year, period.month)}.`,
      });
      return;
    }
    const saved = await saveImportedPayslip({
      organizationId: req.organizationId!,
      membershipId: membership.id,
      periodYear: period.year,
      periodMonth: period.month,
      fileName: file.fileName,
      buffer: file.buffer,
      uploadedByUserId: req.user?.id ?? null,
    });
    await writeAuditLog(prisma, {
      organizationId: req.organizationId!,
      actorUserId: req.user?.id ?? null,
      actorName: actorDisplayName(req.user),
      action: exists ? "UPDATE" : "CREATE",
      module: "payroll",
      feature: "payroll_runs",
      entityType: "imported_payslip",
      entityId: saved.row.id,
      description: `${exists ? "Replaced" : "Uploaded"} payslip for ${employeeName(membership.user)} (${periodLabel(period.year, period.month)}).`,
    });
    res.status(exists ? 200 : 201).json({
      success: true,
      message: exists ? "Payslip replaced." : "Payslip uploaded.",
      data: serializeImportedPayslip(saved.row),
    });
  },
);

router.post(
  "/bulk",
  ...manage,
  parseImportedPayslipUpload({ maxFiles: IMPORTED_PAYSLIP_MAX_FILES }),
  async (req: ImportedPayslipUploadRequest, res) => {
    const upload = req.importedPayslipUpload;
    if (!upload?.files.length) {
      res.status(400).json({ success: false, message: "Choose payslip PDFs or a ZIP file." });
      return;
    }

    let files;
    try {
      files = await expandImportedPayslipFiles(upload.files);
    } catch (error) {
      res.status(400).json({
        success: false,
        message: error instanceof HttpError ? error.message : "Could not read the ZIP file.",
      });
      return;
    }
    if (files.length === 0) {
      res
        .status(400)
        .json({ success: false, message: "No PDF payslips were found in the upload." });
      return;
    }
    if (files.length > IMPORTED_PAYSLIP_MAX_FILES) {
      res.status(400).json({
        success: false,
        message: `Upload at most ${IMPORTED_PAYSLIP_MAX_FILES} payslips at a time.`,
      });
      return;
    }

    const members = await prisma.membership.findMany({
      where: { organizationId: req.organizationId!, employeeNumber: { not: null } },
      select: {
        id: true,
        employeeNumber: true,
        user: { select: { firstName: true, lastName: true } },
      },
    });
    const byCode = new Map<string, typeof members>();
    for (const member of members) {
      const code = member.employeeNumber?.trim().toUpperCase();
      if (!code) continue;
      const list = byCode.get(code) ?? [];
      list.push(member);
      byCode.set(code, list);
    }

    const replaceNames = parseReplaceNames(upload.fields.replace);
    if (replaceNames) files = files.filter((file) => replaceNames.has(file.fileName));

    const parsedFiles = files.map((file) => {
      const parsed = parseImportedPayslipFileName(file.fileName);
      const code = parsed?.employeeCodes.find((value) => byCode.has(value.toUpperCase()));
      const fileEmployee = code ? parsed!.employeeCodes[0]!.slice(0, -code.length) : "";
      return { file, parsed, fileEmployee, matches: code ? byCode.get(code.toUpperCase())! : [] };
    });
    const taken = await loadPayslipPeriodKeys(req.organizationId!, [
      ...new Set(parsedFiles.flatMap(({ matches }) => matches.map((member) => member.id))),
    ]);

    const results: Array<{
      fileName: string;
      status: "uploaded" | "replaced" | "exists" | "unmatched" | "invalid";
      message: string;
      employeeName?: string;
      periodLabel?: string;
    }> = [];

    for (const { file, parsed, fileEmployee, matches } of parsedFiles) {
      const problem = pdfProblem(file.fileName, file.buffer);
      if (problem) {
        results.push({ fileName: file.fileName, status: "invalid", message: problem });
        continue;
      }
      if (!parsed) {
        results.push({
          fileName: file.fileName,
          status: "unmatched",
          message: "File name must include the employee code and month.",
        });
        continue;
      }
      if (matches.length !== 1) {
        results.push({
          fileName: file.fileName,
          status: "unmatched",
          message:
            matches.length === 0
              ? "No employee code in this file name matches an employee."
              : `More than one employee uses code ${matches[0]!.employeeNumber}.`,
        });
        continue;
      }
      const member = matches[0]!;
      // The code may be only the end of a longer one, which could belong to someone else.
      if (fileEmployee && !isSameEmployeeName(fileEmployee, employeeName(member.user))) {
        results.push({
          fileName: file.fileName,
          status: "unmatched",
          message: `Code ${member.employeeNumber} belongs to ${employeeName(member.user)}, but the file name has a different name.`,
        });
        continue;
      }
      const key = payslipPeriodKey(member.id, parsed.periodYear, parsed.periodMonth);
      const exists = taken.has(key);
      const details = {
        fileName: file.fileName,
        employeeName: employeeName(member.user),
        periodLabel: periodLabel(parsed.periodYear, parsed.periodMonth),
      };
      if (exists && !replaceNames) {
        results.push({
          ...details,
          status: "exists",
          message: "This month already has a payslip. Not uploaded.",
        });
        continue;
      }
      await saveImportedPayslip({
        organizationId: req.organizationId!,
        membershipId: member.id,
        periodYear: parsed.periodYear,
        periodMonth: parsed.periodMonth,
        fileName: file.fileName,
        buffer: file.buffer,
        uploadedByUserId: req.user?.id ?? null,
        source: "razorpay",
      });
      taken.add(key);
      results.push({
        ...details,
        status: exists ? "replaced" : "uploaded",
        message: exists ? "Replaced the existing payslip." : "Uploaded.",
      });
    }

    const savedCount = results.filter(
      (row) => row.status === "uploaded" || row.status === "replaced",
    ).length;
    await writeAuditLog(prisma, {
      organizationId: req.organizationId!,
      actorUserId: req.user?.id ?? null,
      actorName: actorDisplayName(req.user),
      action: "IMPORT",
      module: "payroll",
      feature: "payroll_runs",
      entityType: "imported_payslip",
      entityId: req.organizationId!,
      description: `Uploaded ${savedCount} payslip${savedCount === 1 ? "" : "s"}.`,
      metadata: { saved: savedCount, total: results.length },
    });

    res.json({
      success: true,
      message:
        savedCount === results.length
          ? `Uploaded ${savedCount} payslip${savedCount === 1 ? "" : "s"}.`
          : `Uploaded ${savedCount} of ${results.length} payslips.`,
      data: { results },
    });
  },
);

router.delete("/:id", ...manage, async (req: AuthedRequest, res) => {
  const row = await prisma.importedPayslip.findFirst({
    where: { id: paramId(req.params.id), organizationId: req.organizationId! },
  });
  if (!row) {
    res.status(404).json({ success: false, message: "Payslip not found." });
    return;
  }
  await prisma.importedPayslip.delete({ where: { id: row.id } });
  await deleteImportedPayslipFile(row);
  await writeAuditLog(prisma, {
    organizationId: req.organizationId!,
    actorUserId: req.user?.id ?? null,
    actorName: actorDisplayName(req.user),
    action: "DELETE",
    module: "payroll",
    feature: "payroll_runs",
    entityType: "imported_payslip",
    entityId: row.id,
    description: `Deleted uploaded payslip for ${periodLabel(row.periodYear, row.periodMonth)}.`,
  });
  res.json({ success: true, message: "Payslip deleted." });
});

export default router;
