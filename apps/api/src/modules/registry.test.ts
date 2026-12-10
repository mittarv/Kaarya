import { describe, expect, it } from "vitest";
import { HRMS_MODULES, getModuleCatalog, resolveEnabledModules } from "./registry.js";

describe("HRMS module registry", () => {
  it("provides module catalog containing core and optional modules", () => {
    const catalog = getModuleCatalog();
    expect(catalog).toEqual(HRMS_MODULES);

    const coreModules = catalog.filter((m) => m.core).map((m) => m.id);
    expect(coreModules).toContain("identity");
    expect(coreModules).toContain("organization");
    expect(coreModules).toContain("access");
    expect(coreModules).toContain("employees");
    expect(coreModules).toContain("time_leave");

    const nonCoreModules = catalog.filter((m) => !m.core).map((m) => m.id);
    expect(nonCoreModules).toContain("payroll");
    expect(nonCoreModules).toContain("knowledge");
    expect(nonCoreModules).toContain("rewards");
    expect(nonCoreModules).toContain("leave_by_email");
  });

  it("resolves default enabled modules when no selection is provided", () => {
    const modules = resolveEnabledModules();
    const ids = modules.map((m) => m.id);
    expect(ids).toContain("identity");
    expect(ids).toContain("organization");
    expect(ids).toContain("access");
    expect(ids).toContain("employees");
    expect(ids).toContain("time_leave");
    expect(ids).not.toContain("payroll");
    expect(ids).not.toContain("knowledge");
    expect(ids).not.toContain("rewards");
  });

  it("always keeps core modules enabled even if not selected", () => {
    const modules = resolveEnabledModules([]);
    const ids = modules.map((m) => m.id);
    expect(ids).toEqual(["identity", "organization", "access", "employees", "time_leave"]);
  });

  it("enables selected modules in addition to core modules", () => {
    const modules = resolveEnabledModules(["rewards"]);
    const ids = modules.map((m) => m.id);
    expect(ids).toEqual([
      "identity",
      "organization",
      "access",
      "employees",
      "time_leave",
      "rewards",
    ]);
    expect(ids).not.toContain("payroll");
    expect(ids).not.toContain("knowledge");
  });

  it("keeps Leave by email off by default and enables it when selected", () => {
    expect(resolveEnabledModules().map((module) => module.id)).not.toContain("leave_by_email");
    expect(resolveEnabledModules(["leave_by_email"]).map((module) => module.id)).toContain(
      "leave_by_email",
    );
  });
});
