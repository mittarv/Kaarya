import { Router } from "express";
import { z } from "zod";
import { actorDisplayName, snapshotDiff, writeAuditLog } from "../../lib/audit.js";
import { Prisma, prisma } from "../../lib/prisma.js";
import { rejectEntityStructureWrite } from "../../lib/structure-catalog-guard.js";
import {
  requireAuth,
  requireAnyPermission,
  requirePermission,
  type AuthedRequest,
} from "../../middleware/auth.js";
import {
  countOpenCostCenterAssignments,
  openAssignmentWhere,
  parseStatusFilter,
  resolveOwnerMembership,
  toDateOnly,
  todayIsoDate,
} from "./centers.shared.js";
import {
  COST_CENTER_MESSAGES,
  codeKeyTaken,
  nameKeyTaken,
  validateCostCenterCreate,
  validateCostCenterPatch,
} from "./cost-center.validation.js";
import {
  costCenterSnapshot,
  serializeCostCenter,
  serializeCenterOwner,
} from "./serialize-centers.js";
import {
  getCenterReport,
  getCenterDrilldown,
  exportCenterReportToCsv,
  exportCenterDrilldownToCsv,
} from "./center-reports.service.js";

const costCenterRouter = Router();

const centerInclude = (today: Date) => ({
  owner: {
    select: {
      id: true,
      employmentStatus: true,
      designation: { select: { name: true } },
      user: { select: { firstName: true, lastName: true, email: true } },
    },
  },
  _count: {
    select: {
      assignments: {
        where: {
          ...openAssignmentWhere(today),
          membership: { employmentStatus: { not: "exited" as const } },
        },
      },
    },
  },
});

const listRead = [
  requireAuth,
  requireAnyPermission("cost_center.manage", "cost_center.reports", "structure.view"),
] as const;

const manageWrite = [
  requireAuth,
  requirePermission("cost_center.manage"),
  rejectEntityStructureWrite,
] as const;

const optionsRead = [
  requireAuth,
  requireAnyPermission("centers.assign", "people.edit", "cost_center.manage"),
] as const;

const reportsRead = [requireAuth, requirePermission("cost_center.reports")] as const;

const loadCostCenter = (organizationId: string, id: string) => {
  const today = toDateOnly(todayIsoDate());
  return prisma.costCenter.findFirst({
    where: { id, organizationId },
    include: centerInclude(today),
  });
};

const notFound = (res: { status: (code: number) => { json: (body: unknown) => void } }) => {
  res.status(404).json({ success: false, message: COST_CENTER_MESSAGES.notFound });
};

costCenterRouter.get("/", ...listRead, async (req: AuthedRequest, res) => {
  const today = toDateOnly(todayIsoDate());
  const search = typeof req.query.search === "string" ? req.query.search.trim() : "";
  const status = parseStatusFilter(req.query.status);
  const rows = await prisma.costCenter.findMany({
    where: {
      organizationId: req.organizationId,
      ...(status === "all" ? {} : { status }),
      ...(search
        ? {
            OR: [
              { name: { contains: search } },
              { code: { contains: search } },
              {
                ownerMembershipId: { not: null },
                owner: {
                  user: {
                    OR: [
                      { firstName: { contains: search } },
                      { lastName: { contains: search } },
                      { email: { contains: search } },
                    ],
                  },
                },
              },
            ],
          }
        : {}),
    },
    include: centerInclude(today),
    orderBy: { name: "asc" },
  });
  res.json({ success: true, data: rows.map((row) => serializeCostCenter(row)) });
});

costCenterRouter.get("/options", ...optionsRead, async (req: AuthedRequest, res) => {
  const [owners, centers] = await Promise.all([
    prisma.membership.findMany({
      where: { organizationId: req.organizationId, employmentStatus: { not: "exited" } },
      select: {
        id: true,
        employmentStatus: true,
        designation: { select: { name: true } },
        user: { select: { firstName: true, lastName: true, email: true } },
      },
      orderBy: [{ user: { firstName: "asc" } }, { user: { lastName: "asc" } }],
    }),
    prisma.costCenter.findMany({
      where: { organizationId: req.organizationId, status: "active" },
      orderBy: { name: "asc" },
    }),
  ]);
  res.json({
    success: true,
    data: {
      owners: owners.map((row) => serializeCenterOwner(row)!),
      centers: centers.map((row) => serializeCostCenter({ ...row, owner: null })),
    },
  });
});

