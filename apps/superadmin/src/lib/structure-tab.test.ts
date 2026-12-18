import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { structureTabFromSearch } from "./structure-tab";

describe("structureTabFromSearch", () => {
  it("opens job titles and business units when the link asks for them", () => {
    assert.equal(structureTabFromSearch("?tab=titles"), "titles");
    assert.equal(structureTabFromSearch("tab=titles"), "titles");
    assert.equal(structureTabFromSearch("?tab=businessUnits"), "businessUnits");
  });

  it("keeps departments when the query is missing or unknown", () => {
    assert.equal(structureTabFromSearch(""), "departments");
    assert.equal(structureTabFromSearch("?tab=nope"), "departments");
  });
});
