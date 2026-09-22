import { describe, expect, it } from "vitest";
import {
  isEntityScopedMode,
  isOrgDefaultMode,
  POLICY_INHERITANCE,
  scopeLabelFor,
} from "./policy-inheritance.js";

describe("policy inheritance", () => {
  it("treats missing mode as entity-local", () => {
    expect(isOrgDefaultMode(undefined)).toBe(false);
    expect(isEntityScopedMode(undefined)).toBe(true);
    expect(scopeLabelFor(undefined)).toBe("Entity");
  });

  it("labels Organization vs entity scopes", () => {
    expect(scopeLabelFor(POLICY_INHERITANCE.ORG_DEFAULT)).toBe("Organization");
    expect(scopeLabelFor(POLICY_INHERITANCE.ENTITY_OVERRIDE)).toBe("Entity override");
    expect(scopeLabelFor(POLICY_INHERITANCE.ENTITY_LOCAL)).toBe("Entity");
  });

  it("marks org_default as not entity-scoped for Superadmin fan-out", () => {
    expect(isOrgDefaultMode(POLICY_INHERITANCE.ORG_DEFAULT)).toBe(true);
    expect(isEntityScopedMode(POLICY_INHERITANCE.ORG_DEFAULT)).toBe(false);
    expect(isEntityScopedMode(POLICY_INHERITANCE.ENTITY_OVERRIDE)).toBe(true);
  });
});
