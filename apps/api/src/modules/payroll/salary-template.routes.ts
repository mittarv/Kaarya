import { Router } from "express";
import { z } from "zod";
import { actorDisplayName, snapshotDiff, writeAuditLog } from "../../lib/audit.js";
import { normalizeNameKey } from "../../lib/names.js";
import { prisma } from "../../lib/prisma.js";
import {
  requireAuth,
  requireAnyPermission,
  requirePermission,
  type AuthedRequest,
} from "../../middleware/auth.js";
import { requireModuleEnabled } from "../../middleware/module-enabled.js";
import { CALCULATION_METHODS } from "./calculation-engine.js";
import {
  decimalToNumber,
  DELETED_TEMPLATE_STATUS,
  lockSalaryTemplate,
  parseDateOnly,
  templateAssignmentsOn,
  TEMPLATE_STATUSES,
  toDateOnly,
} from "./payroll.helpers.js";
import { serializeSalaryTemplate } from "./serialize-payroll.js";
import { salaryTdsId } from "./salary-tds.js";
import { validateTemplateLines } from "./template-validation.js";
import type { CalculationMethod, ComponentType } from "./calculation-engine.js";

const router = Router();
const payrollOn = requireModuleEnabled("payroll");
const read = [
  requireAuth,
  requireAnyPermission("compensation.templates.manage", "compensation.view"),
  payrollOn,
] as const;
const manage = [
  requireAuth,
  requirePermission("compensation.templates.manage"),
  payrollOn,
] as const;

const lineSchema = z.object({
  componentId: z.string().uuid(),
  calculationMethod: z.enum(CALCULATION_METHODS),
  percent: z.number().min(0).max(100).optional().nullable(),
  amount: z.number().min(0).optional().nullable(),
  formula: z.string().trim().max(500).optional().nullable(),
  referenceComponentId: z.string().uuid().optional().nullable(),
  sortOrder: z.number().int().min(0).max(10_000).optional(),
});

const templateSchema = z.object({
  name: z.string().trim().min(1).max(120),
  documentTitle: z
    .string()
    .trim()
    .max(80, "Payroll document title must be 80 characters or fewer.")
    .refine(
      (title) => !/[\p{Cc}\u2028\u2029]/u.test(title),
      "Enter a single-line payroll document title.",
    )
    .transform((title) => title || null)
    .nullish(),
  description: z.string().trim().max(500).optional().nullable(),
  currency: z.string().trim().length(3).optional(),
  salaryGradeId: z.string().uuid().optional().nullable(),
  status: z.enum(TEMPLATE_STATUSES).optional(),
  lines: z.array(lineSchema).optional(),
  /** Required when editing lines on an already-active template. */
  sampleCtc: z.number().positive().optional(),
});

const paramId = (value: string | string[] | undefined) => String(value ?? "");

const templateInclude = {
  lines: {
    include: {
      component: {
        select: {
          id: true,
          name: true,
          code: true,
          componentType: true,
          status: true,
          taxable: true,
          payFrequency: true,
          appliesIn: true,
        },
      },
    },
    orderBy: { sortOrder: "asc" as const },
  },
};

const loadValidationLines = async (entityId: string, lines: z.infer<typeof lineSchema>[]) => {
  const ids = [...new Set(lines.map((l) => l.componentId))];
  const refIds = [
    ...new Set(lines.map((l) => l.referenceComponentId).filter((id): id is string => Boolean(id))),
  ];
  const components = await prisma.salaryComponent.findMany({
    where: { entityId, id: { in: [...ids, ...refIds] }, deletedAt: null },
  });
  const byId = new Map(components.map((c) => [c.id, c]));
  return lines.map((line, index) => {
    const component = byId.get(line.componentId);
    const reference = line.referenceComponentId ? byId.get(line.referenceComponentId) : null;
    return {
      componentId: line.componentId,
      componentName: component?.name ?? line.componentId,
      componentType: (component?.componentType ?? "earning") as ComponentType,
      componentStatus: component?.status ?? "inactive",
      calculationMethod: line.calculationMethod as CalculationMethod,
      percent: line.percent,
      amount: line.amount,
      formula: line.formula ?? null,
      code: component?.code ?? null,
      referenceComponentId: line.referenceComponentId ?? null,
      referenceActive: reference ? reference.status === "active" : undefined,
      appliesIn: component?.appliesIn ?? "structure",
      taxable: component?.taxable ?? true,
      sortOrder: line.sortOrder ?? index,
    };
  });
};

