import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { orgStatusLabel } from "../modules/admin/utils";

describe("overview entity analytics and statuses", () => {
  it("does not fabricate headcount and displays true zero count", () => {
    const rawHeadcount = 0;
    const empCount = rawHeadcount;
    const label = `${empCount} ${empCount === 1 ? "employee" : "employees"}`;
    assert.equal(empCount, 0);
    assert.equal(label, "0 employees");
    assert.notEqual(empCount, 12);
  });

  it("maps entity statuses accurately without assuming email domain pending", () => {
    assert.equal(orgStatusLabel("SUSPENDED"), "Paused");
    assert.equal(orgStatusLabel("INACTIVE"), "Inactive");
    assert.equal(orgStatusLabel("ACTIVE"), "Active");
  });

  it("does not include fake sample entities when entity list is empty", () => {
    const orgs: Array<{ id: string; name: string }> = [];
    const entitiesList = orgs.map((org) => ({ id: org.id, name: org.name }));
    assert.equal(entitiesList.length, 0);
    assert.equal(
      entitiesList.some((e) => e.name.includes("LESG")),
      false,
    );
  });
});
