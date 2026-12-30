import {
  isTdsLabel,
  taxYearLabel,
  tdsInstalment,
  yearlyTds,
  type TdsInput,
  type TdsWorking,
} from "./salary-tds.js";
import { isReferenceOnlyBase, roundMoney, type CalculationMethod } from "./calculation-engine.js";
import {
  isProfessionalTaxLabel,
  professionalTaxOn,
  type ProfessionalTaxSlabs,
} from "./professional-tax.js";
import { hasAutomaticEmployeePf, isEmployeePf } from "./employee-pf.js";

/**
 * Monthly payslip arithmetic. Pure: every input is passed in, so the rules can be
 * tested without a database.
 *
 * - Monthly components pay annual / 12, prorated by paid days over calendar days.
 * - Paid days = days employed in the month that a salary version covers, less unpaid
 *   leave and any loss-of-pay days payroll adds by hand. Variable pay ignores loss of pay.
 * - Quarterly, half-yearly and yearly components pay in the last month of their
 *   fiscal-year bucket, prorated by days employed in that bucket. Loss of pay does not
 *   reduce them. A leaver is paid the share accrued so far in their final month.
 * - Employer contributions are listed but are not part of net pay.
 * - One-time earnings pay their full amount on the first eligible payslip only.
 */

export const PAY_FREQUENCY_MONTHS = {
  monthly: 1,
  quarterly: 3,
  half_yearly: 6,
  yearly: 12,
} as const;

export type RecurringPayFrequency = keyof typeof PAY_FREQUENCY_MONTHS;
export type PayFrequency = RecurringPayFrequency | "once";

export const asPayFrequency = (value: string | null | undefined): PayFrequency =>
  value === "quarterly" || value === "half_yearly" || value === "yearly" || value === "once"
    ? value
    : "monthly";

export type StructureComponentType = "earning" | "deduction" | "employer_contribution";

export type CompensationSliceLine = {
  componentId: string;
  name: string;
  componentType: StructureComponentType;
  /** Catalog short code, so payroll formulas can say BASIC when the name differs. */
  code?: string | null;
  annualAmount: number;
  taxable: boolean;
  payFrequency: string;
  sortOrder: number;
  /** How the line was calculated, so a Gross line whose parts are paid is not paid too. */
  calculationMethod?: string | null;
  referenceComponentId?: string | null;
  percent?: number | null;
  /** Loss of pay is not taken from it. */
  variablePay?: boolean;
};

export type CompensationSlice = {
  compensationId: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  annualCtc: number;
  currency: string;
  lines: CompensationSliceLine[];
  /** Optional payroll-only deductions this salary has. */
  optionalPayrollIds?: string[];
};

export type PayslipAdjustmentInput = {
  id: string;
  kind: "earning" | "deduction" | "reimbursement";
  label: string;
  amount: number;
  taxable: boolean;
};

/** Payroll-only statutory deductions (PT/TDS), evaluated per salary version. */
export type PayslipPayrollDeductionInput = {
  componentId: string;
  label: string;
  taxable: boolean;
  /** False for PT/TDS: the full month is deducted whatever the paid days. Default true. */
  prorate?: boolean;
  /** Annual amount for each compensation version that overlaps the month. */
  byCompensationId: Array<{ compensationId: string; annualAmount: number }>;
};

export type PayslipReimbursementInput = {
  claimId: string;
  /** Lets this payslip leave the claim out or change its amount. Unlike claimId, it never changes. */
  lineId?: string | null;
  label: string;
  amount: number;
  taxable: boolean;
};

export type EmploymentStintInput = { from: string | null; to: string };

export type PayslipCalcInput = {
  /** Null or missing when TDS (India) is off. */
  tds?: TdsInput | null;
  /** Null or missing when Professional Tax (India) is off. */
  professionalTax?: {
    id: string;
    slabs: ProfessionalTaxSlabs;
    /** Already deducted this tax year on settled payslips. */
    withheld: number;
    /** Tax from an earlier entity is not in `withheld`, because a state is not saved. */
    earlierStateUnknown?: boolean;
  } | null;
  year: number;
  month: number;
  /** 1–12. */
  fiscalYearStartMonth: number;
  /** Start of the current stint: the rejoining date for someone brought back. */
  joinedOn: string | null;
  lastWorkingDay: string | null;
  /** Stints before someone left and was brought back. Days between stints are unpaid. */
  earlierStints?: EmploymentStintInput[];
  /** Every salary version overlapping the payout bucket that ends this month. */
  slices: CompensationSlice[];
  /** YYYY-MM-DD → 0.5 or 1 day of approved unpaid leave. */
  unpaidLeave: ReadonlyMap<string, number>;
  manualLopDays: number;
  adjustments: PayslipAdjustmentInput[];
  reimbursements: PayslipReimbursementInput[];
  /** PT/TDS-style deductions that are not part of the CTC structure. */
  payrollDeductions?: PayslipPayrollDeductionInput[];
  /** Settled payslips that already paid these one-time components. */
  paidOnceComponentIds?: ReadonlySet<string>;
  /** Extra days worked, paid at the newest version's monthly earnings rate. */
  extraDays?: number;
  /** Components switched off for this month only. */
  excludedComponentIds?: ReadonlySet<string>;
  /** Component id → final amount typed for this month only. */
  lineAmounts?: ReadonlyMap<string, number>;
};

