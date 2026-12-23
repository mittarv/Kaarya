import { describe, expect, it } from "vitest";
import {
  DEFAULT_TDS_SETTINGS,
  isTdsLabel,
  tdsDetailsFor,
  tdsDetailsSchema,
  tdsInstalment,
  tdsSettingsFor,
  tdsSettingsSchema,
  yearlyTds,
} from "./salary-tds.js";

const yearly = (income: number) => yearlyTds(DEFAULT_TDS_SETTINGS, income);

describe("yearly TDS from slabs", () => {
  it("works out ₹14,75,800 slab by slab and leaves out the unused slabs", () => {
    const result = yearly(1_475_800);
    expect(result.taxable).toBe(1_400_800);
    expect(result.slabs.map((slab) => [slab.rate, slab.amount, slab.tax])).toEqual([
      [0, 400_000, 0],
      [5, 400_000, 20_000],
      [10, 400_000, 40_000],
      [15, 200_800, 30_120],
    ]);
    expect(result.cess).toBe(3604.8);
    expect(result.total).toBe(93_725);
  });

  it.each([
    [614_917, 0], // five months at 14,75,800 a year
    [1_500_000, 97_500], // five months at 3,00,000
    [1_275_000, 0], // taxable pay is exactly 12 lakh
    [1_280_000, 5_200], // just above: tax cannot exceed the extra 5,000, plus cess
    [50_000, 0], // less than the standard deduction
  ])("taxes %i at %i for the year", (income, total) => {
    expect(yearly(income).total).toBe(total);
  });
});

describe("one month's TDS", () => {
  it("takes away what is already deducted here and at the other company", () => {
    const monthly = tdsInstalment({ total: 97_500, alreadyDeducted: 30_000, months: 5, room: 1e6 });
    expect(monthly).toEqual({ due: 67_500, amount: 13_500, heldBack: 0 });
  });
  it("never goes below zero when the other company deducted more", () => {
    expect(
      tdsInstalment({ total: 0, alreadyDeducted: 30_000, months: 5, room: 1e6 }),
    ).toMatchObject({ due: 0, amount: 0 });
  });
  it("never deducts more than this month's pay", () => {
    expect(tdsInstalment({ total: 40_000, alreadyDeducted: 0, months: 4, room: 2500.5 })).toEqual({
      due: 40_000,
      amount: 2500,
      heldBack: 7500,
    });
    expect(tdsInstalment({ total: 40_000, alreadyDeducted: 0, months: 4, room: -200 }).amount).toBe(
      0,
    );
  });
});

describe("TDS settings", () => {
  it("accepts the published rates and refuses slabs that overlap or never end", () => {
    expect(tdsSettingsSchema.safeParse(DEFAULT_TDS_SETTINGS).success).toBe(true);
    const slabs = (rows: Array<{ upTo: number | null; rate: number }>) =>
      tdsSettingsSchema.safeParse({ ...DEFAULT_TDS_SETTINGS, slabs: rows }).success;
    expect(
      slabs([
        { upTo: 800_000, rate: 0 },
        { upTo: 400_000, rate: 5 },
        { upTo: null, rate: 9 },
      ]),
    ).toBe(false);
    expect(slabs([{ upTo: 400_000, rate: 0 }])).toBe(false);
    expect(slabs([{ upTo: null, rate: 101 }])).toBe(false);
  });
});

it("recognises other TDS items by name", () => {
  expect(["TDS", "Tax Deducted at Source", "tds adjustment"].every(isTdsLabel)).toBe(true);
  expect(["Professional Tax", "Food deduction"].some(isTdsLabel)).toBe(false);
});

describe("saved details across tax years", () => {
  const saved = {
    ownPay: 500_000,
    ownTax: 20_000,
    previousCompany: "Acme",
    previousPay: 370_000,
    previousTax: 30_000,
  };
  const rows = [
    { taxYear: 2027, details: { ...saved, ownPay: 700_000 } },
    // Saved before TDS became automatic: the old choices are ignored, the amounts still count.
    { taxYear: 2026, details: { ...saved, enabled: false, rate: 12 } },
  ];
  it("uses only the year's own amounts, and ignores old on/off and rate choices", () => {
    expect(tdsDetailsFor(rows, 2026)).toEqual(saved);
    expect(tdsDetailsFor(rows, 2027)?.ownPay).toBe(700_000);
    expect(tdsDetailsFor(rows, 2028)).toBeNull();
  });
  it("needs the other company's name and gross earnings", () => {
    expect(tdsDetailsSchema.safeParse({ ...saved, previousCompany: null }).success).toBe(false);
    expect(tdsDetailsSchema.safeParse({ ...saved, previousPay: 0 }).success).toBe(false);
    expect(tdsDetailsSchema.safeParse({ ...saved, previousPay: 0, previousTax: 0 }).success).toBe(
      false,
    );
    expect(tdsDetailsSchema.safeParse({ ...saved, previousTax: 400_000 }).success).toBe(false);
    expect(tdsDetailsSchema.safeParse({ ...saved, ownTax: 600_000 }).success).toBe(false);
  });
  it("carries slabs forward but never backward", () => {
    const next = { ...DEFAULT_TDS_SETTINGS, cess: 5 };
    expect(tdsSettingsFor({ 2027: next }, 2028)).toEqual({ settings: next, settingsYear: 2027 });
    expect(tdsSettingsFor({ 2027: next }, 2026).settings.cess).toBe(4);
    expect(tdsSettingsFor(null, 2027).settingsYear).toBe(2026);
  });
});
