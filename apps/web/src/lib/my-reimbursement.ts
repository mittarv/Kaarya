export type ReimbursementBucket = "pending" | "approved" | "paid" | "rejected" | "held";

export type ReimbursementMoney = {
  status: string;
  currency?: string | null;
  amountClaimed: string | number | null;
  amountApproved?: string | number | null;
};

type ClaimLimitCategory = {
  id: string;
  policyLimit: string | null;
  limitType?: string | null;
};

type PolicyUsageClaim = ReimbursementMoney & {
  id: string;
  expenseDate: string;
  categoryId?: string | null;
  category?: { id?: string } | null;
};

// Match the claim statuses counted by the reimbursement submission policy.
const MONTH_USAGE_STATUSES = new Set([
  "submitted",
  "under_review",
  "approved",
  "partially_approved",
  "ready_for_payout",
  "queued_for_payroll",
  "paid",
]);

const APPROVED_STATUSES = new Set([
  "approved",
  "partially_approved",
  "ready_for_payout",
  "queued_for_payroll",
  "payment_failed",
]);
const PAID_STATUSES = new Set(["paid"]);
const REJECTED_STATUSES = new Set(["rejected"]);
const HELD_STATUSES = new Set(["draft", "withdrawn"]);

export const bucketFor = (status: string): ReimbursementBucket => {
  if (PAID_STATUSES.has(status)) return "paid";
  if (APPROVED_STATUSES.has(status)) return "approved";
  if (REJECTED_STATUSES.has(status)) return "rejected";
  if (HELD_STATUSES.has(status)) return "held";
  return "pending";
};

export const badgeClass = (status: string) => {
  if (status === "payment_failed") return "is-failed";
  switch (bucketFor(status)) {
    case "approved":
      return "is-approved";
    case "paid":
      return "is-paid";
    case "rejected":
      return "is-rejected";
    case "held":
      return "is-muted";
    default:
      return "is-pending";
  }
};

const asNumber = (value: string | number | null | undefined) => {
  if (value === null || value === undefined || value === "") return null;
  const amount = typeof value === "number" ? value : Number(value);
  return Number.isFinite(amount) ? amount : null;
};

const cents = (value: number) => Math.round((value + Number.EPSILON) * 100);

export const exceededClaimLimit = (
  category: ClaimLimitCategory | null,
  amount: number | null,
  expenseDate: string,
  claims: PolicyUsageClaim[],
  editingId: string,
) => {
  const limit = asNumber(category?.policyLimit);
  if (!category || limit === null || amount === null || !Number.isFinite(amount)) return null;

  const monthly = category.limitType === "per_month";
  const expenseMonth = expenseDate.slice(0, 7);
  const usedCents =
    monthly && expenseMonth
      ? claims.reduce((sum, claim) => {
          if (
            claim.id === editingId ||
            (claim.categoryId ?? claim.category?.id) !== category.id ||
            !MONTH_USAGE_STATUSES.has(claim.status) ||
            claim.expenseDate.slice(0, 7) !== expenseMonth
          ) {
            return sum;
          }
          return sum + cents(asNumber(claim.amountApproved ?? claim.amountClaimed) ?? 0);
        }, 0)
      : 0;

  const limitCents = cents(limit);
  return usedCents + cents(amount) > limitCents
    ? {
        limit,
        monthly,
        usage: usedCents / 100,
        remaining: Math.max(0, limitCents - usedCents) / 100,
      }
    : null;
};

/** Amount shown in Approved and Paid lists: what will be paid, when that differs. */
export const listAmount = (claim: ReimbursementMoney, bucket: ReimbursementBucket | null) => {
  if ((bucket === "approved" || bucket === "paid") && asNumber(claim.amountApproved) !== null) {
    return claim.amountApproved;
  }
  return claim.amountClaimed;
};

/** Card totals. Approved and Paid use the approved amount. Other currencies are left out. */
export const cardTotal = (
  claims: ReimbursementMoney[],
  bucket: ReimbursementBucket,
  orgCurrency: string,
) =>
  claims.reduce((sum, claim) => {
    const claimCurrency = (claim.currency || orgCurrency).toUpperCase();
    if (claimCurrency !== orgCurrency.toUpperCase()) return sum;
    return sum + cents(asNumber(listAmount(claim, bucket)) ?? 0);
  }, 0) / 100;

export const filterClaims = <
  T extends { expenseDate: string; title?: string | null; category?: { name: string } | null },
>(
  claims: T[],
  filters: { query: string; fromDate: string; toDate: string; datesInvalid: boolean },
) => {
  const query = filters.query.trim().toLowerCase();
  return claims.filter((claim) => {
    if (!filters.datesInvalid) {
      if (filters.fromDate && claim.expenseDate < filters.fromDate) return false;
      if (filters.toDate && claim.expenseDate > filters.toDate) return false;
    }
    if (!query) return true;
    const title = (claim.title || "").toLowerCase();
    const type = (claim.category?.name || "").toLowerCase();
    return title.includes(query) || type.includes(query);
  });
};

export const previewKind = (mime: string): "image" | "pdf" | "other" => {
  if (mime === "image/png" || mime === "image/jpeg") return "image";
  if (mime === "application/pdf") return "pdf";
  return "other";
};
