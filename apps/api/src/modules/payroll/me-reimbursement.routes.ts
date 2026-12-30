import { Router, type Response } from "express";
import { createHash } from "node:crypto";
import { z } from "zod";
import { actorDisplayName, writeAuditLog } from "../../lib/audit.js";
import { shouldAutoApproveSelfRequest } from "../../lib/approval-policy.js";
import {
  employmentScope,
  fromEntityName,
  loadEarlierEmployment,
} from "../../lib/employment-history.js";
import { prisma } from "../../lib/prisma.js";
import { getBlobStorage, sendStoredFile } from "../../lib/storage/create-blob-storage.js";
import { reimbursementReceiptObjectKey } from "../../lib/storage/document-keys.js";
import {
  requireAuth,
  requireOrgMember,
  requirePermission,
  type AuthedRequest,
} from "../../middleware/auth.js";
import { requireModuleEnabled } from "../../middleware/module-enabled.js";
import {
  notifyClaimSubmitted,
  notifyClaimWithdrawn,
} from "../notifications/events/reimbursement.js";
import { decimalToNumber, parseDateOnly } from "./payroll.helpers.js";
import {
  parseReceiptUpload,
  parseReceiptUploads,
  receiptStorageKeyFor,
  type ReceiptUploadRequest,
} from "./parse-receipt-upload.js";
import {
  appendEvent,
  claimInclude,
  claimsBefore,
  findDuplicateOpen,
  inlineFileDisposition,
  loadClaimActors,
  monthOtherTotal,
} from "./reimbursement-claim-helpers.js";
import { evaluateClaimLimits, type ClaimStatus } from "./reimbursement-policy.js";
import { serializeReimbursementClaim } from "./serialize-reimbursement.js";

const router = Router();
router.use(requireAuth, requireOrgMember, requireModuleEnabled("reimbursements"));
router.use(async (req: AuthedRequest, res, next) => {
  if (req.method === "GET") return next();
  const settings = await prisma.reimbursementSettings.findUnique({
    where: { entityId: req.organizationId! },
    select: { source: true },
  });
  if (settings?.source === "external" || settings?.source === "billables") {
    res.status(409).json({
      success: false,
      code: "external_reimbursement_read_only",
      message: "Submit reimbursement claims through your organization's external provider.",
    });
    return;
  }
  next();
});
const view = [requireAuth, requirePermission("reimbursement.self.view")] as const;
const submit = [requireAuth, requirePermission("reimbursement.self.submit")] as const;

const paramId = (value: string | string[] | undefined) => String(value ?? "");

type OwnClaim = Parameters<typeof serializeReimbursementClaim>[0];

const serializeOwn = async (
  organizationId: string,
  row: OwnClaim,
  opts?: { duplicateWarn?: boolean },
) => {
  const actors = await loadClaimActors(
    organizationId,
    (row.events ?? []).map((event) => event.actorUserId),
  );
  return serializeReimbursementClaim(row, { ...opts, actors });
};

const serializeOwnMany = async (rows: Array<OwnClaim & { entityId: string }>) => {
  const entityIds = [...new Set(rows.map((row) => row.entityId))];
  const actorsByEntity = new Map(
    await Promise.all(
      entityIds.map(async (entityId) => {
        const events = rows.flatMap((row) => (row.entityId === entityId ? (row.events ?? []) : []));
        const actors = await loadClaimActors(
          entityId,
          events.map((event) => event.actorUserId),
        );
        return [entityId, actors] as const;
      }),
    ),
  );
  return rows.map((row) =>
    serializeReimbursementClaim(row, { actors: actorsByEntity.get(row.entityId) }),
  );
};

const claimBodySchema = z.object({
  title: z.string().trim().min(1).max(160).optional(),
  categoryId: z.string().uuid(),
  expenseDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  description: z.string().trim().max(500),
  amountClaimed: z.number().positive(),
  currency: z.string().trim().length(3).optional(),
  resubmittedFromId: z.string().uuid().optional().nullable(),
  submit: z.boolean().optional(),
});

const requireMembership = (req: AuthedRequest, res: Response) => {
  if (!req.membershipId) {
    res.status(403).json({ success: false, message: "No membership in this organization." });
    return null;
  }
  return req.membershipId;
};

const isExternalReimbursementSource = async (entityId: string) => {
  const settings = await prisma.reimbursementSettings.findUnique({
    where: { entityId },
    select: { source: true },
  });
  return settings?.source === "external" || settings?.source === "billables";
};