router.get("/", ...read, async (req: AuthedRequest, res) => {
  const status = typeof req.query.status === "string" ? req.query.status : undefined;
  const search = typeof req.query.search === "string" ? req.query.search.trim() : "";
  const rows = await prisma.salaryTemplate.findMany({
    where: {
      entityId: req.organizationId!,
      status:
        status && status !== DELETED_TEMPLATE_STATUS ? status : { not: DELETED_TEMPLATE_STATUS },
      ...(search ? { name: { contains: search } } : {}),
    },
    include: { _count: { select: { lines: true } } },
    orderBy: { name: "asc" },
  });
  res.json({
    success: true,
    data: rows.map((row) => serializeSalaryTemplate(row, { lineCount: row._count.lines })),
  });
});

router.post("/", ...manage, async (req: AuthedRequest, res) => {
  const parsed = templateSchema.safeParse(req.body);
  if (!parsed.success) {
    res
      .status(400)
      .json({ success: false, message: parsed.error.issues[0]?.message ?? "Invalid." });
    return;
  }

  const org = await prisma.organization.findUnique({
    where: { id: req.organizationId! },
    select: { currency: true },
  });
  const nameKey = normalizeNameKey(parsed.data.name);
  const existing = await prisma.salaryTemplate.findFirst({
    where: { entityId: req.organizationId!, nameKey },
  });
  if (existing) {
    res.status(409).json({ success: false, message: "Template name already exists." });
    return;
  }

  const lines = parsed.data.lines ?? [];
  if (lines.length) {
    const validationLines = await loadValidationLines(req.organizationId!, lines);
    const missing = validationLines.filter(
      (l) => l.componentStatus === "inactive" && !l.componentName,
    );
    // ensure all component ids exist
    for (const line of lines) {
      const found = await prisma.salaryComponent.findFirst({
        where: { id: line.componentId, entityId: req.organizationId!, deletedAt: null },
      });
      if (!found) {
        res
          .status(400)
          .json({ success: false, message: "Unknown salary component in template lines." });
        return;
      }
      if (found.status !== "active") {
        res.status(400).json({
          success: false,
          code: "template_component_inactive",
          message: `${found.name} is inactive.`,
        });
        return;
      }
    }
    void missing;
  }

  const status = parsed.data.status === "active" ? "draft" : (parsed.data.status ?? "draft");
  const row = await prisma.salaryTemplate.create({
    data: {
      entityId: req.organizationId!,
      name: parsed.data.name,
      nameKey,
      documentTitle: parsed.data.documentTitle ?? null,
      description: parsed.data.description ?? null,
      currency: (parsed.data.currency ?? org?.currency ?? "INR").toUpperCase(),
      salaryGradeId: parsed.data.salaryGradeId ?? null,
      status,
      lines: lines.length
        ? {
            create: lines.map((line, index) => ({
              componentId: line.componentId,
              calculationMethod: line.calculationMethod,
              percent: line.percent ?? null,
              amount: line.amount ?? null,
              formula: line.formula?.trim() ? line.formula.trim() : null,
              referenceComponentId: line.referenceComponentId ?? null,
              sortOrder: line.sortOrder ?? index,
            })),
          }
        : undefined,
    },
    include: templateInclude,
  });

  await writeAuditLog(prisma, {
    organizationId: req.organizationId!,
    actorUserId: req.user!.id,
    actorName: actorDisplayName(req.user!),
    action: "CREATE",
    entityType: "salary_template",
    entityId: row.id,
    module: "payroll",
    feature: "salary_structure",
    description: `Created salary template ${row.name}.`,
  });

  res.status(201).json({ success: true, data: serializeSalaryTemplate(row) });
});

