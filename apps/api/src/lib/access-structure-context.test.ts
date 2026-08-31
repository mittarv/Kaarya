import { describe, expect, it } from "vitest";
import { loadAccessStructureContext } from "./access-structure-context.js";

describe("loadAccessStructureContext", () => {
  it("is exported for access routes", () => {
    expect(typeof loadAccessStructureContext).toBe("function");
  });
});