costCenterRouter.get("/reports", ...reportsRead, async (req: AuthedRequest, res) => {
  const canViewPayroll = Boolean(
    req.permissions?.includes("payroll.view") ||
    req.permissions?.includes("payroll.create") ||
    req.permissions?.includes("payroll.edit"),
  );
  const data = await getCenterReport(
    req.organizationId!,
    "cost",
    {
      period: typeof req.query.period === "string" ? req.query.period : undefined,
      centerId: typeof req.query.centerId === "string" ? req.query.centerId : undefined,
      departmentId: typeof req.query.departmentId === "string" ? req.query.departmentId : undefined,
    },
    canViewPayroll,
  );
  res.json({ success: true, data });
});

costCenterRouter.get("/reports/export", ...reportsRead, async (req: AuthedRequest, res) => {
  const canViewPayroll = Boolean(
    req.permissions?.includes("payroll.view") ||
    req.permissions?.includes("payroll.create") ||
    req.permissions?.includes("payroll.edit"),
  );
  const report = await getCenterReport(
    req.organizationId!,
    "cost",
    {
      period: typeof req.query.period === "string" ? req.query.period : undefined,
      centerId: typeof req.query.centerId === "string" ? req.query.centerId : undefined,
      departmentId: typeof req.query.departmentId === "string" ? req.query.departmentId : undefined,
    },
    canViewPayroll,
  );
  const csv = exportCenterReportToCsv(report, canViewPayroll);
  await writeAuditLog(prisma, {
    organizationId: req.organizationId!,
    actorUserId: req.user!.id,
    actorName: actorDisplayName(req.user),
    action: "REPORT_EXPORTED",
    entityType: "organization",
    entityId: req.organizationId!,
    description: `Exported Cost Center report for ${report.period}.`,
    metadata: { period: report.period, type: "cost" },
  });
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader(
    "Content-Disposition",
    `attachment; filename="cost_center_report_${report.period}.csv"`,
  );
  res.send(`\uFEFF${csv}\r\n`);
});

costCenterRouter.get(
  "/reports/:centerId/drilldown",
  ...reportsRead,
  async (req: AuthedRequest, res) => {
    const canViewPayroll = Boolean(
      req.permissions?.includes("payroll.view") ||
      req.permissions?.includes("payroll.create") ||
      req.permissions?.includes("payroll.edit"),
    );
    const data = await getCenterDrilldown(
      req.organizationId!,
      "cost",
      String(req.params.centerId),
      {
        period: typeof req.query.period === "string" ? req.query.period : undefined,
        departmentId:
          typeof req.query.departmentId === "string" ? req.query.departmentId : undefined,
      },
      canViewPayroll,
    );
    if (!data) {
      res.status(404).json({ success: false, message: "Cost center not found." });
      return;
    }
    res.json({ success: true, data });
  },
);

