import { Router } from "express";
import { z } from "zod";
import {
  actorDisplayName,
  logSensitiveRead,
  snapshotDiff,
  writeAuditLog,
} from "../../lib/audit.js";
import { loadEarlierEmployment } from "../../lib/employment-history.js";
import { loadFieldPolicies, seesSensitiveValuesPlain } from "../../lib/field-sensitivity.js";
import {
  directoryScopeFilter,
  ensureMemberAccessible,
  loadDirectoryViewer,
  resolvePermissionScope,
} from "../../lib/employee-access.js";
import { activeEmploymentFilter } from "../../lib/employee-offboard.js";
import { prisma } from "../../lib/prisma.js";
import { requireAuth, requirePermission, type AuthedRequest } from "../../middleware/auth.js";
import { requireModuleEnabled } from "../../middleware/module-enabled.js";
import { maskCompensationAmounts } from "./compensation-mask.js";
import { lockCompensationTimeline, promoteDueCompensations } from "./compensation-lifecycle.js";
import { arrearsWarning } from "./arrears.js";
import { planCompensationRevision, reviewCompensation } from "./compensation-review.js";
import {
  estimateArrears,
  findMissingPayslips,
  loadPayrollOnlyComponents,
  loadSalaryVersions,
  componentIdList,
  payrollDeductionsFor,
} from "./payroll-run.service.js";
import {
  isProfessionalTaxLabel,
  professionalTaxId,
  professionalTaxSlabsFor,
} from "./professional-tax.js";
import {
  asPayFrequency,
  lineRefResolver,
  selectOptionalLines,
  type CalcLineInput,
  type CalculationMethod,
  type ComponentType,
  roundMoney,
} from "./calculation-engine.js";
import { formulaReferences } from "./formula-eval.js";
import {
  addDays,
  COMPENSATION_TIMELINE_STATUSES,
  decimalToNumber,
  lockSalaryTemplate,
  parseDateOnly,
  templateAssignmentsOn,
  toDateOnly,
} from "./payroll.helpers.js";
import { serializeCompensation } from "./serialize-payroll.js";
import { serializeMissingMonth } from "./serialize-payslip.js";

import { todayInTimeZone } from "../../lib/date-only.js";
import {
  estimateTds,
  loadTdsHistory,
  monthsWithoutPayslip,
  saveTdsDetails,
  serializeTdsHistory,
  TDS_NEWEST_FIRST,
} from "./employee-tds.service.js";
import { currentStint, periodLabel } from "./payroll-run.rules.js";
import {
  currentTaxYear,
  indianTaxYear,
  isTdsLabel,
  salaryTdsId,
  taxYearLabel,
  tdsDetailsFor,
  tdsDetailsSchema,
} from "./salary-tds.js";

const router = Router();
const payrollOn = requireModuleEnabled("payroll");
const view = [requireAuth, requirePermission("compensation.view"), payrollOn] as const;
const assign = [requireAuth, requirePermission("compensation.assign"), payrollOn] as const;

const assignSchema = z.object({
  membershipId: z.string().uuid(),
  templateId: z.string().uuid(),
  annualCtc: z.number().positive(),
  effectiveFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  changeReason: z.string().trim().max(500).optional().nullable(),
  replaceVersionId: z.string().uuid().optional(),
  reassignVersionId: z.string().uuid().optional(),
  /** Use this salary from its date onwards, replacing those that started later. */
  replaceLater: z.boolean().optional(),
  /** Omitted keeps the TDS details already saved for this person. */
  salaryTds: tdsDetailsSchema.optional(),
  confirm: z.boolean().optional(),
  /** Optional components this person gets. Omitted keeps every template line. */
  optionalComponentIds: z.array(z.string().min(1).max(64)).max(50).optional(),
});

/**
 * Optional payroll-only deductions for a salary from this date. A caller that does not send
 * the choices keeps those of the salary in effect then. Versions are oldest first.
 */
const optionalPayrollChoices = (
  sent: string[] | undefined,
  versions: Array<{ effectiveFrom: Date; optionalPayrollIds: unknown }>,
  effectiveFrom: Date,
) =>
  sent ??
  componentIdList(
    versions.findLast((row) => row.effectiveFrom <= effectiveFrom)?.optionalPayrollIds,
  );

/** TDS details are for the salary's tax year, or this one when the salary started earlier. */
const tdsYearFor = (effectiveFrom: Date) =>
  Math.max(
    currentTaxYear(),
    indianTaxYear(effectiveFrom.getUTCFullYear(), effectiveFrom.getUTCMonth() + 1),
  );

const loadTdsDetails = async (entityId: string, membershipId: string, taxYear: number) =>
  tdsDetailsFor(
    await prisma.employeeTds.findMany({
      where: { entityId, membershipId, taxYear },
      orderBy: TDS_NEWEST_FIRST,
      take: 1,
    }),
    taxYear,
  );

const paramId = (value: string | string[] | undefined) => String(value ?? "");

