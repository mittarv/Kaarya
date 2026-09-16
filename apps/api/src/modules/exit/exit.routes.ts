import { Router, type NextFunction, type Response } from "express";
import { actorDisplayName, writeAuditLog } from "../../lib/audit.js";
import { directoryScopeFilter, resolvePermissionScope } from "../../lib/people-directory-scope.js";
import { prisma } from "../../lib/prisma.js";
import { requireAnyPermission, requireAuth, type AuthedRequest } from "../../middleware/auth.js";
import {
  calculateNoticePreview,
  getOrSeedNoticePolicy,
  updateNoticePolicy,
} from "./notice-policy.service.js";
import { parseUpdateNoticePolicy } from "./notice-policy.validation.js";
import { serializeNoticePolicy, serializeNoticePreview } from "./serialize-notice-policy.js";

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