/** A line changed on one payslip. The salary, its template and other months keep theirs. */
export type PayslipLineChange = {
  componentId: string;
  section: "earning" | "deduction" | "reimbursement";
  label: string;
  /** What payroll works out without the change. */
  calculated: number;
  /** Null when the line is left out this month. */
  amount: number | null;
  /** Why a reimbursement pays less than its claim. The employee sees it. */
  reason?: string;
};

export const PAYSLIP_SECTIONS = [
  "earning",
  "deduction",
  "employer_contribution",
  "reimbursement",
] as const;

export type PayslipSection = (typeof PAYSLIP_SECTIONS)[number];

export type PayslipItemDraft = {
  section: PayslipSection;
  source: "structure" | "adjustment" | "reimbursement" | "payroll" | "extra_days";
  label: string;
  componentId: string | null;
  sourceId: string | null;
  payFrequency: PayFrequency | null;
  /** Full amount for one payout before proration. Null for adjustments and claims. */
  monthlyRate: number | null;
  amount: number;
  taxable: boolean;
  sortOrder: number;
};

export type PayslipNote = { code: string; message: string };

export type PayslipCalcResult =
  | {
      ok: true;
      latestCompensationId: string;
      currency: string;
      daysInPeriod: number;
      employedDays: number;
      unpaidLeaveDays: number;
      /** YYYY-MM-DD → unpaid leave counted on that day. */
      unpaidLeaveByDay: Record<string, number>;
      manualLopDays: number;
      unassignedDays: number;
      paidDays: number;
      monthlyCtc: number;
      grossEarnings: number;
      totalDeductions: number;
      reimbursementTotal: number;
      employerContributions: number;
      lopAmount: number;
      extraDays: number;
      extraDaysAmount: number;
      netPay: number;
      items: PayslipItemDraft[];
      notes: PayslipNote[];
      excludedEmployeePfAdjustmentIds: string[];
      /** How TDS (India) was worked out, or null when it does not apply. */
      tds: TdsWorking | null;
    }
  | { ok: false; code: "not_employed" | "no_compensation" | "currency_mismatch"; message: string };

const DAY_MS = 86_400_000;
const pad = (n: number) => String(n).padStart(2, "0");

const dayNumber = (iso: string) =>
  Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10))) / DAY_MS;

const isoFromDayNumber = (day: number) => new Date(day * DAY_MS).toISOString().slice(0, 10);

const isoDate = (year: number, month: number, day: number) => `${year}-${pad(month)}-${pad(day)}`;

export const daysInMonth = (year: number, month: number) =>
  new Date(Date.UTC(year, month, 0)).getUTCDate();

/** First and last calendar day of a payroll month. */
export const payrollPeriod = (year: number, month: number) => ({
  start: isoDate(year, month, 1),
  end: isoDate(year, month, daysInMonth(year, month)),
  days: daysInMonth(year, month),
});

/** Months a component waits between payouts, counted from the fiscal year start. */
export const isPayoutMonth = (
  frequency: RecurringPayFrequency,
  month: number,
  fiscalYearStartMonth: number,
) => {
  const span = PAY_FREQUENCY_MONTHS[frequency];
  const monthsIntoYear = (month - fiscalYearStartMonth + 12) % 12;
  return (monthsIntoYear + 1) % span === 0;
};

/** The months a periodic payout covers, ending with the payroll month. */
export const payoutWindow = (frequency: RecurringPayFrequency, year: number, month: number) => {
  const span = PAY_FREQUENCY_MONTHS[frequency];
  const first = new Date(Date.UTC(year, month - span, 1));
  return {
    start: isoDate(first.getUTCFullYear(), first.getUTCMonth() + 1, 1),
    end: payrollPeriod(year, month).end,
  };
};

/** The fiscal-year bucket of a periodic component that contains the payroll month. */
export const payoutBucket = (
  frequency: RecurringPayFrequency,
  year: number,
  month: number,
  fiscalYearStartMonth: number,
) => {
  const span = PAY_FREQUENCY_MONTHS[frequency];
  const monthsIntoYear = (month - fiscalYearStartMonth + 12) % 12;
  const remaining = span - 1 - (monthsIntoYear % span);
  const last = new Date(Date.UTC(year, month - 1 + remaining, 1));
  return payoutWindow(frequency, last.getUTCFullYear(), last.getUTCMonth() + 1);
};

/** Earliest date any payout this month can depend on. */
export const earliestPayoutStart = (year: number, month: number) =>
  payoutWindow("yearly", year, month).start;

