import { Router } from "express";
import { z } from "zod";
import { actorDisplayName, writeAuditLog } from "../../lib/audit.js";
import { FIRST_DAY_SELECT, firstDayHere } from "../../lib/employment-history.js";
import { HttpError } from "../../lib/http.js";
import { type Prisma, prisma } from "../../lib/prisma.js";
import {
  directoryScopeFilter,
  ensureMemberAccessible,
  loadDirectoryViewer,
  resolvePermissionScope,
} from "../../lib/employee-access.js";
import {
  requireAuth,
  requireAnyPermission,
  requirePermission,
  type AuthedRequest,
} from "../../middleware/auth.js";
import { assertPayrollUnlockedForDates } from "../../lib/payroll-lock.js";
import {
  isValidIsoDateString,
  planCloseOpenAssignment,
  todayIsoDate,
  toDateOnly,
} from "./centers.shared.js";
import { loadCurrentMemberCenters } from "./member-centers.js";
import { serializeCenterAssignmentSummary } from "./serialize-centers.js";

const assignmentRouter = Router({ mergeParams: true });

const assignWrite = [requireAuth, requirePermission("centers.assign")] as const;

const readAccess = [
  requireAuth,
  requireAnyPermission("centers.assign", "people.read", "people.edit"),
] as const;

const dateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a valid date.")
  .refine(isValidIsoDateString, "Enter a valid calendar date.");

const loadMembership = async (organizationId: string, membershipId: string) =>
  prisma.membership.findFirst({
    where: { id: membershipId, organizationId },
    include: {
      employmentStints: FIRST_DAY_SELECT.employmentStints,
      movesIn: FIRST_DAY_SELECT.movesIn,
      user: { select: { firstName: true, lastName: true, email: true } },
    },
  });

export const applyMemberCenterAssignment = async (
  tx: Prisma.TransactionClient,
  args: {
    organizationId: string;
    membershipId: string;
    actorUserId: string;
    actorName: string;
    costCenterId?: string | null;
    revenueCenterId?: string | null;
    effectiveFromIso: string;
  },
) => {
  const {
    organizationId,
    membershipId,
    actorUserId,
    actorName,
    costCenterId,
    revenueCenterId,
    effectiveFromIso,
  } = args;
  const effectiveFrom = toDateOnly(effectiveFromIso);
  const actor = { organizationId, actorUserId, actorName };

  if (costCenterId !== undefined) {
    const open = await tx.membershipCostCenterAssignment.findFirst({
      where: { organizationId, membershipId, effectiveTo: null },
      orderBy: { effectiveFrom: "desc" },
    });

    if (costCenterId === null) {
      if (open) {
        const plan = planCloseOpenAssignment(open.effectiveFrom, effectiveFromIso);
        if (plan.action === "reject") {
          throw Object.assign(new Error(plan.message), { status: 400 });
        }
        if (plan.action === "replace") {
          await tx.membershipCostCenterAssignment.delete({ where: { id: open.id } });
        } else {
          await tx.membershipCostCenterAssignment.update({
            where: { id: open.id },
            data: { effectiveTo: plan.effectiveTo },
          });
        }
        await writeAuditLog(tx, {
          ...actor,
          action: "EMPLOYEE_COST_CENTER_CLEARED",
          entityType: "membership",
          entityId: membershipId,
          changedFields: ["costCenterId"],
          previousValues: { costCenterId: open.costCenterId },
          updatedValues: { costCenterId: null },
        });
      }
    } else if (!open || open.costCenterId !== costCenterId) {
      if (open) {
        const plan = planCloseOpenAssignment(open.effectiveFrom, effectiveFromIso);
        if (plan.action === "reject") {
          throw Object.assign(new Error(plan.message), { status: 400 });
        }
        if (plan.action === "replace") {
          await tx.membershipCostCenterAssignment.delete({ where: { id: open.id } });
        } else {
          await tx.membershipCostCenterAssignment.update({
            where: { id: open.id },
            data: { effectiveTo: plan.effectiveTo },
          });
        }
      }
      await tx.membershipCostCenterAssignment.create({
        data: {
          organizationId,
          membershipId,
          costCenterId,
          effectiveFrom,
          createdByUserId: actorUserId,
        },
      });
      await writeAuditLog(tx, {
        ...actor,
        action: "EMPLOYEE_COST_CENTER_ASSIGNED",
        entityType: "membership",
        entityId: membershipId,
        changedFields: ["costCenterId"],
        previousValues: { costCenterId: open?.costCenterId ?? null },
        updatedValues: { costCenterId },
      });
    }
  }

  if (revenueCenterId !== undefined) {
    const open = await tx.membershipRevenueCenterAssignment.findFirst({
      where: { organizationId, membershipId, effectiveTo: null },
      orderBy: { effectiveFrom: "desc" },
    });

    if (revenueCenterId === null) {
      if (open) {
        const plan = planCloseOpenAssignment(open.effectiveFrom, effectiveFromIso);
        if (plan.action === "reject") {
          throw Object.assign(new Error(plan.message), { status: 400 });
        }
        if (plan.action === "replace") {
          await tx.membershipRevenueCenterAssignment.delete({ where: { id: open.id } });
        } else {
          await tx.membershipRevenueCenterAssignment.update({
            where: { id: open.id },
            data: { effectiveTo: plan.effectiveTo },
          });
        }
        await writeAuditLog(tx, {
          ...actor,
          action: "EMPLOYEE_REVENUE_CENTER_CLEARED",
          entityType: "membership",
          entityId: membershipId,
          changedFields: ["revenueCenterId"],
          previousValues: { revenueCenterId: open.revenueCenterId },
          updatedValues: { revenueCenterId: null },
        });
      }
    } else if (!open || open.revenueCenterId !== revenueCenterId) {
      if (open) {
        const plan = planCloseOpenAssignment(open.effectiveFrom, effectiveFromIso);
        if (plan.action === "reject") {
          throw Object.assign(new Error(plan.message), { status: 400 });
        }
        if (plan.action === "replace") {
          await tx.membershipRevenueCenterAssignment.delete({ where: { id: open.id } });
        } else {
          await tx.membershipRevenueCenterAssignment.update({
            where: { id: open.id },
            data: { effectiveTo: plan.effectiveTo },
          });
        }
      }
      await tx.membershipRevenueCenterAssignment.create({
        data: {
          organizationId,
          membershipId,
          revenueCenterId,
          effectiveFrom,
          createdByUserId: actorUserId,
        },
      });
      await writeAuditLog(tx, {
        ...actor,
        action: "EMPLOYEE_REVENUE_CENTER_ASSIGNED",
        entityType: "membership",
        entityId: membershipId,
        changedFields: ["revenueCenterId"],
        previousValues: { revenueCenterId: open?.revenueCenterId ?? null },
        updatedValues: { revenueCenterId },
      });
    }
  }
};

