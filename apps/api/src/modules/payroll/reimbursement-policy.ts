import { formatPayrollNumber } from "./money-display.js";
import { decimalToNumber } from "./payroll.helpers.js";

export const CLAIM_STATUSES = [
  "draft",
  "submitted",
  "under_review",
  "approved",
  "partially_approved",
  "rejected",
  "withdrawn",
  "ready_for_payout",
  "queued_for_payroll",
  "paid",
  "payment_failed",
] as const;

export type ClaimStatus = (typeof CLAIM_STATUSES)[number];

export const LIMIT_TYPES = ["per_claim", "per_month"] as const;
export const EXCESS_POLICIES = ["block", "allow_with_flag"] as const;
export const CATEGORY_STATUSES = ["active", "inactive"] as const;

export const OPEN_CLAIM_STATUSES: ClaimStatus[] = [
  "draft",
  "submitted",
  "under_review",
  "approved",
  "partially_approved",
  "ready_for_payout",
  "queued_for_payroll",
];

export const REVIEWABLE_STATUSES: ClaimStatus[] = ["submitted", "under_review"];

export const MONTH_USAGE_STATUSES: ClaimStatus[] = [
  "submitted",
  "under_review",
  "approved",
  "partially_approved",
  "ready_for_payout",
  "queued_for_payroll",
  "paid",
];

export type PolicyCategory = {
  policyLimit: { toString(): string } | number | string | null;
  limitType: string;
  excessPolicy: string;
  receiptRequired: boolean;
  status: string;
};

export type LimitCheckInput = {
  category: PolicyCategory;
  amount: number;
  currency?: string;
  /** Sum of other claims in the calendar month (same membership+category), excluding this claim. */
  monthOtherTotal: number;
  hasReceipt: boolean;
};

export type LimitCheckResult =
  | { ok: true; exceededLimit: boolean; warn?: string }
  | { ok: false; message: string; code: string };

export const POLICY_LIMIT_MESSAGE = "Policy limit must be a positive number.";

export const CATEGORY_IN_USE_MESSAGE =
  "This category has claims and cannot be deleted. Deactivate it instead.";

/** Rejects missing, zero, and negative limits. Omitted values are handled by the caller. */
export const readPositivePolicyLimit = (
  value: number | null | undefined,
): { ok: true; value: number } | { ok: false; message: string } => {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    return { ok: false, message: POLICY_LIMIT_MESSAGE };
  }
  return { ok: true, value };
};

export const categoryDeleteDecision = (
  claimCount: number,
): { ok: true } | { ok: false; code: "category_in_use"; message: string } => {
  if (claimCount > 0) {
    return { ok: false, code: "category_in_use", message: CATEGORY_IN_USE_MESSAGE };
  }
  return { ok: true };
};

export const evaluateClaimLimits = (input: LimitCheckInput): LimitCheckResult => {
  if (input.category.status !== "active") {
    return {
      ok: false,
      code: "category_inactive",
      message: "This category is not accepting claims.",
    };
  }

  if (input.category.receiptRequired && !input.hasReceipt) {
    return {
      ok: false,
      code: "receipt_required",
      message: "A receipt is required for this reimbursement category.",
    };
  }

  const limit = decimalToNumber(input.category.policyLimit);
  if (limit === null) {
    return { ok: true, exceededLimit: false };
  }

  const against =
    input.category.limitType === "per_month" ? input.monthOtherTotal + input.amount : input.amount;

  const cents = (value: number) => Math.round((value + Number.EPSILON) * 100);
  if (cents(against) <= cents(limit)) {
    return { ok: true, exceededLimit: false };
  }

  const displayAmount = (value: number) => formatPayrollNumber(cents(value) / 100, input.currency);
  const limitMsg =
    input.category.limitType === "per_month"
      ? `Amount of ${displayAmount(input.amount)} exceeds the monthly policy limit of ${displayAmount(limit)}${
          input.monthOtherTotal > 0
            ? ` (current monthly usage: ${displayAmount(input.monthOtherTotal)})`
            : ""
        }.`
      : `Amount exceeds the per-claim policy limit of ${displayAmount(limit)}.`;

  if (input.category.excessPolicy === "allow_with_flag") {
    return {
      ok: true,
      exceededLimit: true,
      warn: limitMsg,
    };
  }

  return {
    ok: false,
    code: "limit_exceeded",
    message: limitMsg,
  };
};

export const amountsEqual = (a: number, b: number, tolerance = 0.005) =>
  Math.abs(a - b) <= tolerance;

export const resolvePostApproveStatus = (input: {
  amountClaimed: number;
  amountApproved: number;
  financeThreshold: number | null;
}): ClaimStatus => {
  const base: ClaimStatus =
    amountsEqual(input.amountApproved, input.amountClaimed) ||
    input.amountApproved > input.amountClaimed
      ? "approved"
      : "partially_approved";

  if (input.financeThreshold === null || input.amountApproved < input.financeThreshold) {
    return "ready_for_payout";
  }
  return base;
};

export const monthBoundsUtc = (expenseDate: Date) => {
  const y = expenseDate.getUTCFullYear();
  const m = expenseDate.getUTCMonth();
  const from = new Date(Date.UTC(y, m, 1));
  const to = new Date(Date.UTC(y, m + 1, 0, 23, 59, 59, 999));
  return { from, to };
};
