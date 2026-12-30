import { Router, type NextFunction, type Response } from "express";
import { actorDisplayName } from "../../lib/audit.js";
import { canSelfDecideRequest, shouldAutoApproveSelfRequest } from "../../lib/approval-policy.js";
import { loadDirectoryViewer } from "../../lib/employee-access.js";
import { historyLabel, loadEarlierEmployment } from "../../lib/employment-history.js";
import { directoryScopeFilter, resolvePermissionScope } from "../../lib/people-directory-scope.js";
import { prisma } from "../../lib/prisma.js";
import {
  singleDocumentUpload,
  type SingleDocumentUpload,
} from "../../lib/single-document-upload.js";
import {
  requireAnyPermission,
  requireAuth,
  requireOrgMember,
  requirePermission,
  type AuthedRequest,
} from "../../middleware/auth.js";
import { requireModuleEnabled } from "../../middleware/module-enabled.js";
import { COMP_OFF_MESSAGES } from "./comp-off.constants.js";
import * as compOffService from "./comp-off.service.js";
import {
  parseCompOffApprove,
  parseCompOffReject,
  parseCreateCompOffRequest,
} from "./comp-off.validation.js";
import { serializeCompOffRequest, serializeCompOffSummary } from "./serialize-comp-off.js";

const router = Router();
router.use(requireAuth, requireOrgMember, requireModuleEnabled("leave"));

type CompOffProofRequest = AuthedRequest & { compOffProof?: SingleDocumentUpload };

const parseCompOffProofUpload = singleDocumentUpload<CompOffProofRequest>({
  fieldNames: ["proof", "document"],
  noun: "proof",
  attach: (req, upload) => {
    req.compOffProof = upload;
  },
});

type AsyncRoute = (req: AuthedRequest, res: Response, next: NextFunction) => Promise<void> | void;

const runAsync =
  (handler: AsyncRoute) => (req: AuthedRequest, res: Response, next: NextFunction) => {
    void Promise.resolve(handler(req, res, next)).catch(next);
  };

const paramId = (value: string | string[] | undefined) => String(value ?? "");

const queryText = (value: unknown) => (typeof value === "string" ? value.trim() : "");

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

const membershipIdsForScope = async (
  req: AuthedRequest,
  permission: "leave.view" | "leave.approve",
) => {
  const viewer = await loadDirectoryViewer(req);
  if (!viewer) return [] as string[];
  const scope = await resolvePermissionScope(req.organizationId!, viewer, permission);
  const filter = await directoryScopeFilter(req.organizationId!, scope, viewer);
  if (!filter) return null;
  const rows = await prisma.membership.findMany({
    where: { organizationId: req.organizationId!, ...filter },
    select: { id: true },
  });
  return rows.map((row) => row.id);
};

const validationError = (
  res: Response,
  parsed: { message: string; fields?: Record<string, string> },
) => {
  res.status(400).json({
    success: false,
    message: parsed.message,
    fields: parsed.fields,
    code: "validation_error",
  });
};

/** GET /api/org/leave/comp-off/summary — the signed-in employee's comp-off balance. */
router.get(
  "/summary",
  requireAuth,
  requireAnyPermission("leave.create", "space.view"),
  runAsync(async (req, res) => {
    if (!req.membershipId) {
      res.json({ success: true, data: serializeCompOffSummary({ enabled: false }) });
      return;
    }
    const summary = await compOffService.compOffSummary({
      organizationId: req.organizationId!,
      membershipId: req.membershipId,
    });
    res.json({ success: true, data: serializeCompOffSummary(summary) });
  }),
);

/**
 * GET /api/org/leave/comp-off/requests
 * `mine=true` lists the caller's own requests. Otherwise leave.view scope applies,
 * or leave.approve scope for approvers who review comp off without team leave access.
 */
