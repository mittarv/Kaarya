import { formatFinanceMoney, roundFinanceAmount } from "./finance-money";
import { isReferenceOnlyBase, type PreviewLineInput } from "./salary-structure-preview";
import { formatDmy } from "./dates";
import type { TdsYear } from "./salary-tds";

export type ComponentType = "earning" | "deduction" | "employer_contribution";
export type CalcMethod =
  | "fixed"
  | "percent_of_ctc"
  | "percent_of_component"
  | "remaining_of_ctc"
  | "remaining_of_gross"
  | "custom_formula";
export type ComponentAppliesIn = "structure" | "payroll";
export type PayFrequency = "monthly" | "quarterly" | "half_yearly" | "yearly" | "once";

export type ProfessionalTaxSlab = { upTo: number | null; amount: number };

export const professionalTaxOn = (slabs: ProfessionalTaxSlab[], monthlyGross: number) =>
  slabs.find((slab) => slab.upTo === null || monthlyGross <= slab.upTo)?.amount ?? 0;

export type SalaryComponent = {
  isSalaryTds?: boolean;
  /** Built-in TDS row only: this tax year and the next. */
  tdsYears?: TdsYear[];
  /** Built-in Professional Tax row only. */
  professionalTaxSlabs?: ProfessionalTaxSlab[];
  professionalTaxState?: string | null;
  id: string;
  name: string;
  code: string | null;
  componentType: ComponentType;
  calculationMethod: CalcMethod;
  defaultPercent: string | null;
  defaultAmount: string | null;
  defaultFormula?: string | null;
  appliesIn?: ComponentAppliesIn;
  /** False: optional, only for employees whose salary includes it. */
  appliesToAll?: boolean;
  /** Earnings only: loss of pay is not taken from it. */
  variablePay?: boolean;
  /** Payroll-only items: false deducts the full month (PT, TDS). */
  prorate?: boolean;
  referenceComponentId?: string | null;
  taxable: boolean;
  payFrequency: PayFrequency;
  status: string;
  sortOrder: number;
  description: string | null;
};

/** What still uses a component, returned when it cannot be deleted yet. */
export type ComponentUsage = {
  templates: Array<{ id: string; name: string }>;
  employees: Array<{ membershipId: string; compensationId: string; name: string }>;
  formulas: Array<{ kind: "template" | "component"; id: string; name: string }>;
  runs: Array<{ id: string; periodYear: number; periodMonth: number }>;
};

export type TemplateLine = {
  id?: string;
  componentId: string;
  calculationMethod: CalcMethod;
  percent: string | null;
  amount: string | null;
  formula?: string | null;
  referenceComponentId: string | null;
  sortOrder: number;
  component?: {
    id: string;
    name: string;
    code?: string | null;
    componentType: string;
    status: string;
    payFrequency?: string;
    appliesIn?: string;
  };
};

export type SalaryTemplate = {
  id: string;
  name: string;
  documentTitle: string | null;
  description: string | null;
  status: string;
  currency: string;
  version: number;
  lineCount: number;
  lines?: TemplateLine[];
};

export type CompensationLine = {
  componentId?: string;
  componentName: string;
  componentType: string;
  calculationMethod?: CalcMethod | string;
  percent?: string | number | null;
  referenceComponentId?: string | null;
  annualAmount: string | number;
  taxable: boolean;
  payFrequency?: string;
};

export type Compensation = {
  id: string;
  membershipId: string;
  templateId: string;
  templateName: string;
  templateVersion?: number | null;
  annualCtc: string;
  currency: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  status: string;
  changeReason: string | null;
  /** Optional payroll-only deductions switched on for this person. */
  optionalPayrollIds?: string[];
  employee?: { name: string | null; email: string | null; employeeNumber: string | null };
  lines?: CompensationLine[];
};

export type EmployeeOption = {
  membershipId: string;
  firstName: string | null;
  lastName: string | null;
  name: string;
  email: string;
  avatarUrl: string | null;
  employeeNumber: string | null;
  department: string | null;
};