const compensationReveal = (req: AuthedRequest) =>
  (req.permissions ?? []).includes("people.reveal_sensitive") ||
  seesSensitiveValuesPlain({
    membershipRole: req.membershipRole,
    platformEntityAccess: req.platformEntityAccessActive,
  });

const auditOpenedCompensation = (req: AuthedRequest, membershipIds: string[]) => {
  if (!compensationReveal(req) || !req.user) return Promise.resolve(null);
  const others = [...new Set(membershipIds)].filter((id) => id && id !== req.membershipId);
  if (!others.length) return Promise.resolve(null);
  return logSensitiveRead(prisma, {
    organizationId: req.organizationId!,
    actorUserId: req.user.id,
    actorName: actorDisplayName(req.user),
    viewerMembershipId: req.membershipId,
    source: "compensation",
    entityType: "employee_compensation",
    entityId: others.length === 1 ? others[0]! : req.organizationId!,
    fieldKeys: ["annualCtc"],
    membershipIds: others,
    description: `Opened compensation for ${others.length} ${others.length === 1 ? "person" : "people"}.`,
    module: "payroll",
    feature: "compensation",
  });
};

const presentCompensation = async (
  req: AuthedRequest,
  row: Parameters<typeof serializeCompensation>[0],
) => {
  const serialized = serializeCompensation(row);
  const policies = await loadFieldPolicies(req.organizationId!);
  const reveal = compensationReveal(req);
  const self = req.membershipId === row.membershipId;
  return maskCompensationAmounts(serialized, policies, { self, reveal });
};

const compensationInclude = {
  lines: { orderBy: { sortOrder: "asc" as const } },
  membership: {
    select: {
      id: true,
      employeeNumber: true,
      user: { select: { firstName: true, lastName: true, email: true } },
    },
  },
};

const buildCalcFromTemplate = async (entityId: string, templateId: string) => {
  const template = await prisma.salaryTemplate.findFirst({
    where: { id: templateId, entityId },
    include: {
      lines: {
        where: { component: { deletedAt: null } },
        include: {
          component: true,
        },
        orderBy: { sortOrder: "asc" },
      },
    },
  });
  return template;
};

const calcLinesFromTemplate = (
  template: NonNullable<Awaited<ReturnType<typeof buildCalcFromTemplate>>>,
) =>
  template.lines.map((line) => ({
    componentId: line.componentId,
    componentName: line.component.name,
    componentType: line.component.componentType as ComponentType,
    calculationMethod: line.calculationMethod as CalculationMethod,
    percent: decimalToNumber(line.percent),
    amount: decimalToNumber(line.amount),
    formula: line.formula,
    code: line.component.code,
    referenceComponentId: line.referenceComponentId,
    taxable: line.component.taxable,
    payFrequency: asPayFrequency(line.component.payFrequency),
    sortOrder: line.sortOrder,
  }));

/**
 * Template lines for this person: optional components they were not given are left
 * out, and each optional component is listed for the assign dialog.
 */
const linesForAssignment = (
  template: NonNullable<Awaited<ReturnType<typeof buildCalcFromTemplate>>>,
  chosen: string[] | undefined,
) => {
  const all = calcLinesFromTemplate(template);
  const optionalIds = new Set(
    template.lines
      .filter((line) => line.component.appliesToAll === false)
      .map((l) => l.componentId),
  );
  // A line kept for everyone that is based on an optional one forces it on.
  const resolve = lineRefResolver(all);
  const neededBy = new Map<string, string>();
  for (const line of all) {
    if (optionalIds.has(line.componentId)) continue;
    const refs: Array<string | null> = [
      line.referenceComponentId ?? null,
      ...(line.calculationMethod === "custom_formula" && line.formula
        ? formulaReferences(line.formula).map(resolve)
        : []),
    ];
    for (const ref of refs) if (ref && optionalIds.has(ref)) neededBy.set(ref, line.componentName);
  }
  const chosenIds = new Set(chosen ?? [...optionalIds]);
  for (const id of neededBy.keys()) chosenIds.add(id);
  const picked = selectOptionalLines(all, optionalIds, chosenIds);
  const optionalComponents = all
    .filter((line: CalcLineInput) => optionalIds.has(line.componentId))
    .map((line) => ({
      componentId: line.componentId,
      name: line.componentName,
      chosen: chosenIds.has(line.componentId),
      locked: neededBy.has(line.componentId),
      ...(neededBy.has(line.componentId)
        ? { reason: `${neededBy.get(line.componentId)} is based on it.` }
        : {}),
    }));
  return { picked, optionalComponents };
};

