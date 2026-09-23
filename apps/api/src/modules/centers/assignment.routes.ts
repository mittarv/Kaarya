import { Router } from "express";
import { z } from "zod";
import { actorDisplayName, writeAuditLog } from "../../lib/audit.js";
import { prisma } from "../../lib/prisma.js";
import { ensureMemberAccessible } from "../../lib/employee-access.js";
import {
  requireAuth,
  requireAnyPermission,
  requirePermission,
  type AuthedRequest,
} from "../../middleware/auth.js";
import { subtractOneDay, todayIsoDate, toDateOnly } from "./centers.shared.js";
import { serializeCenterAssignmentSummary } from "./serialize-centers.js";

const assignmentRouter = Router({ mergeParams: true });

const assignWrite = [requireAuth, requirePermission("centers.assign")] as const;

const readAccess = [
  requireAuth,
  requireAnyPermission("centers.assign", "people.read", "people.edit"),
] as const;

const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a valid date.");

const loadMembership = async (organizationId: string, membershipId: string) =>
  prisma.membership.findFirst({
    where: { id: membershipId, organizationId },
  });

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

  const [costHistory, revenueHistory, openCost, openRevenue] = await Promise.all([
    prisma.membershipCostCenterAssignment.findMany({
      where: { organizationId: authed.organizationId, membershipId: membership.id },
      include: {
        costCenter: { select: { id: true, name: true, code: true, status: true } },
      },
      orderBy: [{ effectiveFrom: "desc" }, { createdAt: "desc" }],
    }),
    prisma.membershipRevenueCenterAssignment.findMany({
      where: { organizationId: authed.organizationId, membershipId: membership.id },
      include: {
        revenueCenter: { select: { id: true, name: true, code: true, status: true } },
      },
      orderBy: [{ effectiveFrom: "desc" }, { createdAt: "desc" }],
    }),
    prisma.membershipCostCenterAssignment.findFirst({
      where: {
        organizationId: authed.organizationId,
        membershipId: membership.id,
        effectiveTo: null,
      },
      include: {
        costCenter: { select: { id: true, name: true, code: true, status: true } },
      },
      orderBy: { effectiveFrom: "desc" },
    }),
    prisma.membershipRevenueCenterAssignment.findFirst({
      where: {
        organizationId: authed.organizationId,
        membershipId: membership.id,
        effectiveTo: null,
      },
      include: {
        revenueCenter: { select: { id: true, name: true, code: true, status: true } },
      },
      orderBy: { effectiveFrom: "desc" },
    }),
  ]);

  res.json({
    success: true,
    data: {
      currentCostCenter: openCost
        ? serializeCenterAssignmentSummary({
            id: openCost.id,
            effectiveFrom: openCost.effectiveFrom,
            effectiveTo: openCost.effectiveTo,
            center: openCost.costCenter,
          })
        : null,
      currentRevenueCenter: openRevenue
        ? serializeCenterAssignmentSummary({
            id: openRevenue.id,
            effectiveFrom: openRevenue.effectiveFrom,
            effectiveTo: openRevenue.effectiveTo,
            center: openRevenue.revenueCenter,
          })
        : null,
      costCenterHistory: costHistory.map((row) =>
        serializeCenterAssignmentSummary({
          id: row.id,
          effectiveFrom: row.effectiveFrom,
          effectiveTo: row.effectiveTo,
          center: row.costCenter,
        }),
      ),
      revenueCenterHistory: revenueHistory.map((row) =>
        serializeCenterAssignmentSummary({
          id: row.id,
          effectiveFrom: row.effectiveFrom,
          effectiveTo: row.effectiveTo,
          center: row.revenueCenter,
        }),
      ),
    },
  });
});

