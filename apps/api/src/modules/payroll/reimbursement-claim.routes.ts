import { Router, type Response } from "express";
import { z } from "zod";
import { actorDisplayName, writeAuditLog } from "../../lib/audit.js";
import { canSelfDecideRequest, isOwnRequest } from "../../lib/approval-policy.js";
import {
  directoryScopeFilter,
  ensureMemberAccessible,
  loadDirectoryViewer,
  memberInDirectoryScope,
  resolvePermissionScope,
} from "../../lib/employee-access.js";
import {
  employmentScope,
  historyLabel,
  historyOwner,
  loadEarlierEmployment,
} from "../../lib/employment-history.js";
import { prisma } from "../../lib/prisma.js";
import { getBlobStorage, sendStoredFile } from "../../lib/storage/create-blob-storage.js";
import { reimbursementReceiptObjectKey } from "../../lib/storage/document-keys.js";
import {
  requireAuth,
  requireOrgMember,
  requireAnyPermission,
  requirePermission,
  type AuthedRequest,
} from "../../middleware/auth.js";
import { moduleEnabled, requireModuleEnabled } from "../../middleware/module-enabled.js";
import { decimalToNumber, parseDateOnly } from "./payroll.helpers.js";
import {
  appendEvent,
  claimInclude,
  claimsBefore,
  inlineFileDisposition,
  loadPayrollCycleNames,
  validateDisbursementPaidAt,
} from "./reimbursement-claim-helpers.js";
import {
  resolvePostApproveStatus,
  REVIEWABLE_STATUSES,
  type ClaimStatus,
} from "./reimbursement-policy.js";
import { serializeReimbursementClaim } from "./serialize-reimbursement.js";
import { notifyClaimProgress } from "../notifications/events/reimbursement.js";

const router = Router();
router.use(requireAuth, requireOrgMember, requireModuleEnabled("reimbursements"));

const claimActor = (req: AuthedRequest) => ({
  membershipId: req.membershipId ?? null,
  name: actorDisplayName(req.user!),
});
const review = [requireAuth, requirePermission("reimbursement.claims.review")] as const;
const finance = [requireAuth, requirePermission("reimbursement.claims.finance_approve")] as const;
const disbursement = [requireAuth, requirePermission("reimbursement.disbursement.manage")] as const;
const periodRead = [
  requireAuth,
  requireAnyPermission(
    "reimbursement.disbursement.manage",
    "reimbursement.reports.view",
    "payroll.view",
  ),
] as const;
const anyOpsRead = [
  requireAuth,
  requireAnyPermission(
    "reimbursement.claims.review",
    "reimbursement.disbursement.manage",
    "reimbursement.reports.view",
    "reimbursement.claims.finance_approve",
  ),
] as const;

const paramId = (value: string | string[] | undefined) => String(value ?? "");

const OPS_SCOPE_PERMISSIONS = [
  "reimbursement.claims.review",
  "reimbursement.claims.finance_approve",
  "reimbursement.disbursement.manage",
  "reimbursement.reports.view",
] as const;

/** Receipt reads succeed when any ops permission the caller holds covers the employee. */
const ensureOpsClaimAccessible = async (
  req: AuthedRequest,
  res: Response,
  membership: {
    id: string;
    userId: string;
    departmentId: string | null;
    reportsToMembershipId: string | null;
  },
) => {
  const viewer = await loadDirectoryViewer(req);
  if (!viewer) {
    res.status(403).json({ success: false, message: "You do not have access to this entity." });
    return false;
  }
  const held = OPS_SCOPE_PERMISSIONS.filter((permission) => req.permissions?.includes(permission));
  const member = {
    membershipId: membership.id,
    userId: membership.userId,
    departmentId: membership.departmentId,
    reportsToMembershipId: membership.reportsToMembershipId,
  };
  for (const permission of held) {
    const scope = await resolvePermissionScope(req.organizationId!, viewer, permission);
    if (await memberInDirectoryScope(req.organizationId!, scope, viewer, member)) {
      return true;
    }
  }
  res.status(403).json({ success: false, message: "You do not have access to this person." });
  return false;
};

