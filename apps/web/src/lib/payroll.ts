import type { TdsWorking } from "./salary-tds";
import { getToken } from "./api";
import {
  formatFinanceMoney as formatMoney,
  formatFinanceMoneyExact as formatPayslipMoney,
} from "./finance-money";
import { readRequestOrganizationId } from "./org-routes";

export type PayslipStatus = "draft" | "finalized" | "published" | "skipped";
export type PayslipAction = "finalize" | "reopen" | "skip" | "restore" | "publish";
export type RunStage = "empty" | "in_progress" | "ready_to_publish" | "published";

export type PayslipEmployee = {
  name: string;
  email: string | null;
  employeeNumber: string | null;
  department: string | null;
  designation: string | null;
  employmentType: string | null;
  workLocation: string | null;
  joinedOn: string | null;
  lastWorkingDay: string | null;
};

export type PayslipNote = { code: string; message: string };

/** A payslip PDF from a previous payroll system. It has no amounts, only the file. */
export type UploadedPayslip = {
  id: string;
  /** Set when an entity the person moved here from uploaded it. */
  fromEntity?: string | null;
  fileName: string;
  publishedAt: string;
  period: { year: number; month: number; label: string };
};

export type PayslipSummary = {
  /** The earlier entity that issued this. Such records are read only. */
  fromEntity?: string | null;
  id: string;
  runId: string;
  membershipId: string;
  status: PayslipStatus;
  currency: string;
  employee: PayslipEmployee;
  documentKind: "payslip" | "payment_advice";
  /** The employee's last working day falls in this payroll month. */
  finalSettlement?: boolean;
  daysInPeriod: number;
  employedDays: number;
  unpaidLeaveDays: number;
  manualLopDays: number;
  /** Extra days worked this month, paid at the day rate. */
  extraDays: number;
  /** Optional components switched off for this month. */
  excludedComponentIds?: string[];
  unassignedDays: number;
  paidDays: number;
  monthlyCtc: number;
  grossEarnings: number;
  totalDeductions: number;
  reimbursementTotal: number;
  employerContributions: number;
  lopAmount: number;
  netPay: number;
  notes: PayslipNote[];
  skipReason: string | null;
  calculatedAt: string | null;
  finalizedAt: string | null;
  publishedAt: string | null;
};

export type PayslipItem = {
  id: string;
  section: "earning" | "deduction" | "employer_contribution" | "reimbursement";
  source: "structure" | "adjustment" | "reimbursement" | "payroll" | "extra_days";
  label: string;
  componentId: string | null;
  sourceId: string | null;
  payFrequency: string | null;
  monthlyRate: number | null;
  amount: number;
  taxable: boolean;
};

export type PayslipLineChange = {
  componentId: string;
  section: "earning" | "deduction" | "reimbursement";
  label: string;
  /** What payroll works out without the change. */
  calculated: number;
  /** Null when the line is left out this month. */
  amount: number | null;
  /** Why a reimbursement pays less than its claim. */
  reason?: string;
};

/** An unsaved change to one payslip line. */
export type LineDraft = { excluded: boolean } | { amount: string; reason?: string };

/** A line's own amount, or why it cannot be saved. */
export const parseLineAmount = (text: string): number | null => {
  const value = text.trim();
  return /^\d{1,9}(\.\d{1,2})?$/.test(value) && Number(value) > 0 && Number(value) <= 100_000_000
    ? Number(value)
    : null;
};

/** Which box stops a reimbursement's new amount from being saved. */
export const reimbursementDraftProblem = (
  draft: { amount: string; reason?: string },
  claimed: number,
): "amount" | "reason" | null => {
  const amount = parseLineAmount(draft.amount);
  if (amount === null || amount > claimed) return "amount";
  return amount < claimed && !draft.reason?.trim() ? "reason" : null;
};