const overlapDays = (aStart: string, aEnd: string, bStart: string, bEnd: string) => {
  const start = Math.max(dayNumber(aStart), dayNumber(bStart));
  const end = Math.min(dayNumber(aEnd), dayNumber(bEnd));
  return end >= start ? end - start + 1 : 0;
};

const sliceCovering = (slices: CompensationSlice[], date: string) => {
  let match: CompensationSlice | null = null;
  for (const slice of slices) {
    if (slice.effectiveFrom > date) continue;
    if (slice.effectiveTo && slice.effectiveTo < date) continue;
    if (!match || slice.effectiveFrom > match.effectiveFrom) match = slice;
  }
  return match;
};

/** Sum money in paise so a long list of two-decimal amounts never drifts. */
const sumMoney = (values: number[]) =>
  values.reduce((total, value) => total + Math.round(value * 100), 0) / 100;

/** Lines a slice pays: no Gross container whose parts are paid, nothing switched off. */
const payableLines = (slice: CompensationSlice, excluded: ReadonlySet<string>) => {
  const asCalc = slice.lines.map((line) => ({
    componentId: line.componentId,
    componentName: line.name,
    componentType: line.componentType,
    calculationMethod: (line.calculationMethod ?? "fixed") as CalculationMethod,
    referenceComponentId: line.referenceComponentId ?? null,
    percent: line.percent ?? null,
  }));
  return slice.lines.filter(
    (line, index) =>
      !excluded.has(line.componentId) &&
      !(line.calculationMethod && isReferenceOnlyBase(asCalc[index]!, asCalc)),
  );
};

/**
 * Taxable pay still to come this tax year, month by month, so a yearly bonus or a
 * last working day is known from the first month instead of surprising the last one.
 */
const expectedTaxable = (input: PayslipCalcInput, taxYear: number) => {
  const newest = input.slices.reduce((a, b) => (b.effectiveFrom > a.effectiveFrom ? b : a));
  const once = input.slices.flatMap((slice) =>
    slice.lines.filter((line) => line.payFrequency === "once").map((line) => line.componentId),
  );
  let total = 0;
  let months = 1;
  for (let next = input.year * 12 + input.month; next < (taxYear + 1) * 12 + 3; next += 1) {
    const result = calculatePayslip({
      ...input,
      year: Math.floor(next / 12),
      month: (next % 12) + 1,
      // A raise that has not started is not loaded, so today's salary carries on.
      slices: input.slices.map((slice) =>
        slice === newest ? { ...slice, effectiveTo: null } : slice,
      ),
      unpaidLeave: new Map(),
      manualLopDays: 0,
      extraDays: 0,
      adjustments: [],
      reimbursements: [],
      payrollDeductions: [],
      paidOnceComponentIds: new Set(once),
      excludedComponentIds: undefined,
      lineAmounts: undefined,
      tds: null,
      professionalTax: null,
    });
    if (!result.ok) break;
    months += 1;
    total += sumMoney(
      result.items
        .filter((item) => item.section === "earning" && item.taxable)
        .map((item) => item.amount),
    );
  }
  return { total: roundMoney(total), months };
};

const formatDays = (value: number) => (Number.isInteger(value) ? String(value) : value.toFixed(1));

const SECTION_ORDER: Record<PayslipSection, number> = {
  earning: 0,
  deduction: 1,
  employer_contribution: 2,
  reimbursement: 3,
};

export const NO_SALARY_THIS_MONTH = "No salary is assigned for this month.";

