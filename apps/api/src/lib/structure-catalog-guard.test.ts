import { describe, expect, it } from "vitest";
import { buildNavigation } from "./access-catalog.js";
import {
  ENTITY_STRUCTURE_WRITE_MESSAGE,
  rejectEntityStructureWrite,
} from "./structure-catalog-guard.js";

describe("rejectEntityStructureWrite", () => {
  it("returns 403 with the superadmin catalog message", () => {
    let statusCode = 0;
    let body: unknown;
    const res = {
      status(code: number) {
        statusCode = code;
        return this;
      },
      json(payload: unknown) {
        body = payload;
      },
    };

    rejectEntityStructureWrite({} as never, res as never, () => {
      throw new Error("next should not run");
    });

    expect(statusCode).toBe(403);
    expect(body).toEqual({ success: false, message: ENTITY_STRUCTURE_WRITE_MESSAGE });
  });
});

describe("entity structure navigation", () => {
  it("does not send Access navigation to the removed entity structure screen", () => {
    const navigation = buildNavigation(
      ["structure.view", "structure.manage", "cost_center.manage", "revenue_center.manage"],
      ["employees", "organization"],
    );
    const routes = JSON.stringify(navigation);
    expect(routes).not.toContain("/app/structure");
    expect(routes).not.toContain("org_structure");
    expect(routes).not.toContain("cost_revenue_centers");
  });
});
