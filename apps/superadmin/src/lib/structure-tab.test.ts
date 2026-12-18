import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { structureTabFromSearch } from "./structure-tab";

describe("structureTabFromSearch", () => {
  it("opens job titles when the link asks for that tab", () => {
    assert.equal(structureTabFromSearch("?tab=titles"), "titles");
    assert.equal(structureTabFromSearch("tab=titles"), "titles");
  });

  it("keeps departments when the query is missing or unknown", () => {
    assert.equal(structureTabFromSearch(""), "departments");
    assert.equal(structureTabFromSearch("?tab=nope"), "departments");
  });
});