/** A payslip section's lines, with the ones left out this month listed after them. */
export const withLeftOutLines = (
  items: PayslipItem[],
  section: PayslipItem["section"],
  changes: PayslipLineChange[] = [],
): Array<PayslipItem & { leftOut?: boolean }> => [
  ...items.filter((item) => item.section === section),
  ...changes
    .filter((change) => change.section === section && change.amount === null)
    .map((change) => ({
      id: `left-out-${change.componentId}`,
      section: change.section,
      source:
        change.section === "reimbursement" ? ("reimbursement" as const) : ("structure" as const),
      label: change.label,
      componentId: change.componentId,
      sourceId: null,
      payFrequency: null,
      monthlyRate: null,
      amount: change.calculated,
      taxable: false,
      leftOut: true,
    })),
];

/** The id a change to this line is saved under. Null when payroll cannot change the line here. */
export const changeableLineId = (item: PayslipItem) =>
  item.source !== "adjustment" && item.section !== "employer_contribution"
    ? item.componentId
    : null;

/** What to know before changing a deduction the law sets. */
export const lawfulDeductionHint = (label: string) =>
  /\btds\b|tax deducted at source/i.test(label)
    ? "TDS is worked out for the whole year. Later months, up to March, make up the difference."
    : /profession(al)?\s*tax|\bpt\b|provident|\bpf\b|\besic?\b/i.test(label)
      ? "This deduction is set by law. Check with your accountant before changing it."
      : null;

export type PayslipAdjustment = {
  id: string;
  kind: "earning" | "deduction" | "reimbursement";
  label: string;
  amount: number;
  taxable: boolean;
  note: string | null;
  /** YYYY-MM of the finalized month this corrects, for arrears added automatically. */
  arrearsFor: string | null;
  /** Set when the line repeats over several payslips. */
  repeat?: PayslipRepeat | null;
  createdAt: string | null;
  employeePf?: boolean;
};

export type PayslipRepeat = { instalment: number; instalments: number; totalMonths: number };

/** "2 of 6", or "3–6 of 6" when a leaver's remaining instalments are taken together. */
export const repeatLabel = ({ instalment, instalments, totalMonths }: PayslipRepeat) => {
  const last = instalment + instalments - 1;
  return `${last > instalment ? `${instalment}–${last}` : instalment} of ${totalMonths}`;
};

/** What one month takes; at exit a repeating line shows every remaining month together. */
export const monthlyAmount = ({ amount, repeat }: Pick<PayslipAdjustment, "amount" | "repeat">) =>
  repeat ? Math.round((amount / repeat.instalments) * 100) / 100 : amount;

/** How a repeating line reads once an unsaved edit is applied. */
export const editedRepeat = (
  repeat: PayslipRepeat,
  edit: { kind: PayslipAdjustment["kind"]; amount: number; months?: number },
  finalSettlement: boolean,
) => {
  const totalMonths = edit.months ?? repeat.totalMonths;
  const instalments =
    finalSettlement && edit.kind === "deduction" ? totalMonths - repeat.instalment + 1 : 1;
  return {
    amount: Math.round(edit.amount * instalments * 100) / 100,
    repeat: { instalment: repeat.instalment, instalments, totalMonths },
  };
};

/** A saved item with its unsaved edit applied, as Adjust payslip shows it. */
export const withStagedEdit = <T extends Pick<PayslipAdjustment, "kind" | "amount" | "repeat">>(
  saved: T,
  edit: (Pick<PayslipAdjustment, "kind" | "label" | "amount"> & { months?: number }) | undefined,
  finalSettlement: boolean,
): T =>
  edit
    ? {
        ...saved,
        ...edit,
        ...(saved.repeat ? editedRepeat(saved.repeat, edit, finalSettlement) : {}),
      }
    : saved;

/** Someone on the run whose months of service reach an alert month during it. */
export type RunAnniversary = { membershipId: string; name: string; months: number; on: string };

export const anniversaryLine = ({ name, months, on }: RunAnniversary) =>
  `${name} · ${months} months on ${new Date(`${on}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" })}`;

export const MAX_ALERT_MONTHS = 600;

/** "12, 24" → [12, 24]; null when any part is not a whole month from 1 to 600. */
export const parseAlertMonths = (text: string): number[] | null => {
  const parts = text
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  const months = parts.map(Number);
  if (months.some((value) => !Number.isInteger(value) || value < 1 || value > MAX_ALERT_MONTHS))
    return null;
  return [...new Set(months)].sort((a, b) => a - b);
};