export const calculatePayslip = (input: PayslipCalcInput): PayslipCalcResult => {
  const period = payrollPeriod(input.year, input.month);
  const stints: Array<{ from: string | null; to: string | null }> = [
    ...(input.earlierStints ?? []),
    { from: input.joinedOn, to: input.lastWorkingDay },
  ];
  const employedOn = (date: string, among: typeof stints) =>
    among.some((stint) => (!stint.from || stint.from <= date) && (!stint.to || date <= stint.to));
  const datesBetween = (start: string, end: string, among: typeof stints) => {
    const dates: string[] = [];
    for (let day = dayNumber(start); day <= dayNumber(end); day += 1) {
      const date = isoFromDayNumber(day);
      if (employedOn(date, among)) dates.push(date);
    }
    return dates;
  };
  const employedDates = datesBetween(period.start, period.end, stints);
  if (employedDates.length === 0) {
    return { ok: false, code: "not_employed", message: "Not employed during this month." };
  }

  const paying = new Set<CompensationSlice>();
  for (const date of employedDates) {
    const slice = sliceCovering(input.slices, date);
    if (slice) paying.add(slice);
  }
  const monthSlices = input.slices.filter((slice) => paying.has(slice));
  if (monthSlices.length === 0) {
    return {
      ok: false,
      code: "no_compensation",
      message: NO_SALARY_THIS_MONTH,
    };
  }
  const currency = monthSlices[0]!.currency;
  if (monthSlices.some((slice) => slice.currency !== currency)) {
    return {
      ok: false,
      code: "currency_mismatch",
      message: "Salary versions in this period use different currencies.",
    };
  }

  type SliceDays = { covered: number; lop: number; manual: number };
  const daysBySlice = new Map<string, SliceDays>();
  const sliceDays = (slice: CompensationSlice) => {
    let entry = daysBySlice.get(slice.compensationId);
    if (!entry) {
      entry = { covered: 0, lop: 0, manual: 0 };
      daysBySlice.set(slice.compensationId, entry);
    }
    return entry;
  };

  const employedDays = employedDates.length;
  let unassignedDays = 0;
  let unpaidLeaveDays = 0;
  const unpaidLeaveByDay: Record<string, number> = {};
  for (const date of employedDates) {
    const slice = sliceCovering(monthSlices, date);
    if (!slice) {
      unassignedDays += 1;
      continue;
    }
    const entry = sliceDays(slice);
    entry.covered += 1;
    const lop = Math.min(1, Math.max(0, input.unpaidLeave.get(date) ?? 0));
    entry.lop += lop;
    unpaidLeaveDays += lop;
    if (lop > 0) unpaidLeaveByDay[date] = lop;
  }

  // Hand-entered loss of pay comes off the most recent salary version first.
  const requestedManual = Math.max(0, input.manualLopDays);
  let manualLeft = requestedManual;
  const newestFirst = [...monthSlices].sort((a, b) =>
    b.effectiveFrom.localeCompare(a.effectiveFrom),
  );
  for (const slice of newestFirst) {
    if (manualLeft <= 0) break;
    const entry = daysBySlice.get(slice.compensationId);
    if (!entry) continue;
    const take = Math.min(manualLeft, entry.covered - entry.lop);
    entry.manual += take;
    manualLeft -= take;
  }
  const manualLopDays = requestedManual - manualLeft;
  const paidDays = employedDays - unassignedDays - unpaidLeaveDays - manualLopDays;

  const latest = newestFirst[0]!;
  type Accumulated = {
    section: PayslipSection;
    label: string;
    componentId: string;
    payFrequency: PayFrequency;
    monthlyRate: number;
    amount: number;
    taxable: boolean;
    sortOrder: number;
    rateFrom: string;
  };
  const lines = new Map<string, Accumulated>();
  const accumulate = (
    slice: CompensationSlice,
    line: CompensationSliceLine,
    frequency: PayFrequency,
    rate: number,
    amount: number,
  ) => {
    const key = `${line.componentType}:${line.componentId}`;
    const existing = lines.get(key);
    if (!existing) {
      lines.set(key, {
        section: line.componentType,
        label: line.name,
        componentId: line.componentId,
        payFrequency: frequency,
        monthlyRate: rate,
        amount,
        taxable: line.taxable,
        sortOrder: line.sortOrder,
        rateFrom: slice.effectiveFrom,
      });
      return;
    }
    existing.amount += amount;
    if (slice.effectiveFrom >= existing.rateFrom) {
      existing.label = line.name;
      existing.monthlyRate = rate;
      existing.taxable = line.taxable;
      existing.sortOrder = line.sortOrder;
      existing.rateFrom = slice.effectiveFrom;
    }
  };

  const excluded = input.excludedComponentIds ?? new Set<string>();
  const typed = input.lineAmounts ?? new Map<string, number>();
  const tds = input.tds;
  const tdsReplaces = Boolean(tds && currency === "INR");
  const tdsApplies = tdsReplaces && !excluded.has(tds!.id);
  const pt = input.professionalTax;
  const ptReplaces = Boolean(pt && currency === "INR");
  const ptApplies = ptReplaces && !excluded.has(pt!.id);
  const skippedTds: string[] = [];
  const skippedPt: string[] = [];
  /** TDS (India) and Professional Tax (India) are worked out separately, and replace any other. */
  const skipReplaced = (line: { componentId: string; name: string; componentType: string }) => {
    if (line.componentId === tds?.id || line.componentId === pt?.id) return true;
    if (line.componentType !== "deduction") return false;
    const skipped =
      tdsReplaces && isTdsLabel(line.name)
        ? skippedTds
        : ptReplaces && isProfessionalTaxLabel(line.name)
          ? skippedPt
          : null;
    if (skipped && !skipped.includes(line.name)) skipped.push(line.name);
    return skipped !== null;
  };
  const excludedNames: string[] = [];
  if (tdsReplaces && !tdsApplies) excludedNames.push("TDS (India)");
  if (ptReplaces && !ptApplies) excludedNames.push("Professional Tax");
  for (const slice of input.slices) {
    for (const line of slice.lines) {
      if (excluded.has(line.componentId) && !excludedNames.includes(line.name)) {
        excludedNames.push(line.name);
      }
    }
  }
  let lopAmount = 0;
  for (const slice of monthSlices) {
    const days = daysBySlice.get(slice.compensationId);
    if (!days) continue;
    const lopDays = days.lop + days.manual;
    for (const line of payableLines(slice, excluded)) {
      if (asPayFrequency(line.payFrequency) !== "monthly") continue;
      if (skipReplaced(line)) continue;
      const rate = line.annualAmount / 12;
      const lost = line.variablePay ? 0 : lopDays;
      accumulate(slice, line, "monthly", rate, (rate * (days.covered - lost)) / period.days);
      if (line.componentType === "earning" && !typed.has(line.componentId))
        lopAmount += (rate * lost) / period.days;
    }
  }

  const paidOnce = new Set(input.paidOnceComponentIds);
  for (const slice of newestFirst) {
    if (!daysBySlice.get(slice.compensationId)?.covered) continue;
    for (const line of payableLines(slice, excluded)) {
      if (
        line.componentType !== "earning" ||
        asPayFrequency(line.payFrequency) !== "once" ||
        paidOnce.has(line.componentId)
      )
        continue;
      accumulate(slice, line, "once", line.annualAmount, line.annualAmount);
      paidOnce.add(line.componentId);
    }
  }

  const endsThisMonth = (stint: { to: string | null }) =>
    Boolean(stint.to && stint.to >= period.start && stint.to <= period.end);
  const leavingThisMonth = stints.some(endsThisMonth);
  // A stint's periodic share is settled in the month it ends, so a payout month
  // only counts stints still running into it.
  const unsettled = stints.filter((stint) => !stint.to || stint.to >= period.start);
  const sameCurrency = input.slices.filter((slice) => slice.currency === currency);
  const periodicPaid: string[] = [];
  const periodicAccrued: string[] = [];
  let otherCurrencyDays = false;
  for (const frequency of ["quarterly", "half_yearly", "yearly"] as const) {
    const payoutMonth = isPayoutMonth(frequency, input.month, input.fiscalYearStartMonth);
    if (!payoutMonth && !leavingThisMonth) continue;
    const bucket = payoutBucket(frequency, input.year, input.month, input.fiscalYearStartMonth);
    const counted = payoutMonth ? unsettled : stints.filter(endsThisMonth);
    const bucketDates = datesBetween(bucket.start, bucket.end, counted);
    if (bucketDates.length === 0) continue;
    const bucketDays = overlapDays(bucket.start, bucket.end, bucket.start, bucket.end);
    const perYear = 12 / PAY_FREQUENCY_MONTHS[frequency];
    // One version pays each day, so an older version left open never doubles up.
    const coveredDays = new Map<CompensationSlice, number>();
    for (const date of bucketDates) {
      const slice = sliceCovering(input.slices, date);
      if (!slice) continue;
      if (slice.currency !== currency) {
        otherCurrencyDays = true;
        continue;
      }
      coveredDays.set(slice, (coveredDays.get(slice) ?? 0) + 1);
    }
    for (const slice of sameCurrency) {
      const days = coveredDays.get(slice) ?? 0;
      if (days === 0) continue;
      for (const line of payableLines(slice, excluded)) {
        if (asPayFrequency(line.payFrequency) !== frequency || skipReplaced(line)) continue;
        const rate = line.annualAmount / perYear;
        accumulate(slice, line, frequency, rate, (rate * days) / bucketDays);
        const names = payoutMonth ? periodicPaid : periodicAccrued;
        if (!names.includes(line.name)) names.push(line.name);
      }
    }
  }

  const items: PayslipItemDraft[] = [...lines.values()].map((line) => ({
    section: line.section,
    source: "structure",
    label: line.label,
    componentId: line.componentId,
    sourceId: null,
    payFrequency: line.payFrequency,
    monthlyRate: roundMoney(line.monthlyRate),
    amount: roundMoney(line.amount),
    taxable: line.taxable,
    sortOrder: line.sortOrder,
  }));

  const extraDays = Math.max(0, input.extraDays ?? 0);
  const latestPaid = newestFirst.find((slice) => daysBySlice.get(slice.compensationId)?.covered);
  let extraDaysAmount = 0;
  if (extraDays > 0 && latestPaid) {
    const monthly = payableLines(latestPaid, excluded).filter(
      (line) => line.componentType === "earning" && asPayFrequency(line.payFrequency) === "monthly",
    );
    const label = `Extra days pay (${formatDays(extraDays)} day${extraDays === 1 ? "" : "s"})`;
    // One line per tax treatment, so non-taxable earnings stay non-taxable on extra days.
    for (const taxable of [true, false]) {
      const monthlyEarnings = monthly
        .filter((line) => line.taxable === taxable)
        .reduce((total, line) => total + line.annualAmount / 12, 0);
      const amount = roundMoney((monthlyEarnings / period.days) * extraDays);
      if (amount <= 0) continue;
      extraDaysAmount = roundMoney(extraDaysAmount + amount);
      items.push({
        section: "earning",
        source: "extra_days",
        label: taxable ? label : `${label}, non-taxable`,
        componentId: null,
        sourceId: null,
        payFrequency: null,
        monthlyRate: null,
        amount,
        taxable,
        sortOrder: taxable ? 8_000 : 8_001,
      });
    }
  }

  (input.payrollDeductions ?? []).forEach((deduction, index) => {
    if (skipReplaced({ ...deduction, name: deduction.label, componentType: "deduction" })) return;
    if (excluded.has(deduction.componentId)) {
      excludedNames.push(deduction.label);
      return;
    }
    let amount = 0;
    let monthlyRate = 0;
    let rateFrom = "";
    const prorate = deduction.prorate !== false;
    for (const part of deduction.byCompensationId) {
      // A full-month item follows the newest salary, even when that one has none.
      if (part.annualAmount <= 0 && prorate) continue;
      const slice = monthSlices.find((row) => row.compensationId === part.compensationId);
      const days = slice ? daysBySlice.get(slice.compensationId) : undefined;
      if (!slice || !days) continue;
      const paid = days.covered - days.lop - days.manual;
      if (paid <= 0) continue;
      const rate = part.annualAmount / 12;
      if (prorate) amount += (rate * paid) / period.days;
      if (slice.effectiveFrom >= rateFrom) {
        monthlyRate = rate;
        rateFrom = slice.effectiveFrom;
      }
    }
    // Unprorated items (PT, TDS) deduct the newest paid version's full monthly amount once.
    // Days a version carried it as its own line are already deducted, so only the rest is due.
    if (!prorate) {
      const isSame = (componentId: string | null, label: string) =>
        componentId === deduction.componentId ||
        (isEmployeePf(deduction.label) && isEmployeePf(label));
      const own = items.filter(
        (item) =>
          item.source === "structure" &&
          item.section === "deduction" &&
          item.payFrequency === "monthly" &&
          isSame(item.componentId, item.label),
      );
      const newest = monthSlices.find((slice) => slice.effectiveFrom === rateFrom);
      if (
        newest?.lines.some((l) => l.componentType === "deduction" && isSame(l.componentId, l.name))
      )
        monthlyRate =
          own.reduce((total, item) => total + (item.monthlyRate ?? 0), 0) || monthlyRate;
      amount = monthlyRate - own.reduce((total, item) => total + item.amount, 0);
    }
    amount = roundMoney(amount);
    if (amount <= 0) return;
    items.push({
      section: "deduction",
      source: "payroll",
      label: deduction.label,
      componentId: deduction.componentId,
      sourceId: deduction.componentId,
      payFrequency: "monthly",
      monthlyRate: roundMoney(monthlyRate),
      amount,
      taxable: deduction.taxable,
      sortOrder: 9_000 + index,
    });
  });

  // A typed amount is final. A deduction can have two lines, so it goes on the first.
  const typedLeft = new Map(typed);
  for (const item of items.slice()) {
    if (!item.componentId || item.section === "employer_contribution") continue;
    if (!typed.has(item.componentId)) continue;
    const amount = typedLeft.get(item.componentId);
    if (amount === undefined) items.splice(items.indexOf(item), 1);
    else item.amount = amount;
    typedLeft.delete(item.componentId);
  }

  const notes: PayslipNote[] = [];
  const excludedEmployeePfAdjustmentIds: string[] = [];
  const automaticEmployeePf = hasAutomaticEmployeePf(items);
  input.adjustments.forEach((adjustment, index) => {
    if (automaticEmployeePf && adjustment.kind === "deduction" && isEmployeePf(adjustment.label)) {
      excludedEmployeePfAdjustmentIds.push(adjustment.id);
      notes.push({
        code: "duplicate_employee_pf",
        message: `One-off ${adjustment.label} was excluded because payroll already deducted employee PF.`,
      });
      return;
    }
    items.push({
      section: adjustment.kind,
      source: "adjustment",
      label: adjustment.label,
      componentId: null,
      sourceId: adjustment.id,
      payFrequency: null,
      monthlyRate: null,
      amount: roundMoney(adjustment.amount),
      taxable: adjustment.kind === "deduction" ? false : adjustment.taxable,
      sortOrder: 10_000 + index,
    });
  });
  input.reimbursements.forEach((claim, index) => {
    const lineId = claim.lineId ?? null;
    if (lineId && excluded.has(lineId)) return;
    items.push({
      section: "reimbursement",
      source: "reimbursement",
      label: claim.label,
      componentId: lineId,
      sourceId: claim.claimId,
      payFrequency: null,
      monthlyRate: null,
      // Never more than the claim, also when the claim was lowered after the edit.
      amount: roundMoney(Math.min((lineId && typed.get(lineId)) || claim.amount, claim.amount)),
      taxable: claim.taxable,
      sortOrder: 20_000 + index,
    });
  });

  if (pt && ptApplies) {
    const gross = sumMoney(
      items.filter((item) => item.section === "earning").map((item) => item.amount),
    );
    const amount = typed.get(pt.id) ?? professionalTaxOn(pt.slabs, gross, pt.withheld);
    // One typed in for this month wins, so the person does not pay twice.
    const typedIn = items.some(
      (item) =>
        item.source === "adjustment" &&
        item.section === "deduction" &&
        isProfessionalTaxLabel(item.label),
    );
    if (amount > 0 && !typedIn)
      items.push({
        section: "deduction",
        source: "payroll",
        label: "Professional Tax",
        componentId: pt.id,
        sourceId: null,
        payFrequency: "monthly",
        monthlyRate: null,
        amount,
        taxable: false,
        sortOrder: 7890,
      });
    // An amount Finance typed in is their decision, so nothing is left to settle.
    if (pt.earlierStateUnknown && amount > 0 && !typedIn && !typed.has(pt.id))
      notes.push({
        code: "professional_tax_state_missing",
        message:
          "Professional Tax from an earlier entity is not counted toward the yearly limit. Before finalizing, choose the state in Professional Tax (India) in both entities, or add a Professional Tax deduction with the amount you reviewed.",
      });
    if (skippedPt.length > 0) {
      notes.push({
        code: "duplicate_professional_tax",
        message: `${skippedPt.join(", ")} was not deducted because Professional Tax (India) replaces it.`,
      });
    }
  }

  let tdsWorking: TdsWorking | null = null;
  if (tds && tdsApplies) {
    const { details, settings, year } = tds;
    const sum = (section: PayslipSection, taxable?: boolean) =>
      sumMoney(
        items
          .filter((item) => item.section === section && (!taxable || item.taxable))
          .map((item) => item.amount),
      );
    const thisMonth = sumMoney([sum("earning", true), sum("reimbursement", true)]);
    const later = expectedTaxable(input, year);
    const ownPay = details?.ownPay ?? 0;
    const previousPay = details?.previousPay ?? 0;
    const income = sumMoney([previousPay, tds.paidIncome, ownPay, thisMonth, later.total]);
    const yearly = yearlyTds(settings, income);
    const ownTax = details?.ownTax ?? 0;
    const previousTax = details?.previousTax ?? 0;
    const instalment = tdsInstalment({
      total: yearly.total,
      alreadyDeducted: sumMoney([tds.withheld, ownTax, previousTax]),
      months: later.months,
      room: sum("earning") - sum("deduction"),
    });
    const amount = typed.get(tds.id) ?? instalment.amount;
    if (amount > 0)
      items.push({
        section: "deduction",
        source: "payroll",
        label: "TDS (India)",
        componentId: tds.id,
        sourceId: null,
        payFrequency: "monthly",
        monthlyRate: null,
        amount,
        taxable: false,
        sortOrder: 7900,
      });
    tdsWorking = {
      ...yearly,
      year,
      cessRate: settings.cess,
      paidIncome: tds.paidIncome,
      ownPay,
      thisMonth,
      expected: later.total,
      withheld: tds.withheld,
      ownTax,
      previousCompany: details?.previousCompany ?? null,
      previousPay,
      previousTax,
      due: instalment.due,
      months: later.months,
      amount,
    };
    if (instalment.heldBack > 0 && !typed.has(tds.id)) {
      notes.push({
        code: "tds_held_back",
        message:
          later.months > 1
            ? `This month's pay is too low for the full TDS. ₹${instalment.heldBack} moves to later months.`
            : `This month's pay is too low for the full TDS. ₹${instalment.heldBack} stays undeducted for this tax year.`,
      });
    }
    if (tds.settingsYear < year) {
      notes.push({
        code: "tds_settings_old",
        message: `TDS uses the slabs saved for ${taxYearLabel(tds.settingsYear)}. Check them for ${taxYearLabel(year)}.`,
      });
    }
    // Reminders only help when a full year at this pay could be taxed.
    const fullYear = previousPay + ((thisMonth + later.total) / later.months) * 12;
    if (yearlyTds(settings, Math.max(income, fullYear)).total > 0) notes.push(...tds.notes);
    if (skippedTds.length > 0) {
      notes.push({
        code: "duplicate_tds",
        message: `${skippedTds.join(", ")} was not deducted because TDS (India) replaces it.`,
      });
    }
  }

  items.sort(
    (a, b) => SECTION_ORDER[a.section] - SECTION_ORDER[b.section] || a.sortOrder - b.sortOrder,
  );
  items.forEach((item, index) => {
    item.sortOrder = index;
  });

  const total = (section: PayslipSection) =>
    sumMoney(items.filter((item) => item.section === section).map((item) => item.amount));
  const grossEarnings = total("earning");
  const totalDeductions = total("deduction");
  const employerContributions = total("employer_contribution");
  const reimbursementTotal = total("reimbursement");
  const netPay = sumMoney([grossEarnings, reimbursementTotal, -totalDeductions]);

  stints.forEach((stint, index) => {
    if (stint.from && stint.from > period.start && stint.from <= period.end) {
      notes.push({
        code: "joined_mid_month",
        message: `${index === 0 ? "Joined" : "Rejoined"} on ${stint.from}; pay is prorated.`,
      });
    }
    if (stint.to && stint.to >= period.start && stint.to < period.end) {
      notes.push({
        code: "left_mid_month",
        message: `Last working day ${stint.to}; pay is prorated.`,
      });
    }
  });
  if (monthSlices.length > 1) {
    notes.push({
      code: "revised_mid_month",
      message: `Salary changed on ${latest.effectiveFrom}; each version is paid for the days it covers.`,
    });
  }
  if (unassignedDays > 0) {
    notes.push({
      code: "unassigned_days",
      message: `${formatDays(unassignedDays)} day(s) had no salary assigned and are unpaid.`,
    });
  }
  if (excludedNames.length > 0) {
    notes.push({
      code: "component_excluded",
      message: `Not included this month: ${excludedNames.join(", ")}.`,
    });
  }
  if (extraDaysAmount > 0) {
    notes.push({
      code: "extra_days",
      message: `${formatDays(extraDays)} extra day(s) worked are paid.`,
    });
  }
  if (unpaidLeaveDays > 0) {
    notes.push({
      code: "unpaid_leave",
      message: `${formatDays(unpaidLeaveDays)} day(s) of approved unpaid leave.`,
    });
  }
  if (manualLopDays < requestedManual) {
    notes.push({
      code: "manual_lop_capped",
      message: `Only ${formatDays(manualLopDays)} of ${formatDays(requestedManual)} extra loss-of-pay day(s) could be applied.`,
    });
  }
  if (periodicPaid.length > 0) {
    notes.push({
      code: "periodic_payout",
      message: `Includes periodic payout: ${periodicPaid.join(", ")}.`,
    });
  }
  if (periodicAccrued.length > 0) {
    notes.push({
      code: "periodic_final_share",
      message: `Includes the share earned up to the last working day of: ${periodicAccrued.join(", ")}.`,
    });
  }
  if (otherCurrencyDays) {
    notes.push({
      code: "periodic_other_currency",
      message: `Days paid in another currency are left out of periodic payouts in ${currency}.`,
    });
  }
  if (netPay < 0) {
    notes.push({
      code: "negative_net_pay",
      message: "Deductions exceed earnings. Net pay is negative and cannot be finalized.",
    });
  }

  return {
    ok: true,
    latestCompensationId: latest.compensationId,
    currency,
    daysInPeriod: period.days,
    employedDays,
    unpaidLeaveDays,
    unpaidLeaveByDay,
    manualLopDays,
    unassignedDays,
    paidDays,
    monthlyCtc: roundMoney(latest.annualCtc / 12),
    grossEarnings,
    totalDeductions,
    reimbursementTotal,
    employerContributions,
    lopAmount: roundMoney(lopAmount),
    extraDays,
    extraDaysAmount,
    netPay,
    items,
    notes,
    excludedEmployeePfAdjustmentIds,
    tds: tdsWorking,
  };
};