assignmentRouter.get("/:membershipId/center-assignments", ...readAccess, async (req, res) => {
  const authed = req as AuthedRequest;
  const membership = await loadMembership(authed.organizationId!, String(req.params.membershipId));
  if (!membership) {
    res.status(404).json({ success: false, message: "Person not found." });
    return;
  }

  const access = await ensureMemberAccessible(authed, res, membership, "people.read");
  if (!access) {
    return;
  }

  const [costHistory, revenueHistory, current] = await Promise.all([
    prisma.membershipCostCenterAssignment.findMany({
      where: { organizationId: authed.organizationId, membershipId: membership.id },
      include: {
        costCenter: { select: { id: true, name: true, code: true, status: true } },
        createdBy: { select: { firstName: true, lastName: true, email: true } },
      },
      orderBy: [{ effectiveFrom: "desc" }, { createdAt: "desc" }],
    }),
    prisma.membershipRevenueCenterAssignment.findMany({
      where: { organizationId: authed.organizationId, membershipId: membership.id },
      include: {
        revenueCenter: { select: { id: true, name: true, code: true, status: true } },
        createdBy: { select: { firstName: true, lastName: true, email: true } },
      },
      orderBy: [{ effectiveFrom: "desc" }, { createdAt: "desc" }],
    }),
    loadCurrentMemberCenters(authed.organizationId!, membership.id),
  ]);

  res.json({
    success: true,
    data: {
      ...current,
      costCenterHistory: costHistory.map((row) =>
        serializeCenterAssignmentSummary({
          id: row.id,
          effectiveFrom: row.effectiveFrom,
          effectiveTo: row.effectiveTo,
          center: row.costCenter,
          changedBy: row.createdBy
            ? `${row.createdBy.firstName} ${row.createdBy.lastName}`.trim() || row.createdBy.email
            : null,
          changedAt: row.createdAt.toISOString(),
        }),
      ),
      revenueCenterHistory: revenueHistory.map((row) =>
        serializeCenterAssignmentSummary({
          id: row.id,
          effectiveFrom: row.effectiveFrom,
          effectiveTo: row.effectiveTo,
          center: row.revenueCenter,
          changedBy: row.createdBy
            ? `${row.createdBy.firstName} ${row.createdBy.lastName}`.trim() || row.createdBy.email
            : null,
          changedAt: row.createdAt.toISOString(),
        }),
      ),
    },
  });
});

const centersBodySchema = z.object({
  costCenterId: z.string().trim().min(1).nullable().optional(),
  revenueCenterId: z.string().trim().min(1).nullable().optional(),
  effectiveFrom: dateSchema.optional(),
  payrollOverrideReason: z.string().trim().optional(),
});

