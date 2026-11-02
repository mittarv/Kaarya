import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  badgeClass,
  bucketFor,
  cardTotal,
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
