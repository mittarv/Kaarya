import { Router } from "express";
import { actorDisplayName, writeAuditLog } from "../../lib/audit.js";
import { ensureMemberAccessible } from "../../lib/employee-access.js";
import { prisma } from "../../lib/prisma.js";
import { requireAuth, requireAnyPermission, type AuthedRequest } from "../../middleware/auth.js";
import { LEGAL_ENTITY_MESSAGES } from "./statutory.constants.js";
import {
  loadCurrentLegalEntity,
  planCloseOpenAssignment,
  todayIsoDate,
  toDateOnly,
} from "./statutory.shared.js";
import { assignLegalEntitySchema } from "./statutory.validation.js";
import { serializeLegalEntityAssignment } from "./serialize-statutory.js";

const legalEntityAssignmentRouter = Router({ mergeParams: true });

const assignWrite = [
  requireAuth,
  requireAnyPermission("legal_entity.manage", "people.edit"),
] as const;

const readAccess = [
  requireAuth,
  requireAnyPermission("legal_entity.manage", "people.read", "people.edit"),
] as const;

const loadMembership = async (organizationId: string, membershipId: string) =>
  prisma.membership.findFirst({
    where: { id: membershipId, organizationId },
  });

legalEntityAssignmentRouter.get(
  "/:membershipId/legal-entity-assignments",
  ...readAccess,
  async (req, res) => {
    const authed = req as AuthedRequest;
    const membership = await loadMembership(
      authed.organizationId!,
      String(req.params.membershipId),
    );
    if (!membership) {
      res.status(404).json({ success: false, message: "Person not found." });
      return;
    }

    const access = await ensureMemberAccessible(
      authed,
      res,
      membership,
      (authed.permissions || []).includes("legal_entity.manage")
        ? "legal_entity.manage"
        : "people.read",
    );
    if (!access) return;

    const [history, current] = await Promise.all([
      prisma.membershipLegalEntityAssignment.findMany({
        where: { organizationId: authed.organizationId, membershipId: membership.id },
        include: {
          legalEntity: {
            select: { id: true, name: true, country: true, currency: true },
          },
        },
        orderBy: [{ effectiveFrom: "desc" }, { createdAt: "desc" }],
      }),
      loadCurrentLegalEntity(authed.organizationId!, membership.id),
    ]);

    res.json({
      success: true,
      data: {
        currentLegalEntity: current,
        history: history.map(serializeLegalEntityAssignment),
      },
    });
  },
);

legalEntityAssignmentRouter.put("/:membershipId/legal-entity", ...assignWrite, async (req, res) => {
  const authed = req as AuthedRequest;
  const parsed = assignLegalEntitySchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({
      success: false,
      message: parsed.error.issues[0]?.message ?? "Invalid legal entity assignment.",
    });
    return;
  }

  const membership = await loadMembership(authed.organizationId!, String(req.params.membershipId));
  if (!membership) {
    res.status(404).json({ success: false, message: "Person not found." });
    return;
  }

  const access = await ensureMemberAccessible(
    authed,
    res,
    membership,
    (authed.permissions || []).includes("legal_entity.manage")
      ? "legal_entity.manage"
      : "people.edit",
  );
  if (!access) return;

  const organizationId = authed.organizationId!;
  const effectiveFromIso = parsed.data.effectiveFrom || todayIsoDate();
  const effectiveFrom = toDateOnly(effectiveFromIso);

  if (parsed.data.legalEntityId) {
    const entity = await prisma.legalEntity.findFirst({
      where: {
        id: parsed.data.legalEntityId,
        organizationId,
        status: "active",
      },
    });
    if (!entity) {
      res.status(400).json({
        success: false,
        message: LEGAL_ENTITY_MESSAGES.notFound,
      });
      return;
    }
  }

  const actor = {
    organizationId,
    actorUserId: authed.user!.id,
    actorName: actorDisplayName(authed.user),
  };

  try {
    await prisma.$transaction(async (tx) => {
      const open = await tx.membershipLegalEntityAssignment.findFirst({
        where: { organizationId, membershipId: membership.id, effectiveTo: null },
        orderBy: { effectiveFrom: "desc" },
      });

      if (parsed.data.legalEntityId === null) {
        if (open) {
          const plan = planCloseOpenAssignment(open.effectiveFrom, effectiveFromIso);
          if (plan.action === "reject") {
            throw Object.assign(new Error(plan.message), { status: 400 });
          }
          if (plan.action === "replace") {
            await tx.membershipLegalEntityAssignment.delete({ where: { id: open.id } });
          } else {
            await tx.membershipLegalEntityAssignment.update({
              where: { id: open.id },
              data: { effectiveTo: plan.effectiveTo },
            });
          }
          await writeAuditLog(tx, {
            ...actor,
            action: "EMPLOYEE_LEGAL_ENTITY_CLEARED",
            entityType: "membership",
            entityId: membership.id,
            module: "payroll",
            feature: "statutory_compliance",
            changedFields: ["legalEntityId"],
            previousValues: { legalEntityId: open.legalEntityId },
            updatedValues: { legalEntityId: null },
          });
        }
      } else if (!open || open.legalEntityId !== parsed.data.legalEntityId) {
        if (open) {
          const plan = planCloseOpenAssignment(open.effectiveFrom, effectiveFromIso);
          if (plan.action === "reject") {
            throw Object.assign(new Error(plan.message), { status: 400 });
          }
          if (plan.action === "replace") {
            await tx.membershipLegalEntityAssignment.delete({ where: { id: open.id } });
          } else {
            await tx.membershipLegalEntityAssignment.update({
              where: { id: open.id },
              data: { effectiveTo: plan.effectiveTo },
            });
          }
        }
        await tx.membershipLegalEntityAssignment.create({
          data: {
            organizationId,
            membershipId: membership.id,
            legalEntityId: parsed.data.legalEntityId!,
            effectiveFrom,
            createdByUserId: authed.user!.id,
          },
        });
        await writeAuditLog(tx, {
          ...actor,
          action: "EMPLOYEE_LEGAL_ENTITY_ASSIGNED",
          entityType: "membership",
          entityId: membership.id,
          module: "payroll",
          feature: "statutory_compliance",
          changedFields: ["legalEntityId"],
          previousValues: { legalEntityId: open?.legalEntityId ?? null },
          updatedValues: { legalEntityId: parsed.data.legalEntityId },
          metadata: { effectiveFrom: effectiveFromIso },
        });
      }
    });

    const current = await loadCurrentLegalEntity(organizationId, membership.id);
    res.json({
      success: true,
      message: "Legal entity assignment saved.",
      data: { currentLegalEntity: current },
    });
  } catch (error) {
    const status = (error as { status?: number }).status;
    if (status === 400) {
      res.status(400).json({
        success: false,
        message: error instanceof Error ? error.message : "Invalid assignment.",
      });
      return;
    }
    throw error;
  }
});

export default legalEntityAssignmentRouter;
