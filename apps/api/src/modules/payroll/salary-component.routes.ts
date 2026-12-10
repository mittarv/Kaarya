import { Router } from "express";
import { z } from "zod";
import { actorDisplayName, snapshotDiff, writeAuditLog } from "../../lib/audit.js";
import { normalizeNameKey } from "../../lib/names.js";
import { Prisma, prisma } from "../../lib/prisma.js";
import {
  requireAuth,
  requireAnyPermission,
  requirePermission,
  type AuthedRequest,
} from "../../middleware/auth.js";
import { requireModuleEnabled } from "../../middleware/module-enabled.js";
import {
  CALCULATION_METHODS,
  COMPONENT_APPLIES_IN,
  COMPONENT_TYPES,
  PAY_FREQUENCIES,
} from "./calculation-engine.js";
import { COMPONENT_STATUSES, decimalToNumber } from "./payroll.helpers.js";
import { serializeSalaryComponent } from "./serialize-payroll.js";

const router = Router();
const payrollOn = requireModuleEnabled("payroll");
const read = [
  requireAuth,
  requireAnyPermission(
    "compensation.components.manage",
    "compensation.templates.manage",
    "compensation.view",
  ),
  payrollOn,
] as const;
const manage = [
  requireAuth,
  requirePermission("compensation.components.manage"),
  payrollOn,
] as const;

const componentSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    code: z.string().trim().max(64).optional().nullable(),
    componentType: z.enum(COMPONENT_TYPES),
    calculationMethod: z.enum(CALCULATION_METHODS),
    defaultPercent: z.number().min(0).max(100).optional().nullable(),
    defaultAmount: z.number().min(0).optional().nullable(),
    defaultFormula: z.string().trim().max(500).optional().nullable(),
    appliesIn: z.enum(COMPONENT_APPLIES_IN).optional(),
    taxable: z.boolean().optional(),
    payFrequency: z.enum(PAY_FREQUENCIES).optional(),
    status: z.enum(COMPONENT_STATUSES).optional(),
    sortOrder: z.number().int().min(0).max(10_000).optional(),
    description: z.string().trim().max(500).optional().nullable(),
  })
  .superRefine((value, ctx) => {
    if (value.payFrequency === "once" && value.componentType !== "earning") {
      ctx.addIssue({
        code: "custom",
        message: "Only earning components can be paid once.",
        path: ["payFrequency"],
      });
    }
    if (value.appliesIn === "payroll" && value.componentType !== "deduction") {
      ctx.addIssue({
        code: "custom",
        message: "Payroll-only items must be deductions (e.g. Professional Tax or TDS).",
        path: ["appliesIn"],
      });
    }
    if (
      value.appliesIn === "payroll" &&
      (value.calculationMethod === "remaining_of_ctc" ||
        value.calculationMethod === "remaining_of_gross")
    ) {
      ctx.addIssue({
        code: "custom",
        message: "Payroll-only deductions cannot use a balance/remaining method.",
        path: ["calculationMethod"],
      });
    }
    if (value.calculationMethod === "custom_formula" && !value.defaultFormula?.trim()) {
      // Defaults are optional on the catalog; templates still require a formula.
    }
  });

const paramId = (value: string | string[] | undefined) => String(value ?? "");

router.get("/", ...read, async (req: AuthedRequest, res) => {
  const status = typeof req.query.status === "string" ? req.query.status : undefined;
  const componentType =
    typeof req.query.componentType === "string" ? req.query.componentType : undefined;
  const appliesIn = typeof req.query.appliesIn === "string" ? req.query.appliesIn : undefined;
  const search = typeof req.query.search === "string" ? req.query.search.trim() : "";

  const rows = await prisma.salaryComponent.findMany({
    where: {
      entityId: req.organizationId!,
      ...(status ? { status } : {}),
      ...(componentType ? { componentType } : {}),
      ...(appliesIn === "structure" || appliesIn === "payroll" ? { appliesIn } : {}),
      ...(search
        ? {
            OR: [{ name: { contains: search } }, { code: { contains: search } }],
          }
        : {}),
    },
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
  });
  res.json({ success: true, data: rows.map(serializeSalaryComponent) });
});

