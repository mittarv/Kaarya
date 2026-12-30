import { Router, type NextFunction, type Response } from "express";
import { actorDisplayName } from "../../lib/audit.js";
import { canSelfDecideRequest, shouldAutoApproveSelfRequest } from "../../lib/approval-policy.js";
import {
  fromEntityName,
  historyLabel,
  loadEarlierEmployment,
} from "../../lib/employment-history.js";
import { prisma } from "../../lib/prisma.js";
import {
  requireAuth,
  requireAnyPermission,
  requireOrgMember,
  requirePermission,
  type AuthedRequest,
} from "../../middleware/auth.js";
import { requireModuleEnabled } from "../../middleware/module-enabled.js";
import { LEAVE_MESSAGES } from "./leave.constants.js";
import * as leaveService from "./leave.service.js";
import {
  membershipCanApproveLeaveRequest,
  membershipIdsForLeaveReadScope,
  membershipIdsForLeaveScope,
} from "./leave-scope.js";
import {
  serializeBalance,
  serializeLeavePreview,
  serializeLeaveRequest,
  serializeLeaveSettings,
  serializeLedgerEntry,
} from "./serialize-leave.js";
import {
  parseAdjustBalance,
  parseCreateLeaveRequest,
  parseDecision,
  parseRejectDecision,
} from "./leave.validation.js";

const router = Router();
router.use(requireAuth, requireOrgMember, requireModuleEnabled("leave"));

const MAX_REQUEST_LIST_LIMIT = 1000;
const MAX_REQUEST_PAGE_SIZE = 100;

type AsyncRoute = (req: AuthedRequest, res: Response, next: NextFunction) => Promise<void> | void;

const runAsync =
  (handler: AsyncRoute) => (req: AuthedRequest, res: Response, next: NextFunction) => {
    void Promise.resolve(handler(req, res, next)).catch(next);
  };

const paramId = (value: string | string[] | undefined) => String(value ?? "");

const membershipIdsForScope = membershipIdsForLeaveScope;

/** Actor membership for audit FKs; null when Organization Superadmin has no People row. */
const actorMembershipId = (req: AuthedRequest) => req.membershipId || null;

/** The permission whose scope decides whose leave the caller may cancel. */
const cancelPermission = (req: AuthedRequest) =>
  (["leave.delete", "leave.edit", "leave.approve"] as const).find((permission) =>
    req.permissions?.includes(permission),
  );

