import { Router, type NextFunction, type Response } from "express";
import { actorDisplayName, writeAuditLog } from "../../lib/audit.js";
import { directoryScopeFilter, resolvePermissionScope } from "../../lib/people-directory-scope.js";
import { prisma } from "../../lib/prisma.js";
import {
  requireAnyPermission,
  requireAuth,
  requirePermission,
  type AuthedRequest,
} from "../../middleware/auth.js";
import {
  calculateNoticePreview,
  getOrSeedNoticePolicy,
  updateNoticePolicy,
} from "./notice-policy.service.js";
import { parseUpdateNoticePolicy } from "./notice-policy.validation.js";
import { serializeNoticePolicy, serializeNoticePreview } from "./serialize-notice-policy.js";
import {
  getOrSeedClearanceTemplate,
  updateClearanceTemplate,
  getClearanceRunForCase,
  updateClearanceItem,
} from "./clearance.service.js";
import { parseUpdateClearanceTemplate, parseUpdateClearanceItem } from "./clearance.validation.js";
import { serializeClearanceTemplate, serializeClearanceRun } from "./serialize-clearance.js";
import { getOrInitSettlementCase, updateSettlementCase } from "./settlement.service.js";
import { parseUpdateSettlement } from "./settlement.validation.js";
import { serializeSettlementCase } from "./serialize-settlement.js";

export const exitRouter = Router();

type AsyncRoute = (req: AuthedRequest, res: Response, next: NextFunction) => Promise<void> | void;

const runAsync =
  (handler: AsyncRoute) => (req: AuthedRequest, res: Response, next: NextFunction) => {
    void Promise.resolve(handler(req, res, next)).catch(next);
  };

const viewerFromReq = async (req: AuthedRequest) => {
  const membership = await prisma.membership.findFirst({
    where: { id: req.membershipId!, organizationId: req.organizationId! },
    select: {
      id: true,
      userId: true,
      departmentId: true,
      roleSlug: true,
      designationId: true,
    },
  });
  if (!membership) return null;
  return {
    membershipId: membership.id,
    userId: membership.userId,
    departmentId: membership.departmentId,
    roleSlug: membership.roleSlug,
    designationId: membership.designationId,
  };
};

const membershipIdsForScope = async (req: AuthedRequest) => {
  const viewer = await viewerFromReq(req);
  if (!viewer) return { scope: "SELF" as const, membershipIds: [] as string[] };
  const scope = await resolvePermissionScope(req.organizationId!, viewer, "exit.view");
  const filter = await directoryScopeFilter(req.organizationId!, scope, viewer);
  if (!filter) {
    return { scope, membershipIds: null as string[] | null };
  }
  const rows = await prisma.membership.findMany({
    where: { organizationId: req.organizationId!, ...filter },
    select: { id: true },
  });
  return { scope, membershipIds: rows.map((r) => r.id) };
};

/**
 * GET /api/org/exit/notice-policy
 * Get entity-level notice period policy (Ops / configure).
 */
exitRouter.get(
  "/notice-policy",
  requireAuth,
  requireAnyPermission("exit.view", "exit.configure_fields"),
  runAsync(async (req, res) => {
    const policy = await getOrSeedNoticePolicy(req.organizationId!);
    res.json({ success: true, data: serializeNoticePolicy(policy) });
  }),
);

/**
 * PUT /api/org/exit/notice-policy
 * Update notice period policy (default notice days and rules by employee type).
 */
exitRouter.put(
  "/notice-policy",
  requireAuth,
  requireAnyPermission("exit.configure_fields", "policies.configure"),
  runAsync(async (req, res) => {
    const parsed = parseUpdateNoticePolicy(req.body);
    if (!parsed.ok) {
      res.status(400).json({ success: false, message: parsed.message });
      return;
    }

    const previous = await getOrSeedNoticePolicy(req.organizationId!);
    const updated = await updateNoticePolicy(req.organizationId!, parsed.data);

    await writeAuditLog(prisma, {
      organizationId: req.organizationId!,
      actorUserId: req.user?.id,
      actorName: actorDisplayName(req.user),
      action: "UPDATE",
      entityType: "exit_notice_policy",
      entityId: updated.id,
      module: "operations",
      feature: "exit_management",
      description: `Updated notice period policy (default: ${updated.defaultNoticeDays} days)`,
      previousValues: {
        defaultNoticeDays: previous.defaultNoticeDays,
        rules: previous.rulesJson,
      },
      updatedValues: {
        defaultNoticeDays: updated.defaultNoticeDays,
        rules: updated.rulesJson,
      },
    });

    res.json({
      success: true,
      message: "Notice period policy updated.",
      data: serializeNoticePolicy(updated),
    });
  }),
);