router.get("/:id", ...read, async (req: AuthedRequest, res) => {
  const row = await prisma.salaryTemplate.findFirst({
    where: {
      id: paramId(req.params.id),
      entityId: req.organizationId!,
      status: { not: DELETED_TEMPLATE_STATUS },
    },
    include: templateInclude,
  });
  if (!row) {
    res.status(404).json({ success: false, message: "Template not found." });
    return;
  }
  res.json({ success: true, data: serializeSalaryTemplate(row) });
});

router.put("/:id", ...manage, async (req: AuthedRequest, res) => {
  const parsed = templateSchema.safeParse(req.body);
  if (!parsed.success) {
    res
      .status(400)
      .json({ success: false, message: parsed.error.issues[0]?.message ?? "Invalid." });
    return;
  }
  const existing = await prisma.salaryTemplate.findFirst({
    where: {
      id: paramId(req.params.id),
      entityId: req.organizationId!,
      status: { not: DELETED_TEMPLATE_STATUS },
    },
    include: { lines: true },
  });
  if (!existing) {
    res.status(404).json({ success: false, message: "Template not found." });
    return;
  }

  const nameKey = normalizeNameKey(parsed.data.name);
  const clash = await prisma.salaryTemplate.findFirst({
    where: { entityId: req.organizationId!, nameKey, NOT: { id: existing.id } },
  });
  if (clash) {
    res.status(409).json({ success: false, message: "Template name already exists." });
    return;
  }

  const lines = parsed.data.lines;
  if (lines) {
    for (const line of lines) {
      const found = await prisma.salaryComponent.findFirst({
        where: { id: line.componentId, entityId: req.organizationId!, deletedAt: null },
      });
      if (!found) {
        res
          .status(400)
          .json({ success: false, message: "Unknown salary component in template lines." });
        return;
      }
      // Allow inactive components already on template; block newly added inactive
      const alreadyOnTemplate = existing.lines.some((l) => l.componentId === line.componentId);
      if (!alreadyOnTemplate && found.status !== "active") {
        res.status(400).json({
          success: false,
          code: "template_component_inactive",
          message: `${found.name} is inactive and cannot be added.`,
        });
        return;
      }
    }
  }

  const wasActive = existing.status === "active";

  if (wasActive && lines) {
    const sampleCtc = parsed.data.sampleCtc;
    if (!sampleCtc || !Number.isFinite(sampleCtc) || sampleCtc <= 0) {
      res.status(400).json({
        success: false,
        code: "sample_ctc_required",
        message: "Provide a positive sampleCtc to re-validate an active template before saving.",
      });
      return;
    }
    const validationLines = await loadValidationLines(req.organizationId!, lines);
    const result = validateTemplateLines(validationLines, {
      tdsId: salaryTdsId(req.organizationId!),
      sampleCtc,
      requireActiveComponents: true,
    });
    if (!result.ok) {
      res.status(400).json({
        success: false,
        code: result.errors[0]?.code ?? "template_invalid",
        message: result.errors[0]?.message ?? "Template validation failed.",
        errors: result.errors,
      });
      return;
    }
  }

  const row = await prisma.$transaction(async (tx) => {
    if (lines) {
      await tx.salaryTemplateLine.deleteMany({ where: { templateId: existing.id } });
      if (lines.length) {
        await tx.salaryTemplateLine.createMany({
          data: lines.map((line, index) => ({
            templateId: existing.id,
            componentId: line.componentId,
            calculationMethod: line.calculationMethod,
            percent: line.percent ?? null,
            amount: line.amount ?? null,
            formula: line.formula?.trim() ? line.formula.trim() : null,
            referenceComponentId: line.referenceComponentId ?? null,
            sortOrder: line.sortOrder ?? index,
          })),
        });
      }
    }

    return tx.salaryTemplate.update({
      where: { id: existing.id, status: { not: DELETED_TEMPLATE_STATUS } },
      data: {
        name: parsed.data.name,
        nameKey,
        documentTitle:
          parsed.data.documentTitle === undefined
            ? existing.documentTitle
            : parsed.data.documentTitle,
        description: parsed.data.description ?? null,
        currency: parsed.data.currency ? parsed.data.currency.toUpperCase() : existing.currency,
        salaryGradeId:
          parsed.data.salaryGradeId === undefined
            ? existing.salaryGradeId
            : parsed.data.salaryGradeId,
        version: wasActive && lines ? existing.version + 1 : existing.version,
        // Active templates stay active only after re-validation above.
        status: existing.status,
      },
      include: templateInclude,
    });
  });

  await writeAuditLog(prisma, {
    organizationId: req.organizationId!,
    actorUserId: req.user!.id,
    actorName: actorDisplayName(req.user!),
    action: "UPDATE",
    entityType: "salary_template",
    entityId: row.id,
    module: "payroll",
    feature: "salary_structure",
    description: `Updated salary template ${row.name}.`,
    ...snapshotDiff(
      { name: existing.name, version: existing.version, documentTitle: existing.documentTitle },
      { name: row.name, version: row.version, documentTitle: row.documentTitle },
    ),
  });

  res.json({ success: true, data: serializeSalaryTemplate(row) });
});

