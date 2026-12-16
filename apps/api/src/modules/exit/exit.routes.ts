import { Router, type NextFunction, type Response } from "express";
import { loadDirectoryViewer } from "../../lib/employee-access.js";
import { actorDisplayName, writeAuditLog } from "../../lib/audit.js";
import { saveEmployeeDocument } from "../../lib/employee-documents.js";
import { directoryScopeFilter, resolvePermissionScope } from "../../lib/people-directory-scope.js";
import { prisma } from "../../lib/prisma.js";
import {
  parseDocumentUpload,
  type DocumentUploadRequest,
} from "../../middleware/parse-document-upload.js";
import {
  requireAnyPermission,
  requireAuth,
  requirePermission,
  type AuthedRequest,
} from "../../middleware/auth.js";
import {
  getClearanceRunForCase,
  getOrSeedClearanceTemplate,
  updateClearanceItem,
  updateClearanceTemplate,
} from "./clearance.service.js";
import { parseUpdateClearanceItem, parseUpdateClearanceTemplate } from "./clearance.validation.js";
import {
  acknowledgeVoluntaryCase,
  advanceCaseStage,
  bypassExitCase,
  createFieldDefinition,
  createOffboardingCase,
  createVoluntaryCase,
  getExitCaseById,
  getFieldDefinitions,
  listExitCases,
  offboardEmployeeImmediately,
  reorderFieldDefinitions,
  returnCaseStage,
  skipNoticePeriod,
  toggleFieldDefinitionStatus,
  updateCaseValues,
  updateFieldDefinition,
} from "./exit.service.js";
import type { ExitType } from "./exit.types.js";
import {
  parseAdvanceStage,
  parseBypassOffboarding,
  parseCreateFieldDefinition,
  parseCreateOffboardingCase,
  parseCreateVoluntaryCase,
  parseReturnStage,
  parseUpdateFieldDefinition,
} from "./exit.validation.js";
import {
  calculateNoticePreview,
  getOrSeedNoticePolicy,
  updateNoticePolicy,
} from "./notice-policy.service.js";
import { parseUpdateNoticePolicy } from "./notice-policy.validation.js";
import { serializeClearanceRun, serializeClearanceTemplate } from "./serialize-clearance.js";
import { serializeExitCase, serializeFieldDefinition } from "./serialize-exit.js";
import { serializeNoticePolicy, serializeNoticePreview } from "./serialize-notice-policy.js";
import { getSettlementCase, updateSettlementCase } from "./settlement.service.js";
import { parseUpdateSettlement } from "./settlement.validation.js";
import { serializeSettlementCase } from "./serialize-settlement.js";
import {
  notifyExitStage,
  notifyOffboardingStarted,
  notifyResignationSubmitted,
} from "../notifications/events/exit.js";

export const exitRouter = Router();

type AsyncRoute = (req: AuthedRequest, res: Response, next: NextFunction) => Promise<void> | void;

const runAsync =
  (handler: AsyncRoute) => (req: AuthedRequest, res: Response, next: NextFunction) => {
    void Promise.resolve(handler(req, res, next)).catch(next);
  };

const isOpsUser = (req: AuthedRequest) => {
  const permissions = req.permissions || [];
  return (
    permissions.includes("exit.configure_fields") ||
    permissions.includes("exit.manage_pipeline") ||
    permissions.includes("exit.create_offboarding") ||
    Boolean(req.user?.isPlatformSuperadmin)
  );
};

/** People managers see exit cases beside Onboarded and Onboarding. */
const canReviewExit = (req: AuthedRequest) => {
  const permissions = req.permissions || [];
  return (
    permissions.includes("exit.view") ||
    permissions.includes("people.invite") ||
    permissions.includes("people.edit") ||
    Boolean(req.user?.isPlatformSuperadmin)
  );
};

const viewerFromReq = (req: AuthedRequest) => loadDirectoryViewer(req);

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

// ==========================================
// Field Definitions (Admin Configurable)
// ==========================================

/**
 * GET /api/org/exit/field-definitions
 * List field definitions with appliesTo and visibility filtered by caller permissions.
 */
exitRouter.get(
  "/field-definitions",
  requireAuth,
  requireAnyPermission(
    "exit.view",
    "exit.create_voluntary",
    "exit.create_offboarding",
    "exit.configure_fields",
    "people.invite",
    "people.edit",
  ),
  runAsync(async (req, res) => {
    const exitType =
      typeof req.query.exitType === "string" &&
      (req.query.exitType === "voluntary" || req.query.exitType === "offboarding")
        ? (req.query.exitType as ExitType)
        : undefined;

    const callerIsOps = isOpsUser(req);
    const defs = await getFieldDefinitions(req.organizationId!, {
      exitType,
      callerIsOps,
      activeOnly: !callerIsOps,
    });

    res.json({
      success: true,
      data: defs.map(serializeFieldDefinition),
    });
  }),
);

