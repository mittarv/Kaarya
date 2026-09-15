import { describe, expect, it } from "vitest";
import { assertAdminUpdateConfirmation } from "./org-admin-transfer.js";

describe("assertAdminUpdateConfirmation", () => {
  it("allows a same-admin profile edit without confirmation", () => {
    expect(
      assertAdminUpdateConfirmation({
        applyToAll: false,
        entityCount: 1,
        isReplacement: false,
      }),
    ).toBeNull();
  });

  it("requires explicit replace confirmation before swapping an administrator", () => {
    expect(
      assertAdminUpdateConfirmation({
        applyToAll: false,
        entityCount: 1,
        isReplacement: true,
      }),
    ).toBe("Confirm replacing the current administrator before continuing.");
    expect(
      assertAdminUpdateConfirmation({
        applyToAll: false,
        entityCount: 1,
        isReplacement: true,
        confirmReplaceAdmin: true,
      }),
    ).toBeNull();
  });

  it("requires the typed entity count and replace confirmation for apply-all", () => {
    expect(
      assertAdminUpdateConfirmation({
        applyToAll: true,
        entityCount: 4,
        confirmEntityCount: 3,
        isReplacement: true,
        confirmReplaceAdmin: true,
      }),
    ).toBe("Applying to all entities requires confirming the entity count (4).");
    expect(
      assertAdminUpdateConfirmation({
        applyToAll: true,
        entityCount: 4,
        confirmEntityCount: 4,
        isReplacement: false,
      }),
    ).toBe("Confirm replacing the current administrator before continuing.");
    expect(
      assertAdminUpdateConfirmation({
        applyToAll: true,
        entityCount: 4,
        confirmEntityCount: 4,
        isReplacement: true,
        confirmReplaceAdmin: true,
      }),
    ).toBeNull();
  });
});
