import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildEntitiesList } from "./overview-entity-analytics";

describe("overview entity analytics and statuses", () => {
  it("does not fabricate headcount and displays true zero count", () => {
    const orgs = [
      {
        id: "org-zero",
        name: "Test Corp",
        status: "ACTIVE",
        holidayCalendars: [{}],
        memberships: [{}],
      },
    ];
    const activity = [{ id: "org-zero", employees: 0 }];
    const result = buildEntitiesList(orgs, activity);

    assert.equal(result.length, 1);
    assert.equal(result[0]?.employees, 0);
    assert.equal(result[0]?.subtext, "0 employees · Setup complete");
    assert.notEqual(result[0]?.employees, 12);
  });

  it("maps entity statuses accurately according to actual entity state", () => {
    const orgs = [
      { id: "1", name: "Org 1", status: "SUSPENDED" },
      { id: "2", name: "Org 2", status: "INACTIVE" },
      { id: "3", name: "Org 3", status: "PENDING" },
      { id: "4", name: "Org 4", status: "ACTIVE", holidayCalendars: [] },
      { id: "5", name: "Org 5", status: "ACTIVE", holidayCalendars: [{}], memberships: [] },
      { id: "6", name: "Org 6", status: "ACTIVE", holidayCalendars: [{}], memberships: [{}] },
    ];
    const result = buildEntitiesList(orgs);

    assert.equal(result[0]?.status, "Needs review");
    assert.match(result[0]?.subtext ?? "", /Suspended/);

    assert.equal(result[1]?.status, "Needs review");
    assert.match(result[1]?.subtext ?? "", /Inactive/);

    assert.equal(result[2]?.status, "In progress");

    assert.equal(result[3]?.status, "Needs review");
    assert.match(result[3]?.subtext ?? "", /Holiday calendar needed/);

    assert.equal(result[4]?.status, "Needs review");
    assert.match(result[4]?.subtext ?? "", /Administrator invite needed/);

    assert.equal(result[5]?.status, "Ready");
    assert.match(result[5]?.subtext ?? "", /Setup complete/);
  });

  it("does not include fake sample entities when entity list is empty", () => {
    const result = buildEntitiesList([]);
    assert.equal(result.length, 0);
    assert.equal(
      result.some((e) => e.name.includes("LESG")),
      false,
    );
  });

  it("correctly formats pluralization for headcount", () => {
    const orgs = [
      {
        id: "1",
        name: "Single Employee Org",
        status: "ACTIVE",
        holidayCalendars: [{}],
        memberships: [{}],
      },
      {
        id: "2",
        name: "Multi Employee Org",
        status: "ACTIVE",
        holidayCalendars: [{}],
        memberships: [{}],
      },
    ];
    const activity = [
      { id: "1", employees: 1 },
      { id: "2", employees: 42 },
    ];
    const result = buildEntitiesList(orgs, activity);

    assert.equal(result[0]?.subtext, "1 employee · Setup complete");
    assert.equal(result[1]?.subtext, "42 employees · Setup complete");
  });

  it("correctly formats pluralization for headcount", () => {
    const orgs = [
      {
        id: "1",
        name: "Single Employee Org",
        status: "ACTIVE",
        holidayCalendars: [{}],
        memberships: [{}],
      },
      {
        id: "2",
        name: "Multi Employee Org",
        status: "ACTIVE",
        holidayCalendars: [{}],
        memberships: [{}],
      },
    ];
    const activity = [
      { id: "1", employees: 1 },
      { id: "2", employees: 42 },
    ];
    const result = buildEntitiesList(orgs, activity);

    assert.equal(result[0]?.subtext, "1 employee · Setup complete");
    assert.equal(result[1]?.subtext, "42 employees · Setup complete");
  });
});