/** The signed-in person's claims, with those an earlier entity handled. For reading only. */
const readableClaims = async (organizationId: string, membershipId: string) => {
  const [external, earlier] = await Promise.all([
    isExternalReimbursementSource(organizationId),
    loadEarlierEmployment(prisma, organizationId, membershipId),
  ]);
  return {
    earlier,
    where: employmentScope({ organizationId, membershipId }, earlier, (ids, before) => ({
      entityId: ids.organizationId,
      membershipId: ids.membershipId,
      ...(before ? claimsBefore(before) : external ? { externalImport: { isNot: null } } : {}),
    })),
  };
};

router.get("/", ...view, async (req: AuthedRequest, res) => {
  const membershipId = requireMembership(req, res);
  if (!membershipId) return;

  const { where, earlier } = await readableClaims(req.organizationId!, membershipId);
  const rows = await prisma.reimbursementClaim.findMany({
    where,
    include: claimInclude,
    orderBy: { createdAt: "desc" },
    take: 200,
  });
  res.json({
    success: true,
    data: (await serializeOwnMany(rows)).map((claim, index) => ({
      ...claim,
      fromEntity: fromEntityName(earlier, rows[index]!.entityId),
    })),
  });
});

router.get("/:id", ...view, async (req: AuthedRequest, res) => {
  const membershipId = requireMembership(req, res);
  if (!membershipId) return;

  const { where, earlier } = await readableClaims(req.organizationId!, membershipId);
  const row = await prisma.reimbursementClaim.findFirst({
    where: { id: paramId(req.params.id), ...where },
    include: claimInclude,
  });
  if (!row) {
    res.status(404).json({ success: false, message: "Claim not found." });
    return;
  }
  res.json({
    success: true,
    data: {
      ...(await serializeOwn(row.entityId, row)),
      fromEntity: fromEntityName(earlier, row.entityId),
    },
  });
});