export const formatCtcEmployeeDetails = (
  department: string | null | undefined,
  employeeNumber: string | null | undefined,
) => [department, employeeNumber ? `#${employeeNumber}` : null].filter(Boolean).join(" · ");

/** How the fixed-amount input is entered in the template builder. Stored amounts stay annual. */
export type AmountBasis = "year" | "month";

export type FormTemplateLine = {
  componentId: string;
  calculationMethod: CalcMethod;
  percent: string;
  amount: string;
  /** year = amount is yearly; month = amount is monthly (×12 for CTC). Default year. */
  amountBasis?: AmountBasis;
  formula: string;
  referenceComponentId: string;
  componentName?: string;
  componentType?: ComponentType;
  componentStatus?: string;
  payFrequency?: PayFrequency;
  code?: string | null;
};

/** Display order: what makes up CTC first, then what is taken out of pay. */
export const COMPONENT_TYPE_ORDER: ComponentType[] = [
  "earning",
  "employer_contribution",
  "deduction",
];

export const COMPONENT_TYPE_INFO: Record<
  ComponentType,
  { label: string; plural: string; hint: string; examples: string }
> = {
  earning: {
    label: "Earning",
    plural: "Earnings",
    hint: "Paid to the employee. Counts towards CTC.",
    examples: "Basic, HRA, Special allowance",
  },
  employer_contribution: {
    label: "Employer contribution",
    plural: "Employer contributions",
    hint: "Paid by the company on the employee's behalf. Counts towards CTC but is not paid out.",
    examples: "Employer PF, Gratuity, Health insurance",
  },
  deduction: {
    label: "Deduction",
    plural: "Deductions",
    hint: "Taken out of the employee's pay. Does not change CTC. Use payroll-only for PT/TDS.",
    examples: "Employee PF",
  },
};

const titleCase = (value: string) =>
  value
    .split(/[_\s]+/)
    .filter(Boolean)
    .map((word) => word[0]!.toUpperCase() + word.slice(1))
    .join(" ");

/** Type details for display; types the UI does not know yet get a readable name. */
export const componentTypeInfo = (type: string) =>
  COMPONENT_TYPE_INFO[type as ComponentType] ?? {
    label: titleCase(type),
    plural: titleCase(type),
    hint: "",
    examples: "",
  };

export const METHOD_INFO: Record<CalcMethod, { label: string; hint: string }> = {
  percent_of_ctc: {
    label: "Percentage of CTC",
    hint: "e.g. Basic is 50% of CTC",
  },
  percent_of_component: {
    label: "Percentage of another component",
    hint: "e.g. HRA is 40% of Basic",
  },
  fixed: {
    label: "Fixed amount",
    hint: "Enter a fixed amount per year or per month",
  },
  remaining_of_ctc: {
    label: "Balance of CTC",
    hint: "Fills whatever is left of CTC after other CTC lines",
  },
  remaining_of_gross: {
    label: "Balance of monthly gross",
    hint: "Special allowance: fills gross (CTC − employer contributions) after other earnings",
  },
  custom_formula: {
    label: "Custom formula",
    hint: "e.g. min(BASIC * 0.12, 36000) for PF, or BASIC * 15 / 26 for gratuity",
  },
};

export const FORMULA_PRESETS = [
  {
    id: "pf_12_cap_1800",
    label: "PF: 12% of Basic, max ₹1,800/month",
    formula: "min(BASIC * 0.12, 21600)",
    hint: "Yearly = min(12% of Basic, ₹21,600), the ₹15,000 wage ceiling. Rename BASIC to your Basic code/name.",
  },
  {
    id: "gratuity_15_26",
    label: "Gratuity: Basic × 15/26 a year",
    formula: "BASIC * 15 / 26 / 12",
    hint: "Yearly provision ≈ 4.81% of Basic (15 days' Basic for each year of service).",
  },
] as const;

export const PAY_FREQUENCY_INFO: Record<
  PayFrequency,
  { label: string; per: string; perYear: number }
