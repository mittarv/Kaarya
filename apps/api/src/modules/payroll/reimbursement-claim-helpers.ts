import type { Prisma } from "../../lib/prisma.js";
import { prisma } from "../../lib/prisma.js";
import { decimalToNumber } from "./payroll.helpers.js";
import { periodLabel } from "./payroll-run.rules.js";
import { amountsEqual, monthBoundsUtc, MONTH_USAGE_STATUSES } from "./reimbursement-policy.js";
import { reindexRequestSources } from "../employees/request-index.js";

/** Names and job titles for claim events, limited to people in this organization. */
export const loadClaimActors = async (
  organizationId: string,
  userIds: Array<string | null | undefined>,
) => {
  const ids = [...new Set(userIds.filter((id): id is string => Boolean(id)))];
  const actors = new Map<string, { name: string; role: string | null }>();
  if (!ids.length) return actors;

  const memberships = await prisma.membership.findMany({
    where: { organizationId, userId: { in: ids } },
    select: {
      userId: true,
      user: { select: { firstName: true, lastName: true } },
      designation: { select: { name: true } },
      department: { select: { name: true } },
    },
  });

  for (const membership of memberships) {
    if (actors.has(membership.userId)) continue;
    const name = [membership.user.firstName, membership.user.lastName]
      .filter(Boolean)
      .join(" ")
      .trim();
    if (!name) continue;
    const role =
      membership.designation?.name?.trim() || membership.department?.name?.trim() || null;
    actors.set(membership.userId, { name, role: role || null });
  }
  return actors;
};

/** Formatted cycle labels (e.g. "October 2026") for claims linked to payroll runs. */
export const loadPayrollCycleNames = async (
  entityId: string,
  cycleIds: Array<string | null | undefined>,
) => {
  const ids = [...new Set(cycleIds.filter((id): id is string => Boolean(id)))];
  const cycleNames = new Map<string, string>();
  if (!ids.length) return cycleNames;

  const runs = await prisma.payrollRun.findMany({
    where: { entityId, id: { in: ids } },
    select: { id: true, periodYear: true, periodMonth: true },
  });

  for (const run of runs) {
    cycleNames.set(run.id, periodLabel(run.periodYear, run.periodMonth));
  }
  return cycleNames;
};

export const claimInclude = {
  category: true,
  membership: {
    select: {
      id: true,
      employeeNumber: true,
      user: { select: { firstName: true, lastName: true, email: true } },
      department: { select: { name: true } },
    },
  },
  events: { orderBy: { createdAt: "asc" as const } },
  attachments: { orderBy: { createdAt: "asc" as const } },
};

/** Claims an earlier entity handled. Unsent drafts there never reached anyone, so they stay out. */
export const claimsBefore = (before: Date) => ({
  expenseDate: { lt: before },
  status: { not: "draft" },
});

export const inlineFileDisposition = (fileName: string) => {
  const cleanName =
    Array.from(fileName)
      .filter((character) => {
        const codePoint = character.codePointAt(0) ?? 0;
        return codePoint > 0x1f && codePoint !== 0x7f;
      })
      .join("")
      .trim() || "receipt";
  const asciiFallback = cleanName.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  const encodedName = encodeURIComponent(cleanName).replace(
    /[!'()*]/g,
    (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `inline; filename="${asciiFallback}"; filename*=UTF-8''${encodedName}`;
};

export const appendEvent = async (
  tx: Prisma.TransactionClient,
  input: {
    claimId: string;
    actorUserId: string | null;
    action: string;
    fromStatus: string | null;
    toStatus: string | null;
    amountClaimed?: number | null;
    amountApproved?: number | null;
    comment?: string | null;
  },
) => {
  await tx.reimbursementClaimEvent.create({
    data: {
      claimId: input.claimId,
      actorUserId: input.actorUserId,
      action: input.action,
      fromStatus: input.fromStatus,
      toStatus: input.toStatus,
      amountClaimed: input.amountClaimed ?? null,
      amountApproved: input.amountApproved ?? null,
      comment: input.comment ?? null,
    },
  });
  // Every claim event records or updates state; keep the request index in the same transaction.
  const claim = await tx.reimbursementClaim.findUnique({
    where: { id: input.claimId },
    select: { entityId: true },
  });
  if (claim) await reindexRequestSources(claim.entityId, "reimbursement", [input.claimId], tx);
};

export const monthOtherTotal = async (
  entityId: string,
  membershipId: string,
  categoryId: string,
  expenseDate: Date,
  excludeClaimId?: string,
) => {
  const { from, to } = monthBoundsUtc(expenseDate);
  const rows = await prisma.reimbursementClaim.findMany({
    where: {
      entityId,
      membershipId,
      categoryId,
      expenseDate: { gte: from, lte: to },
      status: { in: MONTH_USAGE_STATUSES },
      ...(excludeClaimId ? { NOT: { id: excludeClaimId } } : {}),
    },
    select: { amountClaimed: true, amountApproved: true, status: true },
  });
  return rows.reduce((sum, row) => {
    const approved = decimalToNumber(row.amountApproved);
    const claimed = decimalToNumber(row.amountClaimed) ?? 0;
    return sum + (approved ?? claimed);
  }, 0);
};

export const findDuplicateOpen = async (input: {
  entityId: string;
  membershipId: string;
  categoryId: string;
  expenseDate: Date;
  amountClaimed: number;
  excludeClaimId?: string;
}) => {
  const rows = await prisma.reimbursementClaim.findMany({
    where: {
      entityId: input.entityId,
      membershipId: input.membershipId,
      categoryId: input.categoryId,
      expenseDate: input.expenseDate,
      status: { in: ["submitted", "under_review"] },
      ...(input.excludeClaimId ? { NOT: { id: input.excludeClaimId } } : {}),
    },
  });
  return rows.find((row) =>
    amountsEqual(decimalToNumber(row.amountClaimed) ?? 0, input.amountClaimed),
  );
};

export const validateDisbursementPaidAt = (
  paidAtInput: string | null | undefined,
  readyForPayoutAt?: Date | null,
): { ok: true; date: Date } | { ok: false; status: number; message: string } => {
  if (!paidAtInput) {
    return { ok: true, date: new Date() };
  }
  const trimmed = paidAtInput.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return {
      ok: false,
      status: 400,
      message: "Invalid payment date format. Expected YYYY-MM-DD.",
    };
  }
  const [year, month, day] = trimmed.split("-").map(Number);
  const parsedDate = new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
  if (
    isNaN(parsedDate.getTime()) ||
    parsedDate.getUTCFullYear() !== year ||
    parsedDate.getUTCMonth() !== month - 1 ||
    parsedDate.getUTCDate() !== day
  ) {
    return {
      ok: false,
      status: 400,
      message: "Invalid payment date.",
    };
  }
  const maxAllowedDate = new Date(Date.now() + 14 * 3600 * 1000).toISOString().slice(0, 10);
  if (trimmed > maxAllowedDate) {
    return {
      ok: false,
      status: 400,
      message: "Payment date cannot be in the future.",
    };
  }
  if (readyForPayoutAt) {
    const readyDateStr = readyForPayoutAt.toISOString().slice(0, 10);
    if (trimmed < readyDateStr) {
      return {
        ok: false,
        status: 400,
        message: "Payment date cannot be before the claim was ready for payout.",
      };
    }
  }
  return { ok: true, date: parsedDate };
};
