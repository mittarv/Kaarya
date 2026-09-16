import { describe, expect, it } from "vitest";
import {
  ALL_INSTANCE_PANELS,
  hasInstancePanel,
  parseInstancePanels,
  panelsForStaff,
} from "./instance-panels.js";

describe("parseInstancePanels", () => {
  it("keeps unique known panels in request order", () => {
    expect(parseInstancePanels(["email", "uam", "email", "nope"])).toEqual(["email", "uam"]);
  });

  it("rejects empty or unknown-only lists", () => {
    expect(parseInstancePanels([])).toBeNull();
    expect(parseInstancePanels(["nope"])).toBeNull();
    expect(parseInstancePanels("overview")).toBeNull();
  });
});

describe("panelsForStaff", () => {
  it("returns every panel for an owner even if the join table is empty", () => {
    expect(panelsForStaff({ isOwner: true, panels: [] })).toEqual(ALL_INSTANCE_PANELS);
  });

  it("returns only granted panels for members", () => {
    expect(
      panelsForStaff({
        isOwner: false,
        panels: [{ panel: "calendars" }, { panel: "unknown" }],
      }),
    ).toEqual(["calendars"]);
  });
});

describe("hasInstancePanel", () => {
  it("lets owners into every panel", () => {
    expect(hasInstancePanel({ isInstanceOwner: true, instancePanels: [] }, "uam")).toBe(true);
  });

  it("lets members into granted panels only", () => {
    expect(hasInstancePanel({ instancePanels: ["email"] }, "email")).toBe(true);
    expect(hasInstancePanel({ instancePanels: ["email"] }, "uam")).toBe(false);
  });
});