const centersBodySchema = z.object({
  costCenterId: z.string().trim().min(1).nullable().optional(),
  revenueCenterId: z.string().trim().min(1).nullable().optional(),
  effectiveFrom: dateSchema.optional(),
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

  const access = await ensureMemberAccessible(authed, res, membership, "people.read");
  if (!access) {
    return;
  }

  const effectiveFromIso = parsed.data.effectiveFrom ?? todayIsoDate();
  const effectiveFrom = toDateOnly(effectiveFromIso);
  const closeTo = toDateOnly(subtractOneDay(effectiveFromIso));

  const organizationId = authed.organizationId!;
  const actor = {
    organizationId,
    actorUserId: authed.user!.id,
    actorName: actorDisplayName(authed.user),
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

  await prisma.$transaction(async (tx) => {
    if (parsed.data.costCenterId !== undefined) {
      const open = await tx.membershipCostCenterAssignment.findFirst({
        where: { organizationId, membershipId: membership.id, effectiveTo: null },
        orderBy: { effectiveFrom: "desc" },
      });

      if (parsed.data.costCenterId === null) {
        if (open) {
          await tx.membershipCostCenterAssignment.update({
            where: { id: open.id },
            data: { effectiveTo: closeTo },
          });
          await writeAuditLog(tx, {
            ...actor,
            action: "EMPLOYEE_COST_CENTER_CLEARED",
            entityType: "membership",
            entityId: membership.id,
            changedFields: ["costCenterId"],
            previousValues: { costCenterId: open.costCenterId },
            updatedValues: { costCenterId: null },
          });
        }
      } else if (!open || open.costCenterId !== parsed.data.costCenterId) {
        if (open) {
          await tx.membershipCostCenterAssignment.update({
            where: { id: open.id },
            data: { effectiveTo: closeTo },
          });
        }
        await tx.membershipCostCenterAssignment.create({
          data: {
            organizationId,
            membershipId: membership.id,
            costCenterId: parsed.data.costCenterId,
            effectiveFrom,
            createdByUserId: authed.user!.id,
          },
        });
        await writeAuditLog(tx, {
          ...actor,
          action: "EMPLOYEE_COST_CENTER_ASSIGNED",
          entityType: "membership",
          entityId: membership.id,
          changedFields: ["costCenterId"],
          previousValues: { costCenterId: open?.costCenterId ?? null },
          updatedValues: { costCenterId: parsed.data.costCenterId },
        });
      }
    }

    if (parsed.data.revenueCenterId !== undefined) {
      const open = await tx.membershipRevenueCenterAssignment.findFirst({
        where: { organizationId, membershipId: membership.id, effectiveTo: null },
        orderBy: { effectiveFrom: "desc" },
      });

      if (parsed.data.revenueCenterId === null) {
        if (open) {
          await tx.membershipRevenueCenterAssignment.update({
            where: { id: open.id },
            data: { effectiveTo: closeTo },
          });
          await writeAuditLog(tx, {
            ...actor,
            action: "EMPLOYEE_REVENUE_CENTER_CLEARED",
            entityType: "membership",
            entityId: membership.id,
            changedFields: ["revenueCenterId"],
            previousValues: { revenueCenterId: open.revenueCenterId },
            updatedValues: { revenueCenterId: null },
          });
        }
      } else if (!open || open.revenueCenterId !== parsed.data.revenueCenterId) {
        if (open) {
          await tx.membershipRevenueCenterAssignment.update({
            where: { id: open.id },
            data: { effectiveTo: closeTo },
          });
        }
        await tx.membershipRevenueCenterAssignment.create({
          data: {
            organizationId,
            membershipId: membership.id,
            revenueCenterId: parsed.data.revenueCenterId,
            effectiveFrom,
            createdByUserId: authed.user!.id,
          },
        });
        await writeAuditLog(tx, {
          ...actor,
          action: "EMPLOYEE_REVENUE_CENTER_ASSIGNED",
          entityType: "membership",
          entityId: membership.id,
          changedFields: ["revenueCenterId"],
          previousValues: { revenueCenterId: open?.revenueCenterId ?? null },
          updatedValues: { revenueCenterId: parsed.data.revenueCenterId },
        });
      }
    }
  });

  res.json({ success: true, message: "Center assignments updated." });
});

export default assignmentRouter;
