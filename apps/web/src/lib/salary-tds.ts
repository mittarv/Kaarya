/** Salary TDS (India), as the API sends it. */
export type TdsSettings = {
  standardDeduction: number;
  taxFreeLimit: number;
  cess: number;
  slabs: Array<{ upTo: number | null; rate: number }>;
};
export type TdsYear = { year: number; label: string; settings: TdsSettings; settingsYear: number };

export type TdsDetails = {
  ownPay: number;
  ownTax: number;
  previousCompany: string | null;
  previousPay: number;
  previousTax: number;
};

/** What the assign form knows about one person's TDS. */
export type TdsInfo = {
  yearLabel: string;
  saved: boolean;
  /** Null when nothing is saved, or the viewer may not see amounts. */
  details: TdsDetails | null;
  joinedThisYear: boolean;
  missingMonths: string[];
};

export type TdsHistoryRow = {
  id: string;
  yearLabel: string;
  details: TdsDetails | null;
  savedBy: string;
  savedAt: string;
};

export type TdsWorking = {
  year: number;
  cessRate: number;
  paidIncome: number;
  ownPay: number;
  thisMonth: number;
  expected: number;
  income: number;
  standardDeduction: number;
  taxable: number;
  slabs: Array<{ from: number; upTo: number | null; rate: number; amount: number; tax: number }>;
  tax: number;
  relief: number;
  surcharge: number;
  cess: number;
  total: number;
  withheld: number;
  /** Estimate only: TDS on months before this one that are not finalized yet. */
  withheldLater?: number;
  ownTax: number;
  previousCompany: string | null;
  previousPay: number;
  previousTax: number;
  due: number;
  months: number;
  amount: number;
};

export type TdsEstimate = { month: string; working: TdsWorking | null };

export type TdsForm = {
  ownPay: string;
  ownTax: string;
  fromOtherCompany: boolean;
  previousCompany: string;
  previousPay: string;
  previousTax: string;
};

const text = (value: number | undefined) => (value ? String(value) : "");

export const tdsForm = (details: TdsDetails | null): TdsForm => ({
  ownPay: text(details?.ownPay),
  ownTax: text(details?.ownTax),
  fromOtherCompany: Boolean(details?.previousCompany),
  previousCompany: details?.previousCompany ?? "",
  previousPay: text(details?.previousPay),
  previousTax: details?.previousCompany ? String(details.previousTax) : "",
});

/** The form as the API takes it, or what still needs fixing. A blank amount paid by us means none. */
export const parseTdsForm = (form: TdsForm): { details: TdsDetails } | { error: string } => {
  const amount = (value: string) => (value.trim() === "" ? 0 : Number(value));
  const [ownPay, ownTax, previousPay, previousTax] = [
    form.ownPay,
    form.ownTax,
    form.previousPay,
    form.previousTax,
  ].map(amount);
  const moved = form.fromOtherCompany;
  if (!(ownPay! >= 0) || !(ownTax! >= 0)) return { error: "Amounts cannot be negative." };
  if (ownTax! > ownPay!)
    return { error: "TDS already deducted here cannot be more than the salary paid." };
  if (moved) {
    if (!form.previousCompany.trim()) return { error: "Enter the previous company's name." };
    if (!(previousPay! > 0))
      return { error: "Enter the gross earnings from the previous company." };
    if (form.previousTax.trim() === "" || !(previousTax! >= 0))
      return { error: "Enter the TDS the previous company deducted. Use 0 if none." };
    if (previousTax! > previousPay!)
      return { error: "The previous company's TDS cannot be more than the gross earnings there." };
  }
  return {
    details: {
      ownPay: ownPay!,
      ownTax: ownTax!,
      previousCompany: moved ? form.previousCompany.trim() : null,
      previousPay: moved ? previousPay! : 0,
      previousTax: moved ? previousTax! : 0,
    },
  };
};

/** Problem with where the slabs end, or null. The last slab has no upper limit. */
export const slabOrderProblem = (slabs: Array<{ upTo: string }>): string | null => {
  let from = 0;
  for (const [index, slab] of slabs.slice(0, -1).entries()) {
    const upTo = Number(slab.upTo);
    if (!(upTo > from)) return `Slab ${index + 1} must end above where it starts.`;
    from = upTo;
  }
  return null;
};

/** Problem with the TDS slabs as typed, or null. */
export const slabProblem = (slabs: Array<{ upTo: string; rate: string }>): string | null => {
  const wrong = slabs.findIndex(
    ({ rate }) => rate.trim() === "" || !(Number(rate) >= 0 && Number(rate) <= 100),
  );
  return wrong >= 0 ? `Enter a rate from 0 to 100 for slab ${wrong + 1}.` : slabOrderProblem(slabs);
};