router.post("/:id/validate", ...manage, async (req: AuthedRequest, res) => {
  const sampleCtc = Number(req.body?.sampleCtc);
  if (!Number.isFinite(sampleCtc) || sampleCtc <= 0) {
    res.status(400).json({
      success: false,
      message: "Provide a positive sampleCtc to validate this template.",
    });
    return;
  }
  const row = await prisma.salaryTemplate.findFirst({
    where: {
      id: paramId(req.params.id),
      entityId: req.organizationId!,
      status: { not: DELETED_TEMPLATE_STATUS },
    },
    include: templateInclude,
  });
  if (!row) {
    res.status(404).json({ success: false, message: "Template not found." });
    return;
  }

  const lines = row.lines.map((line) => ({
    componentId: line.componentId,
    calculationMethod: line.calculationMethod as (typeof CALCULATION_METHODS)[number],
    percent: decimalToNumber(line.percent),
    amount: decimalToNumber(line.amount),
    formula: line.formula,
    referenceComponentId: line.referenceComponentId,
    sortOrder: line.sortOrder,
  }));
  const validationLines = await loadValidationLines(req.organizationId!, lines);
  const result = validateTemplateLines(validationLines, {
    tdsId: salaryTdsId(req.organizationId!),
    sampleCtc,
    requireActiveComponents: true,
  });

  res.json({
    success: true,
    data: {
      ok: result.ok,
      errors: result.errors,
      sampleCtc,
      preview: result.preview?.ok
        ? {
            allocationTotal: result.preview.allocationTotal,
            lines: result.preview.lines.map((l) => ({
              componentId: l.componentId,
              componentName: l.componentName,
              componentType: l.componentType,
              annualAmount: l.annualAmount,
            })),
          }
        : null,
    },
  });
});

router.post("/:id/activate", ...manage, async (req: AuthedRequest, res) => {
  const sampleCtc = Number(req.body?.sampleCtc);
  if (!Number.isFinite(sampleCtc) || sampleCtc <= 0) {
    res.status(400).json({
      success: false,
      message: "Provide a positive sampleCtc to activate this template.",
    });
    return;
  }
  const row = await prisma.salaryTemplate.findFirst({
    where: {
      id: paramId(req.params.id),
      entityId: req.organizationId!,
      status: { not: DELETED_TEMPLATE_STATUS },
    },
    include: templateInclude,
  });
  if (!row) {
    res.status(404).json({ success: false, message: "Template not found." });
    return;
  }

  const lines = row.lines.map((line) => ({
    componentId: line.componentId,
    calculationMethod: line.calculationMethod as (typeof CALCULATION_METHODS)[number],
    percent: decimalToNumber(line.percent),
    amount: decimalToNumber(line.amount),
    formula: line.formula,
    referenceComponentId: line.referenceComponentId,
    sortOrder: line.sortOrder,
  }));
  const validationLines = await loadValidationLines(req.organizationId!, lines);
  const result = validateTemplateLines(validationLines, {
    tdsId: salaryTdsId(req.organizationId!),
    sampleCtc,
    requireActiveComponents: true,
  });
  if (!result.ok) {
    res.status(400).json({
      success: false,
      code: result.errors[0]?.code ?? "template_invalid",
      message: result.errors[0]?.message ?? "Template validation failed.",
      errors: result.errors,
    });
    return;
  }

  const updated = await prisma.salaryTemplate.update({
    where: { id: row.id, status: { not: DELETED_TEMPLATE_STATUS } },
    data: { status: "active" },
    include: templateInclude,
  });

  await writeAuditLog(prisma, {
    organizationId: req.organizationId!,
    actorUserId: req.user!.id,
    actorName: actorDisplayName(req.user!),
    action: "CONFIGURATION_CHANGE",
    entityType: "salary_template",
    entityId: updated.id,
    module: "payroll",
    feature: "salary_structure",
    description: `Activated salary template ${updated.name}.`,
  });

  res.json({ success: true, data: serializeSalaryTemplate(updated) });
});

