import { describe, expect, it } from "vitest";
import { scopeCoversSubject } from "./notification-recipients.js";

const subject = { id: "m-emp", userId: "u-emp", departmentId: "d-eng" };
const chain = new Set(["m-lead", "m-director"]);

const candidate = (
  overrides: Partial<{ id: string; userId: string; departmentId: string | null }>,
) => ({
  id: "m-other",
  userId: "u-other",
  departmentId: "d-sales",
  ...overrides,
});

describe("scopeCoversSubject", () => {
  it("covers everyone for organization and entity scope", () => {
    expect(scopeCoversSubject("ORGANIZATION", candidate({}), subject, chain)).toBe(true);
    expect(scopeCoversSubject("ENTITY", candidate({}), subject, chain)).toBe(true);
  });

  it("limits department scope to the same department", () => {
    expect(
      scopeCoversSubject("DEPARTMENT", candidate({ departmentId: "d-eng" }), subject, chain),
    ).toBe(true);
    expect(scopeCoversSubject("DEPARTMENT", candidate({}), subject, chain)).toBe(false);
  });

  it("never matches department scope when either side has no department", () => {
    expect(
      scopeCoversSubject("DEPARTMENT", candidate({ departmentId: null }), subject, chain),
    ).toBe(false);
    expect(
      scopeCoversSubject(
        "DEPARTMENT",
        candidate({ departmentId: null }),
        { ...subject, departmentId: null },
        chain,
      ),
    ).toBe(false);
  });

  it("covers anyone up the reporting chain for team scope", () => {
    expect(scopeCoversSubject("TEAM", candidate({ id: "m-lead" }), subject, chain)).toBe(true);
    expect(scopeCoversSubject("TEAM", candidate({ id: "m-director" }), subject, chain)).toBe(true);
    expect(scopeCoversSubject("TEAM", candidate({}), subject, chain)).toBe(false);
  });

  it("only covers the subject themselves for self scope", () => {
    expect(scopeCoversSubject("SELF", candidate({ userId: "u-emp" }), subject, chain)).toBe(true);
    expect(scopeCoversSubject("SELF", candidate({ id: "m-lead" }), subject, chain)).toBe(false);
  });
});
