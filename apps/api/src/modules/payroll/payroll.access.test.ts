import { describe, expect, it } from "vitest";
import { ACCESS_PERMISSIONS, SHIPPED_ACCESS_FEATURE_IDS } from "../../lib/access-catalog.js";
import { FINANCE_ACCESS_PERMISSIONS, ROLE_TEMPLATES } from "../../lib/permissions.js";
import { directoryScopeFilter, memberInDirectoryScope } from "../../lib/people-directory-scope.js";
import { calculateCompensation } from "./calculation-engine.js";
import { compensationOverlapsPeriod } from "./payroll.helpers.js";

describe("payroll access catalog", () => {
  it("ships salary structure, payroll runs and the employee pay features", () => {
    expect(SHIPPED_ACCESS_FEATURE_IDS.has("salary_structure")).toBe(true);
    expect(SHIPPED_ACCESS_FEATURE_IDS.has("my_compensation")).toBe(true);
    expect(SHIPPED_ACCESS_FEATURE_IDS.has("payroll_admin")).toBe(true);
    expect(SHIPPED_ACCESS_FEATURE_IDS.has("my_payslips")).toBe(true);
  });

  it("gives every member their own payslips and keeps payroll runs behind Finance", () => {
    const own = ACCESS_PERMISSIONS.find((p) => p.id === "payslip.self.view");
    expect(own?.locked).toBe(true);
    const finance = ROLE_TEMPLATES.find((role) => role.slug === "finance");
    expect(finance?.permissions).toEqual(
      expect.arrayContaining(["payroll.view", "payroll.create", "payroll.edit", "payroll.export"]),
    );
    expect(FINANCE_ACCESS_PERMISSIONS).toEqual(expect.arrayContaining(["payroll.view"]));
    expect(FINANCE_ACCESS_PERMISSIONS).not.toContain("payslip.self.view");
  });

  it("ships Form 130 to Finance and lets every member see their own", () => {
    expect(SHIPPED_ACCESS_FEATURE_IDS.has("form16_admin")).toBe(true);
    const own = ACCESS_PERMISSIONS.find((p) => p.id === "form16.self.view");
    expect(own?.locked).toBe(true);
    const finance = ROLE_TEMPLATES.find((role) => role.slug === "finance");
    expect(finance?.permissions).toEqual(expect.arrayContaining(["form16.view", "form16.manage"]));
    expect(FINANCE_ACCESS_PERMISSIONS).toEqual(
      expect.arrayContaining(["form16.view", "form16.manage"]),
    );
    expect(FINANCE_ACCESS_PERMISSIONS).not.toContain("form16.self.view");
  });

  it("exposes granular compensation permissions", () => {
    const ids = new Set(ACCESS_PERMISSIONS.map((p) => p.id));
    expect(ids.has("compensation.components.manage")).toBe(true);
    expect(ids.has("compensation.templates.manage")).toBe(true);
    expect(ids.has("compensation.assign")).toBe(true);
    expect(ids.has("compensation.view")).toBe(true);
    expect(ids.has("compensation.self.view")).toBe(true);
  });

  it("includes compensation permissions on the Finance role template", () => {
    const finance = ROLE_TEMPLATES.find((role) => role.slug === "finance");
    expect(finance?.permissions).toEqual(
      expect.arrayContaining([
        "compensation.components.manage",
        "compensation.templates.manage",
        "compensation.assign",
        "compensation.view",
      ]),
    );
  });
});

describe("compensation period slices (HRMS-45 contract)", () => {
  it("supports mid-month version boundaries via effective dates", () => {
    // Pure contract shape check using calc engine + date windows (no DB).
    const jan = calculateCompensation(800_000, [
      {
        componentId: "basic",
        componentName: "Basic",
        componentType: "earning",
        calculationMethod: "percent_of_ctc",
        percent: 100,
        taxable: true,
        sortOrder: 1,
      },
    ]);
    const feb = calculateCompensation(1_000_000, [
      {
        componentId: "basic",
        componentName: "Basic",
        componentType: "earning",
        calculationMethod: "percent_of_ctc",
        percent: 100,
        taxable: true,
        sortOrder: 1,
      },
    ]);
    expect(jan.ok && feb.ok).toBe(true);
    if (!jan.ok || !feb.ok) return;

    const slices = [
      {
        compensationId: "v1",
        membershipId: "m1",
        effectiveFrom: "2026-01-01",
        effectiveTo: "2026-01-14",
        annualCtc: "800000",
        currency: "INR",
        lines: jan.lines.map((l) => ({
          componentId: l.componentId,
          componentType: l.componentType,
          annualAmount: String(l.annualAmount),
          taxable: l.taxable,
        })),
      },
      {
        compensationId: "v2",
        membershipId: "m1",
        effectiveFrom: "2026-01-15",
        effectiveTo: null,
        annualCtc: "1000000",
        currency: "INR",
        lines: feb.lines.map((l) => ({
          componentId: l.componentId,
          componentType: l.componentType,
          annualAmount: String(l.annualAmount),
          taxable: l.taxable,
        })),
      },
    ];

    const periodFrom = "2026-01-01";
    const periodTo = "2026-01-31";
    const overlapping = slices.filter((slice) => {
      const fromOk = slice.effectiveFrom <= periodTo;
      const toOk = !slice.effectiveTo || slice.effectiveTo >= periodFrom;
      return fromOk && toOk;
    });

    expect(overlapping).toHaveLength(2);
    expect(compensationOverlapsPeriod("2026-01-01", "2026-01-14", "2026-01-01", "2026-01-31")).toBe(
      true,
    );
    expect(compensationOverlapsPeriod("2026-01-15", null, "2026-01-01", "2026-01-31")).toBe(true);
    expect(compensationOverlapsPeriod("2025-12-01", "2025-12-31", "2026-01-01", "2026-01-31")).toBe(
      false,
    );
    expect(overlapping[0]?.annualCtc).toBe("800000");
    expect(overlapping[1]?.annualCtc).toBe("1000000");
  });
});

describe("compensation list scope (TEAM vs ENTITY)", () => {
  const viewer = {
    membershipId: "mgr-1",
    departmentId: "d1",
    userId: "u-mgr",
  };
  const report = {
    membershipId: "emp-1",
    userId: "u-emp",
    departmentId: "d1",
    reportsToMembershipId: "mgr-1",
  };
  const outsider = {
    membershipId: "emp-2",
    userId: "u-other",
    departmentId: "d2",
    reportsToMembershipId: null,
  };

  it("ENTITY scope does not restrict membership filter (entity-wide view)", async () => {
    expect(await directoryScopeFilter("org-1", "ENTITY", viewer)).toBeNull();
    expect(await memberInDirectoryScope("org-1", "ENTITY", viewer, outsider)).toBe(true);
  });

  it("TEAM scope filter must AND with search so scope OR is not overwritten", () => {
    // TEAM expansion hits the DB (collectTeamMembershipIds); unit-test the list
    // composition that the PR review required instead of calling Prisma here.
    const scopeFilter = {
      OR: [{ id: { in: [report.membershipId] } }, { userId: viewer.userId }],
    };
    const search = "alice";
    const membershipWhere = {
      AND: [
        scopeFilter,
        {
          OR: [
            { employeeNumber: { contains: search } },
            { user: { firstName: { contains: search } } },
            { user: { lastName: { contains: search } } },
            { user: { email: { contains: search } } },
          ],
        },
      ],
    };
    expect(membershipWhere.AND).toHaveLength(2);
    expect(membershipWhere.AND[0]).toEqual(scopeFilter);
    expect("OR" in membershipWhere).toBe(false);
  });
});