/**
 * POST /api/org/exit/field-definitions
 * Create custom field definition (defaults to operations visibility).
 */
exitRouter.post(
  "/field-definitions",
  requireAuth,
  requirePermission("exit.configure_fields"),
  runAsync(async (req, res) => {
    const parsed = parseCreateFieldDefinition(req.body);
    if (!parsed.ok) {
      res.status(400).json({ success: false, message: parsed.message });
      return;
    }

    try {
      const created = await createFieldDefinition(req.organizationId!, parsed.data);

      await writeAuditLog(prisma, {
        organizationId: req.organizationId!,
        actorUserId: req.user?.id,
        actorName: actorDisplayName(req.user),
        action: "CREATE",
        entityType: "exit_field_definition",
        entityId: created.id,
        module: "operations",
        feature: "exit_management",
        description: `Created exit field "${created.label}" (${created.key})`,
        updatedValues: {
          key: created.key,
          label: created.label,
          fieldType: created.fieldType,
          visibility: created.visibility,
          required: created.required,
        },
      });

      res.status(201).json({
        success: true,
        message: "Field definition created.",
        data: serializeFieldDefinition(created),
      });
    } catch (err) {
      res.status(400).json({
        success: false,
        message: err instanceof Error ? err.message : "Could not create field definition.",
      });
    }
  }),
);

/**
 * PUT /api/org/exit/field-definitions/reorder
 * Reorder field definitions.
 */
exitRouter.put(
  "/field-definitions/reorder",
  requireAuth,
  requirePermission("exit.configure_fields"),
  runAsync(async (req, res) => {
    const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(String) : [];
    if (!ids.length) {
      res.status(400).json({ success: false, message: "Field ids array required." });
      return;
    }

    await reorderFieldDefinitions(req.organizationId!, ids);
    res.json({ success: true, message: "Field order updated." });
  }),
);

/**
 * PUT /api/org/exit/field-definitions/:id
 * Update field definition properties.
 */
exitRouter.put(
  "/field-definitions/:id",
  requireAuth,
  requirePermission("exit.configure_fields"),
  runAsync(async (req, res) => {
    const parsed = parseUpdateFieldDefinition(req.body);
    if (!parsed.ok) {
      res.status(400).json({ success: false, message: parsed.message });
      return;
    }

    try {
      const updated = await updateFieldDefinition(
        req.organizationId!,
        String(req.params.id),
        parsed.data,
      );

      await writeAuditLog(prisma, {
        organizationId: req.organizationId!,
        actorUserId: req.user?.id,
        actorName: actorDisplayName(req.user),
        action: "UPDATE",
        entityType: "exit_field_definition",
        entityId: updated.id,
        module: "operations",
        feature: "exit_management",
        description: `Updated exit field definition "${updated.label}"`,
        updatedValues: {
          label: updated.label,
          required: updated.required,
          visibility: updated.visibility,
          appliesTo: updated.appliesTo,
        },
      });

      res.json({
        success: true,
        message: "Field definition updated.",
        data: serializeFieldDefinition(updated),
      });
    } catch (err) {
      res.status(400).json({
        success: false,
        message: err instanceof Error ? err.message : "Could not update field definition.",
      });
    }
  }),
);

/**
 * PATCH /api/org/exit/field-definitions/:id/status
 * Toggle field definition active / inactive.
 */
exitRouter.patch(
  "/field-definitions/:id/status",
  requireAuth,
  requirePermission("exit.configure_fields"),
  runAsync(async (req, res) => {
    const isActive = Boolean(req.body?.isActive);
    try {
      const updated = await toggleFieldDefinitionStatus(
        req.organizationId!,
        String(req.params.id),
        isActive,
      );

      await writeAuditLog(prisma, {
        organizationId: req.organizationId!,
        actorUserId: req.user?.id,
        actorName: actorDisplayName(req.user),
        action: isActive ? "ENABLE" : "DISABLE",
        entityType: "exit_field_definition",
        entityId: updated.id,
        module: "operations",
        feature: "exit_management",
        description: `${isActive ? "Activated" : "Deactivated"} exit field definition "${updated.label}"`,
      });

      res.json({
        success: true,
        message: `Field definition ${isActive ? "activated" : "deactivated"}.`,
        data: serializeFieldDefinition(updated),
      });
    } catch (err) {
      res.status(400).json({
        success: false,
        message: err instanceof Error ? err.message : "Could not update status.",
      });
    }
  }),
);