/** GET /api/org/leave/requests */
router.get(
  "/requests",
  requireAuth,
  requireAnyPermission(
    "leave.view",
    "leave.create",
    "space.view",
    "leave.approve",
    "leave.edit",
    "leave.delete",
  ),
  runAsync(async (req, res) => {
    const status = typeof req.query.status === "string" ? req.query.status.trim() : undefined;
    const leaveTypeId =
      typeof req.query.leaveTypeId === "string" ? req.query.leaveTypeId.trim() : undefined;
    const from = typeof req.query.from === "string" ? req.query.from.trim() : undefined;
    const to = typeof req.query.to === "string" ? req.query.to.trim() : undefined;
    const mine = req.query.mine === "true" || req.query.mine === "1";
    const requestedLimit = Number(req.query.limit);
    const limit =
      Number.isInteger(requestedLimit) && requestedLimit > 0
        ? Math.min(requestedLimit, MAX_REQUEST_LIST_LIMIT)
        : undefined;
    // Optional server pagination: `page` switches it on, and the response then carries totals.
    const requestedPage = Number(req.query.page);
    const page = Number.isInteger(requestedPage) && requestedPage > 0 ? requestedPage : null;
    const requestedPerPage = Number(req.query.perPage);
    const perPage =
      Number.isInteger(requestedPerPage) && requestedPerPage > 0
        ? Math.min(requestedPerPage, MAX_REQUEST_PAGE_SIZE)
        : 10;
    const hasTeamView = Boolean(
      req.permissions?.some((p) =>
        ["leave.view", "leave.approve", "leave.edit", "leave.delete"].includes(p),
      ),
    );
    // Own history is available with space.view or leave.create; team lists need leave management permissions.
    if (!mine && !hasTeamView) {
      res.status(403).json({
        success: false,
        message: "Missing permission: leave.view",
        code: "forbidden",
      });
      return;
    }
    const { membershipIds } = hasTeamView
      ? await membershipIdsForLeaveReadScope(req)
      : { membershipIds: [] as string[] };
    const csvScopePermission = req.permissions?.includes("leave.view")
      ? "leave.view"
      : req.permissions?.includes("leave.approve")
        ? "leave.approve"
        : req.permissions?.includes("leave.edit")
          ? "leave.edit"
          : "leave.delete";
    const csvScope =
      req.permissions?.includes("leave.export") && hasTeamView
        ? await membershipIdsForScope(req, csvScopePermission)
        : null;
    const approvalScope = req.permissions?.includes("leave.approve")
      ? await membershipIdsForScope(req, "leave.approve")
      : { membershipIds: [] as string[] };
    const cancelWith = cancelPermission(req);
    const cancelScope = cancelWith
      ? await membershipIdsForScope(req, cancelWith)
      : { membershipIds: [] as string[] };
    const memberFilter =
      typeof req.query.membershipId === "string" ? req.query.membershipId.trim() : "";
    const baseIds = mine
      ? req.membershipId
        ? [req.membershipId]
        : []
      : membershipIds === null
        ? undefined
        : membershipIds;
    const scopedIds = memberFilter
      ? !baseIds || baseIds.includes(memberFilter)
        ? [memberFilter]
        : []
      : baseIds;

    // Their own list also holds the leave they took in the entity they moved from.
    const personId = mine && scopedIds?.length === 1 ? scopedIds[0]! : null;
    const earlier = personId
      ? await loadEarlierEmployment(prisma, req.organizationId!, personId)
      : [];

    const filter = {
      organizationId: req.organizationId!,
      membershipIds: scopedIds,
      earlier,
      status,
      leaveTypeId: leaveTypeId || undefined,
      from: from || undefined,
      to: to || undefined,
    };
    const [rows, summary] = await Promise.all([
      leaveService.listRequests(
        page
          ? { ...filter, limit: perPage, skip: (page - 1) * perPage, byStartDate: true }
          : { ...filter, limit },
      ),
      page ? leaveService.summarizeRequests(filter) : null,
    ]);
    const currentActorMembershipId = actorMembershipId(req);
    const hasPendingOwnRequest = Boolean(
      currentActorMembershipId &&
      rows.some((row) => row.membershipId === currentActorMembershipId && row.status === "pending"),
    );
    const canSelfDecideOwnRequest =
      req.permissions?.includes("leave.approve") && hasPendingOwnRequest
        ? await canSelfDecideRequest(prisma, req, { membershipId: currentActorMembershipId })
        : false;
    res.json({
      success: true,
      data: rows.map((row) =>
        Object.assign(serializeLeaveRequest(row), {
          ...historyLabel(earlier, row.organizationId, personId),
          canApprove: membershipCanApproveLeaveRequest({
            granted:
              !fromEntityName(earlier, row.organizationId) &&
              Boolean(req.permissions?.includes("leave.approve")),
            status: row.status,
            membershipId: row.membershipId,
            actorMembershipId: currentActorMembershipId,
            canSelfDecideOwnRequest,
            approvalMembershipIds: approvalScope.membershipIds,
          }),
          canCancel:
            row.status === "approved" &&
            row.membershipId !== currentActorMembershipId &&
            !fromEntityName(earlier, row.organizationId) &&
            (cancelScope.membershipIds === null ||
              cancelScope.membershipIds.includes(row.membershipId)),
          clientExportable: csvScope
            ? csvScope.membershipIds === null || csvScope.membershipIds.includes(row.membershipId)
            : true,
        }),
      ),
      ...(page && summary
        ? {
            pagination: {
              page,
              perPage,
              total: summary.total,
              totalPages: Math.max(1, Math.ceil(summary.total / perPage)),
            },
            approvedDays: summary.approvedDays,
          }
        : {}),
    });
  }),
);