router.post("/", ...manage, async (req: AuthedRequest, res) => {
  const parsed = componentSchema.safeParse(req.body);
  if (!parsed.success) {
    res
      .status(400)
      .json({ success: false, message: parsed.error.issues[0]?.message ?? "Invalid." });
    return;
  }
  const nameKey = normalizeNameKey(parsed.data.name);
  const code = parsed.data.code?.trim() ? parsed.data.code.trim() : null;
  const codeKey = code ? normalizeNameKey(code) : null;

  const existing = await prisma.salaryComponent.findFirst({
    where: { entityId: req.organizationId!, nameKey },
  });
  if (existing) {
    res
      .status(409)
      .json({ success: false, code: "component_name_exists", message: "Name already exists." });
    return;
  }

  const row = await prisma.salaryComponent.create({
    data: {
      entityId: req.organizationId!,
      name: parsed.data.name,
      nameKey,
      code,
      codeKey,
      componentType: parsed.data.componentType,
      calculationMethod: parsed.data.calculationMethod,
      defaultPercent: parsed.data.defaultPercent ?? null,
      defaultAmount: parsed.data.defaultAmount ?? null,
      defaultFormula: parsed.data.defaultFormula?.trim() ? parsed.data.defaultFormula.trim() : null,
      appliesIn: parsed.data.appliesIn ?? "structure",
      taxable: parsed.data.taxable ?? parsed.data.componentType === "earning",
      payFrequency: parsed.data.payFrequency ?? "monthly",
      status: parsed.data.status ?? "active",
      sortOrder: parsed.data.sortOrder ?? 0,
      description: parsed.data.description ?? null,
    },
  });

  await writeAuditLog(prisma, {
    organizationId: req.organizationId!,
    actorUserId: req.user!.id,
    actorName: actorDisplayName(req.user!),
    action: "CREATE",
    entityType: "salary_component",
    entityId: row.id,
    module: "payroll",
    feature: "salary_structure",
    description: `Created salary component ${row.name}.`,
  });

  res.status(201).json({ success: true, data: serializeSalaryComponent(row) });
});

router.get("/:id", ...read, async (req: AuthedRequest, res) => {
  const row = await prisma.salaryComponent.findFirst({
    where: { id: paramId(req.params.id), entityId: req.organizationId! },
  });
  if (!row) {
    res.status(404).json({ success: false, message: "Component not found." });
    return;
  }
  res.json({ success: true, data: serializeSalaryComponent(row) });
});

router.put("/:id", ...manage, async (req: AuthedRequest, res) => {
  const parsed = componentSchema.safeParse(req.body);
  if (!parsed.success) {
    res
      .status(400)
      .json({ success: false, message: parsed.error.issues[0]?.message ?? "Invalid." });
    return;
  }
  const existing = await prisma.salaryComponent.findFirst({
    where: { id: paramId(req.params.id), entityId: req.organizationId! },
  });
  if (!existing) {
    res.status(404).json({ success: false, message: "Component not found." });
    return;
  }

  const nameKey = normalizeNameKey(parsed.data.name);
  const clash = await prisma.salaryComponent.findFirst({
    where: {
      entityId: req.organizationId!,
      nameKey,
      NOT: { id: existing.id },
    },
  });
  if (clash) {
    res
      .status(409)
      .json({ success: false, code: "component_name_exists", message: "Name already exists." });
    return;
  }

  const code = parsed.data.code?.trim() ? parsed.data.code.trim() : null;
  const row = await prisma.salaryComponent.update({
    where: { id: existing.id },
    data: {
      name: parsed.data.name,
      nameKey,
      code,
      codeKey: code ? normalizeNameKey(code) : null,
      componentType: parsed.data.componentType,
      calculationMethod: parsed.data.calculationMethod,
      defaultPercent: parsed.data.defaultPercent ?? null,
      defaultAmount: parsed.data.defaultAmount ?? null,
      defaultFormula: parsed.data.defaultFormula?.trim() ? parsed.data.defaultFormula.trim() : null,
      appliesIn: parsed.data.appliesIn ?? existing.appliesIn ?? "structure",
      taxable: parsed.data.taxable ?? existing.taxable,
      payFrequency: parsed.data.payFrequency ?? existing.payFrequency,
      status: parsed.data.status ?? existing.status,
      sortOrder: parsed.data.sortOrder ?? existing.sortOrder,
      description: parsed.data.description ?? null,
    },
  });

  await writeAuditLog(prisma, {
    organizationId: req.organizationId!,
    actorUserId: req.user!.id,
    actorName: actorDisplayName(req.user!),
    action: "UPDATE",
    entityType: "salary_component",
    entityId: row.id,
    module: "payroll",
    feature: "salary_structure",
    description: `Updated salary component ${row.name}.`,
    ...snapshotDiff(
      {
        name: existing.name,
        componentType: existing.componentType,
        status: existing.status,
        defaultAmount: decimalToNumber(existing.defaultAmount),
      },
      {
        name: row.name,
        componentType: row.componentType,
        status: row.status,
        defaultAmount: decimalToNumber(row.defaultAmount),
      },
    ),
  });

  res.json({ success: true, data: serializeSalaryComponent(row) });
});