// ==========================================
// Notice Period Policy (HRMS-71)
// ==========================================

exitRouter.get(
  "/notice-policy",
  requireAuth,
  requireAnyPermission("exit.view", "exit.configure_fields", "people.invite", "people.edit"),
  runAsync(async (req, res) => {
    const policy = await getOrSeedNoticePolicy(req.organizationId!);
    res.json({ success: true, data: serializeNoticePolicy(policy) });
  }),
);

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

exitRouter.get(
  "/notice-preview",
  requireAuth,
  requireAnyPermission("exit.create_voluntary", "exit.view", "exit.create_offboarding"),
  runAsync(async (req, res) => {
    const callerMembershipId = req.membershipId ?? null;
    const requestedMembershipId =
      typeof req.query.membershipId === "string" && req.query.membershipId.trim()
        ? req.query.membershipId.trim()
        : null;

    let targetMembershipId = requestedMembershipId || callerMembershipId;
    if (!targetMembershipId) {
      res.status(400).json({
        success: false,
        message: "Select a team member to preview notice for.",
      });
      return;
    }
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
        if (membershipIds !== null && !membershipIds.includes(requestedMembershipId)) {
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

// ==========================================
// Clearance Checklist (HRMS-69)
// ==========================================

exitRouter.get(
  "/clearance/templates",
  requireAuth,
  requireAnyPermission("exit.configure_fields", "exit.view", "people.invite", "people.edit"),
  runAsync(async (req, res) => {
    const template = await getOrSeedClearanceTemplate(req.organizationId!);
    res.json({ success: true, data: serializeClearanceTemplate(template) });
  }),
);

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

exitRouter.get(
  "/cases/:id/clearance",
  requireAuth,
  requireAnyPermission("exit.view", "exit.manage_pipeline"),
  runAsync(async (req, res) => {
    try {
      const run = await getClearanceRunForCase(req.organizationId!, String(req.params.id));
      if (!run) {
        res.status(404).json({ success: false, message: "Clearance run not found." });
        return;
      }
      res.json({ success: true, data: serializeClearanceRun(run) });
    } catch (err) {
      res.status(404).json({
        success: false,
        message: err instanceof Error ? err.message : "Clearance run not found.",
      });
    }
  }),
);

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
        req.organizationId!,
        String(req.params.id),
        String(req.params.itemId),
        {
          status: parsed.data.status,
          actionNote: parsed.data.actionNote,
          actorMembershipId: req.membershipId ?? null,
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

// ==========================================
// Exit Settlement (HRMS-70)
// ==========================================

exitRouter.get(
  "/cases/:id/settlement",
  requireAuth,
  requireAnyPermission("exit.view", "exit.manage_pipeline"),
  runAsync(async (req, res) => {
    try {
      const settlement = await getSettlementCase(req.organizationId!, String(req.params.id));
      if (!settlement) {
        res.status(404).json({ success: false, message: "Settlement record not found." });
        return;
      }
      res.json({ success: true, data: serializeSettlementCase(settlement) });
    } catch (err) {
      res.status(404).json({
        success: false,
        message: err instanceof Error ? err.message : "Settlement record not found.",
      });
    }
  }),
);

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

    try {
      const updated = await updateSettlementCase(
        req.organizationId!,
        String(req.params.id),
        parsed.data,
        req.membershipId ?? null,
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
    } catch (err) {
      res.status(404).json({
        success: false,
        message: err instanceof Error ? err.message : "Could not update settlement.",
      });
    }
  }),
);

// ==========================================
// Exit Cases (HRMS-53 Workflow & Pipeline)
// ==========================================

/**
 * GET /api/org/exit/cases
 * Scoped list of exit cases.
 */
exitRouter.get(
  "/cases",
  requireAuth,
  requireAnyPermission("exit.view", "exit.create_voluntary", "people.invite", "people.edit"),
  runAsync(async (req, res) => {
    const status = typeof req.query.status === "string" ? req.query.status.trim() : undefined;
    const exitType = typeof req.query.exitType === "string" ? req.query.exitType.trim() : undefined;
    const mine = req.query.mine === "true" || req.query.mine === "1";
    const membershipIdsParam =
      typeof req.query.membershipIds === "string"
        ? req.query.membershipIds
            .split(",")
            .map((id) => id.trim())
            .filter(Boolean)
        : undefined;

    const hasExitView = canReviewExit(req);
    const callerIsOps = isOpsUser(req);

    // Employees with only create_voluntary may list their own cases (mine=true implied).
    if (!hasExitView && !mine) {
      res.status(403).json({
        success: false,
        message: "Use mine=true to list your own exit cases.",
      });
      return;
    }

    let scopedMembershipIds: string[] | null | undefined = undefined;

    if (!hasExitView || mine) {
      scopedMembershipIds = req.membershipId ? [req.membershipId] : [];
    } else {
      const { membershipIds: scopeIds } = await membershipIdsForScope(req);
      if (membershipIdsParam?.length && callerIsOps) {
        scopedMembershipIds =
          scopeIds === null
            ? membershipIdsParam
            : membershipIdsParam.filter((id) => scopeIds.includes(id));
      } else {
        scopedMembershipIds = scopeIds;
      }
    }

    const cases = await listExitCases(req.organizationId!, {
      membershipIds: scopedMembershipIds,
      status,
      exitType,
      mine: !hasExitView || mine,
      callerMembershipId: req.membershipId ?? "",
    });

    res.json({
      success: true,
      data: cases.map((c) => serializeExitCase(c, { callerIsOps })),
    });
  }),
);

/**
 * POST /api/org/exit/cases/voluntary
 * Submit voluntary resignation case from My Space.
 */
exitRouter.post(
  "/cases/voluntary",
  requireAuth,
  requirePermission("exit.create_voluntary"),
  runAsync(async (req, res) => {
    const parsed = parseCreateVoluntaryCase(req.body);
    if (!parsed.ok) {
      res.status(400).json({ success: false, message: parsed.message });
      return;
    }

    if (!req.membershipId) {
      res.status(403).json({
        success: false,
        message: "Onboard as an employee before submitting a resignation.",
      });
      return;
    }

    const membership = await prisma.membership.findUnique({
      where: { id: req.membershipId },
      select: { isEmployed: true },
    });
    if (!membership?.isEmployed) {
      res.status(403).json({
        success: false,
        message: "Onboard as an employee before submitting a resignation.",
      });
      return;
    }

    try {
      const created = await createVoluntaryCase(req.organizationId!, req.membershipId, parsed.data);

      await writeAuditLog(prisma, {
        organizationId: req.organizationId!,
        actorUserId: req.user?.id,
        actorName: actorDisplayName(req.user),
        action: "CREATE",
        entityType: "exit_case",
        entityId: created.id,
        module: "operations",
        feature: "exit_management",
        description: `Submitted voluntary exit request (starts ${parsed.data.noticeStartsOn})`,
        updatedValues: {
          exitType: "voluntary",
          status: "draft",
          noticeStartsOn: parsed.data.noticeStartsOn,
        },
      });

      await notifyResignationSubmitted(created);

      res.status(201).json({
        success: true,
        message: "Voluntary exit request submitted successfully.",
        data: serializeExitCase(created, { callerIsOps: false }),
      });
    } catch (err) {
      res.status(400).json({
        success: false,
        message:
          err instanceof Error ? err.message : "Could not submit the voluntary exit request.",
      });
    }
  }),
);

/**
 * POST /api/org/exit/cases/offboarding
 * Initiate offboarding for an employee from Operations.
 */
exitRouter.post(
  "/cases/offboarding",
  requireAuth,
  requirePermission("exit.create_offboarding"),
  runAsync(async (req, res) => {
    const parsed = parseCreateOffboardingCase(req.body);
    if (!parsed.ok) {
      res.status(400).json({ success: false, message: parsed.message });
      return;
    }

    if (!req.membershipId && !req.platformEntityAccessActive) {
      res.status(403).json({
        success: false,
        message:
          "Starting an exit case records an initiator on the entity. Sign in as an entity administrator to start this case.",
      });
      return;
    }

    try {
      const created = await createOffboardingCase(
        req.organizationId!,
        parsed.data.membershipId,
        req.membershipId ?? null,
        parsed.data,
      );

      await writeAuditLog(prisma, {
        organizationId: req.organizationId!,
        actorUserId: req.user?.id,
        actorName: actorDisplayName(req.user),
        action: "CREATE",
        entityType: "exit_case",
        entityId: created.id,
        module: "operations",
        feature: "exit_management",
        description: `Initiated offboarding case for employee (LWD: ${parsed.data.lastWorkingDay})`,
        updatedValues: {
          exitType: "offboarding",
          status: "acknowledged",
          lastWorkingDay: parsed.data.lastWorkingDay,
          noticeApplicable: parsed.data.noticeApplicable,
        },
      });

      await notifyOffboardingStarted(created, {
        membershipId: req.membershipId ?? null,
        name: actorDisplayName(req.user),
      });

      res.status(201).json({
        success: true,
        message: "Offboarding case initiated successfully.",
        data: serializeExitCase(created, { callerIsOps: true }),
      });
    } catch (err) {
      res.status(400).json({
        success: false,
        message: err instanceof Error ? err.message : "Could not initiate offboarding.",
      });
    }
  }),
);

exitRouter.post(
  "/cases/offboarding/:membershipId/immediate",
  requireAuth,
  requirePermission("exit.create_offboarding"),
  requirePermission("exit.bypass_offboarding"),
  runAsync(async (req, res) => {
    const parsed = parseBypassOffboarding(req.body);
    if (!parsed.ok) {
      res.status(400).json({ success: false, message: parsed.message });
      return;
    }

    const viewer = await viewerFromReq(req);
    if (!viewer || (!req.membershipId && !req.platformEntityAccessActive)) {
      res.status(403).json({ success: false, message: "Offboarding access is required." });
      return;
    }

    const organizationId = req.organizationId!;
    const membershipId = String(req.params.membershipId);
    const [initiationScope, bypassScope] = await Promise.all([
      resolvePermissionScope(organizationId, viewer, "exit.create_offboarding"),
      resolvePermissionScope(organizationId, viewer, "exit.bypass_offboarding"),
    ]);
    const scopeFilters = await Promise.all([
      directoryScopeFilter(organizationId, initiationScope, viewer),
      directoryScopeFilter(organizationId, bypassScope, viewer),
    ]);
    const target = await prisma.membership.findFirst({
      where: {
        id: membershipId,
        organizationId,
        isEmployed: true,
        AND: scopeFilters.filter((filter) => filter !== null),
      },
      select: { id: true },
    });
    if (!target) {
      res.status(404).json({ success: false, message: "Employee not found." });
      return;
    }

    const actor = {
      reason: parsed.data.reason,
      userId: req.user?.id,
      name: actorDisplayName(req.user),
    };
    const actorMembershipId = req.membershipId ?? null;
    let closed;
    try {
      closed = await offboardEmployeeImmediately(
        organizationId,
        target.id,
        actorMembershipId,
        actor,
      );
    } catch (err) {
      res.status(400).json({
        success: false,
        message: err instanceof Error ? err.message : "Could not offboard the employee.",
      });
      return;
    }
    await notifyExitStage(closed, { membershipId: actorMembershipId, name: actor.name });
    res.status(201).json({
      success: true,
      message: "Employee offboarded and exit case closed.",
      data: serializeExitCase(closed, { callerIsOps: true }),
    });
  }),
);

/**
 * GET /api/org/exit/cases/:id
 * Get single exit case details with dynamic field values, clearance, settlement.
 */
exitRouter.get(
  "/cases/:id",
  requireAuth,
  requireAnyPermission("exit.view", "exit.create_voluntary", "people.invite", "people.edit"),
  runAsync(async (req, res) => {
    const exitCase = await getExitCaseById(req.organizationId!, String(req.params.id));
    if (!exitCase) {
      res.status(404).json({ success: false, message: "Exit case not found." });
      return;
    }

    const callerIsOps = isOpsUser(req);
    const hasExitView = canReviewExit(req);
    if (!hasExitView && exitCase.membershipId !== req.membershipId) {
      res.status(403).json({ success: false, message: "Access denied." });
      return;
    }
    if (hasExitView && !callerIsOps && exitCase.membershipId !== req.membershipId) {
      const { membershipIds } = await membershipIdsForScope(req);
      if (membershipIds !== null && !membershipIds.includes(exitCase.membershipId)) {
        res.status(403).json({ success: false, message: "Access denied." });
        return;
      }
    }

    res.json({
      success: true,
      data: serializeExitCase(exitCase, { callerIsOps }),
    });
  }),
);

/**
 * POST /api/org/exit/cases/:id/acknowledge
 * Acknowledge a voluntary resignation (draft -> acknowledged).
 */
exitRouter.post(
  "/cases/:id/acknowledge",
  requireAuth,
  requirePermission("exit.acknowledge"),
  runAsync(async (req, res) => {
    try {
      const updated = await acknowledgeVoluntaryCase(
        req.organizationId!,
        String(req.params.id),
        req.membershipId ?? null,
      );

      await writeAuditLog(prisma, {
        organizationId: req.organizationId!,
        actorUserId: req.user?.id,
        actorName: actorDisplayName(req.user),
        action: "APPROVE",
        entityType: "exit_case",
        entityId: updated.id,
        module: "operations",
        feature: "exit_management",
        description: "Acknowledged employee resignation",
        updatedValues: { status: "acknowledged" },
      });

      await notifyExitStage(updated, {
        membershipId: req.membershipId ?? null,
        name: actorDisplayName(req.user),
      });

      res.json({
        success: true,
        message: "Exit request acknowledged.",
        data: serializeExitCase(updated, { callerIsOps: true }),
      });
    } catch (err) {
      res.status(400).json({
        success: false,
        message: err instanceof Error ? err.message : "Could not acknowledge resignation.",
      });
    }
  }),
);

exitRouter.post(
  "/cases/:id/bypass",
  requireAuth,
  requirePermission("exit.bypass_offboarding"),
  runAsync(async (req, res) => {
    const bypass = parseBypassOffboarding(req.body);
    if (!bypass.ok) {
      res.status(400).json({ success: false, message: bypass.message });
      return;
    }

    const organizationId = req.organizationId!;
    const viewer = await viewerFromReq(req);
    if (!viewer || (!req.membershipId && !req.platformEntityAccessActive)) {
      res.status(403).json({ success: false, message: "Offboarding access is required." });
      return;
    }

    const scope = await resolvePermissionScope(organizationId, viewer, "exit.bypass_offboarding");
    const scopeFilter = await directoryScopeFilter(organizationId, scope, viewer);
    const exitCaseId = String(req.params.id);
    const target = await prisma.exitCase.findFirst({
      where: {
        id: exitCaseId,
        organizationId,
        status: { not: "closed" },
        ...(scopeFilter ? { membership: scopeFilter } : {}),
      },
      select: { id: true },
    });
    if (!target) {
      res.status(404).json({ success: false, message: "Open exit case not found." });
      return;
    }

    const actor = {
      reason: bypass.data.reason,
      userId: req.user?.id,
      name: actorDisplayName(req.user),
    };
    const actorMembershipId = req.membershipId ?? null;
    let closed;
    try {
      closed = await bypassExitCase(organizationId, exitCaseId, actorMembershipId, actor);
    } catch (err) {
      res.status(400).json({
        success: false,
        message: err instanceof Error ? err.message : "Could not offboard the employee.",
      });
      return;
    }
    await notifyExitStage(closed, { membershipId: actorMembershipId, name: actor.name });
    res.json({
      success: true,
      message: "Employee offboarded and exit case closed.",
      data: serializeExitCase(closed, { callerIsOps: true }),
    });
  }),
);

exitRouter.post(
  "/cases/:id/return-stage",
  requireAuth,
  requirePermission("exit.manage_pipeline"),
  runAsync(async (req, res) => {
    const parsed = parseReturnStage(req.body);
    if (!parsed.ok) {
      res.status(400).json({ success: false, message: parsed.message });
      return;
    }

    const organizationId = req.organizationId!;
    const viewer = await viewerFromReq(req);
    if (!viewer) {
      res.status(403).json({ success: false, message: "Exit pipeline access is required." });
      return;
    }
    const scope = await resolvePermissionScope(organizationId, viewer, "exit.manage_pipeline");
    const scopeFilter = await directoryScopeFilter(organizationId, scope, viewer);
    try {
      const updated = await returnCaseStage(
        organizationId,
        String(req.params.id),
        parsed.data,
        { userId: req.user?.id, name: actorDisplayName(req.user) },
        scopeFilter,
      );
      res.json({
        success: true,
        message: "Exit case returned to the earlier stage.",
        data: serializeExitCase(updated, { callerIsOps: true }),
      });
    } catch (err) {
      res.status(400).json({
        success: false,
        message: err instanceof Error ? err.message : "Could not return to the earlier stage.",
      });
    }
  }),
);

const skipNoticePermissions = ["exit.manage_pipeline", "exit.bypass_offboarding"] as const;

exitRouter.post(
  "/cases/:id/skip-notice",
  requireAuth,
  requireAnyPermission(...skipNoticePermissions),
  runAsync(async (req, res) => {
    const note = typeof req.body?.note === "string" ? req.body.note.trim() : "";
    if (note.length > 500) {
      res
        .status(400)
        .json({ success: false, message: "Limit the notice waiver note to 500 characters." });
      return;
    }

    const organizationId = req.organizationId!;
    const viewer = await viewerFromReq(req);
    if (!viewer) {
      res.status(403).json({ success: false, message: "Exit pipeline access is required." });
      return;
    }
    const scopes = await Promise.all(
      skipNoticePermissions
        .filter((permission) => req.permissions?.includes(permission))
        .map(async (permission) => {
          const scope = await resolvePermissionScope(organizationId, viewer, permission);
          return directoryScopeFilter(organizationId, scope, viewer);
        }),
    );
    const scopeFilter = scopes.some((scope) => scope === null)
      ? null
      : { OR: scopes.filter((scope) => scope !== null) };
    let updated;
    try {
      updated = await skipNoticePeriod(
        organizationId,
        String(req.params.id),
        note,
        { userId: req.user?.id, name: actorDisplayName(req.user) },
        scopeFilter,
      );
    } catch (err) {
      res.status(400).json({
        success: false,
        message: err instanceof Error ? err.message : "Could not skip the notice period.",
      });
      return;
    }

    await notifyExitStage(updated, {
      membershipId: req.membershipId ?? null,
      name: actorDisplayName(req.user),
    });
    res.json({
      success: true,
      message: "Notice period skipped. The case is now in Clearance.",
      data: serializeExitCase(updated, { callerIsOps: true }),
    });
  }),
);

/**
 * POST /api/org/exit/cases/:id/advance
 * Advance exit case stage in pipeline.
 */
exitRouter.post(
  "/cases/:id/advance",
  requireAuth,
  requirePermission("exit.manage_pipeline"),
  runAsync(async (req, res) => {
    const parsed = parseAdvanceStage(req.body);
    if (!parsed.ok) {
      res.status(400).json({ success: false, message: parsed.message });
      return;
    }

    try {
      const updated = await advanceCaseStage(
        req.organizationId!,
        String(req.params.id),
        parsed.data.targetStatus,
        req.membershipId ?? null,
        parsed.data.note,
      );

      await writeAuditLog(prisma, {
        organizationId: req.organizationId!,
        actorUserId: req.user?.id,
        actorName: actorDisplayName(req.user),
        action: parsed.data.targetStatus === "closed" ? "CLOSE" : "UPDATE",
        entityType: "exit_case",
        entityId: updated.id,
        module: "operations",
        feature: "exit_management",
        description: `Advanced exit case to stage "${parsed.data.targetStatus}"${parsed.data.note ? `: ${parsed.data.note}` : ""}`,
        updatedValues: { status: parsed.data.targetStatus },
      });

      await notifyExitStage(
        updated,
        { membershipId: req.membershipId ?? null, name: actorDisplayName(req.user) },
        parsed.data.note,
      );

      res.json({
        success: true,
        message: `Case advanced to ${parsed.data.targetStatus}.`,
        data: serializeExitCase(updated, { callerIsOps: true }),
      });
    } catch (err) {
      res.status(400).json({
        success: false,
        message: err instanceof Error ? err.message : "Could not advance case stage.",
      });
    }
  }),
);

/**
 * PUT /api/org/exit/cases/:id/values
 * Update field values for an open exit case.
 */
exitRouter.put(
  "/cases/:id/values",
  requireAuth,
  requireAnyPermission("exit.create_voluntary", "exit.manage_pipeline", "exit.create_offboarding"),
  runAsync(async (req, res) => {
    const callerIsOps = isOpsUser(req);
    const permissions = req.permissions || [];

    const canEditOps =
      callerIsOps ||
      permissions.includes("exit.manage_pipeline") ||
      permissions.includes("exit.create_offboarding");
    const canEditOwn = permissions.includes("exit.create_voluntary");

    if (!canEditOps && !canEditOwn) {
      res.status(403).json({ success: false, message: "Access denied." });
      return;
    }

    const exitCase = await prisma.exitCase.findFirst({
      where: { id: String(req.params.id), organizationId: req.organizationId! },
      select: { id: true, membershipId: true, status: true },
    });
    if (!exitCase) {
      res.status(404).json({ success: false, message: "Exit case not found." });
      return;
    }

    if (!canEditOps) {
      if (exitCase.membershipId !== req.membershipId) {
        res.status(403).json({ success: false, message: "You can only edit your own exit case." });
        return;
      }
      if (exitCase.status !== "draft") {
        res.status(409).json({
          success: false,
          message: "Only draft resignations can be updated by the employee.",
        });
        return;
      }
    }

    const values =
      req.body?.values && typeof req.body.values === "object" && !Array.isArray(req.body.values)
        ? (req.body.values as Record<string, unknown>)
        : {};

    try {
      const updated = await updateCaseValues(
        req.organizationId!,
        String(req.params.id),
        values,
        canEditOps,
      );

      await writeAuditLog(prisma, {
        organizationId: req.organizationId!,
        actorUserId: req.user?.id,
        actorName: actorDisplayName(req.user),
        action: "UPDATE",
        entityType: "exit_case_values",
        entityId: updated.id,
        module: "operations",
        feature: "exit_management",
        description: "Updated exit case field values",
      });

      res.json({
        success: true,
        message: "Case values updated.",
        data: serializeExitCase(updated, { callerIsOps: canEditOps }),
      });
    } catch (err) {
      res.status(400).json({
        success: false,
        message: err instanceof Error ? err.message : "Could not update values.",
      });
    }
  }),
);

/**
 * POST /api/org/exit/cases/:id/documents
 * Upload document for an exit case field.
 */
exitRouter.post(
  "/cases/:id/documents",
  requireAuth,
  requireAnyPermission("exit.create_voluntary", "exit.create_offboarding", "exit.manage_pipeline"),
  parseDocumentUpload,
  runAsync(async (req: DocumentUploadRequest & AuthedRequest, res) => {
    const upload = req.documentUpload;
    if (!upload) {
      res.status(400).json({ success: false, message: "Select a document file." });
      return;
    }

    const exitCase = await prisma.exitCase.findFirst({
      where: { id: String(req.params.id), organizationId: req.organizationId! },
    });

    if (!exitCase) {
      res.status(404).json({ success: false, message: "Exit case not found." });
      return;
    }

    const permissions = req.permissions || [];
    const isOps =
      isOpsUser(req) ||
      permissions.includes("exit.manage_pipeline") ||
      permissions.includes("exit.create_offboarding");
    if (!isOps) {
      if (exitCase.membershipId !== req.membershipId) {
        res
          .status(403)
          .json({ success: false, message: "You can only upload to your own exit case." });
        return;
      }
      if (exitCase.status !== "draft") {
        res.status(409).json({
          success: false,
          message: "Only draft resignations accept employee document uploads.",
        });
        return;
      }
    }

    const fieldKey =
      (typeof req.body?.fieldKey === "string" && req.body.fieldKey.trim()) ||
      (typeof req.query.fieldKey === "string" && req.query.fieldKey.trim()) ||
      null;

    try {
      const doc = await saveEmployeeDocument({
        organizationId: req.organizationId!,
        membershipId: exitCase.membershipId,
        uploadedByUserId: req.user?.id ?? null,
        documentType: "other",
        title: upload.title || upload.fileName,
        fileName: upload.fileName,
        mimeType: upload.mime,
        buffer: upload.buffer,
      });

      if (fieldKey) {
        const definition = await prisma.exitFieldDefinition.findFirst({
          where: {
            organizationId: req.organizationId!,
            key: fieldKey,
            fieldType: "file",
            isActive: true,
          },
          select: { id: true },
        });
        if (!definition) {
          res.status(400).json({
            success: false,
            message: `Unknown file field "${fieldKey}".`,
          });
          return;
        }
        await prisma.exitFieldValue.upsert({
          where: {
            exitCaseId_fieldDefinitionId: {
              exitCaseId: exitCase.id,
              fieldDefinitionId: definition.id,
            },
          },
          create: {
            exitCaseId: exitCase.id,
            fieldDefinitionId: definition.id,
            documentId: doc.id,
          },
          update: { documentId: doc.id },
        });
      }

      await writeAuditLog(prisma, {
        organizationId: req.organizationId!,
        actorUserId: req.user?.id,
        actorName: actorDisplayName(req.user),
        action: "CREATE",
        entityType: "employee_document",
        entityId: doc.id,
        module: "operations",
        feature: "exit_management",
        description: `Uploaded exit supporting document "${doc.title}"`,
        metadata: fieldKey ? { fieldKey } : undefined,
      });

      res.status(201).json({
        success: true,
        data: {
          id: doc.id,
          title: doc.title,
          fileName: doc.fileName,
          fileSize: doc.fileSize,
          mimeType: doc.mimeType,
          fieldKey,
        },
      });
    } catch (err) {
      res.status(400).json({
        success: false,
        message: err instanceof Error ? err.message : "Could not upload document.",
      });
    }
  }),
);