> = {
  monthly: { label: "Every month", per: "a month", perYear: 12 },
  quarterly: { label: "Every quarter", per: "a quarter", perYear: 4 },
  half_yearly: { label: "Every 6 months", per: "every 6 months", perYear: 2 },
  yearly: { label: "Once a year", per: "a year", perYear: 1 },
  once: { label: "Only once", per: "once", perYear: 1 },
};

export const PAY_FREQUENCY_ORDER: PayFrequency[] = [
  "monthly",
  "quarterly",
  "half_yearly",
  "yearly",
  "once",
];

export const asPayFrequency = (value: string | null | undefined): PayFrequency =>
  value === "quarterly" || value === "half_yearly" || value === "yearly" || value === "once"
    ? value
    : "monthly";

export const METHOD_ORDER: CalcMethod[] = [
  "percent_of_ctc",
  "percent_of_component",
  "fixed",
  "remaining_of_gross",
  "remaining_of_ctc",
  "custom_formula",
];

export const asComponentType = (value: string | undefined): ComponentType | undefined =>
  value === "earning" || value === "deduction" || value === "employer_contribution"
    ? value
    : undefined;

const localeFor = (currency: string) => (currency.toUpperCase() === "INR" ? "en-IN" : undefined);

const toNumber = (value: string | number | null | undefined): number | null => {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};

/**
 * Currency amount for display. Values the API masked (non-numeric strings) are
 * shown as they came.
 */
export const formatAmount = formatFinanceMoney;

/** What one payout comes to, e.g. "₹20,000 a month" or "₹1,00,000 a year". */
export const formatPayout = (
  annual: string | number | null | undefined,
  frequency: string | null | undefined,
  currency: string,
) => {
  const n = toNumber(annual);
  if (n === null) return annual === null || annual === undefined ? "—" : String(annual);
  const info = PAY_FREQUENCY_INFO[asPayFrequency(frequency)];
  return `${formatAmount(n / info.perYear, currency)} ${info.per}`;
};

export const formatMonthly = (annual: string | number | null | undefined, currency: string) => {
  const n = toNumber(annual);
  if (n === null) return annual === null || annual === undefined ? "—" : String(annual);
  return formatAmount(n / 12, currency);
};

/** Plain number with local digit grouping (8,00,000 for INR). */
export const formatPlainNumber = (value: number, currency: string) =>
  value.toLocaleString(localeFor(currency), { maximumFractionDigits: 2 });

export const currencySymbol = (currency: string) => {
  try {
    return (
      new Intl.NumberFormat(localeFor(currency), {
        style: "currency",
        currency: currency.toUpperCase() || "INR",
        currencyDisplay: "narrowSymbol",
      })
        .formatToParts(0)
        .find((part) => part.type === "currency")?.value ?? currency
    );
  } catch {
    return currency;
  }
};

/** Express the rounded amount with whole groups, e.g. "1 lakh 25 thousand". */
export const amountInWords = (value: number, currency: string): string => {
  let remainder = roundFinanceAmount(value);
  if (!Number.isFinite(remainder) || remainder < 1000) return "";
  const groups =
    currency.toUpperCase() === "INR"
      ? ([
          [10_000_000, "crore"],
          [100_000, "lakh"],
          [1_000, "thousand"],
        ] as const)
      : ([
          [1_000_000, "million"],
          [1_000, "thousand"],
        ] as const);
  const words: string[] = [];
  for (const [unit, label] of groups) {
    const count = Math.floor(remainder / unit);
    if (!count) continue;
    words.push(`${count} ${label}`);
    remainder %= unit;
  }
  if (remainder) words.push(String(remainder));
  return words.join(" ");
};

/** Quick sample CTC values offered as one-click chips. */
export const sampleCtcSuggestions = (currency: string): number[] =>
  currency.toUpperCase() === "INR"
    ? [300_000, 600_000, 1_200_000, 2_400_000]
    : [30_000, 60_000, 120_000, 240_000];

