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
