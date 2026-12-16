import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { resolveOrgTrackerRoute, withOrgTrackerView } from "./org-tracker-routing";

describe("resolveOrgTrackerRoute", () => {
  it("maps legacy tracker links to their authorized unified view", () => {
    assert.deepEqual(
      resolveOrgTrackerRoute("attendance-tracker", null, { attendance: true, leave: true }),
      {
        tab: "unified-tracker",
        tracker: "attendance",
        legacyView: "attendance",
      },
    );
    assert.deepEqual(
      resolveOrgTrackerRoute("leave-tracker", null, { attendance: true, leave: true }),
      {
        tab: "unified-tracker",
        tracker: "leave",
        legacyView: "leave",
      },
    );
  });

  it("uses the requested authorized view and safely falls back when denied or invalid", () => {
    assert.equal(
      resolveOrgTrackerRoute("unified-tracker", "leave", { attendance: true, leave: true }).tracker,
      "leave",
    );
    assert.equal(
      resolveOrgTrackerRoute("unified-tracker", "leave", { attendance: true, leave: false })
        .tracker,
      "attendance",
    );
    assert.equal(
      resolveOrgTrackerRoute("unified-tracker", "bogus", { attendance: false, leave: true })
        .tracker,
      "leave",
    );
    assert.equal(
      resolveOrgTrackerRoute("unified-tracker", "attendance", { attendance: false, leave: false })
        .tracker,
      null,
    );
  });

  it("preserves unrelated tab values while applying the available tracker fallback", () => {
    assert.deepEqual(
      resolveOrgTrackerRoute("configuration", "leave", { attendance: true, leave: true }),
      {
        tab: "configuration",
        tracker: "leave",
        legacyView: null,
      },
    );
    assert.equal(
      resolveOrgTrackerRoute("made-up", null, { attendance: true, leave: false }).tab,
      "made-up",
    );
    assert.equal(
      resolveOrgTrackerRoute(null, null, { attendance: false, leave: true }).tracker,
      "leave",
    );
  });

  it("updates the canonical tracker URL while preserving unrelated parameters", () => {
    const next = withOrgTrackerView(new URLSearchParams("entity=entity-2&filter=active"), "leave");
    assert.equal(next.get("tab"), "unified-tracker");
    assert.equal(next.get("tracker"), "leave");
    assert.equal(next.get("entity"), "entity-2");
    assert.equal(next.get("filter"), "active");
  });
});