/**
 * GET /api/org/exit/notice-preview
 * Compute preview notice calculation for caller or specified employee.
 */
exitRouter.get(
  "/notice-preview",
  requireAuth,
  runAsync(async (req, res) => {
    const callerMembershipId = req.membershipId!;
    const requestedMembershipId =
      typeof req.query.membershipId === "string" && req.query.membershipId.trim()
        ? req.query.membershipId.trim()
        : null;

    let targetMembershipId = callerMembershipId;
    if (requestedMembershipId && requestedMembershipId !== callerMembershipId) {
      const permissions = req.permissions || [];
      const canViewOthers =
        permissions.includes("exit.view") || permissions.includes("exit.create_offboarding");
      if (!canViewOthers) {
        res.status(403).json({
          success: false,
          message: "You cannot preview notice for another employee.",
        });
        return;
      }
      if (permissions.includes("exit.view") && !permissions.includes("exit.create_offboarding")) {
        const { membershipIds } = await membershipIdsForScope(req);
        if (membershipIds && !membershipIds.includes(requestedMembershipId)) {
          res.status(403).json({
            success: false,
            message: "Outside your exit access scope.",
          });
          return;
        }
      }
      const membership = await prisma.membership.findFirst({
        where: { id: requestedMembershipId, organizationId: req.organizationId! },
        select: { id: true },
      });
      if (!membership) {
        res.status(404).json({ success: false, message: "Employee not found." });
        return;
      }
      targetMembershipId = requestedMembershipId;
    }

    const proposedLWD =
      typeof req.query.proposedLastWorkingDay === "string" &&
      req.query.proposedLastWorkingDay.trim()
        ? req.query.proposedLastWorkingDay.trim()
        : null;

    try {
      const preview = await calculateNoticePreview(
        req.organizationId!,
        targetMembershipId,
        proposedLWD,
      );
      res.json({ success: true, data: serializeNoticePreview(preview) });
    } catch (err) {
      res.status(404).json({
        success: false,
        message: err instanceof Error ? err.message : "Could not compute notice preview.",
      });
    }
  }),
);

/**
 * GET /api/org/exit/clearance/templates
 * Get entity-level clearance checklist template and items.
 */
exitRouter.get(
  "/clearance/templates",
  requireAuth,
  requireAnyPermission("exit.configure_fields", "exit.view"),
  runAsync(async (req, res) => {
    const template = await getOrSeedClearanceTemplate(req.organizationId!);
    res.json({ success: true, data: serializeClearanceTemplate(template) });
  }),
);

/**
 * PUT /api/org/exit/clearance/templates
 * Update clearance checklist template items.
 */
exitRouter.put(
  "/clearance/templates",
  requireAuth,
  requireAnyPermission("exit.configure_fields", "policies.configure"),
  runAsync(async (req, res) => {
    const parsed = parseUpdateClearanceTemplate(req.body);
    if (!parsed.ok) {
      res.status(400).json({ success: false, message: parsed.message });
      return;
    }

    const updated = await updateClearanceTemplate(req.organizationId!, parsed.data);

    await writeAuditLog(prisma, {
      organizationId: req.organizationId!,
      actorUserId: req.user?.id,
      actorName: actorDisplayName(req.user),
      action: "UPDATE",
      entityType: "exit_clearance_template",
      entityId: updated.id,
      module: "operations",
      feature: "exit_management",
      description: `Updated clearance template "${updated.title}" with ${updated.items.length} items`,
      updatedValues: {
        itemsCount: updated.items.length,
        items: updated.items.map((i) => i.title),
      },
    });

    res.json({
      success: true,
      message: "Clearance checklist template updated.",
      data: serializeClearanceTemplate(updated),
    });
  }),
);