router.get(
  "/requests",
  requireAuth,
  requireAnyPermission("leave.view", "leave.approve", "leave.create", "space.view"),
  runAsync(async (req, res) => {
    const mine = req.query.mine === "true" || req.query.mine === "1";
    const teamPermission = req.permissions?.includes("leave.view")
      ? ("leave.view" as const)
      : req.permissions?.includes("leave.approve")
        ? ("leave.approve" as const)
        : null;
    if (!mine && !teamPermission) {
      res.status(403).json({
        success: false,
        message: "Missing permission: leave.view",
        code: "forbidden",
      });
      return;
    }
    const from = queryText(req.query.from);
    const to = queryText(req.query.to);
    const memberFilter = queryText(req.query.membershipId);
    const baseIds = mine
      ? req.membershipId
        ? [req.membershipId]
        : []
      : await membershipIdsForScope(req, teamPermission!);
    const membershipIds = memberFilter
      ? !baseIds || baseIds.includes(memberFilter)
        ? [memberFilter]
        : []
      : (baseIds ?? undefined);
    const requestedLimit = Number(req.query.limit);
    // Only their own list goes back to the entity they moved from.
    const personId = mine && membershipIds?.length === 1 ? membershipIds[0]! : null;
    const earlier = personId
      ? await loadEarlierEmployment(prisma, req.organizationId!, personId)
      : [];
    const rows = await compOffService.listCompOffRequests({
      organizationId: req.organizationId!,
      membershipIds,
      earlier,
      status: queryText(req.query.status) || undefined,
      from: DATE_PATTERN.test(from) ? from : undefined,
      to: DATE_PATTERN.test(to) ? to : undefined,
      limit: Number.isInteger(requestedLimit) && requestedLimit > 0 ? requestedLimit : undefined,
    });
    res.json({
      success: true,
      data: rows.map((row) => ({
        ...serializeCompOffRequest(row),
        ...historyLabel(earlier, row.organizationId, personId),
      })),
    });
  }),
);

/** POST /api/org/leave/comp-off/requests — employee claims comp off for a day worked. */
router.post(
  "/requests",
  requireAuth,
  requireAnyPermission("leave.create", "space.view"),
  runAsync(async (req, res) => {
    const parsed = parseCreateCompOffRequest(req.body);
    if (!parsed.ok) {
      validationError(res, parsed);
      return;
    }
    if (!req.membershipId) {
      res.status(400).json({ success: false, message: "Only employees can request comp off." });
      return;
    }
    const row = await compOffService.createCompOffRequest({
      organizationId: req.organizationId!,
      membershipId: req.membershipId,
      actorUserId: req.user!.id,
      actorName: actorDisplayName(req.user),
      ...parsed.values,
      autoApproveSelf: await shouldAutoApproveSelfRequest(prisma, req, req.membershipId),
    });
    res.status(201).json({ success: true, data: serializeCompOffRequest(row) });
  }),
);

/** POST /api/org/leave/comp-off/requests/:id/proof — attach proof to your own pending request. */
router.post(
  "/requests/:id/proof",
  requireAuth,
  requireAnyPermission("leave.create", "space.view"),
  parseCompOffProofUpload,
  runAsync(async (req: CompOffProofRequest, res) => {
    if (!req.membershipId || !req.compOffProof) {
      res.status(404).json({ success: false, message: COMP_OFF_MESSAGES.notFound });
      return;
    }
    const row = await compOffService.attachCompOffProof({
      organizationId: req.organizationId!,
      requestId: paramId(req.params.id),
      membershipId: req.membershipId,
      actorUserId: req.user!.id,
      actorName: actorDisplayName(req.user),
      upload: req.compOffProof,
    });
    res.json({ success: true, data: serializeCompOffRequest(row) });
  }),
);

/**
 * GET /api/org/leave/comp-off/requests/:id/proof
 * Readable by the requester and by anyone whose leave.view or leave.approve scope covers them.
 */