router.get("/", ...view, async (req: AuthedRequest, res) => {
  const status = typeof req.query.status === "string" ? req.query.status : "current";
  const membershipId =
    typeof req.query.membershipId === "string" ? req.query.membershipId : undefined;
  const search = typeof req.query.search === "string" ? req.query.search.trim() : "";
  const templateId = typeof req.query.templateId === "string" ? req.query.templateId : undefined;

  const viewer = await loadDirectoryViewer(req);
  if (!viewer) {
    res
      .status(403)
      .json({ success: false, message: "You do not have access to this organization." });
    return;
  }
  const scope = await resolvePermissionScope(req.organizationId!, viewer, "compensation.view");
  const scopeFilter = await directoryScopeFilter(req.organizationId!, scope, viewer);

  await prisma.$transaction(async (tx) => {
    await promoteDueCompensations(tx, req.organizationId!, membershipId);
  });

  const rows = await prisma.employeeCompensation.findMany({
    where: {
      entityId: req.organizationId!,
      ...(status === "assigned"
        ? templateAssignmentsOn(parseDateOnly(toDateOnly(new Date()))!)
        : status
          ? { status }
          : {}),
      ...(templateId ? { templateId } : {}),
      ...(membershipId ? { membershipId } : {}),
      membership: {
        AND: [
          ...(scopeFilter ? [scopeFilter] : []),
          // "assigned" keeps leavers: their salary still blocks deleting its template.
          ...(membershipId || status === "assigned" ? [] : [activeEmploymentFilter()]),
          ...(search
            ? [
                {
                  OR: [
                    { employeeNumber: { contains: search } },
                    { user: { firstName: { contains: search } } },
                    { user: { lastName: { contains: search } } },
                    { user: { email: { contains: search } } },
                  ],
                },
              ]
            : []),
        ],
      },
    },
    include: compensationInclude,
    orderBy: [{ effectiveFrom: "desc" }, { createdAt: "desc" }],
    take: 200,
  });

  await auditOpenedCompensation(
    req,
    rows.map((row) => row.membershipId),
  );
  res.json({
    success: true,
    data: await Promise.all(rows.map((row) => presentCompensation(req, row))),
  });
});

router.get("/as-of", ...view, async (req: AuthedRequest, res) => {
  const membershipId = typeof req.query.membershipId === "string" ? req.query.membershipId : "";
  const on = typeof req.query.on === "string" ? req.query.on : "";
  const onDate = parseDateOnly(on);
  if (!membershipId || !onDate) {
    res
      .status(400)
      .json({ success: false, message: "membershipId and on (YYYY-MM-DD) are required." });
    return;
  }

  const member = await prisma.membership.findFirst({
    where: { id: membershipId, organizationId: req.organizationId! },
  });
  if (!member) {
    res.status(404).json({ success: false, message: "Employee not found." });
    return;
  }
  if (!(await ensureMemberAccessible(req, res, member, "compensation.view"))) return;

  await prisma.$transaction(async (tx) => {
    await promoteDueCompensations(tx, req.organizationId!, membershipId);
  });

  const row = await prisma.employeeCompensation.findFirst({
    where: {
      entityId: req.organizationId!,
      membershipId,
      status: { in: [...COMPENSATION_TIMELINE_STATUSES] },
      effectiveFrom: { lte: onDate },
      OR: [{ effectiveTo: null }, { effectiveTo: { gte: onDate } }],
    },
    include: compensationInclude,
    orderBy: { effectiveFrom: "desc" },
  });

  if (row) await auditOpenedCompensation(req, [row.membershipId]);
  res.json({
    success: true,
    data: row ? await presentCompensation(req, row) : null,
  });
});

router.get("/for-period", ...view, async (req: AuthedRequest, res) => {
  const membershipId = typeof req.query.membershipId === "string" ? req.query.membershipId : "";
  const from = typeof req.query.from === "string" ? req.query.from : "";
  const to = typeof req.query.to === "string" ? req.query.to : "";
  const fromDate = parseDateOnly(from);
  const toDate = parseDateOnly(to);
  if (!membershipId || !fromDate || !toDate) {
    res.status(400).json({
      success: false,
      message: "membershipId, from, and to (YYYY-MM-DD) are required.",
    });
    return;
  }
  if (fromDate > toDate) {
    res.status(400).json({ success: false, message: "from must be on or before to." });
    return;
  }

  const member = await prisma.membership.findFirst({
    where: { id: membershipId, organizationId: req.organizationId! },
  });
  if (!member) {
    res.status(404).json({ success: false, message: "Employee not found." });
    return;
  }
  if (!(await ensureMemberAccessible(req, res, member, "compensation.view"))) return;

  await prisma.$transaction(async (tx) => {
    await promoteDueCompensations(tx, req.organizationId!, membershipId);
  });

  const rows = await prisma.employeeCompensation.findMany({
    where: {
      entityId: req.organizationId!,
      membershipId,
      status: { in: [...COMPENSATION_TIMELINE_STATUSES] },
      effectiveFrom: { lte: toDate },
      OR: [{ effectiveTo: null }, { effectiveTo: { gte: fromDate } }],
    },
    include: { lines: { orderBy: { sortOrder: "asc" } } },
    orderBy: { effectiveFrom: "asc" },
  });

  const policies = await loadFieldPolicies(req.organizationId!);
  const reveal = compensationReveal(req);
  const self = req.membershipId === membershipId;
  if (rows.length) await auditOpenedCompensation(req, [membershipId]);

  res.json({
    success: true,
    data: rows.map((row) => {
      const masked = maskCompensationAmounts(
        {
          annualCtc: String(row.annualCtc),
          lines: row.lines.map((line) => ({
            annualAmount: String(line.annualAmount),
          })),
        },
        policies,
        { self, reveal },
      );
      return {
        compensationId: row.id,
        membershipId: row.membershipId,
        effectiveFrom: toDateOnly(row.effectiveFrom),
        effectiveTo: row.effectiveTo ? toDateOnly(row.effectiveTo) : null,
        annualCtc: masked.annualCtc,
        currency: row.currency,
        lines: row.lines.map((line, index) => ({
          componentId: line.componentId,
          componentType: line.componentType,
          annualAmount: masked.lines?.[index]?.annualAmount ?? String(line.annualAmount),
          taxable: line.taxable,
          payFrequency: line.payFrequency,
        })),
      };
    }),
  });
});