const financeThresholdFor = async (entityId: string) => {
  const settings = await prisma.reimbursementSettings.findUnique({ where: { entityId } });
  return settings ? decimalToNumber(settings.financeThreshold) : null;
};

router.get("/for-period", ...periodRead, async (req: AuthedRequest, res) => {
  const fromRaw = typeof req.query.from === "string" ? req.query.from : "";
  const toRaw = typeof req.query.to === "string" ? req.query.to : "";
  const from = parseDateOnly(fromRaw);
  const to = parseDateOnly(toRaw);
  if (!from || !to || fromRaw > toRaw) {
    res.status(400).json({ success: false, message: "Provide from and to as YYYY-MM-DD." });
    return;
  }

  const rows = await prisma.reimbursementClaim.findMany({
    where: {
      entityId: req.organizationId!,
      status: { in: ["ready_for_payout"] },
      readyForPayoutAt: { gte: from, lte: new Date(`${toRaw}T23:59:59.999Z`) },
    },
    include: { category: { select: { id: true, taxable: true } } },
  });

  res.json({
    success: true,
    data: rows.map((row) => ({
      claimId: row.id,
      membershipId: row.membershipId,
      amountApproved: decimalToNumber(row.amountApproved),
      taxable: row.category.taxable,
      currency: row.currency,
      categoryId: row.categoryId,
      status: row.status,
    })),
  });
});

router.get("/", ...anyOpsRead, async (req: AuthedRequest, res) => {
  const status = typeof req.query.status === "string" ? req.query.status : undefined;
  const membershipId =
    typeof req.query.membershipId === "string" ? req.query.membershipId : undefined;

  const viewer = await loadDirectoryViewer(req);
  if (!viewer) {
    res
      .status(403)
      .json({ success: false, message: "You do not have access to this organization." });
    return;
  }
  const scope = await resolvePermissionScope(
    req.organizationId!,
    viewer,
    "reimbursement.claims.review",
  );
  const scopeFilter = await directoryScopeFilter(req.organizationId!, scope, viewer);

  // One person's list also holds the claims an earlier entity handled, if they are in scope here.
  const inScope =
    membershipId &&
    (await prisma.membership.count({
      where: {
        AND: [{ id: membershipId, organizationId: req.organizationId! }, scopeFilter ?? {}],
      },
    }));
  const earlier = inScope
    ? await loadEarlierEmployment(prisma, req.organizationId!, membershipId)
    : [];
  const rows = await prisma.reimbursementClaim.findMany({
    where: {
      ...(status ? { AND: [{ status }] } : {}),
      ...(earlier.length
        ? employmentScope(
            { organizationId: req.organizationId!, membershipId: membershipId! },
            earlier,
            (ids, before) => ({
              entityId: ids.organizationId,
              membershipId: ids.membershipId,
              ...(before ? claimsBefore(before) : {}),
            }),
          )
        : {
            entityId: req.organizationId!,
            ...(membershipId ? { membershipId } : {}),
            membership: { ...scopeFilter },
          }),
    },
    include: claimInclude,
    orderBy: [{ createdAt: "desc" }],
    take: 300,
  });

  const cycleNames = await loadPayrollCycleNames(
    req.organizationId!,
    rows.map((r) => r.payrollCycleId),
  );

  res.json({
    success: true,
    data: rows.map((row) => ({
      ...serializeReimbursementClaim(row, { cycleNames }),
      ...historyLabel(earlier, row.entityId, membershipId ?? null),
    })),
  });
});