router.patch("/:id/status", ...manage, async (req: AuthedRequest, res) => {
  const parsed = z.object({ status: z.enum(COMPONENT_STATUSES) }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ success: false, message: "Invalid status." });
    return;
  }
  const existing = await prisma.salaryComponent.findFirst({
    where: { id: paramId(req.params.id), entityId: req.organizationId! },
  });
  if (!existing) {
    res.status(404).json({ success: false, message: "Component not found." });
    return;
  }
  const row = await prisma.salaryComponent.update({
    where: { id: existing.id },
    data: { status: parsed.data.status },
  });
  await writeAuditLog(prisma, {
    organizationId: req.organizationId!,
    actorUserId: req.user!.id,
    actorName: actorDisplayName(req.user!),
    action: parsed.data.status === "active" ? "ENABLE" : "DISABLE",
    entityType: "salary_component",
    entityId: row.id,
    module: "payroll",
    feature: "salary_structure",
    description: `Set salary component ${row.name} to ${row.status}.`,
  });
  res.json({ success: true, data: serializeSalaryComponent(row) });
});

router.delete("/:id", ...manage, async (req: AuthedRequest, res) => {
  const entityId = req.organizationId!;
  const respondInUse = (message: string) =>
    res.status(409).json({ success: false, code: "component_in_use", message });

  try {
    const result = await prisma.$transaction(async (tx) => {
      const existing = await tx.salaryComponent.findFirst({
        where: { id: paramId(req.params.id), entityId },
      });
      if (!existing) return null;

      const [templateUse, compensationUse, templateReferences, compensationReferences] =
        await Promise.all([
          tx.salaryTemplateLine.count({
            where: { componentId: existing.id, template: { entityId } },
          }),
          tx.employeeCompensationLine.count({
            where: { componentId: existing.id, compensation: { entityId } },
          }),
          tx.salaryTemplateLine.count({
            where: { referenceComponentId: existing.id, template: { entityId } },
          }),
          tx.employeeCompensationLine.count({
            where: { referenceComponentId: existing.id, compensation: { entityId } },
          }),
        ]);
      const dependencies = [
        templateUse > 0 ? "salary template lines" : null,
        compensationUse > 0 ? "employee CTC versions (including history)" : null,
        templateReferences > 0 || compensationReferences > 0
          ? "component calculation references"
          : null,
      ].filter(Boolean);
      if (dependencies.length) return { dependencies };

      await tx.salaryComponent.delete({ where: { id: existing.id } });
      await writeAuditLog(tx, {
        organizationId: entityId,
        actorUserId: req.user!.id,
        actorName: actorDisplayName(req.user!),
        action: "DELETE",
        entityType: "salary_component",
        entityId: existing.id,
        module: "payroll",
        feature: "salary_structure",
        description: `Deleted salary component ${existing.name}.`,
      });
      return { deleted: existing };
    });

    if (!result) {
      res.status(404).json({ success: false, message: "Component not found." });
      return;
    }
    if (result.dependencies) {
      respondInUse(
        `This component is used by ${result.dependencies.join(", ")}. Deactivate it to keep those records.`,
      );
      return;
    }
    res.json({ success: true, data: serializeSalaryComponent(result.deleted) });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2003") {
      respondInUse(
        "This component has dependent records. Refresh the component list and check its usage.",
      );
      return;
    }
    throw error;
  }
});

export default router;