export const describeRule = (
  line: {
    calculationMethod: CalcMethod;
    percent?: string | null;
    amount?: string | null;
    amountBasis?: AmountBasis;
    formula?: string | null;
    referenceComponentId?: string | null;
  },
  currency: string,
  nameOf: (componentId: string) => string | undefined,
): string => {
  switch (line.calculationMethod) {
    case "percent_of_ctc":
      return line.percent ? `${line.percent}% of CTC` : "A percentage of CTC";
    case "percent_of_component": {
      const base = line.referenceComponentId ? nameOf(line.referenceComponentId) : undefined;
      if (!line.percent)
        return base ? `A percentage of ${base}` : "A percentage of another component";
      return `${line.percent}% of ${base ?? "another component"}`;
    }
    case "fixed": {
      if (!line.amount) return "A fixed amount";
      const basis = "amountBasis" in line && line.amountBasis === "month" ? "month" : "year";
      const n = Number(line.amount);
      if (!Number.isFinite(n)) return "A fixed amount";
      // `amount` on the form is what the user typed for the chosen basis.
      return `${formatAmount(n, currency)} a ${basis === "month" ? "month" : "year"}`;
    }
    case "remaining_of_ctc":
      return "Balance of CTC";
    case "remaining_of_gross":
      return "Balance of monthly gross";
    case "custom_formula":
      return line.formula?.trim() ? `Formula: ${line.formula.trim()}` : "Custom formula";
    default:
      return line.calculationMethod;
  }
};

export const formatDisplayDate = (iso: string | null | undefined) => formatDmy(iso);

const pad = (n: number) => String(n).padStart(2, "0");