router.get("/:id", ...anyOpsRead, async (req: AuthedRequest, res) => {
  const row = await prisma.reimbursementClaim.findFirst({
    where: { id: paramId(req.params.id), entityId: req.organizationId! },
    include: {
      ...claimInclude,
      membership: {
        select: {
          id: true,
          employeeNumber: true,
          userId: true,
          departmentId: true,
          reportsToMembershipId: true,
          department: { select: { name: true } },
          user: { select: { firstName: true, lastName: true, email: true } },
        },
      },
    },
  });
  if (!row) {
    res.status(404).json({ success: false, message: "Claim not found." });
    return;
  }
  if (!(await ensureMemberAccessible(req, res, row.membership, "reimbursement.claims.review"))) {
    return;
  }

  // First Ops open moves submitted → under_review so the design state machine is real.
  let claim = row;
  if (row.status === "submitted") {
    await prisma.$transaction(async (tx) => {
      await tx.reimbursementClaim.update({
        where: { id: row.id },
        data: { status: "under_review" },
      });
      await appendEvent(tx, {
        claimId: row.id,
        actorUserId: req.user!.id,
        action: "start_review",
        fromStatus: "submitted",
        toStatus: "under_review",
        amountClaimed: decimalToNumber(row.amountClaimed),
        comment: null,
      });
    });
    const refreshed = await prisma.reimbursementClaim.findFirst({
      where: { id: row.id, entityId: req.organizationId! },
      include: {
        ...claimInclude,
        membership: {
          select: {
            id: true,
            employeeNumber: true,
            userId: true,
            departmentId: true,
            reportsToMembershipId: true,
            department: { select: { name: true } },
            user: { select: { firstName: true, lastName: true, email: true } },
          },
        },
      },
    });
    if (refreshed) claim = refreshed;
  }

  const cycleNames = claim.payrollCycleId
    ? await loadPayrollCycleNames(req.organizationId!, [claim.payrollCycleId])
    : undefined;
  res.json({ success: true, data: serializeReimbursementClaim(claim, { cycleNames }) });
});

/** A claim here, or one an earlier entity handled for a member here, with that member. */
const findReadableClaim = async (organizationId: string, id: string) => {
  const claim = await prisma.reimbursementClaim.findUnique({
    where: { id },
    include: {
      membership: {
        select: { id: true, userId: true, departmentId: true, reportsToMembershipId: true },
      },
    },
  });
  if (!claim) return null;
  if (claim.entityId === organizationId) return { claim, member: claim.membership };
  if (claim.status === "draft") return null;
  const owner = await historyOwner(prisma, organizationId, {
    organizationId: claim.entityId,
    membershipId: claim.membershipId,
    on: claim.expenseDate,
  });
  return owner ? { claim, member: owner.member } : null;
};

router.get("/:id/receipt", ...anyOpsRead, async (req: AuthedRequest, res) => {
  const found = await findReadableClaim(req.organizationId!, paramId(req.params.id));
  const row = found?.claim;
  if (!row?.receiptStorageKey) {
    res.status(404).json({ success: false, message: "Receipt not found." });
    return;
  }
  if (!(await ensureOpsClaimAccessible(req, res, found!.member))) {
    return;
  }
  const objectKey = reimbursementReceiptObjectKey(row.entityId, row.id, row.receiptStorageKey);
  try {
    const file = await getBlobStorage().openObject(objectKey);
    res.setHeader("Content-Type", row.receiptMimeType || "application/octet-stream");
    res.setHeader("Content-Disposition", inlineFileDisposition(row.receiptFileName || "receipt"));
    await sendStoredFile(res, file);
  } catch {
    res.status(404).json({ success: false, message: "Receipt file missing." });
  }
});

router.get("/:id/receipts/:attachmentId", ...anyOpsRead, async (req: AuthedRequest, res) => {
  const found = await findReadableClaim(req.organizationId!, paramId(req.params.id));
  if (!found) {
    res.status(404).json({ success: false, message: "Claim not found." });
    return;
  }
  const { claim, member } = found;
  if (!(await ensureOpsClaimAccessible(req, res, member))) return;
  const attachment = await prisma.reimbursementClaimAttachment.findFirst({
    where: { id: paramId(req.params.attachmentId), claimId: claim.id },
  });
  if (!attachment) {
    res.status(404).json({ success: false, message: "Receipt not found." });
    return;
  }
  try {
    const file = await getBlobStorage().openObject(
      reimbursementReceiptObjectKey(claim.entityId, claim.id, attachment.storageKey),
    );
    res.setHeader("Content-Type", attachment.mimeType);
    res.setHeader("Content-Disposition", inlineFileDisposition(attachment.fileName));
    await sendStoredFile(res, file);
  } catch {
    res.status(404).json({ success: false, message: "Receipt file missing." });
  }
});