/** POST /api/org/leave/requests */
router.post(
  "/requests",
  requireAuth,
  requireAnyPermission("leave.create", "space.view", "leave.delete", "leave.edit", "leave.approve"),
  runAsync(async (req, res) => {
    const parsed = parseCreateLeaveRequest(req.body);
    if (!parsed.ok) {
      res.status(400).json({
        success: false,
        message: parsed.message,
        fields: "fields" in parsed ? parsed.fields : undefined,
        code: "validation_error",
      });
      return;
    }
    if (!parsed.values.reason) {
      res.status(400).json({
        success: false,
        message: LEAVE_MESSAGES.reasonRequired,
        fields: { reason: LEAVE_MESSAGES.reasonRequired },
        code: "validation_error",
      });
      return;
    }

    const targetMembershipId = parsed.values.membershipId || req.membershipId;
    if (!targetMembershipId) {
      res.status(400).json({
        success: false,
        message: "Select a team member to request leave for.",
        code: "validation_error",
      });
      return;
    }
    if (targetMembershipId !== req.membershipId) {
      // Creating on behalf of someone else requires leave.edit (HR) within view scope.
      const granted = new Set(req.permissions ?? []);
      if (!granted.has("leave.edit") && !granted.has("leave.adjust")) {
        res
          .status(403)
          .json({ success: false, message: "You can only request leave for yourself." });
        return;
      }
      const { membershipIds } = await membershipIdsForScope(req, "leave.view");
      if (membershipIds && !membershipIds.includes(targetMembershipId)) {
        res.status(403).json({ success: false, message: "Outside your leave access scope." });
        return;
      }
    }

    const row = await leaveService.createRequest({
      organizationId: req.organizationId!,
      actorMembershipId: actorMembershipId(req),
      actorUserId: req.user!.id,
      actorName: actorDisplayName(req.user),
      membershipId: targetMembershipId,
      leaveTypeId: parsed.values.leaveTypeId,
      startDate: parsed.values.startDate,
      endDate: parsed.values.endDate,
      startHalfDay: parsed.values.startHalfDay,
      endHalfDay: parsed.values.endHalfDay,
      dayCount: parsed.values.dayCount,
      reason: parsed.values.reason,
      allowPastDates: targetMembershipId !== req.membershipId,
      allowSubmissionDuringPayrollLock: true,
      forceAutoApproveSelf: await shouldAutoApproveSelfRequest(prisma, req, targetMembershipId),
      payroll: {
        grantedPermissions: req.permissions,
        payrollOverrideReason: parsed.values.payrollOverrideReason,
        actorUserId: req.user?.id,
        actorName: actorDisplayName(req.user),
      },
    });
    res.status(201).json({ success: true, data: serializeLeaveRequest(row) });
  }),
);

/** POST /api/org/leave/requests/record — HR records leave for an employee; approved immediately. */
router.post(
  "/requests/record",
  requireAuth,
  requireAnyPermission("leave.edit", "leave.approve"),
  runAsync(async (req, res) => {
    const parsed = parseCreateLeaveRequest(req.body);
    if (!parsed.ok) {
      res.status(400).json({
        success: false,
        message: parsed.message,
        fields: "fields" in parsed ? parsed.fields : undefined,
        code: "validation_error",
      });
      return;
    }
    const targetMembershipId = parsed.values.membershipId;
    if (!targetMembershipId) {
      res.status(400).json({
        success: false,
        message: LEAVE_MESSAGES.membershipRequired,
        fields: { membershipId: LEAVE_MESSAGES.membershipRequired },
        code: "validation_error",
      });
      return;
    }
    if (targetMembershipId === req.membershipId) {
      res.status(400).json({
        success: false,
        message: LEAVE_MESSAGES.recordForSelf,
        fields: { membershipId: LEAVE_MESSAGES.recordForSelf },
        code: "validation_error",
      });
      return;
    }
    const { membershipIds } = await membershipIdsForScope(req, "leave.approve");
    if (membershipIds && !membershipIds.includes(targetMembershipId)) {
      res.status(403).json({ success: false, message: "Outside your leave access scope." });
      return;
    }

    const row = await leaveService.recordLeave({
      organizationId: req.organizationId!,
      actorMembershipId: actorMembershipId(req),
      actorUserId: req.user!.id,
      actorName: actorDisplayName(req.user),
      membershipId: targetMembershipId,
      leaveTypeId: parsed.values.leaveTypeId,
      startDate: parsed.values.startDate,
      endDate: parsed.values.endDate,
      startHalfDay: parsed.values.startHalfDay,
      endHalfDay: parsed.values.endHalfDay,
      dayCount: parsed.values.dayCount,
      reason: parsed.values.reason,
      payroll: {
        grantedPermissions: req.permissions,
        payrollOverrideReason: parsed.values.payrollOverrideReason,
        actorUserId: req.user?.id,
        actorName: actorDisplayName(req.user),
      },
    });
    res.status(201).json({
      success: true,
      message: "Leave recorded and approved.",
      data: serializeLeaveRequest(row),
    });
  }),
);

