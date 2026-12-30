import { bucketFor } from "./my-reimbursement";

export type BillablesClaim = {
  id: string;
  employee?: { name: string; employeeNumber: string | null } | null;
  title: string;
  expenseDate: string;
  amount: number;
  currency: string;
  status: string;
  description: string | null;
  category?: string | null;
  /** What payroll paid for it, once its payslip is published. */
  paid?: { amount: number; currency: string; period: string } | null;
};

/** Billables sends free-text statuses. One we do not know is shown under Pending, so no claim is hidden. */
export const billablesBucket = (status: string) => {
  const normalized = status
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
  const bucket = bucketFor(normalized === "approved_for_payment" ? "ready_for_payout" : normalized);
  return bucket === "held" ? "pending" : bucket;
};

export const searchBillablesClaims = (
  claims: BillablesClaim[],
  { query, category }: { query: string; category: string },
) => {
  const words = query.trim().toLowerCase();
  return claims.filter(
    (claim) =>
      (!category || claim.category === category) &&
      [
        claim.title,
        claim.description,
        claim.category,
        claim.employee?.name,
        claim.employee?.employeeNumber,
      ].some((text) => (text ?? "").toLowerCase().includes(words)),
  );
};
