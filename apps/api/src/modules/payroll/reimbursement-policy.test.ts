import { describe, expect, it } from "vitest";
import {
  evaluateClaimLimits,
  resolvePostApproveStatus,
  amountsEqual,
} from "./reimbursement-policy.js";

describe("evaluateClaimLimits", () => {
  const base = {
    policyLimit: 1000,
    limitType: "per_claim",
    excessPolicy: "block",
    receiptRequired: true,
    status: "active",
  };

  it("blocks when receipt missing", () => {
    const result = evaluateClaimLimits({
      category: base,
      amount: 100,
      monthOtherTotal: 0,
      hasReceipt: false,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("receipt_required");
  });

  it("blocks when per-claim limit exceeded", () => {
    const result = evaluateClaimLimits({
      category: base,
      amount: 1500,
      monthOtherTotal: 0,
      hasReceipt: true,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("limit_exceeded");
  });

  it("flags when excessPolicy allows", () => {
    const result = evaluateClaimLimits({
      category: { ...base, excessPolicy: "allow_with_flag" },
      amount: 1500,
      monthOtherTotal: 0,
      hasReceipt: true,
    });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.exceededLimit).toBe(true);
  });

  it("sums monthly usage", () => {
    const result = evaluateClaimLimits({
      category: { ...base, limitType: "per_month", policyLimit: 2000 },
      amount: 600,
      monthOtherTotal: 1500,
      hasReceipt: true,
    });
    expect(result.ok).toBe(false);
  });
});

describe("resolvePostApproveStatus", () => {
  it("goes ready_for_payout when no finance threshold", () => {
    expect(
      resolvePostApproveStatus({
        amountClaimed: 100,
        amountApproved: 100,
        financeThreshold: null,
      }),
    ).toBe("ready_for_payout");
  });

  it("stays approved when at/above threshold", () => {
    expect(
      resolvePostApproveStatus({
        amountClaimed: 5000,
        amountApproved: 5000,
        financeThreshold: 1000,
      }),
    ).toBe("approved");
  });

  it("marks partially_approved below claimed when finance needed", () => {
    expect(
      resolvePostApproveStatus({
        amountClaimed: 5000,
        amountApproved: 4000,
        financeThreshold: 1000,
      }),
    ).toBe("partially_approved");
  });

  it("skips finance when approved amount under threshold", () => {
    expect(
      resolvePostApproveStatus({
        amountClaimed: 500,
        amountApproved: 500,
        financeThreshold: 1000,
      }),
    ).toBe("ready_for_payout");
  });
});

describe("amountsEqual", () => {
  it("tolerates floating noise", () => {
    expect(amountsEqual(10.001, 10)).toBe(true);
    expect(amountsEqual(10.02, 10)).toBe(false);
  });
});

describe("validateDisbursementPaidAt", () => {
  // Dynamic import or direct test
  it("validates valid dates, invalid format, future dates, and bounds", async () => {
    const { validateDisbursementPaidAt } = await import("./reimbursement-claim-helpers.js");

    // Default to current date if missing
    const missing = validateDisbursementPaidAt(null);
    expect(missing.ok).toBe(true);

    // Invalid format
    const badFormat = validateDisbursementPaidAt("01-01-2026");
    expect(badFormat.ok).toBe(false);
    if (!badFormat.ok) expect(badFormat.message).toContain("YYYY-MM-DD");

    // Invalid calendar date
    const badDate = validateDisbursementPaidAt("2026-02-31");
    expect(badDate.ok).toBe(false);
    if (!badDate.ok) expect(badDate.message).toBe("Invalid payment date.");

    // Future date
    const future = validateDisbursementPaidAt("2099-12-31");
    expect(future.ok).toBe(false);
    if (!future.ok) expect(future.message).toContain("future");

    // Before readyForPayoutAt
    const ready = new Date("2026-05-15T10:00:00.000Z");
    const beforeReady = validateDisbursementPaidAt("2026-05-10", ready);
    expect(beforeReady.ok).toBe(false);
    if (!beforeReady.ok) expect(beforeReady.message).toContain("before the claim was ready");

    // Valid past/today date after readyForPayoutAt
    const valid = validateDisbursementPaidAt("2026-05-20", ready);
    expect(valid.ok).toBe(true);
    if (valid.ok) {
      expect(valid.date.getUTCFullYear()).toBe(2026);
      expect(valid.date.getUTCMonth()).toBe(4);
      expect(valid.date.getUTCDate()).toBe(20);
      expect(valid.date.getUTCHours()).toBe(12);
    }
  });
});