assignmentRouter.put("/:membershipId/centers", ...assignWrite, async (req, res) => {
  const authed = req as AuthedRequest;
  const parsed = centersBodySchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({
      success: false,
      message: parsed.error.issues[0]?.message ?? "Invalid center assignment.",
    });
    return;
  }

  if (parsed.data.costCenterId === undefined && parsed.data.revenueCenterId === undefined) {
    res.status(400).json({ success: false, message: "No center assignment changes provided." });
    return;
  }

  const membership = await loadMembership(authed.organizationId!, String(req.params.membershipId));
  if (!membership) {
    res.status(404).json({ success: false, message: "Person not found." });
    return;
  }

  const access = await ensureMemberAccessible(authed, res, membership, "centers.assign");
  if (!access) {
    return;
  }

  const effectiveFromIso = parsed.data.effectiveFrom ?? todayIsoDate();

  const firstDay = firstDayHere(membership);
  if (firstDay) {
    const joinedOnIso = firstDay.toISOString().slice(0, 10);
    if (effectiveFromIso < joinedOnIso) {
      res.status(400).json({
        success: false,
        message: `Effective date cannot be earlier than the employee's joining date (${joinedOnIso}).`,
      });
      return;
    }
  }

  try {
    await assertPayrollUnlockedForDates(
      prisma,
      authed.organizationId!,
      effectiveFromIso,
      effectiveFromIso,
      {
        grantedPermissions: authed.permissions,
        payrollOverrideReason: parsed.data.payrollOverrideReason,
        actorUserId: authed.user?.id,
        actorName: actorDisplayName(authed.user),
        feature: "centers",
      },
    );
  } catch (error) {
    if (error instanceof HttpError) {
      res.status(error.status).json({ success: false, message: error.message });
      return;
    }
    throw error;
  }

  const organizationId = authed.organizationId!;
  const actor = {
    organizationId,
    actorUserId: authed.user!.id,
    actorName: actorDisplayName(authed.user) || "Admin",
  };

  if (parsed.data.costCenterId !== undefined && parsed.data.costCenterId !== null) {
    const center = await prisma.costCenter.findFirst({
      where: { id: parsed.data.costCenterId, organizationId, status: "active" },
    });
    if (!center) {
      res.status(400).json({
        success: false,
        message: "Select an active cost center.",
      });
      return;
    }
  }

  if (parsed.data.revenueCenterId !== undefined && parsed.data.revenueCenterId !== null) {
    const center = await prisma.revenueCenter.findFirst({
      where: { id: parsed.data.revenueCenterId, organizationId, status: "active" },
    });
    if (!center) {
      res.status(400).json({
        success: false,
        message: "Select an active revenue center.",
      });
      return;
    }
  }

  try {
    await prisma.$transaction(async (tx) => {
      await applyMemberCenterAssignment(tx, {
        organizationId,
        membershipId: membership.id,
        actorUserId: authed.user!.id,
        actorName: actor.actorName,
        costCenterId: parsed.data.costCenterId,
        revenueCenterId: parsed.data.revenueCenterId,
        effectiveFromIso,
      });
    });
  } catch (error) {
    if (
      error &&
      typeof error === "object" &&
      "status" in error &&
      Number((error as { status: number }).status) === 400
    ) {
      res.status(400).json({
        success: false,
        message: error instanceof Error ? error.message : "Invalid center assignment.",
      });
      return;
    }
    throw error;
  }

  res.json({ success: true, message: "Center assignments updated." });
});

const bulkAssignSchema = z.object({
  membershipIds: z.array(z.string().trim().min(1)).min(1, "Select at least one employee."),
  costCenterId: z.string().trim().min(1).nullable().optional(),
  revenueCenterId: z.string().trim().min(1).nullable().optional(),
  effectiveFrom: dateSchema.optional(),
  payrollOverrideReason: z.string().trim().optional(),
});