router.get("/:id/receipt", ...view, async (req: AuthedRequest, res) => {
  const membershipId = requireMembership(req, res);
  if (!membershipId) return;

  const { where } = await readableClaims(req.organizationId!, membershipId);
  const row = await prisma.reimbursementClaim.findFirst({
    where: { id: paramId(req.params.id), ...where },
  });
  if (!row?.receiptStorageKey) {
    res.status(404).json({ success: false, message: "Receipt not found." });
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

router.get("/:id/receipts/:attachmentId", ...view, async (req: AuthedRequest, res) => {
  const membershipId = requireMembership(req, res);
  if (!membershipId) return;
  const { where } = await readableClaims(req.organizationId!, membershipId);
  const attachment = await prisma.reimbursementClaimAttachment.findFirst({
    where: {
      id: paramId(req.params.attachmentId),
      claimId: paramId(req.params.id),
      claim: where,
    },
    include: { claim: { select: { entityId: true } } },
  });
  if (!attachment) {
    res.status(404).json({ success: false, message: "Receipt not found." });
    return;
  }
  try {
    const file = await getBlobStorage().openObject(
      reimbursementReceiptObjectKey(
        attachment.claim.entityId,
        paramId(req.params.id),
        attachment.storageKey,
      ),
    );
    res.setHeader("Content-Type", attachment.mimeType);
    res.setHeader("Content-Disposition", inlineFileDisposition(attachment.fileName));
    await sendStoredFile(res, file);
  } catch {
    res.status(404).json({ success: false, message: "Receipt file missing." });
  }
});

const createOrUpdateClaim = async (
  req: AuthedRequest,
  res: Response,
  existingId: string | null,
) => {
  const membershipId = requireMembership(req, res);
  if (!membershipId) return;

  const parsed = (existingId ? claimBodySchema.partial() : claimBodySchema).safeParse(req.body);
  if (!parsed.success) {
    res
      .status(400)
      .json({ success: false, message: parsed.error.issues[0]?.message ?? "Invalid." });
    return;
  }

  let existing = null as Awaited<ReturnType<typeof prisma.reimbursementClaim.findFirst>>;
  if (existingId) {
    existing = await prisma.reimbursementClaim.findFirst({
      where: { id: existingId, entityId: req.organizationId!, membershipId },
      include: { category: true, attachments: { select: { id: true } } },
    });
    if (!existing) {
      res.status(404).json({ success: false, message: "Claim not found." });
      return;
    }
    if (!["draft", "submitted"].includes(existing.status)) {
      res
        .status(409)
        .json({ success: false, message: "Only draft or submitted claims can be edited." });
      return;
    }
  }

  const categoryId = parsed.data.categoryId ?? existing?.categoryId;
  if (!categoryId) {
    res.status(400).json({ success: false, message: "Category is required." });
    return;
  }

  const category = await prisma.reimbursementCategory.findFirst({
    where: { id: categoryId, entityId: req.organizationId! },
  });
  if (!category) {
    res.status(400).json({ success: false, message: "Category not found." });
    return;
  }

  const expenseDateRaw =
    parsed.data.expenseDate ?? (existing ? existing.expenseDate.toISOString().slice(0, 10) : "");
  const expenseDate = parseDateOnly(expenseDateRaw);
  if (!expenseDate) {
    res.status(400).json({ success: false, message: "Invalid expense date." });
    return;
  }

  const amountClaimed = parsed.data.amountClaimed ?? decimalToNumber(existing?.amountClaimed) ?? 0;
  const description = parsed.data.description ?? existing?.description ?? "";
  const title = parsed.data.title ?? existing?.title ?? description.slice(0, 160);
  const org = await prisma.organization.findUnique({
    where: { id: req.organizationId! },
    select: { currency: true },
  });
  const currency = (
    parsed.data.currency ??
    existing?.currency ??
    org?.currency ??
    "INR"
  ).toUpperCase();

  if (parsed.data.resubmittedFromId) {
    const prior = await prisma.reimbursementClaim.findFirst({
      where: {
        id: parsed.data.resubmittedFromId,
        entityId: req.organizationId!,
        membershipId,
        status: "rejected",
      },
    });
    if (!prior) {
      res.status(400).json({ success: false, message: "Resubmit source claim not found." });
      return;
    }
  }

  // Default POST creates draft unless submit:true
  const wantSubmit = Boolean(parsed.data.submit);

  let exceededLimit = existing?.exceededLimit ?? false;
  let duplicateWarn = false;

  // A submitted claim stays submitted on save, so the same checks apply
  // when the employee edits it as when they first submit it.
  if (wantSubmit || existing?.status === "submitted") {
    const monthTotal = await monthOtherTotal(
      req.organizationId!,
      membershipId,
      categoryId,
      expenseDate,
      existing?.id,
    );
    const limit = evaluateClaimLimits({
      category,
      amount: amountClaimed,
      currency,
      monthOtherTotal: monthTotal,
      hasReceipt:
        Boolean(existing?.receiptStorageKey) ||
        Boolean(
          existing &&
          (await prisma.reimbursementClaimAttachment.count({ where: { claimId: existing.id } })),
        ),
    });
    if (!limit.ok) {
      res.status(400).json({ success: false, code: limit.code, message: limit.message });
      return;
    }
    exceededLimit = limit.exceededLimit;

    const dup = await findDuplicateOpen({
      entityId: req.organizationId!,
      membershipId,
      categoryId,
      expenseDate,
      amountClaimed,
      excludeClaimId: existing?.id,
    });
    if (dup) {
      res.status(409).json({
        success: false,
        code: "duplicate_claim",
        message: "An open claim with the same category, date, and amount already exists.",
      });
      return;
    }
    // Soft warn for near-duplicates is omitted when exact open duplicate blocks.
    duplicateWarn = false;
  }

  const fromStatus = existing?.status ?? null;
  const autoApproveReview = Boolean(
    wantSubmit && (await shouldAutoApproveSelfRequest(prisma, req, membershipId)),
  );
  // Keep submitted claims in the Ops queue when saving field tweaks without
  // re-submit; only explicit withdraw (or a fresh draft create) should demote.
  const toStatus: ClaimStatus = autoApproveReview
    ? "approved"
    : wantSubmit
      ? "submitted"
      : existing?.status === "submitted"
        ? "submitted"
        : "draft";

  const now = new Date();
  const row = await prisma.$transaction(async (tx) => {
    const data = {
      categoryId,
      title,
      expenseDate,
      description,
      currency,
      amountClaimed,
      exceededLimit,
      status: toStatus,
      submittedAt: wantSubmit ? now : (existing?.submittedAt ?? null),
      ...(autoApproveReview
        ? {
            amountApproved: amountClaimed,
            reviewerComment: "Auto-approved",
          }
        : {}),
      resubmittedFromId:
        parsed.data.resubmittedFromId !== undefined
          ? parsed.data.resubmittedFromId
          : (existing?.resubmittedFromId ?? null),
    };

    const saved = existing
      ? await tx.reimbursementClaim.update({
          where: { id: existing.id },
          data,
          include: claimInclude,
        })
      : await tx.reimbursementClaim.create({
          data: {
            entityId: req.organizationId!,
            membershipId,
            ...data,
          },
          include: claimInclude,
        });

    await appendEvent(tx, {
      claimId: saved.id,
      actorUserId: req.user!.id,
      action: existing ? (wantSubmit ? "submit" : "update") : wantSubmit ? "submit" : "create",
      fromStatus,
      toStatus: wantSubmit ? "submitted" : toStatus,
      amountClaimed,
      comment: null,
    });
    if (autoApproveReview) {
      await appendEvent(tx, {
        claimId: saved.id,
        actorUserId: req.user!.id,
        action: "approve",
        fromStatus: "submitted",
        toStatus: "approved",
        amountApproved: amountClaimed,
        comment: "Auto-approved",
      });
    }
    return saved;
  });

  await writeAuditLog(prisma, {
    organizationId: req.organizationId!,
    actorUserId: req.user!.id,
    actorName: actorDisplayName(req.user!),
    action: existing ? "UPDATE" : "CREATE",
    entityType: "reimbursement_claim",
    entityId: row.id,
    module: "my_space",
    feature: "my_reimbursement",
    description: autoApproveReview
      ? "Submitted and auto-approved reimbursement claim (awaiting finance)."
      : wantSubmit
        ? "Submitted reimbursement claim."
        : existing?.status === "submitted"
          ? "Updated submitted reimbursement claim."
          : "Saved reimbursement claim draft.",
  });

  if (wantSubmit && !autoApproveReview) {
    await notifyClaimSubmitted(row, {
      membershipId,
      name: actorDisplayName(req.user!),
    });
  }

  res.status(existing ? 200 : 201).json({
    success: true,
    data: await serializeOwn(req.organizationId!, row, { duplicateWarn }),
  });
};

router.post("/", ...submit, async (req: AuthedRequest, res) => {
  await createOrUpdateClaim(req, res, null);
});

router.put("/:id", ...submit, async (req: AuthedRequest, res) => {
  await createOrUpdateClaim(req, res, paramId(req.params.id));
});

router.post("/:id/submit", ...submit, async (req: AuthedRequest, res) => {
  req.body = { ...req.body, submit: true };
  await createOrUpdateClaim(req, res, paramId(req.params.id));
});

router.post("/:id/withdraw", ...submit, async (req: AuthedRequest, res) => {
  const membershipId = requireMembership(req, res);
  if (!membershipId) return;

  const claim = await prisma.reimbursementClaim.findFirst({
    where: {
      id: paramId(req.params.id),
      entityId: req.organizationId!,
      membershipId,
    },
  });
  if (!claim) {
    res.status(404).json({ success: false, message: "Claim not found." });
    return;
  }
  if (!["submitted", "under_review"].includes(claim.status)) {
    res.status(409).json({ success: false, message: "Only submitted claims can be withdrawn." });
    return;
  }

  const fromStatus = claim.status;
  const updated = await prisma.$transaction(async (tx) => {
    const row = await tx.reimbursementClaim.update({
      where: { id: claim.id },
      data: { status: "withdrawn" },
      include: claimInclude,
    });
    await appendEvent(tx, {
      claimId: claim.id,
      actorUserId: req.user!.id,
      action: "withdraw",
      fromStatus,
      toStatus: "withdrawn",
      amountClaimed: decimalToNumber(claim.amountClaimed),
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
    module: "my_space",
    feature: "my_reimbursement",
    description: "Withdrew reimbursement claim.",
  });

  await notifyClaimWithdrawn(updated, { membershipId, name: actorDisplayName(req.user!) });

  res.json({ success: true, data: await serializeOwn(req.organizationId!, updated) });
});

router.post(
  "/:id/receipt",
  ...submit,
  parseReceiptUpload,
  async (req: ReceiptUploadRequest & AuthedRequest, res) => {
    const membershipId = requireMembership(req, res);
    if (!membershipId) return;
    const upload = req.receiptUpload;
    if (!upload) {
      res.status(400).json({ success: false, message: "Choose a receipt file." });
      return;
    }

    const claim = await prisma.reimbursementClaim.findFirst({
      where: {
        id: paramId(req.params.id),
        entityId: req.organizationId!,
        membershipId,
      },
    });
    if (!claim) {
      res.status(404).json({ success: false, message: "Claim not found." });
      return;
    }
    if (!["draft", "submitted"].includes(claim.status)) {
      res.status(409).json({
        success: false,
        message: "Receipt can only be attached to draft/submitted claims.",
      });
      return;
    }

    const storageKey = receiptStorageKeyFor(upload.fileName);
    const objectKey = reimbursementReceiptObjectKey(req.organizationId!, claim.id, storageKey);
    await getBlobStorage().putObject(objectKey, upload.buffer, upload.mime);

    if (claim.receiptStorageKey) {
      try {
        await getBlobStorage().deleteObject(
          reimbursementReceiptObjectKey(req.organizationId!, claim.id, claim.receiptStorageKey),
        );
      } catch {
        /* ignore missing prior */
      }
    }

    const updated = await prisma.reimbursementClaim.update({
      where: { id: claim.id },
      data: {
        receiptStorageKey: storageKey,
        receiptFileName: upload.fileName,
        receiptMimeType: upload.mime,
        receiptFileSize: upload.buffer.length,
      },
      include: claimInclude,
    });

    await appendEvent(prisma, {
      claimId: claim.id,
      actorUserId: req.user!.id,
      action: "receipt_upload",
      fromStatus: claim.status,
      toStatus: claim.status,
    });

    res.json({ success: true, data: await serializeOwn(req.organizationId!, updated) });
  },
);

router.post(
  "/:id/receipts",
  ...submit,
  parseReceiptUploads,
  async (req: ReceiptUploadRequest & AuthedRequest, res) => {
    const membershipId = requireMembership(req, res);
    if (!membershipId) return;
    const claim = await prisma.reimbursementClaim.findFirst({
      where: { id: paramId(req.params.id), entityId: req.organizationId!, membershipId },
    });
    if (!claim) {
      res.status(404).json({ success: false, message: "Claim not found." });
      return;
    }
    if (!["draft", "submitted"].includes(claim.status)) {
      res.status(409).json({
        success: false,
        message: "Receipts can only be attached to draft/submitted claims.",
      });
      return;
    }
    const incoming = req.receiptUploads ?? [];
    const existingAttachments = await prisma.reimbursementClaimAttachment.findMany({
      where: { claimId: claim.id },
    });
    const existingReceiptCount =
      existingAttachments.length + Number(Boolean(claim.receiptStorageKey));
    const storage = getBlobStorage();
    const seenHashes = new Set<string>();
    for (const attachment of existingAttachments) {
      try {
        const bytes = await storage.getObject(
          reimbursementReceiptObjectKey(req.organizationId!, claim.id, attachment.storageKey),
        );
        seenHashes.add(createHash("sha256").update(bytes).digest("hex"));
      } catch {
        /* an unavailable legacy receipt does not block a replacement upload */
      }
    }
    if (claim.receiptStorageKey) {
      try {
        const bytes = await storage.getObject(
          reimbursementReceiptObjectKey(req.organizationId!, claim.id, claim.receiptStorageKey),
        );
        seenHashes.add(createHash("sha256").update(bytes).digest("hex"));
      } catch {
        /* an unavailable legacy receipt does not block a replacement upload */
      }
    }
    const uploads = incoming.filter((upload) => {
      const hash = createHash("sha256").update(upload.buffer).digest("hex");
      if (seenHashes.has(hash)) return false;
      seenHashes.add(hash);
      return true;
    });
    if (existingReceiptCount + uploads.length > 10) {
      res.status(400).json({ success: false, message: "A claim can have up to 10 receipts." });
      return;
    }
    if (uploads.length === 0) {
      const unchanged = await prisma.reimbursementClaim.findUnique({
        where: { id: claim.id },
        include: claimInclude,
      });
      if (!unchanged) {
        res.status(404).json({ success: false, message: "Claim not found." });
        return;
      }
      res.json({ success: true, data: await serializeOwn(req.organizationId!, unchanged) });
      return;
    }
    const uploadedKeys: string[] = [];
    const records = [];
    try {
      for (const upload of uploads) {
        const storageKey = receiptStorageKeyFor(upload.fileName);
        await storage.putObject(
          reimbursementReceiptObjectKey(req.organizationId!, claim.id, storageKey),
          upload.buffer,
          upload.mime,
        );
        uploadedKeys.push(storageKey);
        records.push({
          claimId: claim.id,
          storageKey,
          fileName: upload.fileName,
          mimeType: upload.mime,
          fileSize: upload.buffer.length,
        });
      }
      await prisma.reimbursementClaimAttachment.createMany({ data: records });
    } catch (error) {
      await Promise.all(
        uploadedKeys.map(async (storageKey) => {
          try {
            await storage.deleteObject(
              reimbursementReceiptObjectKey(req.organizationId!, claim.id, storageKey),
            );
          } catch {
            /* best-effort cleanup after a failed attachment insert */
          }
        }),
      );
      throw error;
    }
    const updated = await prisma.reimbursementClaim.findUnique({
      where: { id: claim.id },
      include: claimInclude,
    });
    if (!updated) {
      res.status(404).json({ success: false, message: "Claim not found." });
      return;
    }
    await appendEvent(prisma, {
      claimId: claim.id,
      actorUserId: req.user!.id,
      action: "receipt_upload",
      fromStatus: claim.status,
      toStatus: claim.status,
    });
    res.json({ success: true, data: await serializeOwn(req.organizationId!, updated) });
  },
);

router.delete("/:id/receipts/:attachmentId", ...submit, async (req: AuthedRequest, res) => {
  const membershipId = requireMembership(req, res);
  if (!membershipId) return;
  const attachment = await prisma.reimbursementClaimAttachment.findFirst({
    where: {
      id: paramId(req.params.attachmentId),
      claimId: paramId(req.params.id),
      claim: { entityId: req.organizationId!, membershipId },
    },
    include: { claim: { select: { id: true, status: true } } },
  });
  if (!attachment) {
    res.status(404).json({ success: false, message: "Receipt not found." });
    return;
  }
  if (attachment.claim.status !== "draft") {
    res.status(409).json({
      success: false,
      message: "Receipts can only be removed from a draft. Withdraw the claim before editing it.",
    });
    return;
  }
  try {
    await getBlobStorage().deleteObject(
      reimbursementReceiptObjectKey(req.organizationId!, attachment.claimId, attachment.storageKey),
    );
  } catch {
    /* remove the database row even when the stored object is already missing */
  }
  await prisma.reimbursementClaimAttachment.delete({ where: { id: attachment.id } });
  const updated = await prisma.reimbursementClaim.findUnique({
    where: { id: attachment.claimId },
    include: claimInclude,
  });
  if (!updated) {
    res.status(404).json({ success: false, message: "Claim not found." });
    return;
  }
  await appendEvent(prisma, {
    claimId: attachment.claimId,
    actorUserId: req.user!.id,
    action: "receipt_removed",
    fromStatus: attachment.claim.status,
    toStatus: attachment.claim.status,
  });
  res.json({ success: true, data: await serializeOwn(req.organizationId!, updated) });
});

router.delete("/:id/receipt", ...submit, async (req: AuthedRequest, res) => {
  const membershipId = requireMembership(req, res);
  if (!membershipId) return;

  const claim = await prisma.reimbursementClaim.findFirst({
    where: {
      id: paramId(req.params.id),
      entityId: req.organizationId!,
      membershipId,
    },
  });
  if (!claim) {
    res.status(404).json({ success: false, message: "Claim not found." });
    return;
  }
  if (claim.status !== "draft") {
    res.status(409).json({
      success: false,
      message:
        "Receipt can only be removed from a draft. Withdraw the claim before changing its receipt.",
    });
    return;
  }
  if (claim.receiptStorageKey) {
    try {
      await getBlobStorage().deleteObject(
        reimbursementReceiptObjectKey(req.organizationId!, claim.id, claim.receiptStorageKey),
      );
    } catch {
      /* ignore missing file */
    }
  }
  const updated = await prisma.reimbursementClaim.update({
    where: { id: claim.id },
    data: {
      receiptStorageKey: null,
      receiptFileName: null,
      receiptMimeType: null,
      receiptFileSize: null,
    },
    include: claimInclude,
  });

  await appendEvent(prisma, {
    claimId: claim.id,
    actorUserId: req.user!.id,
    action: "receipt_removed",
    fromStatus: claim.status,
    toStatus: claim.status,
  });

  res.json({ success: true, data: await serializeOwn(req.organizationId!, updated) });
});

export default router;
