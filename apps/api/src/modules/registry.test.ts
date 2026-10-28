import { describe, expect, it } from "vitest";
import { HRMS_MODULES, getModuleCatalog, resolveEnabledModules } from "./registry.js";

describe("HRMS module registry", () => {
  it("provides module catalog containing core and optional modules", () => {
    const catalog = getModuleCatalog();
    expect(catalog).toEqual(HRMS_MODULES);

    const coreModules = catalog.filter((m) => m.core).map((m) => m.id);
    expect(coreModules).toContain("identity");
    expect(coreModules).toContain("organization");

    const nonCoreModules = catalog.filter((m) => !m.core).map((m) => m.id);
    expect(nonCoreModules).toContain("access");
    expect(nonCoreModules).toContain("employees");
    expect(nonCoreModules).toContain("leave");
    expect(nonCoreModules).toContain("attendance");
    expect(nonCoreModules).toContain("payroll");
    expect(nonCoreModules).toContain("knowledge");
    expect(nonCoreModules).toContain("rewards");
  });

  it("resolves default enabled modules when no selection is provided", () => {
    const modules = resolveEnabledModules();
    const ids = modules.map((m) => m.id);
    expect(ids).toContain("identity");
    expect(ids).toContain("organization");
    expect(ids).toContain("access");
    expect(ids).toContain("employees");
    expect(ids).toContain("attendance");
    expect(ids).toContain("rewards");
  });

  it("always keeps core modules enabled even if not selected", () => {
    const modules = resolveEnabledModules([]);
    const ids = modules.map((m) => m.id);
    expect(ids).toEqual(["identity", "organization"]);
  });

  it("enables selected modules in addition to core modules", () => {
    const modules = resolveEnabledModules(["rewards", "leave"]);
    const ids = modules.map((m) => m.id);
    expect(ids).toEqual(["identity", "organization", "leave", "rewards"]);
    expect(ids).not.toContain("payroll");
    expect(ids).not.toContain("attendance");
    expect(ids).not.toContain("access");
  });
});