assignmentRouter.post("/bulk-center-assignment", ...assignWrite, async (req, res) => {
  const authed = req as AuthedRequest;
  const parsed = bulkAssignSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({
      success: false,
      message: parsed.error.issues[0]?.message ?? "Invalid bulk assignment data.",
    });
    return;
  }

  const organizationId = authed.organizationId!;
  const effectiveFromIso = parsed.data.effectiveFrom ?? todayIsoDate();

  try {
    await assertPayrollUnlockedForDates(
      prisma,
      organizationId,
      effectiveFromIso,
      effectiveFromIso,
      {
        grantedPermissions: authed.permissions,
        payrollOverrideReason: parsed.data.payrollOverrideReason,
        actorUserId: authed.user?.id,
        actorName: actorDisplayName(authed.user),
        feature: "centers",
      },
    );
  } catch (error) {
    if (error instanceof HttpError) {
      res.status(error.status).json({ success: false, message: error.message });
      return;
    }
    throw error;
  }

  const viewer = await loadDirectoryViewer(authed);
  if (!viewer) {
    res.status(403).json({ success: false, message: "You do not have access to this entity." });
    return;
  }
  const scope = await resolvePermissionScope(organizationId, viewer, "centers.assign");
  const scopeWhere = await directoryScopeFilter(organizationId, scope, viewer);

  if (parsed.data.costCenterId !== undefined && parsed.data.costCenterId !== null) {
    const center = await prisma.costCenter.findFirst({
      where: { id: parsed.data.costCenterId, organizationId, status: "active" },
    });
    if (!center) {
      res.status(400).json({ success: false, message: "Select an active cost center." });
      return;
    }
  }

  if (parsed.data.revenueCenterId !== undefined && parsed.data.revenueCenterId !== null) {
    const center = await prisma.revenueCenter.findFirst({
      where: { id: parsed.data.revenueCenterId, organizationId, status: "active" },
    });
    if (!center) {
      res.status(400).json({ success: false, message: "Select an active revenue center." });
      return;
    }
  }

  const where: Prisma.MembershipWhereInput = {
    id: { in: parsed.data.membershipIds },
    organizationId,
    ...(scopeWhere ? { AND: [scopeWhere] } : {}),
  };

  const memberships = await prisma.membership.findMany({
    where,
    include: {
      employmentStints: FIRST_DAY_SELECT.employmentStints,
      movesIn: FIRST_DAY_SELECT.movesIn,
      user: { select: { firstName: true, lastName: true, email: true } },
    },
  });

  const actor = {
    organizationId,
    actorUserId: authed.user!.id,
    actorName: actorDisplayName(authed.user) || "Admin",
  };

  const skipped: Array<{
    membershipId: string;
    employeeNumber: string;
    name: string;
    reason: string;
  }> = [];

  const eligible: typeof memberships = [];

  for (const m of memberships) {
    const name =
      [m.user?.firstName, m.user?.lastName].filter(Boolean).join(" ") ||
      m.user?.email ||
      "Employee";
    const employeeNumber = m.employeeNumber || "";

    const firstDay = firstDayHere(m);
    if (firstDay) {
      const joinedOnIso = firstDay.toISOString().slice(0, 10);
      if (effectiveFromIso < joinedOnIso) {
        skipped.push({
          membershipId: m.id,
          employeeNumber,
          name,
          reason: `Effective date ${effectiveFromIso} is earlier than joining date ${joinedOnIso}.`,
        });
        continue;
      }
    }
    eligible.push(m);
  }

  let updatedCount = 0;
  for (const m of eligible) {
    const name =
      [m.user?.firstName, m.user?.lastName].filter(Boolean).join(" ") ||
      m.user?.email ||
      "Employee";
    const employeeNumber = m.employeeNumber || "";

    try {
      await prisma.$transaction(async (tx) => {
        await applyMemberCenterAssignment(tx, {
          organizationId,
          membershipId: m.id,
          actorUserId: authed.user!.id,
          actorName: actor.actorName,
          costCenterId: parsed.data.costCenterId,
          revenueCenterId: parsed.data.revenueCenterId,
          effectiveFromIso,
        });
      });
      updatedCount++;
    } catch (error) {
      if (
        error &&
        typeof error === "object" &&
        "status" in error &&
        Number((error as { status: number }).status) === 400
      ) {
        skipped.push({
          membershipId: m.id,
          employeeNumber,
          name,
          reason: error instanceof Error ? error.message : "Invalid center assignment.",
        });
        continue;
      }
      throw error;
    }
  }

  if (updatedCount > 0) {
    await writeAuditLog(prisma, {
      ...actor,
      action: "EMPLOYEES_BULK_CENTER_ASSIGNED",
      entityType: "organization",
      entityId: organizationId,
      description: `Bulk assigned center(s) to ${updatedCount} employees (${skipped.length} skipped).`,
      metadata: {
        updatedCount,
        skippedCount: skipped.length,
        effectiveFrom: effectiveFromIso,
        costCenterId: parsed.data.costCenterId ?? null,
        revenueCenterId: parsed.data.revenueCenterId ?? null,
      },
    });
  }

  res.json({
    success: true,
    message: `Updated ${updatedCount} employee${updatedCount === 1 ? "" : "s"}.${skipped.length ? ` ${skipped.length} skipped.` : ""}`,
    data: {
      updatedCount,
      skippedCount: skipped.length,
      skipped,
    },
  });
});

export default assignmentRouter;