router.get("/members/:membershipId", ...view, async (req: AuthedRequest, res) => {
  const membershipId = paramId(req.params.membershipId);
  const member = await prisma.membership.findFirst({
    where: { id: membershipId, organizationId: req.organizationId! },
  });
  if (!member) {
    res.status(404).json({ success: false, message: "Employee not found." });
    return;
  }
  if (!(await ensureMemberAccessible(req, res, member, "compensation.view"))) return;

  const [rows, tdsRows] = await Promise.all([
    prisma.employeeCompensation.findMany({
      where: { entityId: req.organizationId!, membershipId },
      include: compensationInclude,
      orderBy: [{ effectiveFrom: "desc" }, { createdAt: "desc" }],
    }),
    prisma.employeeTds.findMany({
      where: { entityId: req.organizationId!, membershipId },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    }),
  ]);
  if (rows.length) await auditOpenedCompensation(req, [membershipId]);
  res.json({
    success: true,
    data: await Promise.all(rows.map((row) => presentCompensation(req, row))),
    tdsHistory: serializeTdsHistory(
      tdsRows,
      compensationReveal(req) || req.membershipId === membershipId,
    ),
  });
});

/** What the assign form shows about one person's TDS. Null while TDS (India) is off. */
router.get("/tds-details", ...assign, async (req: AuthedRequest, res) => {
  const membershipId = typeof req.query.membershipId === "string" ? req.query.membershipId : "";
  const from = typeof req.query.from === "string" ? parseDateOnly(req.query.from) : null;
  const entityId = req.organizationId!;
  const member = await prisma.membership.findFirst({
    where: { id: membershipId, organizationId: entityId },
  });
  if (!member || !from) {
    res.status(404).json({ success: false, message: "Employee not found." });
    return;
  }
  if (!(await ensureMemberAccessible(req, res, member, "compensation.assign"))) return;
  const active = await prisma.salaryComponent.findFirst({
    where: { id: salaryTdsId(entityId), entityId, status: "active", deletedAt: null },
    select: { id: true },
  });
  if (!active) {
    res.json({ success: true, data: null });
    return;
  }
  const taxYear = tdsYearFor(from);
  const [saved, history, earlier] = await Promise.all([
    loadTdsDetails(entityId, membershipId, taxYear),
    loadTdsHistory(prisma, { entityId, membershipIds: [membershipId], taxYear }),
    loadEarlierEmployment(prisma, entityId, membershipId),
  ]);
  const reveal = compensationReveal(req);
  if (saved && reveal) await auditOpenedCompensation(req, [membershipId]);
  const { joinedOn } = currentStint(member);
  res.json({
    success: true,
    data: {
      yearLabel: taxYearLabel(taxYear),
      /** Entities they moved here from. Their pay and TDS are added on their own. */
      earlierEntities: earlier.map((period) => period.organizationName),
      saved: Boolean(saved),
      /** Null when nothing is saved, or this viewer may not see amounts. */
      details: reveal ? saved : null,
      joinedThisYear: Boolean(joinedOn && joinedOn > `${taxYear}-04-01`),
      missingMonths: monthsWithoutPayslip({
        taxYear,
        before: todayInTimeZone("Asia/Kolkata").slice(0, 7),
        joinedOn,
        settled: history.get(membershipId)?.settled ?? new Set(),
      }),
    },
  });
});

/**
 * The salary someone had in the entity they moved here from, to start the assign form with.
 * Null without a move, when this entity pays in another currency, or when amounts are hidden.
 */