export const localIsoDate = (date: Date) =>
  `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

/** Revising starts on the current CTC's own date, so saving corrects it. */
export const ctcStartDate = (
  compensations: Array<Pick<Compensation, "membershipId" | "status" | "effectiveFrom">>,
  membershipId: string,
  today: string,
) =>
  compensations.find((row) => row.membershipId === membershipId && row.status === "current")
    ?.effectiveFrom ?? today;

/** Components on the salary being reassigned, or on the person's current one. */
export const optionalIdsOf = <
  T extends {
    membershipId: string;
    status: string;
    lines?: Array<{ componentId?: string | null }>;
    optionalPayrollIds?: string[];
  },
>(
  compensations: T[],
  membershipId: string,
  reassignment?: T,
) => {
  const salary =
    reassignment ??
    compensations.find((row) => row.membershipId === membershipId && row.status === "current");
  return [
    ...(salary?.lines ?? []).flatMap((line) => (line.componentId ? [line.componentId] : [])),
    ...(salary?.optionalPayrollIds ?? []),
  ];
};

export const firstOfNextMonthIso = (from: Date = new Date()) =>
  localIsoDate(new Date(from.getFullYear(), from.getMonth() + 1, 1));

export const mapTemplateLinesToForm = (lines: TemplateLine[] | undefined): FormTemplateLine[] =>
  (lines ?? []).map((line) => ({
    componentId: line.componentId,
    calculationMethod: line.calculationMethod,
    percent: line.percent ?? "",
    // Stored amounts are always annual; the builder defaults to per-year entry.
    amount: line.amount ?? "",
    amountBasis: "year" as const,
    formula: line.formula ?? "",
    referenceComponentId: line.referenceComponentId ?? "",
    componentName: line.component?.name,
    componentType: asComponentType(line.component?.componentType),
    componentStatus: line.component?.status,
    payFrequency: asPayFrequency(line.component?.payFrequency),
    code: line.component?.code ?? null,
  }));

export const linesToPreviewInputs = (
  lines: FormTemplateLine[],
  catalog: SalaryComponent[],
): PreviewLineInput[] => {
  const byId = new Map(catalog.map((c) => [c.id, c]));
  return lines
    .filter((line) => line.componentId)
    .map((line, index) => {
      const component = byId.get(line.componentId);
      const componentType = component?.componentType ?? line.componentType ?? "earning";
      const status = component?.status ?? line.componentStatus;
      const baseName = component?.name ?? line.componentName ?? "Component";
      return {
        componentId: line.componentId,
        componentName: status === "inactive" ? `${baseName} (inactive)` : baseName,
        componentType,
        calculationMethod: line.calculationMethod,
        percent: line.percent ? Number(line.percent) : null,
        amount: (() => {
          if (!line.amount) return null;
          const n = Number(line.amount);
          if (!Number.isFinite(n)) return null;
          // Builder may enter monthly; CTC math always uses annual.
          return line.calculationMethod === "fixed" && line.amountBasis === "month" ? n * 12 : n;
        })(),
        formula: line.formula || null,
        code: component?.code ?? line.code ?? null,
        referenceComponentId: line.referenceComponentId || null,
        payFrequency: component?.payFrequency ?? line.payFrequency ?? "monthly",
        sortOrder: index,
      };
    });
};

export type PeriodicPayout = {
  componentName: string;
  componentType: string;
  annualAmount: number;
  payFrequency: PayFrequency;
};

export type BreakupTotals = {
  earnings: number;
  employer: number;
  deductions: number;
  ctc: number;
  takeHome: number;
  /** Paid every month: the yearly amounts of monthly components divided by 12. */
  monthly: {
    earnings: number;
    employer: number;
    deductions: number;
    ctc: number;
    takeHome: number;
  };
  /** Components paid less often than monthly, such as a yearly bonus. */
  periodic: PeriodicPayout[];
};

export const breakupTotals = (
  lines: Array<{
    componentId?: string;
    componentType: string;
    annualAmount: string | number;
    componentName?: string;
    calculationMethod?: string | null;
    percent?: string | number | null;
    referenceComponentId?: string | null;
    payFrequency?: string | null;
  }>,
): BreakupTotals | null => {
  const annualCents = { earnings: 0, employer: 0, deductions: 0 };
  const monthlyComponentCents = { earnings: 0, employer: 0, deductions: 0 };
  const periodic: PeriodicPayout[] = [];
  const withIds = lines.filter((line) => Boolean(line.componentId));
  const skipIds = new Set(
    withIds
      .filter((line) =>
        isReferenceOnlyBase(
          {
            componentId: line.componentId!,
            componentType: line.componentType as PreviewLineInput["componentType"],
            componentName: line.componentName ?? "",
          },
          withIds.map((other) => ({
            componentId: other.componentId!,
            componentType: other.componentType as PreviewLineInput["componentType"],
            componentName: other.componentName ?? "",
            calculationMethod: (other.calculationMethod ??
              "fixed") as PreviewLineInput["calculationMethod"],
            referenceComponentId: other.referenceComponentId ?? null,
            percent:
              other.percent === null || other.percent === undefined ? null : Number(other.percent),
          })),
        ),
      )
      .map((line) => line.componentId!),
  );
  for (const line of lines) {
    if (line.componentId && skipIds.has(line.componentId)) continue;
    const amount = toNumber(line.annualAmount);
    if (amount === null) return null;
    const frequency = asPayFrequency(line.payFrequency);
    const key =
      line.componentType === "earning"
        ? "earnings"
        : line.componentType === "employer_contribution"
          ? "employer"
          : "deductions";
    const amountCents = Math.round(amount * 100);
    annualCents[key] += amountCents;
    if (frequency === "monthly") monthlyComponentCents[key] += amountCents;
    else if (amount > 0) {
      periodic.push({
        componentName: line.componentName ?? "Component",
        componentType: line.componentType,
        annualAmount: amount,
        payFrequency: frequency,
      });
    }
  }
  return {
    earnings: annualCents.earnings / 100,
    employer: annualCents.employer / 100,
    deductions: annualCents.deductions / 100,
    ctc: (annualCents.earnings + annualCents.employer) / 100,
    takeHome: (annualCents.earnings - annualCents.deductions) / 100,
    monthly: {
      earnings: monthlyComponentCents.earnings / 1200,
      employer: monthlyComponentCents.employer / 1200,
      deductions: monthlyComponentCents.deductions / 1200,
      ctc: (monthlyComponentCents.earnings + monthlyComponentCents.employer) / 1200,
      takeHome: (monthlyComponentCents.earnings - monthlyComponentCents.deductions) / 1200,
    },
    periodic,
  };
};
