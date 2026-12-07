import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  badgeClass,
  bucketFor,
  cardTotal,
  exceededClaimLimit,
  filterClaims,
  listAmount,
  previewKind,
} from "./my-reimbursement";

const claim = (
  status: string,
  amountClaimed: string,
  amountApproved: string | null = null,
  currency = "INR",
) => ({
  status,
  amountClaimed,
  amountApproved,
  currency,
  expenseDate: "2026-01-10",
  title: "Taxi",
});

describe("bucketFor", () => {
  it("keeps failed payments and drafts out of Paid and Pending", () => {
    assert.equal(bucketFor("paid"), "paid");
    assert.equal(bucketFor("payment_failed"), "approved");
    assert.equal(bucketFor("submitted"), "pending");
    assert.equal(bucketFor("under_review"), "pending");
    assert.equal(bucketFor("draft"), "held");
    assert.equal(bucketFor("withdrawn"), "held");
    assert.equal(bucketFor("rejected"), "rejected");
    assert.equal(bucketFor("partially_approved"), "approved");
  });
});

describe("card totals and list amounts", () => {
  it("uses the approved amount for Approved and Paid, and skips another currency", () => {
    const rows = [
      claim("partially_approved", "2200.00", "1500.00"),
      claim("approved", "400.00", null, "USD"),
    ];
    assert.equal(cardTotal(rows, "approved", "INR"), 1500);
    assert.equal(listAmount(rows[0]!, "approved"), "1500.00");
    assert.equal(listAmount(rows[0]!, "pending"), "2200.00");
  });

  it("keeps the claimed amount when nothing was approved", () => {
    assert.equal(cardTotal([claim("submitted", "80.00")], "pending", "INR"), 80);
  });

  it("keeps an exact half-unit in the total before display rounding", () => {
    const rows = ["0.12", "0.95", "0.43"].map((amount) => claim("submitted", amount));
    assert.equal(cardTotal(rows, "pending", "INR"), 1.5);
  });
});

describe("filterClaims", () => {
  it("matches title or type and skips an invalid date range", () => {
    const rows = [
      { expenseDate: "2026-01-02", title: "Taxi", category: { name: "Travel" } },
      { expenseDate: "2026-02-02", title: "Lunch", category: { name: "Meals" } },
    ];
    assert.equal(
      filterClaims(rows, { query: "meal", fromDate: "", toDate: "", datesInvalid: false }).length,
      1,
    );
    assert.equal(
      filterClaims(rows, {
        query: "",
        fromDate: "2026-03-01",
        toDate: "2026-01-01",
        datesInvalid: true,
      }).length,
      2,
    );
  });
});

describe("exceededClaimLimit", () => {
  const category = { id: "travel", policyLimit: "5000.00", limitType: "per_month" };

  it("warns only above the per-claim limit", () => {
    const perClaim = { ...category, limitType: "per_claim" };
    assert.equal(exceededClaimLimit(perClaim, null, "2026-01-01", [], ""), null);
    assert.equal(exceededClaimLimit(perClaim, 4999.99, "2026-01-01", [], ""), null);
    assert.equal(exceededClaimLimit(perClaim, 5000, "2026-01-01", [], ""), null);
    assert.deepEqual(exceededClaimLimit(perClaim, 5000.01, "2026-01-01", [], ""), {
      limit: 5000,
      monthly: false,
      usage: 0,
      remaining: 5000,
    });
  });

  it("counts eligible amounts from the expense month and excludes the claim being edited", () => {
    const rows = [
      { ...claim("queued_for_payroll", "4500", "4000"), id: "queued", categoryId: "travel" },
      { ...claim("submitted", "1000"), id: "editing", categoryId: "travel" },
      { ...claim("rejected", "5000"), id: "rejected", categoryId: "travel" },
      { ...claim("paid", "5000"), id: "meals", categoryId: "meals" },
      {
        ...claim("paid", "5000"),
        id: "last-month",
        categoryId: "travel",
        expenseDate: "2025-12-31",
      },
    ];
    assert.equal(exceededClaimLimit(category, 1000, "2026-01-01", rows, "editing"), null);
    assert.deepEqual(exceededClaimLimit(category, 1000.01, "2026-01-01", rows, "editing"), {
      limit: 5000,
      monthly: true,
      usage: 4000,
      remaining: 1000,
    });
  });
});

describe("previewKind", () => {
  it("only treats png, jpeg and pdf as previewable", () => {
    assert.equal(previewKind("image/png"), "image");
    assert.equal(previewKind("image/jpeg"), "image");
    assert.equal(previewKind("application/pdf"), "pdf");
    assert.equal(previewKind("text/html"), "other");
    assert.equal(previewKind(""), "other");
  });
});

describe("badgeClass", () => {
  it("keeps a failed payment visibly failed", () => {
    assert.equal(badgeClass("payment_failed"), "is-failed");
    assert.equal(badgeClass("paid"), "is-paid");
    assert.equal(badgeClass("withdrawn"), "is-muted");
  });
});
