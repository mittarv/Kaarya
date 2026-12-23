import { createHash } from "node:crypto";
import { z } from "zod";
import { todayInTimeZone } from "../../lib/date-only.js";

// Stable UUIDv8 per organization. Custom deductions with similar names retain their behavior.
export const systemComponentId = (kind: string, organizationId: string) => {
  const hex = createHash("sha256").update(`hrms:${kind}:${organizationId}`).digest("hex");
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    "8" + hex.slice(13, 16),
    "a" + hex.slice(17, 20),
    hex.slice(20, 32),
  ].join("-");
};

export const salaryTdsId = (organizationId: string) =>
  systemComponentId("india-salary-tds", organizationId);

export const indianTaxYear = (year: number, month: number) => (month < 4 ? year - 1 : year);
export const taxYearLabel = (year: number) => `April ${year} to March ${year + 1}`;

/** Any deduction that is TDS under another name, so it is never taken twice. */
export const isTdsLabel = (label: string) => /\btds\b|tax deducted at source/i.test(label);

const money = z.number().min(0).max(1e12);
const percent = z.number().min(0).max(100);

export const slabsAscend = (slabs: Array<{ upTo: number | null }>) =>
  slabs.every((slab, index) =>
    index === slabs.length - 1
      ? slab.upTo === null
      : slab.upTo !== null && slab.upTo > (slabs[index - 1]?.upTo ?? 0),
  );

export const tdsSettingsSchema = z.object({
  standardDeduction: money,
  /** No tax up to this taxable income. Just above it, tax never exceeds the extra income. */
  taxFreeLimit: money,
  cess: percent,
  slabs: z
    .array(z.object({ upTo: money.nullable(), rate: percent }))
    .min(1)
    .max(12)
    .refine(
      slabsAscend,
      "Each slab must end above the one before it, and the last slab has no upper limit.",
    ),
});
export type TdsSettings = z.infer<typeof tdsSettingsSchema>;

/** Rates below are for this tax year. Finance is asked to check them for later years. */
export const DEFAULT_TDS_YEAR = 2026;
export const DEFAULT_TDS_SETTINGS: TdsSettings = {
  standardDeduction: 75_000,
  taxFreeLimit: 1_200_000,
  cess: 4,
  slabs: [
    { upTo: 400_000, rate: 0 },
    { upTo: 800_000, rate: 5 },
    { upTo: 1_200_000, rate: 10 },
    { upTo: 1_600_000, rate: 15 },
    { upTo: 2_000_000, rate: 20 },
    { upTo: 2_400_000, rate: 25 },
    { upTo: null, rate: 30 },
  ],
};

/**
 * New regime surcharge on the tax, by taxable income above each limit. Highest first.
 * shortcut: the same for every tax year, move into the yearly settings if a Budget changes it.
 */
const SURCHARGE = [
  { above: 20_000_000, rate: 25 },
  { above: 10_000_000, rate: 15 },
  { above: 5_000_000, rate: 10 },
];

const paise = (value: number) => Math.round(value * 100) / 100;

const slabTax = (settings: TdsSettings, taxable: number) => {
  let from = 0;
  return settings.slabs.flatMap((slab) => {
    const start = from;
    from = slab.upTo ?? Infinity;
    const amount = paise(Math.min(taxable, from) - start);
    return amount > 0
      ? [
          {
            from: start,
            upTo: slab.upTo,
            rate: slab.rate,
            amount,
            tax: paise((amount * slab.rate) / 100),
          },
        ]
      : [];
  });
};

const taxAfterRebate = (settings: TdsSettings, taxable: number) => {
  const slabs = slabTax(settings, taxable);
  const tax = paise(slabs.reduce((sum, slab) => sum + slab.tax, 0));
  return { slabs, tax, payable: Math.min(tax, Math.max(0, taxable - settings.taxFreeLimit)) };
};

/** Just above a limit, tax with surcharge never grows by more than the income above that limit. */
const taxWithSurcharge = (settings: TdsSettings, taxable: number): number => {
  const { payable } = taxAfterRebate(settings, taxable);
  const band = SURCHARGE.find((row) => taxable > row.above);
  return band
    ? Math.min(
        payable * (1 + band.rate / 100),
        taxWithSurcharge(settings, band.above) + taxable - band.above,
      )
    : payable;
};