/** The payslip's changed lines, each with what payroll works out when that one is undone. */
export const payslipLineChanges = (
  input: PayslipCalcInput,
  saved: PayslipLineChange[],
): PayslipLineChange[] => {
  const excluded = input.excludedComponentIds ?? new Set<string>();
  const typed = input.lineAmounts ?? new Map<string, number>();
  return [...new Set([...excluded, ...typed.keys()])].flatMap((componentId) => {
    const result = calculatePayslip({
      ...input,
      excludedComponentIds: new Set([...excluded].filter((id) => id !== componentId)),
      lineAmounts: new Map([...typed].filter(([id]) => id !== componentId)),
    });
    const lines = result.ok
      ? result.items.filter(
          (item) => item.componentId === componentId && item.section !== "employer_contribution",
        )
      : [];
    const amount = excluded.has(componentId) ? null : typed.get(componentId)!;
    const before = saved.find((change) => change.componentId === componentId);
    // Rejected in Billables or paid on another payslip: nothing left here to put back.
    if (!lines[0] && before?.section === "reimbursement") return [];
    if (!lines[0]) return before ? [{ ...before, calculated: 0, amount }] : [];
    const calculated = sumMoney(lines.map((item) => item.amount));
    if (lines[0].section === "reimbursement" && amount !== null && amount >= calculated) return [];
    return [
      {
        componentId,
        section: lines[0].section as PayslipLineChange["section"],
        label: lines[0].label,
        calculated,
        amount,
        ...(amount !== null && before?.reason ? { reason: before.reason } : {}),
      },
    ];
  });
};

/** Reads a payslip's stored line changes; payslips from before they were kept have none. */
export const storedLineChanges = (value: unknown): PayslipLineChange[] =>
  Array.isArray(value) ? (value as PayslipLineChange[]) : [];

/** The changes an employee sees on their own payslip: reimbursements paid at another amount. */
export const employeeLineChanges = (changes: PayslipLineChange[]) =>
  changes.filter((change) => change.section === "reimbursement" && change.amount !== null);

/** Component id → amount typed on a payslip, for the calculation. */
export const typedAmounts = (value: unknown): Map<string, number> =>
  new Map(
    storedLineChanges(value).flatMap((change) =>
      change.amount === null ? [] : [[change.componentId, change.amount] as const],
    ),
  );