router.get("/moved-salary", ...assign, async (req: AuthedRequest, res) => {
  const membershipId = typeof req.query.membershipId === "string" ? req.query.membershipId : "";
  const member = await prisma.membership.findFirst({
    where: { id: membershipId, organizationId: req.organizationId! },
    include: { organization: { select: { currency: true } } },
  });
  if (!member) {
    res.status(404).json({ success: false, message: "Employee not found." });
    return;
  }
  if (!(await ensureMemberAccessible(req, res, member, "compensation.assign"))) return;
  const [last] = await loadEarlierEmployment(prisma, req.organizationId!, membershipId);
  const salary = last
    ? await prisma.employeeCompensation.findFirst({
        where: {
          entityId: last.organizationId,
          membershipId: last.membershipId,
          effectiveFrom: { lt: last.before },
          status: { not: "superseded" },
          currency: member.organization.currency ?? "INR",
        },
        include: compensationInclude,
        orderBy: [{ effectiveFrom: "desc" }, { createdAt: "desc" }],
      })
    : null;
  const shown = salary ? await presentCompensation(req, salary) : null;
  if (!last || !shown?.annualCtc || shown.maskedFields.includes("compensation.annualCtc")) {
    res.json({ success: true, data: null });
    return;
  }
  await auditOpenedCompensation(req, [membershipId]);
  res.json({
    success: true,
    data: {
      annualCtc: shown.annualCtc,
      fromEntity: last.organizationName,
      firstDay: last.before.toISOString().slice(0, 10),
    },
  });
});

router.get("/:id", ...view, async (req: AuthedRequest, res) => {
  const row = await prisma.employeeCompensation.findFirst({
    where: { id: paramId(req.params.id), entityId: req.organizationId! },
    include: compensationInclude,
  });
  if (!row) {
    res.status(404).json({ success: false, message: "Compensation version not found." });
    return;
  }
  const member = await prisma.membership.findFirst({
    where: { id: row.membershipId, organizationId: req.organizationId! },
  });
  if (!member || !(await ensureMemberAccessible(req, res, member, "compensation.view"))) return;
  await auditOpenedCompensation(req, [row.membershipId]);
  res.json({ success: true, data: await presentCompensation(req, row) });
});