export type PayslipDetail = PayslipSummary & {
  tds?: TdsWorking | null;
  documentTitle: string;
  period: { year: number; month: number; label: string; start: string; end: string };
  items: PayslipItem[];
  adjustments: PayslipAdjustment[];
  automaticEmployeePf?: boolean;
  /** Lines changed or left out on this payslip only. Empty in the employee's own view. */
  lineChanges?: PayslipLineChange[];
  identity: {
    taxIdentifier: string | null;
    uan: string | null;
    pfNumber: string | null;
    esicNumber: string | null;
    bankCode: string | null;
    bankName: string | null;
    bankAccount: string | null;
  };
  company: { entityName: string; name: string; addressLines: string[]; taxId: string | null };
  authorizedBy: { name: string; designation: string | null } | null;
  netPayInWords: string;
};

export type RunCounts = Record<PayslipStatus, number>;

export type RunCurrencyTotals = {
  currency: string;
  grossEarnings: number;
  totalDeductions: number;
  reimbursementTotal: number;
  employerContributions: number;
  netPay: number;
};

export type RunTotals = {
  /** Everyone on the payroll except skipped payslips. */
  employees: number;
  /** Published payslips only. */
  paid: number;
  byCurrency: RunCurrencyTotals[];
};

export type RunMoneyKey = Exclude<keyof RunCurrencyTotals, "currency">;

/** One formatted amount per currency, so different currencies are never added up. */
export const totalsByCurrency = (
  totals: RunTotals,
  key: RunMoneyKey,
  fallbackCurrency: string,
): string[] =>
  totals.byCurrency.length === 0
    ? [formatPayslipMoney(0, fallbackCurrency)]
    : totals.byCurrency.map((row) => formatPayslipMoney(row[key], row.currency));

export type ExcludedMember = {
  membershipId: string;
  name: string;
  employeeNumber: string | null;
  reason: string;
};

export type PayrollRun = {
  id: string;
  year: number;
  month: number;
  label: string;
  periodStart: string;
  periodEnd: string;
  currency: string;
  stage: RunStage;
  counts: RunCounts;
  totals: RunTotals;
  excluded: ExcludedMember[];
  calculatedAt: string | null;
  createdAt: string | null;
  /** Leave and attendance are locked for at least part of the month. */
  periodLocked: boolean;
};

export type PeriodLock = {
  id: string;
  periodName: string;
  startDate: string;
  endDate: string;
  /** Its dates are exactly this payroll month. */
  coversMonth: boolean;
};

export type PayrollRunDetail = PayrollRun & {
  anniversaries: RunAnniversary[];
  periodLock: PeriodLock | null;
  /** Settled and locked on publish; read-only until the period is unlocked. */
  closed: boolean;
  closedMessage: string | null;
  /** They have a salary for this month but no payslip on this payroll. */
  missingPeople: Array<{ membershipId: string; name: string }>;
  payslips: PayslipSummary[];
};

/** A payroll someone has a salary for but no payslip on. */
export type MissingMonth = {
  /** YYYY-MM */
  month: string;
  label: string;
  /** Adding them reopens this payroll. */
  closed: boolean;
};

export const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

/** YYYY-MM keys, oldest first, as "April to June, September and November 2026". */
export const describeMonths = (keys: string[]) => {
  const index = (key: string) => Number(key.slice(0, 4)) * 12 + Number(key.slice(5, 7)) - 1;
  const runs: Array<{ first: number; last: number }> = [];
  for (const value of keys.map(index)) {
    const run = runs.at(-1);
    if (run && value === run.last + 1) run.last = value;
    else runs.push({ first: value, last: value });
  }
  // Two months read better as "April and May" than as "April to May".
  const parts = runs.flatMap(({ first, last }) =>
    last === first + 1 ? [[first], [last]] : first === last ? [[first]] : [[first, last]],
  );
  const flat = parts.flat();
  let position = 0;
  const words = parts.map((part) =>
    part
      .map((value) => {
        const next = flat[(position += 1)];
        const year = Math.floor(value / 12);
        const name = MONTH_NAMES[value % 12]!;
        return next !== undefined && Math.floor(next / 12) === year ? name : `${name} ${year}`;
      })
      .join(" to "),
  );
  return [words.slice(0, -1).join(", "), words.at(-1)].filter(Boolean).join(" and ");
};

