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
    expect([...totals]).toEqual([
      ["m1", 350],
      ["m2", 208],
    ]);
    expect(findMany.mock.calls[0]![0].where.payslip).toMatchObject({
      entityId: "org-1",
      status: { in: ["finalized", "published"] },
      run: { periodStart: { gte: new Date("2026-04-01T00:00:00Z"), lt: before } },
    });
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