/**
 * GET /api/org/exit/cases/:id/clearance
 * Get clearance run and items for an exit case.
 */
exitRouter.get(
  "/cases/:id/clearance",
  requireAuth,
  requireAnyPermission("exit.view", "exit.manage_pipeline"),
  runAsync(async (req, res) => {
    const run = await getClearanceRunForCase(String(req.params.id));
    if (!run) {
      res.status(404).json({ success: false, message: "Clearance run not found." });
      return;
    }
    res.json({ success: true, data: serializeClearanceRun(run) });
  }),
);

/**
 * PATCH /api/org/exit/cases/:id/clearance/items/:itemId
 * Update clearance item status (pending | done | waived).
 */
exitRouter.patch(
  "/cases/:id/clearance/items/:itemId",
  requireAuth,
  requireAnyPermission("exit.manage_pipeline", "exit.waive_clearance"),
  runAsync(async (req, res) => {
    const parsed = parseUpdateClearanceItem(req.body);
    if (!parsed.ok) {
      res.status(400).json({ success: false, message: parsed.message });
      return;
    }

    const permissions = req.permissions || [];
    const canWaive =
      permissions.includes("exit.waive_clearance") || Boolean(req.user?.isPlatformSuperadmin);

    try {
      const { run, item } = await updateClearanceItem(
        String(req.params.id),
        String(req.params.itemId),
        {
          status: parsed.data.status,
          actionNote: parsed.data.actionNote,
          actorMembershipId: req.membershipId!,
          canWaive,
        },
      );

      await writeAuditLog(prisma, {
        organizationId: req.organizationId!,
        actorUserId: req.user?.id,
        actorName: actorDisplayName(req.user),
        action: parsed.data.status === "waived" ? "WAIVE" : "UPDATE",
        entityType: "exit_clearance_item",
        entityId: item.id,
        module: "operations",
        feature: "exit_management",
        description: `Clearance item "${item.title}" marked ${parsed.data.status}${parsed.data.actionNote ? `: ${parsed.data.actionNote}` : ""}`,
        updatedValues: {
          status: item.status,
          actionNote: item.actionNote,
        },
      });

      res.json({
        success: true,
        message: `Clearance item marked ${parsed.data.status}.`,
        data: serializeClearanceRun(run),
      });
    } catch (err) {
      res.status(400).json({
        success: false,
        message: err instanceof Error ? err.message : "Could not update clearance item.",
      });
    }
  }),
);

/**
 * GET /api/org/exit/cases/:id/settlement
 * Get settlement record and amounts for an exit case.
 */
exitRouter.get(
  "/cases/:id/settlement",
  requireAuth,
  requireAnyPermission("exit.view", "exit.manage_pipeline"),
  runAsync(async (req, res) => {
    const settlement = await getOrInitSettlementCase(String(req.params.id));
    res.json({ success: true, data: serializeSettlementCase(settlement) });
  }),
);

/**
 * PUT /api/org/exit/cases/:id/settlement
 * Update settlement notes, amounts breakdown, documentId, or mark completed.
 */
exitRouter.put(
  "/cases/:id/settlement",
  requireAuth,
  requirePermission("exit.manage_pipeline"),
  runAsync(async (req, res) => {
    const parsed = parseUpdateSettlement(req.body);
    if (!parsed.ok) {
      res.status(400).json({ success: false, message: parsed.message });
      return;
    }

    const updated = await updateSettlementCase(
      String(req.params.id),
      parsed.data,
      req.membershipId!,
    );

    await writeAuditLog(prisma, {
      organizationId: req.organizationId!,
      actorUserId: req.user?.id,
      actorName: actorDisplayName(req.user),
      action: "UPDATE",
      entityType: "exit_settlement",
      entityId: updated.id,
      module: "operations",
      feature: "exit_management",
      description: `Updated settlement for exit case (status: ${updated.status})`,
      updatedValues: {
        status: updated.status,
        amounts: updated.amountsJson,
        notes: updated.notes,
        documentId: updated.documentId,
      },
    });

    res.json({
      success: true,
      message: `Settlement record updated (status: ${updated.status}).`,
      data: serializeSettlementCase(updated),
    });
  }),
);
