import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { billablesBucket, searchBillablesClaims, type BillablesClaim } from "./billables-claims";

const claim = (id: string, over: Partial<BillablesClaim> = {}): BillablesClaim => ({
  id,
  title: "Cab fare",
  expenseDate: "2026-12-02",
  amount: 650,
  currency: "INR",
  status: "Pending",
  description: null,
  category: null,
  ...over,
});

describe("billablesBucket", () => {
  it("reads provider wording whatever its case or spacing", () => {
    assert.equal(billablesBucket("Approved"), "approved");
    assert.equal(billablesBucket("Approved for Payment"), "approved");
    assert.equal(billablesBucket(" partially approved "), "approved");
    assert.equal(billablesBucket("PAID"), "paid");
    assert.equal(billablesBucket("Rejected"), "rejected");
  });

  it("keeps every other status visible under Pending", () => {
    for (const status of ["Pending", "Draft", "Withdrawn", "On hold", ""]) {
      assert.equal(billablesBucket(status), "pending");
    }
  });
});

describe("searchBillablesClaims", () => {
  const claims = [
    claim("1", {
      category: "Travel",
      employee: { name: "Meera Iyer", employeeNumber: "EMP-0098" },
    }),
    claim("2", { title: "Internet bill", category: "Internet", employee: null }),
    claim("3", { description: "Client dinner" }),
  ];
  const ids = (query: string, category = "") =>
    searchBillablesClaims(claims, { query, category }).map((row) => row.id);

  it("finds a claim by title, type, description, name or employee ID", () => {
    assert.deepEqual(ids(" INTERNET "), ["2"]);
    assert.deepEqual(ids("travel"), ["1"]);
    assert.deepEqual(ids("dinner"), ["3"]);
    assert.deepEqual(ids("meera"), ["1"]);
    assert.deepEqual(ids("emp-0098"), ["1"]);
  });

  it("combines the category with the search and shows all without either", () => {
    assert.deepEqual(ids("", "Travel"), ["1"]);
    assert.deepEqual(ids("internet", "Travel"), []);
    assert.deepEqual(ids(""), ["1", "2", "3"]);
  });
});