costCenterRouter.get(
  "/reports/:centerId/drilldown/export",
  ...reportsRead,
  async (req: AuthedRequest, res) => {
    const canViewPayroll = Boolean(
      req.permissions?.includes("payroll.view") ||
      req.permissions?.includes("payroll.create") ||
      req.permissions?.includes("payroll.edit"),
    );
    const drilldown = await getCenterDrilldown(
      req.organizationId!,
      "cost",
      String(req.params.centerId),
      {
        period: typeof req.query.period === "string" ? req.query.period : undefined,
        departmentId:
          typeof req.query.departmentId === "string" ? req.query.departmentId : undefined,
      },
      canViewPayroll,
    );
    if (!drilldown) {
      res.status(404).json({ success: false, message: "Cost center not found." });
      return;
    }
    const csv = exportCenterDrilldownToCsv(drilldown, canViewPayroll);
    await writeAuditLog(prisma, {
      organizationId: req.organizationId!,
      actorUserId: req.user!.id,
      actorName: actorDisplayName(req.user),
      action: "REPORT_EXPORTED",
      entityType: "organization",
      entityId: req.organizationId!,
      description: `Exported Cost Center drill-down for ${drilldown.center.name} (${drilldown.period}).`,
      metadata: { period: drilldown.period, type: "cost", centerId: drilldown.center.id },
    });
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="cost_center_${drilldown.center.code}_drilldown_${drilldown.period}.csv"`,
    );
    res.send(`\uFEFF${csv}\r\n`);
  },
);

costCenterRouter.post("/", ...manageWrite, async (req: AuthedRequest, res) => {
  const parsed = validateCostCenterCreate(req.body ?? {});
  if (!parsed.values) {
    res.status(400).json({
      success: false,
      message: COST_CENTER_MESSAGES.fieldsInvalid,
      fields: parsed.fields,
    });
    return;
  }

  const owner = await resolveOwnerMembership(req.organizationId!, parsed.values.ownerMembershipId);
  if (!owner.ok) {
    res.status(400).json({
      success: false,
      message: COST_CENTER_MESSAGES.fieldsInvalid,
      fields: { ownerMembershipId: COST_CENTER_MESSAGES.ownerInvalid },
    });
    return;
  }

  if (await nameKeyTaken(req.organizationId!, parsed.values.nameKey)) {
    res.status(409).json({
      success: false,
      message: COST_CENTER_MESSAGES.duplicateName,
      fields: { name: COST_CENTER_MESSAGES.duplicateName },
    });
    return;
  }

  if (await codeKeyTaken(req.organizationId!, parsed.values.codeKey)) {
    res.status(409).json({
      success: false,
      message: COST_CENTER_MESSAGES.duplicateCode,
      fields: { code: COST_CENTER_MESSAGES.duplicateCode },
    });
    return;
  }

  const actor = {
    organizationId: req.organizationId!,
    actorUserId: req.user!.id,
    actorName: actorDisplayName(req.user),
  };

  try {
    const today = toDateOnly(todayIsoDate());
    const saved = await prisma.$transaction(async (tx) => {
      const row = await tx.costCenter.create({
        data: {
          organizationId: req.organizationId!,
          name: parsed.values!.name,
          nameKey: parsed.values!.nameKey,
          code: parsed.values!.code,
          codeKey: parsed.values!.codeKey,
          ownerMembershipId: owner.id,
          budgetAmount: parsed.values!.budgetAmount,
          status: parsed.values!.status,
        },
        include: centerInclude(today),
      });
      const serialized = serializeCostCenter(row);
      await writeAuditLog(tx, {
        ...actor,
        action: "COST_CENTER_CREATED",
        entityType: "cost_center",
        entityId: row.id,
        ...snapshotDiff({}, costCenterSnapshot(serialized)),
      });
      return serialized;
    });
    res.status(201).json({
      success: true,
      message: "Cost center created successfully.",
      data: saved,
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      res.status(409).json({ success: false, message: COST_CENTER_MESSAGES.duplicateCode });
      return;
    }
    res.status(500).json({ success: false, message: COST_CENTER_MESSAGES.serverError });
  }
});

costCenterRouter.patch("/:id", ...manageWrite, async (req: AuthedRequest, res) => {
  const existing = await loadCostCenter(req.organizationId!, String(req.params.id));
  if (!existing) {
    notFound(res);
    return;
  }

  const parsed = validateCostCenterPatch(req.body ?? {});
  if (!parsed.values) {
    res.status(400).json({
      success: false,
      message: COST_CENTER_MESSAGES.fieldsInvalid,
      fields: parsed.fields,
    });
    return;
  }

  const nextOwnerId =
    parsed.values.ownerMembershipId !== undefined
      ? parsed.values.ownerMembershipId
      : existing.ownerMembershipId;
  const owner = await resolveOwnerMembership(
    req.organizationId!,
    nextOwnerId,
    existing.ownerMembershipId,
  );
  if (!owner.ok) {
    res.status(400).json({
      success: false,
      message: COST_CENTER_MESSAGES.fieldsInvalid,
      fields: { ownerMembershipId: COST_CENTER_MESSAGES.ownerInvalid },
    });
    return;
  }

  if (
    parsed.values.nameKey &&
    (await nameKeyTaken(req.organizationId!, parsed.values.nameKey, existing.id))
  ) {
    res.status(409).json({
      success: false,
      message: COST_CENTER_MESSAGES.duplicateName,
      fields: { name: COST_CENTER_MESSAGES.duplicateName },
    });
    return;
  }

  if (
    parsed.values.codeKey &&
    (await codeKeyTaken(req.organizationId!, parsed.values.codeKey, existing.id))
  ) {
    res.status(409).json({
      success: false,
      message: COST_CENTER_MESSAGES.duplicateCode,
      fields: { code: COST_CENTER_MESSAGES.duplicateCode },
    });
    return;
  }

  if (parsed.values!.status === "inactive" && existing.status !== "inactive") {
    const open = await countOpenCostCenterAssignments(req.organizationId!, existing.id);
    if (open > 0) {
      res.status(409).json({
        success: false,
        message: `This Cost Center is currently assigned to ${open} employee${open === 1 ? "" : "s"}. Reassign them before deactivating it.`,
        assignedCount: open,
      });
      return;
    }
  }

  const actor = {
    organizationId: req.organizationId!,
    actorUserId: req.user!.id,
    actorName: actorDisplayName(req.user),
  };

  try {
    const today = toDateOnly(todayIsoDate());
    const saved = await prisma.$transaction(async (tx) => {
      const row = await tx.costCenter.update({
        where: { id: existing.id },
        data: {
          ...(parsed.values!.name
            ? { name: parsed.values!.name, nameKey: parsed.values!.nameKey }
            : {}),
          ...(parsed.values!.code
            ? { code: parsed.values!.code, codeKey: parsed.values!.codeKey }
            : {}),
          ...(parsed.values!.ownerMembershipId !== undefined
            ? { ownerMembershipId: owner.id }
            : {}),
          ...(parsed.values!.budgetAmount !== undefined
            ? { budgetAmount: parsed.values!.budgetAmount }
            : {}),
          ...(parsed.values!.status ? { status: parsed.values!.status } : {}),
        },
        include: centerInclude(today),
      });
      const before = costCenterSnapshot(serializeCostCenter(existing));
      const serialized = serializeCostCenter(row);
      const after = costCenterSnapshot(serialized);
      await writeAuditLog(tx, {
        ...actor,
        action: "COST_CENTER_UPDATED",
        entityType: "cost_center",
        entityId: row.id,
        ...snapshotDiff(before, after),
      });
      return serialized;
    });
    res.json({ success: true, message: "Cost center updated successfully.", data: saved });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      res.status(409).json({ success: false, message: COST_CENTER_MESSAGES.duplicateCode });
      return;
    }
    res.status(500).json({ success: false, message: COST_CENTER_MESSAGES.serverError });
  }
});

costCenterRouter.patch("/:id/status", ...manageWrite, async (req: AuthedRequest, res) => {
  const parsed = z.object({ status: z.enum(["active", "inactive"]) }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      success: false,
      message: parsed.error.issues[0]?.message ?? COST_CENTER_MESSAGES.statusInvalid,
    });
    return;
  }

  const existing = await loadCostCenter(req.organizationId!, String(req.params.id));
  if (!existing) {
    notFound(res);
    return;
  }

  if (parsed.data.status === "inactive") {
    const open = await countOpenCostCenterAssignments(req.organizationId!, existing.id);
    if (open > 0) {
      res.status(409).json({
        success: false,
        message: `This Cost Center is currently assigned to ${open} employee${open === 1 ? "" : "s"}. Reassign them before deactivating it.`,
        assignedCount: open,
      });
      return;
    }
  }

  const actor = {
    organizationId: req.organizationId!,
    actorUserId: req.user!.id,
    actorName: actorDisplayName(req.user),
  };

  const today = toDateOnly(todayIsoDate());
  const saved = await prisma.$transaction(async (tx) => {
    const row = await tx.costCenter.update({
      where: { id: existing.id },
      data: { status: parsed.data.status },
      include: centerInclude(today),
    });
    const before = costCenterSnapshot(serializeCostCenter(existing));
    const serialized = serializeCostCenter(row);
    const after = costCenterSnapshot(serialized);
    await writeAuditLog(tx, {
      ...actor,
      action: "COST_CENTER_STATUS_CHANGED",
      entityType: "cost_center",
      entityId: row.id,
      ...snapshotDiff(before, after),
    });
    return serialized;
  });

  res.json({ success: true, message: "Cost center status updated.", data: saved });
});

costCenterRouter.delete("/:id", ...manageWrite, async (req: AuthedRequest, res) => {
  const existing = await loadCostCenter(req.organizationId!, String(req.params.id));
  if (!existing) {
    notFound(res);
    return;
  }

  const assigned = await prisma.membershipCostCenterAssignment.count({
    where: { organizationId: req.organizationId!, costCenterId: existing.id },
  });
  if (assigned > 0) {
    res.status(409).json({
      success: false,
      message: `This cost center is still used by ${assigned} assignment${assigned === 1 ? "" : "s"}. Reassign them before deleting it.`,
    });
    return;
  }

  await prisma.$transaction(async (tx) => {
    await tx.costCenter.delete({ where: { id: existing.id } });
    await writeAuditLog(tx, {
      organizationId: req.organizationId!,
      actorUserId: req.user!.id,
      actorName: actorDisplayName(req.user),
      action: "COST_CENTER_DELETED",
      entityType: "cost_center",
      entityId: existing.id,
      description: `Deleted cost center ${existing.name}.`,
    });
  });

  res.json({ success: true, message: "Cost center deleted." });
});

export default costCenterRouter;