export const yearlyTds = (settings: TdsSettings, income: number) => {
  const standardDeduction = Math.min(income, settings.standardDeduction);
  const taxable = paise(income - standardDeduction);
  const { slabs, tax, payable } = taxAfterRebate(settings, taxable);
  const surcharge = paise(taxWithSurcharge(settings, taxable) - payable);
  const cess = paise(((payable + surcharge) * settings.cess) / 100);
  return {
    income,
    standardDeduction,
    taxable,
    slabs,
    tax,
    relief: paise(tax - payable),
    surcharge,
    cess,
    total: Math.round(payable + surcharge + cess),
  };
};

/** `room` is this month's pay after other deductions, so TDS never makes net pay negative. */
export const tdsInstalment = (input: {
  total: number;
  alreadyDeducted: number;
  months: number;
  room: number;
}) => {
  const due = Math.max(0, Math.round(input.total - input.alreadyDeducted));
  const share = Math.round(due / input.months);
  const amount = Math.min(share, Math.max(0, Math.floor(input.room)));
  return { due, amount, heldBack: share - amount };
};

/** One person's TDS details for a tax year. */
export const tdsDetailsSchema = z
  .object({
    /** Pay from us in this tax year that has no Kaarya payslip, and the TDS on it. */
    ownPay: money,
    ownTax: money,
    /** Set when the person came from another company in this tax year. Their pay is taxed with ours. */
    previousCompany: z.string().trim().min(1, "Enter the previous company.").max(120).nullable(),
    /** Gross earnings there in this tax year, before the standard deduction. */
    previousPay: money,
    previousTax: money,
  })
  .refine((value) => value.ownTax <= value.ownPay, {
    message: "TDS already deducted here cannot be more than the salary paid.",
    path: ["ownTax"],
  })
  .refine((value) => value.previousCompany !== null || value.previousPay === 0, {
    message: "Enter the previous company.",
    path: ["previousCompany"],
  })
  .refine((value) => value.previousCompany === null || value.previousPay > 0, {
    message: "Enter the gross earnings from the previous company.",
    path: ["previousPay"],
  })
  .refine((value) => value.previousTax <= value.previousPay, {
    message: "The previous company's TDS cannot be more than the gross earnings there.",
    path: ["previousTax"],
  });
export type TdsDetails = z.infer<typeof tdsDetailsSchema>;

/** `rows` come newest first. The amounts belong to one tax year, so they never carry over. */
export const tdsDetailsFor = (
  rows: Array<{ taxYear: number; details: unknown }>,
  year: number,
): TdsDetails | null =>
  tdsDetailsSchema.safeParse(rows.find((row) => row.taxYear === year)?.details).data ?? null;

/** Settings saved for the tax year, else the latest earlier ones, else the published rates. */
export const tdsSettingsFor = (stored: unknown, year: number) => {
  const byYear = z.record(z.string(), tdsSettingsSchema).safeParse(stored).data ?? {};
  const settingsYear = Object.keys(byYear)
    .map(Number)
    .filter((saved) => saved <= year)
    .sort((a, b) => b - a)[0];
  return settingsYear === undefined
    ? { settings: DEFAULT_TDS_SETTINGS, settingsYear: DEFAULT_TDS_YEAR }
    : { settings: byYear[settingsYear]!, settingsYear };
};

export const currentTaxYear = () => {
  const [year, month] = todayInTimeZone("Asia/Kolkata").split("-").map(Number);
  return indianTaxYear(year!, month!);
};

export type TdsInput = {
  id: string;
  year: number;
  settings: TdsSettings;
  /** Tax year the settings were saved for. */
  settingsYear: number;
  /** Null when nobody saved details for this person. */
  details: TdsDetails | null;
  /** Settled payslips earlier in this tax year. */
  paidIncome: number;
  withheld: number;
  /** Reminders for whoever reviews the payslip. */
  notes: Array<{ code: string; message: string }>;
};

export type TdsWorking = ReturnType<typeof yearlyTds> & {
  year: number;
  cessRate: number;
  paidIncome: number;
  ownPay: number;
  thisMonth: number;
  expected: number;
  withheld: number;
  ownTax: number;
  previousCompany: string | null;
  previousPay: number;
  previousTax: number;
  due: number;
  months: number;
  amount: number;
};
