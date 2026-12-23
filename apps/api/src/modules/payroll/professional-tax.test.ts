import { describe, expect, it } from "vitest";
import {
  DEFAULT_PROFESSIONAL_TAX_SLABS,
  isProfessionalTaxLabel,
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
    expect(professionalTaxOn(DEFAULT_PROFESSIONAL_TAX_SLABS, gross)).toBe(amount);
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
