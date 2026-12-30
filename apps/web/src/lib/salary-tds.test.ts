import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseTdsForm, slabProblem, tdsForm } from "./salary-tds.ts";

const fails = (form: Parameters<typeof parseTdsForm>[0]) =>
  assert.ok("error" in parseTdsForm(form));

const blank = tdsForm(null);

describe("TDS form", () => {
  it("uses the slabs and no amounts unless Finance fills them in", () => {
    assert.deepEqual(parseTdsForm(blank), {
      details: {
        ownPay: 0,
        ownTax: 0,
        previousCompany: null,
        previousPay: 0,
        previousTax: 0,
      },
    });
  });

  it("needs a name, gross earnings and TDS once the other-company box is ticked", () => {
    const moved = { ...blank, fromOtherCompany: true };
    fails(moved);
    const named = { ...moved, previousCompany: " Acme ", previousTax: "30000" };
    fails(named);
    fails({ ...named, previousPay: "370000", previousTax: "" });
    fails({ ...named, previousPay: "20000" });
    fails({ ...blank, ownPay: "100", ownTax: "200" });
    const result = parseTdsForm({ ...named, previousPay: "370000" });
    assert.ok("details" in result);
    assert.equal(result.details.previousCompany, "Acme");
    assert.equal(result.details.previousPay, 370_000);
    assert.equal(result.details.previousTax, 30_000);
  });

  it("drops the other company's figures when the box is unticked again", () => {
    const form = { ...blank, previousCompany: "Acme", previousPay: "370000", previousTax: "30000" };
    const result = parseTdsForm(form);
    assert.ok("details" in result);
    assert.equal(result.details.previousCompany, null);
    assert.equal(result.details.previousPay, 0);
    assert.equal(result.details.previousTax, 0);
  });

  it("shows saved details as they were typed", () => {
    const details = {
      ownPay: 100_000,
      ownTax: 5_000,
      previousCompany: "Acme",
      previousPay: 370_000,
      previousTax: 0,
    };
    assert.deepEqual(parseTdsForm(tdsForm(details)), { details });
  });
});

describe("slabs", () => {
  it("must rise, and need a rate each", () => {
    const top = { upTo: "", rate: "30" };
    assert.equal(slabProblem([{ upTo: "400000", rate: "0" }, top]), null);
    assert.match(slabProblem([{ upTo: "0", rate: "0" }, top]) ?? "", /Slab 1/);
    assert.match(slabProblem([{ upTo: "400000", rate: "" }, top]) ?? "", /slab 1/);
  });
});