/** POST /api/org/leave/requests/preview — what applying would do, before submitting. */
router.post(
  "/requests/preview",
  requireAuth,
  requireAnyPermission("leave.create", "space.view"),
  runAsync(async (req, res) => {
    const parsed = parseCreateLeaveRequest(req.body);
    if (!parsed.ok) {
      res.status(400).json({
        success: false,
        message: parsed.message,
        fields: "fields" in parsed ? parsed.fields : undefined,
        code: "validation_error",
      });
      return;
    }
    if (!req.membershipId) {
      res.status(400).json({
        success: false,
        message: "Only employees can apply for leave.",
        code: "validation_error",
      });
      return;
    }
    const preview = await leaveService.previewRequest({
      organizationId: req.organizationId!,
      membershipId: req.membershipId,
      leaveTypeId: parsed.values.leaveTypeId,
      startDate: parsed.values.startDate,
      endDate: parsed.values.endDate,
      startHalfDay: parsed.values.startHalfDay,
      endHalfDay: parsed.values.endHalfDay,
    });
    res.json({ success: true, data: serializeLeavePreview(preview) });
  }),
);

/** GET /api/org/leave/requests/:id */
router.get(
  "/requests/:id",
  requireAuth,
  requireAnyPermission("leave.view", "space.view", "leave.approve", "leave.edit", "leave.delete"),
  runAsync(async (req, res) => {
    const id = paramId(req.params.id);
    const own = await leaveService.getRequest(req.organizationId!, id);
    const past = own ? null : await leaveService.getEarlierRequest(req.organizationId!, id);
    // Leave from the entity they moved from opens for that person only.
    const earlier = past?.member.id === req.membershipId ? past : null;
    const row = own ?? earlier?.row;
    if (!row) {
      res.status(404).json({ success: false, message: LEAVE_MESSAGES.requestNotFound });
      return;
    }
    const subjectId = earlier?.member.id ?? row.membershipId;
    if (subjectId !== req.membershipId) {
      const hasTeamView = Boolean(
        req.permissions?.some((p) =>
          ["leave.view", "leave.approve", "leave.edit", "leave.delete"].includes(p),
        ),
      );
      if (!hasTeamView) {
        res.status(403).json({ success: false, message: "Missing permission: leave.view" });
        return;
      }
      const { membershipIds } = await membershipIdsForLeaveReadScope(req);
      if (membershipIds && !membershipIds.includes(subjectId)) {
        res.status(403).json({ success: false, message: "Outside your leave access scope." });
        return;
      }
    }
    const days = await leaveService.requestDayBreakdown(row.organizationId, row);
    const approvalScope = req.permissions?.includes("leave.approve")
      ? await membershipIdsForScope(req, "leave.approve")
      : { membershipIds: [] as string[] };
    const isOwnRequest = row.membershipId === actorMembershipId(req);
    const canSelfDecideOwnRequest =
      req.permissions?.includes("leave.approve") && isOwnRequest && row.status === "pending"
        ? await canSelfDecideRequest(prisma, req, { membershipId: row.membershipId })
        : false;
    res.json({
      success: true,
      data: {
        ...serializeLeaveRequest(row),
        ...(earlier ? { membershipId: subjectId, fromEntity: earlier.fromEntity } : {}),
        canApprove: membershipCanApproveLeaveRequest({
          granted: !earlier && Boolean(req.permissions?.includes("leave.approve")),
          status: row.status,
          membershipId: row.membershipId,
          actorMembershipId: actorMembershipId(req),
          canSelfDecideOwnRequest,
          approvalMembershipIds: approvalScope.membershipIds,
        }),
        days,
      },
    });
  }),
);