const reviewSchema = z.object({
  action: z.enum(["approve", "partial", "reject"]),
  amountApproved: z.number().positive().optional(),
  comment: z.string().trim().max(1000).optional().nullable(),
});

router.post("/:id/review", ...review, async (req: AuthedRequest, res) => {
  const parsed = reviewSchema.safeParse(req.body);
  if (!parsed.success) {
    res
      .status(400)
      .json({ success: false, message: parsed.error.issues[0]?.message ?? "Invalid." });
    return;
  }

  const claim = await prisma.reimbursementClaim.findFirst({
    where: { id: paramId(req.params.id), entityId: req.organizationId! },
    include: {
      category: true,
      membership: {
        select: {
          id: true,
          userId: true,
          departmentId: true,
          reportsToMembershipId: true,
        },
      },
    },
  });
  if (!claim) {
    res.status(404).json({ success: false, message: "Claim not found." });
    return;
  }
  if (!REVIEWABLE_STATUSES.includes(claim.status as ClaimStatus)) {
    res.status(409).json({ success: false, message: "Claim is not awaiting review." });
    return;
  }
  if (!(await ensureMemberAccessible(req, res, claim.membership, "reimbursement.claims.review"))) {
    return;
  }
  if (
    !(await canSelfDecideRequest(prisma, req, {
      membershipId: claim.membershipId,
      userId: claim.membership.userId,
    }))
  ) {
    res.status(403).json({
      success: false,
      message: "You cannot review your own reimbursement claim.",
    });
    return;
  }

  const claimed = decimalToNumber(claim.amountClaimed) ?? 0;
  const fromStatus = claim.status;

  if (parsed.data.action === "reject") {
    const updated = await prisma.$transaction(async (tx) => {
      const row = await tx.reimbursementClaim.update({
        where: { id: claim.id },
        data: {
          status: "rejected",
          reviewerComment: parsed.data.comment ?? null,
          amountApproved: null,
        },
        include: claimInclude,
      });
      await appendEvent(tx, {
        claimId: claim.id,
        actorUserId: req.user!.id,
        action: "reject",
        fromStatus,
        toStatus: "rejected",
        amountClaimed: claimed,
        comment: parsed.data.comment,
      });
      return row;
    });
    await writeAuditLog(prisma, {
      organizationId: req.organizationId!,
      actorUserId: req.user!.id,
      actorName: actorDisplayName(req.user!),
      action: "UPDATE",
      entityType: "reimbursement_claim",
      entityId: claim.id,
      module: "payroll",
      feature: "reimbursement",
      description: "Rejected reimbursement claim.",
    });
    await notifyClaimProgress(updated, claimActor(req), { comment: parsed.data.comment });
    res.json({ success: true, data: serializeReimbursementClaim(updated) });
    return;
  }

  const amountApproved =
    parsed.data.action === "approve" ? claimed : (parsed.data.amountApproved as number);
  if (parsed.data.action === "partial") {
    if (parsed.data.amountApproved === undefined) {
      res.status(400).json({
        success: false,
        message: "amountApproved is required for partial approval.",
      });
      return;
    }
    if (parsed.data.amountApproved <= 0 || parsed.data.amountApproved >= claimed - 0.005) {
      res.status(400).json({
        success: false,
        message:
          "Partial amount must be positive and strictly less than claimed (use approve for full).",
      });
      return;
    }
  } else if (amountApproved <= 0 || amountApproved > claimed + 0.005) {
    res.status(400).json({
      success: false,
      message: "Approved amount must be positive and not exceed claimed.",
    });
    return;
  }

  const threshold = await financeThresholdFor(req.organizationId!);
  const toStatus = resolvePostApproveStatus({
    amountClaimed: claimed,
    amountApproved,
    financeThreshold: threshold,
  });

  const updated = await prisma.$transaction(async (tx) => {
    const row = await tx.reimbursementClaim.update({
      where: { id: claim.id },
      data: {
        status: toStatus,
        amountApproved,
        reviewerComment: parsed.data.comment ?? null,
        ...(toStatus === "ready_for_payout" ? { readyForPayoutAt: new Date() } : {}),
      },
      include: claimInclude,
    });
    await appendEvent(tx, {
      claimId: claim.id,
      actorUserId: req.user!.id,
      action: parsed.data.action === "partial" ? "partial_approve" : "approve",
      fromStatus,
      toStatus,
      amountClaimed: claimed,
      amountApproved,
      comment: parsed.data.comment,
    });
    return row;
  });

  await writeAuditLog(prisma, {
    organizationId: req.organizationId!,
    actorUserId: req.user!.id,
    actorName: actorDisplayName(req.user!),
    action: "UPDATE",
    entityType: "reimbursement_claim",
    entityId: claim.id,
    module: "payroll",
    feature: "reimbursement",
    description: `Reviewed reimbursement claim → ${toStatus}.`,
  });

  await notifyClaimProgress(updated, claimActor(req), { comment: parsed.data.comment });

  res.json({ success: true, data: serializeReimbursementClaim(updated) });
});