router.post("/preview", ...assign, async (req: AuthedRequest, res) => {
  const parsed = assignSchema
    .omit({ confirm: true, changeReason: true, replaceVersionId: true, reassignVersionId: true })
    .safeParse(req.body);
  if (!parsed.success) {
    res
      .status(400)
      .json({ success: false, message: parsed.error.issues[0]?.message ?? "Invalid." });
    return;
  }

  const member = await prisma.membership.findFirst({
    where: { id: parsed.data.membershipId, organizationId: req.organizationId! },
    include: { employmentStints: { select: { startedOn: true, endedOn: true } } },
  });
  if (!member) {
    res.status(404).json({ success: false, message: "Employee not found." });
    return;
  }
  if (!(await ensureMemberAccessible(req, res, member, "compensation.assign"))) return;

  const template = await buildCalcFromTemplate(req.organizationId!, parsed.data.templateId);
  if (!template || template.status !== "active") {
    res.status(400).json({
      success: false,
      code: "template_not_active",
      message: "Only active templates can be assigned.",
    });
    return;
  }

  const { picked, optionalComponents: onTemplate } = linesForAssignment(
    template,
    parsed.data.optionalComponentIds,
  );
  if (!picked.ok) {
    res.status(400).json({ success: false, code: picked.code, message: picked.message });
    return;
  }
  const calc = reviewCompensation(parsed.data.annualCtc, picked.lines);
  if (!calc.ok) {
    res.status(400).json({ success: false, code: calc.code, message: calc.message });
    return;
  }

  const effectiveFrom = parseDateOnly(parsed.data.effectiveFrom);
  if (!effectiveFrom) {
    res.status(400).json({ success: false, message: "Invalid effectiveFrom date." });
    return;
  }
  const timeline = await prisma.employeeCompensation.findMany({
    where: {
      entityId: req.organizationId!,
      membershipId: member.id,
      status: { in: [...COMPENSATION_TIMELINE_STATUSES] },
    },
    select: { effectiveFrom: true, optionalPayrollIds: true },
    orderBy: { effectiveFrom: "asc" },
  });
  const taxYear = tdsYearFor(effectiveFrom);
  const savedTds = parsed.data.salaryTds
    ? null
    : await loadTdsDetails(req.organizationId!, member.id, taxYear);
  const salary = {
    compensationId: "preview",
    effectiveFrom: parsed.data.effectiveFrom,
    effectiveTo: null,
    annualCtc: parsed.data.annualCtc,
    currency: template.currency,
    optionalPayrollIds: optionalPayrollChoices(
      parsed.data.optionalComponentIds,
      timeline,
      effectiveFrom,
    ),
    lines: calc.lines.map((line) => ({
      componentId: line.componentId,
      name: line.componentName,
      variablePay: template.lines.some(
        (row) => row.componentId === line.componentId && row.component.variablePay,
      ),
      code: line.code ?? null,
      componentType: line.componentType,
      annualAmount: line.annualAmount,
      taxable: line.taxable ?? line.componentType === "earning",
      payFrequency: line.payFrequency ?? "monthly",
      sortOrder: line.sortOrder ?? 0,
      // Tell the calculator which lines only describe a base and are never paid.
      calculationMethod: line.calculationMethod,
      referenceComponentId: line.referenceComponentId ?? null,
      percent: line.percent ?? null,
    })),
  };
  const today = todayInTimeZone("Asia/Kolkata");
  const { replaceLater } = parsed.data;
  const [savedVersions, arrears, payrollOnly, professionalTax] = await Promise.all([
    loadSalaryVersions(prisma, req.organizationId!, member.id, `${taxYear}-04-01`),
    estimateArrears(prisma, req.organizationId!, member.id, salary, replaceLater),
    loadPayrollOnlyComponents(prisma, req.organizationId!),
    prisma.salaryComponent.findFirst({
      where: {
        id: professionalTaxId(req.organizationId!),
        entityId: req.organizationId!,
        status: "active",
        deletedAt: null,
      },
      select: { tdsSettings: true },
    }),
  ]);
  const optionalComponents = [
    ...onTemplate,
    ...payrollOnly
      .filter((row) => row.appliesToAll === false)
      .map((row) => ({
        componentId: row.id,
        name: row.name,
        chosen: salary.optionalPayrollIds.includes(row.id),
        locked: false,
      })),
  ];
  const versions = savedVersions.filter(
    (row) =>
      !replaceLater || row.effectiveFrom <= salary.effectiveFrom || row.effectiveFrom > today,
  );
  const { joinedOn } = currentStint(member);
  // The estimate shows figures behind the saved details, so it needs the same right as they do.
  const tds =
    savedTds && !compensationReveal(req)
      ? null
      : await estimateTds(prisma, {
          entityId: req.organizationId!,
          member,
          salary,
          versions,
          arrears: arrears
            .filter((line) => line.currency === salary.currency)
            .reduce((total, line) => total + line.amount, 0),
          details: parsed.data.salaryTds ?? savedTds,
          taxYear,
          today,
        });
  const professionalTaxSlabs =
    professionalTax && template.currency === "INR"
      ? professionalTaxSlabsFor(professionalTax.tdsSettings)
      : null;
  const replacement = await prisma.employeeCompensation.findFirst({
    where: {
      entityId: req.organizationId!,
      membershipId: parsed.data.membershipId,
      effectiveFrom,
      status: { in: [...COMPENSATION_TIMELINE_STATUSES] },
    },
    select: { id: true },
  });

  res.json({
    success: true,
    data: {
      templateId: template.id,
      templateName: template.name,
      annualCtc: parsed.data.annualCtc,
      currency: template.currency,
      effectiveFrom: parsed.data.effectiveFrom,
      allocationTotal: calc.allocationTotal,
      /** Tax lines that payroll works out by itself are not deducted from the salary too. */
      lines: calc.lines.filter(
        (line) =>
          line.componentType !== "deduction" ||
          !(
            (professionalTaxSlabs && isProfessionalTaxLabel(line.componentName)) ||
            (tds && isTdsLabel(line.componentName))
          ),
      ),
      optionalComponents,
      tds,
      professionalTaxSlabs,
      /** Taken off every month although no template shows them. */
      payrollDeductions: payrollDeductionsFor(payrollOnly, [salary])
        .deductions.filter(
          (item) =>
            !(professionalTaxSlabs && isProfessionalTaxLabel(item.label)) &&
            !(tds && isTdsLabel(item.label)),
        )
        .map((item) => ({
          name: item.label,
          monthlyAmount: roundMoney(item.byCompensationId[0]!.annualAmount / 12),
        })),
      /** A planned raise after this date. It stays, and this salary ends the day before. */
      nextRaiseOn:
        savedVersions.find(
          (row) => row.effectiveFrom > today && row.effectiveFrom > salary.effectiveFrom,
        )?.effectiveFrom ?? null,
      beforeJoining: Boolean(
        joinedOn && salary.effectiveFrom < joinedOn && !member.employmentStints.length,
      ),
      replacement,
    },
  });
});