router.patch("/:id/status", ...manage, async (req: AuthedRequest, res) => {
  const parsed = z.object({ status: z.enum(["active", "inactive", "draft"]) }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ success: false, message: "Invalid status." });
    return;
  }
  const existing = await prisma.salaryTemplate.findFirst({
    where: {
      id: paramId(req.params.id),
      entityId: req.organizationId!,
      status: { not: DELETED_TEMPLATE_STATUS },
    },
    include: templateInclude,
  });
  if (!existing) {
    res.status(404).json({ success: false, message: "Template not found." });
    return;
  }

  if (parsed.data.status === "active") {
    res.status(400).json({
      success: false,
      message: "Use the activate endpoint to activate a template after validation.",
    });
    return;
  }

  const updated = await prisma.salaryTemplate.update({
    where: { id: existing.id, status: { not: DELETED_TEMPLATE_STATUS } },
    data: { status: parsed.data.status },
    include: templateInclude,
  });

  await writeAuditLog(prisma, {
    organizationId: req.organizationId!,
    actorUserId: req.user!.id,
    actorName: actorDisplayName(req.user!),
    action: parsed.data.status === "inactive" ? "DISABLE" : "UPDATE",
    entityType: "salary_template",
    entityId: updated.id,
    module: "payroll",
    feature: "salary_structure",
    description: `Set salary template ${updated.name} to ${updated.status}.`,
  });

  res.json({ success: true, data: serializeSalaryTemplate(updated) });
});

router.delete("/:id", ...manage, async (req: AuthedRequest, res) => {
  const entityId = req.organizationId!;
  const id = paramId(req.params.id);
  const result = await prisma.$transaction(async (tx) => {
    await lockSalaryTemplate(tx, entityId, id);
    const existing = await tx.salaryTemplate.findFirst({
      where: { id, entityId, status: { not: DELETED_TEMPLATE_STATUS } },
    });
    if (!existing) return null;

    const assignmentScope = { entityId, templateId: id };
    const activeAssignments = await tx.employeeCompensation.count({
      where: {
        ...assignmentScope,
        ...templateAssignmentsOn(parseDateOnly(toDateOnly(new Date()))!),
      },
    });
    if (activeAssignments) return { activeAssignments };

    const historyCount = await tx.employeeCompensation.count({ where: assignmentScope });
    if (historyCount) {
      // CTC versions retain their own template and component snapshots. The remaining
      // row provides the document title and satisfies the historical foreign key.
      await tx.salaryTemplateLine.deleteMany({ where: { templateId: id } });
      await tx.salaryTemplate.update({
        where: { id },
        data: { status: DELETED_TEMPLATE_STATUS, nameKey: `deleted:${id}` },
      });
    } else {
      await tx.salaryTemplate.delete({ where: { id } });
    }
    await writeAuditLog(tx, {
      organizationId: entityId,
      actorUserId: req.user!.id,
      actorName: actorDisplayName(req.user!),
      action: "DELETE",
      entityType: "salary_template",
      entityId: id,
      module: "payroll",
      feature: "salary_structure",
      description: `Deleted salary template ${existing.name}.`,
    });
    return { deleted: existing };
  });
  if (!result) {
    res.status(404).json({ success: false, message: "Template not found." });
    return;
  }
  if (result.activeAssignments) {
    res.status(409).json({
      success: false,
      code: "template_in_use",
      message: "Reassign employees with current or scheduled CTC before deleting this template.",
      data: { assignmentCount: result.activeAssignments },
    });
    return;
  }

  res.json({ success: true, data: { id } });
});

export default router;