/** What to tell someone who saved a salary that reaches back over existing payrolls. */
export const missingMonthsText = (name: string, months: MissingMonth[]) => {
  const closed = months.filter((row) => row.closed).map((row) => row.month);
  const one = closed.length === 1;
  return {
    title: `${name} has no payslip for ${describeMonths(months.map((row) => row.month))}.`,
    reopens: closed.length
      ? `${describeMonths(closed)} ${one ? "is" : "are"} closed. Adding them reopens ${one ? "that payroll" : "those payrolls"} for their payslip only; attendance and leave stay locked.`
      : null,
  };
};

/** Earlier payrolls still in draft: finalizing those first lets each month's tax count them. */
export const earlierDraftMonths = (
  runs: Array<{ year: number; month: number; counts: Pick<RunCounts, "draft"> }>,
  run: { year: number; month: number },
) =>
  runs
    .filter((row) => row.counts.draft > 0 && row.year * 12 + row.month < run.year * 12 + run.month)
    .map((row) => `${row.year}-${String(row.month).padStart(2, "0")}`)
    .sort();

export const STATUS_LABEL: Record<PayslipStatus, string> = {
  draft: "Draft",
  finalized: "Finalized",
  published: "Published",
  skipped: "Skipped",
};

export const STAGE_LABEL: Record<RunStage, string> = {
  empty: "No payslips",
  in_progress: "In review",
  ready_to_publish: "Ready to publish",
  published: "Published",
};

/** Mirrors the API: which statuses each bulk action accepts. */
export const ACTION_FROM: Record<PayslipAction, PayslipStatus[]> = {
  finalize: ["draft"],
  reopen: ["finalized"],
  skip: ["draft", "finalized"],
  restore: ["skipped"],
  publish: ["finalized"],
};

export const ACTION_LABEL: Record<PayslipAction, string> = {
  finalize: "Finalize",
  reopen: "Reopen",
  skip: "Skip",
  restore: "Restore",
  publish: "Publish",
};

/** Actions every selected payslip can take; mixed selections only offer shared ones. */
export const actionsForSelection = (statuses: PayslipStatus[]): PayslipAction[] => {
  if (statuses.length === 0) return [];
  return (Object.keys(ACTION_FROM) as PayslipAction[]).filter((action) =>
    statuses.every((status) => ACTION_FROM[action].includes(status)),
  );
};

/** The main button of a payroll month: finalize, then publish, then lock. */
export const runNextStep = ({
  counts,
  staleDrafts,
  periodLocked,
  monthEnded,
}: {
  counts: RunCounts;
  /** Drafts whose pay is out of date; recalculating comes first. */
  staleDrafts: number;
  periodLocked: boolean;
  monthEnded: boolean;
}): "finalize" | "publish" | "lock" | null => {
  if (counts.draft > 0) return staleDrafts > 0 ? null : "finalize";
  if (counts.finalized > 0) return "publish";
  return monthEnded && !periodLocked && counts.published + counts.skipped > 0 ? "lock" : null;
};

/** A draft whose pay would change if it were recalculated now. */
export type StaleDraft = { payslipId: string; name: string; reasons: string[] };

export const staleAmong = (stale: StaleDraft[], ids: string[]) =>
  stale.filter((row) => ids.includes(row.payslipId));

export const staleTitle = (count: number) =>
  count === 1 ? "1 draft is out of date" : `${count} drafts are out of date`;

/** A month can be locked once its last day has passed; `today` is the entity's date. */
export const monthHasEnded = (year: number, month: number, today: string) =>
  Boolean(today) && `${year}-${String(month).padStart(2, "0")}` < today.slice(0, 7);

