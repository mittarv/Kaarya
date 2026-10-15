import { describe, expect, it } from "vitest";
import { overviewPermissionVisibility } from "./dashboard-overview.js";

describe("dashboard overview permission visibility", () => {
  it("matches the data returned for the leave card", () => {
    expect(overviewPermissionVisibility(["people.read"]).leave).toBe(true);
    expect(overviewPermissionVisibility(["leave.approve"]).leave).toBe(true);
    expect(overviewPermissionVisibility(["leave.edit"]).leave).toBe(false);
    expect(overviewPermissionVisibility(["attendance.approve"]).leave).toBe(false);
  });

  it("only exposes the onboarding card to people who can open its roster", () => {
    expect(overviewPermissionVisibility(["people.invite"]).onboarding).toBe(true);
    expect(overviewPermissionVisibility(["people.read"]).onboarding).toBe(false);
    expect(overviewPermissionVisibility(["people.edit"]).onboarding).toBe(false);
  });
});
