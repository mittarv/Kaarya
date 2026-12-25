import { describe, expect, it, vi } from "vitest";
import {
  DEFAULT_PROFESSIONAL_TAX_SLABS,
  isProfessionalTaxLabel,
  loadProfessionalTaxWithheld,
  professionalTaxId,
  professionalTaxOn,
  professionalTaxSchema,
  professionalTaxSlabsFor,
} from "./professional-tax.js";

describe("professional tax", () => {
  it.each([
    [0, 0],
    [15_000, 0],
    [15_000.01, 150],
    [20_000, 150],
    [20_000.01, 200],
    [500_000, 200],
  ])("on a month's gross of %d is %d", (gross, amount) => {
    expect(professionalTaxOn(DEFAULT_PROFESSIONAL_TAX_SLABS, gross, 0)).toBe(amount);
  });

  it.each([
    [2_199, 300],
    [2_200, 300],
    [2_201, 299],
    [2_400, 100],
    [2_499.5, 0.5],
    [2_500, 0],
    [3_600, 0],
  ])("after %d this tax year, a 300 slab takes %d", (withheld, amount) => {
    expect(professionalTaxOn([{ upTo: null, amount: 300 }], 50_000, withheld)).toBe(amount);
  });

  it("stops at 2,500 over twelve months", () => {
    let withheld = 0;
    for (let month = 0; month < 12; month += 1)
      withheld += professionalTaxOn([{ upTo: null, amount: 300 }], 50_000, withheld);
    expect(withheld).toBe(2_500);
  });

  it("counts earlier deductions under any name, from April to before this month", async () => {
    const row = (membershipId: string, label: string, amount: number, componentId?: string) => ({
      componentId: componentId ?? null,
      label,
      amount,
      payslip: { entityId: "org-1", membershipId },
    });
    const findMany = vi
      .fn()
      .mockResolvedValue([
        row("m1", "Professional Tax", 200, professionalTaxId("org-1")),
        row("m1", "PT", 150),
        row("m1", "Laptop", 900),
        row("m2", "Profession tax", 208),
      ]);
    const before = new Date("2027-02-01T00:00:00Z");
    const totals = await loadProfessionalTaxWithheld(
      { payslipItem: { findMany }, membership: { findMany: async () => [] } } as never,
      {
        entityId: "org-1",
        membershipIds: ["m1", "m2"],
        taxYear: 2026,
        before,
      },
    );
    expect([...totals.withheld]).toEqual([
      ["m1", 350],
      ["m2", 208],
    ]);
    expect(findMany.mock.calls[0]![0].where.payslip).toMatchObject({
      entityId: "org-1",
      status: { in: ["finalized", "published"] },
      run: { periodStart: { gte: new Date("2026-04-01T00:00:00Z"), lt: before } },
    });
  });

  it.each([
    ["the same state", "TS", "TS", 500, false],
    ["different states", "TS", "KA", 200, false],
    ["no state in the earlier entity", null, "KA", 200, true],
    ["no state here", "TS", null, 200, true],
    ["no state in either", null, null, 200, true],
  ])("counts an earlier entity's tax with %s", async (_, there, here, withheld, unknown) => {
    const slip = (entityId: string, membershipId: string, amount: number) => ({
      componentId: professionalTaxId(entityId),
      label: "Professional Tax",
      amount,
      payslip: { entityId, membershipId },
    });
    const settings = (entityId: string, state: string | null) => ({
      entityId,
      tdsSettings: { slabs: DEFAULT_PROFESSIONAL_TAX_SLABS, state },
    });
    const result = await loadProfessionalTaxWithheld(
      {
        payslipItem: { findMany: async () => [slip("a", "in-a", 300), slip("b", "in-b", 200)] },
        membership: { findMany: async () => [{ id: "in-b", userId: "u", organizationId: "b" }] },
        employeeMove: {
          findMany: async () => [
            {
              fromMembershipId: "in-a",
              fromOrganizationId: "a",
              toMembershipId: "in-b",
              effectiveOn: new Date("2026-09-01T00:00:00Z"),
              fromOrganization: { name: "A" },
            },
          ],
        },
        salaryComponent: { findMany: async () => [settings("a", there), settings("b", here)] },
      } as never,
      {
        entityId: "b",
        membershipIds: ["in-b"],
        taxYear: 2026,
        before: new Date("2026-11-01T00:00:00Z"),
      },
    );
    expect(result.withheld.get("in-b")).toBe(withheld);
    expect(result.stateUnknown.has("in-b")).toBe(unknown);
  });

  it("accepts a listed state or none, and refuses any other", () => {
    const slabs = DEFAULT_PROFESSIONAL_TAX_SLABS;
    for (const state of ["TS", null, undefined])
      expect(professionalTaxSchema.safeParse({ slabs, state }).success).toBe(true);
    expect(professionalTaxSchema.safeParse({ slabs, state: "XX" }).success).toBe(false);
  });

  it("uses saved slabs, and the standard ones when nothing is saved", () => {
    const slabs = [{ upTo: null, amount: 208 }];
    expect(professionalTaxSlabsFor({ slabs })).toEqual(slabs);
    expect(professionalTaxSlabsFor(null)).toBe(DEFAULT_PROFESSIONAL_TAX_SLABS);
  });

  it("refuses slabs out of order, without an open end, or above the yearly legal limit", () => {
    for (const slabs of [
      [
        { upTo: 20_000, amount: 0 },
        { upTo: 15_000, amount: 150 },
        { upTo: null, amount: 200 },
      ],
      [{ upTo: 15_000, amount: 0 }],
      [{ upTo: null, amount: 2_501 }],
    ])
      expect(professionalTaxSchema.safeParse({ slabs }).success).toBe(false);
  });

  it("recognises the names companies use for it, and nothing else", () => {
    expect(["Professional Tax", "Profession tax", "PT", "P.T."].every(isProfessionalTaxLabel)).toBe(
      true,
    );
    expect(
      ["Provident Fund", "TDS (India)", "Laptop", "PTO recovery"].some(isProfessionalTaxLabel),
    ).toBe(false);
  });
});