router.post("/", ...assign, async (req: AuthedRequest, res) => {
  const parsed = assignSchema.safeParse(req.body);
  if (!parsed.success) {
    res
      .status(400)
      .json({ success: false, message: parsed.error.issues[0]?.message ?? "Invalid." });
    return;
  }
  if (parsed.data.confirm !== true) {
    res.status(400).json({
      success: false,
      code: "confirm_required",
      message: "Call /preview first, then POST with confirm: true to assign.",
    });
    return;
  }

  const effectiveFrom = parseDateOnly(parsed.data.effectiveFrom);
  if (!effectiveFrom) {
    res.status(400).json({ success: false, message: "Invalid effectiveFrom date." });
    return;
  }

  const member = await prisma.membership.findFirst({
    where: { id: parsed.data.membershipId, organizationId: req.organizationId! },
    include: { user: { select: { firstName: true, lastName: true } } },
  });
  if (!member) {
    res.status(404).json({ success: false, message: "Employee not found." });
    return;
  }
  const memberName =
    [member.user?.firstName, member.user?.lastName].filter(Boolean).join(" ") ||
    member.employeeNumber ||
    "an employee";
  if (!(await ensureMemberAccessible(req, res, member, "compensation.assign"))) return;

  const template = await buildCalcFromTemplate(req.organizationId!, parsed.data.templateId);
  if (!template || template.status !== "active") {
    res.status(400).json({
      success: false,
      code: "template_not_active",
      message: "Only active templates can be assigned.",
    });
    return;
  }

  const { picked } = linesForAssignment(template, parsed.data.optionalComponentIds);
  if (!picked.ok) {
    res.status(400).json({ success: false, code: picked.code, message: picked.message });
    return;
  }
  const calc = reviewCompensation(parsed.data.annualCtc, picked.lines);
  if (!calc.ok) {
    res.status(400).json({ success: false, code: calc.code, message: calc.message });
    return;
  }

  const today = parseDateOnly(new Date().toISOString().slice(0, 10))!;
  const optionalPayroll = (await loadPayrollOnlyComponents(prisma, req.organizationId!)).filter(
    (row) => row.appliesToAll === false,
  );

  try {
    const created = await prisma.$transaction(async (tx) => {
      await lockCompensationTimeline(tx, req.organizationId!, parsed.data.membershipId);
      await lockSalaryTemplate(tx, req.organizationId!, template.id);
      const activeTemplate = await tx.salaryTemplate.findFirst({
        where: {
          id: template.id,
          entityId: req.organizationId!,
          status: "active",
          version: template.version,
        },
        select: { id: true },
      });
      if (!activeTemplate) {
        throw Object.assign(new Error("The template changed. Preview the salary breakup again."), {
          status: 409,
          code: "template_changed",
        });
      }
      await promoteDueCompensations(tx, req.organizationId!, parsed.data.membershipId, today);

      const versions = await tx.employeeCompensation.findMany({
        where: {
          entityId: req.organizationId!,
          membershipId: parsed.data.membershipId,
          status: { in: [...COMPENSATION_TIMELINE_STATUSES] },
        },
        orderBy: { effectiveFrom: "asc" },
      });

      if (parsed.data.reassignVersionId) {
        const source = versions.find((row) => row.id === parsed.data.reassignVersionId);
        if (
          !source ||
          source.templateId === template.id ||
          source.currency !== template.currency ||
          source.status === "historical" ||
          (source.status === "scheduled" &&
            source.effectiveFrom.getTime() !== effectiveFrom.getTime()) ||
          (source.status === "current" &&
            (effectiveFrom < source.effectiveFrom || effectiveFrom > today))
        ) {
          throw Object.assign(
            new Error("This template assignment changed. Reopen the reassignment list."),
            {
              status: 409,
              code: "template_assignment_changed",
            },
          );
        }
      }

      const plan = planCompensationRevision(
        versions.map((row) => ({
          id: row.id,
          status:
            row.status === "scheduled"
              ? "scheduled"
              : row.status === "historical"
                ? "historical"
                : "current",
          effectiveFrom: row.effectiveFrom,
          effectiveTo: row.effectiveTo,
        })),
        effectiveFrom,
        today,
        parsed.data.replaceVersionId,
        parsed.data.replaceLater,
      );
      if (!plan.ok) {
        throw Object.assign(new Error(plan.code), {
          status: plan.code === "replacement_changed" ? 409 : 400,
          code: plan.code,
          message: plan.message,
        });
      }

      const replacement = versions.find((row) => row.id === plan.replaceVersionId);
      if (replacement) {
        await tx.employeeCompensation.update({
          where: { id: replacement.id },
          data: { status: "superseded" },
        });
      }

      if (plan.replaceLaterIds.length) {
        await tx.employeeCompensation.updateMany({
          where: { id: { in: plan.replaceLaterIds }, entityId: req.organizationId! },
          data: { status: "superseded" },
        });
      }

      if (plan.closeCurrentId) {
        await tx.employeeCompensation.update({
          where: { id: plan.closeCurrentId },
          data: {
            status: "historical",
            effectiveTo: addDays(effectiveFrom, -1),
          },
        });
      } else if (plan.boundPreviousId && plan.boundPreviousEffectiveTo) {
        await tx.employeeCompensation.update({
          where: { id: plan.boundPreviousId },
          data: { effectiveTo: plan.boundPreviousEffectiveTo },
        });
      }

      if (parsed.data.salaryTds) {
        const active = await tx.salaryComponent.findFirst({
          where: {
            id: salaryTdsId(req.organizationId!),
            entityId: req.organizationId!,
            status: "active",
            deletedAt: null,
          },
          select: { id: true },
        });
        if (!active || template.currency !== "INR") {
          throw Object.assign(
            new Error("TDS (India) must be active, and the salary must be in rupees."),
            { status: 400, code: "invalid_tds_assignment" },
          );
        }
        await saveTdsDetails(tx, req, {
          membershipId: member.id,
          memberName,
          year: tdsYearFor(effectiveFrom),
          details: parsed.data.salaryTds,
        });
      }
      const templateSnapshot = {
        id: template.id,
        name: template.name,
        currency: template.currency,
        version: template.version,
        lines: calc.lines.map((line) => ({
          componentId: line.componentId,
          componentName: line.componentName,
          componentType: line.componentType,
          calculationMethod: line.calculationMethod,
          percent: line.percent,
          amount: line.amount,
          formula: line.formula,
          referenceComponentId: line.referenceComponentId,
          taxable: line.taxable,
          payFrequency: line.payFrequency ?? "monthly",
          sortOrder: line.sortOrder,
          annualAmount: line.annualAmount,
        })),
      };

      const chosen = optionalPayrollChoices(
        parsed.data.optionalComponentIds,
        versions,
        effectiveFrom,
      );
      const version = await tx.employeeCompensation.create({
        data: {
          optionalPayrollIds: optionalPayroll
            .map((row) => row.id)
            .filter((id) => chosen.includes(id)),
          entityId: req.organizationId!,
          membershipId: parsed.data.membershipId,
          templateId: template.id,
          templateNameSnapshot: template.name,
          templateSnapshot,
          annualCtc: parsed.data.annualCtc,
          currency: template.currency,
          effectiveFrom,
          effectiveTo: plan.newEffectiveTo ?? null,
          status: plan.status,
          changeReason: parsed.data.changeReason ?? null,
          createdByUserId: req.user!.id,
          supersedesId: plan.supersedesId,
          lines: {
            create: calc.lines.map((line) => ({
              componentId: line.componentId,
              componentNameSnapshot: line.componentName,
              componentCode: line.code ?? null,
              componentType: line.componentType,
              calculationMethod: line.calculationMethod,
              percent: line.percent,
              formula: line.formula ?? null,
              referenceComponentId: line.referenceComponentId,
              annualAmount: line.annualAmount,
              taxable: line.taxable,
              payFrequency: line.payFrequency ?? "monthly",
              sortOrder: line.sortOrder,
            })),
          },
        },
        include: compensationInclude,
      });
      await writeAuditLog(tx, {
        organizationId: req.organizationId!,
        actorUserId: req.user!.id,
        actorName: actorDisplayName(req.user!),
        action: replacement ? "CORRECT" : "ASSIGN",
        entityType: "employee_compensation",
        entityId: version.id,
        module: "payroll",
        feature: "salary_structure",
        description: replacement
          ? `Corrected the salary of ${memberName} effective ${parsed.data.effectiveFrom}.`
          : `Assigned a salary to ${memberName} from ${parsed.data.effectiveFrom}.`,
        ...snapshotDiff(
          replacement
            ? {
                versionId: replacement.id,
                annualCtc: decimalToNumber(replacement.annualCtc),
                effectiveFrom: toDateOnly(replacement.effectiveFrom),
                templateId: replacement.templateId,
                status: replacement.status,
                changeReason: replacement.changeReason,
              }
            : {},
          {
            versionId: version.id,
            annualCtc: parsed.data.annualCtc,
            effectiveFrom: parsed.data.effectiveFrom,
            templateId: template.id,
            status: version.status,
            changeReason: version.changeReason,
            ...(plan.replaceLaterIds.length ? { replacedVersionIds: plan.replaceLaterIds } : {}),
          },
        ),
      });
      return version;
    });

    const [arrears, drafts, missing] = await Promise.all([
      estimateArrears(prisma, req.organizationId!, parsed.data.membershipId),
      prisma.payslip.findMany({
        where: {
          entityId: req.organizationId!,
          membershipId: parsed.data.membershipId,
          status: "draft",
          run: { periodEnd: { gte: effectiveFrom } },
        },
        select: { run: { select: { periodYear: true, periodMonth: true } } },
      }),
      findMissingPayslips(prisma, req.organizationId!, {
        membershipId: parsed.data.membershipId,
      }),
    ]);
    const warning = arrears.length > 0 ? arrearsWarning(arrears) : null;
    const months = drafts.map(({ run }) => periodLabel(run.periodYear, run.periodMonth));
    const staleDrafts = months.length
      ? `The draft payslip for ${months.join(", ")} still has the old salary. Choose Recalculate in Payroll to update it.`
      : null;
    res.status(201).json({
      success: true,
      data: serializeCompensation(created),
      missingMonths: missing.map(serializeMissingMonth),
      ...(warning || staleDrafts
        ? {
            warning: {
              ...(warning ?? { code: "drafts_outdated" }),
              message: [warning?.message, staleDrafts].filter(Boolean).join(" "),
            },
          }
        : {}),
    });
  } catch (error) {
    const err = error as { status?: number; code?: string; message?: string };
    if (err.status) {
      res.status(err.status).json({
        success: false,
        code: err.code,
        message: err.message ?? "Could not assign compensation.",
      });
      return;
    }
    throw error;
  }
});

export default router;