router.post("/:id/finance-approve", ...finance, async (req: AuthedRequest, res) => {
  const comment =
    typeof req.body?.comment === "string" ? req.body.comment.trim().slice(0, 1000) : null;
  const claim = await prisma.reimbursementClaim.findFirst({
    where: { id: paramId(req.params.id), entityId: req.organizationId! },
    include: {
      membership: { select: { id: true, userId: true } },
    },
  });
  if (!claim) {
    res.status(404).json({ success: false, message: "Claim not found." });
    return;
  }
  if (isOwnRequest(req, { membershipId: claim.membershipId, userId: claim.membership.userId })) {
    res.status(403).json({
      success: false,
      message: "You cannot finance-approve your own reimbursement claim.",
    });
    return;
  }
  if (claim.status !== "approved" && claim.status !== "partially_approved") {
    res.status(409).json({
      success: false,
      message: "Only approved claims awaiting finance can be finance-approved.",
    });
    return;
  }

  const fromStatus = claim.status;
  const updated = await prisma.$transaction(async (tx) => {
    const row = await tx.reimbursementClaim.update({
      where: { id: claim.id },
      data: {
        status: "ready_for_payout",
        readyForPayoutAt: new Date(),
        reviewerComment: comment ?? claim.reviewerComment,
      },
      include: claimInclude,
    });
    await appendEvent(tx, {
      claimId: claim.id,
      actorUserId: req.user!.id,
      action: "finance_approve",
      fromStatus,
      toStatus: "ready_for_payout",
      amountApproved: decimalToNumber(claim.amountApproved),
      comment,
    });
    return row;
  });

  await writeAuditLog(prisma, {
    organizationId: req.organizationId!,
    actorUserId: req.user!.id,
    actorName: actorDisplayName(req.user!),
    action: "UPDATE",
    entityType: "reimbursement_claim",
    entityId: claim.id,
    module: "payroll",
    feature: "reimbursement",
    description: "Finance-approved reimbursement claim.",
  });

  await notifyClaimProgress(updated, claimActor(req), { comment });

  res.json({ success: true, data: serializeReimbursementClaim(updated) });
});

const disbursementSchema = z.object({
  action: z.enum(["mark_ready", "queue", "mark_paid", "mark_failed"]),
  paidAt: z.string().trim().optional().nullable(),
  comment: z.string().trim().max(1000).optional().nullable(),
});

