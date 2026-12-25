import { Router, type Response } from "express";
import { z } from "zod";
import { actorDisplayName, snapshotDiff, writeAuditLog } from "../../lib/audit.js";
import { normalizeNameKey } from "../../lib/names.js";
import { prisma, type Prisma } from "../../lib/prisma.js";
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
  lineRefResolver,
} from "./calculation-engine.js";
import { checkFormula, formulaReferences } from "./formula-eval.js";
import { COMPONENT_STATUSES, DELETED_TEMPLATE_STATUS, decimalToNumber } from "./payroll.helpers.js";
import {
  professionalTaxId,
  professionalTaxSchema,
  professionalTaxSlabsFor,
  professionalTaxStateFor,
} from "./professional-tax.js";
import { serializeSalaryComponent } from "./serialize-payroll.js";

import {
  currentTaxYear,
  salaryTdsId,
  tdsSettingsFor,
  tdsSettingsSchema,
  taxYearLabel,
} from "./salary-tds.js";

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
    referenceComponentId: z.string().trim().min(1).max(64).optional().nullable(),
    appliesIn: z.enum(COMPONENT_APPLIES_IN).optional(),
    appliesToAll: z.boolean().optional(),
    variablePay: z.boolean().optional(),
    prorate: z.boolean().optional(),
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
    if (value.variablePay && value.componentType !== "earning") {
      ctx.addIssue({
        code: "custom",
        message: "Only an earning can be variable pay.",
        path: ["variablePay"],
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
    if (
      value.appliesIn === "payroll" &&
      value.calculationMethod === "percent_of_component" &&
      !value.referenceComponentId
    ) {
      ctx.addIssue({
        code: "custom",
        message: "Choose which component this percentage is taken from.",
        path: ["referenceComponentId"],
      });
    }
    if (
      value.appliesToAll === false &&
      (value.calculationMethod === "remaining_of_ctc" ||
        value.calculationMethod === "remaining_of_gross")
    ) {
      ctx.addIssue({
        code: "custom",
        message: "A balance component pays everyone, so it cannot be optional.",
        path: ["appliesToAll"],
      });
    }
  });

type ComponentInput = z.infer<typeof componentSchema>;
type Db = Prisma.TransactionClient | typeof prisma;

type BuiltIn = {
  id: string;
  name: string;
  nameKey: string;
  appliesIn: string;
  description: string;
};

/** Items payroll works out by itself. Every organization has them, switched off to start with. */
const builtIns = (entityId: string): { tds: BuiltIn; professionalTax: BuiltIn } => {
  const tds = salaryTdsId(entityId);
  const professionalTax = professionalTaxId(entityId);
  return {
    tds: {
      id: tds,
      name: "TDS (India)",
      nameKey: "system:india-salary-tds:" + tds,
      appliesIn: "structure",
      description: "Income tax on salary, worked out on each payslip from the tax slabs.",
    },
    professionalTax: {
      id: professionalTax,
      name: "Professional Tax (India)",
      nameKey: "system:professional-tax:" + professionalTax,
      appliesIn: "payroll",
      description: "State tax on salary, taken every month from the slabs for that month's gross.",
    },
  };
};

const paramId = (value: string | string[] | undefined) => String(value ?? "");
const live = { deletedAt: null } as const;

/** Codes and names a formula may use: every live component except `exceptId`. */
const knownFormulaNames = async (db: Db, entityId: string, exceptId?: string) => {
  const rows = await db.salaryComponent.findMany({
    where: { entityId, ...live, ...(exceptId ? { NOT: { id: exceptId } } : {}) },
    select: { name: true, code: true },
  });
  return rows.flatMap((row) => (row.code ? [row.name, row.code] : [row.name]));
};

type FieldFailure = { status: number; code: string; message: string };

/** Formula and base-component checks that need the catalog. */
const checkCatalogFields = async (
  entityId: string,
  input: ComponentInput,
  selfId?: string,
): Promise<FieldFailure | null> => {
  if (input.calculationMethod === "custom_formula" && input.defaultFormula?.trim()) {
    const checked = checkFormula(
      input.defaultFormula,
      await knownFormulaNames(prisma, entityId, selfId),
    );
    if (!checked.ok) return { status: 400, code: checked.code, message: checked.message };
  }
  if (input.referenceComponentId) {
    if (input.referenceComponentId === selfId) {
      return {
        status: 400,
        code: "component_reference_self",
        message: "A component cannot be a percentage of itself.",
      };
    }
    const base = await prisma.salaryComponent.findFirst({
      where: { id: input.referenceComponentId, entityId, ...live },
      select: { id: true },
    });
    if (!base) {
      return {
        status: 400,
        code: "component_reference_missing",
        message: "The component this percentage is taken from no longer exists.",
      };
    }
  }
  return null;
};

type UsageTarget = { id: string; name: string; code: string | null };
type FormulaUser = { kind: "template" | "component"; id: string; name: string };

const namesComponent = (formula: string | null, target: UsageTarget) => {
  if (!formula) return false;
  const resolve = lineRefResolver([
    { componentId: target.id, componentName: target.name, code: target.code },
  ]);
  return formulaReferences(formula).some((ref) => resolve(ref) === target.id);
};

/** Live template lines and components whose formula or base is this component. */
const findFormulaUsers = async (
  db: Db,
  entityId: string,
  target: UsageTarget,
): Promise<FormulaUser[]> => {
  const [templateLines, components] = await Promise.all([
    db.salaryTemplateLine.findMany({
      where: {
        formula: { not: null },
        template: { entityId, status: { not: DELETED_TEMPLATE_STATUS } },
        NOT: { componentId: target.id },
      },
      select: {
        formula: true,
        component: { select: { name: true } },
        template: { select: { id: true, name: true } },
      },
    }),
    db.salaryComponent.findMany({
      where: {
        entityId,
        ...live,
        NOT: { id: target.id },
        OR: [{ defaultFormula: { not: null } }, { referenceComponentId: target.id }],
      },
      select: { id: true, name: true, defaultFormula: true, referenceComponentId: true },
    }),
  ]);
  return [
    ...templateLines
      .filter((line) => namesComponent(line.formula, target))
      .map((line) => ({
        kind: "template" as const,
        id: line.template.id,
        name: `${line.template.name}: ${line.component.name}`,
      })),
    ...components
      .filter(
        (row) =>
          row.referenceComponentId === target.id || namesComponent(row.defaultFormula, target),
      )
      .map((row) => ({ kind: "component" as const, id: row.id, name: row.name })),
  ];
};

/** Everything that would break if this component went away. History does not count. */
const findComponentUsage = async (db: Db, entityId: string, target: UsageTarget) => {
  const [templateLines, compensationLines, formulas, draftItems] = await Promise.all([
    db.salaryTemplateLine.findMany({
      where: {
        template: { entityId, status: { not: DELETED_TEMPLATE_STATUS } },
        OR: [{ componentId: target.id }, { referenceComponentId: target.id }],
      },
      select: { template: { select: { id: true, name: true } } },
    }),
    db.employeeCompensationLine.findMany({
      where: {
        OR: [{ componentId: target.id }, { referenceComponentId: target.id }],
        compensation: { entityId, status: { in: ["current", "scheduled"] } },
      },
      select: {
        compensation: {
          select: {
            id: true,
            membershipId: true,
            membership: { select: { user: { select: { firstName: true, lastName: true } } } },
          },
        },
      },
    }),
    findFormulaUsers(db, entityId, target),
    // Draft payslips recalculate from live components, so deleting would drop this pay or deduction.
    db.payslipItem.findMany({
      where: { componentId: target.id, payslip: { entityId, status: "draft" } },
      select: {
        payslip: { select: { run: { select: { id: true, periodYear: true, periodMonth: true } } } },
      },
    }),
  ]);
  const runs = [
    ...new Map(draftItems.map(({ payslip }) => [payslip.run.id, payslip.run])).values(),
  ];
  const templates = [
    ...new Map(templateLines.map((line) => [line.template.id, line.template])).values(),
  ];
  const employees = [
    ...new Map(
      compensationLines.map(({ compensation }) => [
        compensation.id,
        {
          membershipId: compensation.membershipId,
          compensationId: compensation.id,
          name:
            [compensation.membership.user.firstName, compensation.membership.user.lastName]
              .filter(Boolean)
              .join(" ") || "Employee",
        },
      ]),
    ).values(),
  ];
  return { templates, employees, formulas, runs };
};

const usageMessage = (usage: {
  templates: unknown[];
  employees: unknown[];
  formulas: unknown[];
  runs: unknown[];
}) => {
  const parts = [
    usage.templates.length ? `${usage.templates.length} template(s)` : null,
    usage.employees.length ? `${usage.employees.length} current or scheduled salary(ies)` : null,
    usage.formulas.length ? `${usage.formulas.length} formula(s) or base(s)` : null,
    usage.runs.length ? `${usage.runs.length} draft payroll run(s)` : null,
  ].filter(Boolean);
  return `This component is used by ${parts.join(", ")}. Remove it from these, then delete again. Past salaries and payslips keep it.`;
};

router.get("/", ...read, async (req: AuthedRequest, res) => {
  const status = typeof req.query.status === "string" ? req.query.status : undefined;
  const componentType =
    typeof req.query.componentType === "string" ? req.query.componentType : undefined;
  const appliesIn = typeof req.query.appliesIn === "string" ? req.query.appliesIn : undefined;
  const search = typeof req.query.search === "string" ? req.query.search.trim() : "";

  const entityId = req.organizationId!;
  const items = Object.values(builtIns(entityId));
  const found = await prisma.salaryComponent.count({
    where: { entityId, id: { in: items.map((item) => item.id) } },
  });
  if (found < items.length) {
    await prisma.salaryComponent.createMany({
      skipDuplicates: true,
      data: items.map((item) => ({
        ...item,
        entityId,
        componentType: "deduction",
        calculationMethod: "fixed",
        defaultAmount: 0,
        taxable: false,
        appliesToAll: true,
        status: "inactive",
      })),
    });
  }
  const rows = await prisma.salaryComponent.findMany({
    where: {
      entityId: req.organizationId!,
      ...live,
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

const validateFormulaSchema = z.object({
  formula: z.string().max(500),
  componentId: z.string().max(64).optional().nullable(),
});

router.post("/validate-formula", ...manage, async (req: AuthedRequest, res) => {
  const parsed = validateFormulaSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ success: false, message: "Enter a formula." });
    return;
  }
  const checked = checkFormula(
    parsed.data.formula,
    await knownFormulaNames(prisma, req.organizationId!, parsed.data.componentId ?? undefined),
  );
  res.json({
    success: true,
    data: checked.ok
      ? { ok: true, sample: checked.value }
      : { ok: false, code: checked.code, message: checked.message },
  });
});

const componentData = (input: ComponentInput) => ({
  name: input.name,
  componentType: input.componentType,
  calculationMethod: input.calculationMethod,
  defaultPercent: input.defaultPercent ?? null,
  defaultAmount: input.defaultAmount ?? null,
  defaultFormula: input.defaultFormula?.trim() ? input.defaultFormula.trim() : null,
  referenceComponentId:
    input.calculationMethod === "percent_of_component"
      ? (input.referenceComponentId ?? null)
      : null,
  description: input.description ?? null,
});

router.post("/", ...manage, async (req: AuthedRequest, res) => {
  const parsed = componentSchema.safeParse(req.body);
  if (!parsed.success) {
    res
      .status(400)
      .json({ success: false, message: parsed.error.issues[0]?.message ?? "Invalid." });
    return;
  }
  const entityId = req.organizationId!;
  const nameKey = normalizeNameKey(parsed.data.name);
  const code = parsed.data.code?.trim() ? parsed.data.code.trim() : null;
  const codeKey = code ? normalizeNameKey(code) : null;

  const existing = await prisma.salaryComponent.findFirst({
    where: { entityId, nameKey },
  });
  if (existing) {
    res
      .status(409)
      .json({ success: false, code: "component_name_exists", message: "Name already exists." });
    return;
  }
  const invalid = await checkCatalogFields(entityId, parsed.data);
  if (invalid) {
    res
      .status(invalid.status)
      .json({ success: false, code: invalid.code, message: invalid.message });
    return;
  }

  const row = await prisma.salaryComponent.create({
    data: {
      entityId,
      ...componentData(parsed.data),
      nameKey,
      code,
      codeKey,
      appliesIn: parsed.data.appliesIn ?? "structure",
      appliesToAll: parsed.data.appliesToAll ?? true,
      variablePay: parsed.data.variablePay ?? false,
      prorate: parsed.data.prorate ?? true,
      taxable: parsed.data.taxable ?? parsed.data.componentType === "earning",
      payFrequency: parsed.data.payFrequency ?? "monthly",
      status: parsed.data.status ?? "active",
      sortOrder: parsed.data.sortOrder ?? 0,
    },
  });

  await writeAuditLog(prisma, {
    organizationId: entityId,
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
    where: { id: paramId(req.params.id), entityId: req.organizationId!, ...live },
  });
  if (!row) {
    res.status(404).json({ success: false, message: "Component not found." });
    return;
  }
  res.json({ success: true, data: serializeSalaryComponent(row) });
});

router.put("/:id", ...manage, async (req: AuthedRequest, res) => {
  const builtIn = Object.values(builtIns(req.organizationId!)).find(
    (item) => item.id === paramId(req.params.id),
  );
  if (builtIn) {
    res.status(400).json({ success: false, message: `Edit ${builtIn.name} from its own form.` });
    return;
  }
  const parsed = componentSchema.safeParse(req.body);
  if (!parsed.success) {
    res
      .status(400)
      .json({ success: false, message: parsed.error.issues[0]?.message ?? "Invalid." });
    return;
  }
  const entityId = req.organizationId!;
  const existing = await prisma.salaryComponent.findFirst({
    where: { id: paramId(req.params.id), entityId, ...live },
  });
  if (!existing) {
    res.status(404).json({ success: false, message: "Component not found." });
    return;
  }

  const nameKey = normalizeNameKey(parsed.data.name);
  const clash = await prisma.salaryComponent.findFirst({
    where: {
      entityId,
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
  const renamed =
    nameKey !== normalizeNameKey(existing.name) ||
    (code ?? "").toLowerCase() !== (existing.code ?? "").toLowerCase();
  if (renamed) {
    // Formulas name components by code or name, so a rename would silently break them.
    const formulas = await findFormulaUsers(prisma, entityId, existing);
    if (formulas.length) {
      res.status(409).json({
        success: false,
        code: "component_in_use",
        message: `Formulas use this component's current name or code: ${formulas
          .map((row) => row.name)
          .join(", ")}. Update them first.`,
        data: { templates: [], employees: [], formulas },
      });
      return;
    }
  }
  const invalid = await checkCatalogFields(entityId, parsed.data, existing.id);
  if (invalid) {
    res
      .status(invalid.status)
      .json({ success: false, code: invalid.code, message: invalid.message });
    return;
  }

  const row = await prisma.salaryComponent.update({
    where: { id: existing.id },
    data: {
      ...componentData(parsed.data),
      nameKey,
      code,
      codeKey: code ? normalizeNameKey(code) : null,
      appliesIn: parsed.data.appliesIn ?? existing.appliesIn ?? "structure",
      appliesToAll: parsed.data.appliesToAll ?? existing.appliesToAll,
      variablePay:
        parsed.data.componentType === "earning" &&
        (parsed.data.variablePay ?? existing.variablePay),
      prorate: parsed.data.prorate ?? existing.prorate,
      taxable: parsed.data.taxable ?? existing.taxable,
      payFrequency: parsed.data.payFrequency ?? existing.payFrequency,
      status: parsed.data.status ?? existing.status,
      sortOrder: parsed.data.sortOrder ?? existing.sortOrder,
    },
  });

  await writeAuditLog(prisma, {
    organizationId: entityId,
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
        appliesToAll: existing.appliesToAll,
        variablePay: existing.variablePay,
      },
      {
        name: row.name,
        componentType: row.componentType,
        status: row.status,
        defaultAmount: decimalToNumber(row.defaultAmount),
        appliesToAll: row.appliesToAll,
        variablePay: row.variablePay,
      },
    ),
  });

  res.json({ success: true, data: serializeSalaryComponent(row) });
});

/** Bring a built-in item back after it was deleted. Its saved slabs come back with it. */
const addBack =
  (key: keyof ReturnType<typeof builtIns>) => async (req: AuthedRequest, res: Response) => {
    const entityId = req.organizationId!;
    const { id, name, nameKey } = builtIns(entityId)[key];
    const { count } = await prisma.salaryComponent.updateMany({
      where: { id, entityId, deletedAt: { not: null } },
      data: { deletedAt: null, deletedByUserId: null, status: "inactive", nameKey },
    });
    if (count === 0) {
      res.status(409).json({ success: false, message: `${name} is already in the list.` });
      return;
    }
    await writeAuditLog(prisma, {
      organizationId: entityId,
      actorUserId: req.user!.id,
      actorName: actorDisplayName(req.user!),
      action: "CREATE",
      entityType: "salary_component",
      entityId: id,
      module: "payroll",
      feature: "salary_structure",
      description: `Added ${name} back.`,
    });
    const row = await prisma.salaryComponent.findUniqueOrThrow({ where: { id } });
    res.status(201).json({ success: true, data: serializeSalaryComponent(row) });
  };

router.post("/tds", ...manage, addBack("tds"));
router.post("/professional-tax", ...manage, addBack("professionalTax"));

router.put("/professional-tax/settings", ...manage, async (req: AuthedRequest, res) => {
  const parsed = professionalTaxSchema.safeParse(req.body);
  if (!parsed.success) {
    res
      .status(400)
      .json({ success: false, message: parsed.error.issues[0]?.message ?? "Invalid." });
    return;
  }
  const entityId = req.organizationId!;
  const id = professionalTaxId(entityId);
  const existing = await prisma.salaryComponent.findFirst({ where: { id, entityId, ...live } });
  if (!existing) {
    res.status(404).json({ success: false, message: "Component not found." });
    return;
  }
  const before = {
    slabs: professionalTaxSlabsFor(existing.tdsSettings),
    state: professionalTaxStateFor(existing.tdsSettings),
  };
  const settings = { ...before, ...parsed.data };
  const row = await prisma.salaryComponent.update({
    where: { id },
    data: { tdsSettings: settings },
  });
  await writeAuditLog(prisma, {
    organizationId: entityId,
    actorUserId: req.user!.id,
    actorName: actorDisplayName(req.user!),
    action: "UPDATE",
    entityType: "salary_component",
    entityId: id,
    module: "payroll",
    feature: "salary_structure",
    description: "Updated Professional Tax (India) settings.",
    ...snapshotDiff(before, settings),
  });
  res.json({ success: true, data: serializeSalaryComponent(row) });
});

router.put("/tds/settings", ...manage, async (req: AuthedRequest, res) => {
  const thisYear = currentTaxYear();
  const parsed = z
    .object({
      year: z
        .number()
        .int()
        .min(thisYear)
        .max(thisYear + 1),
      settings: tdsSettingsSchema,
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res
      .status(400)
      .json({ success: false, message: parsed.error.issues[0]?.message ?? "Invalid." });
    return;
  }
  const { year, settings } = parsed.data;
  const entityId = req.organizationId!;
  const id = salaryTdsId(entityId);
  const row = await prisma.$transaction(async (tx) => {
    // Years share one column, so two people saving at once must take turns.
    await tx.$queryRaw`SELECT id FROM hrms_ce_salary_components WHERE id = ${id} FOR UPDATE`;
    const existing = await tx.salaryComponent.findFirst({ where: { id, entityId, ...live } });
    if (!existing) return null;
    const before = tdsSettingsFor(existing.tdsSettings, year).settings;
    const updated = await tx.salaryComponent.update({
      where: { id },
      data: {
        tdsSettings: { ...(existing.tdsSettings as object | null), [year]: settings },
      },
    });
    await writeAuditLog(tx, {
      organizationId: entityId,
      actorUserId: req.user!.id,
      actorName: actorDisplayName(req.user!),
      action: "UPDATE",
      entityType: "salary_component",
      entityId: id,
      module: "payroll",
      feature: "salary_structure",
      description: `Updated TDS (India) slabs for ${taxYearLabel(year)}.`,
      ...snapshotDiff(before, settings),
    });
    return updated;
  });
  if (!row) {
    res.status(404).json({ success: false, message: "Component not found." });
    return;
  }
  res.json({ success: true, data: serializeSalaryComponent(row) });
});

router.patch("/:id/status", ...manage, async (req: AuthedRequest, res) => {
  const parsed = z.object({ status: z.enum(COMPONENT_STATUSES) }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ success: false, message: "Invalid status." });
    return;
  }
  const existing = await prisma.salaryComponent.findFirst({
    where: { id: paramId(req.params.id), entityId: req.organizationId!, ...live },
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
  const result = await prisma.$transaction(async (tx) => {
    const existing = await tx.salaryComponent.findFirst({
      where: { id: paramId(req.params.id), entityId, ...live },
    });
    if (!existing) return null;

    const usage = await findComponentUsage(tx, entityId, existing);
    if (
      usage.templates.length ||
      usage.employees.length ||
      usage.formulas.length ||
      usage.runs.length
    ) {
      return { usage };
    }

    // Past salary versions and payslips still point at the row, so it is stamped, not removed.
    const deleted = await tx.salaryComponent.update({
      where: { id: existing.id },
      data: {
        deletedAt: new Date(),
        deletedByUserId: req.user!.id,
        status: "inactive",
        nameKey: `deleted:${existing.id}`,
        codeKey: null,
      },
    });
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
    return { deleted };
  });

  if (!result) {
    res.status(404).json({ success: false, message: "Component not found." });
    return;
  }
  if (result.usage) {
    res.status(409).json({
      success: false,
      code: "component_in_use",
      message: usageMessage(result.usage),
      data: result.usage,
    });
    return;
  }
  res.json({ success: true, data: serializeSalaryComponent(result.deleted) });
});

export default router;