/** POST /api/org/leave/requests/:id/approve */
router.post(
  "/requests/:id/approve",
  requireAuth,
  requirePermission("leave.approve"),
  runAsync(async (req, res) => {
    const decision = parseDecision(req.body);
    if (!decision.ok) {
      res.status(400).json({ success: false, message: decision.message });
      return;
    }
    const existing = await leaveService.getRequest(req.organizationId!, paramId(req.params.id));
    if (!existing) {
      res.status(404).json({ success: false, message: LEAVE_MESSAGES.requestNotFound });
      return;
    }
    const approverId = actorMembershipId(req);
    if (!(await canSelfDecideRequest(prisma, req, { membershipId: existing.membershipId }))) {
      res.status(403).json({ success: false, message: LEAVE_MESSAGES.selfDecisionForbidden });
      return;
    }
    const { membershipIds } = await membershipIdsForScope(req, "leave.approve");
    if (membershipIds && !membershipIds.includes(existing.membershipId)) {
      res.status(403).json({ success: false, message: "Outside your approval scope." });
      return;
    }
    const row = await leaveService.approveRequest({
      organizationId: req.organizationId!,
      requestId: existing.id,
      approverMembershipId: approverId,
      approverUserId: req.user!.id,
      approverName: actorDisplayName(req.user),
      decisionNote: decision.values.decisionNote,
    });
    res.json({ success: true, data: serializeLeaveRequest(row) });
  }),
);

/** POST /api/org/leave/requests/:id/reject */
router.post(
  "/requests/:id/reject",
  requireAuth,
  requirePermission("leave.approve"),
  runAsync(async (req, res) => {
    const decision = parseRejectDecision(req.body);
    if (!decision.ok) {
      res.status(400).json({
        success: false,
        message: decision.message,
        fields: "fields" in decision ? decision.fields : undefined,
        code: "validation_error",
      });
      return;
    }
    const existing = await leaveService.getRequest(req.organizationId!, paramId(req.params.id));
    if (!existing) {
      res.status(404).json({ success: false, message: LEAVE_MESSAGES.requestNotFound });
      return;
    }
    const approverId = actorMembershipId(req);
    if (!(await canSelfDecideRequest(prisma, req, { membershipId: existing.membershipId }))) {
      res.status(403).json({ success: false, message: LEAVE_MESSAGES.selfDecisionForbidden });
      return;
    }
    const { membershipIds } = await membershipIdsForScope(req, "leave.approve");
    if (membershipIds && !membershipIds.includes(existing.membershipId)) {
      res.status(403).json({ success: false, message: "Outside your approval scope." });
      return;
    }
    const row = await leaveService.rejectRequest({
      organizationId: req.organizationId!,
      requestId: existing.id,
      approverMembershipId: approverId,
      approverUserId: req.user!.id,
      approverName: actorDisplayName(req.user),
      decisionNote: decision.values.decisionNote,
    });
    res.json({ success: true, data: serializeLeaveRequest(row) });
  }),
);

/** POST /api/org/leave/requests/:id/cancel */
router.post(
  "/requests/:id/cancel",
  requireAuth,
  requireAnyPermission("leave.create", "space.view"),
  runAsync(async (req, res) => {
    const decision = parseDecision(req.body);
    if (!decision.ok) {
      res.status(400).json({ success: false, message: decision.message });
      return;
    }
    const existing = await leaveService.getRequest(req.organizationId!, paramId(req.params.id));
    if (!existing) {
      res.status(404).json({ success: false, message: LEAVE_MESSAGES.requestNotFound });
      return;
    }
    if (existing.membershipId !== req.membershipId) {
      const scopePerm = cancelPermission(req);
      if (!scopePerm) {
        res.status(403).json({ success: false, message: "You can only cancel your own requests." });
        return;
      }
      const { membershipIds } = await membershipIdsForScope(req, scopePerm);
      if (membershipIds && !membershipIds.includes(existing.membershipId)) {
        res.status(403).json({ success: false, message: "Outside your leave access scope." });
        return;
      }
    } else if (decision.values.date) {
      res.status(403).json({ success: false, message: LEAVE_MESSAGES.ownDateCancel });
      return;
    }
    const row = await leaveService.cancelRequest({
      organizationId: req.organizationId!,
      requestId: existing.id,
      actorMembershipId: actorMembershipId(req),
      actorUserId: req.user!.id,
      actorName: actorDisplayName(req.user),
      cancelReason: decision.values.cancelReason ?? decision.values.decisionNote,
      date: decision.values.date,
      allowCancelStarted:
        Boolean(cancelPermission(req)) && existing.membershipId !== req.membershipId,
      payroll: {
        grantedPermissions: req.permissions,
        payrollOverrideReason:
          typeof req.body === "object" &&
          req.body &&
          "payrollOverrideReason" in req.body &&
          typeof (req.body as { payrollOverrideReason?: string }).payrollOverrideReason === "string"
            ? (req.body as { payrollOverrideReason: string }).payrollOverrideReason
            : undefined,
        actorUserId: req.user?.id,
        actorName: actorDisplayName(req.user),
      },
    });
    res.json({ success: true, data: serializeLeaveRequest(row) });
  }),
);