/** Months that can still get a payroll: up to the current month, newest first. */
export const openPayrollMonths = (
  today: string,
  taken: Array<{ year: number; month: number }>,
  count = 12,
) => {
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  const used = new Set(taken.map((row) => `${row.year}-${row.month}`));
  const out: Array<{ year: number; month: number; label: string }> = [];
  for (let offset = 0; offset < count; offset += 1) {
    const index = year * 12 + (month - 1) - offset;
    const y = Math.floor(index / 12);
    const m = (index % 12) + 1;
    if (!used.has(`${y}-${m}`))
      out.push({ year: y, month: m, label: `${MONTH_NAMES[m - 1]} ${y}` });
  }
  return out;
};

const monthSortValue = (year: number, month: number) => year * 12 + month;

const parseYearMonth = (value: string | null | undefined): number | null => {
  const trimmed = value?.trim() ?? "";
  const match = /^(\d{4})-(\d{1,2})$/.exec(trimmed);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) {
    return null;
  }
  return monthSortValue(year, month);
};

/**
 * Filters payslips inclusively by `YYYY-MM` bounds. Returns all rows when both
 * bounds are blank, and an empty list with `invalidRange: true` when `from > to`.
 */
export const filterPayslipsByMonthRange = <T extends { period: { year: number; month: number } }>(
  payslips: ReadonlyArray<T>,
  fromMonth: string | null | undefined,
  toMonth: string | null | undefined,
): { items: T[]; invalidRange: boolean } => {
  const fromVal = parseYearMonth(fromMonth);
  const toVal = parseYearMonth(toMonth);
  if (fromVal !== null && toVal !== null && fromVal > toVal) {
    return { items: [], invalidRange: true };
  }
  const items = payslips.filter((row) => {
    const value = monthSortValue(row.period.year, row.period.month);
    if (fromVal !== null && value < fromVal) return false;
    if (toVal !== null && value > toVal) return false;
    return true;
  });
  return { items, invalidRange: false };
};

/** Returns true once either payslip calendar bound differs from its initial default range. */
export const hasPayslipRangeChanged = (
  fromMonth: string,
  toMonth: string,
  defaultRange: { from: string; to: string },
) => fromMonth !== defaultRange.from || toMonth !== defaultRange.to;

export { formatMoney, formatPayslipMoney };

export const formatDays = (value: number) =>
  Number.isInteger(value) ? String(value) : value.toFixed(1);

export const formatShortDate = (iso: string | null | undefined) => {
  if (!iso) return "—";
  const date = new Date(iso.length <= 10 ? `${iso}T00:00:00Z` : iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    ...(iso.length <= 10 ? { timeZone: "UTC" } : {}),
  });
};

const fileNameFrom = (header: string | null, fallback: string) => {
  if (!header) return fallback;
  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(header)?.[1]?.trim();
  const plain = /filename="?([^";]+)"?/i.exec(header)?.[1]?.trim();
  try {
    return decodeURIComponent(encoded || plain || "") || fallback;
  } catch {
    return plain || fallback;
  }
};

/** Fetch a file from an authenticated API route. */
export const fetchFromApi = async (path: string, init?: RequestInit) => {
  const headers = new Headers(init?.headers);
  const token = getToken();
  if (token) headers.set("Authorization", `Bearer ${token}`);
  const organizationId = readRequestOrganizationId();
  if (organizationId) headers.set("x-organization-id", organizationId);
  const res = await fetch(path, {
    ...init,
    headers,
    cache: "no-store",
  });
  if (!res.ok) {
    let message = "Could not download the file.";
    try {
      const body = (await res.json()) as { message?: string };
      if (body.message) message = body.message;
    } catch {
      /* not JSON */
    }
    throw new Error(message);
  }
  return res;
};

/** Download a file from an authenticated API route (PDF payslip, CSV export, ZIP archive). */
export const downloadFromApi = async (path: string, fallbackName: string, init?: RequestInit) => {
  const res = await fetchFromApi(path, init);
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileNameFrom(res.headers.get("Content-Disposition"), fallbackName);
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};
