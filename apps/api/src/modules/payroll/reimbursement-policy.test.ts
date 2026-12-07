import { describe, expect, it, vi } from "vitest";

vi.mock("../../lib/prisma.js", () => ({ prisma: {} }));
import {
  evaluateClaimLimits,
  resolvePostApproveStatus,
  amountsEqual,
  readPositivePolicyLimit,
  categoryDeleteDecision,
  CATEGORY_IN_USE_MESSAGE,
  POLICY_LIMIT_MESSAGE,
  monthBoundsUtc,
} from "./reimbursement-policy.js";

describe("evaluateClaimLimits", () => {
  const base = {
    policyLimit: 1000,
    limitType: "per_claim",
    excessPolicy: "block",
    receiptRequired: false,
    status: "active",
  };

  it("allows a claim when the receipt is missing if receiptRequired is false", () => {
    const result = evaluateClaimLimits({
      category: base,
      amount: 100,
      monthOtherTotal: 0,
      hasReceipt: false,
    });
    expect(result.ok).toBe(true);
  });

  it("blocks a claim when receipt is required but missing", () => {
    const result = evaluateClaimLimits({
      category: { ...base, receiptRequired: true },
      amount: 100,
      monthOtherTotal: 0,
      hasReceipt: false,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe("receipt_required");
      expect(result.message).toContain("receipt is required");
    }
  });

  it("allows an amount inside the limit when the decimal valueOf is not the amount", () => {
    const result = evaluateClaimLimits({
      category: {
        ...base,
        policyLimit: { toString: () => "5000.00", valueOf: () => 0 },
      },
      amount: 1000,
      monthOtherTotal: 9000,
      hasReceipt: true,
    });
    expect(result.ok).toBe(true);
  });

  it("allows an amount equal to the limit", () => {
    const result = evaluateClaimLimits({
      category: base,
      amount: 1000,
      monthOtherTotal: 0,
      hasReceipt: true,
    });
    expect(result.ok).toBe(true);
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

  it("sums monthly usage and reports current usage in error message", () => {
    const result = evaluateClaimLimits({
      category: { ...base, limitType: "per_month", policyLimit: 2000 },
      amount: 600,
      monthOtherTotal: 1500,
      hasReceipt: true,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe("limit_exceeded");
      expect(result.message).toContain("current monthly usage: 1,500");
    }
  });

  it("compares exact cents before presenting a rounded limit", () => {
    const result = evaluateClaimLimits({
      category: { ...base, policyLimit: 1000.49 },
      amount: 1000.5,
      monthOtherTotal: 0,
      currency: "INR",
      hasReceipt: true,
    });
    expect(result).toMatchObject({
      ok: false,
      code: "limit_exceeded",
      message: "Amount exceeds the per-claim policy limit of 1,000.",
    });
  });
});

describe("monthBoundsUtc", () => {
  it("spans from first day midnight to last millisecond of the month", () => {
    const bounds = monthBoundsUtc(new Date("2026-02-15T12:00:00.000Z"));
    expect(bounds.from.toISOString()).toBe("2026-02-01T00:00:00.000Z");
    expect(bounds.to.toISOString()).toBe("2026-02-28T23:59:59.999Z");

    const leapBounds = monthBoundsUtc(new Date("2024-02-10T00:00:00.000Z"));
    expect(leapBounds.to.toISOString()).toBe("2024-02-29T23:59:59.999Z");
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

describe("readPositivePolicyLimit", () => {
  it("accepts a positive limit", () => {
    const result = readPositivePolicyLimit(5000);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value).toBe(5000);
  });

  it("rejects a missing, zero, or negative limit", () => {
    for (const value of [undefined, null, 0, -500]) {
      const result = readPositivePolicyLimit(value);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.message).toBe(POLICY_LIMIT_MESSAGE);
    }
  });
});

describe("categoryDeleteDecision", () => {
  it("allows delete when the category has no claims", () => {
    expect(categoryDeleteDecision(0)).toEqual({ ok: true });
  });

  it("blocks delete when claims still reference the category", () => {
    expect(categoryDeleteDecision(2)).toEqual({
      ok: false,
      code: "category_in_use",
      message: CATEGORY_IN_USE_MESSAGE,
    });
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