/** PATCH /api/org/leave/requests/:id — Edit leave request */
router.patch(
  "/requests/:id",
  requireAuth,
  requirePermission("leave.edit"),
  runAsync(async (req, res) => {
    const existing = await leaveService.getRequest(req.organizationId!, paramId(req.params.id));
    if (!existing) {
      res.status(404).json({ success: false, message: LEAVE_MESSAGES.requestNotFound });
      return;
    }
    if (existing.membershipId !== req.membershipId) {
      const { membershipIds } = await membershipIdsForScope(req, "leave.edit");
      if (membershipIds && !membershipIds.includes(existing.membershipId)) {
        res.status(403).json({ success: false, message: "Outside your leave access scope." });
        return;
      }
    }
    const updated = await leaveService.updateRequest({
      organizationId: req.organizationId!,
      requestId: existing.id,
      actorMembershipId: actorMembershipId(req),
      actorUserId: req.user!.id,
      actorName: actorDisplayName(req.user),
      startDate: typeof req.body.startDate === "string" ? req.body.startDate.trim() : undefined,
      endDate: typeof req.body.endDate === "string" ? req.body.endDate.trim() : undefined,
      leaveTypeId:
        typeof req.body.leaveTypeId === "string" ? req.body.leaveTypeId.trim() : undefined,
      startHalfDay:
        typeof req.body.startHalfDay === "string"
          ? req.body.startHalfDay
          : req.body.startHalfDay === null
            ? null
            : undefined,
      endHalfDay:
        typeof req.body.endHalfDay === "string"
          ? req.body.endHalfDay
          : req.body.endHalfDay === null
            ? null
            : undefined,
      reason: typeof req.body.reason === "string" ? req.body.reason.trim() : undefined,
      payroll: {
        grantedPermissions: req.permissions,
        payrollOverrideReason:
          typeof req.body.payrollOverrideReason === "string"
            ? req.body.payrollOverrideReason
            : undefined,
      },
    });
    res.json({ success: true, data: serializeLeaveRequest(updated) });
  }),
);

/** GET /api/org/leave/balances?membershipId= */
router.get(
  "/balances",
  requireAuth,
  requireAnyPermission("leave.view", "leave.create", "leave.approve", "leave.edit", "space.view"),
  runAsync(async (req, res) => {
    const membershipId =
      typeof req.query.membershipId === "string" && req.query.membershipId.trim()
        ? req.query.membershipId.trim()
        : req.membershipId;
    if (!membershipId) {
      res.status(400).json({
        success: false,
        message: "Onboard as an employee or select a team member to view leave balances.",
        code: "validation_error",
      });
      return;
    }
    if (membershipId !== req.membershipId) {
      const hasTeamView = Boolean(
        req.permissions?.some((p) =>
          ["leave.view", "leave.approve", "leave.edit", "leave.delete"].includes(p),
        ),
      );
      if (!hasTeamView) {
        res.status(403).json({
          success: false,
          message: "Missing permission: leave.view",
          code: "forbidden",
        });
        return;
      }
      const { membershipIds } = await membershipIdsForLeaveReadScope(req);
      if (membershipIds && !membershipIds.includes(membershipId)) {
        res.status(403).json({ success: false, message: "Outside your leave access scope." });
        return;
      }
    }
    const rows = await leaveService.listBalances(req.organizationId!, membershipId);
    res.json({
      success: true,
      data: rows.map((row) => serializeBalance(row)),
    });
  }),
);