router.post("/:id/disbursement", ...disbursement, async (req: AuthedRequest, res) => {
  const parsed = disbursementSchema.safeParse(req.body);
  if (!parsed.success) {
    res
      .status(400)
      .json({ success: false, message: parsed.error.issues[0]?.message ?? "Invalid." });
    return;
  }

  const claim = await prisma.reimbursementClaim.findFirst({
    where: { id: paramId(req.params.id), entityId: req.organizationId! },
    include: {
      membership: { select: { id: true, userId: true } },
    },
  });
  if (!claim) {
    res.status(404).json({ success: false, message: "Claim not found." });
    return;
  }
  if (isOwnRequest(req, { membershipId: claim.membershipId, userId: claim.membership.userId })) {
    res.status(403).json({
      success: false,
      message: "You cannot finance-approve your own reimbursement claim.",
    });
    return;
  }

  if (claim.payrollRecordId && claim.status === "queued_for_payroll") {
    res.status(409).json({
      success: false,
      code: "claim_in_payroll",
      message:
        "This claim is included in a payroll run. It is marked paid when that payroll is published, or returns to the queue if the payslip is skipped.",
    });
    return;
  }

  const fromStatus = claim.status;
  let toStatus: ClaimStatus | null = null;
  const data: {
    status?: string;
    paidAt?: Date | null;
    readyForPayoutAt?: Date | null;
  } = {};

  if (parsed.data.action === "mark_ready") {
    // Only re-open failed payments. Approved / partially_approved must go through
    // finance-approve (or land on ready_for_payout directly from first review).
    if (claim.status !== "payment_failed") {
      res.status(409).json({
        success: false,
        message:
          "Only failed payments can be re-opened to ready. Use finance approve for pending finance claims.",
      });
      return;
    }
    toStatus = "ready_for_payout";
    data.readyForPayoutAt = new Date();
  } else if (parsed.data.action === "queue") {
    if (claim.status !== "ready_for_payout") {
      res.status(409).json({ success: false, message: "Only ready claims can be queued." });
      return;
    }
    if (!(await moduleEnabled(req.organizationId!, "payroll"))) {
      res.status(409).json({
        success: false,
        message: "Payroll is turned off for this organization. Mark the claim paid instead.",
      });
      return;
    }
    toStatus = "queued_for_payroll";
  } else if (parsed.data.action === "mark_paid") {
    if (!["ready_for_payout", "queued_for_payroll"].includes(claim.status)) {
      res.status(409).json({ success: false, message: "Cannot mark paid from this status." });
      return;
    }
    const validated = validateDisbursementPaidAt(parsed.data.paidAt, claim.readyForPayoutAt);
    if (!validated.ok) {
      res.status(validated.status).json({ success: false, message: validated.message });
      return;
    }
    toStatus = "paid";
    data.paidAt = validated.date;
  } else {
    if (!["ready_for_payout", "queued_for_payroll"].includes(claim.status)) {
      res.status(409).json({ success: false, message: "Cannot mark failed from this status." });
      return;
    }
    toStatus = "payment_failed";
  }

  data.status = toStatus;

  const updated = await prisma.$transaction(async (tx) => {
    const row = await tx.reimbursementClaim.update({
      where: { id: claim.id },
      data,
      include: claimInclude,
    });
    await appendEvent(tx, {
      claimId: claim.id,
      actorUserId: req.user!.id,
      action: parsed.data.action,
      fromStatus,
      toStatus,
      amountApproved: decimalToNumber(claim.amountApproved),
      comment: parsed.data.comment,
    });
    return row;
  });

  await writeAuditLog(prisma, {
    organizationId: req.organizationId!,
    actorUserId: req.user!.id,
    actorName: actorDisplayName(req.user!),
    action: "UPDATE",
    entityType: "reimbursement_claim",
    entityId: claim.id,
    module: "payroll",
    feature: "reimbursement",
    description: `Disbursement ${parsed.data.action} on claim.`,
  });

  await notifyClaimProgress(updated, claimActor(req), { comment: parsed.data.comment });

  res.json({ success: true, data: serializeReimbursementClaim(updated) });
});

export default router;