router.get(
  "/requests/:id/proof",
  requireAuth,
  requireAnyPermission("leave.view", "leave.approve", "leave.create", "space.view"),
  runAsync(async (req, res) => {
    const row = await compOffService.getCompOffRequest(req.organizationId!, paramId(req.params.id));
    if (!row) {
      res.status(404).json({ success: false, message: COMP_OFF_MESSAGES.notFound });
      return;
    }
    let allowed = Boolean(req.membershipId) && row.membershipId === req.membershipId;
    for (const permission of ["leave.view", "leave.approve"] as const) {
      if (allowed || !req.permissions?.includes(permission)) continue;
      const scoped = await membershipIdsForScope(req, permission);
      allowed = !scoped || scoped.includes(row.membershipId);
    }
    if (!allowed) {
      res.status(404).json({ success: false, message: COMP_OFF_MESSAGES.notFound });
      return;
    }
    const file = await compOffService.readCompOffProof(row);
    res.setHeader("Content-Type", file.mime);
    res.setHeader("Content-Disposition", `inline; filename="${file.fileName.replace(/"/g, "")}"`);
    res.setHeader("Cache-Control", "private, no-store");
    res.send(file.body);
  }),
);

const loadInApprovalScope = async (req: AuthedRequest, res: Response) => {
  const existing = await compOffService.getCompOffRequest(
    req.organizationId!,
    paramId(req.params.id),
  );
  if (!existing) {
    res.status(404).json({ success: false, message: COMP_OFF_MESSAGES.notFound });
    return null;
  }
  const scoped = await membershipIdsForScope(req, "leave.approve");
  if (scoped && !scoped.includes(existing.membershipId)) {
    res.status(403).json({ success: false, message: "Outside your approval scope." });
    return null;
  }
  return existing;
};

/** POST /api/org/leave/comp-off/requests/:id/approve */
router.post(
  "/requests/:id/approve",
  requireAuth,
  requirePermission("leave.approve"),
  runAsync(async (req, res) => {
    const decision = parseCompOffApprove(req.body);
    if (!decision.ok) {
      validationError(res, decision);
      return;
    }
    const existing = await loadInApprovalScope(req, res);
    if (!existing) return;
    if (!(await canSelfDecideRequest(prisma, req, { membershipId: existing.membershipId }))) {
      res.status(403).json({ success: false, message: COMP_OFF_MESSAGES.selfReview });
      return;
    }
    const row = await compOffService.approveCompOffRequest({
      organizationId: req.organizationId!,
      requestId: existing.id,
      reviewerMembershipId: req.membershipId || null,
      reviewerUserId: req.user!.id,
      reviewerName: actorDisplayName(req.user),
      decisionNote: decision.values.decisionNote,
      allowSelfApproval: true,
    });
    res.json({ success: true, data: serializeCompOffRequest(row) });
  }),
);

/** POST /api/org/leave/comp-off/requests/:id/reject */
router.post(
  "/requests/:id/reject",
  requireAuth,
  requirePermission("leave.approve"),
  runAsync(async (req, res) => {
    const decision = parseCompOffReject(req.body);
    if (!decision.ok) {
      validationError(res, decision);
      return;
    }
    const existing = await loadInApprovalScope(req, res);
    if (!existing) return;
    if (!(await canSelfDecideRequest(prisma, req, { membershipId: existing.membershipId }))) {
      res.status(403).json({ success: false, message: COMP_OFF_MESSAGES.selfReview });
      return;
    }
    const row = await compOffService.rejectCompOffRequest({
      organizationId: req.organizationId!,
      requestId: existing.id,
      reviewerMembershipId: req.membershipId || null,
      reviewerUserId: req.user!.id,
      reviewerName: actorDisplayName(req.user),
      decisionNote: decision.values.decisionNote,
      allowSelfApproval: true,
    });
    res.json({ success: true, data: serializeCompOffRequest(row) });
  }),
);

/** POST /api/org/leave/comp-off/requests/:id/cancel — withdraw your own pending request. */
router.post(
  "/requests/:id/cancel",
  requireAuth,
  requireAnyPermission("leave.create", "space.view"),
  runAsync(async (req, res) => {
    if (!req.membershipId) {
      res.status(404).json({ success: false, message: COMP_OFF_MESSAGES.notFound });
      return;
    }
    const row = await compOffService.cancelCompOffRequest({
      organizationId: req.organizationId!,
      requestId: paramId(req.params.id),
      membershipId: req.membershipId,
      actorUserId: req.user!.id,
      actorName: actorDisplayName(req.user),
    });
    res.json({ success: true, data: serializeCompOffRequest(row) });
  }),
);

export default router;