/** POST /api/org/leave/balances/adjust */
router.post(
  "/balances/adjust",
  requireAuth,
  requirePermission("leave.adjust"),
  runAsync(async (req, res) => {
    const parsed = parseAdjustBalance(req.body);
    if (!parsed.ok) {
      res.status(400).json({
        success: false,
        message: parsed.message,
        fields: "fields" in parsed ? parsed.fields : undefined,
        code: "validation_error",
      });
      return;
    }
    const { membershipIds } = await membershipIdsForScope(req, "leave.adjust");
    if (membershipIds && !membershipIds.includes(parsed.values.membershipId)) {
      res.status(403).json({ success: false, message: "Outside your leave access scope." });
      return;
    }
    const result = await leaveService.adjustBalance({
      organizationId: req.organizationId!,
      actorUserId: req.user!.id,
      actorMembershipId: actorMembershipId(req),
      actorName: actorDisplayName(req.user),
      input: parsed.values,
    });
    res.status(201).json({
      success: true,
      data: {
        entry: serializeLedgerEntry(result.entry),
        balance: result.balance,
      },
    });
  }),
);

/** GET /api/org/leave/pending-approvals */
router.get(
  "/pending-approvals",
  requireAuth,
  requirePermission("leave.approve"),
  runAsync(async (req, res) => {
    const { membershipIds } = await membershipIdsForScope(req, "leave.approve");
    const rows = await leaveService.listPendingApprovals({
      organizationId: req.organizationId!,
      membershipIds,
    });
    res.json({ success: true, data: rows.map(serializeLeaveRequest) });
  }),
);

/** GET /api/org/leave/export */
router.get(
  "/export",
  requireAuth,
  requirePermission("leave.export"),
  runAsync(async (req, res) => {
    const status = typeof req.query.status === "string" ? req.query.status.trim() : undefined;
    const leaveTypeId =
      typeof req.query.leaveTypeId === "string" ? req.query.leaveTypeId.trim() : undefined;
    const from = typeof req.query.from === "string" ? req.query.from.trim() : undefined;
    const to = typeof req.query.to === "string" ? req.query.to.trim() : undefined;
    const { membershipIds } = await membershipIdsForScope(req, "leave.view");
    const rows = await leaveService.listRequests({
      organizationId: req.organizationId!,
      membershipIds: membershipIds === null ? undefined : membershipIds,
      status,
      leaveTypeId: leaveTypeId || undefined,
      from: from || undefined,
      to: to || undefined,
    });
    const header = [
      "employeeNumber",
      "employeeName",
      "leaveType",
      "startDate",
      "endDate",
      "dayCount",
      "status",
      "reason",
    ];
    const lines = rows.map((row) => {
      const serialized = serializeLeaveRequest(row);
      return [
        serialized.membership?.employeeNumber ?? "",
        serialized.membership?.name ?? "",
        serialized.leaveType?.name ?? "",
        serialized.startDate,
        serialized.endDate,
        serialized.dayCount,
        serialized.status,
        serialized.reason ?? "",
      ]
        .map((cell) => `"${String(cell).replace(/"/g, '""')}"`)
        .join(",");
    });
    const csv = [header.join(","), ...lines].join("\n");
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", 'attachment; filename="leave-export.csv"');
    res.send(csv);
  }),
);

/** GET /api/org/leave/settings */
router.get(
  "/settings",
  requireAuth,
  requireAnyPermission(
    "leave.view",
    "leave.create",
    "leave.edit",
    "policies.view",
    "policies.configure",
    "knowledge.view",
    "knowledge.configure",
  ),
  runAsync(async (req, res) => {
    const settings = await leaveService.getLeaveSettings(req.organizationId!);
    res.json({ success: true, data: serializeLeaveSettings(settings) });
  }),
);

/** PUT /api/org/leave/settings */
router.put(
  "/settings",
  requireAuth,
  requireAnyPermission("leave.edit", "policies.configure", "knowledge.configure"),
  runAsync(async (req, res) => {
    if (typeof req.body?.autoApproval !== "boolean") {
      res.status(400).json({
        success: false,
        message: "autoApproval must be a boolean",
        code: "validation_error",
      });
      return;
    }
    const autoApproval = req.body.autoApproval;
    const updated = await leaveService.updateLeaveSettings({
      organizationId: req.organizationId!,
      autoApproval,
      actorUserId: req.user!.id,
      actorName: actorDisplayName(req.user),
    });
    res.json({ success: true, data: serializeLeaveSettings(updated) });
  }),
);

export default router;
